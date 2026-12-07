import React from "react";
import ReactDOM from "react-dom/client";
import PostSync from "./views/PostSync";

// 文章同步页面（扩展独立页面），不进入内容脚本，避免增加网页加载负担
globalThis.__KISS_CONTEXT__ = "postsync";

ReactDOM.createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <PostSync />
  </React.StrictMode>
);
