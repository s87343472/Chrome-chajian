// 文章同步：把博客原文（Markdown 或文章网页）整理成统一的文章对象。
// 文章对象 { title, html, markdown, sourceUrl }，后续各平台的转换都基于其中的 html。
import { markdownToHtml } from "./markdown";

/**
 * 拆出文件头部的 YAML front matter。只解析简单的 `key: value` 行，
 * 足够拿到 title / date / description；复杂结构（列表、嵌套）忽略。
 */
export function parseFrontMatter(markdown = "") {
  const text = String(markdown).replace(/^﻿/, "");
  const match = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  if (!match) return { meta: {}, body: text };
  const meta = {};
  for (const line of match[1].split(/\r?\n/)) {
    const kv = line.match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
    if (!kv) continue;
    meta[kv[1]] = kv[2].trim().replace(/^(['"])(.*)\1$/, "$2");
  }
  return { meta, body: text.slice(match[0].length) };
}

/**
 * 把相对地址改成绝对地址。同步到平台后页面域名变了，
 * 相对路径的图片和链接会全部失效，所以必须在源头补全。
 */
export function absolutizeUrls(html, baseUrl) {
  if (!baseUrl) return html;
  const doc = new DOMParser().parseFromString(
    `<body>${html}</body>`,
    "text/html"
  );
  const fix = (el, attr) => {
    const raw = el.getAttribute(attr);
    if (!raw || /^(data:|mailto:|tel:|#)/i.test(raw)) return;
    try {
      el.setAttribute(attr, new URL(raw, baseUrl).href);
    } catch {
      // 无法解析的地址原样保留，留给链接检查环节提示
    }
  };
  doc.querySelectorAll("a[href]").forEach((el) => fix(el, "href"));
  doc
    .querySelectorAll("img[src], video[src], source[src]")
    .forEach((el) => fix(el, "src"));
  return doc.body.innerHTML;
}

/**
 * 由 Markdown 文本构建文章。标题优先取 front matter 的 title，
 * 其次取正文第一个一级标题；取到一级标题时把它从正文去掉，避免平台上标题重复。
 */
export function articleFromMarkdown(
  markdown,
  { sourceUrl = "", fileName = "" } = {}
) {
  const { meta, body } = parseFrontMatter(markdown);
  let title = meta.title || "";
  let content = body;
  if (!title) {
    const h1 = content.match(/^\s*#\s+(.+?)\s*#*\s*$/m);
    if (h1) {
      title = h1[1];
      content = content.replace(h1[0], "");
    }
  }
  if (!title && fileName) title = fileName.replace(/\.(md|markdown)$/i, "");
  const html = absolutizeUrls(markdownToHtml(content), sourceUrl);
  return { title: title.trim(), html, markdown: content, sourceUrl };
}

// 常见博客正文容器，按优先级排列；都找不到时退回到文字最多的块
const CONTENT_SELECTORS = [
  "article .post-content",
  "article .entry-content",
  ".post-content",
  ".entry-content",
  ".article-content",
  ".markdown-body",
  "article",
  "main",
];

function pickContentRoot(doc) {
  for (const sel of CONTENT_SELECTORS) {
    const el = doc.querySelector(sel);
    if (el && el.textContent.trim().length > 200) return el;
  }
  let best = doc.body;
  let bestLen = 0;
  doc.querySelectorAll("div, section").forEach((el) => {
    const len = Array.from(el.querySelectorAll(":scope > p")).reduce(
      (sum, p) => sum + p.textContent.length,
      0
    );
    if (len > bestLen) {
      best = el;
      bestLen = len;
    }
  });
  return best;
}

/**
 * 找文章网页里声明的 Markdown 原文地址。
 * 约定：博客在文章页 <head> 里加
 *   <link rel="alternate" type="text/markdown" href="/posts/xxx.md">
 */
export function findMarkdownAlternate(doc, pageUrl) {
  const link = doc.querySelector(
    'link[rel="alternate"][type="text/markdown"][href]'
  );
  if (!link) return "";
  try {
    return new URL(link.getAttribute("href"), pageUrl).href;
  } catch {
    return "";
  }
}

/** 从文章网页 HTML 提取标题和正文（没有 Markdown 原文时的兜底）。 */
export function articleFromPageHtml(pageHtml, pageUrl) {
  const doc = new DOMParser().parseFromString(pageHtml, "text/html");
  const root = pickContentRoot(doc).cloneNode(true);
  // 去掉正文容器里常见的非正文元素
  root
    .querySelectorAll(
      "script, style, noscript, nav, footer, form, iframe, .comments, #comments, .share, .toc"
    )
    .forEach((el) => el.remove());
  const h1 = root.querySelector("h1") || doc.querySelector("h1");
  const ogTitle = doc
    .querySelector('meta[property="og:title"]')
    ?.getAttribute("content");
  const title = (h1?.textContent || ogTitle || doc.title || "").trim();
  if (h1 && root.contains(h1)) h1.remove();
  // 懒加载图片常把真实地址放在 data-src 里
  root.querySelectorAll("img").forEach((img) => {
    const lazy =
      img.getAttribute("data-src") || img.getAttribute("data-original");
    if (lazy) img.setAttribute("src", lazy);
  });
  return {
    title,
    html: absolutizeUrls(root.innerHTML, pageUrl),
    markdown: "",
    sourceUrl: pageUrl,
  };
}

/**
 * 按文章 URL 获取文章：优先用页面声明的 Markdown 原文，没有就从网页提取。
 * 扩展页面拥有 <all_urls> 权限，可以直接跨域 fetch。
 */
export async function fetchArticle(url, fetchImpl = fetch) {
  const res = await fetchImpl(url, { credentials: "omit" });
  if (!res.ok) throw new Error(`获取文章失败：HTTP ${res.status}`);
  const contentType = res.headers.get("content-type") || "";
  const text = await res.text();
  // 直接给的就是 .md 地址
  if (
    /markdown|text\/plain/.test(contentType) ||
    /\.(md|markdown)(\?|$)/i.test(url)
  ) {
    return {
      ...articleFromMarkdown(text, { sourceUrl: url }),
      from: "markdown",
    };
  }
  const doc = new DOMParser().parseFromString(text, "text/html");
  const mdUrl = findMarkdownAlternate(doc, url);
  if (mdUrl) {
    const mdRes = await fetchImpl(mdUrl, { credentials: "omit" });
    if (mdRes.ok) {
      const article = articleFromMarkdown(await mdRes.text(), {
        sourceUrl: url,
      });
      // 原文没写标题时沿用网页标题
      if (!article.title) article.title = articleFromPageHtml(text, url).title;
      return { ...article, from: "markdown" };
    }
  }
  return { ...articleFromPageHtml(text, url), from: "html" };
}
