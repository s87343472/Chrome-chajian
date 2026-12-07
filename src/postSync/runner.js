// 文章同步：调度。按平台走接口建草稿或打开编辑页粘贴，最后读回编辑器内容做链接检查。
import browser from "webextension-polyfill";
import { getPlatform } from "./platforms";
import { collectLinks, compareLinks } from "./links";
import { publishZhihuDraft } from "./zhihu";
import { publishWeixinDraft } from "./weixin";
import { fillEditorInPage, readEditorInPage } from "./editorScripts";
import { fillXArticle } from "./xArticle";

const PUBLISHERS = { zhihu: publishZhihuDraft, weixin: publishWeixinDraft };

function waitTabComplete(tabId, timeoutMs = 30000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      browser.tabs.onUpdated.removeListener(listener);
      reject(new Error("页面加载超时"));
    }, timeoutMs);
    function listener(id, info) {
      if (id === tabId && info.status === "complete") {
        clearTimeout(timer);
        browser.tabs.onUpdated.removeListener(listener);
        resolve();
      }
    }
    browser.tabs.onUpdated.addListener(listener);
    // 监听挂上之前可能已经加载完
    browser.tabs.get(tabId).then((tab) => {
      if (tab.status === "complete") listener(tabId, { status: "complete" });
    });
  });
}

async function runInTab(tabId, func, args = []) {
  const [res] = await browser.scripting.executeScript({
    target: { tabId },
    func,
    args,
  });
  return res?.result;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 编辑器常在页面 load 之后才异步渲染内容，读回前轮询到读出正文为止
async function readBack(tabId, { tries = 10, interval = 1500 } = {}) {
  let last = null;
  for (let i = 0; i < tries; i++) {
    last = await runInTab(tabId, readEditorInPage).catch(() => null);
    if (last?.found && last.text.trim().length > 20) return last;
    await sleep(interval);
  }
  return last;
}

/**
 * 检查某个已打开标签页里的链接。用户在编辑页手动改过内容后也可以重新检查。
 */
export async function checkLinksInTab(tabId, expectedLinks) {
  const page = await readBack(tabId, { tries: 2, interval: 500 });
  if (!page?.found) return { found: false, results: [] };
  return {
    found: true,
    images: page.images,
    results: compareLinks(expectedLinks, page.links, { plainText: page.text }),
  };
}

/**
 * 同步到一个平台。
 * @param article { title, html } 源文章
 * @param onProgress (text) => void
 * @returns { tabId, editUrl, steps, failedImages, check }
 */
export async function syncToPlatform(platformId, article, { onProgress } = {}) {
  const platform = getPlatform(platformId);
  const html = platform.transform(article.html);
  // 期望链接取自转换后的正文：脚注平台的链接以纯文本存在，比对时按纯文本匹配
  const expectedLinks = collectLinks(article.html);
  const result = { steps: [], failedImages: [] };

  if (platform.mode === "api") {
    const { editUrl, failedImages } = await PUBLISHERS[platformId](
      { title: article.title, html },
      { onProgress }
    );
    result.editUrl = editUrl;
    result.failedImages = failedImages;
    onProgress?.("打开草稿");
    const tab = await browser.tabs.create({ url: editUrl, active: false });
    result.tabId = tab.id;
    await waitTabComplete(tab.id);
  } else {
    onProgress?.("打开编辑页");
    const tab = await browser.tabs.create({
      url: platform.editorUrl,
      active: true,
    });
    result.tabId = tab.id;
    await waitTabComplete(tab.id);
    onProgress?.("填写内容");
    const text =
      new DOMParser().parseFromString(html, "text/html").body.textContent || "";
    if (platformId === "x") {
      // X 长文：用 debugger 发真实点击和按键，逐张插图（见 xArticle.js）
      const fill = await fillXArticle(
        tab.id,
        { title: article.title, html, text },
        { onProgress }
      );
      result.steps = fill.steps;
    } else {
      const fill = await runInTab(tab.id, fillEditorInPage, [
        { title: article.title, html, text },
      ]);
      result.steps = fill?.steps || ["填写脚本没有返回结果"];
    }
    result.editUrl = platform.editorUrl;
  }

  onProgress?.("检查链接");
  const page = await readBack(result.tabId);
  result.check = page?.found
    ? {
        found: true,
        images: page.images,
        results: compareLinks(expectedLinks, page.links, {
          plainText: page.text,
        }),
      }
    : { found: false, results: [] };
  result.expectedLinks = expectedLinks;
  return result;
}
