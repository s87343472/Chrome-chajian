// 文章同步：注入到平台编辑页里执行的函数。
// 这些函数会被 chrome.scripting.executeScript 序列化后送进页面，
// 因此必须完全自包含：不能引用本文件以外的任何变量或 import。

/**
 * 读回编辑器内容，供链接检查使用。
 * 各平台编辑器结构不同且常改版，这里不依赖具体选择器：
 * 在页面和同源 iframe 里找文字最多的可编辑区域，认定为正文。
 */
export function readEditorInPage() {
  const candidates = [];
  const collect = (doc) => {
    doc
      .querySelectorAll(
        '[contenteditable="true"], .ProseMirror, .public-DraftEditor-content'
      )
      .forEach((el) => candidates.push(el));
    doc.querySelectorAll("iframe").forEach((frame) => {
      try {
        const inner = frame.contentDocument;
        // 老版公众号编辑器（UEditor）把正文放在 iframe 的 body 里
        if (inner?.body?.isContentEditable) candidates.push(inner.body);
        else if (inner) collect(inner);
      } catch {
        // 跨域 iframe 读不到，跳过
      }
    });
  };
  collect(document);
  let root = null;
  let best = -1;
  candidates.forEach((el) => {
    const len = el.innerText?.length || 0;
    if (len > best) {
      best = len;
      root = el;
    }
  });
  if (!root) return { found: false, links: [], text: "", images: 0 };
  const links = Array.from(root.querySelectorAll("a[href]")).map((a) => ({
    href: a.href,
    text: a.textContent.trim(),
  }));
  return {
    found: true,
    links,
    text: root.innerText || "",
    images: root.querySelectorAll("img").length,
  };
}

/**
 * 在编辑页里填入标题和正文（X 长文、小红书长文用）。
 * 正文用模拟粘贴：构造带 text/html 的 ClipboardEvent 派发到编辑器，
 * 交给编辑器自己的粘贴逻辑解析格式，比直接改 DOM 更不容易被编辑器状态覆盖。
 * 返回每一步的结果，方便用户反馈时定位是哪一步失败。
 */
export async function fillEditorInPage({
  title,
  html,
  text,
  timeoutMs = 20000,
}) {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const steps = [];
  const deadline = Date.now() + timeoutMs;

  const titleSelectors = [
    'textarea[placeholder*="标题"]',
    'input[placeholder*="标题"]',
    'textarea[placeholder*="Title" i]',
    'input[placeholder*="Title" i]',
    '[contenteditable="true"][aria-label*="Title" i]',
    '[contenteditable="true"][data-placeholder*="标题"]',
    '[contenteditable="true"][placeholder*="标题"]',
  ];
  const findTitle = () =>
    titleSelectors.map((s) => document.querySelector(s)).find(Boolean);
  // 正文取面积最大的可编辑区域，且不能是标题框
  const findBody = (titleEl) => {
    let best = null;
    let bestArea = 0;
    document
      .querySelectorAll('[contenteditable="true"], .ProseMirror')
      .forEach((el) => {
        if (titleEl && (el === titleEl || el.contains(titleEl))) return;
        const r = el.getBoundingClientRect();
        const area = r.width * Math.max(r.height, 1);
        if (area > bestArea) {
          bestArea = area;
          best = el;
        }
      });
    return best;
  };

  let titleEl;
  let bodyEl;
  while (Date.now() < deadline) {
    titleEl = findTitle();
    bodyEl = findBody(titleEl);
    if (bodyEl) break;
    await sleep(500);
  }
  if (!bodyEl) {
    return { ok: false, steps: [...steps, "没找到正文编辑区"] };
  }

  if (titleEl) {
    titleEl.focus();
    if (titleEl.tagName === "INPUT" || titleEl.tagName === "TEXTAREA") {
      // React 受控输入框要走原生 setter，直接改 value 不会触发状态更新
      const proto =
        titleEl.tagName === "INPUT"
          ? HTMLInputElement.prototype
          : HTMLTextAreaElement.prototype;
      Object.getOwnPropertyDescriptor(proto, "value").set.call(titleEl, title);
      titleEl.dispatchEvent(new Event("input", { bubbles: true }));
      titleEl.dispatchEvent(new Event("change", { bubbles: true }));
    } else {
      document.execCommand("selectAll", false);
      document.execCommand("insertText", false, title);
    }
    steps.push("已填标题");
  } else {
    steps.push("没找到标题框，请手动填写标题");
  }

  bodyEl.focus();
  const dt = new DataTransfer();
  dt.setData("text/html", html);
  dt.setData("text/plain", text);
  const pasteEvent = new ClipboardEvent("paste", {
    clipboardData: dt,
    bubbles: true,
    cancelable: true,
  });
  bodyEl.dispatchEvent(pasteEvent);
  await sleep(1500);
  // 编辑器没处理模拟粘贴时（正文仍几乎为空），退回 insertHTML
  if ((bodyEl.innerText || "").trim().length < Math.min(20, text.length / 2)) {
    document.execCommand("insertHTML", false, html);
    steps.push("模拟粘贴无效，改用插入 HTML");
  } else {
    steps.push("已粘贴正文");
  }
  return { ok: true, steps };
}
