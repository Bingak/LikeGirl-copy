const TAGS = new Set([
  "a", "p", "br", "hr", "div", "span", "h1", "h2", "h3", "h4", "h5", "h6",
  "strong", "b", "em", "i", "u", "s", "del", "ins", "blockquote", "pre", "code",
  "ul", "ol", "li", "dl", "dt", "dd", "figure", "figcaption", "img", "picture",
  "source", "video", "audio", "track", "iframe", "table", "thead", "tbody", "tfoot",
  "tr", "th", "td", "sup", "sub", "details", "summary",
]);
const VOID = new Set(["br", "hr", "img", "source", "track"]);
const ATTRS = new Set(["class", "title", "alt", "width", "height", "colspan", "rowspan", "scope", "start", "controls", "loop", "muted", "poster", "loading", "decoding", "srcset", "media", "type", "open", "datetime", "cite", "align", "data-lg-hidden"]);
const CSS_PROPS = new Set(["color", "background-color", "font-size", "font-weight", "font-style", "text-align", "text-decoration", "line-height", "letter-spacing", "margin", "margin-top", "margin-bottom", "padding", "padding-left", "border", "border-color", "border-width", "border-style", "border-radius", "width", "height", "max-width", "max-height", "display", "vertical-align", "white-space"]);
const DROP_CONTENT = new Set(["script", "style", "iframe", "object", "embed", "svg", "math", "form", "template"]);

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
}

function safeUrl(value, { image = false } = {}) {
  const raw = String(value ?? "").trim();
  if (!raw || /[\u0000-\u001f\\]/.test(raw)) return "";
  if (/^(?:https?:|mailto:|tel:)/i.test(raw)) return raw;
  if (image && /^data:image\/(?:png|gif|jpe?g|webp);base64,[a-z0-9+/=]+$/i.test(raw)) return raw;
  if (/^(?:\/|\.\.?\/|#|\?)/.test(raw) && !raw.startsWith("//")) return raw;
  return "";
}

function sanitizeStyle(style) {
  return String(style).split(";").map((decl) => {
    const colon = decl.indexOf(":");
    if (colon < 1) return "";
    const prop = decl.slice(0, colon).trim().toLowerCase();
    const value = decl.slice(colon + 1).trim();
    if (!CSS_PROPS.has(prop) || !value || /[<>\\]|url\s*\(|expression|@import|var\s*\(/i.test(value)) return "";
    return `${prop}:${value}`;
  }).filter(Boolean).join(";");
}

function parseAttributes(source) {
  const attrs = [];
  const re = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
  let match;
  while ((match = re.exec(source))) attrs.push([match[1].toLowerCase(), match[2] ?? match[3] ?? match[4] ?? ""]);
  return attrs;
}

/** Sanitize an HTML fragment with a conservative tag, attribute, URL, and style allowlist. */
export function sanitizeArticleHtml(input) {
  const html = String(input ?? "");
  const tokens = html.match(/<!--[\s\S]*?-->|<![^>]*>|<[^>]*>|[^<]+|</g) ?? [];
  const output = [];
  const stack = [];
  const dropStack = [];
  for (const token of tokens) {
    if (token.startsWith("<!--") || /^<!/i.test(token)) continue;
    const tagMatch = token.match(/^<\s*(\/)?\s*([a-zA-Z][\w:-]*)\b([\s\S]*?)>$/);
    if (!tagMatch) {
      if (!dropStack.length) output.push(escapeHtml(token));
      continue;
    }
    const closing = Boolean(tagMatch[1]);
    const tag = tagMatch[2].toLowerCase();
    if (dropStack.length) {
      if (closing && dropStack.at(-1) === tag) dropStack.pop();
      else if (!closing && DROP_CONTENT.has(tag)) dropStack.push(tag);
      continue;
    }
    if (DROP_CONTENT.has(tag)) {
      if (!closing) dropStack.push(tag);
      continue;
    }
    if (!TAGS.has(tag)) continue;
    if (closing) {
      const index = stack.lastIndexOf(tag);
      if (index >= 0) {
        for (let i = stack.length - 1; i >= index; i--) output.push(`</${stack.pop()}>`);
      }
      continue;
    }
    const attrs = [];
    for (const [name, raw] of parseAttributes(tagMatch[3])) {
      if (name === "style") {
        const clean = sanitizeStyle(raw);
        if (clean) attrs.push(`style="${escapeHtml(clean)}"`);
      } else if (name === "href" && tag === "a") {
        const clean = safeUrl(raw);
        if (clean) attrs.push(`href="${escapeHtml(clean)}"`);
      } else if (name === "src" && ["img", "video", "audio", "source", "track"].includes(tag)) {
        const clean = safeUrl(raw, { image: tag === "img" });
        if (clean) attrs.push(`src="${escapeHtml(clean)}"`);
      } else if (name === "srcset" && tag === "img") {
        const candidates = raw.split(",").map((candidate) => {
          const [url, descriptor] = candidate.trim().split(/\s+/, 2);
          const clean = safeUrl(url, { image: true });
          return clean ? `${clean}${descriptor ? ` ${descriptor}` : ""}` : "";
        }).filter(Boolean);
        if (candidates.length) attrs.push(`srcset="${escapeHtml(candidates.join(", "))}"`);
      } else if (name === "poster" && tag === "video") {
        const clean = safeUrl(raw, { image: true });
        if (clean) attrs.push(`poster="${escapeHtml(clean)}"`);
      } else if (name === "target" && tag === "a" && raw === "_blank") {
        attrs.push('target="_blank"', 'rel="noopener noreferrer"');
      } else if (ATTRS.has(name) && !/^on/i.test(name) && !["href", "src", "srcset", "poster"].includes(name)) {
        attrs.push(`${name}="${escapeHtml(raw)}"`);
      }
    }
    output.push(`<${tag}${attrs.length ? ` ${[...new Set(attrs)].join(" ")}` : ""}>`);
    if (!VOID.has(tag)) stack.push(tag);
  }
  while (stack.length) output.push(`</${stack.pop()}>`);
  return output.join("");
}

/** 中文字数统计：汉字按字计，连续的西文/数字按词计，与前台文章的「约 N 字」口径一致。 */
function wordCount(html) {
  const plain = String(html ?? "").replace(/<[^>]*>/g, " ").replace(/&[a-z#0-9]+;/gi, " ");
  const cjk = (plain.match(/[\u3400-\u9fff\uf900-\ufaff]/g) || []).length;
  const words = (plain.replace(/[\u3400-\u9fff\uf900-\ufaff]/g, " ").match(/[a-z0-9]+/gi) || []).length;
  return cjk + words;
}

/** 文章音乐：后台保存的是 {name,author,url,cover}，也兼容直接写字符串地址的老数据。 */
function articleMusic(value) {
  const raw = typeof value === "string" ? { url: value } : (value && typeof value === "object" ? value : null);
  if (!raw) return null;
  const url = safeUrl(raw.url ?? raw.src);
  if (!url) return null;
  return {
    url,
    name: String(raw.name ?? raw.title ?? "").trim(),
    author: String(raw.author ?? raw.artist ?? "").trim(),
    cover: safeUrl(raw.cover ?? raw.poster, { image: true }),
  };
}

/** Render one standalone, sanitized snapshot article as a complete HTML document. */
export function renderArticlePage(article, options = {}) {
  if (!article || typeof article !== "object") throw new TypeError("article must be an object");
  const id = String(article.id ?? "");
  const title = String(article.title ?? "").trim();
  const author = String(article.author ?? "").trim();
  const bodyHtml = sanitizeArticleHtml(article.bodyHtml);
  const cover = safeUrl(article.cover, { image: true });
  const place = String(article.city ?? article.location ?? "").trim();
  const mood = String(article.mood ?? "").trim();
  const weather = String(article.weather ?? "").trim();
  const music = articleMusic(article.music);
  const words = wordCount(bodyHtml);
  const dateRaw = String(article.date ?? "");
  const parsedDate = dateRaw ? new Date(dateRaw) : null;
  const date = parsedDate && !Number.isNaN(parsedDate.valueOf()) ? parsedDate.toISOString() : "";
  const dateText = date ? escapeHtml(dateRaw) : "";
  const summary = String(article.summary ?? "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
  const description = escapeHtml((summary || bodyHtml.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim()).slice(0, 180));
  const chips = [
    author ? `<span class="article-chip article-chip--author">${escapeHtml(author)}</span>` : "",
    place ? `<span class="article-chip">${escapeHtml(place)}</span>` : "",
    mood ? `<span class="article-chip">${escapeHtml(mood)}</span>` : "",
    weather ? `<span class="article-chip">${escapeHtml(weather)}</span>` : "",
    words > 0 ? `<span class="article-chip article-chip--muted">约 ${words} 字</span>` : "",
  ].filter(Boolean).join("");
  const neighbor = (entry, label) => {
    const target = entry && typeof entry === "object" ? String(entry.id ?? "") : "";
    if (!target) return `<span class="article-nav__empty">${label}</span>`;
    const text = String(entry.title ?? "").trim() || "无题";
    return `<a href="/page.php?id=${encodeURIComponent(target)}"><span>${label}</span><strong>${escapeHtml(text)}</strong></a>`;
  };
  const nav = options && (options.prev || options.next)
    ? `<nav class="article-nav">${neighbor(options.prev, "上一篇")}${neighbor(options.next, "下一篇")}</nav>`
    : "";
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="referrer" content="no-referrer"><meta name="description" content="${description}"><title>${escapeHtml(title || "文章")}</title>
<style>*,*::before,*::after{box-sizing:border-box}body{margin:0;background:#f7f5f2;color:#292724;font:16px/1.75 system-ui,-apple-system,"Segoe UI",sans-serif}.article{width:min(100% - 32px,800px);margin:48px auto;padding:clamp(20px,5vw,56px);background:#fff;border-radius:14px;box-shadow:0 8px 32px #21180d12}h1{font-size:clamp(1.8rem,5vw,2.7rem);line-height:1.25;margin:0 0 12px}.meta{color:#777;font-size:.9rem;margin-bottom:32px}.body{overflow-wrap:anywhere}.body img,.body video,.body iframe{display:block;width:auto;height:auto;max-width:min(100%,560px);max-height:420px;margin:1.5rem auto;border-radius:12px}.body img{object-fit:contain}.body [data-lg-hidden="1"]{filter:blur(5px);cursor:pointer;transition:filter .18s ease;border-radius:6px}.body [data-lg-hidden="1"]:hover,.body [data-lg-hidden="1"]:focus,.body [data-lg-hidden="1"]:active{filter:none}.body pre{max-width:100%;overflow:auto;padding:1rem;background:#f3f1ef;border-radius:8px}.body table{display:block;max-width:100%;overflow-x:auto;border-collapse:collapse}.body td,.body th{padding:.5rem;border:1px solid #ddd}.body blockquote{margin:1rem 0;padding:.5rem 1rem;border-left:4px solid #d9a6ad;background:#fbf7f7}.body a{color:#a94c62;overflow-wrap:anywhere}@media(max-width:520px){body{font-size:15px}.article{width:100%;margin:0;border-radius:0;min-height:100vh;padding:24px 18px}.body img,.body video{margin:1rem auto;max-height:300px}}.article-cover{margin:0 0 22px;border-radius:12px;overflow:hidden;background:#f2eeea}.article-cover img{display:block;width:100%;max-height:420px;object-fit:cover}.article-chips{display:flex;flex-wrap:wrap;gap:8px;margin:14px 0 0}.article-chip{display:inline-flex;align-items:center;padding:4px 10px;border-radius:999px;background:#f4efec;color:#6b5b52;font-size:.82rem;line-height:1.4}.article-chip--author{background:#f2e7ea;color:#a94c62}.article-chip--muted{background:transparent;color:#999}.article-music{display:flex;align-items:center;gap:14px;margin:0 0 28px;padding:12px 14px;border-radius:12px;background:#faf6f4;border:1px solid #f0e6e1}.article-music__cover{flex:0 0 48px;width:48px;height:48px;border-radius:10px;overflow:hidden;background:#f2e7ea}.article-music__cover img{width:100%;height:100%;object-fit:cover;display:block}.article-music__info{min-width:0;display:flex;flex-direction:column;gap:2px}.article-music__name{font-weight:600;font-size:.95rem;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.article-music__author{font-size:.8rem;color:#8a7b73}.article-music audio{flex:1 1 220px;min-width:0;height:38px}.article-nav{display:flex;gap:12px;margin-top:40px;padding-top:20px;border-top:1px solid #f0eae6;flex-wrap:wrap}.article-nav a,.article-nav__empty{flex:1 1 200px;min-width:0;display:flex;flex-direction:column;gap:4px;padding:12px 14px;border-radius:12px;background:#faf7f5;text-decoration:none;color:#292724}.article-nav a:hover{background:#f4eef0}.article-nav a span,.article-nav__empty span{font-size:.78rem;color:#a08e86}.article-nav a strong{font-size:.95rem;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.article-nav__empty{opacity:.5}@media(max-width:520px){.article-music{flex-wrap:wrap}.article-music audio{flex-basis:100%}.article-nav{flex-direction:column}}.article-close{position:fixed;top:18px;right:18px;width:44px;height:44px;border-radius:50%;background:#fff;color:#a94c62;display:flex;align-items:center;justify-content:center;font-size:24px;line-height:1;text-decoration:none;box-shadow:0 6px 20px #21180d1f;z-index:20;transition:transform .18s ease,background .18s ease,box-shadow .18s ease}.article-close:hover,.article-close:focus-visible{background:#f2e7ea;transform:rotate(90deg);box-shadow:0 10px 26px #21180d2b;outline:2px solid #d9a6ad;outline-offset:2px}@media(max-width:520px){.article-close{top:12px;right:12px;width:40px;height:40px;font-size:20px}}</style></head>
<body><a href="/articles.php" class="article-close" aria-label="关闭文章" title="关闭">×</a><main class="article" data-article-id="${escapeHtml(id)}"><header><h1>${escapeHtml(title || "文章")}</h1>${cover ? `<figure class="article-cover"><img src="${escapeHtml(cover)}" alt="${escapeHtml(title || "文章封面")}" loading="lazy" decoding="async"></figure>` : ""}${chips || dateText ? `<div class="article-chips">${dateText ? `<time class="article-chip" datetime="${escapeHtml(date)}">${dateText}</time>` : ""}${chips}</div>` : ""}</header><article class="body">${music ? `<div class="article-music">${music.cover ? `<span class="article-music__cover"><img src="${escapeHtml(music.cover)}" alt="" loading="lazy"></span>` : ""}<span class="article-music__info">${music.name ? `<span class="article-music__name">${escapeHtml(music.name)}</span>` : ""}${music.author ? `<span class="article-music__author">${escapeHtml(music.author)}</span>` : ""}</span><audio controls preload="none" src="${escapeHtml(music.url)}"></audio></div>` : ""}${bodyHtml}</article>${nav}</main><script src="/assets/js/context-menu-lite.js" defer></script></body></html>`;
}
