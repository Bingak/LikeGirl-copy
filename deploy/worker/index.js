/**
 * Cloudflare Worker entry for the personal site.
 *
 * Port of site/serve.py:
 *   - captured API responses live in ./src/api-data.generated.js (API_DATA);
 *   - POST endpoints are answered with harmless local stubs;
 *   - all other traffic is resolved against the static site in ./assets
 *     via the ASSETS binding, preserving native Range support for media.
 *
 * ES module only; no Node.js APIs. SHA-256 uses Web Crypto (crypto.subtle).
 */

import { API_DATA, ASSET_INDEX } from "./src/api-data.generated.js";
import { liveData, mergeLiveMessages } from "./live-content.js";
import { handleGitAdmin } from "./git-admin.js";
import { chineseCityName } from "./city-name.js";
import { handleMediaUpload } from "./media.js";
import { renderArticlePage } from "./article-pages.js";
import { weatherPayload } from "./weather.js";
import { handleEngagement, handleMessageInteraction } from './engagement.js';
import { handleMessageList, handleMessageSubmit } from './messages.js';
export { Engagement } from './engagement.js';
export { Messages } from './messages.js';

const JSON_CT = "application/json; charset=utf-8";
const SITE_HEADER = "loveylove.cn";
// Public sections hydrate from the content snapshot bundled with this deployment.

const EMPTY_PHOTOS = {
  code: 200,
  msg: "offline",
  data: {
    album: {},
    photos: [],
    counts: { total: 0, image: 0, video: 0 },
    pagination: { page: 1, per_page: 20, total: 0, total_pages: 1, has_more: false },
  },
};

const SIMPLE_API = {
  "/services/chat-data.php": "chat-data",
  "/services/weather.php": "weather",
  "/services/moments.php": "moments",
  "/services/timeline.php": "timeline",
  "/services/random_album.php": "random_album",
  "/services/random_article.php": "random_article",
  "/services/info-service.php": "info-service-get",
};

const EXT_MAP = {
  ".php": "text/html; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".htm": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".ico": "image/x-icon",
  ".avif": "image/avif",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".eot": "application/vnd.ms-fontobject",
  ".otf": "font/otf",
  ".mp3": "audio/mpeg",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".ogg": "audio/ogg",
  ".wav": "audio/wav",
};

const TEXT_PREFIXES = [
  "text/",
  "application/json",
  "application/javascript",
  "application/xml",
  "image/svg",
];

function coordinate(value) {
  if (value === null || value === undefined || value === '') return NaN;
  const number = Number(value);
  return Number.isFinite(number) ? number : NaN;
}

function one(params, key, fallback = "") {
  const value = params.get(key);
  return value === null || value === "" ? fallback : value;
}

async function readJson(request) {
  return JSON.parse(await request.text());
}

function jsonResponse(data, status = 200, contentType = JSON_CT) {
  const body = typeof data === "string" ? data : JSON.stringify(data);
  return new Response(body, {
    status,
    headers: {
      "Content-Type": contentType,
      "Cache-Control": "no-store",
      "X-Offline-Site": SITE_HEADER,
    },
  });
}

/** api_get() in serve.py: return a captured response, or null for static routing. */
function apiGet(path, params, data = API_DATA) {
  // 随机入口只在实时内容库里挑选：构建期快照可能指向已被删除的条目，
  // 落到 404/空壳页面，因此内容库为空时直接返回空池，由前端决定不跳转。
  if (path === "/services/random_album.php") {
    const albums = (Array.isArray(data["site-content"]?.albums) ? data["site-content"].albums : [])
      .filter((a) => a && !a.hidden && (a.code != null || a.id != null));
    const pool = albums.map((a) => String(a.code ?? a.id));
    if (!pool.length) return jsonResponse({ code: 404, msg: "暂无可用相册" });
    const pick = pool[Math.floor(Math.random() * pool.length)];
    return jsonResponse({ code: 200, img_code: pick });
  }
  if (path === "/services/random_article.php") {
    const articles = (Array.isArray(data["site-content"]?.articles) ? data["site-content"].articles : [])
      .filter((a) => a && a.id != null);
    const pool = articles.map((a) => String(a.id));
    if (!pool.length) return jsonResponse({ code: 404, msg: "暂无可用文章" });
    const pick = pool[Math.floor(Math.random() * pool.length)];
    return jsonResponse({ code: 200, id: pick });
  }
  if (Object.prototype.hasOwnProperty.call(SIMPLE_API, path)) {
    const name = SIMPLE_API[path];
    if (Object.prototype.hasOwnProperty.call(data, name)) {
      return jsonResponse(data[name]);
    }
  }
  if (path === "/services/lovelist-search.php") {
    const events = Array.isArray(data["site-content"]?.events) ? data["site-content"].events : [];
    const results = filterLoveList(events, one(params, "search_info") || "", one(params, "status_filter") || "");
    return jsonResponse({ code: 200, msg: "查询成功", data: results });
  }
  if (path === "/services/message-list.php") {
    const replies = one(params, "action") === "replies";
    const name = replies ? "replies_" + one(params, "parent_id") : "messages-list-all";
    const payload = data[name];
    if (payload) return jsonResponse(payload);
    const start = Math.max(0, Number(one(params, "offset", "0")) || 0);
    const limit = Math.min(100, Math.max(1, Number(one(params, "limit", "50")) || 50));
    const all = data["messages-list-all"]?.data?.items || [];
    const items = all.slice(start, start + limit);
    return jsonResponse({code:200,msg:"查询成功",data:{items,pagination:{page:Math.floor(start/limit)+1,limit,total:all.length,has_more:start+items.length<all.length}}});
  }
  if (path === "/services/photo-list.php") {
    const code = one(params, "code");
    // Derive the album detail from the live site-content photos. The captured
    // photos_<code>_pN keys can go stale after an admin edit; filtering the live
    // content by album_code keeps the front-end detail in sync with the saved data.
    const siteContent = data["site-content"] || {};
    const album = (Array.isArray(siteContent.albums) ? siteContent.albums : []).find(a => String(a.code ?? a.id ?? '') === code) || {};
    const photos = (Array.isArray(siteContent.photos) ? siteContent.photos : [])
      .filter(p => String(p.album_code ?? p.album_id ?? '') === code)
      .sort((a, b) => {
        // 相册详情也是「新的在前」：先比拍摄日期，同一天比入库 id（越大越新）。
        const da = String(a.photo_date ?? a.date ?? ''), db = String(b.photo_date ?? b.date ?? '');
        if (da !== db) return da < db ? 1 : -1;
        return (Number(b.id) || 0) - (Number(a.id) || 0);
      })
      .map((p, i) => {
        const videoUrl = p.photo_url ?? p.video_url ?? p.url ?? '';
        const videoExt = /\.(mp4|m4v|mov|webm|ogv|ogg|avi|mkv|3gp)$/i;
        const isVideo = !!(p.isVideo ?? p.is_video) || videoExt.test(String(videoUrl).split(/[?#]/)[0]);
        const still = [p.VideoCover, p.video_cover, p.thumbUrl, p.thumb, p.photo_thumb].find(url => url && !videoExt.test(String(url).split(/[?#]/)[0])) || '';
        const duration = isVideo ? String(p.video_duration ?? p.duration ?? p.photo_duration ?? '') : '';
        return { id: p.id ?? i + 1, photo_text: p.photo_text ?? p.title ?? '', photo_url: videoUrl,
          photo_thumb: isVideo && still ? still : (p.photo_thumb ?? p.thumb ?? videoUrl),
          photo_date: p.photo_date ?? p.date ?? '', photo_location: p.photo_location ?? p.location ?? '',
          isVideo, photo_type: isVideo ? 1 : 0, VideoCover: isVideo ? still : '', video_cover: isVideo ? still : '',
          thumbUrl: isVideo ? still : '', video_duration: duration, duration,
          photo_lat: p.photo_lat ?? p.lat ?? null, photo_lng: p.photo_lng ?? p.lng ?? null };
      });
    if (photos.length) {
      const videos = photos.filter(p => p.isVideo).length, total = photos.length;
      return jsonResponse({ code: 200, msg: "ok", data: {
        album: { title: album.title ?? album.name ?? '', date: album.date ?? '', location: album.location ?? '',
          desc: album.description ?? album.desc ?? '', cover: album.cover ?? '', author: album.author ?? '' },
        photos, counts: { total, image: total - videos, video: videos },
        pagination: { page: 1, per_page: Math.max(20, total), total, total_pages: 1, has_more: false },
      } });
    }
    return jsonResponse(EMPTY_PHOTOS);
  }
  if (path === "/assets/map-api.php") {
    const mod = one(params, "module");
    const name = mod === "album_photos"
      ? "map_album_photos_" + one(params, "code")
      : "map_" + mod;
    if (Object.prototype.hasOwnProperty.call(data, name)) {
      return jsonResponse(data[name]);
    }
    return jsonResponse({ photos: [], code: 200 });
  }
  return null;
}

/** api_post() in serve.py: all writes are local stubs; nothing leaves Worker. */
export function filterLoveList(events, query = "", status = "") {
  const needle = String(query).trim().toLocaleLowerCase();
  return (Array.isArray(events) ? events : []).filter((event) => {
    const done = Boolean(event.done ?? event.icon);
    const name = String(event.name || event.eventname || "").toLocaleLowerCase();
    return (status !== "Success" || done) && (status !== "Fail" || !done) && (!needle || name.includes(needle));
  }).map((event) => {
    const done = Boolean(event.done ?? event.icon);
    return { ...event, eventname: event.name || event.eventname, icon: done ? 1 : 0 };
  });
}

function apiPost(path, params, bodyText, cf = null, data = API_DATA) {
  let form = new URLSearchParams();
  try {
    form = new URLSearchParams(bodyText);
  } catch (_) {
    // malformed body: fall back to query params only
  }
  const out = { code: 200, msg: "offline-preview: 本地预览未连接线上服务", data: {} };
  if (path === "/services/interaction.php") {
    out.data = { liked: false, like_count: 0, view_count: 0 };
  } else if (path === "/services/info-service.php") {
    const act = form.get("action") || one(params, "action");
    if (act === "qq") {
      return jsonResponse({
        Status: true,
        data: { qq_hash: "", avatar: `https://q1.qlogo.cn/g?b=qq&nk=${encodeURIComponent(form.get("qq") || "10000")}&s=100` },
      });
    }
    if (act === "geo") {
      const edge = cf || {};
      const lat = coordinate(edge.latitude), lng = coordinate(edge.longitude);
      const city = chineseCityName(edge.city || edge.region || edge.country || '');
      if (Number.isFinite(lat) && Number.isFinite(lng) && city) {
        return jsonResponse({ Status: true, city, lat, lng, source: 'edge' });
      }
      const clientLat = coordinate(form.get('lat')), clientLng = coordinate(form.get('lng'));
      if (Number.isFinite(clientLat) && Number.isFinite(clientLng)) {
        return jsonResponse({
          Status: true,
          city: one(form, 'city', '当前位置'),
          lat: clientLat,
          lng: clientLng,
          source: 'browser',
        });
      }
      return jsonResponse({ Status: false, city: '', source: 'unavailable' });
    }
    const quotes = data['random_quote']?.quotes || [];
    const content = quotes.length ? quotes[Math.floor(Math.random() * quotes.length)] : (data['random_quote']?.text || "愿你所念皆如愿，所行皆坦途。");
    return jsonResponse({
      Status: true,
      randomContent: content,
      quotes: quotes.length,
      data: null,
    });
  } else if (path === "/services/message.php") {
    out.msg = "本地镜像：留言仅在内存中展示，未写入线上数据库";
    out.data = { id: 0 };
  } else if (path === "/services/lovelist-search.php") {
    out.data = [];
  } else if (path === "/services/access-beacon.php" || path === "/services/message-list.php") {
    out.data = {};
  }
  if (path.includes("login") || path.includes("password-reset") || path.includes("mail_send")) {
    return jsonResponse({ code: 403, msg: "本地镜像不提供后台鉴权" });
  }
  return jsonResponse(out);
}

/** Python re.sub(r"[^A-Za-z0-9._=-]", "_", s) */
function safe(s) {
  return s.replace(/[^A-Za-z0-9._=-]/g, "_");
}

async function sha256Short12(text) {
  const bytes = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const hex = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
  return hex.slice(0, 12);
}

function contentSuffix(path) {
  const dot = path.lastIndexOf(".");
  const slash = path.lastIndexOf("/");
  return dot > slash ? path.slice(dot).toLowerCase() : "";
}

// Inline the site-content snapshot into HTML responses so the browser paints
// the real data on first render instead of clearing the containers and waiting
// ~0.7s for /api/site-content. This removes both the network round trip and the
// blank/"torn" flash on albums.php and every other page that bootstraps content.
function inlineBootstrap(html, payload) {
  const safe = JSON.stringify(payload)
    .replace(/</g, "\\u003c")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
  const tag = "<script>window.__LG_BOOTSTRAP__=" + safe + ";</script>";
  return html.includes("</head>") ? html.replace("</head>", tag + "</head>") : tag + html;
}

function siteContentPayload(data) {
  const siteContent = data['site-content'] || {};
  const messageTotal = Number(data['messages-list-all']?.data?.pagination?.total
    ?? data['messages-list-all']?.data?.items?.length
    ?? siteContent.messages?.length ?? 0);
  return { ...siteContent, stats: { ...(siteContent.stats || {}), messages: { total: messageTotal } } };
}

function contentType(path) {
  return EXT_MAP[contentSuffix(path)] || "application/octet-stream";
}

function isTextResponse(ct) {
  return TEXT_PREFIXES.some((p) => ct.startsWith(p));
}

/**
 * Static assets are expensive to re-download (multi-MB CJK fonts), so cached
 * copies are keyed by the build-stamped `?wm=...&v=...` query. HTML captures
 * and generated pages stay no-store; versioned assets are immutable; anything
 * else gets a short browser TTL so avatar/user uploads still refresh quickly.
 */
function staticCacheControl(resolved, url) {
  const suffix = contentSuffix(resolved);
  if (suffix === ".html" || suffix === ".htm" || suffix === ".php") return "no-store";
  // 后台工作台没有构建版本号，长缓存会让改版后的 app.js 停留在旧文件上，
  // 这里改成每次协商（no-cache + ETag），改完刷新即生效。
  if (resolved.startsWith("admin/")) return "no-cache";
  if (url.searchParams.has("wm") || url.searchParams.has("v")) {
    return "public, max-age=31536000, immutable";
  }
  return "public, max-age=3600";
}

function withSiteHeaders(response, extra = {}, cacheControl = "no-store") {
  const headers = new Headers(response.headers);
  headers.set("Cache-Control", cacheControl);
  headers.set("X-Offline-Site", SITE_HEADER);
  for (const [key, value] of Object.entries(extra)) headers.set(key, value);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

const RANGE_PATTERN = /^bytes=(\d*)-(\d*)$/i;

/**
 * Parse a single-range "bytes=" header against a known object size.
 * Returns {start, end} for a satisfiable window, {unsatisfiable: true} for a
 * window past EOF, or null when the header is not a range we can honour.
 */
function parseByteRange(header, size) {
  if (!header || !Number.isFinite(size) || size <= 0) return null;
  const match = RANGE_PATTERN.exec(String(header).trim());
  if (!match) return null;
  const [, rawStart, rawEnd] = match;
  if (rawStart === "" && rawEnd === "") return null;
  let start;
  let end;
  if (rawStart === "") {
    // "bytes=-N" asks for the trailing N bytes.
    const tail = Number(rawEnd);
    if (!Number.isFinite(tail) || tail <= 0) return null;
    start = Math.max(0, size - tail);
    end = size - 1;
  } else {
    start = Number(rawStart);
    end = rawEnd === "" ? size - 1 : Math.min(Number(rawEnd), size - 1);
  }
  if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
  if (start >= size) return { unsatisfiable: true };
  if (end < start) return null;
  return { start, end };
}

/**
 * Serve a static binary with real byte-range support.
 *
 * The Assets binding answers Range requests with a full 200 body, which makes
 * <video> unable to seek — dragging the progress bar snaps back to 0 because the
 * browser never receives a 206. Media objects here are a few MB, so a single
 * buffered read is a fair trade for working seek. Requests without Range still
 * stream through untouched (zero copy).
 */
async function binaryResponse(request, response, cacheControl) {
  const headers = new Headers(response.headers);
  headers.set("Cache-Control", cacheControl);
  headers.set("X-Offline-Site", SITE_HEADER);
  // Advertised on every binary so players enable the scrubber; the 206 path
  // below is what actually makes seeking stick.
  headers.set("Accept-Ranges", "bytes");
  const declared = Number(headers.get("Content-Length"));
  const rangeHeader = request.headers.get("Range");
  if (request.method === "HEAD") {
    return new Response(null, { status: 200, headers });
  }
  if (!rangeHeader && Number.isFinite(declared) && declared > 0) {
    return new Response(response.body, { status: 200, headers });
  }
  // Range requested, or the size is unknown and we must measure it ourselves.
  const buffer = await response.arrayBuffer();
  const total = buffer.byteLength;
  // arrayBuffer() hands back decoded bytes; a leftover Content-Encoding would
  // make the client decode them a second time.
  headers.delete("Content-Encoding");
  headers.set("Content-Length", String(total));
  if (!rangeHeader) {
    return new Response(buffer, { status: 200, headers });
  }
  const window = parseByteRange(rangeHeader, total);
  if (!window) {
    headers.set("Content-Range", "bytes */" + total);
    headers.set("Content-Length", "0");
    return new Response(null, { status: 416, headers });
  }
  if (window.unsatisfiable) {
    headers.set("Content-Range", "bytes */" + total);
    headers.set("Content-Length", "0");
    return new Response(null, { status: 416, headers });
  }
  const slice = buffer.slice(window.start, window.end + 1);
  headers.set("Content-Range", `bytes ${window.start}-${window.end}/${total}`);
  headers.set("Content-Length", String(slice.byteLength));
  return new Response(slice, { status: 206, headers });
}

/**
 * resolve_file() in serve.py. Returns the site-relative path of the file to
 * serve, or null. Query-suffixed captures are checked before the plain file.
 * Existence probes are conditional HEAD requests against the ASSETS binding.
 */
async function resolveFile(env, pathname, query) {
  // url.searchParams excludes the leading "?"; do the same here so captured
  // files named "<stem>__code=<value>.html" resolve by their exact suffix.
  if (query && query.startsWith("?")) query = query.slice(1);
  let rel = decodeURIComponent(pathname).replace(/^\/+/, "");
  if (!rel) rel = "index.html";
  if (rel.split("/").includes("..")) return null;

  async function exists(path) {
    if (!path) return false;
    const response = await env.ASSETS.fetch(
      new Request("https://assets.local/" + path, {
        method: "HEAD",
        headers: { "If-Match": "*" },
      }),
    );
    return response.status < 400 || response.status === 412;
  }

  const base = rel;
  if (query) {
    const variants = [query, query.replace(/&amp;/g, "&")];
    for (const q of variants) {
      const suffixes = [safe(q), "q_" + (await sha256Short12(q))];
      for (const suffix of suffixes) {
        const candidate = `${base}__${suffix}.html`;
        if (await exists(candidate)) return candidate;
      }
    }
    // Prefix fallback (covers truncated query hashes). The site has a small,
    // fixed set of query captures, enumerated in ASSET_INDEX at build time.
    // 只在页面没有通用模板时才启用：像 album-detail.php 这种改为动态模板的
    // 页面，任意 code 都会前缀命中第一条旧快照，导致「点开全是同一个相册」。
    if (await exists(base)) return base;
    const storedPrefix = base.slice(0, 36) + "__";
    const match = ASSET_INDEX.find(
      (name) => name.startsWith(storedPrefix) && name.endsWith(".html"),
    );
    if (match) return match;
  }

  if (await exists(base)) return base;
  const dir = base.replace(/\/+$/, "");
  for (const index of ["index.html", "index.php", "admin_login.php"]) {
    const candidate = dir + "/" + index;
    if (await exists(candidate)) return candidate;
  }
  const trimmed = base.replace(/\/+$/, "");
  if (trimmed && !contentSuffix(trimmed)) {
    const candidate = trimmed + ".html";
    if (await exists(candidate)) return candidate;
  }
  return null;
}

/** Proxy to the static assets binding so Workers Platform handles Range natively. */
async function fetchAsset(env, request, resolved, method) {
  const url = new URL(request.url);
  // Incoming Requests default to redirect:"manual". The ASSETS binding emits
  // 307 clean-URL redirects for index.html and *.html files; follow those
  // internally instead of leaking the 307 to the client.
  // Range is stripped: the binding ignores it anyway and always replies 200
  // with the whole object, and binaryResponse() does the slicing itself.
  const assetHeaders = new Headers(request.headers);
  assetHeaders.delete("Range");
  const assetRequest = new Request(new URL("/" + resolved, url.origin), {
    method: request.method,
    headers: assetHeaders,
    redirect: "follow",
  });
  const response = await env.ASSETS.fetch(assetRequest);
  if (response.status !== 200 && response.status !== 206) {
    return withSiteHeaders(response);
  }
  // Non-HTML assets are cacheable; HTML pages always stay no-store.
  const cacheControl = staticCacheControl(resolved, url);

  // Cloudflare's Assets binding does not recognise .php and returns
  // application/octet-stream, which makes the browser download the file.
  // Every .php here is really a saved HTML page — force text/html.
  const suffix = contentSuffix(resolved);
  const forcedCt = suffix === ".php" || suffix === ".html" || suffix === ".htm"
    ? "text/html; charset=utf-8"
    : null;
  const rawCt = forcedCt || response.headers.get("Content-Type") || contentType(resolved);
  if (!isTextResponse(rawCt)) {
    return binaryResponse(request, response, cacheControl);
  }
  const patchedCt = forcedCt || (rawCt.includes("charset=") ? rawCt : rawCt + "; charset=utf-8");
  if (method === "HEAD") {
    return withSiteHeaders(response, { "Content-Type": patchedCt }, cacheControl);
  }
  const body = await response.text();
  return withSiteHeaders(
    new Response(body, { status: response.status, statusText: response.statusText }),
    { "Content-Type": patchedCt },
    cacheControl,
  );
}

const ADMIN_PAGES = new Set(['/admin/', '/admin/boy/', '/admin/girl/']);
// 后台静态资源：只允许 /admin/ 下一层的 .js / .css，杜绝路径穿越。
const ADMIN_ASSET_PATTERN = /^\/admin\/[A-Za-z0-9_.-]+\.(?:js|css)$/;
function isAdminAsset(path) {
  return ADMIN_ASSET_PATTERN.test(path);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;
    // 全站强制 HTTPS：会话与访客标识的 Cookie 带 Secure 属性，
    // 从 http:// 打开会被浏览器丢弃，导致后台登录失效与每次都算新访客，所以统一跳转到 https。
    if (url.protocol === 'http:' && !/^(localhost|127\.0\.0\.1)$/i.test(url.hostname)) {
      url.protocol = 'https:';
      return Response.redirect(url.toString(), 301);
    }
    const params = url.searchParams;
    if (path === '/services/message.php') {
      const response = await handleMessageSubmit(request, env);
      if (response) return response;
    }
    if (path === '/services/message-list.php') {
      const messageData = await liveData(env);
      const response = await handleMessageList(request, env, messageData);
      if (response) return response;
    }
    if (['/admin', '/panel', '/panel/', '/panel.html', '/panel/index.php', '/panel/admin_login.php', '/admin-console', '/admin-console/'].includes(path)) {
      return Response.redirect(new URL('/admin/', url), 302);
    }
    let data = ['GET','HEAD','POST'].includes(request.method) ? await liveData(env) : API_DATA;
    // 聊天记录与一言都是站点内置数据，不再写入数据库；liveData 不产出这些键时回落到构建快照。
    // 一言不回填的话，随机一言接口会永远落到兜底那一句，看起来像"只有一条"。
    if (data && typeof data === 'object') {
      if (!data['chat-data']) data['chat-data'] = API_DATA['chat-data'];
      if (!data['random_quote']) data['random_quote'] = API_DATA['random_quote'];
    }
    if (env.MESSAGES && ['GET', 'HEAD'].includes(request.method) && (path === '/api/site-content' || path === '/assets/map-api.php')) {
      try {
        const stub = env.MESSAGES.get(env.MESSAGES.idFromName('public-messages'));
        const liveResponse = await stub.fetch('https://messages.internal/list');
        if (liveResponse.ok) data = mergeLiveMessages(data, await liveResponse.json());
      } catch (_) { /* Keep the projected snapshot available if live storage is unavailable. */ }
    }
    const admin = await handleGitAdmin(request, env);
    if (admin) return admin;
    if (path === '/api/engagement') {
      return handleEngagement(request, env);
    }
    if (path === '/services/interaction.php') {
      const snapshotMessages = data['messages-list-all']?.data?.items || data['site-content']?.messages || [];
      let storedMessages = [];
      if (env.MESSAGES) {
        const liveResponse = await env.MESSAGES.get(env.MESSAGES.idFromName('public-messages')).fetch('https://messages.internal/list');
        if (liveResponse.ok) {
          const stored = await liveResponse.json();
          const hidden = new Set(Array.isArray(stored.hiddenIds) ? stored.hiddenIds.map(String) : []);
          storedMessages = (Array.isArray(stored.items) ? stored.items : []).filter((item) => !item.pending && !item.hidden && !hidden.has(String(item.id)));
        }
      }
      const liveIds = new Set(storedMessages.map((item) => String(item.id)));
      const publicMessages = [...snapshotMessages.filter((item) => !liveIds.has(String(item.id))), ...storedMessages];
      return handleMessageInteraction(request, env, publicMessages);
    }
    const mediaUpload = await handleMediaUpload(request, env);
    if (mediaUpload) return mediaUpload;
    if ((path === '/page.php' || path === '/page') && ['GET', 'HEAD'].includes(request.method)) {
      const id = params.get('id');
      const articles = (Array.isArray(data['site-content']?.articles) ? data['site-content'].articles : []).filter((item) => item && item.id != null);
      const article = articles.find((item) => String(item.id) === String(id));
      if (!article) {
        // 实时内容还没有这篇文章时，回落到构建期保存的静态快照。
        const snapshot = ASSET_INDEX.find((name) => name.startsWith('page.php__id=' + encodeURIComponent(String(id)) + '.html') || name === 'page.php__id=' + String(id) + '.html');
        if (snapshot) return fetchAsset(env, request, snapshot, request.method);
        return new Response('文章不存在', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
      }
      // 上下篇按「新的在前」排序，和列表页顺序保持一致。
      const ordered = articles.slice().sort((a, b) => String(b.date ?? '').localeCompare(String(a.date ?? '')) || (Number(b.id) || 0) - (Number(a.id) || 0));
      const at = ordered.indexOf(article);
      const site = data['site-content']?.site || {};
      const html = renderArticlePage(article, {
        prev: at > 0 ? ordered[at - 1] : null,
        next: at >= 0 && at < ordered.length - 1 ? ordered[at + 1] : null,
        // 文章里存的是 Boy/Girl 角色名时，按后台设置的昵称显示。
        names: { boy: site.boy, girl: site.girl },
      });
      return new Response(request.method === 'HEAD' ? null : html, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
    }
    // The emoji manifest is staged to <public>/OwO/emoji.json by
    // scripts/build_site.py; the legacy root alias points at the same file.
    if (path === '/OwO/emoji.json' || path === '/emoji.json') {
      return fetchAsset(env, request, 'OwO/emoji.json', request.method);
    }
    if (path === '/services/random_quote.php' && ['GET', 'HEAD'].includes(request.method)) {
      const quotes = data['random_quote']?.quotes || [];
      const text = quotes.length ? quotes[Math.floor(Math.random() * quotes.length)] : (data['random_quote']?.text || '愿你所念皆如愿，所行皆坦途。');
      const response = jsonResponse({text, quotes: quotes.length});
      return request.method === 'HEAD' ? new Response(null, {headers: response.headers}) : response;
    }
    if (path === '/api/site-content') {
      if (!['GET', 'HEAD'].includes(request.method)) return jsonResponse({error: 'Method not allowed'}, 405);
      const payload = jsonResponse(siteContentPayload(data));
      return request.method === 'HEAD' ? new Response(null, {headers: payload.headers}) : payload;
    }
    if (ADMIN_PAGES.has(path) || isAdminAsset(path)) {
      if (!['GET', 'HEAD'].includes(request.method)) return jsonResponse({error: 'Method not allowed'}, 405);
      const file = ADMIN_PAGES.has(path) ? 'admin/index.html' : path.substring(1);
      const response = await fetchAsset(env, request, file, request.method);
      return withSiteHeaders(response, {
        'X-Content-Type-Options': 'nosniff',
        // The admin UI must be able to render the uploaded thumbnails/previews that
        // live on the image host, otherwise the editor shows a broken image even
        // though the upload succeeded.
        'Content-Security-Policy': "default-src 'none'; script-src 'self' blob: https://webapi.amap.com https://restapi.amap.com https://challenges.cloudflare.com; worker-src 'self' blob:; style-src 'self' 'unsafe-inline' https://webapi.amap.com; connect-src 'self' https://webapi.amap.com https://restapi.amap.com https://*.amap.com https://challenges.cloudflare.com https:; img-src 'self' blob: data: https://*.amap.com https://webapi.amap.com https://restapi.amap.com https:; frame-src https://challenges.cloudflare.com; media-src 'self' blob: https:; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
      });
    }

    if (path === '/services/weather.php' && ['GET', 'HEAD'].includes(request.method)) {
      if (request.method === 'HEAD') return new Response(null, {headers: {'Content-Type': JSON_CT}});
      const weatherQuery = new URLSearchParams(params);
      if (params.get('mode') === 'ip') weatherQuery.set('slot', 'visitor');
      const geo = weatherQuery.get('geo') === '1' && ['GET', 'HEAD'].includes(request.method)
        ? await readJson(request).catch(() => null)
        : null;
      return jsonResponse(await weatherPayload(data['site-content']?.location, weatherQuery, globalThis.caches?.default, request.cf, geo));
    }
    // Vercount 访问统计：本地脚本上报到 /vercount/api/v2/log，反代到官方端点
    if (path === "/vercount/api/v2/log" && request.method === "POST") {
      const body = await request.text();
      const headers = { "Content-Type": request.headers.get("Content-Type") || "application/json" };
      const ua = request.headers.get("User-Agent");
      if (ua) headers["User-Agent"] = ua;
      const lang = request.headers.get("Accept-Language");
      if (lang) headers["Accept-Language"] = lang;
      try {
        const upstream = await fetch("https://events.vercount.one/api/v2/log", {
          method: "POST",
          headers,
          body,
        });
        return new Response(await upstream.text(), {
          status: upstream.status,
          headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
        });
      } catch (e) {
        return new Response(JSON.stringify({ error: "vercount upstream unavailable", detail: String(e) }), {
          status: 200,
          headers: { "Content-Type": JSON_CT, "Cache-Control": "no-store" },
        });
      }
    }

    if (
      request.method === "POST" &&
      (path.startsWith("/services/") || path.startsWith("/assets/") ||
        path.startsWith("/panel/") || path.includes("login"))
    ) {
      if (path === "/services/message.php") {
        const response = await handleMessageSubmit(new Request(request.url, { method: request.method, headers: request.headers, body: request.clone().body }), env);
        if (response) return response;
      }
      if (path === "/services/lovelist-search.php") {
        let form;
        try { form = new URLSearchParams(await request.clone().text()); } catch (_) { form = new URLSearchParams(); }
        const events = Array.isArray(data["site-content"]?.events) ? data["site-content"].events : [];
        const results = filterLoveList(events, form.get("search_info") || params.get("search_info") || "", form.get("status_filter") || params.get("status_filter") || "");
        return jsonResponse({ code: 200, msg: "查询成功", data: results });
      }
      return apiPost(path, params, await request.text(), request.cf, data);
    }

    if (request.method === "GET" || request.method === "HEAD") {
      if (path === '/assets/map-api.php' && one(params, 'module') === 'all') return jsonResponse(data.map_all || {});
      const hit = apiGet(path, params, data);
      if (hit) {
        if (request.method === "HEAD") {
          return new Response(null, { status: hit.status, headers: hit.headers });
        }
        return hit;
      }
    }

    const resolved = await resolveFile(env, path, url.search);
    if (!resolved) {
      return new Response("Not found in offline site", {
        status: 404,
        headers: {
          "Content-Type": "text/plain; charset=utf-8",
          "Cache-Control": "no-store",
          "X-Offline-Site": SITE_HEADER,
        },
      });
    }
    const response = await fetchAsset(env, request, resolved, request.method);
    // Only GET HTML pages get the inline bootstrap; assets, HEAD, and non-2xx
    // responses are returned untouched.
    const suffix = contentSuffix(resolved);
    const isHtml = suffix === '.php' || suffix === '.html' || suffix === '.htm';
    if (request.method === 'GET' && isHtml && (response.status === 200 || response.status === 206)) {
      // Merge the live message board exactly like /api/site-content does, so the
      // inlined snapshot is complete and the browser needs no follow-up fetch.
      let bootData = data;
      if (env.MESSAGES) {
        try {
          const stub = env.MESSAGES.get(env.MESSAGES.idFromName('public-messages'));
          const liveResponse = await stub.fetch('https://messages.internal/list');
          if (liveResponse.ok) bootData = mergeLiveMessages(bootData, await liveResponse.json());
        } catch (_) { /* Keep the projected snapshot if live storage is unavailable. */ }
      }
      const html = await response.text();
      const body = inlineBootstrap(html, siteContentPayload(bootData));
      return new Response(body, {
        status: response.status,
        statusText: response.statusText,
        headers: response.headers,
      });
    }
    return response;
  },
};
