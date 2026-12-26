import { handleMessageAdmin } from "./messages.js";
import { handleNotifyAdmin } from "./notify.js";
import { handleCommentAdmin } from "./engagement-admin.js";
import { handleMediaAdmin } from "./media.js";
import { liveData } from "./live-content.js";
import { readContent, writeContent, readContentMeta, writeContentMeta, dropLegacyContent } from "./content-store.js";

const API = "https://api.github.com";
// Legacy single-file path: only used to seed an empty D1 from the committed
// snapshot on first run. Normal admin reads/writes use D1 + section JSON files.
const SECTION_DIR = "site/data/content";
const SECTION_FILE = (section) => `${SECTION_DIR}/${section}.json`;
const TOKEN_KEY = "githubToken";
const LIVE_CONTENT_KEY = "site-content";
const LIVE_CONTENT_META_KEY = "site-content-meta";
const COOKIE = "git_admin";
export const ADMIN_SESSION_TTL = 14 * 24 * 60 * 60;
const MAX_BYTES = 512 * 1024;
const ROOT_KEYS = ["site", "location", "status", "moments", "albums", "photos", "messages", "events", "milestones", "commentSettings", "timeline", "articles", "loveDays"];
const BAD_KEY = /^(?:__proto__|prototype|constructor)$/i;
const SECRET_KEY = /(?:password|passwd|secret|token|credential|authorization|api[_-]?key|amapkey|securityjscode|private[_-]?key|client[_-]?secret)/i;
const PRIVATE_LABEL = /(?:admin|root)[._ -]?password/i;


const json = (data, status = 200, extra = {}) => new Response(JSON.stringify(data), {
  status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...extra },
});
const b64url = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
const fromB64url = (text) => Uint8Array.from(atob(text.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((text.length + 3) % 4)), (c) => c.charCodeAt(0));
async function hmac(secret, value) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64url(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(value)));
}
function safeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let diff = 0; for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
const LOGIN_AUDIT_EVENT = "admin_login_success";
// Cloudflare Turnstile: the token is single-use, so it is verified server-side on
// every login attempt. The action ties a challenge to this specific admin form.
const TURNSTILE_ACTION = "admin_login";
const TURNSTILE_VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const TURNSTILE_TIMEOUT_MS = 8_000;

async function verifyTurnstile(env, request, token) {
  if (!env.TURNSTILE_SECRET_KEY || !env.TURNSTILE_SITE_KEY) return { ok: false, configured: false };
  if (typeof token !== "string" || !token.trim() || token.length > 2048) return { ok: false, configured: true };
  const payload = { secret: env.TURNSTILE_SECRET_KEY, response: token };
  const ip = request.headers.get("CF-Connecting-IP");
  if (ip) payload.remoteip = ip;
  let upstream;
  try {
    const options = { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) };
    if (typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function") options.signal = AbortSignal.timeout(TURNSTILE_TIMEOUT_MS);
    upstream = await fetch(TURNSTILE_VERIFY_URL, options);
  } catch {
    return { ok: false, configured: true, unavailable: true };
  }
  let result = null;
  try { result = await upstream.json(); } catch { /* invalid upstream response */ }
  if (!upstream.ok || !result || typeof result !== "object") return { ok: false, configured: true, unavailable: true };
  if (result.success !== true) return { ok: false, configured: true };
  if (typeof result.action === "string" && result.action && result.action !== TURNSTILE_ACTION) return { ok: false, configured: true };
  return { ok: true };
}

function cookieValue(request) {
  const cookie = request.headers.get("Cookie") || "";
  for (const part of cookie.split(";")) { const [name, ...rest] = part.trim().split("="); if (name === COOKIE) return rest.join("="); }
  return "";
}
async function session(request, env) {
  if (!env.ADMIN_SESSION_SECRET) return null;
  const token = cookieValue(request), split = token.lastIndexOf(".");
  if (split < 1) return null;
  const payload = token.slice(0, split), signature = token.slice(split + 1);
  if (!safeEqual(signature, await hmac(env.ADMIN_SESSION_SECRET, payload))) return null;
  try {
    const data = JSON.parse(new TextDecoder().decode(fromB64url(payload)));
    return ["boy", "girl"].includes(data.role) && Number.isInteger(data.exp) && data.exp > Date.now() ? data : null;
  } catch { return null; }
}
function originAllowed(request) {
  const origin = request.headers.get("Origin");
  return !!origin && origin === new URL(request.url).origin;
}
function validContent(content) {
  if (!content || typeof content !== "object" || Array.isArray(content)) return false;
  const lists = ['status', 'moments', 'albums', 'photos', 'messages', 'events', 'milestones', 'timeline', 'articles', 'loveDays'];
  const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
  if (!['site', 'location', 'commentSettings'].every(key => record(content[key])) ||
      !lists.every(key => Array.isArray(content[key]) && content[key].every(record))) return false;
  for (const role of ['boy', 'girl']) {
    const place = content.location[role];
    if (place !== undefined && (!record(place) || (place.coords != null && (!Array.isArray(place.coords) || place.coords.length !== 2 || !place.coords.every(Number.isFinite) || Math.abs(place.coords[0]) > 180 || Math.abs(place.coords[1]) > 90)))) return false;
  }
  const keys = Object.keys(content);
  if (keys.length !== ROOT_KEYS.length || ROOT_KEYS.some((key) => !Object.hasOwn(content, key)) || keys.some((key) => !ROOT_KEYS.includes(key))) return false;
  const visit = (value, depth) => {
    if (depth > 32) return false;
    if (value === undefined) return true;
    if (value && typeof value === "object" && !Array.isArray(value) && Object.keys(value).some((key) => PRIVATE_LABEL.test(key))) return false;
    if (value === null || typeof value === "string" || typeof value === "boolean") return typeof value !== "string" || (!/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value) && !/(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|AKIA[0-9A-Z]{16}|-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----)/i.test(value));
    if (typeof value === "number") return Number.isFinite(value);
    if (Array.isArray(value)) return value.length <= 20000 && value.every((v) => visit(v, depth + 1));
    if (typeof value !== "object") return false;
    return Object.entries(value).length <= 20000 && Object.entries(value).every(([key, child]) => !BAD_KEY.test(key) && !SECRET_KEY.test(key) && visit(child, depth + 1));
  };
  return ROOT_KEYS.every((key) => visit(content[key], 0));
}
function sameContent(a, b) {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every(key => Object.hasOwn(b, key) && sameContent(a[key], b[key]));
}

const authorRole = (value) => {
  const name = String(value ?? '').trim().toLowerCase();
  if (name === 'boy' || name === 'male') return 'boy';
  if (name === 'girl' || name === 'female') return 'girl';
  return null;
};
const statusOwner = (value) => authorRole(value);
const articleId = (article) => {
  const id = article && (typeof article.id === 'number' || typeof article.id === 'string') ? String(article.id) : '';
  return id.trim() ? id : '';
};
const withoutAuthor = (article) => {
  if (!article || typeof article !== 'object' || Array.isArray(article)) return article;
  const copy = { ...article };
  delete copy.author;
  return copy;
};

// 状态的唯一键：优先用 id；没有 id 的历史数据（同角色可能有多条）按键位回退，
// 否则同角色的多条状态会撞成同一个键，保存时报「状态 ID 必须唯一」。
function statusKey(item, index) {
  const id = item && item.id;
  if (id !== undefined && id !== null && String(id).trim() !== '') return 'id:' + String(id);
  return 'row:' + String(index);
}

// 只比较语义字段，并把「缺键」和「空串」视为等同：
// 后台面板会按需补 city/label/location 这类空字段，若按整对象逐键比对，
// 自己那一半保存时会被对方那一半的补键差异误判成「无权修改对方的所在地信息」。
const PLACE_FIELDS = ['name', 'avatar', 'city', 'label', 'location', 'coords'];
const placeField = (place, key) => {
  if (!place || typeof place !== 'object' || Array.isArray(place)) return null;
  const value = place[key];
  if (key === 'coords') return Array.isArray(value) && value.length === 2 ? value.map((item) => Number(item)) : null;
  return value === undefined || value === null ? '' : String(value);
};
const samePlace = (a, b) => PLACE_FIELDS.every((key) => sameContent(placeField(a, key), placeField(b, key)));

function applyAuthorPolicy(previous, next, role) {
  const other = role === 'boy' ? 'girl' : 'boy';
  if (!samePlace(previous.location[other], next.location[other])) {
    // 旧版后台会在打开面板时给对方补出「默认姓名+默认头像+空坐标」，
    // 这并非真实修改；为了兼容尚未刷新的页面，只放行这种纯默认值，其余改动照旧拒绝。
    const before = previous.location[other];
    const after = next.location[other];
    const defaultValue = (owner) => String(owner === 'boy' ? 'Boy' : 'Girl');
    const defaultAvatar = (owner) => String(owner === 'boy' ? '/Style/img/avatar-boy.svg' : '/Style/img/avatar-girl.svg');
    const defaultOnly = !before && after && typeof after === 'object' && !Array.isArray(after)
      && Object.keys(after).every(key => key === 'name' || key === 'avatar' || key === 'coords')
      && String(after.name || '').trim() === defaultValue(other)
      && String(after.avatar || '').trim() === defaultAvatar(other)
      && (after.coords === null || after.coords === undefined
        || (Array.isArray(after.coords) && after.coords.every(value => value === null)));
    if (!defaultOnly) return { status: 403, error: '无权修改对方的所在地信息' };
  }
  const otherRole = other;
  const previousOtherStatuses = previous.status.filter(item => statusOwner(item.role) === otherRole);
  const nextOtherStatuses = next.status.filter(item => statusOwner(item.role) === otherRole);
  if (!sameContent(previousOtherStatuses, nextOtherStatuses)) return { status: 403, error: '无权修改或删除对方的状态' };
  if (next.status.some(item => !statusOwner(item.role))) return { status: 400, error: '状态角色无效' };
  const previousOwned = new Map(previous.status.filter(item => statusOwner(item.role) === role).map((item, index) => [statusKey(item, index), item]));
  const nextOwnedRows = next.status.filter(item => statusOwner(item.role) === role);
  const nextOwned = new Map(nextOwnedRows.map((item, index) => [statusKey(item, index), item]));
  if (nextOwned.size !== nextOwnedRows.length) return { status: 400, error: '状态 ID 必须唯一' };
  // Status ownership is immutable; each account may edit/add/remove only rows it owns.
  for (const row of next.status) {
    const owner = statusOwner(row.role);
    if (!owner) return { status: 400, error: '状态角色无效' };
    if (owner !== role && !previous.status.some(item => sameContent(item, row))) return { status: 403, error: '无权修改或删除对方的状态' };
  }
  const existing = new Map();
  for (const article of previous.articles) {
    const id = articleId(article);
    if (id && !existing.has(id)) existing.set(id, article);
  }
  const used = new Set();
  for (const article of next.articles) {
    const id = articleId(article);
    if (!id || used.has(id)) return { status: 400, error: '文章必须包含唯一 ID' };
    used.add(id);
    const prior = existing.get(id);
    if (prior) {
      const owner = authorRole(prior.author);
      // The author field is server-controlled: a submitted change is restored,
      // but any change to the content of another account's article is forbidden.
      if (owner && owner !== role && !sameContent(withoutAuthor(prior), withoutAuthor(article))) {
        return { status: 403, error: '无权修改或删除对方的文章' };
      }
      if (Object.hasOwn(prior, 'author')) article.author = prior.author;
      else delete article.author;
    } else {
      // New articles always belong to the signed-in account, never to the other one.
      article.author = role === 'boy' ? 'Boy' : 'Girl';
    }
  }
  // Every article owned by the other account must survive untouched, with
  // identical content and in the same relative order. Own articles may be
  // freely added, edited, reordered or removed, so only the other account's
  // filtered subsequence is compared. `next.articles` has already had every
  // author field restored/assigned above, so author spoofing cannot pass.
  const otherArticles = (articles) => articles.filter((article) => {
    const owner = authorRole(article.author);
    return owner && owner !== role;
  });
  if (!sameContent(otherArticles(previous.articles), otherArticles(next.articles))) {
    return { status: 403, error: '无权删除、修改或调整对方文章的顺序' };
  }
  return { status: 200 };
}

async function resolveToken(env) {
  if (env.DB) {
    try {
      const row = await env.DB.prepare('SELECT value FROM settings WHERE key = ?').bind(TOKEN_KEY).first();
      if (row && typeof row.value === 'string' && row.value) return row.value;
    } catch {}
  }
  return env.GITHUB_TOKEN || null;
}



/** GitHub Contents API helpers for one section JSON file (site/data/content/<section>.json). */
async function githubSection(request, env, method, section, body, role, token) {
  const authToken = token || await resolveToken(env);
  if (!authToken || !env.GITHUB_REPO) return json({ error: "GitHub storage is not configured" }, 503);
  const ref = encodeURIComponent(env.GITHUB_BRANCH || "main");
  const url = `${API}/repos/${encodeURIComponent(env.GITHUB_REPO.split("/")[0])}/${encodeURIComponent(env.GITHUB_REPO.split("/")[1] || "")}/contents/${SECTION_FILE(section)}`;
  let upstream;
  try {
    upstream = await fetch(method === "GET" ? `${url}?ref=${ref}` : url, {
      method,
      headers: { Accept: "application/vnd.github+json", Authorization: `Bearer ${authToken}`, "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "LikeGirl-Worker", ...(body ? { "Content-Type": "application/json" } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  } catch { return json({ error: "GitHub content service unavailable" }, 502); }
  if (method === "GET") {
    if (upstream.status === 404) return json({ error: "Section file not found", section }, 404);
    if (!upstream.ok) return json({ error: "GitHub content service unavailable" }, 502);
    let data; try { data = await upstream.json(); } catch { return json({ error: "Invalid GitHub response" }, 502); }
    try {
      const contentText = atob(String(data.content || "").replace(/\s/g, ""));
      const bytes = Uint8Array.from(contentText, (c) => c.charCodeAt(0));
      const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      return json({ content: JSON.parse(text), sha: data.sha || null, role, section });
    } catch { return json({ error: "Stored section is invalid", section }, 502); }
  }
  if (!upstream.ok) {
    if (upstream.status === 409 || upstream.status === 422) return json({ error: "Content changed; reload before saving", section }, 409);
    return json({ error: "GitHub content service unavailable", upstreamStatus: upstream.status }, 502);
  }
  let result; try { result = await upstream.json(); } catch { return json({ error: "Invalid GitHub response" }, 502); }
  return json({ ok: true, sha: result.content && result.content.sha || null, commitSha: result.commit && result.commit.sha || null, section });
}

/**
 * Commit several section files in a single GitHub commit (Git Data API).
 *
 * The admin saves the whole content document at once; batching keeps that
 * behaviour visible in the repository history: editing e.g. loveDays and albums
 * together produces one commit with both files instead of one commit per
 * section. Returns null when the batched request fails, so the caller can fall
 * back to the per-file Contents API.
 */
async function githubCommitSections(env, changed, role, token) {
  const authToken = token || await resolveToken(env);
  if (!authToken || !env.GITHUB_REPO || !changed.length) return null;
  const repoPath = `repos/${encodeURIComponent(env.GITHUB_REPO.split("/")[0])}/${encodeURIComponent(env.GITHUB_REPO.split("/")[1] || "")}`;
  const branch = env.GITHUB_BRANCH || "main";
  const headers = {
    Accept: "application/vnd.github+json",
    Authorization: `Bearer ${authToken}`,
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "LikeGirl-Worker",
    "Content-Type": "application/json",
  };
  let fail = null;
  // Cloudflare 到 api.github.com 偶发 522（连接超时），批量提交首包最容易踩中。
  // 对网络错误与 5xx/429 做有限重试，避免整批降级成逐文件提交。
  const call = async (path, method, body) => {
    for (let attempt = 0; attempt < 3; attempt++) {
      let upstream;
      try {
        upstream = await fetch(`${API}/${repoPath}${path}`, {
          method,
          headers,
          ...(body ? { body: JSON.stringify(body) } : {}),
        });
      } catch (error) {
        fail = `${method} ${path} threw ${error && error.message}`;
        await new Promise((resolve) => setTimeout(resolve, 350 * (attempt + 1)));
        continue;
      }
      if (upstream.ok) {
        try { return await upstream.json(); } catch { fail = `${method} ${path} -> invalid json`; return null; }
      }
      let detail = "";
      try { detail = (await upstream.text()).slice(0, 240); } catch {}
      fail = `${method} ${path} -> ${upstream.status} ${detail}`;
      if (upstream.status < 500 && upstream.status !== 429 && upstream.status !== 408) return null;
      await new Promise((resolve) => setTimeout(resolve, 350 * (attempt + 1)));
    }
    return null;
  };
  const head = await call(`/git/ref/heads/${encodeURIComponent(branch)}`, "GET");
  if (!head || !head.object || !head.object.sha) return { error: fail || "missing ref" };
  const parent = head.object.sha;
  const parentCommit = await call(`/git/commits/${parent}`, "GET");
  if (!parentCommit || !parentCommit.tree || !parentCommit.tree.sha) return { error: fail || "missing parent commit" };
  const tree = [];
  for (const section of changed) {
    const bytes = new TextEncoder().encode(JSON.stringify(section.value, null, 2) + "\n");
    let binary = "";
    for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
    const blob = await call("/git/blobs", "POST", { content: btoa(binary), encoding: "base64" });
    if (!blob || !blob.sha) return { error: fail || "blob failed" };
    tree.push({ path: SECTION_FILE(section.key), mode: "100644", type: "blob", sha: blob.sha });
  }
  const newTree = await call("/git/trees", "POST", { base_tree: parentCommit.tree.sha, tree });
  if (!newTree || !newTree.sha) return { error: fail || "tree failed" };
  const message = `Update ${changed.map((item) => item.key).join(", ")} (${role})`;
  const newCommit = await call("/git/commits", "POST", { message, tree: newTree.sha, parents: [parent] });
  if (!newCommit || !newCommit.sha) return { error: fail || "commit failed" };
  const updated = await call(`/git/refs/heads/${encodeURIComponent(branch)}`, "PATCH", { sha: newCommit.sha, force: false });
  if (!updated) return { error: fail || "ref update failed" };
  return { commitSha: newCommit.sha, sections: changed.map((item) => item.key) };
}

async function liveContent(env) {
  if (!env.DB) return null;
  try {
    const stored = await readContent(env);
    if (!stored) return null;
    const content = syncAdminAnniversaries(stored);
    const serialized = JSON.stringify(content);
    if (!validContent(content) || new TextEncoder().encode(serialized).byteLength > MAX_BYTES) return null;
    let githubSha = null;
    try {
      const meta = await readContentMeta(env);
      if (meta && typeof meta.githubSha === 'string') githubSha = meta.githubSha;
    } catch {}
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(serialized));
    const sha = 'db:' + Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
    return { content, sha, githubSha, source: 'db' };
  } catch { return null; }
}

/* loveDays is the single source of truth for anniversaries. milestones is only a
   mirror derived from it for the public site — never merge milestones back into
   loveDays, otherwise a deleted item is resurrected on the next read/save. */
function syncAdminAnniversaries(content) {
  if (!content || typeof content !== 'object') return content;
  const days = Array.isArray(content.loveDays) ? content.loveDays : [];
  const seen = new Set();
  const merged = [];
  for (const raw of days) {
    if (!raw || typeof raw !== 'object') continue;
    const day = { ...raw, title: raw.title ?? raw.name ?? '', desc: raw.desc ?? raw.note ?? '',
      annual: !!(raw.annual ?? /每年/.test(String(raw.desc ?? ''))), done: raw.done ?? true };
    const key = String(day.date || '') + '|' + String(day.title || '');
    if (seen.has(key)) continue;
    seen.add(key); merged.push(day);
  }
  content.loveDays = merged;
  // 增量行常常缺 city/coords 等键；显式剔除 undefined，避免 validContent 把 undefined 判成非法值。
  content.milestones = merged.map(d => {
    const row = { title: d.title, date: d.date, desc: d.desc, done: d.done, annual: d.annual };
    for (const key of ["id", "city", "coords"]) if (d[key] !== undefined) row[key] = d[key];
    return row;
  });
  for (const role of ["boy", "girl"]) {
    const place = content.location && content.location[role];
    if (place && Array.isArray(place.coords)
        && !(place.coords.length === 2 && place.coords.every(Number.isFinite))) {
      place.coords = null;
    }
  }
  return content;
}

async function currentAdminContent(request, env, role) {
  const cached = await liveContent(env);
  if (cached) return { ...cached, role };
  // 历史的单文件 content/site-content.json 含 84 条测试数据，绝不能回灌 D1。
  // D1 为空时只返回空结构，由脚本建库时写入的空板块作为真相源。
  return { content: {}, sha: 'db:empty', githubSha: null, source: 'db', role };
}

export async function handleGitAdmin(request, env) {
  const path = new URL(request.url).pathname;
  if (!path.startsWith("/api/admin")) return null;
  if (!["/api/admin/captcha", "/api/admin/login", "/api/admin/logout", "/api/admin/content", "/api/admin/overview", "/api/admin/github-token", "/api/admin/location-search", "/api/admin/place-search", "/api/admin/amap-sdk", "/api/admin/media-settings"].includes(path) && !path.startsWith("/api/admin/messages/") && !path.startsWith("/api/admin/comments/") && !path.startsWith("/api/admin/notify")) return json({ error: "Not found" }, 404);
  const method = request.method;
  if (!["GET", "POST", "PUT"].includes(method)) return json({ error: "Method not allowed" }, 405, { Allow: "GET, POST, PUT" });
  if ((method !== "GET" || request.headers.has("Origin")) && !originAllowed(request)) return json({ error: "Origin not allowed" }, 403);
  const origin = new URL(request.url).origin;
  if (path === "/api/admin/captcha") {
    if (method !== "GET") return json({ error: "Method not allowed" }, 405, { Allow: "GET" });
    // A fresh deployment can log in with its admin passwords before Turnstile
    // is configured. The one-click installer creates a widget when possible and
    // stores both values as Worker secrets; manual setups may omit them.
    if (!env.TURNSTILE_SECRET_KEY || !env.TURNSTILE_SITE_KEY) return json({ provider: "none", siteKey: "", action: TURNSTILE_ACTION });
    return json({ provider: "turnstile", siteKey: env.TURNSTILE_SITE_KEY, action: TURNSTILE_ACTION });
  }
  if (path === "/api/admin/login") {
    if (method !== "POST") return json({ error: "Method not allowed" }, 405);
    let body; try { body = await request.json(); } catch { return json({ error: "Invalid JSON" }, 400); }
    if (!body || Object.keys(body).some((k) => !["role", "password", "turnstileToken"].includes(k)) || !["boy", "girl"].includes(body.role) || typeof body.password !== "string") return json({ error: "Invalid login" }, 400);
    if (env.TURNSTILE_SECRET_KEY && env.TURNSTILE_SITE_KEY) {
      const verification = await verifyTurnstile(env, request, body.turnstileToken);
      if (!verification.ok) {
        if (!verification.configured) return json({ error: "Human verification is not configured" }, 503);
        if (verification.unavailable) return json({ error: "Human verification is temporarily unavailable" }, 502);
        return json({ error: "Invalid or expired captcha" }, 400);
      }
    }
    const configured = body.role === "boy" ? env.ADMIN_BOY_PASS : env.ADMIN_GIRL_PASS;
    if (!configured) return json({ error: "Admin account is not configured" }, 503);
    if (!safeEqual(body.password, configured)) return json({ error: "Invalid credentials" }, 401);
    const payload = b64url(new TextEncoder().encode(JSON.stringify({ role: body.role, exp: Date.now() + ADMIN_SESSION_TTL * 1000 })));
    const token = `${payload}.${await hmac(env.ADMIN_SESSION_SECRET, payload)}`;
    // Keep an auditable success event without logging secrets, IP addresses, or Turnstile tokens.
    console.info(LOGIN_AUDIT_EVENT, JSON.stringify({ role: body.role, at: new Date().toISOString() }));
    return json({ ok: true, role: body.role }, 200, { "Set-Cookie": `${COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${ADMIN_SESSION_TTL}` });
  }
  if (path === "/api/admin/logout") {
    if (method !== "POST") return json({ error: "Method not allowed" }, 405);
    return json({ ok: true }, 200, { "Set-Cookie": `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0` });
  }
  const auth = await session(request, env);
  if (!auth) return json({ error: "Unauthorized" }, 401);
  const mediaAdmin = await handleMediaAdmin(request, env);
  if (mediaAdmin) return mediaAdmin;
  if (path.startsWith('/api/admin/messages/')) {
    const messageAdmin = await handleMessageAdmin(request, env, auth);
    if (messageAdmin) return messageAdmin;
  }
  if (path.startsWith('/api/admin/comments/')) {
    const commentAdmin = await handleCommentAdmin(request, env, auth);
    if (commentAdmin) return commentAdmin;
  }
  const notifyAdmin = await handleNotifyAdmin(request, env);
  if (notifyAdmin) return notifyAdmin;
  if (path === "/api/admin/amap-sdk") {
    const webKey = env.AMAP_WEB_KEY;
    const securityCode = env.AMAP_SECURITY_CODE;
    if (!webKey || !securityCode) return json({ error: "Amap web SDK is not configured" }, 503);
    // JSON form lets the admin page set the globals directly instead of
    // evaluating a string (the admin CSP has no 'unsafe-eval').
    if (new URL(request.url).searchParams.get("format") === "json") {
      return json({ webKey, securityJsCode: securityCode }, 200, { "Cache-Control": "no-store" });
    }
    const script = 'window._AMapSecurityConfig={securityJsCode:' + JSON.stringify(securityCode) + '};window.__AMAP_WEB_KEY=' + JSON.stringify(webKey) + ';';
    return new Response(script, { headers: { 'Content-Type': 'application/javascript; charset=utf-8', 'Cache-Control': 'no-store' } });
  }
  if (path === "/api/admin/location-search" || path === "/api/admin/place-search") {
    if (method !== "GET") return json({ error: "Method not allowed" }, 405, { Allow: "GET" });
    const amapKey = env.AMAP_WEB_SERVICE_KEY;
    if (!amapKey) return json({ error: "服务端未配置高德 Web 服务 Key" }, 503);
    const searchUrl = new URL(request.url);
    const keyword = searchUrl.searchParams.get("q")?.trim() || "";
    const cityFilter = searchUrl.searchParams.get("city")?.trim() || "";
    if (keyword.length < 2 || keyword.length > 80 || /[\u0000-\u001f]/.test(keyword)) return json({ error: "请输入 2–80 个字符的位置关键词" }, 400);
    const upstreamUrl = new URL("https://restapi.amap.com/v3/place/text");
    upstreamUrl.searchParams.set("key", amapKey);
    upstreamUrl.searchParams.set("keywords", keyword);
    upstreamUrl.searchParams.set("offset", "10");
    upstreamUrl.searchParams.set("page", "1");
    upstreamUrl.searchParams.set("extensions", "base");
    if (cityFilter) upstreamUrl.searchParams.set("city", cityFilter.slice(0, 40));
    let upstream; try { upstream = await fetch(upstreamUrl, { headers: { Accept: "application/json" } }); } catch { return json({ error: "网络连接失败" }, 502); }
    let payload; try { payload = await upstream.json(); } catch { return json({ error: "搜索服务暂不可用" }, 502); }
    if (!upstream.ok || payload.status !== "1") return json({ error: "搜索服务暂不可用" }, 502);
    const results = (Array.isArray(payload.pois) ? payload.pois : []).filter((tip) => typeof tip.location === "string" && /^-?[0-9]+(?:\.[0-9]+)?,-?[0-9]+(?:\.[0-9]+)?$/.test(tip.location)).slice(0, 8).map((tip) => {
      const [lng, lat] = tip.location.split(",").map(Number);
      const clean = (value, max) => String(value || "").replace(/<[^>]*>/g, "").replace(/[\u0000-\u001f]/g, " ").trim().slice(0, max);
      return { name: clean(tip.name, 100), address: clean(tip.address, 160), city: clean(tip.cityname || tip.adname || tip.pname || tip.district || tip.city, 60), location: `${lng},${lat}`, lng, lat };
    }).filter((item) => item.lng >= -180 && item.lng <= 180 && item.lat >= -90 && item.lat <= 90);
    return json({ results });
  }
  if (path === "/api/admin/github-token") {
    if (method !== "PUT") return json({ error: "Method not allowed" }, 405, { Allow: "PUT" });
    if (!env.DB) return json({ error: "Token storage is not configured" }, 503);
    let body; try { body = await request.json(); } catch { return json({ error: "Invalid JSON" }, 400); }
    const token = body && body.token;
    if (!body || Object.keys(body).length !== 1 || typeof token !== "string" || !/^(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{60,})$/.test(token)) return json({ error: "Invalid GitHub token" }, 400);
    const probe = await fetch("https://api.github.com/user", { headers: { Accept: "application/vnd.github+json", Authorization: `Bearer ${token}`, "User-Agent": "LikeGirl-Worker" } });
    if (!probe.ok) return json({ error: "GitHub rejected this token" }, 400);
    await env.DB.prepare('INSERT INTO settings (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').bind(TOKEN_KEY, token).run();
    return json({ ok: true, updatedBy: auth.role });
  }
  if (method === "GET" && path === "/api/admin/overview") {
    const current = await currentAdminContent(request, env, auth.role);
    if (current instanceof Response) return current;
    const { content, sha, role } = current;
    const liveProjection = await liveData(env);
    const liveContent = liveProjection['site-content'] || {};
    const counts = Object.fromEntries(ROOT_KEYS.filter((key) => Array.isArray(content[key])).map((key) => {
      const published = Array.isArray(liveContent[key]) ? liveContent[key].length : 0;
      return [key, { draft: content[key].length, published, total: content[key].length }];
    }));
    let liveMessages = [];
    let hiddenIds = [];
    try {
      const stub = env.MESSAGES?.get(env.MESSAGES.idFromName('public-messages'));
      const live = stub ? await (await stub.fetch('https://messages.internal/all')).json() : null;
      liveMessages = Array.isArray(live?.items) ? live.items : [];
      hiddenIds = Array.isArray(live?.hiddenIds) ? live.hiddenIds.map(String) : [];
      const hidden = new Set(hiddenIds);
      liveMessages = liveMessages.map((item) => ({ ...item, hidden: hidden.has(String(item.id)) }));
    } catch {}
    const pending = liveMessages.filter((item) => item.pending).length;
    const baseline = Array.isArray(content.messages) ? content.messages : [];
    const dynamicIds = new Set(liveMessages.map((item) => String(item.id)));
    // Include static baseline rows in the moderation dataset. Hidden baseline
    // entries remain visible to admins, but are excluded from public counts.
    const baselineMessages = baseline
      .filter((item) => !dynamicIds.has(String(item.id)))
      .map((item) => ({ ...item, hidden: hiddenIds.includes(String(item.id)), baseline: true }));
    const merged = [...baselineMessages, ...liveMessages];
    counts.messages = { draft: baseline.length, published: merged.filter((item) => !item.pending && !item.hidden).length, total: merged.length, pending };
    return json({ content, sha, role, live: { messages: merged, hiddenIds }, counts, dirtySinceBuild: true });
  }
  if (method === "GET") {
    if (path !== "/api/admin/content") return json({ error: "Method not allowed" }, 405);
    const current = await currentAdminContent(request, env, auth.role);
    return current instanceof Response ? current : json({ content: current.content, sha: current.sha, role: current.role });
  }
  if (method !== "PUT") return json({ error: "Method not allowed" }, 405);
  const length = Number(request.headers.get("Content-Length") || 0);
  if (length > MAX_BYTES + 1024) return json({ error: "Content exceeds 512 KB" }, 413);
  let text; try { text = await request.text(); } catch { return json({ error: "Invalid request body" }, 400); }
  if (new TextEncoder().encode(text).byteLength > MAX_BYTES) return json({ error: "Content exceeds 512 KB" }, 413);
  let body; try { body = JSON.parse(text); } catch { return json({ error: "Invalid JSON" }, 400); }
  if (!body || Object.keys(body).length !== 2 || !Object.hasOwn(body, "content") || !Object.hasOwn(body, "sha") || (body.sha !== null && typeof body.sha !== "string")) return json({ error: "Invalid content schema" }, 400);
  body.content = syncAdminAnniversaries(body.content);
  if (!validContent(body.content)) return json({ error: "Invalid content schema" }, 400);
  const repo = String(env.GITHUB_REPO || "").split("/");
  if (!env.DB && !env.GITHUB_REPO) return json({ error: "Content storage is not configured" }, 503);
  const previous = await currentAdminContent(request, env, auth.role);
  if (previous instanceof Response) return previous;

  if (!previous.sha || body.sha !== previous.sha) return json({ error: "Content changed; reload before saving" }, 409);
  const policy = applyAuthorPolicy(previous.content, body.content, auth.role);
  if (policy.status !== 200) return json({ error: policy.error }, policy.status);
  const bytes = new TextEncoder().encode(JSON.stringify(body.content));
  if (bytes.byteLength > MAX_BYTES) return json({ error: "Content exceeds 512 KB" }, 413);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  if (env.DB) {
    const serialized = JSON.stringify(body.content);
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(serialized));
    const nextSha = 'db:' + Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
    try { await writeContent(env, body.content); }
    catch { return json({ error: "站点实时内容保存失败，请稍后重试", upstreamStatus: 503 }, 503); }
    let githubSynced = true;
    let batchError = null;
    const sectionResults = [];
    try {
      // 一次保存只产生一个 GitHub 提交：把本次真正变化的板块用 Git Data API
      // 批量写入 site/data/content/<section>.json。这样同时修改纪念日和相册时，
      // 保存只提交一个 commit（含两个文件），而不是每个板块各产生一个提交。
      const changed = ROOT_KEYS
        .filter((section) => JSON.stringify(previous.content[section]) !== JSON.stringify(body.content[section]))
        .map((section) => ({ key: section, value: body.content[section] }));
      let committed = false;
      if (changed.length) {
        const batch = await githubCommitSections(env, changed, auth.role);
        if (batch && batch.commitSha) {
          committed = true;
          for (const section of ROOT_KEYS) {
            sectionResults.push(changed.some((item) => item.key === section)
              ? { section, ok: true }
              : { section, ok: true, unchanged: true });
          }
        } else {
          if (batch && batch.error) batchError = batch.error;
          // 批量提交失败时回退到逐文件 Contents API，保证 GitHub 备份不丢。
          for (const section of ROOT_KEYS) {
            if (!changed.some((item) => item.key === section)) {
              sectionResults.push({ section, ok: true, unchanged: true });
              continue;
            }
            const sectionText = JSON.stringify(body.content[section], null, 2) + "\n";
            const sbytes = new TextEncoder().encode(sectionText);
            let sectionBinary = "";
            for (let i = 0; i < sbytes.length; i += 8192) sectionBinary += String.fromCharCode(...sbytes.subarray(i, i + 8192));
            let remote = await githubSection(request, env, 'GET', section, undefined, auth.role);
            let sha = remote.ok ? (await remote.json()).sha || null : null;
            const saved = await githubSection(request, env, 'PUT', section, {
              message: `Update ${section} (${auth.role})`,
              content: btoa(sectionBinary),
              sha,
              branch: env.GITHUB_BRANCH || "main",
            }, auth.role);
            if (saved.ok) sectionResults.push({ section, ok: true });
            else { sectionResults.push({ section, ok: false, status: saved.status }); githubSynced = false; }
          }
        }
      } else {
        committed = true;
        for (const section of ROOT_KEYS) sectionResults.push({ section, ok: true, unchanged: true });
      }
      if (committed) githubSynced = true;
    } catch {}
    try { await writeContentMeta(env, { githubSynced, updatedAt: new Date().toISOString(), sections: sectionResults }); } catch {}
    try { await dropLegacyContent(env); } catch {}
    return json({ ok: true, sha: nextSha, githubSynced, batchError, sections: sectionResults, content: body.content, role: auth.role });
  }
  return json({ error: "D1 content storage is not configured" }, 503);
}
