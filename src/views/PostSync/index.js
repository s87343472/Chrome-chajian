// 文章同步页面：取文章 → 预览 → 逐个平台同步 → 查看链接检查结果。
import { useEffect, useMemo, useRef, useState } from "react";
import DOMPurify from "dompurify";
import CssBaseline from "@mui/material/CssBaseline";
import Container from "@mui/material/Container";
import Stack from "@mui/material/Stack";
import Paper from "@mui/material/Paper";
import Typography from "@mui/material/Typography";
import TextField from "@mui/material/TextField";
import Button from "@mui/material/Button";
import Chip from "@mui/material/Chip";
import Alert from "@mui/material/Alert";
import Link from "@mui/material/Link";
import Box from "@mui/material/Box";
import { fetchArticle, articleFromMarkdown } from "../../postSync/article";
import { collectLinks, isAffLink } from "../../postSync/links";
import { PLATFORMS } from "../../postSync/platforms";
import { syncToPlatform, checkLinksInTab } from "../../postSync/runner";
import { requestDebuggerPermission } from "../../postSync/xArticle";
import {
  loadPostSyncSetting,
  savePostSyncSetting,
} from "../../postSync/storage";

const STATUS_TEXT = { ok: "正常", rewritten: "被改写", missing: "丢失" };
const STATUS_COLOR = { ok: "success", rewritten: "warning", missing: "error" };

function SourcePanel({ onArticle }) {
  const [url, setUrl] = useState("");
  const [markdown, setMarkdown] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const fileRef = useRef(null);

  const run = async (fn) => {
    setBusy(true);
    setError("");
    try {
      onArticle(await fn());
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleFile = (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    run(async () => ({
      ...articleFromMarkdown(await file.text(), { fileName: file.name }),
      from: "file",
    }));
  };

  return (
    <Paper sx={{ p: 2 }}>
      <Stack spacing={2}>
        <Typography variant="h6">1. 获取文章</Typography>
        <Stack direction="row" spacing={1}>
          <TextField
            size="small"
            fullWidth
            label="文章网址"
            placeholder="https://你的博客/posts/xxx"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
          />
          <Button
            variant="contained"
            disabled={busy || !url.trim()}
            onClick={() => run(() => fetchArticle(url.trim()))}
          >
            获取
          </Button>
        </Stack>
        <Stack direction="row" spacing={1} alignItems="center">
          <Button
            variant="outlined"
            disabled={busy}
            onClick={() => fileRef.current?.click()}
          >
            上传 .md 文件
          </Button>
          <input
            ref={fileRef}
            type="file"
            accept=".md,.markdown,text/markdown,text/plain"
            hidden
            onChange={handleFile}
          />
          <Typography variant="body2" color="text.secondary">
            或者在下面粘贴 Markdown
          </Typography>
        </Stack>
        <TextField
          multiline
          minRows={3}
          maxRows={10}
          size="small"
          placeholder="粘贴 Markdown 原文"
          value={markdown}
          onChange={(e) => setMarkdown(e.target.value)}
        />
        <Box>
          <Button
            variant="outlined"
            disabled={busy || !markdown.trim()}
            onClick={() =>
              run(async () => ({
                ...articleFromMarkdown(markdown),
                from: "paste",
              }))
            }
          >
            使用粘贴的内容
          </Button>
        </Box>
        {error && <Alert severity="error">{error}</Alert>}
      </Stack>
    </Paper>
  );
}

function LinkCheck({ check, affPatterns }) {
  if (!check) return null;
  if (!check.found) {
    return (
      <Alert severity="warning">
        没读到编辑器内容，可能页面还没加载完，稍后点「重新检查」。
      </Alert>
    );
  }
  const bad = check.results.filter((r) => r.status !== "ok");
  const copyMissing = () => {
    const text = bad
      .map((r) => `${r.text ? `${r.text}：` : ""}${r.href}`)
      .join("\n");
    navigator.clipboard.writeText(text);
  };
  return (
    <Stack spacing={1}>
      <Typography variant="body2">
        编辑器里有 {check.images} 张图片；链接 {check.results.length} 个，
        {bad.length ? `${bad.length} 个有问题` : "全部正常"}。
      </Typography>
      {check.results.map((r) => (
        <Stack key={r.key} direction="row" spacing={1} alignItems="center">
          <Chip
            size="small"
            color={STATUS_COLOR[r.status]}
            label={r.asText ? "以文字保留" : STATUS_TEXT[r.status]}
          />
          {isAffLink(r.href, affPatterns) && (
            <Chip
              size="small"
              variant="outlined"
              color="secondary"
              label="AFF"
            />
          )}
          <Typography variant="body2" sx={{ wordBreak: "break-all" }}>
            {r.text && `${r.text}：`}
            {r.href}
            {r.actualHref && ` → 变成了 ${r.actualHref}`}
          </Typography>
        </Stack>
      ))}
      {bad.length > 0 && (
        <Box>
          <Button size="small" onClick={copyMissing}>
            复制有问题的链接（去编辑页补插）
          </Button>
        </Box>
      )}
    </Stack>
  );
}

function PlatformRow({ platform, article, affPatterns }) {
  const [state, setState] = useState({ status: "idle" });

  const start = async () => {
    setState({ status: "running", progress: "开始" });
    try {
      // X 需要 debugger 权限发真实点击；权限申请必须紧跟用户点击，放在最前面
      if (platform.id === "x" && !(await requestDebuggerPermission())) {
        throw new Error("需要授予「调试」权限才能自动插入图片");
      }
      const result = await syncToPlatform(platform.id, article, {
        onProgress: (progress) =>
          setState((s) => ({ ...s, status: "running", progress })),
      });
      setState({ status: "done", result });
    } catch (err) {
      setState({ status: "error", error: err.message });
    }
  };

  const recheck = async () => {
    const { result } = state;
    const check = await checkLinksInTab(result.tabId, result.expectedLinks);
    setState({ status: "done", result: { ...result, check } });
  };

  const { result } = state;
  return (
    <Paper variant="outlined" sx={{ p: 2 }}>
      <Stack spacing={1}>
        <Stack direction="row" spacing={1} alignItems="center">
          <Typography sx={{ minWidth: 100, fontWeight: "bold" }}>
            {platform.name}
          </Typography>
          <Chip
            size="small"
            label={platform.mode === "api" ? "建草稿" : "粘贴到编辑器·实验"}
          />
          <Box sx={{ flex: 1 }} />
          {state.status === "running" && (
            <Typography variant="body2" color="text.secondary">
              {state.progress}…
            </Typography>
          )}
          <Button
            variant="contained"
            disabled={state.status === "running"}
            onClick={start}
          >
            {state.status === "idle" ? "同步" : "重新同步"}
          </Button>
        </Stack>
        {state.status === "error" && (
          <Alert severity="error">{state.error}</Alert>
        )}
        {result && (
          <>
            <Typography variant="body2">
              <Link href={result.editUrl} target="_blank" rel="noreferrer">
                打开编辑页
              </Link>
              ，检查格式后在平台上点发布。
            </Typography>
            {result.steps?.length > 0 && (
              <Typography variant="body2" color="text.secondary">
                {result.steps.join("；")}
              </Typography>
            )}
            {result.failedImages?.length > 0 && (
              <Alert severity="warning">
                {result.failedImages.length}{" "}
                张图片转存失败，需要在编辑页手动上传：
                {result.failedImages.map((f) => f.src).join("，")}
              </Alert>
            )}
            <LinkCheck check={result.check} affPatterns={affPatterns} />
            <Box>
              <Button size="small" onClick={recheck}>
                重新检查链接
              </Button>
            </Box>
          </>
        )}
      </Stack>
    </Paper>
  );
}

export default function PostSync() {
  const [article, setArticle] = useState(null);
  const [affText, setAffText] = useState("");

  useEffect(() => {
    loadPostSyncSetting().then((s) => setAffText(s.affPatterns.join("\n")));
  }, []);

  const affPatterns = useMemo(
    () =>
      affText
        .split("\n")
        .map((s) => s.trim())
        .filter(Boolean),
    [affText]
  );
  const links = useMemo(
    () => (article ? collectLinks(article.html) : []),
    [article]
  );
  const previewHtml = useMemo(
    () => (article ? DOMPurify.sanitize(article.html) : ""),
    [article]
  );

  return (
    <>
      <CssBaseline />
      <Container maxWidth="md" sx={{ py: 3 }}>
        <Stack spacing={2}>
          <Typography variant="h5">文章同步</Typography>
          <SourcePanel onArticle={setArticle} />
          {article && (
            <Paper sx={{ p: 2 }}>
              <Stack spacing={2}>
                <Typography variant="h6">2. 确认内容</Typography>
                <Typography variant="body2" color="text.secondary">
                  来源：
                  {{
                    markdown: "博客 Markdown 原文",
                    html: "网页提取（没找到 Markdown 原文，格式可能有偏差）",
                    file: "上传的文件",
                    paste: "粘贴的内容",
                  }[article.from] || article.from}
                </Typography>
                <TextField
                  size="small"
                  label="标题"
                  value={article.title}
                  onChange={(e) =>
                    setArticle({ ...article, title: e.target.value })
                  }
                />
                <Box
                  sx={{
                    border: 1,
                    borderColor: "divider",
                    borderRadius: 1,
                    p: 2,
                    maxHeight: 400,
                    overflow: "auto",
                    "& img": { maxWidth: "100%" },
                  }}
                  dangerouslySetInnerHTML={{ __html: previewHtml }}
                />
                <Typography variant="body2">
                  文中外链 {links.length} 个，其中 AFF{" "}
                  {links.filter((l) => isAffLink(l.href, affPatterns)).length}{" "}
                  个。
                </Typography>
                <TextField
                  multiline
                  minRows={2}
                  size="small"
                  label="AFF 链接特征（每行一个，如 aff= 、ref= 、某个域名）"
                  InputLabelProps={{ shrink: true }}
                  value={affText}
                  onChange={(e) => setAffText(e.target.value)}
                  onBlur={() => savePostSyncSetting({ affPatterns })}
                />
              </Stack>
            </Paper>
          )}
          {article && (
            <Paper sx={{ p: 2 }}>
              <Stack spacing={2}>
                <Typography variant="h6">3. 同步到平台</Typography>
                <Typography variant="body2" color="text.secondary">
                  需要先在本浏览器登录各平台。知乎和公众号直接建草稿； X
                  和小红书会打开编辑页并粘贴内容。最后都由你检查并点发布。
                </Typography>
                {PLATFORMS.map((p) => (
                  <PlatformRow
                    key={p.id}
                    platform={p}
                    article={article}
                    affPatterns={affPatterns}
                  />
                ))}
              </Stack>
            </Paper>
          )}
        </Stack>
      </Container>
    </>
  );
}
