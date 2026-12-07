// 文章同步：本功能自己的设置（目前只有 AFF 链接特征），独立存储，不混入翻译设置。
import browser from "webextension-polyfill";

const KEY = "KISS-Translator_postsync";

export async function loadPostSyncSetting() {
  const data = await browser.storage.local.get(KEY);
  return { affPatterns: [], ...(data?.[KEY] || {}) };
}

export async function savePostSyncSetting(setting) {
  await browser.storage.local.set({ [KEY]: setting });
}
