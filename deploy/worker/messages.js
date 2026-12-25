import { API_DATA } from './src/api-data.generated.js';
import { notifyMessageReply, notifyNewComment } from './notify.js';
import { chineseCityName } from './city-name.js';

const json = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), {
  status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers },
});
const MAX_BODY = 12 * 1024;
const MAX_ROWS = 500;
const RATE_WINDOW_MS = 60_000;
const RATE_LIMIT = 4;
const TEXT_LIMIT = 1000;
const NAME_LIMIT = 40;
const CITY_LIMIT = 80;
const WEATHER_LIMIT = 80;

function errorDetail(error) {
  return String(error?.message || error || '未知错误').slice(0, 300);
}
function copyResponse(response) {
  return new Response(response.body, { status: response.status, headers: response.headers });
}
/** Notification delivery is best-effort and must never roll back a comment or review. */
async function notifySafely(task) {
  try { return await task(); } catch { return { skipped: true }; }
}

function text(value, max, required = false) {
  if (typeof value !== 'string') return '';
  const clean = value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim();
  return required ? clean.slice(0, max) : clean.slice(0, max);
}
function num(value) {
  if (value === '' || value === null || value === undefined) return null;
  const n = Number(value);
  return Number.isFinite(n) && n >= -180 && n <= 180 ? n : null;
}
function getAddress(request) {
  const raw = request.headers.get('CF-Connecting-IP') || 'unknown';
  return raw.slice(0, 80);
}
/**
 * 留言卡底部要显示「系统 · 浏览器」两个标签，但入库时只存了原始 UA 串。
 * 这里在读接口解析一次，避免为了两个标签再往表里加列（老数据也就都有值了）。
 */
function describeUserAgent(value) {
  const ua = typeof value === 'string' ? value : '';
  if (!ua) return { os: '', browser: '' };
  let os = '';
  if (/Windows NT 10\.0/i.test(ua)) os = 'Windows';
  else if (/Windows/i.test(ua)) os = 'Windows';
  else if (/Android/i.test(ua)) os = 'Android';
  else if (/iPhone|iPod/i.test(ua)) os = 'iOS';
  else if (/iPad/i.test(ua)) os = 'iPadOS';
  else if (/Mac OS X|Macintosh/i.test(ua)) os = 'macOS';
  else if (/CrOS/i.test(ua)) os = 'ChromeOS';
  else if (/Linux/i.test(ua)) os = 'Linux';
  let browser = '';
  if (/MicroMessenger/i.test(ua)) browser = '微信';
  else if (/Edg(e|A|iOS)?\//i.test(ua)) browser = 'Edge';
  else if (/OPR\/|Opera/i.test(ua)) browser = 'Opera';
  else if (/Firefox\/|FxiOS/i.test(ua)) browser = 'Firefox';
  else if (/CriOS/i.test(ua)) browser = 'Chrome';
  else if (/Chrome\//i.test(ua)) browser = 'Chrome';
  else if (/Safari\//i.test(ua)) browser = 'Safari';
  return { os, browser };
}
function isAllowedOrigin(request, url) {
  const origin = request.headers.get('Origin');
  return origin === url.origin;
}
function baseMessages(data = API_DATA) {
  const list = data?.['messages-list-all']?.data?.items;
  return Array.isArray(list) ? list : [];
}
function messageStub(env) {
  if (!env.MESSAGES) return null;
  return env.MESSAGES.get(env.MESSAGES.idFromName('public-messages'));
}
function settingEnabled(value) {
  return String(value ?? '') === '1' || value === true;
}

export async function handleMessageAdmin(request, env, auth) {
  try {
    return await routeMessageAdmin(request, env, auth);
  } catch (error) {
    return json({ ok: false, error: '留言服务暂时不可用，请稍后再试', detail: errorDetail(error) }, 502);
  }
}

async function routeMessageAdmin(request, env, auth) {
  const path = new URL(request.url).pathname;
  if (!path.startsWith('/api/admin/messages/')) return null;
  const stub = messageStub(env);
  if (!stub) return json({ error: '留言服务暂不可用' }, 503);
  if (path === '/api/admin/messages/config') {
    if (request.method === 'GET') {
      const response = await stub.fetch('https://messages.internal/config');
      return copyResponse(response);
    }
    if (request.method !== 'PUT') return json({ error: 'Method not allowed' }, 405, { Allow: 'GET, PUT' });
    let body; try { body = await request.json(); } catch { return json({ error: 'Invalid JSON' }, 400); }
    if (!body || Object.keys(body).length !== 1 || typeof body.enabled !== 'boolean') return json({ error: '审核开关必须是布尔值' }, 400);
    const response = await stub.fetch('https://messages.internal/config', {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    if (!response.ok) {
      const payload = await response.clone().json().catch(() => null);
      return json({
        ok: false,
        error: payload?.error || '审核设置未能保存',
        detail: payload?.detail || `存储服务返回 HTTP ${response.status}`,
        enabled: payload?.enabled,
      }, response.status || 502);
    }
    const payload = await response.clone().json().catch(() => null);
    if (!payload || payload.ok !== true || payload.enabled !== body.enabled) {
      return json({ ok: false, error: '审核设置保存后校验失败，请重试', detail: payload?.detail || '存储回读结果与提交值不一致', enabled: payload?.enabled }, 502);
    }
    return copyResponse(response);
  }
  if (path === '/api/admin/messages/pending') {
    if (request.method !== 'GET') return json({ error: 'Method not allowed' }, 405, { Allow: 'GET' });
    const response = await stub.fetch('https://messages.internal/pending');
      return copyResponse(response);
  }
  if (path === '/api/admin/messages/all') {
    if (request.method !== 'GET') return json({ error: 'Method not allowed' }, 405, { Allow: 'GET' });
    const response = await stub.fetch('https://messages.internal/all');
      return copyResponse(response);
  }
  if (path === '/api/admin/messages/delete' || path === '/api/admin/messages/hide' || path === '/api/admin/messages/unhide') {
    if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405, { Allow: 'POST' });
    let body; try { body = await request.json(); } catch { return json({ error: 'Invalid JSON' }, 400); }
    if (!body || !/^[0-9]{1,20}$/.test(String(body.id || ''))) return json({ error: '留言参数无效' }, 400);
    const action = path.endsWith('/delete') ? 'delete' : path.endsWith('/unhide') ? 'unhide' : 'hide';
    const response = await stub.fetch(`https://messages.internal/${action}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: String(body.id) }),
    });
    return copyResponse(response);
  }
  if (path === '/api/admin/messages/review') {
    if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405, { Allow: 'POST' });
    let body; try { body = await request.json(); } catch { return json({ error: 'Invalid JSON' }, 400); }
    if (!body || !/^[0-9]{1,20}$/.test(String(body.id || '')) || !['approve', 'reject'].includes(body.action)) return json({ error: '审核参数无效' }, 400);
    const response = await stub.fetch('https://messages.internal/review', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    const reviewClone = response.clone();
    const reviewPayload = await reviewClone.json().catch(() => null);
    if (reviewPayload && reviewPayload.action === 'approved' && reviewPayload.message) {
      if (reviewPayload.message.parent_id && reviewPayload.parent) {
        await notifySafely(() => notifyMessageReply(env, { reply: reviewPayload.message, parent: reviewPayload.parent, approved: true }));
      } else {
        // 审核通过的新留言（非回复）同样要通知收件人。
        await notifySafely(() => notifyNewComment(env, {
          targetType: 'message', targetId: reviewPayload.message.id,
          name: reviewPayload.message.name, text: reviewPayload.message.text, status: 'published', approved: true,
        }));
      }
    }
    return copyResponse(response);
  }
  return json({ error: 'Not found' }, 404);
}

export async function handleMessageSubmit(request, env) {
  const url = new URL(request.url);
  if (url.pathname !== '/services/message.php') return null;
  if (request.method !== 'POST') return json({ Status: false, code: 405, message: 'Method not allowed' }, 405, { Allow: 'POST' });
  if (!isAllowedOrigin(request, url)) return json({ Status: false, code: 403, message: '请求来源校验失败' }, 403);
  if (!/^application\/x-www-form-urlencoded(?:\s*;|$)/i.test(request.headers.get('Content-Type') || '')) {
    return json({ Status: false, code: 415, message: '不支持的提交格式' }, 415);
  }
  const declared = Number(request.headers.get('Content-Length') || 0);
  if (declared > MAX_BODY) return json({ Status: false, code: 413, message: '留言内容过大' }, 413);
  const raw = await request.text();
  if (new TextEncoder().encode(raw).byteLength > MAX_BODY) return json({ Status: false, code: 413, message: '留言内容过大' }, 413);
  const form = new URLSearchParams(raw);
  const message = text(form.get('text') || form.get('content') || '', TEXT_LIMIT, true);
  if (!message) return json({ Status: false, code: 400, message: '留言内容不能为空' }, 400);
  const name = text(form.get('name') || '匿名', NAME_LIMIT) || '匿名';
  const qq = text(form.get('qq') || '', 20);
  if (qq && !/^(?:anon|\d{5,12})$/i.test(qq)) return json({ Status: false, code: 400, message: 'QQ 号格式不正确' }, 400);
  const parentValue = form.get('parent_id');
  const parentId = parentValue && /^[0-9]{1,20}$/.test(parentValue) ? parentValue : null;
  if (parentValue && !parentId) return json({ Status: false, code: 400, message: '回复对象无效' }, 400);
  const coordsLat = num(form.get('lat'));
  const coordsLng = num(form.get('lng'));
  // 浏览器定位需要用户授权，大多数访客不会给；此时退回 Cloudflare 依据
  // 请求来源 IP 解析出的城市级坐标（免费计划同样提供 request.cf）。
  const cf = request.cf || {};
  const cfLat = Number(cf.latitude);
  const cfLng = Number(cf.longitude);
  const clientLat = coordsLat !== null && coordsLat >= -90 && coordsLat <= 90 ? coordsLat : null;
  const clientLng = coordsLng !== null && coordsLng >= -180 && coordsLng <= 180 ? coordsLng : null;
  const hasClientCoords = clientLat !== null && clientLng !== null;
  const ipLatitude = Number.isFinite(cfLat) && cfLat >= -90 && cfLat <= 90 ? cfLat : null;
  const ipLongitude = Number.isFinite(cfLng) && cfLng >= -180 && cfLng <= 180 ? cfLng : null;
  const latitude = hasClientCoords ? clientLat : ipLatitude;
  const longitude = hasClientCoords ? clientLng : ipLongitude;
  // Edge geo returns pinyin ("Handan"); store the Chinese city name so the
  // message card chips and weather read Chinese regardless of visitor origin.
  const city = chineseCityName(text(form.get('city') || cf.city || '', CITY_LIMIT));
  const weather = text(form.get('weather') || '', WEATHER_LIMIT);
  const weatherIcon = text(form.get('weather_icon') || '', 32);
  const ua = text(request.headers.get('User-Agent') || '', 160);
  const visitorKey = getAddress(request);
  const stub = messageStub(env);
  if (!stub) return json({ Status: false, code: 503, message: '留言服务暂不可用' }, 503);
  const response = await stub.fetch('https://messages.internal/submit', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message, name, qq, parentId, city, weather, weatherIcon, latitude, longitude, ua, visitorKey }),
  });
  const submitClone = response.clone();
  const submitPayload = await submitClone.json().catch(() => null);
  if (submitPayload && submitPayload.Status === true && submitPayload.data) {
    const isPending = submitPayload.data.pending === true;
    if (submitPayload.data.parent) {
      const parent = { ...submitPayload.data.parent, id: submitPayload.data.parent.id || parentId };
      await notifySafely(() => notifyMessageReply(env, {
        reply: { id: submitPayload.data.id, parent_id: parent.id, name, text: message }, parent, pending: isPending,
      }));
    } else {
      // 待审核留言立即提醒管理员；公开留言直接送达新留言通知。
      await notifySafely(() => notifyNewComment(env, {
        targetType: 'message', targetId: submitPayload.data.id, name, text: message, status: isPending ? 'pending' : 'published',
      }));
    }
  }
  return copyResponse(response);
}

export async function handleMessageList(request, env, projectedData = null) {
  const url = new URL(request.url);
  if (url.pathname !== '/services/message-list.php') return null;
  if (request.method !== 'GET' && request.method !== 'HEAD') return json({ code: 405, msg: 'Method not allowed' }, 405, { Allow: 'GET, HEAD' });
  if (!env.MESSAGES) return json({ code: 503, msg: '留言服务暂不可用' }, 503);
  const replies = url.searchParams.get('action') === 'replies';
  const parentId = url.searchParams.get('parent_id') || '';
  const start = Math.max(0, Number(url.searchParams.get('offset') || 0) || 0);
  const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit') || 50) || 50));
  const stub = messageStub(env);
  if (!stub) return json({ code: 503, msg: '留言服务暂不可用' }, 503);
  const response = await stub.fetch('https://messages.internal/list');
  if (!response.ok) return json({ code: 503, msg: '留言服务暂不可用' }, 503);
  const stored = await response.json();
  const hiddenIds = new Set(Array.isArray(stored.hiddenIds) ? stored.hiddenIds.map(String) : []);
  const live = (Array.isArray(stored.items) ? stored.items : []).filter((item) => !item.pending && !item.hidden);
  const liveIds = new Set(live.map((item) => String(item.id)));
  const items = [...baseMessages(projectedData || API_DATA).filter((item) => !liveIds.has(String(item.id)) && !hiddenIds.has(String(item.id))), ...live];
  if (request.method === 'HEAD') return new Response(null, { headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
  if (replies) {
    const matching = items.filter((item) => String(item.parent_id || '') === parentId);
    const selected = matching.slice(start, start + limit);
    const parent = items.find((item) => String(item.id) === parentId) || null;
    return json({ code: 200, msg: '查询成功', data: { parent, replies: selected, count: matching.length, items: selected, pagination: { page: Math.floor(start / limit) + 1, limit, total: matching.length, has_more: start + selected.length < matching.length } } });
  }
  const roots = items.filter((item) => !item.parent_id).sort((a,b) => Number(b.timestamp)-Number(a.timestamp));
  const selected = roots.slice(start, start + limit);
  return json({ code: 200, msg: '查询成功', data: { items: selected, pagination: { page: Math.floor(start / limit) + 1, limit, total: roots.length, has_more: start + selected.length < roots.length } } });
}

export class Messages {
  constructor(ctx) {
    this.storage = ctx.storage;
    this.sql = ctx.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS messages (id TEXT PRIMARY KEY, parent_id TEXT, name TEXT NOT NULL, qq TEXT, text TEXT NOT NULL, city TEXT, weather TEXT, weather_icon TEXT, latitude REAL, longitude REAL, user_agent TEXT, created_at INTEGER NOT NULL, pending INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS hidden_messages (id TEXT PRIMARY KEY);
      CREATE TABLE IF NOT EXISTS rate_limits (visitor TEXT NOT NULL, created_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);`);
    // ALTER TABLE keeps deployed Durable Object databases compatible; only
    // suppress the expected duplicate-column error on subsequent startups.
    try { this.sql.exec('ALTER TABLE messages ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0'); }
    catch (error) { if (!/duplicate column/i.test(String(error?.message || error))) throw error; }
    try { this.sql.exec('ALTER TABLE messages ADD COLUMN avatar TEXT'); }
    catch (error) { if (!/duplicate column/i.test(String(error?.message || error))) throw error; }
    if (!this.sql.exec("SELECT value FROM settings WHERE key='moderation'").toArray().length) this.sql.exec("INSERT INTO settings(key,value) VALUES('moderation','0')");
  }
  moderationEnabled() {
    return this.sql.exec("SELECT value FROM settings WHERE key='moderation'").toArray()[0]?.value === '1';
  }
  async fetch(request) {
    const url = new URL(request.url);
    if (request.method === 'GET' && url.pathname === '/config') return json({ enabled: this.moderationEnabled() });
    if (request.method === 'PUT' && url.pathname === '/config') {
      let input;
      try { input = await request.json(); } catch { return json({ ok: false, error: '审核设置格式无效', detail: '请求正文不是有效的 JSON', enabled: this.moderationEnabled() }, 400); }
      if (!input || typeof input.enabled !== 'boolean') return json({ ok: false, error: '审核开关必须是布尔值', detail: 'enabled 字段类型不正确', enabled: this.moderationEnabled() }, 400);
      try {
        // OR REPLACE works whether or not the moderation row already exists;
        // read it back so a write that did not stick is never reported as saved.
        this.sql.exec("INSERT OR REPLACE INTO settings(key,value) VALUES('moderation',?)", input.enabled ? '1' : '0');
        const stored = this.moderationEnabled();
        if (stored !== input.enabled) {
          return json({ ok: false, error: '审核设置未能保存', detail: `写入回读不一致：期望 ${input.enabled}，实际 ${stored}`, enabled: stored }, 500);
        }
        return json({ ok: true, enabled: stored });
      } catch (error) {
        return json({ ok: false, error: '审核设置无法写入存储', detail: String(error?.message || error || '未知存储错误').slice(0, 300), enabled: this.moderationEnabled() }, 500);
      }
    }
    if (request.method === 'GET' && url.pathname === '/pending') {
      const items = this.sql.exec('SELECT id, parent_id, name, qq, text, city, weather, weather_icon, latitude, longitude, created_at FROM messages WHERE pending=1 ORDER BY created_at DESC LIMIT ?', MAX_ROWS).toArray().map((row) => ({
        id: row.id, parent_id: row.parent_id || null, name: row.name, qq: row.qq, text: row.text,
        city: row.city || '', weather: row.weather || '', timestamp: row.created_at,
      }));
      return json({ items, moderationEnabled: this.moderationEnabled() });
    }
    if (request.method === 'POST' && url.pathname === '/review') {
      const input = await request.json();
      const row = this.sql.exec('SELECT id, parent_id, name, qq, text, created_at FROM messages WHERE id=? AND pending=1', input.id).toArray()[0] || null;
      const parentRow = row && row.parent_id ? (this.sql.exec('SELECT id, name, qq, text FROM messages WHERE id=?', row.parent_id).toArray()[0] || null) : null;
      const result = this.storage.transactionSync(() => {
        if (input.action === 'approve') {
          this.sql.exec('UPDATE messages SET pending=0 WHERE id=? AND pending=1', input.id);
          return 'approved';
        }
        this.sql.exec('DELETE FROM messages WHERE id=? AND pending=1', input.id);
        return 'rejected';
      });
      return json({ ok: true, action: result, message: row ? { id: row.id, parent_id: row.parent_id || null, name: row.name, qq: row.qq, text: row.text } : null, parent: parentRow ? { id: parentRow.id, name: parentRow.name, qq: parentRow.qq, text: parentRow.text } : null });
    }
    if ((request.method === 'POST' || request.method === 'DELETE') && ['/hide', '/unhide', '/delete'].includes(url.pathname)) {
      const input = request.method === 'DELETE' ? { id: url.searchParams.get('id') } : await request.json();
      const id = String(input?.id || '');
      if (!/^[0-9]{1,20}$/.test(id)) return json({ error: 'Invalid id' }, 400);
      this.storage.transactionSync(() => {
        if (url.pathname === '/delete') {
          // Keep a tombstone so static baseline copies cannot reappear.
          this.sql.exec('INSERT INTO hidden_messages(id) VALUES (?) ON CONFLICT(id) DO NOTHING', id);
          this.sql.exec('DELETE FROM messages WHERE id=?', id);
        } else if (url.pathname === '/unhide') {
          this.sql.exec('DELETE FROM hidden_messages WHERE id=?', id);
          this.sql.exec('UPDATE messages SET hidden=0 WHERE id=?', id);
        } else {
          this.sql.exec('INSERT INTO hidden_messages(id) VALUES (?) ON CONFLICT(id) DO NOTHING', id);
          this.sql.exec('UPDATE messages SET hidden=1 WHERE id=?', id);
        }
      });
      return json({ ok: true, id, action: url.pathname.slice(1) });
    }
    if (request.method === 'GET' && url.pathname === '/all') {
      // Admin-only internal method: returns every stored message including
      // pending ones, in stable creation order for display in the admin panel.
      const items = this.sql.exec('SELECT id, parent_id, name, qq, text, city, weather, created_at, pending FROM messages ORDER BY created_at DESC LIMIT ?', MAX_ROWS).toArray().map((row) => ({
        id: row.id,
        parent_id: row.parent_id || null,
        name: row.name,
        qq: row.qq,
        text: row.text,
        city: row.city || '',
        weather: row.weather || '',
        created_at: row.created_at,
        pending: !!row.pending,
      }));
      const hiddenIds = this.sql.exec('SELECT id FROM hidden_messages').toArray().map((row) => row.id);
      return json({ items, hiddenIds });
    }
    if (request.method === 'GET' && url.pathname === '/list') {
      const items = this.sql.exec('SELECT id, parent_id, name, qq, text, city, weather, weather_icon, latitude, longitude, user_agent, created_at, pending, hidden FROM messages WHERE hidden=0 ORDER BY created_at DESC LIMIT ?', MAX_ROWS).toArray().map((row) => ({
        id: row.id, parent_id: row.parent_id || null, reply_to_id: null, name: row.name, qq: row.qq,
        text: row.text, city: chineseCityName(row.city || ''), weather: row.weather || '', weather_icon: row.weather_icon || '', lat: row.latitude, lng: row.longitude,
        os: describeUserAgent(row.user_agent).os, browser: describeUserAgent(row.user_agent).browser,
        timestamp: row.created_at, timeStr: new Date(row.created_at).toISOString(), like_count: 0,
        isAnon: row.qq === 'anon', avatar: row.avatar || '', pending: !!row.pending, badge: { type: 'visitor', level: 1, label: '访客' }, replyCount: 0,
      }));
      const counts = new Map();
      for (const item of items) if (item.parent_id) counts.set(item.parent_id, (counts.get(item.parent_id) || 0) + 1);
      for (const item of items) item.replyCount = counts.get(String(item.id)) || 0;
      const hiddenIds = this.sql.exec('SELECT id FROM hidden_messages').toArray().map((row) => row.id);
      return json({ items, hiddenIds });
    }
    if (request.method !== 'POST' || url.pathname !== '/submit') return json({ error: 'Not found' }, 404);
    const input = await request.json();
    const now = Date.now();
    const result = this.storage.transactionSync(() => {
      this.sql.exec('DELETE FROM rate_limits WHERE created_at < ?', now - RATE_WINDOW_MS);
      const count = this.sql.exec('SELECT COUNT(*) AS n FROM rate_limits WHERE visitor=?', input.visitorKey).toArray()[0]?.n || 0;
      if (count >= RATE_LIMIT) return null;
      this.sql.exec('INSERT INTO rate_limits VALUES (?, ?)', input.visitorKey, now);
      if (this.sql.exec('SELECT COUNT(*) AS n FROM messages LIMIT 1').toArray()[0]?.n >= MAX_ROWS) return false;
      let parentRow = null;
      if (input.parentId) {
        parentRow = this.sql.exec('SELECT id, name, qq, text FROM messages WHERE id=? AND parent_id IS NULL AND pending=0', input.parentId).toArray()[0] || null;
        if (!parentRow) return false;
      }
      const id = String(now) + String(Math.floor(Math.random() * 1e6)).padStart(6, '0');
      const pending = this.moderationEnabled() ? 1 : 0;
      this.sql.exec('INSERT INTO messages (id,parent_id,name,qq,avatar,text,city,weather,weather_icon,latitude,longitude,user_agent,created_at,pending) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
        id, input.parentId || null, input.name, input.qq || 'anon', input.avatar || '', input.message, input.city, input.weather, input.weatherIcon, input.latitude, input.longitude, input.ua, now, pending);
      return { id, now, pending: !!pending, parent: parentRow ? { id: parentRow.id, name: parentRow.name, qq: parentRow.qq, text: parentRow.text } : null };
    });
    if (result === null) return json({ Status: false, code: 429, message: '留言太频繁，请稍后再试' }, 429);
    if (result === false) return json({ Status: false, code: 409, message: '无法回复此留言或留言数量已达上限' }, 409);
    return json({ Status: true, code: 200, message: result.pending ? '留言已提交，审核通过后将公开显示' : (input.parentId ? '回复成功' : '留言成功'), data: { id: result.id, pending: result.pending, parent: result.parent || null } }, 200);
  }
}
