# 个人魔改需求清单

> 状态：仅记录，尚未开始实现。逐条确认方案后再动手。

## 1. 多媒体资源下载（图片、视频、音频、GIF 等）

- 现状（已核对代码）：**没有**通用的媒体下载功能。现有的"下载"只有：
  - 图片翻译结果另存为 PNG（`src/libs/imageTranslate/downloadImage.js`）
  - YouTube 语音识别时分片音频导出（`src/subtitle/asr/AsrTaskPanel.js`，仅为 ASR 服务）
  - 字幕 VTT / JSON 导出（见第 5 条）
- 需要新做。站点重点同第 2 条：X、小红书、微信公众号、知乎（待确认）。

## 2. 跨平台同步文章（格式不丢）

- 参考：https://github.com/iuwy/aibeike-post-sync-assistant
- 目标平台：X、小红书、微信公众号、知乎
- 源博客系统：自建博客（非 WordPress / Hexo 等现成系统）。文章用 Markdown 编写。能否公开访问 / 有无 RSS 或 API、图片存放位置待确认。
- 现状：仓库里没有任何相关代码，需新做。

## 3. AFF 链接

- 不做关键词自动替换。
- 用途：跨平台同步时检查 AFF 链接——有没有被各平台吞掉、改写或漏掉，并支持补插。
- 依附于第 2 条实现。

## 4. 性能

- 症状：(a) 点"翻译"后要等很久才出译文；(b) 打开网页时因插件加载卡一下。
- 已核对的可疑点（待实测确认）：
  - (b) 内容脚本静态引入整套 React + MUI + 划词框 + 悬浮球 + 图片翻译 + 规则编辑器（`src/libs/translatorManager.js` 顶部 import），并且注入到**每个页面的每个 iframe**（manifest `all_frames`）。没用到的功能也会在每个页面加载。
  - (a) 只翻译进入视口的段落（IntersectionObserver）；合批默认等 400ms 凑一批；大模型服务默认非流式，要等整批返回才显示。
- 下一步：装依赖构建一次，量内容脚本体积，再在真实页面测点击到出译文的时间。

## 5. YouTube / X / B 站原始字幕

- 现状（已核对代码）：
  - 只支持 YouTube（`src/subtitle/subtitle.js` 的 providers 列表只有 YouTube）。B 站、X 没有任何代码。
  - YouTube 侧栏字幕列表里已有三个下载按钮（`src/subtitle/YouTubeSubtitleList.js`）：双语 VTT、仅译文 VTT、原始数据 JSON。
- 现有 YouTube 导出的限制：
  - 必须开着"字幕翻译"并配置可用的翻译服务才会去抓字幕（`runSubtitle` 无翻译服务直接报错；`#acquire` 在 `autoTranslate` 关闭时直接返回）。
  - "原始数据"是 YouTube 内部 json3 格式，不是 SRT / TXT，后期处理不方便。
  - 下载按钮只在侧栏字幕列表里，列表关着就找不到。
  - 没有纯原文的 SRT / VTT / TXT 导出。

## 备注

- 输入框写回逻辑 `smartReplaceText`（`src/libs/inputTranslate.js`）可复用到第 2、3 条。
