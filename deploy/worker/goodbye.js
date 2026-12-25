/**
 * 全站告别页。
 *
 * 站点已停止运营：除了静态资源、接口与后台以外，任何页面请求都只返回
 * 这一页告别文案。原站点源码与资源原封不动地留在仓库里，想恢复时
 * 把 index.js 里调用 goodbyeResponse 的那段分支删掉即可。
 */

export const GOODBYE_LEAD = "我们曾经来过";
export const GOODBYE_TEXT = "后会有期";

export const GOODBYE_HTML = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<meta name="theme-color" content="#0f0d12">
<title>${GOODBYE_TEXT}</title>
<style>
  :root {
    --ink: #f2eae4;
    --dim: #9b8f93;
    --glow: #d8a7a0;
  }
  * { box-sizing: border-box; }
  html, body { height: 100%; }
  body {
    margin: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 8vh 6vw;
    background: #0f0d12;
    background-image:
      radial-gradient(60vw 60vw at 50% 18%, rgba(216, 167, 160, 0.16), transparent 70%),
      radial-gradient(50vw 50vw at 80% 100%, rgba(120, 130, 200, 0.12), transparent 70%);
    color: var(--ink);
    font-family: "Songti SC", "Noto Serif CJK SC", "Source Han Serif SC", "SimSun", serif;
    -webkit-font-smoothing: antialiased;
    overflow: hidden;
  }
  .farewell {
    position: relative;
    margin: 0;
    text-align: center;
    animation: rise 1.6s cubic-bezier(.22, .61, .36, 1) both;
  }
  .farewell::before {
    content: "";
    position: absolute;
    left: 50%;
    top: -6vh;
    width: min(46vw, 260px);
    height: 1px;
    transform: translateX(-50%);
    background: linear-gradient(90deg, transparent, var(--glow), transparent);
    opacity: 0.7;
  }
  .notice {
    position: fixed;
    top: 0;
    left: 0;
    right: 0;
    margin: 0;
    padding: 2.2vh 6vw;
    font-family: -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif;
    font-size: clamp(0.72rem, 1.8vw, 0.86rem);
    font-weight: 400;
    letter-spacing: 0.22em;
    text-align: center;
    color: var(--dim);
    border-bottom: 1px solid rgba(242, 234, 228, 0.08);
    background: rgba(15, 13, 18, 0.55);
    backdrop-filter: blur(6px);
  }
  .lead {
    margin: 0 0 3vh;
    font-size: clamp(0.95rem, 2.4vw, 1.5rem);
    font-weight: 400;
    letter-spacing: 0.5em;
    text-indent: 0.5em;
    color: var(--dim);
  }
  .main {
    margin: 0;
    font-size: clamp(3.2rem, 15vw, 11rem);
    font-weight: 500;
    line-height: 1.2;
    letter-spacing: 0.14em;
    text-indent: 0.14em;
    white-space: nowrap;
    color: var(--ink);
    text-shadow: 0 0 42px rgba(216, 167, 160, 0.35);
  }
  .farewell::after {
    content: "";
    display: block;
    margin: 5vh auto 0;
    width: min(52vw, 300px);
    height: 1px;
    background: linear-gradient(90deg, transparent, rgba(242, 234, 228, 0.45), transparent);
  }
  @keyframes rise {
    from { opacity: 0; transform: translateY(18px); }
    to   { opacity: 1; transform: none; }
  }
  @media (prefers-reduced-motion: reduce) {
    .farewell { animation: none; }
  }
</style>
</head>
<body>
  <p class="notice">站点已停止运营</p>
  <div class="farewell">
    <p class="lead">${GOODBYE_LEAD}</p>
    <h1 class="main">${GOODBYE_TEXT}</h1>
  </div>
  <script defer src="https://cloud.umami.is/script.js" data-website-id="90d1065a-ebfa-4c49-b667-75951338fd44"></script>
</body>
</html>
`;

// 这些前缀下不是站点页面：静态资源、接口、后台，一律放行给原有逻辑。
const NON_PAGE_PREFIXES = [
  "/services/",
  "/api/",
  "/assets/",
  "/Style/",
  "/uploads/",
  "/OwO/",
  "/admin",
  "/vercount/",
  "/cdn-cgi/",
];

/** 判断一次请求是否在访问一个「页面」（而不是资源或接口）。 */
export function isPageRequest(path) {
  const lower = path.toLowerCase();
  for (const prefix of NON_PAGE_PREFIXES) {
    const bare = prefix.replace(/\/$/, "");
    if (lower === bare || lower.startsWith(prefix)) return false;
  }
  if (path === "/" || path.endsWith("/")) return true;
  if (/\.(?:php|html?)$/i.test(path)) return true;
  // 无扩展名的路径按页面处理，例如 /messages、/timeline。
  const last = path.slice(path.lastIndexOf("/") + 1);
  return !last.includes(".");
}

/** 告别页响应；HEAD 只给头，不给正文。 */
export function goodbyeResponse(method = "GET") {
  const headers = {
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  };
  if (method === "HEAD") return new Response(null, { status: 200, headers });
  return new Response(GOODBYE_HTML, { status: 200, headers });
}
