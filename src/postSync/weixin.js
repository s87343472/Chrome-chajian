// 文章同步：微信公众号。调用公众号后台网页自己用的接口建图文草稿，借用已登录的 cookie。
// 流程：GET mp.weixin.qq.com 取 token → 逐张上传图片（filetransfer）→ operate_appmsg 建草稿。
import { withHeaderRules } from "./headerRules";
import { rehostImages } from "./images";

// 公众号接口校验来源，缺 Origin/Referer 会返回 200004（请求来源被拒）
const HEADER_RULES = [
  {
    urlFilter: "||mp.weixin.qq.com/cgi-bin/",
    headers: {
      Origin: "https://mp.weixin.qq.com",
      Referer: "https://mp.weixin.qq.com/",
    },
  },
];

// 常见错误码的人话解释
const ERRORS = {
  64507: "正文里有不允许的外链",
  64562: "正文里有不允许的外链",
  200003: "登录已过期，请重新登录公众号后台",
  200004: "请求来源被拒绝",
  64506: "保存失败，正文可能含有不支持的内容",
};

export function parseWeixinMeta(html) {
  // 已登录时 token 是纯数字。未登录页面里这些字段是空字符串，
  // 且页面后面的脚本里还有形如 t: ' + ... 的代码，所以只认数字，并要求账号名非空
  const token = html.match(/data:\s*\{[\s\S]*?\bt:\s*["'](\d+)["']/)?.[1];
  const userName = html.match(/user_name:\s*["']([^"']+)["']/)?.[1] || "";
  if (!token || !userName) return null;
  return {
    token,
    ticket: html.match(/ticket:\s*["']([^"']+)["']/)?.[1] || "",
    userName,
    svrTime:
      html.match(/time:\s*["'](\d+)["']/)?.[1] ||
      String(Math.floor(Date.now() / 1000)),
  };
}

async function uploadImage(meta, src) {
  // 先在扩展里下载图片（对象存储是公网地址），再以文件形式上传到公众号素材
  const imgRes = await fetch(src, { credentials: "omit" });
  if (!imgRes.ok) throw new Error(`图片下载失败 HTTP ${imgRes.status}`);
  const blob = await imgRes.blob();
  const ext = (blob.type.split("/")[1] || "jpg").replace("jpeg", "jpg");
  const now = Date.now();
  const name = `${now}.${ext}`;
  const form = new FormData();
  form.append("type", blob.type || "image/jpeg");
  form.append("id", String(now));
  form.append("name", name);
  form.append("lastModifiedDate", new Date().toString());
  form.append("size", String(blob.size));
  form.append("file", blob, name);
  const q = new URLSearchParams({
    action: "upload_material",
    f: "json",
    scene: "8",
    writetype: "doublewrite",
    groupid: "1",
    ticket_id: meta.userName,
    ticket: meta.ticket,
    svr_time: meta.svrTime,
    token: meta.token,
    lang: "zh_CN",
    seq: String(now),
    t: String(Math.random()),
  });
  const res = await fetch(
    `https://mp.weixin.qq.com/cgi-bin/filetransfer?${q}`,
    {
      method: "POST",
      credentials: "include",
      body: form,
    }
  );
  const data = await res.json();
  if (data.base_resp?.err_msg !== "ok" || !data.cdn_url) {
    throw new Error(`上传失败 ${data.base_resp?.ret ?? ""}`);
  }
  return data.cdn_url;
}

// 建草稿的表单字段。公众号后台要求字段齐全，未用到的留空；
// 字段表参考了开源项目 Wechatsync 对该接口的整理。
function draftForm(meta, title, content) {
  const empty = [
    "ad_video_transition0",
    "related_video0",
    "author0",
    "fileid0",
    "digest0",
    "sourceurl0",
    "cdn_url0",
    "cdn_235_1_url0",
    "cdn_1_1_url0",
    "cdn_url_back0",
    "crop_list0",
    "music_id0",
    "video_id0",
    "voteid0",
    "voteismlt0",
    "supervoteid0",
    "cardid0",
    "cardquantity0",
    "cardlimit0",
    "vid_type0",
    "shortvideofileid0",
    "releasefirst0",
    "platform0",
    "reprint_permit_type0",
    "allow_reprint0",
    "allow_reprint_modify0",
    "original_article_type0",
    "ori_white_list0",
    "free_content0",
    "ad_id0",
    "guide_words0",
    "share_copyright_url0",
    "source_article_type0",
    "reprint_recommend_title0",
    "reprint_recommend_content0",
    "share_video_id0",
    "share_voice_id0",
    "insert_ad_mode0",
    "AppMsgId",
  ];
  const form = new URLSearchParams({
    token: meta.token,
    lang: "zh_CN",
    f: "json",
    ajax: "1",
    random: String(Math.random()),
    count: "1",
    data_seq: "0",
    operate_from: "Chrome",
    isnew: "0",
    can_reward0: "0",
    is_video_recommend0: "-1",
    title0: title,
    writerid0: "0",
    auto_gen_digest0: "1",
    content0: content,
    need_open_comment0: "1",
    only_fans_can_comment0: "0",
    show_cover_pic0: "0",
    copyright_type0: "0",
    fee0: "0",
    is_share_copyright0: "0",
    share_page_type0: "0",
    share_imageinfo0: '{"list":[]}',
    dot0: "{}",
    categories_list0: "[]",
  });
  empty.forEach((k) => form.set(k, ""));
  return form;
}

export async function publishWeixinDraft({ title, html }, { onProgress } = {}) {
  return withHeaderRules(HEADER_RULES, async () => {
    onProgress?.("检查登录");
    const home = await fetch("https://mp.weixin.qq.com/", {
      credentials: "include",
    });
    const meta = parseWeixinMeta(await home.text());
    if (!meta)
      throw new Error("公众号后台未登录，请先在浏览器里登录 mp.weixin.qq.com");
    const images = await rehostImages(html, (src) => uploadImage(meta, src), {
      skip: (src) => /mmbiz\.qpic\.cn/.test(src),
      onProgress: (i, n) => onProgress?.(`转存图片 ${i}/${n}`),
    });
    onProgress?.("创建草稿");
    const res = await fetch(
      `https://mp.weixin.qq.com/cgi-bin/operate_appmsg?t=ajax-response&sub=create&type=77&token=${meta.token}&lang=zh_CN`,
      {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: draftForm(meta, title, images.html),
      }
    );
    const data = await res.json();
    if (!data.appMsgId) {
      const code = data.base_resp?.ret ?? data.ret;
      throw new Error(
        `公众号保存草稿失败：${ERRORS[code] || data.base_resp?.err_msg || code}`
      );
    }
    return {
      editUrl: `https://mp.weixin.qq.com/cgi-bin/appmsg?t=media/appmsg_edit&action=edit&type=77&appmsgid=${data.appMsgId}&token=${meta.token}&lang=zh_CN`,
      failedImages: images.failed,
    };
  });
}
