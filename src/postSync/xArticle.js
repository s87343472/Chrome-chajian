// 文章同步：X 长文（x.com/compose/articles）。
// X 的编辑器是 Draft.js，只认真实的用户操作：脚本直接设置选区时图片会插到错误位置。
// 因此标题输入、定位占位符、删除占位符都通过 chrome.debugger 的 Input 域发出
// 「真实」的鼠标和键盘事件；正文和图片仍用 paste 事件送入（已实测可行）。
// 流程：正文里每张图替换成独立一段的占位符【配图N】→ 粘贴正文 →
// 逐张：选中占位符 → 粘贴图片文件 → 等上传完 → 删除占位符。

const PLACEHOLDER = (n) => `【配图${n}】`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** 把正文里的图片换成占位段落，返回新 HTML 和按顺序的图片地址。 */
export function replaceImagesWithPlaceholders(html) {
  const doc = new DOMParser().parseFromString(
    `<body>${html}</body>`,
    "text/html"
  );
  const images = [];
  doc.body.querySelectorAll("img[src]").forEach((img) => {
    images.push(img.getAttribute("src"));
    const p = doc.createElement("p");
    p.textContent = PLACEHOLDER(images.length);
    // 占位符必须独占一段，选中整段时才不会带上别的文字
    const parent = img.parentElement;
    if (parent && parent !== doc.body && parent.textContent.trim() === "") {
      parent.replaceWith(p);
    } else if (parent && parent !== doc.body) {
      // 图片和文字同段：占位段落放到该段之后，避免出现 <p> 嵌套
      parent.after(p);
      img.remove();
    } else {
      img.replaceWith(p);
    }
  });
  return { html: doc.body.innerHTML, images };
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1]);
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

/** 申请可选的 debugger 权限。必须在用户点击后尽快调用（需要用户手势）。 */
export function requestDebuggerPermission() {
  const api = globalThis.chrome?.permissions;
  if (!api) return Promise.resolve(false);
  return api.request({ permissions: ["debugger"] });
}

function createSession(tabId) {
  const dbg = globalThis.chrome.debugger;
  const target = { tabId };
  const send = (method, params = {}) => dbg.sendCommand(target, method, params);

  const evaluate = async (fn, ...args) => {
    // 函数在页面主环境执行；参数用 JSON 内联，返回值按值传回
    const expression = `(${fn.toString()})(...${JSON.stringify(args)})`;
    const res = await send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
      userGesture: true,
    });
    if (res.exceptionDetails) {
      throw new Error(
        res.exceptionDetails.exception?.description || "页面脚本出错"
      );
    }
    return res.result?.value;
  };

  const click = async (x, y, clickCount = 1) => {
    for (let i = 1; i <= clickCount; i++) {
      await send("Input.dispatchMouseEvent", {
        type: "mousePressed",
        x,
        y,
        button: "left",
        clickCount: i,
      });
      await send("Input.dispatchMouseEvent", {
        type: "mouseReleased",
        x,
        y,
        button: "left",
        clickCount: i,
      });
    }
  };

  const key = async (
    keyName,
    { code = keyName, keyCode, modifiers = 0, commands } = {}
  ) => {
    const base = {
      key: keyName,
      code,
      windowsVirtualKeyCode: keyCode,
      modifiers,
    };
    await send("Input.dispatchKeyEvent", {
      type: "rawKeyDown",
      ...base,
      ...(commands ? { commands } : {}),
    });
    await send("Input.dispatchKeyEvent", { type: "keyUp", ...base });
  };

  return {
    attach: () => dbg.attach(target, "1.3"),
    detach: () => dbg.detach(target).catch(() => {}),
    send,
    evaluate,
    click,
    key,
    insertText: (text) => send("Input.insertText", { text }),
  };
}

// ---- 以下函数在页面里执行，必须自包含 ----

// 正文编辑区：Draft.js 的内容容器；找不到时取面积最大的可编辑区域
function pageFindBody() {
  const pick = () => {
    const draft = document.querySelector('[data-contents="true"]');
    if (draft) return draft.closest('[contenteditable="true"]') || draft;
    let best = null;
    let area = 0;
    document.querySelectorAll('[contenteditable="true"]').forEach((el) => {
      const r = el.getBoundingClientRect();
      if (r.width * r.height > area) {
        area = r.width * r.height;
        best = el;
      }
    });
    return best;
  };
  const el = pick();
  if (!el) return null;
  el.scrollIntoView({ block: "center" });
  const r = el.getBoundingClientRect();
  return {
    x: r.left + Math.min(40, r.width / 2),
    y: r.top + Math.min(20, r.height / 2),
  };
}

// 标题区域：按占位提示、aria-label 查找；找到后返回中心坐标
function pageFindTitle() {
  const sels = [
    'textarea[placeholder*="标题"]',
    'textarea[placeholder*="Title" i]',
    'input[placeholder*="标题"]',
    'input[placeholder*="Title" i]',
    '[contenteditable="true"][aria-label*="Title" i]',
    '[contenteditable="true"][aria-label*="标题"]',
    '[data-testid*="title" i] textarea',
    '[data-testid*="title" i] [contenteditable="true"]',
  ];
  const el = sels.map((s) => document.querySelector(s)).find(Boolean);
  if (!el) return null;
  el.scrollIntoView({ block: "center" });
  const r = el.getBoundingClientRect();
  return { x: r.left + Math.min(40, r.width / 2), y: r.top + r.height / 2 };
}

// 草稿列表页上的「撰写」按钮
function pageFindComposeButton() {
  const words = [
    "撰写",
    "写文章",
    "新建",
    "Write",
    "Create",
    "New article",
    "Compose",
  ];
  const el = Array.from(
    document.querySelectorAll('button, a[role="link"], [role="button"]')
  ).find((b) => {
    const label =
      `${b.getAttribute("aria-label") || ""} ${b.textContent || ""}`.trim();
    return words.some((w) => label === w || label.startsWith(w));
  });
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
}

function pagePasteHtml(html, text) {
  const target = document.activeElement || document.body;
  const dt = new DataTransfer();
  dt.setData("text/html", html);
  dt.setData("text/plain", text);
  target.dispatchEvent(
    new ClipboardEvent("paste", {
      clipboardData: dt,
      bubbles: true,
      cancelable: true,
    })
  );
  return target.tagName;
}

// 定位占位符：滚动到可见位置，返回占位符文字末尾的坐标
function pageLocatePlaceholder(placeholder) {
  const root =
    document.querySelector('[data-contents="true"]') || document.body;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const i = n.data.indexOf(placeholder);
    if (i < 0) continue;
    n.parentElement.scrollIntoView({ block: "center" });
    const range = document.createRange();
    range.setStart(n, i);
    range.setEnd(n, i + placeholder.length);
    const rects = range.getClientRects();
    const last = rects[rects.length - 1];
    return { x: last.right - 2, y: last.top + last.height / 2 };
  }
  return null;
}

function pageSelectionText() {
  return (window.getSelection()?.toString() || "").trim();
}

function pagePasteFile(base64, type, name) {
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const file = new File([bytes], name, { type });
  const dt = new DataTransfer();
  dt.items.add(file);
  const target = document.activeElement || document.body;
  target.dispatchEvent(
    new ClipboardEvent("paste", {
      clipboardData: dt,
      bubbles: true,
      cancelable: true,
    })
  );
  return true;
}

// 进度：编辑器里图片数、是否仍有「上传中」提示、剩余占位符
function pageStatus() {
  const root =
    document
      .querySelector('[data-contents="true"]')
      ?.closest('[contenteditable="true"]') || document.body;
  const text = document.body.innerText || "";
  return {
    images: root.querySelectorAll("img").length,
    uploading: /正在上传|上传中|Uploading/i.test(text),
    placeholders: (root.innerText.match(/【配图\d+】/g) || []).length,
    textLength: root.innerText.length,
  };
}

// ---- 页面函数结束 ----

async function waitFor(fn, { timeout = 20000, interval = 500 } = {}) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const v = await fn();
    if (v) return v;
    await sleep(interval);
  }
  return null;
}

/**
 * 选中占位符：先三击整段（占位符独占一段，三击即选中整段），
 * 不对时退回「点末尾 + Shift+Home」。上传刚结束时第一次点击常选不中，所以重试。
 */
async function selectPlaceholder(s, placeholder) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const pos = await s.evaluate(pageLocatePlaceholder, placeholder);
    if (!pos) return false;
    await s.click(pos.x, pos.y, 3);
    await sleep(300);
    if ((await s.evaluate(pageSelectionText)) === placeholder) return true;
    await s.click(pos.x, pos.y, 1);
    await sleep(200);
    await s.key("Home", {
      keyCode: 36,
      modifiers: 8, // Shift
      // macOS 上 Home 默认滚动页面而不是移动光标，显式指定编辑命令
      commands: ["moveToBeginningOfLineAndModifySelection"],
    });
    await sleep(300);
    if ((await s.evaluate(pageSelectionText)) === placeholder) return true;
    await sleep(800);
  }
  return false;
}

/**
 * 在已打开的 X 长文标签页里填入标题、正文和图片。
 * @returns { steps: string[], status } 每步结果，供页面展示和用户反馈
 */
export async function fillXArticle(
  tabId,
  { title, html, text },
  { onProgress } = {}
) {
  const steps = [];
  const { html: bodyHtml, images } = replaceImagesWithPlaceholders(html);
  const s = createSession(tabId);
  await s.attach();
  try {
    await s.send("Page.bringToFront");

    // 1. 草稿列表页需要先点「撰写」进入编辑器
    onProgress?.("等待编辑器");
    let body = await waitFor(() => s.evaluate(pageFindBody), { timeout: 6000 });
    if (!body) {
      const btn = await s.evaluate(pageFindComposeButton);
      if (btn) {
        await s.click(btn.x, btn.y);
        steps.push("已点击撰写");
      }
      body = await waitFor(() => s.evaluate(pageFindBody), { timeout: 20000 });
    }
    if (!body) {
      steps.push("没找到正文编辑区，请在页面上手动点「撰写」后重新同步");
      return { steps, status: null };
    }

    // 2. 标题：真实点击 + 真实输入
    onProgress?.("填写标题");
    const titlePos = await s.evaluate(pageFindTitle);
    if (titlePos) {
      await s.click(titlePos.x, titlePos.y);
      await sleep(200);
      await s.insertText(title);
      steps.push("已填标题");
    } else {
      steps.push("没找到标题框，请手动填写标题");
    }

    // 3. 正文：点击获得焦点后粘贴 HTML
    onProgress?.("粘贴正文");
    body = await s.evaluate(pageFindBody);
    await s.click(body.x, body.y);
    await sleep(300);
    await s.evaluate(pagePasteHtml, bodyHtml, text);
    const pasted = await waitFor(
      async () =>
        (await s.evaluate(pageStatus)).textLength >
        Math.min(50, text.length / 2),
      { timeout: 8000 }
    );
    steps.push(pasted ? "已粘贴正文" : "正文粘贴后编辑器仍为空");
    if (!pasted) return { steps, status: await s.evaluate(pageStatus) };

    // 4. 逐张插图
    for (let i = 0; i < images.length; i++) {
      const placeholder = PLACEHOLDER(i + 1);
      onProgress?.(`插入图片 ${i + 1}/${images.length}`);
      let blob;
      try {
        // 扩展页面有跨域权限，直接下载图片，避开 X 页面的 CSP
        const res = await fetch(images[i], { credentials: "omit" });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        blob = await res.blob();
      } catch (err) {
        steps.push(`图${i + 1} 下载失败（${err.message}），占位符已保留`);
        continue;
      }
      if (!(await selectPlaceholder(s, placeholder))) {
        steps.push(`图${i + 1} 选不中占位符，已跳过`);
        continue;
      }
      const before = (await s.evaluate(pageStatus)).images;
      const type = blob.type || "image/png";
      const name = `image-${i + 1}.${(type.split("/")[1] || "png").replace("jpeg", "jpg")}`;
      await s.evaluate(pagePasteFile, await blobToBase64(blob), type, name);
      const uploaded = await waitFor(
        async () => {
          const st = await s.evaluate(pageStatus);
          return st.images > before && !st.uploading;
        },
        { timeout: 60000, interval: 1000 }
      );
      if (!uploaded) {
        steps.push(`图${i + 1} 上传超时，占位符已保留`);
        continue;
      }
      // 图片插在占位符之后；重新选中占位符，两次退格删掉文字和空段
      await sleep(800);
      if (await selectPlaceholder(s, placeholder)) {
        await s.key("Backspace", { keyCode: 8 });
        await sleep(150);
        await s.key("Backspace", { keyCode: 8 });
        await sleep(300);
      } else {
        steps.push(`图${i + 1} 已插入，但占位符没删掉，请手动删除`);
      }
    }

    // 5. 最终核对
    const status = await s.evaluate(pageStatus);
    steps.push(
      `核对：编辑器里 ${status.images} 张图（原文 ${images.length} 张），剩余占位符 ${status.placeholders} 个`
    );
    return { steps, status };
  } finally {
    await s.detach();
  }
}
