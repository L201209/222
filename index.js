/**
 * st-chatu8 快速切换 v3.2
 *
 * st-chatu8（NovelAI 页面）的独立配套扩展：
 *   · 悬浮窗：随时一键切换「提示词预设」和「当前配置」
 *   · 多重绑定：同一预设可同时绑定多个配置，点击条目精确切换
 *   · 自动联动：选中预设时，采用该预设排在最上方的绑定
 *   · 绑定排序：拖动把手调整顺序，带 FLIP 位移动画
 *   · 预览图片：每条绑定可设置预览图，支持文件、拖放和剪贴板粘贴
 *   · 图片尺寸：三档一键切换（对应 st-chatu8 NovelAI 的「预设尺寸」）
 *   · 两页布局：第一页=预设/配置/尺寸/额度，第二页=绑定列表
 *
 * 不修改 st-chatu8 的任何文件：只是像手动操作那样去设置它的下拉框、点它的按钮，
 * 所以它自己的逻辑（未保存修改确认、保存、提示等）照常运行。
 */
import { extension_settings } from "../../../extensions.js";
import { saveSettingsDebounced } from "../../../../script.js";

const MODULE = "st-chatu8-quickswitch";
const TARGET = "st-chatu8";

// 原插件的元素 ID（如果以后原插件改名了，只需要改这里）
const SEL_PRESET = "#yusheid_novelai";
const SEL_PROFILE = "#novelai_profile_id";
const BTN_PROFILE_LOAD = "#novelai_profile_load";
const SEL_SIZE = "#novelai_size";
const INPUT_WIDTH = "#novelai_width";
const INPUT_HEIGHT = "#novelai_height";
// 只提供三档（值必须与原插件「预设尺寸」下拉框的 option value 一致）
const SIZE_PRESETS = [
    { value: "832x1216", label: "竖图", ratio: "13:19", w: 832, h: 1216 },
    { value: "1216x832", label: "横图", ratio: "19:13", w: 1216, h: 832 },
    { value: "1024x1024", label: "方图", ratio: "1:1", w: 1024, h: 1024 },
];
const BTN_QUOTA_QUERY = "#novelaiCheckQuotaBtn";
const INPUT_QUOTA_API = "#novelaiApi";
const QUOTA_QUERY_TIMEOUT = 45_000;

// 原插件的设置字段
const KEY_PRESETS = "yushe";
const KEY_PRESET_CUR = "yusheid_novelai";
const KEY_PROFILES = "novelai_profiles";
const KEY_PROFILE_CUR = "novelai_profile_id";
const KEY_WIDTH = "novelai_width";
const KEY_HEIGHT = "novelai_height";

const ICON_URL = new URL("./icon.svg", import.meta.url).href;
const FAB_SIZE = 44;
const MAX_IMAGE_FILE_SIZE = 20 * 1024 * 1024;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const $id = (id) => document.getElementById(id);
let fallbackId = 0;
const uid = () => globalThis.crypto?.randomUUID?.()
    || `stqs-${Date.now().toString(36)}-${(++fallbackId).toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

/* ---------------------------------------------------------------- 设置 */

function cfg() {
    const s = (extension_settings[MODULE] ??= {});
    s.autoLink ??= true;
    s.showFab ??= true;
    s.pinned ??= true;
    s.open ??= false;
    s.page ??= "main";
    s.fabPos ??= null;
    s.winPos ??= null;
    let changed = false;

    if (!Array.isArray(s.bindings)) {
        // 从 v1 的“组合”迁移；v3 按完整“预设 + 配置”组合去重，不再按预设名去重。
        const migrated = [];
        for (const c of s.combos || []) {
            if (c.preset && c.profile && !migrated.some((b) => b.preset === c.preset && b.profile === c.profile)) {
                migrated.push({ preset: c.preset, profile: c.profile });
            }
        }
        // 全新安装从空列表开始；只有旧版已有“组合”时才迁移，不注入任何示例或个人名称。
        s.bindings = migrated;
        delete s.combos;
        changed = true;
    }

    // v2 → v3：保留所有旧绑定，补充稳定 ID 和预览图字段。
    for (const b of s.bindings) {
        if (!b || typeof b !== "object") continue;
        if (!b.id) {
            b.id = uid();
            changed = true;
        }
        if (typeof b.preview !== "string") {
            b.preview = "";
            changed = true;
        }
    }
    if (changed) saveSettingsDebounced();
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
const bindingById = (id) => cfg().bindings.find((b) => b.id === id);
// 同一预设允许绑定多个配置；自动联动采用列表中排在最前面的一条。
const bindingFor = (preset) => cfg().bindings.find((b) => b.preset === preset);
/** 当前图片尺寸，形如 "832x1216"；优先读页面控件，其次读原插件设置。 */
function curSize() {
    const w = document.querySelector(INPUT_WIDTH)?.value || target()[KEY_WIDTH];
    const h = document.querySelector(INPUT_HEIGHT)?.value || target()[KEY_HEIGHT];
    return w && h ? `${Number(w)}x${Number(h)}` : "";
}
let lastPreset = null;

/* ---------------------------------------------------------------- 切换（遥控原插件） */

function pluginReady(silent = false) {
    if (document.querySelector(SEL_PRESET) && document.querySelector(SEL_PROFILE)) return true;
    if (!silent) toastr.error("没有找到 st-chatu8 的设置控件，请确认它已安装并启用（必要时刷新页面）。", "快速切换");
    return false;
}

/** 切换提示词预设（等同于手动在下拉框里选择） */
function switchPreset(name, fromBinding = false) {
    if (!pluginReady()) return false;
    const sel = document.querySelector(SEL_PRESET);
    if (![...sel.options].some((o) => o.value === name)) {
        toastr.warning(`提示词预设「${name}」不存在`, "快速切换");
        return false;
    }
    if (curPreset() === name) return true;
    sel.value = name;
    sel.dispatchEvent(new Event("change", { bubbles: true }));
    // 点击绑定应用的是用户指定的那一条，不再被自动联动改到同预设的其他配置。
    if (fromBinding && curPreset() === name) lastPreset = name;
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
    btn.click();
    return true;
}

/** 切换图片尺寸（等同于在「预设尺寸」下拉框里选择，原插件会同步宽高并保存） */
function switchSize(value) {
    if (!pluginReady()) return false;
    const preset = SIZE_PRESETS.find((p) => p.value === value);
    if (!preset) return false;
    const sel = document.querySelector(SEL_SIZE);
    if (sel && [...sel.options].some((o) => o.value === value)) {
        sel.value = value;
        sel.dispatchEvent(new Event("change", { bubbles: true }));
    } else {
        // 兜底：找不到下拉框时直接写宽高输入框
        const w = document.querySelector(INPUT_WIDTH);
        const h = document.querySelector(INPUT_HEIGHT);
        if (!w || !h) {
            toastr.error("没有找到 st-chatu8 的尺寸控件", "快速切换");
            return false;
        }
        w.value = preset.w;
        h.value = preset.h;
        [w, h].forEach((el) => el.dispatchEvent(new Event("input", { bubbles: true })));
    }
    toastr.success(`图片尺寸：${preset.w}×${preset.h}`, "快速切换", { timeOut: 1300 });
    setTimeout(syncWindow, 150);
    return true;
}

/** 应用一条绑定：先配置、后预设 */
async function applyBinding(b) {
    if (!b || !pluginReady()) return;
    if (b.profile && curProfile() !== b.profile) {
        switchProfile(b.profile);
        await sleep(200);
    }
    if (b.preset && curPreset() !== b.preset) switchPreset(b.preset, true);
    setTimeout(syncWindow, 400);
}

/* ---------------------------------------------------------------- 联动：预设变了 → 自动切配置 */

/** 轮询原插件的当前预设，兼容下拉框、可视化选择器和本扩展的切换。 */
function watchPreset() {
    const p = curPreset();
    if (!p) return;
    if (lastPreset === null) {
        lastPreset = p;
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

/* ---------------------------------------------------------------- 联动：NovelAI 额度查询 */

let quotaState = { status: "idle", data: null, message: "" };

function quotaText(selector) {
    return document.querySelector(selector)?.textContent?.trim() || "";
}

/** 只读取原插件已经渲染的字段，不读取接口响应，也不接触 API Key。 */
function readQuotaResult() {
    const percentRaw = quotaText("#novelaiV5PercentNum");
    const anlasRaw = quotaText("#novelaiAnlasTotal");
    const tier = quotaText("#novelaiQuotaTierName");
    const membershipStatus = quotaText("#novelaiQuotaStatusBadge");
    const time = quotaText("#novelaiQuotaRefreshTime");
    const refill = quotaText("#novelaiV5RefillInfo");
    const fixed = quotaText("#novelaiAnlasFixed");
    const purchased = quotaText("#novelaiAnlasPurchased");
    const rawSignature = [percentRaw, anlasRaw, tier, membershipStatus, time, refill, fixed, purchased].join("\u0001");
    const hasResult = [percentRaw, anlasRaw, tier, membershipStatus, time, refill, fixed, purchased]
        .some((text) => text && text !== "--");
    const percent = Number(percentRaw.replace(/[%\s,]/g, ""));
    const anlas = Number(anlasRaw.replace(/[\s,]/g, ""));
    const invalidToken = /undefined|NaN|Infinity/i.test([tier, time, refill, fixed, purchased].join(" "));
    const valid = hasResult
        && Number.isFinite(percent)
        && Number.isFinite(anlas)
        && anlas >= 0
        && !!tier && tier !== "--"
        && /有效|已过期/.test(membershipStatus)
        && /\d{2}:\d{2}:\d{2}/.test(time)
        && !invalidToken;
    return {
        valid,
        hasResult,
        rawSignature,
        percent,
        percentRaw,
        anlas,
        anlasRaw,
        tier,
        membershipStatus,
        active: membershipStatus === "有效",
        time,
        refill,
        fixed,
        purchased,
    };
}

/** 监听原插件弹出的查询结果 toast；只观察 DOM，不包装 fetch 或改写 toastr。 */
function watchQuotaToasts(request) {
    if (typeof globalThis.MutationObserver !== "function" || !document.body) return null;
    const inspect = (node) => {
        if (node.nodeType !== 1) return;
        const toasts = new Set();
        if (node.matches?.(".toast, .toast-error, .toast-success")) toasts.add(node);
        const closest = node.closest?.(".toast, .toast-error, .toast-success");
        if (closest) toasts.add(closest);
        node.querySelectorAll?.(".toast, .toast-error, .toast-success").forEach((toast) => toasts.add(toast));
        for (const toast of toasts) {
            const text = (toast.querySelector?.(".toast-message")?.textContent || toast.textContent || "").trim();
            if (text.includes("查询失败")) {
                request.error = text.replace(/^查询失败\s*[:：]?\s*/, "");
            } else if (text.includes("查询成功") && /Anlas|会员/.test(text)) {
                request.success = true;
            }
        }
    };
    const observer = new MutationObserver((records) => {
        for (const record of records) record.addedNodes.forEach(inspect);
    });
    observer.observe(document.body, { childList: true, subtree: true });
    return observer;
}

function makeQuotaError(kind, message) {
    const error = new Error(message);
    error.kind = kind;
    return error;
}

function classifyQuotaError(error) {
    const message = String(error?.message || error || "未知错误").replace(/^查询失败\s*[:：]?\s*/, "");
    if (error?.kind) return { kind: error.kind, message };
    if (/401|403|未授权|无权限|权限不足|API Key 无效|unauthorized|forbidden|invalid[_ ]api[_ ]key/i.test(message)) {
        return { kind: "permission", message };
    }
    if (/unexpected token|json|数据.*异常|格式.*异常|undefined|NaN/i.test(message)) {
        return { kind: "invalid", message };
    }
    return { kind: "error", message };
}

const isQuotaBusy = (button) => !!button && (button.disabled || button.classList.contains("is-loading"));

async function queryQuota() {
    if (quotaState.status === "loading") return;
    const button = document.querySelector(BTN_QUOTA_QUERY);
    const apiInput = document.querySelector(INPUT_QUOTA_API);
    if (!button || !apiInput) {
        quotaState = {
            status: "unavailable",
            data: null,
            message: "未找到原插件的额度查询控件。请确认 st-chatu8 已更新并启用，再打开一次 NovelAI 设置页面。",
        };
        renderQuota();
        return;
    }
    // 仅检查是否为空；不复制、不显示、不保存密钥。
    if (!String(apiInput.value || "").trim()) {
        quotaState = {
            status: "permission",
            data: null,
            message: "尚未配置 NovelAI API Key。请先在 st-chatu8 的 NovelAI 设置中填写并保存。",
        };
        renderQuota();
        return;
    }

    const before = readQuotaResult();
    const request = { success: false, error: "" };
    quotaState = { status: "loading", data: null, message: "" };
    renderQuota();
    const observer = watchQuotaToasts(request);
    const startedAt = Date.now();
    let sawBusy = isQuotaBusy(button);

    try {
        // 如果原插件已经在查询，就接管观察这次结果；否则像用户一样点击原按钮。
        if (!button.disabled) button.click();
        sawBusy ||= isQuotaBusy(button);

        while (Date.now() - startedAt < QUOTA_QUERY_TIMEOUT) {
            await sleep(120);
            const busy = isQuotaBusy(button);
            sawBusy ||= busy;
            const current = readQuotaResult();
            const changed = current.rawSignature !== before.rawSignature;

            if (request.error && !busy) throw makeQuotaError("", request.error);
            if (current.valid && (request.success || changed) && !busy) {
                quotaState = { status: "success", data: current, message: "" };
                renderQuota();
                return;
            }
            if (sawBusy && !busy) {
                if (changed || request.success) {
                    throw makeQuotaError("invalid", "原插件返回了额度结果，但字段为空或格式异常。请打开原插件额度面板核对。");
                }
                throw makeQuotaError("error", "原插件已完成查询，但没有返回新的额度结果。请检查网络、API Key 或原插件提示。");
            }
            if (!sawBusy && Date.now() - startedAt > 1500) {
                throw makeQuotaError("unavailable", "原插件的查询事件尚未就绪。请先打开一次 st-chatu8 的 NovelAI 设置页面，再重试。");
            }
        }
        throw makeQuotaError("timeout", "等待原插件响应超过 45 秒。请检查网络、跨域设置或原插件是否仍在查询，然后重试。");
    } catch (error) {
        const failure = classifyQuotaError(error);
        quotaState = { status: failure.kind || "error", data: null, message: failure.message };
        renderQuota();
    } finally {
        observer?.disconnect();
    }
}

/* ---------------------------------------------------------------- 悬浮窗 */

let win, fab;
let previewModal = null;
let previewBindingId = null;

function buildWindow() {
    win = document.createElement("div");
    win.id = "stqs-win";
    win.innerHTML = `
        <div class="stqs-titlebar">
            <div class="stqs-title-icon-wrap"><img class="stqs-title-icon" src="${ICON_URL}" alt="" draggable="false"></div>
            <div class="stqs-title-copy">
                <span class="stqs-title">NAI 快速切换</span>
                <span class="stqs-subtitle">预设与配置联动</span>
            </div>
            <button type="button" class="stqs-tbtn" id="stqs-pin" title="固定：开启后点窗口外面不会关闭"><i class="fa-solid fa-thumbtack"></i></button>
            <button type="button" class="stqs-tbtn" id="stqs-close" title="关闭"><i class="fa-solid fa-xmark"></i></button>
        </div>
        <div class="stqs-tabs" role="tablist">
            <button type="button" class="stqs-tab" role="tab" data-page="main"><i class="fa-solid fa-sliders"></i><span>快速切换</span></button>
            <button type="button" class="stqs-tab" role="tab" data-page="bindings"><i class="fa-solid fa-link"></i><span>绑定列表</span><span class="stqs-count" id="stqs-count-tab">0</span></button>
        </div>
        <div class="stqs-body stqs-page" data-page="main">
            <div class="stqs-control-card">
                <div class="stqs-control-block">
                    <div class="stqs-label"><i class="fa-solid fa-wand-magic-sparkles"></i> 提示词预设</div>
                    <div class="stqs-row">
                        <button type="button" class="stqs-step" data-kind="preset" data-dir="-1" title="上一个"><i class="fa-solid fa-chevron-left"></i></button>
                        <select id="stqs-preset" class="text_pole"></select>
                        <button type="button" class="stqs-step" data-kind="preset" data-dir="1" title="下一个"><i class="fa-solid fa-chevron-right"></i></button>
                    </div>
                </div>
                <div class="stqs-control-block">
                    <div class="stqs-label"><i class="fa-solid fa-sliders"></i> 当前配置</div>
                    <div class="stqs-row">
                        <button type="button" class="stqs-step" data-kind="profile" data-dir="-1" title="上一个"><i class="fa-solid fa-chevron-left"></i></button>
                        <select id="stqs-profile" class="text_pole"></select>
                        <button type="button" class="stqs-step" data-kind="profile" data-dir="1" title="下一个"><i class="fa-solid fa-chevron-right"></i></button>
                    </div>
                </div>
            </div>
            <div class="stqs-size-card">
                <div class="stqs-label"><i class="fa-solid fa-expand"></i> 图片尺寸 <span class="stqs-size-now" id="stqs-size-now"></span></div>
                <div class="stqs-size-seg" id="stqs-size-seg" role="group" aria-label="图片尺寸">
                    ${SIZE_PRESETS.map((p) => `<button type="button" class="stqs-size-btn" data-size="${p.value}" title="${p.w}×${p.h}（${p.ratio}）">
                        <span class="stqs-size-shape stqs-shape-${p.w === p.h ? "sq" : p.h > p.w ? "pt" : "ls"}"></span>
                        <strong>${p.label}</strong>
                        <em>${p.w}×${p.h}</em>
                    </button>`).join("")}
                </div>
            </div>
            <div class="stqs-quota-card" id="stqs-quota-card" data-state="idle">
                <div class="stqs-quota-head">
                    <div class="stqs-quota-title"><i class="fa-solid fa-gauge-high"></i> 剩余额度</div>
                    <button type="button" class="stqs-quota-query" id="stqs-quota-query" title="通过 st-chatu8 查询 NovelAI 额度">
                        <i class="fa-solid fa-arrows-rotate" id="stqs-quota-query-icon"></i>
                        <span id="stqs-quota-query-text">查询额度</span>
                    </button>
                </div>
                <div class="stqs-quota-message" id="stqs-quota-message">
                    <i class="fa-solid fa-circle-info" id="stqs-quota-message-icon"></i>
                    <div class="stqs-quota-message-copy">
                        <strong id="stqs-quota-message-title">尚未查询额度</strong>
                        <span id="stqs-quota-message-detail">点击右上角按钮，通过 st-chatu8 查询。</span>
                    </div>
                </div>
                <div class="stqs-quota-result" id="stqs-quota-result" hidden>
                    <div class="stqs-quota-meta">
                        <span class="stqs-quota-tier" id="stqs-quota-tier">--</span>
                        <span class="stqs-quota-status" id="stqs-quota-status">--</span>
                        <span class="stqs-quota-time" id="stqs-quota-time">--</span>
                    </div>
                    <div class="stqs-quota-v5-row">
                        <span><i class="fa-solid fa-bolt"></i> V5 模型额度</span>
                        <strong id="stqs-quota-percent">--%</strong>
                    </div>
                    <div class="stqs-quota-progress"><div id="stqs-quota-progress"></div></div>
                    <div class="stqs-quota-refill" id="stqs-quota-refill">--</div>
                    <div class="stqs-quota-anlas">
                        <span><i class="fa-solid fa-coins"></i> Anlas 点数余额</span>
                        <strong id="stqs-quota-anlas">--</strong>
                    </div>
                    <div class="stqs-quota-breakdown">
                        <span id="stqs-quota-fixed">套餐: --</span>
                        <i></i>
                        <span id="stqs-quota-purchased">充值: --</span>
                    </div>
                </div>
            </div>
        </div>
        <div class="stqs-body stqs-page" data-page="bindings" hidden>
            <div class="stqs-current" id="stqs-current"><i class="fa-solid fa-location-dot"></i><span id="stqs-current-text">--</span></div>
            <div class="stqs-section-title">
                <div class="stqs-section-name"><i class="fa-solid fa-link"></i> 绑定列表 <span id="stqs-count" class="stqs-count">0</span></div>
                <label class="stqs-auto" title="选中某个预设时，自动切换到它排在最上方的绑定配置">
                    <input type="checkbox" id="stqs-autolink"><span>自动联动</span>
                </label>
            </div>
            <div class="stqs-list-note"><i class="fa-solid fa-grip-vertical"></i> 拖动排序；同一预设有多条时，自动联动使用最上方绑定</div>
            <div class="stqs-list" id="stqs-list"></div>
            <button type="button" id="stqs-save" class="stqs-save">
                <i class="fa-solid fa-plus"></i><span>保存当前「预设 → 配置」</span>
            </button>

            <label class="stqs-foot"><input type="checkbox" id="stqs-showfab"><span>显示悬浮图标</span><span class="stqs-foot-hint">关闭后可从魔法棒菜单打开</span></label>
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
    $id("stqs-quota-query").addEventListener("click", queryQuota);
    win.querySelectorAll(".stqs-size-btn").forEach((el) =>
        el.addEventListener("click", () => switchSize(el.dataset.size)),
    );
    win.querySelectorAll(".stqs-tab").forEach((el) =>
        el.addEventListener("click", () => setPage(el.dataset.page)),
    );
    setPage(cfg().page, false);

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
        sx = e.clientX;
        sy = e.clientY;
        const r = win.getBoundingClientRect();
        ox = r.left;
        oy = r.top;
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

    document.addEventListener("pointerdown", (e) => {
        if (cfg().pinned || !isOpen()) return;
        if (win.contains(e.target) || fab?.contains(e.target)) return;
        if (e.target.closest?.("#stqs-menu-item, #stqs-preview-modal")) return;
        closeWindow();
    });

    window.addEventListener("resize", () => {
        if (isOpen()) {
            const r = win.getBoundingClientRect();
            setWinPos(r.left, r.top);
        }
    });
}

function setPage(page, save = true) {
    if (!win) return;
    if (page !== "main" && page !== "bindings") page = "main";
    win.querySelectorAll(".stqs-page").forEach((el) => {
        el.hidden = el.dataset.page !== page;
    });
    win.querySelectorAll(".stqs-tab").forEach((el) => {
        const on = el.dataset.page === page;
        el.classList.toggle("stqs-tab-on", on);
        el.setAttribute("aria-selected", on ? "true" : "false");
    });
    cfg().page = page;
    if (save) saveSettingsDebounced();
    if (page === "bindings") renderBindings();
    syncWindow();
}

function quotaPercentDisplay(percent) {
    const rounded = Math.round(percent * 100) / 100;
    return `${rounded}%`;
}

function renderQuota() {
    const card = $id("stqs-quota-card");
    if (!card) return;
    const state = quotaState.status || "idle";
    const data = quotaState.data;
    const success = state === "success" && !!data;
    card.dataset.state = state;
    card.classList.toggle("stqs-quota-low", success && data.percent <= 20);
    card.classList.toggle("stqs-quota-warning", success && data.percent > 20 && data.percent <= 50);

    const button = $id("stqs-quota-query");
    const buttonIcon = $id("stqs-quota-query-icon");
    const buttonText = $id("stqs-quota-query-text");
    button.disabled = state === "loading";
    buttonIcon.className = state === "loading"
        ? "fa-solid fa-circle-notch fa-spin"
        : "fa-solid fa-arrows-rotate";
    buttonText.textContent = state === "loading"
        ? "查询中"
        : (success || state === "error" || state === "permission" || state === "invalid" || state === "timeout" ? "重新查询" : "查询额度");
    button.title = state === "loading" ? "正在等待原插件返回结果" : "通过 st-chatu8 查询 NovelAI 额度";

    const message = $id("stqs-quota-message");
    const result = $id("stqs-quota-result");
    message.hidden = success;
    result.hidden = !success;
    if (!success) {
        const info = {
            idle: ["尚未查询额度", "点击右上角按钮，通过 st-chatu8 查询。", "fa-circle-info"],
            loading: ["正在查询额度…", "正在等待原插件返回结果，请勿重复点击。", "fa-circle-notch fa-spin"],
            permission: ["无权限或 API Key 未配置", quotaState.message, "fa-lock"],
            unavailable: ["查询功能不可用", quotaState.message, "fa-plug"],
            timeout: ["查询超时", quotaState.message, "fa-clock"],
            invalid: ["额度数据异常", quotaState.message, "fa-database"],
            error: ["额度查询失败", quotaState.message || "请检查原插件的提示信息后重试。", "fa-triangle-exclamation"],
        }[state] || ["额度查询失败", quotaState.message || "未知错误", "fa-triangle-exclamation"];
        $id("stqs-quota-message-icon").className = `stqs-quota-message-icon fa-solid ${info[2]}`;
        $id("stqs-quota-message-title").textContent = info[0];
        $id("stqs-quota-message-detail").textContent = info[1];
        return;
    }

    $id("stqs-quota-tier").textContent = data.tier;
    const status = $id("stqs-quota-status");
    status.textContent = data.membershipStatus;
    status.className = `stqs-quota-status${data.active ? "" : " stqs-expired"}`;
    $id("stqs-quota-time").textContent = data.time;
    const percent = $id("stqs-quota-percent");
    percent.textContent = quotaPercentDisplay(data.percent);
    percent.title = `原始值：${data.percentRaw}%`;
    const progress = $id("stqs-quota-progress");
    progress.style.width = `${Math.max(0, Math.min(100, data.percent))}%`;
    $id("stqs-quota-refill").textContent = data.refill || "恢复状态未知";
    const anlas = $id("stqs-quota-anlas");
    anlas.textContent = data.anlas.toLocaleString("zh-CN");
    anlas.title = `原始值：${data.anlasRaw}`;
    $id("stqs-quota-fixed").textContent = data.fixed;
    $id("stqs-quota-purchased").textContent = data.purchased;
}

function setWinPos(left, top) {
    const w = win.offsetWidth || 380;
    const h = win.offsetHeight || 400;
    const l = Math.max(4, Math.min(left, window.innerWidth - w - 4));
    const t = Math.max(4, Math.min(top, window.innerHeight - Math.min(h, 120) - 4));
    win.style.left = `${l}px`;
    win.style.top = `${t}px`;
}

const isOpen = () => win.classList.contains("stqs-open");

function openWindow() {
    renderBindings();
    renderQuota();
    syncWindow();
    win.classList.add("stqs-open");
    const p = cfg().winPos;
    if (p) setWinPos(p.left, p.top);
    else setWinPos(window.innerWidth - (win.offsetWidth || 380) - 14, 80);
    cfg().open = true;
    saveSettingsDebounced();
}

function closeWindow() {
    closePreviewEditor();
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
    if (list.some((b) => b.preset === preset && b.profile === profile)) {
        toastr.info("这条「预设 → 配置」绑定已经存在", "快速切换", { timeOut: 1800 });
        return;
    }
    list.push({ id: uid(), preset, profile, preview: "" });
    saveSettingsDebounced();
    renderBindings();
    const box = $id("stqs-list");
    box?.scrollTo({ top: box.scrollHeight, behavior: "smooth" });
    toastr.success(`已添加绑定：${preset} → ${profile}`, "快速切换", { timeOut: 2000 });
}

/* ---------------------------------------------------------------- 绑定列表与拖动排序 */

function renderBindings() {
    const box = $id("stqs-list");
    if (!box || sortState?.active) return;
    box.textContent = "";
    const list = cfg().bindings;
    const count = $id("stqs-count");
    if (count) count.textContent = String(list.length);
    const tabCount = $id("stqs-count-tab");
    if (tabCount) tabCount.textContent = String(list.length);

    if (!list.length) {
        const empty = document.createElement("div");
        empty.className = "stqs-empty";
        empty.innerHTML = '<i class="fa-regular fa-bookmark"></i><span>还没有绑定<br>在上方选好预设和配置，再点击下方按钮保存。</span>';
        box.appendChild(empty);
        return;
    }

    const presets = new Set(listPresets());
    const profiles = new Set(listProfiles());
    list.forEach((b) => {
        const row = document.createElement("div");
        row.className = "stqs-item";
        row.dataset.id = b.id;
        row.title = "点击应用这条绑定";
        const missing = !presets.has(b.preset) || !profiles.has(b.profile);
        if (missing) {
            row.classList.add("stqs-missing");
            row.title = "这条绑定里的预设或配置已经不存在了";
        }

        const handle = document.createElement("button");
        handle.type = "button";
        handle.className = "stqs-drag-handle";
        handle.title = "按住拖动排序";
        handle.setAttribute("aria-label", "拖动绑定排序");
        handle.innerHTML = '<i class="fa-solid fa-grip-vertical"></i>';
        handle.addEventListener("pointerdown", (e) => startSort(e, row, handle));

        const thumb = document.createElement("button");
        thumb.type = "button";
        thumb.className = "stqs-preview-thumb";
        thumb.title = b.preview ? "查看或更换预览图" : "添加预览图（支持复制粘贴）";
        if (b.preview) {
            const img = document.createElement("img");
            img.src = b.preview;
            img.alt = "绑定预览图";
            img.draggable = false;
            thumb.appendChild(img);
        } else {
            thumb.innerHTML = '<i class="fa-regular fa-image"></i><span class="stqs-thumb-plus">+</span>';
            thumb.classList.add("stqs-no-preview");
        }
        thumb.addEventListener("click", (e) => {
            e.stopPropagation();
            openPreviewEditor(b.id);
        });

        const main = document.createElement("div");
        main.className = "stqs-item-main";
        const top = document.createElement("div");
        top.className = "stqs-item-top";
        const a = document.createElement("span");
        a.className = "stqs-item-preset";
        a.textContent = b.preset;
        const badge = document.createElement("span");
        badge.className = "stqs-active-badge";
        badge.textContent = "当前";
        top.append(a, badge);
        const route = document.createElement("div");
        route.className = "stqs-item-route";
        const arrow = document.createElement("i");
        arrow.className = "fa-solid fa-arrow-right stqs-item-arrow";
        const c = document.createElement("span");
        c.className = "stqs-item-profile";
        c.textContent = b.profile;
        route.append(arrow, c);
        main.append(top, route);

        const del = document.createElement("button");
        del.type = "button";
        del.className = "stqs-item-del";
        del.title = "删除这条绑定";
        del.innerHTML = '<i class="fa-regular fa-trash-can"></i>';
        del.addEventListener("click", (e) => {
            e.stopPropagation();
            const index = cfg().bindings.findIndex((item) => item.id === b.id);
            if (index >= 0) cfg().bindings.splice(index, 1);
            if (previewBindingId === b.id) closePreviewEditor();
            saveSettingsDebounced();
            renderBindings();
        });

        row.append(handle, thumb, main, del);
        row.addEventListener("click", (e) => {
            if (e.target.closest("button")) return;
            applyBinding(bindingById(row.dataset.id));
        });
        box.appendChild(row);
    });
    markActive();
}

function markActive() {
    if (!win) return;
    win.querySelectorAll(".stqs-item").forEach((row) => {
        const b = bindingById(row.dataset.id);
        row.classList.toggle("stqs-active", !!b && b.preset === curPreset() && b.profile === curProfile());
    });
}

let sortState = null;

function startSort(e, row, handle) {
    if (e.button !== 0 || sortState) return;
    e.preventDefault();
    sortState = {
        row,
        handle,
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        rect: row.getBoundingClientRect(),
        active: false,
        placeholder: null,
    };
    handle.setPointerCapture?.(e.pointerId);
    document.addEventListener("pointermove", moveSort);
    document.addEventListener("pointerup", endSort);
    document.addEventListener("pointercancel", endSort);
}

function activateSort(state) {
    const { row, rect } = state;
    const box = row.parentElement;
    const placeholder = document.createElement("div");
    placeholder.className = "stqs-sort-placeholder";
    placeholder.style.height = `${rect.height}px`;
    row.before(placeholder);
    state.placeholder = placeholder;
    state.active = true;
    row.classList.add("stqs-dragging");
    box.classList.add("stqs-sorting");
    document.body.classList.add("stqs-drag-active");
    Object.assign(row.style, {
        position: "fixed",
        left: `${rect.left}px`,
        top: `${rect.top}px`,
        width: `${rect.width}px`,
        height: `${rect.height}px`,
        margin: "0",
        zIndex: "10001",
        animation: "none",
    });
}

function moveSort(e) {
    const state = sortState;
    if (!state || e.pointerId !== state.pointerId) return;
    if (!state.active) {
        if (Math.hypot(e.clientX - state.startX, e.clientY - state.startY) < 5) return;
        activateSort(state);
    }
    e.preventDefault();
    const { row, placeholder, startX, startY, rect } = state;
    const box = row.parentElement;
    const tilt = Math.max(-1.2, Math.min(1.2, (e.clientX - startX) * 0.03));
    row.style.transform = `translate3d(0, ${e.clientY - startY}px, 0) scale(1.025) rotate(${tilt}deg)`;

    const boxRect = box.getBoundingClientRect();
    if (e.clientY < boxRect.top + 24) box.scrollTop -= 12;
    else if (e.clientY > boxRect.bottom - 24) box.scrollTop += 12;

    const siblings = [...box.querySelectorAll(".stqs-item:not(.stqs-dragging)")];
    const oldRects = new Map(siblings.map((el) => [el, el.getBoundingClientRect()]));
    const before = siblings.find((el) => {
        const r = el.getBoundingClientRect();
        return e.clientY < r.top + r.height / 2;
    });
    if (before) box.insertBefore(placeholder, before);
    else box.appendChild(placeholder);
    animateFlip(siblings, oldRects);

    // 保持长条在可视范围内，避免拖出屏幕后难以松手。
    if (rect.width > window.innerWidth) row.style.maxWidth = "calc(100vw - 16px)";
}

function animateFlip(rows, oldRects) {
    for (const el of rows) {
        const old = oldRects.get(el);
        if (!old) continue;
        const dy = old.top - el.getBoundingClientRect().top;
        if (!dy) continue;
        clearTimeout(el._stqsFlipTimer);
        el.style.transition = "none";
        el.style.transform = `translateY(${dy}px)`;
        requestAnimationFrame(() => {
            if (!el.isConnected) return;
            el.style.transition = "transform 160ms cubic-bezier(.2,.8,.2,1)";
            el.style.transform = "translateY(0)";
        });
        el._stqsFlipTimer = setTimeout(() => {
            el.style.transition = "";
            el.style.transform = "";
        }, 175);
    }
}

function removeSortListeners() {
    document.removeEventListener("pointermove", moveSort);
    document.removeEventListener("pointerup", endSort);
    document.removeEventListener("pointercancel", endSort);
}

function endSort(e) {
    const state = sortState;
    if (!state || e.pointerId !== state.pointerId) return;
    removeSortListeners();
    state.handle.releasePointerCapture?.(e.pointerId);
    if (!state.active) {
        sortState = null;
        return;
    }
    const target = state.placeholder.getBoundingClientRect();
    state.row.style.transition = "transform 180ms cubic-bezier(.2,.85,.25,1), box-shadow 180ms ease";
    state.row.style.transform = `translate3d(${target.left - state.rect.left}px, ${target.top - state.rect.top}px, 0) scale(1) rotate(0)`;
    setTimeout(() => finishSort(state), 180);
}

function finishSort(state) {
    if (sortState !== state) return;
    const { row, placeholder } = state;
    const box = row.parentElement;
    placeholder.replaceWith(row);
    row.removeAttribute("style");
    row.classList.remove("stqs-dragging");
    box.classList.remove("stqs-sorting");
    document.body.classList.remove("stqs-drag-active");
    box.querySelectorAll(".stqs-item").forEach((el) => {
        clearTimeout(el._stqsFlipTimer);
        el.style.transition = "";
        el.style.transform = "";
    });

    const byId = new Map(cfg().bindings.map((b) => [b.id, b]));
    const ordered = [...box.querySelectorAll(".stqs-item")]
        .map((el) => byId.get(el.dataset.id))
        .filter(Boolean);
    if (ordered.length === cfg().bindings.length) cfg().bindings = ordered;
    sortState = null;
    saveSettingsDebounced();
    markActive();
}

/* ---------------------------------------------------------------- 预览图：文件 / 拖放 / 剪贴板 */

function openPreviewEditor(id) {
    closePreviewEditor();
    const b = bindingById(id);
    if (!b) return;
    previewBindingId = id;
    previewModal = document.createElement("div");
    previewModal.id = "stqs-preview-modal";
    previewModal.innerHTML = `
        <div class="stqs-preview-dialog" role="dialog" aria-modal="true" aria-label="绑定预览图">
            <div class="stqs-preview-header">
                <div><i class="fa-regular fa-image"></i><span>绑定预览图</span></div>
                <button type="button" class="stqs-tbtn" id="stqs-preview-close" title="关闭"><i class="fa-solid fa-xmark"></i></button>
            </div>
            <div class="stqs-preview-binding" id="stqs-preview-binding"></div>
            <div class="stqs-dropzone" id="stqs-dropzone" tabindex="0" title="点击选择图片，或将图片拖到这里">
                <img id="stqs-preview-image" alt="绑定预览图" hidden>
                <div class="stqs-preview-placeholder" id="stqs-preview-placeholder">
                    <div class="stqs-preview-image-icon"><i class="fa-regular fa-image"></i><span>+</span></div>
                    <strong>添加预览效果图</strong>
                    <span>点击选择、拖入图片，或直接 Ctrl+V 粘贴</span>
                </div>
                <div class="stqs-preview-loading" id="stqs-preview-loading" hidden><i class="fa-solid fa-circle-notch fa-spin"></i> 正在压缩图片…</div>
            </div>
            <input id="stqs-preview-file" type="file" accept="image/*" hidden>
            <div class="stqs-preview-actions">
                <button type="button" class="stqs-btn stqs-btn-primary" id="stqs-preview-choose"><i class="fa-solid fa-images"></i> 选择图片</button>
                <button type="button" class="stqs-btn" id="stqs-preview-paste"><i class="fa-regular fa-clipboard"></i> 粘贴剪贴板</button>
                <button type="button" class="stqs-btn stqs-btn-danger" id="stqs-preview-remove"><i class="fa-regular fa-trash-can"></i> 移除</button>
            </div>
            <div class="stqs-preview-hint">支持截图后按 Ctrl+V；图片会自动压缩为 WebP，并随扩展设置保存。</div>
        </div>
    `;
    document.body.appendChild(previewModal);

    const fileInput = $id("stqs-preview-file");
    const dropzone = $id("stqs-dropzone");
    const isTouchDevice = navigator.maxTouchPoints > 0
        || (window.matchMedia && window.matchMedia("(pointer: coarse)").matches);
    if (isTouchDevice) {
        // 不加 capture：调起系统相册/图片选择器，而不是强制打开相机。
        $id("stqs-preview-choose").innerHTML = '<i class="fa-solid fa-images"></i> 从相册选择';
        dropzone.title = "点击从相册或文件中选择图片";
        previewModal.querySelector("#stqs-preview-placeholder > span").textContent = "点击从相册选择，也可以粘贴剪贴板图片";
    }
    $id("stqs-preview-close").addEventListener("click", closePreviewEditor);
    $id("stqs-preview-choose").addEventListener("click", () => fileInput.click());
    dropzone.addEventListener("click", () => fileInput.click());
    dropzone.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            fileInput.click();
        }
    });
    fileInput.addEventListener("change", () => {
        const file = fileInput.files?.[0];
        if (file) setPreviewFromFile(file);
        fileInput.value = "";
    });
    $id("stqs-preview-paste").addEventListener("click", pasteClipboardImage);
    $id("stqs-preview-remove").addEventListener("click", removePreview);
    previewModal.addEventListener("pointerdown", (e) => {
        if (e.target === previewModal) closePreviewEditor();
    });

    dropzone.addEventListener("dragover", (e) => {
        e.preventDefault();
        dropzone.classList.add("stqs-dragover");
    });
    dropzone.addEventListener("dragleave", () => dropzone.classList.remove("stqs-dragover"));
    dropzone.addEventListener("drop", (e) => {
        e.preventDefault();
        dropzone.classList.remove("stqs-dragover");
        const file = [...(e.dataTransfer?.files || [])].find((f) => f.type.startsWith("image/"));
        if (file) setPreviewFromFile(file);
        else toastr.warning("拖入的内容里没有可用图片", "预览图");
    });

    document.addEventListener("paste", onPreviewPaste);
    document.addEventListener("keydown", onPreviewKeydown);
    updatePreviewModal();
    requestAnimationFrame(() => previewModal?.classList.add("stqs-visible"));
}

function closePreviewEditor() {
    if (!previewModal) return;
    previewModal.remove();
    previewModal = null;
    previewBindingId = null;
    document.removeEventListener("paste", onPreviewPaste);
    document.removeEventListener("keydown", onPreviewKeydown);
}

function onPreviewKeydown(e) {
    if (e.key === "Escape") closePreviewEditor();
}

function updatePreviewModal() {
    if (!previewModal) return;
    const b = bindingById(previewBindingId);
    if (!b) {
        closePreviewEditor();
        return;
    }
    $id("stqs-preview-binding").textContent = `${b.preset} → ${b.profile}`;
    const img = $id("stqs-preview-image");
    const placeholder = $id("stqs-preview-placeholder");
    img.hidden = !b.preview;
    placeholder.hidden = !!b.preview;
    if (b.preview) img.src = b.preview;
    else img.removeAttribute("src");
    $id("stqs-preview-remove").disabled = !b.preview;
}

function clipboardFile(items) {
    for (const item of items || []) {
        if (item.kind === "file" && item.type.startsWith("image/")) {
            const file = item.getAsFile();
            if (file) return file;
        }
    }
    return null;
}

function onPreviewPaste(e) {
    const file = clipboardFile(e.clipboardData?.items);
    if (!file) return;
    e.preventDefault();
    setPreviewFromFile(file);
}

async function pasteClipboardImage() {
    if (!navigator.clipboard?.read) {
        toastr.info("当前浏览器不允许直接读取剪贴板，请按 Ctrl+V 粘贴截图。", "预览图", { timeOut: 3500 });
        return;
    }
    try {
        const items = await navigator.clipboard.read();
        for (const item of items) {
            const type = item.types.find((t) => t.startsWith("image/") && t !== "image/svg+xml");
            if (type) {
                const blob = await item.getType(type);
                await setPreviewFromFile(new File([blob], "clipboard.png", { type }));
                return;
            }
        }
        toastr.info("剪贴板里没有图片，请先复制图片或截图。", "预览图");
    } catch (error) {
        console.warn("[st-chatu8-quickswitch] 读取剪贴板失败", error);
        toastr.warning("浏览器未允许读取剪贴板，请点击预览区域后按 Ctrl+V。", "预览图", { timeOut: 3500 });
    }
}

function setPreviewBusy(busy) {
    if (!previewModal) return;
    $id("stqs-preview-loading").hidden = !busy;
    previewModal.classList.toggle("stqs-loading", busy);
    previewModal.querySelectorAll(".stqs-preview-actions button").forEach((button) => {
        if (button.id !== "stqs-preview-remove") button.disabled = busy;
    });
}

async function setPreviewFromFile(file) {
    const id = previewBindingId;
    const b = bindingById(id);
    if (!b) return;
    const isSvg = file.type === "image/svg+xml" || /\.svg$/i.test(file.name);
    const isImage = file.type.startsWith("image/")
        || /\.(png|jpe?g|webp|gif|avif|heic|heif)$/i.test(file.name);
    if (!isImage || isSvg) {
        toastr.warning("请选择浏览器支持的图片文件（不支持 SVG）", "预览图");
        return;
    }
    if (file.size > MAX_IMAGE_FILE_SIZE) {
        toastr.warning("图片超过 20 MB，请先缩小后再添加", "预览图");
        return;
    }
    setPreviewBusy(true);
    try {
        const preview = await compressImage(file);
        const current = bindingById(id);
        if (!current) return;
        current.preview = preview;
        saveSettingsDebounced();
        renderBindings();
        if (previewBindingId === id) updatePreviewModal();
        toastr.success("预览图已保存", "快速切换", { timeOut: 1500 });
    } catch (error) {
        console.warn("[st-chatu8-quickswitch] 图片处理失败", error);
        toastr.error("图片读取或压缩失败，请换一张图片重试", "预览图");
    } finally {
        if (previewBindingId === id) setPreviewBusy(false);
    }
}

function removePreview() {
    const b = bindingById(previewBindingId);
    if (!b || !b.preview) return;
    b.preview = "";
    saveSettingsDebounced();
    renderBindings();
    updatePreviewModal();
}

function loadImageFile(file) {
    return new Promise((resolve, reject) => {
        const url = URL.createObjectURL(file);
        const img = new Image();
        img.onload = () => resolve({ img, url });
        img.onerror = () => {
            URL.revokeObjectURL(url);
            reject(new Error("无法读取图片"));
        };
        img.src = url;
    });
}

function drawPreview(img, maxSize, quality) {
    const scale = Math.min(1, maxSize / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#171522";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    let result = canvas.toDataURL("image/webp", quality);
    if (!result.startsWith("data:image/webp")) result = canvas.toDataURL("image/jpeg", quality);
    return result;
}

async function compressImage(file) {
    const { img, url } = await loadImageFile(file);
    try {
        let result = drawPreview(img, 640, 0.82);
        if (result.length > 600_000) result = drawPreview(img, 480, 0.74);
        if (result.length > 750_000) result = drawPreview(img, 360, 0.68);
        return result;
    } finally {
        URL.revokeObjectURL(url);
    }
}

/* ---------------------------------------------------------------- 数据同步 */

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
    const size = curSize();
    win.querySelectorAll(".stqs-size-btn").forEach((el) => el.classList.toggle("stqs-size-on", el.dataset.size === size));
    const sizeNow = $id("stqs-size-now");
    if (sizeNow) {
        const known = SIZE_PRESETS.some((p) => p.value === size);
        sizeNow.textContent = size ? (known ? "" : `当前 ${size.replace("x", "×")}（非三档）`) : "未读取到";
    }
    const cur = $id("stqs-current-text");
    if (cur) cur.textContent = `${curPreset() || "--"} → ${curProfile() || "--"}`;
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
        sx = e.clientX;
        sy = e.clientY;
        const r = fab.getBoundingClientRect();
        ox = r.left;
        oy = r.top;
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

    let tries = 0;
    const timer = setInterval(() => {
        if (addMenuItem() || ++tries > 30) clearInterval(timer);
    }, 500);

    setInterval(() => {
        watchPreset();
        syncWindow();
    }, 500);

    console.log("[st-chatu8-quickswitch] v3 已加载");
});
