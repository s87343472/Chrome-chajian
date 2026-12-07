// 文章同步：链接收集、平台改写还原、同步前后比对，以及把外链转成文末脚注。

/**
 * 平台会把外链包一层跳转。比对前先还原成原始地址，否则会被误判为「被改写」。
 * 只能还原能从地址本身解出原链接的情况；X 的 t.co 短链解不出来，按「改写」报告。
 */
const REDIRECT_PARAMS = [
  // 知乎：https://link.zhihu.com/?target=https%3A//example.com
  { host: /(^|\.)link\.zhihu\.com$/, param: "target" },
  // 微信：外链跳转中间页
  { host: /(^|\.)weixin110\.qq\.com$/, param: "url" },
  // 小红书 / 其他常见中转
  { host: /(^|\.)xiaohongshu\.com$/, param: "redirect" },
];

export function unwrapRedirect(href) {
  let url;
  try {
    url = new URL(href);
  } catch {
    return href;
  }
  for (const { host, param } of REDIRECT_PARAMS) {
    if (host.test(url.hostname) && url.searchParams.get(param)) {
      // 知乎会把 https:// 编码成 https%3A//，解码后仍可能缺一个斜杠
      return url.searchParams.get(param).replace(/^(https?:)\/(?!\/)/, "$1//");
    }
  }
  return href;
}

/**
 * 规范化地址用于比对：去掉协议差异、末尾斜杠和锚点，参数保持原样。
 * AFF 的追踪参数（ref、aff、utm 等）必须保留，被平台删掉正是要抓的问题。
 */
export function normalizeUrl(href) {
  const raw = unwrapRedirect(String(href || "").trim());
  try {
    const url = new URL(raw);
    url.hash = "";
    let s = url.href.replace(/^https?:\/\//, "");
    if (s.endsWith("/") && !url.search) s = s.slice(0, -1);
    return s;
  } catch {
    return raw;
  }
}

function isExternal(href) {
  return /^https?:\/\//i.test(href || "");
}

/** 收集一段 HTML 中所有外链，按出现顺序，去重。 */
export function collectLinks(html) {
  const doc = new DOMParser().parseFromString(
    `<body>${html}</body>`,
    "text/html"
  );
  return collectLinksFromRoot(doc.body);
}

export function collectLinksFromRoot(root) {
  const seen = new Set();
  const links = [];
  root.querySelectorAll("a[href]").forEach((a) => {
    const href = a.getAttribute("href");
    if (!isExternal(href)) return;
    const key = normalizeUrl(href);
    if (seen.has(key)) return;
    seen.add(key);
    links.push({ href, text: a.textContent.trim(), key });
  });
  return links;
}

/**
 * AFF 判断：地址包含任一用户配置的特征（域名片段或参数片段，如
 * "aff="、"ref="、"amazon."）即视为 AFF 链接。不区分大小写。
 */
export function isAffLink(href, patterns = []) {
  const s = String(href || "").toLowerCase();
  return patterns.some((p) => p && s.includes(String(p).toLowerCase()));
}

/**
 * 比对同步前后的链接。
 * - ok：平台上能找到同一地址（含可还原的跳转包装）
 * - rewritten：链接文字还在，但地址变了（例如参数被删、换成短链）
 * - missing：平台上找不到这个链接
 * text 用于在 rewritten 时说明变成了什么；正文以脚注形式保留的链接
 * 不在 <a> 里，需要额外检查纯文本中是否包含该地址。
 */
export function compareLinks(expected, actual, { plainText = "" } = {}) {
  const actualByKey = new Map(actual.map((l) => [normalizeUrl(l.href), l]));
  const actualByText = new Map(
    actual.filter((l) => l.text).map((l) => [l.text, l])
  );
  const text = plainText.replace(/\s+/g, "");
  return expected.map((link) => {
    const key = normalizeUrl(link.href);
    if (actualByKey.has(key)) return { ...link, status: "ok" };
    // 脚注形式：地址以纯文本出现在文末
    if (text && text.includes(link.href.replace(/\s+/g, ""))) {
      return { ...link, status: "ok", asText: true };
    }
    const sameText = link.text && actualByText.get(link.text);
    if (sameText) {
      return { ...link, status: "rewritten", actualHref: sameText.href };
    }
    return { ...link, status: "missing" };
  });
}

/**
 * 把外链转成脚注：正文里链接变成「文字[n]」，文末追加「链接」一节列出完整地址。
 * 用于公众号、小红书这类正文外链不可点击的平台，读者可以复制地址。
 * 同一地址重复出现时复用同一个编号。
 */
export function linksToFootnotes(html, { heading = "文中链接" } = {}) {
  const doc = new DOMParser().parseFromString(
    `<body>${html}</body>`,
    "text/html"
  );
  const numbers = new Map();
  const list = [];
  doc.body.querySelectorAll("a[href]").forEach((a) => {
    const href = a.getAttribute("href");
    if (!isExternal(href)) {
      a.replaceWith(...a.childNodes);
      return;
    }
    const key = normalizeUrl(href);
    if (!numbers.has(key)) {
      numbers.set(key, list.length + 1);
      list.push({ href, text: a.textContent.trim() });
    }
    const n = numbers.get(key);
    const sup = doc.createElement("sup");
    sup.textContent = `[${n}]`;
    // 链接文字本身就是地址时不再重复显示文字
    if (a.textContent.trim() === href) {
      a.replaceWith(sup);
    } else {
      a.replaceWith(...a.childNodes, sup);
    }
  });
  if (list.length) {
    const h = doc.createElement("h3");
    h.textContent = heading;
    doc.body.appendChild(h);
    list.forEach((item, i) => {
      const p = doc.createElement("p");
      const label =
        item.text && item.text !== item.href ? `${item.text}：` : "";
      p.textContent = `[${i + 1}] ${label}${item.href}`;
      doc.body.appendChild(p);
    });
  }
  return { html: doc.body.innerHTML, footnotes: list };
}
