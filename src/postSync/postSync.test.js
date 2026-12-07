// 扩展 API 在测试环境不存在，这里只测纯逻辑
jest.mock("webextension-polyfill", () => ({}));

// 测试里用极简替身代替真正的 Markdown 渲染（unified 为纯 ESM，Jest 无法加载）
jest.mock("./markdown", () => ({
  markdownToHtml: (md) =>
    md
      .trim()
      .split(/\n{2,}/)
      .map((block) => {
        if (block.startsWith("|")) return "<table><tr><td>t</td></tr></table>";
        if (block.startsWith("```js"))
          return '<pre><code class="language-js">code</code></pre>';
        if (block.startsWith("# ")) return `<h1>${block.slice(2)}</h1>`;
        return `<p>${block
          .replace(/!\[([^\]]*)\]\(([^)]+)\)/g, '<img alt="$1" src="$2">')
          .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2">$1</a>')}</p>`;
      })
      .join(""),
}));

import {
  parseFrontMatter,
  articleFromMarkdown,
  articleFromPageHtml,
  fetchArticle,
} from "./article";
import {
  unwrapRedirect,
  normalizeUrl,
  collectLinks,
  compareLinks,
  isAffLink,
  linksToFootnotes,
} from "./links";
import { toZhihuHtml, toWeixinHtml, toXHtml } from "./platforms";

const MD = `---
title: "我的文章"
date: 2026-12-01
---

正文第一段，有个[推荐链接](https://example.com/buy?aff=abc123)。

![配图](/img/a.png)

| 列1 | 列2 |
| --- | --- |
| a | b |

\`\`\`js
const a = 1;
\`\`\`
`;

describe("article", () => {
  test("parses front matter", () => {
    const { meta, body } = parseFrontMatter(MD);
    expect(meta.title).toBe("我的文章");
    expect(meta.date).toBe("2026-12-01");
    expect(body.startsWith("\n正文")).toBe(true);
  });

  test("builds article from markdown with absolute urls and gfm", () => {
    const a = articleFromMarkdown(MD, {
      sourceUrl: "https://blog.example.com/posts/x",
    });
    expect(a.title).toBe("我的文章");
    expect(a.html).toContain('src="https://blog.example.com/img/a.png"');
    expect(a.html).toContain("<table>");
    expect(a.html).toContain('class="language-js"');
    expect(a.html).toContain("https://example.com/buy?aff=abc123");
  });

  test("takes first h1 as title and removes it from body", () => {
    const a = articleFromMarkdown("# 标题\n\n内容");
    expect(a.title).toBe("标题");
    expect(a.html).not.toContain("<h1>");
  });

  test("extracts article from page html", () => {
    const page = `<html><head><title>站点</title></head><body><nav>菜单</nav>
      <article><h1>网页标题</h1><p>${"长内容".repeat(80)}</p>
      <img data-src="/lazy.png" src="placeholder.gif"><script>x()</script></article></body></html>`;
    const a = articleFromPageHtml(page, "https://blog.example.com/p/1");
    expect(a.title).toBe("网页标题");
    expect(a.html).not.toContain("<script>");
    expect(a.html).not.toContain("菜单");
    expect(a.html).toContain('src="https://blog.example.com/lazy.png"');
  });

  test("fetchArticle prefers markdown alternate link", async () => {
    const page = `<html><head><link rel="alternate" type="text/markdown" href="/p/1.md"></head><body><article><h1>网页</h1></article></body></html>`;
    const responses = {
      "https://blog.example.com/p/1": [page, "text/html"],
      "https://blog.example.com/p/1.md": [
        "# 原文标题\n\n原文",
        "text/markdown",
      ],
    };
    const fakeFetch = async (url) => ({
      ok: true,
      headers: { get: () => responses[url][1] },
      text: async () => responses[url][0],
    });
    const a = await fetchArticle("https://blog.example.com/p/1", fakeFetch);
    expect(a.from).toBe("markdown");
    expect(a.title).toBe("原文标题");
  });
});

describe("links", () => {
  test("unwraps zhihu redirect", () => {
    expect(
      unwrapRedirect(
        "https://link.zhihu.com/?target=https%3A//example.com/buy%3Faff%3Dabc"
      )
    ).toBe("https://example.com/buy?aff=abc");
  });

  test("normalizes protocol, slash and hash but keeps query", () => {
    expect(normalizeUrl("http://a.com/x/#top")).toBe("a.com/x");
    expect(normalizeUrl("https://a.com/x?ref=1")).toBe("a.com/x?ref=1");
  });

  test("detects aff links by pattern", () => {
    expect(isAffLink("https://a.com/?AFF=1", ["aff="])).toBe(true);
    expect(isAffLink("https://a.com/", ["aff="])).toBe(false);
  });

  test("compares links: ok, rewritten, missing, footnote text", () => {
    const expected = collectLinks(
      '<a href="https://a.com/x?aff=1">买</a><a href="https://b.com/">文档</a><a href="https://c.com/z">工具</a><a href="https://d.com/q">脚注</a>'
    );
    const actual = collectLinks(
      '<a href="https://link.zhihu.com/?target=https%3A//a.com/x%3Faff%3D1">买</a><a href="https://t.co/abc">文档</a>'
    );
    const res = compareLinks(expected, actual, {
      plainText: "[1] 脚注：https://d.com/q",
    });
    expect(res.map((r) => r.status)).toEqual([
      "ok",
      "rewritten",
      "missing",
      "ok",
    ]);
    expect(res[1].actualHref).toBe("https://t.co/abc");
    expect(res[3].asText).toBe(true);
  });

  test("converts links to footnotes with shared numbers", () => {
    const { html, footnotes } = linksToFootnotes(
      '<p><a href="https://a.com/x">甲</a>和<a href="https://a.com/x">再次</a>，<a href="https://b.com/">https://b.com/</a>，<a href="#h">锚点</a></p>'
    );
    expect(footnotes).toHaveLength(2);
    expect(html).toContain("甲<sup>[1]</sup>");
    expect(html).toContain("再次<sup>[1]</sup>");
    expect(html).toContain("，<sup>[2]</sup>");
    expect(html).not.toContain("<a ");
    expect(html).toContain("[1] 甲：https://a.com/x");
    expect(html).toContain("[2] https://b.com/");
  });
});

describe("platforms", () => {
  const SRC =
    '<p class="x">看<a href="https://a.com/?aff=1">这里</a></p><p><img src="https://cdn.com/1.png"></p>' +
    "<table><thead><tr><th>甲</th></tr></thead><tbody><tr><td>1</td></tr></tbody></table>" +
    '<pre><code class="language-py">print(1)</code></pre>';

  test("zhihu: draft table, figure, pre lang, keeps links", () => {
    const html = toZhihuHtml(SRC);
    expect(html).toContain('data-draft-type="table"');
    expect(html).toContain(
      "<tbody><tr><th>甲</th></tr><tr><td>1</td></tr></tbody>"
    );
    expect(html).toContain(
      '<figure><img src="https://cdn.com/1.png"></figure>'
    );
    expect(html).toContain('<pre lang="py"><code>');
    expect(html).toContain('href="https://a.com/?aff=1"');
    expect(html).not.toContain('class="x"');
  });

  test("weixin: footnotes and inline styles", () => {
    const html = toWeixinHtml(SRC);
    expect(html).not.toContain("<a ");
    expect(html).toContain("[1] 这里：https://a.com/?aff=1");
    expect(html).toMatch(/<p style="[^"]*font-size:15px/);
    expect(html).toMatch(/<pre style="[^"]*white-space:pre/);
  });

  test("x: table flattened to text rows", () => {
    const html = toXHtml(SRC);
    expect(html).not.toContain("<table");
    expect(html).toContain("<p>甲</p><p>1</p>");
    expect(html).toContain('href="https://a.com/?aff=1"');
  });
});

describe("x article placeholders", () => {
  test("replaces images with standalone placeholder paragraphs", () => {
    const { replaceImagesWithPlaceholders } = require("./xArticle");
    const { html, images } = replaceImagesWithPlaceholders(
      '<p>前</p><p><img src="https://cdn.com/a.png"></p><p>文字<img src="https://cdn.com/b.png"></p>'
    );
    expect(images).toEqual(["https://cdn.com/a.png", "https://cdn.com/b.png"]);
    expect(html).toBe("<p>前</p><p>【配图1】</p><p>文字</p><p>【配图2】</p>");
  });
});

describe("weixin login detection", () => {
  const { parseWeixinMeta } = require("./weixin");
  test("logged-out page is not mistaken for a token", () => {
    const html = `data: { t: "", ticket: "", user_name: "", time: "" }; x = { t: ' + (-activeBizIndex * 160) + ' }`;
    expect(parseWeixinMeta(html)).toBeNull();
  });
  test("logged-in page yields token and user", () => {
    const html = `data: { t: "123456789", ticket: "abc", user_name: "gh_1", time: "1700000000" }`;
    expect(parseWeixinMeta(html)).toEqual({
      token: "123456789",
      ticket: "abc",
      userName: "gh_1",
      svrTime: "1700000000",
    });
  });
});
