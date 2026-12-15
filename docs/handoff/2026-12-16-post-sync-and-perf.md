# 交接：文章同步、性能测量、改名（2026-12-16）

## 概要

- 仓库：s87343472/Chrome-chajian（公开仓库，个人魔改版 KISS Translator）。
- 分支：`claude/awesome-feynman-2utght`，从 `dev`（ac154d8）拉出，领先 dev 6 个提交，还没合进 dev，也没有开 PR。
- 已完成：性能测量报告、文章同步功能第一版（知乎、公众号、X 长文、小红书长文）、插件改名「简约翻译 Plus」并换成橙色图标。
- 卡在：文章同步还没在登录状态下实测过。用户需要在自己的 Chrome 里装包试，先试知乎，再根据反馈修。
- 下一步最优先：拿到用户的实测反馈后修同步；然后按已确认的方案做性能优化。

## 目标

用户在 KISS Translator（Chrome 翻译插件）基础上魔改，自用。需求共 5 条，详见仓库根目录的 `MY_BACKLOG.md`，每条都写了已确认的方案：

1. 多媒体下载（X、小红书、公众号、知乎的图片、视频、GIF）
2. 把博客的 Markdown 文章同步到 X、小红书、公众号、知乎，格式不丢
3. AFF 链接：同步时检查链接有没有被吞掉、改写或漏掉，能补插（依附于第 2 条）
4. 性能：打开网页卡一下；点翻译后要等很久
5. YouTube、X、B 站的原始字幕导出

用户定的顺序原本是 4 → 1+5 → 2+3。后来用户说同步用得最频繁，所以先做了 2+3。性能方案用户已同意，排在同步之后。

## 现状

### 已完成（都在本分支）

| 提交 | 内容 |
|---|---|
| b1fc66c | `MY_BACKLOG.md` 写入 5 条需求的已定方案 |
| 0761b5a | `MY_PERF_REPORT.md` 性能测量报告（结论和优化方案） |
| 2ee0e09 | 文章同步第一版 |
| 6459ae3 | X 长文逐张插图（chrome.debugger） |
| c0bd0e2 | 修未登录检测；debugger 权限改为必需权限 |
| 14561ab | 改名「简约翻译 Plus」，图标改橙色 |

### 文章同步的结构

- 入口：插件弹窗顶部的纸飞机按钮，会打开扩展自己的页面 `post-sync.html`（webpack 入口 `post-sync` → `src/postSync.js`，页面在 `src/views/PostSync/index.js`）。它不进内容脚本，不影响网页加载性能。
- 核心代码在 `src/postSync/`：
  - `article.js`：取文章。填文章网址时，优先找页面 `<head>` 里的 `<link rel="alternate" type="text/markdown" href="...">` 去拿 Markdown 原文；找不到就从网页 HTML 提取正文。也支持上传 .md 文件和直接粘贴。会把相对地址补成绝对地址。
  - `markdown.js`：Markdown 转 HTML（unified + remark-gfm）。
  - `links.js`：收集链接、还原平台的跳转包装（如 link.zhihu.com）、比对同步前后的链接、把外链转成文末脚注。
  - `platforms.js`：各平台的 HTML 转换和平台清单。
  - `zhihu.js`、`weixin.js`：调用平台网页版自己用的接口建草稿，图片转存到平台图床。
  - `headerRules.js`：用 declarativeNetRequest 会话规则临时改写请求头（编号从 91000 起），用完就删。
  - `xArticle.js`：X 长文流程，用 chrome.debugger 发真实点击和按键。
  - `editorScripts.js`：注入到编辑页执行的函数（通用粘贴填充、读回编辑器里的链接）。
  - `runner.js`：调度，以及登录页和打不开页面的检测。
  - `storage.js`：AFF 特征的存储（键名 `KISS-Translator_postsync`）。
- 各平台的做法：
  - 知乎：`POST zhuanlan.zhihu.com/api/articles/drafts` 建草稿 → `POST /api/uploaded_images` 让知乎按地址抓图 → `PATCH /api/articles/{id}/draft` 写正文。请求头要加 `x-requested-with: fetch`。
  - 公众号：`GET mp.weixin.qq.com` 从页面里取 token（纯数字）和 user_name → `cgi-bin/filetransfer` 上传图片 → `cgi-bin/operate_appmsg` 建草稿。请求头要改 Origin 和 Referer。外链转成文末脚注，样式全部写成行内样式。
  - X 长文：打开 `x.com/compose/articles`，标题用真实点击加真实输入，正文用模拟粘贴（text/html）。每张图先换成独立一段的占位符「【配图N】」，再逐张处理：三击选中占位符（不行就点末尾再按 Shift+Home）→ 粘贴图片文件 → 等上传完 → 再选中占位符，按两次退格删掉。最后核对图片数和剩余占位符数。
  - 小红书长文：打开编辑页，模拟粘贴。图片大概率进不去，还没做专门处理。
  - 四个平台最后都读回编辑器里的链接，在同步页上显示：正常、被改写、丢失、以文字保留；命中 AFF 特征的链接另加标记。

### 测过什么、没测过什么

- 测过：16 个单元测试（`src/postSync/postSync.test.js`）；在无头 Chromium 里加载构建好的扩展，跑了取文章、预览、AFF 识别；X 的完整流程在一个模仿 Draft.js 的本地假编辑器上跑通；连真实平台、未登录时，四个平台的提示都正确。
- 没测过：登录状态下真正建草稿、转存图片、读回链接，四个平台都没测过。X 拒绝云端环境访问（返回 403），连页面都打不开。
- 不确定：
  - 从扩展页面带 cookie 请求知乎、公众号接口，Chrome 的 SameSite 策略会不会挡掉。
  - 公众号建草稿那几十个表单字段现在是否仍然有效（字段表参考了开源项目 Wechatsync）。
  - X 编辑器里标题框和「撰写」按钮的选择器对不对。
  - 小红书长文编辑页的地址（`creator.xiaohongshu.com/publish/publish?from=menu&target=article`）对不对。
  - 删除占位符后，图片在 X 真编辑器里会不会并进上一段（假编辑器里会，真编辑器应该不会）。

### 性能（只测量，代码没改）

详见 `MY_PERF_REPORT.md`。结论：

- 打开网页卡一下：content.js 压缩后 3.4MB，每个页面、每个 iframe 都要整个编译执行一遍。原因之一是 `config-overrides.js` 里设了 `dynamicImportMode: "eager"`，所有动态导入都被并进了 content.js。用户已同意的方案：两段式启动（先用一个很小的引导脚本做判断，需要时再加载主体），加上把字幕/ASR、图片翻译、webdav、sval/acorn、端侧 AI、语言包等拆出去按需加载。
- 点翻译后等很久：插件自身约 0.15 秒就发出请求。主要看服务设置：流式或流式渲染关着时，要等整批 20 段全部译完才显示。之前问过用户他大模型服务的具体设置，还没答复。

## 用户的决定和偏好（代码里看不出来的）

- 沟通：只用简体中文，少用格式标记。
- 做事方式：先和用户逐条确认方案，同意后再动手。工程上「先有，再快，再好」：先做最小可用版本跑通，再优化。
- 分支：功能基于 `dev` 开发，推到 origin（用户自己的仓库）。upstream 是原作者 fishjar/kiss-translator，只用来拉更新，绝对不要往那里推。本分支合进 dev 要等用户同意。
- 用户没有本地开发环境，测试靠下载构建好的安装包：每次改完代码，构建 `build/chrome`，打成 zip 发给用户，用户解压后在 `chrome://extensions` 里加载。
- 改名：只改了浏览器里显示的名字（`public/_locales/*/messages.json` 里的 `app_name` 后加 " Plus"）。`.env` 里的 `REACT_APP_NAME` 不能改，因为设置的存储键名、页面元素的 ID 都是从它生成的，改了用户原来的设置就读不到了。
- 同步只填内容，最后的「发布」一定由用户自己点。
- AFF 链接不做关键词自动替换，只做检查和补插。公众号、小红书的外链转成文末脚注。
- X 发长文（需要 Premium），小红书用长文编辑器，知乎发专栏文章，公众号发图文。
- 用户的博客是自建的，图片存在对象存储上（公网地址）。

### 等用户决定的问题

- 同步的流程选哪条：A. 先发博客，再从博客网址同步到其他平台（现在的实现）；B. 插件直接读本地文件夹（draft.md 加 images/），把博客也当成一个发布目标。我建议先走 A。用户之前用 Claude in Chrome 发过文章，源文件都在本地，所以可能更倾向 B。B 需要知乎走本地图片上传那套接口（哈希 + OSS 签名，更复杂），还要实现博客后台的发布步骤。

## 用户提供的发文经验（已采纳的要点）

用户用 Claude in Chrome 实际发过几次 X 长文，总结出这些经验，X 的实现已经照着做了：

- X 长文的编辑器是 Draft.js，只认真实的用户操作。用脚本设选区的话，图片会插到错误位置，所以要用 `chrome.debugger` 的 `Input.dispatchMouseEvent` 和 `Input.dispatchKeyEvent`。
- 正文用 paste 事件送 text/html，可以保留小标题、列表、加粗和链接，表格不行。
- 用快捷键 cmd+v 粘贴会被当成输入字母「v」，所以粘贴一律派发 paste 事件。
- 上传刚结束时，第一次点击常常选不中，要重试。
- 同一篇 X 草稿不要在两个标签页同时打开，旧标签页可能把旧内容自动保存回去。
- 封面单独上传，比例约 5:2：给 `input[type=file]` 设置文件后派发 change，再在裁剪框里点「应用」。这一步还没做。
- 博客后台更稳的做法是在后台加一个「Markdown 加图片文件夹」的导入入口，比在浏览器里模拟操作可靠得多。

## 试过但行不通的做法

- 把 `debugger` 设成可选权限（optional_permissions）：Chrome 不允许，会报「Only permissions specified in the manifest may be requested」，只能放进 `permissions`。
- 用 Playwright 的 `context.route` 拦截扩展自己新开的标签页：拦不住。测试时改成在测试用的构建副本里，把 `post-sync.js` 里的编辑页地址替换成本地假页面的地址。
- 测试用的构建副本里手动加权限：会把真实 bug 盖住，X 的权限 bug 就是这样漏掉的。测试一定要用未修改的构建。
- 公众号取 token 用宽松的正则：未登录页面后面有一段 `t: ' + ...` 的代码，会被误认成 token。现在只认纯数字，并且要求 user_name 不为空。
- 页面一加载完就判断有没有被跳到登录页：小红书和 X 是加载完后才用脚本跳转的，所以要观察几秒。另外页面出错时，标签页报告的地址还是原地址，只能靠注入脚本失败来识别。
- Jest 直接加载 unified 系列：这些是纯 ESM 包，加载不了。测试里要 mock `./markdown` 和 `webextension-polyfill`。
- 测试 X 真页面：X 对云端环境直接返回 403。

## 下一步（按优先级）

1. 等用户实测同步（先知乎，再公众号、X、小红书），按同步页上的步骤文字和截图修。改完重新构建，把 zip 发给用户。
2. 跟用户确认同步流程选 A 还是 B（见上面）。
3. 性能优化，按 `MY_PERF_REPORT.md` 第一部分的方案做：
   - content.js 改成很小的引导脚本，检查通过后再用 `import(chrome.runtime.getURL(...))` 加载主体。拆出去的块要加进 `web_accessible_resources`。
   - 把 webpack 里 content 入口的 `dynamicImportMode: "eager"` 去掉，改成按需分块，其他入口不动。
   - 改完用同样的方法复测（有插件和没插件时的脚本耗时、最长一次卡顿），给用户看前后对比。
   - 问用户他大模型服务的这几项设置：服务类型、流式、流式渲染模式、思考模式、每批段数。
4. 小红书长文：参照 X 的做法，用 debugger 逐张插图。先确认编辑页地址和选择器。
5. X 封面上传。
6. 第 1 条（媒体下载）和第 5 条（字幕），方案见 `MY_BACKLOG.md`。两者共用视频上的悬停按钮；转码（GIF、分片合并）要按需加载，放到离屏文档里跑。
7. 用户同意后，把本分支合进 dev。

## 运行方式

- 环境：Node 20 及以上（CI 用 24，本会话用的是 22），pnpm（CI 用 9.14.4，本会话用的是 10.28）。用 pnpm 10 安装时会提示 esbuild 和 onnxruntime-node 的构建脚本被忽略，不影响构建。

```bash
pnpm install
```

```bash
pnpm build:chrome
```

  产物在 `build/chrome`，大约 1.5 分钟。构建统计在 `tmp/build-analysis/chrome-webpack.json`，可以用来分析各入口的体积组成。

```bash
CI=true pnpm test --watch=false src/postSync
```

```bash
pnpm check:pr
```

  提交前必须跑：格式化、图标校验、CI=true 构建，有 ESLint 警告就失败。注意它会用 prettier 改写文件。

- 打包给用户：

```bash
cd build/chrome && zip -qr ../../kiss-translator-plus.zip .
```

- 不要提交 `build/`、`tmp/` 和 zip。
- 没有部署。推分支不会触发任何工作流：`release.yml` 只在打 `v*` 标签时运行，`deploy-web.yml` 只能手动触发。
- 版本号不要手改，用 `pnpm version:*`（见 AGENTS.md）。
- 浏览器实测方法：用 Playwright 的 `chromium.launchPersistentContext('', {channel: 'chromium', headless: true, args: ['--disable-extensions-except=<dir>', '--load-extension=<dir>']})` 可以在无头模式下加载扩展。扩展 ID 从 service worker 的地址里取，然后打开 `chrome-extension://<id>/post-sync.html`。性能测量方法见 `MY_PERF_REPORT.md` 末尾。本会话的测试脚本放在临时目录，没有进仓库，需要的话照这个方法重写。
- 本会话云端环境的特殊情况：出网要经过代理；预装了 Chromium 和 Playwright；x.com 对这个环境返回 403；本地 git 没有配 upstream 远程。换到 VPS 后这些可能都不一样，以实际情况为准。

## 环境变量和密钥

- 这个功能不需要任何密钥。各平台靠用户在自己浏览器里的登录状态（cookie）访问，插件不保存账号密码。
- 不要让用户把平台 cookie 发过来测试，有账号风险。
- `.env` 里只有应用名、版本号、各种网址之类的公开配置，没有密钥。其中 `REACT_APP_NAME` 不要改（原因见上）。
- 性能测试翻译耗时的时候，用的是本地假的 OpenAI 兼容接口，不需要真密钥。如果要测真实服务，需要用户自己的大模型 API key：在插件设置页的翻译服务里填，不要写进仓库。
