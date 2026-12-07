// Markdown → HTML。单独成文件：unified 系列是纯 ESM 包，Jest 无法直接加载，
// 测试里会替换掉这个模块。
import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkGfm from "remark-gfm";
import remarkRehype from "remark-rehype";
import rehypeRaw from "rehype-raw";
import rehypeStringify from "rehype-stringify";

const markdownRenderer = unified()
  .use(remarkParse)
  .use(remarkGfm)
  // 博客 Markdown 里可能夹带原生 HTML（如 <video>、自定义链接），需要保留
  .use(remarkRehype, { allowDangerousHtml: true })
  .use(rehypeRaw)
  .use(rehypeStringify);

export function markdownToHtml(markdown) {
  return String(markdownRenderer.processSync(markdown));
}
