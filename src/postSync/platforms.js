// 文章同步：各平台的元信息和正文 HTML 转换。
// 转换都是纯函数（输入 HTML 字符串，输出 HTML 字符串），便于单测。
import { linksToFootnotes } from "./links";

function parse(html) {
  return new DOMParser().parseFromString(`<body>${html}</body>`, "text/html");
}

// 去掉源站带来的 class/style/data-*，平台编辑器对未知属性的处理不可预期
function stripAttributes(doc, keep = () => false) {
  doc.body.querySelectorAll("*").forEach((el) => {
    Array.from(el.attributes).forEach(({ name }) => {
      if (keep(el, name)) return;
      if (name === "class" || name === "style" || name.startsWith("data-")) {
        el.removeAttribute(name);
      }
    });
  });
}

function codeLanguage(pre) {
  const code = pre.querySelector("code");
  const cls = `${code?.className || ""} ${pre.className || ""}`;
  return cls.match(/language-([\w+#-]+)/)?.[1] || "";
}

/**
 * 知乎：表格要用 Draft.js 认的表格标记，代码块语言写在 pre[lang]，
 * 图片包一层 figure，否则编辑器会把图片当行内元素吞掉。外链保留（知乎会包跳转，可还原比对）。
 */
export function toZhihuHtml(html) {
  const doc = parse(html);
  doc.body.querySelectorAll("pre").forEach((pre) => {
    const lang = codeLanguage(pre);
    if (lang) pre.setAttribute("lang", lang);
  });
  stripAttributes(doc, (el, name) => el.tagName === "PRE" && name === "lang");
  doc.body.querySelectorAll("table").forEach((table) => {
    const tbody = doc.createElement("tbody");
    table.querySelectorAll("tr").forEach((tr) => tbody.appendChild(tr));
    table.replaceChildren(tbody);
    table.setAttribute("data-draft-node", "block");
    table.setAttribute("data-draft-type", "table");
    table.setAttribute("data-size", "normal");
    table.setAttribute("data-row-style", "normal");
  });
  doc.body.querySelectorAll("img").forEach((img) => {
    if (img.parentElement?.tagName === "FIGURE") return;
    const figure = doc.createElement("figure");
    // 图片单独占一段时，用 figure 替换整个段落，避免留下空段落
    const p = img.parentElement;
    if (p?.tagName === "P" && p.childNodes.length === 1) {
      p.replaceWith(figure);
    } else {
      img.replaceWith(figure);
    }
    figure.appendChild(img);
  });
  return doc.body.innerHTML;
}

// 公众号不吃外部 CSS，只认行内样式；这里给常用标签配一套朴素的默认样式
const WEIXIN_STYLES = {
  p: "margin:0 0 1em;line-height:1.75;font-size:15px;color:#333;",
  h1: "margin:1.2em 0 0.6em;font-size:22px;font-weight:bold;color:#222;",
  h2: "margin:1.2em 0 0.6em;font-size:20px;font-weight:bold;color:#222;",
  h3: "margin:1em 0 0.5em;font-size:17px;font-weight:bold;color:#222;",
  h4: "margin:1em 0 0.5em;font-size:16px;font-weight:bold;color:#222;",
  blockquote:
    "margin:1em 0;padding:0.5em 1em;border-left:4px solid #ddd;color:#666;background:#f7f7f7;",
  pre: "margin:1em 0;padding:1em;background:#f6f8fa;border-radius:4px;overflow-x:auto;font-size:13px;line-height:1.6;white-space:pre;",
  code: "font-family:Menlo,Consolas,monospace;font-size:13px;",
  ul: "margin:0 0 1em;padding-left:1.5em;",
  ol: "margin:0 0 1em;padding-left:1.5em;",
  li: "margin:0.3em 0;line-height:1.75;font-size:15px;color:#333;",
  table: "border-collapse:collapse;margin:1em 0;width:100%;",
  th: "border:1px solid #ddd;padding:6px 10px;background:#f6f8fa;font-weight:bold;",
  td: "border:1px solid #ddd;padding:6px 10px;",
  img: "max-width:100%;height:auto;display:block;margin:1em auto;",
  sup: "color:#888;font-size:12px;",
  hr: "border:none;border-top:1px solid #eee;margin:1.5em 0;",
};

/**
 * 公众号：外链转成文末脚注（正文外链不可点击，发布时还可能被拦截），
 * 再给每个元素写行内样式。行内 code 和代码块里的 code 样式不同。
 */
export function toWeixinHtml(html) {
  const { html: withFootnotes } = linksToFootnotes(html);
  const doc = parse(withFootnotes);
  stripAttributes(doc);
  doc.body.querySelectorAll("*").forEach((el) => {
    const tag = el.tagName.toLowerCase();
    let style = WEIXIN_STYLES[tag];
    if (tag === "code" && el.parentElement?.tagName !== "PRE") {
      style +=
        "padding:2px 4px;background:#f2f2f2;border-radius:3px;color:#c7254e;";
    }
    if (style) el.setAttribute("style", style);
  });
  return `<section style="margin:0 6px;">${doc.body.innerHTML}</section>`;
}

/**
 * X 长文：保留链接；X 编辑器不支持表格，表格转成每行一段的文字。
 */
export function toXHtml(html) {
  const doc = parse(html);
  stripAttributes(doc);
  doc.body.querySelectorAll("table").forEach((table) => {
    const frag = doc.createDocumentFragment();
    table.querySelectorAll("tr").forEach((tr) => {
      const p = doc.createElement("p");
      p.textContent = Array.from(tr.children)
        .map((c) => c.textContent.trim())
        .join(" | ");
      frag.appendChild(p);
    });
    table.replaceWith(frag);
  });
  return doc.body.innerHTML;
}

/**
 * 小红书长文：外链不可点击，转脚注；表格同 X 处理。
 */
export function toXiaohongshuHtml(html) {
  return toXHtml(linksToFootnotes(html).html);
}

/**
 * 平台清单。
 * - mode "api"：直接调用平台接口建草稿，图片转存到平台图床，完成后打开草稿编辑页
 * - mode "paste"：打开平台编辑页，把标题和正文粘贴进去（实验性，选择器需实测）
 * - linksClickable：平台正文外链是否可点击；不可点击的平台用脚注保留地址
 */
export const PLATFORMS = [
  {
    id: "zhihu",
    name: "知乎",
    mode: "api",
    linksClickable: true,
    transform: toZhihuHtml,
  },
  {
    id: "weixin",
    name: "公众号",
    mode: "api",
    linksClickable: false,
    transform: toWeixinHtml,
  },
  {
    id: "x",
    name: "X 长文",
    mode: "paste",
    linksClickable: true,
    editorUrl: "https://x.com/compose/articles",
    transform: toXHtml,
  },
  {
    id: "xiaohongshu",
    name: "小红书长文",
    mode: "paste",
    linksClickable: false,
    editorUrl:
      "https://creator.xiaohongshu.com/publish/publish?from=menu&target=article",
    transform: toXiaohongshuHtml,
  },
];

export const getPlatform = (id) => PLATFORMS.find((p) => p.id === id);
