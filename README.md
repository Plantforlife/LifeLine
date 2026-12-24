<p align="center"><img src="app-icon.svg" width="76" alt=""></p>

<h1 align="center">LifeLine</h1>

<p align="center">一条横向的时间主干，每天在上下长出要记住的事。<br>Windows 桌面程序，数据只存在自己的电脑上；想在手机上也用，自己架一个服务器就行。</p>

<p align="center"><sub>LifeLine is a local-first Windows desktop app that puts to-dos, events, shopping and notes on one horizontal timeline, with an optional self-hosted server that syncs it to phones and desktop browsers. The interface is in Chinese.</sub></p>

<p align="center"><a href="https://github.com/Plantforlife/LifeLine/releases/latest">下载安装包</a> · <a href="#手机电脑一起用">架服务器</a></p>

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

打 `niunai` 或者 `nn` 都能找到「牛奶」，n 和 l、前后鼻音分不清也没关系。填过的都算：时刻 `8pm`、价格 `19.8`、日期 `12/25`、地点、备注、标签。按回车，画布滑到那一天。

<picture>
  <source srcset="docs/search.avif" type="image/avif">
  <img src="docs/search.png" alt="打拼音搜索牛奶，回车跳到那一天" width="100%">
</picture>

## 还没想好哪天做

先放在「未定」里。按 U，它放大成一条小时间轴，分成没想好、最近、过阵子、以后。写法、拖法和大时间轴一样；想好了拖到哪天，就排到哪天。它靠在画布的哪个角、哪条边都行：按住标题条拖过去。

<img src="docs/undated.png" alt="未定放大成四栏的小时间轴，底下是大时间轴" width="100%">

## 别的

<img src="docs/details.png" alt="属性面板、右键菜单、按月跳转" width="100%">

- 四种卡片：文字（支持 Markdown）、待办、日程、购物（买两个以上自动算小计），每种都能另写备注。
- 待办能重复，做完自动排下一次；到了时刻弹系统通知（程序要开着）；过了当天没做完的收在「逾期」里。
- 日期、时刻随手写：`27/01/12`、`下周五`、`10am`、`晚上八点` 都认得。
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
| 左键拖空白处，或右键拖，或按住 W A S D | 平移画布 |
| 滚轮，Shift + 滚轮，Ctrl + 滚轮 | 上下滚，左右滚，缩放 |
| Shift + 左键拖空白处 | 框选 |
| `` ` `` | 填属性：类型、日期、时刻、重复、颜色…… |
| Ctrl + Enter / Alt + Enter | 新建子项 / 同级 |
| Tab / Shift + Tab | 缩进 / 升一级 |
| N / X | 写备注 / 勾选完成 |
| Alt + ← → | 提前 / 推后一天 |
| 空格 / Ctrl + F | 回到今天 / 搜索 |
| U | 未定：放大成小时间轴 / 收起 |

第一次打开有一份示例让你动手练一遍，五步就完；完整的在程序里按 F1 看。

不顺手的在设置里换（Ctrl + ,）：快捷键，每件事能设两个，单按一下 Ctrl、鼠标中键和侧键都行；画布漫游，也就是按住 W A S D 推着画布走，用哪四个键、走多快；滚轮直接滚、按住 Ctrl 滚、按住 Shift 滚，各是缩放、上下移动还是左右移动。

## 数据放在哪

`%APPDATA%\LifeLine\lifeline.db`，一个 SQLite 文件，在「设置 → 数据」里可以换位置。不登录自己的服务器，就什么都不上传。卸载程序不会删它。

## 手机、电脑一起用

自己有一台一直开着的机器（NAS、树莓派、云主机都行），在上面架一个服务器，手机和别的电脑用浏览器打开就是同一份数据：手机上是竖着的时间轴（往左划是未定，顶上有总览），电脑上和桌面程序一个样。桌面程序在「设置 → 同步」里填同一个地址登录。

<img src="docs/phone.png" alt="手机上：竖着的时间轴、一天一行的总览、未定" width="100%">

装了 Docker：

```sh
git clone https://github.com/Plantforlife/LifeLine.git
cd LifeLine
docker compose up -d --build
```

没有 Docker，有 Node.js 24.2 以上就行，服务器不用装别的：

```sh
npm install
npm run build:web
npm run serve
```

打开 `http://那台机器:8080`，第一次会让你建一个账号。只有一个账号，第一个建的人就是主人，所以**先把账号建好，再放到外网上**。iPhone 上在 Safari 里「添加到主屏幕」，打开就是全屏的。

断着网改的先存在各自那里，连上了自己合到一起：改了不同的地方都留下，同一处都改过的以后改的为准。网页要连得上服务器才打得开，开着以后断网不影响。

### 从外面访问

服务器自己不加密，只在家里的网络里用没问题。要从外面访问，前面放一个带 HTTPS 的反向代理。它要报上真正的来源，这样有人乱试密码时只停那一个来源，不连累你。Nginx 可以这样写：

```nginx
location / {
    proxy_pass http://127.0.0.1:8080;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_read_timeout 60s;     # 等别处的改动时会挂着 25 秒，别比这短
    client_max_body_size 16m;   # 第一次同步可能一次送很多
}
```

### 数据和账号

都在 `data` 里：`lifeline.db` 是数据，`auth.json` 是账号（密码只存摘要），`backups/` 每天备份一份，留 30 份。忘了密码就删掉账号文件，重新建一次，数据不受影响：

```sh
docker compose exec lifeline rm /data/auth.json
docker compose restart
```

| 环境变量 | 不写就是 | 作用 |
| --- | --- | --- |
| `PORT` | `8080` | 端口 |
| `HOST` | 哪儿都能连 | 只让本机的反向代理连，就写 `127.0.0.1` |
| `DATA_DIR` | `./data` | 数据放在哪 |
| `PUBLIC_DIR` | `dist-web` | `npm run build:web` 打出来的网页在哪 |

## 开发

用 [Tauri 2](https://tauri.app)、React、TypeScript 和 SQLite 写的。

| 命令 | 作用 |
| --- | --- |
| `npx tauri dev` | 开发版，改了界面马上生效 |
| `npm run dev` | 只开界面，在浏览器里看；地址加 `?demo` 会放一份示例数据 |
| `npm test` | 单元测试；Rust 那边在 `src-tauri` 下跑 `cargo test` |
| `node scripts/desktop-qa-suite.mjs all` | 自动 QA：开几个测试窗口，用真的鼠标键盘事件跑 197 组操作（先 `npx tauri build`）；设 `QA_WEB=1` 就改测电脑网页，不用先打包 |
| `node scripts/sync-qa.mjs` | 登录和同步的自动 QA：真的服务器，手机、电脑网页和桌面程序一起用 |
| `node scripts/mobile-qa.mjs` | 手机界面的自动 QA：用无头浏览器和真的触摸事件 |
| `node scripts/desktop-perf.mjs` | 性能测试：塞一年的数据，量滚动、缩放、搜索各要多久 |
| `node scripts/readme-media.mjs` | 重拍这一页的图（要装 ffmpeg） |
| `node scripts/release.mjs` | 打发布用的安装包：更新第三方声明，去掉程序里的本机路径 |

测试都用临时目录，不碰正在用的数据。

| 位置 | 内容 |
| --- | --- |
| `src/model` | 节点和所有修改操作 |
| `src/layout` | 排版、缩放、拖放落点 |
| `src/components` | 画布、卡片、菜单、搜索框：桌面程序和电脑网页共用 |
| `src/mobile` | 手机界面 |
| `src/web`、`web` | 网页的入口：按设备选布局、登录页 |
| `src/sync` | 和服务器对数据：送、收、合并 |
| `server` | 服务器：发网页、登录、存数据 |
| `src-tauri` | 窗口、数据库、备份 |

## 许可证

[MIT](LICENSE)。用到的开源组件和它们的许可证列在 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)，其中拼音读音表的数据来自 [pypinyin](https://github.com/mozillazg/python-pinyin)。
