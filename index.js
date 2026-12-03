/**
 * st-chatu8 快速切换  v2
 *
 * st-chatu8（NovelAI 页面）的独立配套扩展：
 *   · 悬浮窗：随时一键切换「提示词预设」和「当前配置」
 *   · 绑定：把「预设 → 配置」存成绑定，选中预设时自动切到对应配置（可关闭）
 *
 * 不修改 st-chatu8 的任何文件：只是像手动操作那样去设置它的下拉框、点它的按钮，
 * 所以它自己的逻辑（未保存修改确认、保存、提示等）照常运行。
 */
import { extension_settings } from "../../../extensions.js";
import { saveSettingsDebounced } from "../../../../script.js";

const MODULE = "st-chatu8-quickswitch"; // 本扩展自己的设置键
const TARGET = "st-chatu8";             // 原插件的设置键

// 原插件的元素 ID（如果以后原插件改名了，只需要改这里）
const SEL_PRESET = "#yusheid_novelai";
const SEL_PROFILE = "#novelai_profile_id";
const BTN_PROFILE_LOAD = "#novelai_profile_load";

// 原插件的设置字段
const KEY_PRESETS = "yushe";                  // 所有提示词预设 {名称: {...}}
const KEY_PRESET_CUR = "yusheid_novelai";     // 当前提示词预设名
const KEY_PROFILES = "novelai_profiles";      // 所有 NovelAI 配置档案 {名称: {...}}
const KEY_PROFILE_CUR = "novelai_profile_id"; // 当前配置档案名

const ICON_URL = new URL("./icon.svg", import.meta.url).href;
const FAB_SIZE = 44;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const $id = (id) => document.getElementById(id);

/* ---------------------------------------------------------------- 设置 */

function cfg() {
    const s = (extension_settings[MODULE] ??= {});
    s.autoLink ??= true;   // 选中预设时自动切换到绑定的配置
    s.showFab ??= true;    // 显示悬浮图标
    s.pinned ??= true;     // 悬浮窗固定（点窗口外面不会关闭）
    s.open ??= false;      // 悬浮窗是否打开（刷新后保持）
    s.fabPos ??= null;     // { left, top }
    s.winPos ??= null;     // { left, top }
    if (!Array.isArray(s.bindings)) {
        // 首次运行：从 v1 的“组合”迁移；没有的话放两条示例，之后可自行删改
        const migrated = [];
        for (const c of s.combos || []) {
            if (c.preset && c.profile && !migrated.some((b) => b.preset === c.preset)) {
                migrated.push({ preset: c.preset, profile: c.profile });
            }
        }
        s.bindings = migrated.length
            ? migrated
            : [
                { preset: "未公开新串", profile: "v5" },
                { preset: "江晦用", profile: "默认" },
            ];
        delete s.combos;
        saveSettingsDebounced();
    }
    return s;
}

function target() {
    return extension_settings[TARGET] || {};
}

const sortZh = (arr) => arr.sort((a, b) => a.localeCompare(b, "zh-CN"));
const listPresets = () => sortZh(Object.keys(target()[KEY_PRESETS] || {}));
const listProfiles = () => sortZh(Object.keys(target()[KEY_PROFILES] || {}));
const curPreset = () => target()[KEY_PRESET_CUR] || "";
const curProfile = () => target()[KEY_PROFILE_CUR] || "";
const bindingFor = (preset) => cfg().bindings.find((b) => b.preset === preset);

/* ---------------------------------------------------------------- 切换（遥控原插件） */

function pluginReady(silent = false) {
    if (document.querySelector(SEL_PRESET) && document.querySelector(SEL_PROFILE)) return true;
    if (!silent) toastr.error("没有找到 st-chatu8 的设置控件，请确认它已安装并启用（必要时刷新页面）。", "快速切换");
    return false;
}

/** 切换提示词预设（等同于手动在下拉框里选择） */
function switchPreset(name) {
    if (!pluginReady()) return false;
    const sel = document.querySelector(SEL_PRESET);
    if (![...sel.options].some((o) => o.value === name)) {
        toastr.warning(`提示词预设「${name}」不存在`, "快速切换");
        return false;
    }
    if (curPreset() === name) return true;
    sel.value = name;
    sel.dispatchEvent(new Event("change", { bubbles: true }));
    // 原插件在没有未保存修改时立刻切换；有未保存修改时会先弹确认框，此时不提示
    setTimeout(() => {
        if (curPreset() === name) toastr.success(`提示词预设：${name}`, "快速切换", { timeOut: 1500 });
    }, 250);
    return true;
}

/** 切换当前配置（等同于选中后点击“读取”） */
function switchProfile(name) {
    if (!pluginReady()) return false;
    const sel = document.querySelector(SEL_PROFILE);
    if (![...sel.options].some((o) => o.value === name)) {
        toastr.warning(`配置「${name}」不存在`, "快速切换");
        return false;
    }
    const btn = document.querySelector(BTN_PROFILE_LOAD);
    if (!btn) {
        toastr.error("没有找到“读取配置”按钮", "快速切换");
        return false;
    }
    sel.value = name;
    btn.click(); // 原插件自己会弹出“已加载配置: xxx”
    return true;
}

/** 应用一条绑定：先配置、后预设 */
async function applyBinding(b) {
    if (!pluginReady()) return;
    if (b.profile && curProfile() !== b.profile) {
        switchProfile(b.profile);
        await sleep(200);
    }
    if (b.preset && curPreset() !== b.preset) switchPreset(b.preset);
    setTimeout(syncWindow, 400);
}

/* ---------------------------------------------------------------- 联动：预设变了 → 自动切配置 */

let lastPreset = null;

/**
 * 轮询原插件的“当前预设”。无论是在下拉框、可视化选择器、本窗口还是 AI 助手里切换的预设，
 * 只要它变了就会被发现（比监听 change 事件更可靠）。
 */
function watchPreset() {
    const p = curPreset();
    if (!p) return;
    if (lastPreset === null) {
        lastPreset = p; // 刚启动时只记录，不自动动手
        return;
    }
    if (p === lastPreset) return;
    lastPreset = p;
    if (!cfg().autoLink) return;
    const b = bindingFor(p);
    if (!b || !b.profile || b.profile === curProfile()) return;
    if (!pluginReady(true)) return;
    switchProfile(b.profile);
    setTimeout(syncWindow, 400);
}

/* ---------------------------------------------------------------- 悬浮窗 */

let win, fab;

function buildWindow() {
    win = document.createElement("div");
    win.id = "stqs-win";
    win.innerHTML = `
        <div class="stqs-titlebar">
            <img class="stqs-title-icon" src="${ICON_URL}" alt="" draggable="false">
            <span class="stqs-title">NAI 快速切换</span>
            <span class="stqs-tbtn" id="stqs-pin" title="固定：开启后点窗口外面不会关闭"><i class="fa-solid fa-thumbtack"></i></span>
            <span class="stqs-tbtn" id="stqs-close" title="关闭"><i class="fa-solid fa-xmark"></i></span>
        </div>
        <div class="stqs-body">
            <div class="stqs-label">提示词预设</div>
            <div class="stqs-row">
                <div class="stqs-step" data-kind="preset" data-dir="-1" title="上一个"><i class="fa-solid fa-chevron-left"></i></div>
                <select id="stqs-preset" class="text_pole"></select>
                <div class="stqs-step" data-kind="preset" data-dir="1" title="下一个"><i class="fa-solid fa-chevron-right"></i></div>
            </div>

            <div class="stqs-label">当前配置</div>
            <div class="stqs-row">
                <div class="stqs-step" data-kind="profile" data-dir="-1" title="上一个"><i class="fa-solid fa-chevron-left"></i></div>
                <select id="stqs-profile" class="text_pole"></select>
                <div class="stqs-step" data-kind="profile" data-dir="1" title="下一个"><i class="fa-solid fa-chevron-right"></i></div>
            </div>

            <div class="stqs-section-title">
                <span>绑定（预设 → 配置）</span>
                <label class="stqs-auto" title="选中某个预设时，自动切换到它绑定的配置">
                    <input type="checkbox" id="stqs-autolink"> 自动联动
                </label>
            </div>
            <div class="stqs-list" id="stqs-list"></div>
            <div id="stqs-save" class="menu_button stqs-save">
                <i class="fa-solid fa-link"></i>&nbsp;把当前「预设 → 配置」存为绑定
            </div>

            <label class="stqs-foot"><input type="checkbox" id="stqs-showfab"> 显示悬浮图标（关闭后可从魔法棒菜单打开）</label>
        </div>
    `;
    document.body.appendChild(win);

    $id("stqs-close").addEventListener("click", closeWindow);

    const pin = $id("stqs-pin");
    pin.classList.toggle("stqs-on", cfg().pinned);
    pin.addEventListener("click", () => {
        cfg().pinned = !cfg().pinned;
        pin.classList.toggle("stqs-on", cfg().pinned);
        saveSettingsDebounced();
    });

    $id("stqs-preset").addEventListener("change", (e) => {
        switchPreset(e.target.value);
        setTimeout(syncWindow, 400);
    });
    $id("stqs-profile").addEventListener("change", (e) => {
        switchProfile(e.target.value);
        setTimeout(syncWindow, 400);
    });

    win.querySelectorAll(".stqs-step").forEach((el) =>
        el.addEventListener("click", () => {
            const isPreset = el.dataset.kind === "preset";
            const list = isPreset ? listPresets() : listProfiles();
            if (!list.length) return;
            const i = list.indexOf(isPreset ? curPreset() : curProfile());
            const next = list[(i + Number(el.dataset.dir) + list.length) % list.length];
            (isPreset ? switchPreset : switchProfile)(next);
            setTimeout(syncWindow, 400);
        }),
    );

    const auto = $id("stqs-autolink");
    auto.checked = cfg().autoLink;
    auto.addEventListener("change", () => {
        cfg().autoLink = auto.checked;
        saveSettingsDebounced();
    });

    $id("stqs-save").addEventListener("click", saveBinding);

    const chk = $id("stqs-showfab");
    chk.checked = cfg().showFab;
    chk.addEventListener("change", () => {
        cfg().showFab = chk.checked;
        saveSettingsDebounced();
        fab.classList.toggle("stqs-hidden", !cfg().showFab);
    });

    // 标题栏拖动
    const bar = win.querySelector(".stqs-titlebar");
    let dragging = false, sx = 0, sy = 0, ox = 0, oy = 0;
    bar.addEventListener("pointerdown", (e) => {
        if (e.target.closest(".stqs-tbtn")) return;
        dragging = true;
        sx = e.clientX; sy = e.clientY;
        const r = win.getBoundingClientRect();
        ox = r.left; oy = r.top;
        bar.setPointerCapture?.(e.pointerId);
    });
    bar.addEventListener("pointermove", (e) => {
        if (!dragging) return;
        setWinPos(ox + e.clientX - sx, oy + e.clientY - sy);
    });
    const endDrag = (e) => {
        if (!dragging) return;
        dragging = false;
        bar.releasePointerCapture?.(e.pointerId);
        const r = win.getBoundingClientRect();
        cfg().winPos = { left: Math.round(r.left), top: Math.round(r.top) };
        saveSettingsDebounced();
    };
    bar.addEventListener("pointerup", endDrag);
    bar.addEventListener("pointercancel", endDrag);

    // 未固定时，点击窗口外部关闭
    document.addEventListener("pointerdown", (e) => {
        if (cfg().pinned || !isOpen()) return;
        if (win.contains(e.target) || fab?.contains(e.target)) return;
        if (e.target.closest?.("#stqs-menu-item")) return;
        closeWindow();
    });

    window.addEventListener("resize", () => {
        if (isOpen()) {
            const r = win.getBoundingClientRect();
            setWinPos(r.left, r.top);
        }
    });
}

function setWinPos(left, top) {
    const w = win.offsetWidth || 330;
    const h = win.offsetHeight || 300;
    const l = Math.max(4, Math.min(left, window.innerWidth - w - 4));
    const t = Math.max(4, Math.min(top, window.innerHeight - Math.min(h, 120) - 4));
    win.style.left = `${l}px`;
    win.style.top = `${t}px`;
}

const isOpen = () => win.classList.contains("stqs-open");

function openWindow() {
    renderBindings();
    syncWindow();
    win.classList.add("stqs-open");
    const p = cfg().winPos;
    if (p) setWinPos(p.left, p.top);
    else setWinPos(window.innerWidth - (win.offsetWidth || 330) - 14, 80);
    cfg().open = true;
    saveSettingsDebounced();
}

function closeWindow() {
    win.classList.remove("stqs-open");
    cfg().open = false;
    saveSettingsDebounced();
}

const toggleWindow = () => (isOpen() ? closeWindow() : openWindow());

function saveBinding() {
    const preset = curPreset();
    const profile = curProfile();
    if (!preset || !profile) {
        toastr.warning("还没有读取到当前的预设或配置", "快速切换");
        return;
    }
    const list = cfg().bindings;
    const i = list.findIndex((b) => b.preset === preset);
    if (i >= 0) list[i] = { preset, profile };
    else list.push({ preset, profile });
    saveSettingsDebounced();
    renderBindings();
    toastr.success(`${i >= 0 ? "已更新" : "已添加"}绑定：${preset} → ${profile}`, "快速切换", { timeOut: 2000 });
}

function renderBindings() {
    const box = $id("stqs-list");
    if (!box) return;
    box.textContent = "";
    const list = cfg().bindings;
    if (!list.length) {
        const empty = document.createElement("div");
        empty.className = "stqs-empty";
        empty.textContent = "还没有绑定。先在上面选好预设和配置，再点下面的按钮保存。";
        box.appendChild(empty);
        return;
    }
    const presets = new Set(listPresets());
    const profiles = new Set(listProfiles());
    list.forEach((b, i) => {
        const row = document.createElement("div");
        row.className = "stqs-item";
        row.dataset.i = i;
        const missing = !presets.has(b.preset) || !profiles.has(b.profile);
        if (missing) {
            row.classList.add("stqs-missing");
            row.title = "这条绑定里的预设或配置已经不存在了";
        }

        const main = document.createElement("div");
        main.className = "stqs-item-main";
        const a = document.createElement("span");
        a.className = "stqs-item-preset";
        a.textContent = b.preset;
        const arrow = document.createElement("span");
        arrow.className = "stqs-item-arrow";
        arrow.textContent = "→";
        const c = document.createElement("span");
        c.className = "stqs-item-profile";
        c.textContent = b.profile;
        main.append(a, arrow, c);

        const del = document.createElement("div");
        del.className = "stqs-item-del";
        del.title = "删除这条绑定";
        del.innerHTML = '<i class="fa-solid fa-trash-can"></i>';
        del.addEventListener("click", (e) => {
            e.stopPropagation();
            cfg().bindings.splice(i, 1);
            saveSettingsDebounced();
            renderBindings();
        });

        row.append(main, del);
        row.addEventListener("click", () => applyBinding(b));
        box.appendChild(row);
    });
    markActive();
}

function markActive() {
    const list = cfg().bindings;
    win.querySelectorAll(".stqs-item").forEach((row) => {
        const b = list[Number(row.dataset.i)];
        row.classList.toggle("stqs-active", !!b && b.preset === curPreset() && b.profile === curProfile());
    });
}

/** 把一个 <select> 的选项和选中项与最新设置对齐（不会打断正在展开的下拉框） */
function fillSelect(sel, list, value) {
    const sig = list.join("\u0001");
    if (sel.dataset.sig !== sig) {
        sel.textContent = "";
        list.forEach((k) => {
            const o = new Option(k, k);
            o.title = k;
            sel.add(o);
        });
        sel.dataset.sig = sig;
    }
    if (document.activeElement !== sel && sel.value !== value) sel.value = value;
}

function syncWindow() {
    if (!win || !isOpen()) return;
    fillSelect($id("stqs-preset"), listPresets(), curPreset());
    fillSelect($id("stqs-profile"), listProfiles(), curProfile());
    markActive();
}

/* ---------------------------------------------------------------- 悬浮图标（可拖动） */

function buildFab() {
    fab = document.createElement("div");
    fab.id = "stqs-fab";
    fab.title = "NAI 快速切换（可拖动）";
    fab.innerHTML = `<img src="${ICON_URL}" alt="NAI 快速切换" draggable="false">`;
    document.body.appendChild(fab);

    const pos = cfg().fabPos || { left: 8, top: Math.round(window.innerHeight * 0.4) };
    setFabPos(pos.left, pos.top);
    fab.classList.toggle("stqs-hidden", !cfg().showFab);

    let dragging = false, moved = false, sx = 0, sy = 0, ox = 0, oy = 0;
    fab.addEventListener("pointerdown", (e) => {
        dragging = true;
        moved = false;
        sx = e.clientX; sy = e.clientY;
        const r = fab.getBoundingClientRect();
        ox = r.left; oy = r.top;
        fab.setPointerCapture?.(e.pointerId);
    });
    fab.addEventListener("pointermove", (e) => {
        if (!dragging) return;
        const dx = e.clientX - sx;
        const dy = e.clientY - sy;
        if (!moved && Math.hypot(dx, dy) < 5) return;
        moved = true;
        setFabPos(ox + dx, oy + dy);
    });
    fab.addEventListener("pointerup", (e) => {
        if (!dragging) return;
        dragging = false;
        fab.releasePointerCapture?.(e.pointerId);
        if (moved) {
            const r = fab.getBoundingClientRect();
            cfg().fabPos = { left: Math.round(r.left), top: Math.round(r.top) };
            saveSettingsDebounced();
        } else {
            toggleWindow();
        }
    });
    window.addEventListener("resize", () => {
        const r = fab.getBoundingClientRect();
        setFabPos(r.left, r.top);
    });
}

function setFabPos(left, top) {
    fab.style.left = `${Math.max(0, Math.min(left, window.innerWidth - FAB_SIZE))}px`;
    fab.style.top = `${Math.max(0, Math.min(top, window.innerHeight - FAB_SIZE))}px`;
}

/* ---------------------------------------------------------------- 魔法棒菜单入口 */

function addMenuItem() {
    const menu = $id("extensionsMenu");
    if (!menu) return false;
    if ($id("stqs-menu-item")) return true;
    const item = document.createElement("div");
    item.id = "stqs-menu-item";
    item.className = "list-group-item flex-container flexGap5 interactable";
    item.tabIndex = 0;
    item.innerHTML = '<div class="fa-solid fa-shuffle extensionsMenuExtensionButton"></div><span>NAI 快速切换</span>';
    // 魔法棒菜单会自己收起，稍等再切换窗口
    item.addEventListener("click", () => setTimeout(toggleWindow, 50));
    menu.appendChild(item);
    return true;
}

/* ---------------------------------------------------------------- 启动 */

jQuery(() => {
    cfg();
    buildWindow();
    buildFab();
    if (cfg().open) openWindow();

    // 魔法棒菜单可能稍晚才出现，重试几次
    let tries = 0;
    const timer = setInterval(() => {
        if (addMenuItem() || ++tries > 30) clearInterval(timer);
    }, 500);

    // 联动监视 + 悬浮窗数据同步
    setInterval(() => {
        watchPreset();
        syncWindow();
    }, 500);

    console.log("[st-chatu8-quickswitch] 已加载");
});
