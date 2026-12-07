// 文章同步：把正文里的图片逐张转存到平台图床，并替换地址。
// 同一地址只上传一次；单张失败不中断，记录下来给用户看。

export async function rehostImages(
  html,
  upload,
  { skip = () => false, onProgress } = {}
) {
  const doc = new DOMParser().parseFromString(
    `<body>${html}</body>`,
    "text/html"
  );
  const imgs = Array.from(doc.body.querySelectorAll("img[src]")).filter(
    (img) => !skip(img.getAttribute("src"))
  );
  const done = new Map();
  const failed = [];
  for (let i = 0; i < imgs.length; i++) {
    const src = imgs[i].getAttribute("src");
    onProgress?.(i + 1, imgs.length);
    if (!done.has(src)) {
      try {
        done.set(src, await upload(src));
      } catch (err) {
        done.set(src, null);
        failed.push({ src, error: err.message });
      }
    }
    const url = done.get(src);
    if (url) imgs[i].setAttribute("src", url);
  }
  return { html: doc.body.innerHTML, failed, total: done.size };
}
