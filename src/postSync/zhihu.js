// 文章同步：知乎专栏。调用知乎网页版自己用的接口建草稿，借用浏览器里已登录的 cookie。
// 接口：POST /api/articles/drafts 建草稿，PATCH /api/articles/{id}/draft 写正文，
// POST /api/uploaded_images（url=图片地址）让知乎服务器抓取外链图片。
import { withHeaderRules } from "./headerRules";
import { rehostImages } from "./images";

// 知乎接口要求带 x-requested-with，否则返回 403
const HEADER_RULES = [
  {
    urlFilter: "||zhuanlan.zhihu.com/api/",
    headers: { "x-requested-with": "fetch" },
  },
  {
    urlFilter: "||www.zhihu.com/api/",
    headers: { "x-requested-with": "fetch" },
  },
];

async function request(url, init = {}) {
  const res = await fetch(url, { credentials: "include", ...init });
  const text = await res.text();
  if (res.status === 401 || res.status === 403) {
    throw new Error("知乎未登录或登录已过期，请先在浏览器里登录知乎");
  }
  if (!res.ok)
    throw new Error(`知乎接口出错：HTTP ${res.status} ${text.slice(0, 120)}`);
  try {
    return text ? JSON.parse(text) : {};
  } catch {
    throw new Error(`知乎接口返回异常：${text.slice(0, 120)}`);
  }
}

async function uploadImage(src) {
  const data = await request("https://zhuanlan.zhihu.com/api/uploaded_images", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ url: src, source: "article" }),
  });
  if (!data.src) throw new Error("知乎未返回图片地址");
  return data.src;
}

export async function publishZhihuDraft({ title, html }, { onProgress } = {}) {
  return withHeaderRules(HEADER_RULES, async () => {
    onProgress?.("检查登录");
    await request("https://www.zhihu.com/api/v4/me");
    onProgress?.("创建草稿");
    const draft = await request(
      "https://zhuanlan.zhihu.com/api/articles/drafts",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title, content: "", delta_time: 0 }),
      }
    );
    if (!draft.id) throw new Error("知乎创建草稿失败：没有返回草稿编号");
    const images = await rehostImages(html, uploadImage, {
      skip: (src) => /zhimg\.com/.test(src),
      onProgress: (i, n) => onProgress?.(`转存图片 ${i}/${n}`),
    });
    onProgress?.("写入正文");
    await request(`https://zhuanlan.zhihu.com/api/articles/${draft.id}/draft`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title, content: images.html }),
    });
    return {
      editUrl: `https://zhuanlan.zhihu.com/p/${draft.id}/edit`,
      failedImages: images.failed,
    };
  });
}
