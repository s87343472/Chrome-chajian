# 代码理解笔记（个人魔改用）

> 2026-12-06 通读代码后整理，供后续会话快速接手。需求清单见 [MY_BACKLOG.md](MY_BACKLOG.md)；工程约束见 [AGENTS.md](AGENTS.md)，架构图见 [docs/architecture.md](docs/architecture.md)。
> 以下仅基于读代码，尚未构建或在浏览器实测。

## 仓库与远程

- `origin` = https://github.com/s87343472/Chrome-chajian.git（自己的仓库，可推送）
- `upstream` = https://github.com/fishjar/kiss-translator.git（原作者，只能拉取）
- 开发分支 `dev`。版本号不要手改（用 `pnpm version:*`）。

## 构建与加载（Chrome）

- `pnpm install` → `pnpm build:chrome` → `chrome://extensions` 开发者模式加载 `build/chrome`。
- 无热重载；改代码后重新构建，再点扩展刷新。
- 提交前 `pnpm check:pr`（CI=true 下 ESLint 警告视为错误）。

## 四大运行部分

| 部分 | 入口 | 职责 |
|---|---|---|
| 内容脚本 | `src/content.js` → `src/common.js:run()` | 整页翻译、划词、悬停、输入框、悬浮球、规则编辑器、字幕；注入所有页面所有 iframe |
| 后台 SW | `src/background.js` | `messageHandlers` 按 action 路由；代发跨域请求、缓存、右键菜单、快捷键、CSP 解除 |
| 扩展页面 | `src/popup.js`、`src/options.js` | 弹窗、设置页（hash 路由，约 20 个页面） |
| 本地 AI | `src/localAi/`（Vite 单独构建） | OCR/ASR/TTS/小模型，Offscreen 文档；外部插件也跑在这里 |

## 整页翻译链路

1. `common.js:run()`：读设置 → 黑名单 → `matchRule`（个人 > 订阅 > 全局，`src/libs/rules.js`）→ `new TranslatorManager().start()` → `runSubtitle()`。
2. `src/libs/translatorManager.js`：创建 Translator、划词框、输入框、悬浮球、弹窗、规则编辑器、图片翻译（全部静态 import）；处理 `MSG_*` 消息。
3. `src/libs/translator.js`（约 6000 行）：`visitTranslationTargets` 找节点 → IntersectionObserver 进入视口（rootMargin 500px）→ `#processNode` → `#translateNodeGroup` → `#translateFetch` → `apiTranslate`。
4. 渲染在 `<kiss-translator>` 容器，双语/仅译文、前后顺序、样式、流式。

## 翻译服务层

- `src/apis/index.js:apiTranslate` → `executeApiTranslate`（缓存 CacheStorage 7 天、合批 `libs/batchQueue.js` 默认等 400ms）→ `src/apis/trans.js:handleTranslate` → `genTransReq` → 后台发请求 → `parseTransRes`。
- 服务配置默认值 `src/config/api.js`；内置服务定义 `src/builtin-plugins/`；场景选服务 `src/config/serviceSelection.js`。
- 提示词占位符 `{{from}} {{to}} {{text}} {{segments}} {{glossary}}` 等，渲染在 `trans.js:renderPrompt`。

## 设置与存储

- 默认设置 `src/config/setting.js:DEFAULT_SETTING`，默认规则 `src/config/rules.js`。
- 存储 `src/libs/storage.js`（扩展用 `browser.storage.local`），React 侧 `src/hooks/Setting.js`。
- 页面已打开时只有 `transApis` 实时生效，其余设置需刷新页面。
- 同步：KISS-Worker / WebDAV / Gist（`src/libs/sync.js`），可加密。

## 字幕（`src/subtitle/`）

- `subtitle.js` 的 providers 只有 YouTube。
- `YouTubeCaptionProvider.js` 总控；`#acquire` 在 `autoTranslate` 关闭时直接返回 → 不开翻译拿不到原文。
- 导出在 `YouTubeSubtitleList.js`：双语 VTT、仅译文 VTT、原始 json3（`downloadRawSubtitleEvents`）；VTT 生成在 `vtt.js`。

## 已发现的小问题

- `src/libs/inputTranslate.js`：构造函数未保存 `uiLang`，`terminologyWarningHandler` 拿到 undefined。
- `translator.js`：`transStartHook`/`transEndHook` 共用 Sval 单例，并发可能互相覆盖（源码有 REVIEW 注释）。
- `src/libs/tranbox.js:update()` 上方注释已过时。
