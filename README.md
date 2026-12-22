<p align="center"><img src="app-icon.svg" width="76" alt=""></p>

<h1 align="center">LifeLine</h1>

<p align="center">一条横向的时间主干，每天在上下长出要记住的事。<br>Windows 桌面程序，数据只存在自己的电脑上。</p>

<p align="center"><sub>LifeLine is a local-first Windows desktop app that puts to-dos, events, shopping and notes on one horizontal timeline. The interface is in Chinese.</sub></p>

<p align="center"><a href="https://github.com/Plantforlife/LifeLine/releases/latest">下载安装包</a></p>

<br>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/hero-dark.png">
  <img src="docs/hero-light.png" alt="LifeLine 的时间轴：今天在中间，前后几天在两边，卡片挂在主干上下" width="100%">
</picture>

## 看得近，也看得远

按住 Ctrl 滚滚轮。近看是完整的卡片，退一步只剩标题，再远就是一天一根柱子，越长事情越多。点一根柱子，一路放大到那一天。

<picture>
  <source srcset="docs/zoom.avif" type="image/avif">
  <img src="docs/zoom.png" alt="从完整卡片缩小到每天一根柱子，再点一天放大进去" width="100%">
</picture>

## 想到就往下拆

双击空白处写一条，Ctrl + Enter 写它的子项，Alt + Enter 写下一条，手不用离开键盘。写错了按 Ctrl + Z，一步一步退回去。

<picture>
  <source srcset="docs/outline.avif" type="image/avif">
  <img src="docs/outline.png" alt="只用键盘把「周末去露营」拆成两层子项" width="100%">
</picture>

## 拖到哪算哪

上下拖换顺序；拖到另一张卡片上，就放进它的子项；按住 Shift 换到别的日子，按住 Alt 是复制。

<picture>
  <source srcset="docs/drag.avif" type="image/avif">
  <img src="docs/drag.png" alt="拖动卡片：换顺序、放进子项、换到明天" width="100%">
</picture>

## 搜索认拼音

打 `niunai` 或者 `nn` 都能找到「牛奶」，n 和 l、前后鼻音分不清也没关系。按回车，画布滑到那一天。

<picture>
  <source srcset="docs/search.avif" type="image/avif">
  <img src="docs/search.png" alt="打拼音搜索牛奶，回车跳到那一天" width="100%">
</picture>

## 别的

<img src="docs/details.png" alt="属性快填、右键菜单、按月跳转" width="100%">

- 四种卡片：文字（支持 Markdown）、待办、日程、购物（买两个以上自动算小计）。
- 待办能重复，做完自动排下一次；到了时刻弹系统通知（程序要开着）；过了当天没做完的收在「逾期」里。
- 还没定日子的先放在右上角，想好了拖到哪天，就排到哪天。
- 七种颜色、标签、链接，深色和浅色两套主题。
- 每天第一次打开时自动备份，留最近 30 份；能导出、导入 JSON。

## 安装

从 [Releases](https://github.com/Plantforlife/LifeLine/releases/latest) 下载 `x64-setup.exe`，双击安装，不用管理员权限。要 64 位的 Windows 10 或更新的系统，目前只在 Windows 11 上测过。

安装包没有代码签名，Windows 可能会拦一下：在「Windows 已保护你的电脑」里点「更多信息」，再点「仍要运行」。

### 自己编译

先装好 Node.js 24、Rust（`stable-msvc`），以及 Visual Studio 的「使用 C++ 的桌面开发」组件，然后：

```powershell
git clone https://github.com/Plantforlife/LifeLine.git
cd LifeLine
npm install
npx tauri build
```

安装包在 `src-tauri\target\release\bundle\nsis\` 里。

## 常用操作

| 操作 | 作用 |
| --- | --- |
| 双击空白处 / 双击卡片 | 新建 / 改正文 |
| 左键拖空白处，或右键拖 | 平移画布 |
| 滚轮，Shift + 滚轮，Ctrl + 滚轮 | 上下滚，左右滚，缩放 |
| Shift + 左键拖空白处 | 框选 |
| `` ` `` | 填属性：类型、日期、时刻、重复、颜色…… |
| Ctrl + Enter / Alt + Enter | 新建子项 / 同级 |
| Tab / Shift + Tab | 缩进 / 升一级 |
| 空格 | 勾选完成 |
| Alt + ← → | 提前 / 推后一天 |
| Home / Ctrl + F | 回到今天 / 搜索 |

完整的在程序里按 F1 看。

## 数据放在哪

`%APPDATA%\LifeLine\lifeline.db`，一个 SQLite 文件，可以在设置里换位置。没有账号，什么都不上传。卸载程序不会删它。

## 开发

用 [Tauri 2](https://tauri.app)、React、TypeScript 和 SQLite 写的。

| 命令 | 作用 |
| --- | --- |
| `npx tauri dev` | 开发版，改了界面马上生效 |
| `npm run dev` | 只开界面，在浏览器里看；地址加 `?demo` 会放一份示例数据 |
| `npm test` | 单元测试；Rust 那边在 `src-tauri` 下跑 `cargo test` |
| `node scripts/desktop-qa-suite.mjs all` | 自动 QA：开几个测试窗口，用真的鼠标键盘事件跑 135 组操作（先 `npx tauri build`） |
| `node scripts/desktop-perf.mjs` | 性能测试：塞一年的数据，量滚动、缩放、搜索各要多久 |
| `node scripts/readme-media.mjs` | 重拍这一页的图（要装 ffmpeg） |
| `node scripts/release.mjs` | 打发布用的安装包：更新第三方声明，去掉程序里的本机路径 |

测试都用临时目录，不碰正在用的数据。

| 位置 | 内容 |
| --- | --- |
| `src/model` | 节点和所有修改操作 |
| `src/layout` | 排版、缩放、拖放落点 |
| `src/components` | 画布、卡片、菜单、搜索框 |
| `src-tauri` | 窗口、数据库、备份 |

## 许可证

[MIT](LICENSE)。用到的开源组件和它们的许可证列在 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)，其中拼音读音表的数据来自 [pypinyin](https://github.com/mozillazg/python-pinyin)。
