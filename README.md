<p align="center"><img src="icon.png" width="96" alt="icon"></p>

# st-chatu8 快速切换

给 [st-chatu8](https://github.com/damoshen123/st-chatu8) 的 **NovelAI 页面**做的独立配套扩展（非官方，与原作者无关）。
不修改原插件的任何文件，原插件随便更新。

## 功能

- **悬浮窗**：可拖动、可固定，随时一键切换「提示词预设」和「当前配置」，下拉框两侧的 ‹ › 可循环切换。
- **绑定（预设 → 配置）**：把常用搭配存下来，例如
  - `未公开新串 → v5`
  - `江晦用 → 默认`

  打开「自动联动」后，只要你选中某个预设（不管是在悬浮窗、原插件下拉框还是可视化选择器里选的），
  配置就会自动切到绑定的那个。点击绑定行则两项一起切换。
- 悬浮图标可拖动；也可以关掉图标，从酒馆魔法棒菜单 → **NAI 快速切换** 打开。

## 安装

**方式一（推荐）**：酒馆 → 扩展 → 安装扩展，填入本仓库地址：

```
https://github.com/你的用户名/st-chatu8-quickswitch
```

**方式二**：把仓库下载后，文件夹放到和 `st-chatu8` 同一目录
（`public/scripts/extensions/third-party/` 或 `data/<用户名>/extensions/`），刷新页面。

## 使用

1. 点悬浮图标打开悬浮窗（📌 开启时点窗口外面不会关闭）。
2. 选好想要的「提示词预设」和「当前配置」，点 **把当前「预设 → 配置」存为绑定**。
   同一个预设再次保存会更新它绑定的配置。
3. 勾选「自动联动」。之后换预设，配置会自动跟着换。
4. 首次安装会预置 `未公开新串 → v5`、`江晦用 → 默认` 两条示例，名字对不上的会显示删除线，删掉重建即可。

## 工作原理

扩展只是“替你手动点”：

- 切换预设 → 设置 `#yusheid_novelai` 并触发 change
- 切换配置 → 设置 `#novelai_profile_id` 并点击 `#novelai_profile_load`（等同于选中后点“读取”）
- 联动 → 每 0.5 秒读取一次原插件的当前预设，发现变化就按绑定切换配置

所以原插件自己的逻辑照常运行（如“有未保存修改，是否放弃”的确认框）。

## 注意

- 切换“当前配置”会用该档案覆盖页面上当前的 NovelAI 参数，没点“保存当前”的临时改动会丢，
  开启自动联动后这一点尤其要留意。
- 自动联动只在**预设变化时**触发；你手动改配置不会被覆盖。
- 若 st-chatu8 将来改了控件 ID，修改 `index.js` 顶部的常量即可。

## 上传到你自己的 GitHub

1. 在 GitHub 新建仓库 `st-chatu8-quickswitch`（Public，不要勾选自动创建 README）。
2. 修改 `manifest.json` 里的 `author` 和 `homePage`（把“你的名字 / 你的用户名”换掉）。
3. 在本文件夹里执行：

```bash
git init
git add .
git commit -m "init: st-chatu8 quickswitch"
git branch -M main
git remote add origin https://github.com/你的用户名/st-chatu8-quickswitch.git
git push -u origin main
```

   没装 git 的话，也可以在仓库页面点 **Add file → Upload files**，把所有文件拖进去提交。
   注意 `manifest.json` 必须在仓库**根目录**。
4. 以后改了代码：`git add . && git commit -m "说明" && git push`，酒馆里点更新即可。
