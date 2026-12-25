import { liveData } from './live-content.js';
import { notifyNewComment } from './notify.js';

const COOKIE = 'lg_visit';
const MESSAGE_ID = /^[A-Za-z0-9_-]{1,64}$/;
const LIKE_COOKIE = 'lg_message_likes';
const LIKE_BODY_LIMIT = 1024;
const JSON_BODY_LIMIT = 4096;
const COMMENT_MAX_LENGTH = 500;
const COMMENT_NAME_MAX_LENGTH = 40;
const COMMENT_RATE_LIMIT_MS = 30_000;

function cookieValue(request, name) {
  const part = (request.headers.get('Cookie') || '').split(';').map((value) => value.trim()).find((value) => value.startsWith(`${name}=`));
  const value = part?.slice(name.length + 1);
  return ID.test(value || '') ? value : '';
}

function cookieVisitor(request) {
  return cookieValue(request, COOKIE);
}

export async function handleMessageInteraction(request, env, publicMessages = []) {
  const url = new URL(request.url);
  if (url.pathname !== '/services/interaction.php') return null;
  const existingVisitor = cookieVisitor(request);
  const visitor = existingVisitor || (request.method === 'GET' || request.method === 'POST' ? crypto.randomUUID().replace(/-/g, '') : '');
  const existingLikeVisitor = cookieValue(request, LIKE_COOKIE);
  const likeVisitor = existingLikeVisitor || visitor || randomVisitorId();
  const cookieHeader = visitor && !existingVisitor ? `${COOKIE}=${visitor}; Path=/; Max-Age=31536000; HttpOnly; Secure; SameSite=Lax` : null;
  const likeCookieHeader = !existingLikeVisitor
    ? `${LIKE_COOKIE}=${likeVisitor}; Path=/; Max-Age=31536000; Secure; SameSite=Lax`
    : null;
  const setCookies = [cookieHeader, likeCookieHeader].filter(Boolean);
  const interactionCookieHeader = setCookies.length ? {'Set-Cookie':setCookies} : {};
  const respond = (payload, status = 200) => json(payload, status, interactionCookieHeader);
  if (!env.ENGAGEMENT) return respond({code:503,msg:'Statistics unavailable',data:{}}, 503);
  let action;
  if (request.method === 'GET') {
    action = url.searchParams.get('action');
    if (action !== 'status') return json({code:400,msg:'Invalid action',data:{}}, 400);
  } else if (request.method === 'POST') {
    if (request.headers.get('Origin') !== url.origin) return json({code:403,msg:'Origin not allowed',data:{}}, 403);
    if (request.headers.get('Content-Type')?.split(';')[0].trim() !== 'application/x-www-form-urlencoded') return json({code:415,msg:'Expected form data',data:{}}, 415);
    const declared = Number(request.headers.get('Content-Length') || 0);
    if (declared > LIKE_BODY_LIMIT) return json({code:413,msg:'Payload too large',data:{}}, 413);
    const reader = request.body?.getReader();
    if (!reader) return json({code:400,msg:'Invalid request',data:{}},400);
    const decoder = new TextDecoder();
    let raw = '', size = 0;
    for (;;) {
      const {value, done} = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > LIKE_BODY_LIMIT) { await reader.cancel(); return json({code:413,msg:'Payload too large',data:{}},413); }
      raw += decoder.decode(value, {stream:true});
    }
    raw += decoder.decode();
    const form = new URLSearchParams(raw);
    action = form.get('action');
    if (!['like','view'].includes(action)) return respond({code:400,msg:'Invalid action',data:{}}, 400);
    if (action === 'view') return respond({code:200,msg:'OK',data:{view_count:0}});
    const targetType = form.get('target_type'), targetId = form.get('target_id');
    const desired = form.has('liked') ? form.get('liked') : null;
    if (desired !== null && !['true','false','1','0'].includes(desired)) return respond({code:400,msg:'Invalid like state',data:{}},400);
    if (targetType !== 'message' || !MESSAGE_ID.test(targetId || '')) return respond({code:400,msg:'Invalid target',data:{}}, 400);
    const found = publicMessages.some((item) => String(item.id) === targetId);
    if (!found) return respond({code:404,msg:'Message not found',data:{}}, 404);
    return messageLikeRequest(env, targetId, likeVisitor, desired === null ? null : ['true','1'].includes(desired), interactionCookieHeader);
  } else return json({code:405,msg:'Method not allowed',data:{}}, 405, {Allow:'GET, POST'});

  const items = (url.searchParams.get('items') || '').split(',').filter(Boolean);
  if (items.length > 100) return respond({code:400,msg:'Too many items',data:{}}, 400);
  const result = [];
  for (const key of items) {
    const [type, id, extra] = key.split(':');
    if (type !== 'message' || !MESSAGE_ID.test(id || '') || extra !== undefined) continue;
    if (!publicMessages.some((item) => String(item.id) === id)) continue;
    const state = await getMessageLikeState(env, id, likeVisitor);
    result.push({target_type:type,target_id:id,liked:state.liked,like_count:state.like_count,view_count:0});
  }
  return respond({code:200,msg:'OK',data:{items:result}});
}

function randomVisitorId() { return crypto.randomUUID().replace(/-/g, ''); }

async function messageLikeRequest(env, id, visitor, desired, cookieHeaders) {
  const stub = env.ENGAGEMENT.get(env.ENGAGEMENT.idFromName(`message:${id}`));
  const response = await stub.fetch('https://engagement.internal/message-like', {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id,visitor,desired})});
  if (!response.ok) return json({code:503,msg:'Statistics unavailable',data:{}},503,cookieHeaders);
  return json({code:200,msg:'OK',data:await response.json()},200,cookieHeaders);
}
async function getMessageLikeState(env, id, visitor) {
  if (!visitor || !env.ENGAGEMENT) return {liked:false,like_count:0};
  const stub = env.ENGAGEMENT.get(env.ENGAGEMENT.idFromName(`message:${id}`));
  const response = await stub.fetch('https://engagement.internal/message-like?id='+encodeURIComponent(id)+'&visitor='+encodeURIComponent(visitor));
  return response.ok ? response.json() : {liked:false,like_count:0};
}


const ID = /^[a-f0-9]{32}$/;
const json = (value, status = 200, headers = {}) => {
  const responseHeaders = new Headers({'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});
  for (const [name, headerValue] of Object.entries(headers)) {
    if (name.toLowerCase() === 'set-cookie' && Array.isArray(headerValue)) {
      for (const cookie of headerValue) responseHeaders.append('Set-Cookie', cookie);
    } else if (headerValue !== undefined && headerValue !== null) {
      responseHeaders.set(name, headerValue);
    }
  }
  return new Response(JSON.stringify(value), {status, headers:responseHeaders});
};

const ENGAGEMENT_TARGETS = new Set(['site','album','article','moment','event','photo','message','comment']);
const TARGET_ID = /^[A-Za-z0-9_-]{1,128}$/;

async function readBoundedJson(request, limit = JSON_BODY_LIMIT) {
  const declared = Number(request.headers.get('Content-Length'));
  if (declared > limit) return {error:json({error:'Payload too large'},413)};
  const reader = request.body?.getReader();
  if (!reader) return {error:json({error:'Invalid request'},400)};
  const decoder = new TextDecoder();
  let text = '', size = 0;
  for (;;) {
    const {value, done} = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) { await reader.cancel(); return {error:json({error:'Payload too large'},413)}; }
    text += decoder.decode(value, {stream:true});
  }
  try { return {value:JSON.parse(text + decoder.decode())}; }
  catch { return {error:json({error:'Invalid JSON'},400)}; }
}

async function handleTargetEngagement(request, env, url, payload) {
  const targetType = payload?.target_type ?? url.searchParams.get('target_type');
  const targetId = payload?.target_id ?? url.searchParams.get('target_id') ?? '';
  const action = payload?.action ?? url.searchParams.get('action') ?? 'status';
  if (!ENGAGEMENT_TARGETS.has(targetType) || !TARGET_ID.test(targetId)) return json({error:'Invalid target'},400);
  if (!['like','unlike','status','comment','comments'].includes(action)) return json({error:'Invalid action'},400);
  if (action === 'comments' && request.method !== 'GET') return json({error:'Method not allowed'},405,{Allow:'GET'});
  if (['like','unlike','comment'].includes(action) && request.method !== 'POST') return json({error:'Method not allowed'},405,{Allow:'POST'});
  if (request.method === 'POST' && request.headers.get('Origin') !== url.origin) return json({error:'Origin not allowed'},403);
  if (!env.ENGAGEMENT) return json({error:'Statistics unavailable'},503);
  let moderation = false;
  if (action === 'comment' || action === 'comments') {
    const content = await liveData(env);
    const settings = content?.['site-content']?.commentSettings ?? {};
    if (settings.enableComments === false) return json({error:'Comments are disabled'},403);
    moderation = settings.requireModeration === true;
  }
  const existingVisitor = cookieVisitor(request);
  const fallbackVisitor = request.headers.get('X-LG-Visitor') || '';
  const visitor = existingVisitor || (ID.test(fallbackVisitor) ? fallbackVisitor : randomVisitorId());
  const namespace = action === 'comment' || action === 'comments' ? 'comments' : targetType === 'message' ? `message:${targetId}` : `target:${targetType}:${targetId}`;
  let comment = null, name = '';
  if (action === 'comment') {
    comment = payload?.text;
    name = payload?.name ?? '';
    if (typeof comment !== 'string' || typeof name !== 'string' || comment.trim().length === 0 || Array.from(comment.trim()).length > COMMENT_MAX_LENGTH || Array.from(name).length > COMMENT_NAME_MAX_LENGTH) return json({error:'Invalid comment'},400);
    comment = comment.trim();
  }
  const stub = env.ENGAGEMENT.get(env.ENGAGEMENT.idFromName(namespace));
  const result = await stub.fetch('https://engagement.internal/target?limit=' + encodeURIComponent(url.searchParams.get('limit') || ''), {
    method:'POST', headers:{'Content-Type':'application/json'},
    body:JSON.stringify({action,targetType,targetId,visitor,comment,name,moderation}),
  });
  if (result.status >= 500) return json({error:'Statistics unavailable'},503);
  if (action === 'comment' && result.ok && !moderation) {
    // Best effort only: an email failure must never fail the comment request.
    await notifyNewComment(env, {targetType,targetId,name,text:comment,status:'approved'}).catch(() => {});
  }
  const headers = new Headers(result.headers);
  if (visitor && !cookieVisitor(request)) headers.set('Set-Cookie', `${COOKIE}=${visitor}; Path=/; Max-Age=31536000; HttpOnly; Secure; SameSite=Lax`);
  return new Response(result.body,{status:result.status,headers});
}

export function shanghaiDate(now = Date.now()) {
  return new Date(now + 8 * 60 * 60_000).toISOString().slice(0, 10);
}

export async function handleEngagement(request, env, albumRecords = null) {
  const url = new URL(request.url);
  if (url.pathname !== '/api/engagement') return null;
  const cookies = request.headers.get('Cookie') || '';
  const visitorCookie = cookies.split(';').map((part) => part.trim()).find((part) => part.startsWith('lg_visit='));
  const visitor = visitorCookie ? visitorCookie.slice(COOKIE.length + 1) : undefined;
  // Batch read: the album list previously issued one request per card (N+1),
  // which on albums.php meant dozens of round trips competing with the page's
  // own assets. One request now returns every album's counters.
  const batchParam = url.searchParams.get('albums');
  if (request.method === 'GET' && batchParam) {
    if (!env.ENGAGEMENT) return json({error:'Statistics unavailable'}, 503);
    const codes = batchParam.split(',').map((s) => s.trim()).filter(Boolean).slice(0, 200);
    const entries = await Promise.all(codes.map(async (code) => {
      const stub = env.ENGAGEMENT.get(env.ENGAGEMENT.idFromName(`album:${code}`));
      const res = await stub.fetch('https://engagement.internal/state', {method:'POST', body:JSON.stringify({kind:'read', album:true})});
      return [code, res.ok ? await res.json() : null];
    }));
    return json(Object.fromEntries(entries.filter(([, v]) => v)));
  }
  let action = {kind:'read', album:url.searchParams.get('album') ?? ''};
  // G2's explicit target API coexists with the original site/album counter contract.
  const targetTypeParam = url.searchParams.get('target_type');
  if (request.method === 'GET' && targetTypeParam) {
    return handleTargetEngagement(request, env, url, null);
  }
  if (request.method === 'POST') {
    if (request.headers.get('Origin') !== url.origin) return json({error:'Origin not allowed'}, 403);
    if (request.headers.get('Content-Type')?.split(';')[0].trim() !== 'application/json') return json({error:'Expected JSON'}, 415);
    const length = Number(request.headers.get('Content-Length'));
    if (length > JSON_BODY_LIMIT) return json({error:'Payload too large'}, 413);
    const parsed = await readBoundedJson(request);
    if (parsed.error) return parsed.error;
    action = parsed.value;
    if (action && action.target_type) return handleTargetEngagement(request, env, url, action);
    if (!action || !['site-view','album-view','album-like'].includes(action.kind) ||
        (action.kind === 'album-like' && typeof action.liked !== 'boolean')) return json({error:'Invalid action'}, 400);
  } else if (request.method !== 'GET') return json({error:'Method not allowed'}, 405, {Allow:'GET, POST'});
  const album = action.album ?? '';
  const albumAction = action.kind === 'album-view' || action.kind === 'album-like';
  if (typeof album !== 'string' || (albumAction && !album) || (action.kind === 'site-view' && album)) return json({error:'Invalid album'}, 400);
  // Site counters (pv/uv) never need album metadata; loading the content payload
  // here made every homepage statistics read wait on a D1 round trip (~1-2s).
  if (albumAction && !albumRecords) albumRecords = (await liveData(env))['site-content']?.albums ?? [];
  if (album && albumRecords && albumRecords.length) {
    const exists = albumRecords.some((item) => String(item.code ?? item.id ?? '') === album);
    if (!exists) return json({error:'Album not found'}, 404);
  }
  if (!env.ENGAGEMENT) return json({error:'Statistics unavailable'}, 503);
  const visitorId = ID.test(visitor ?? '') ? visitor : request.method === 'POST' ? crypto.randomUUID().replace(/-/g, '') : '';
  const name = album ? `album:${album}` : 'site';
  const stub = env.ENGAGEMENT.get(env.ENGAGEMENT.idFromName(name));
  const result = await stub.fetch('https://engagement.internal/state', {method:'POST', body:JSON.stringify({
    kind:action.kind, album:!!album, liked:action.liked, visitor:visitorId,
  })});
  if (!result.ok) return json({error:'Statistics unavailable'}, 503);
  const headers = new Headers(result.headers);
  if (visitorId && visitorId !== visitor) headers.set('Set-Cookie', `${COOKIE}=${visitorId}; Path=/; Max-Age=31536000; HttpOnly; Secure; SameSite=Lax`);
  return new Response(result.body, {status:result.status, headers});
}

export class Engagement {
  constructor(ctx) {
    this.storage = ctx.storage;
    this.sql = ctx.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS counters (key TEXT PRIMARY KEY, value INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS seen (scope TEXT, visitor TEXT, PRIMARY KEY(scope, visitor));
      CREATE TABLE IF NOT EXISTS message_likes (message_id TEXT NOT NULL, visitor TEXT NOT NULL, PRIMARY KEY(message_id, visitor));
      CREATE TABLE IF NOT EXISTS likes (target_type TEXT NOT NULL, target_id TEXT NOT NULL, visitor TEXT NOT NULL, PRIMARY KEY(target_type, target_id, visitor));
      CREATE TABLE IF NOT EXISTS comments (id TEXT PRIMARY KEY, target_type TEXT NOT NULL, target_id TEXT NOT NULL, visitor TEXT NOT NULL, name TEXT NOT NULL, text TEXT NOT NULL, created_at INTEGER NOT NULL, status TEXT NOT NULL);
      INSERT OR IGNORE INTO likes(target_type,target_id,visitor) SELECT 'message',message_id,visitor FROM message_likes;`);
  }
  count(key) {
    return this.sql.exec('SELECT value FROM counters WHERE key = ?', key).toArray()[0]?.value ?? 0;
  }
  increment(key, by = 1) {
    this.sql.exec('INSERT INTO counters VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=value+excluded.value', key, by);
  }
  add(scope, id) {
    return this.sql.exec('INSERT OR IGNORE INTO seen VALUES (?, ?)', scope, id).rowsWritten > 0;
  }
  has(scope, id) {
    return !!id && this.sql.exec('SELECT 1 FROM seen WHERE scope=? AND visitor=?', scope, id).toArray().length > 0;
  }
  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === '/comments/pending' && request.method === 'GET') {
      // Bind the status so both real Durable Object SQL and the test fixture
      // return a result object with .toArray().
      const items = this.sql.exec("SELECT id,target_type,target_id,name,text,created_at,status FROM comments WHERE status=? ORDER BY created_at DESC LIMIT 500", 'pending').toArray();
      return json({items});
    }
    if (url.pathname === '/comments/review' && request.method === 'POST') {
      let input; try { input = await request.json(); } catch { return json({error:'Invalid JSON'},400); }
      const id = String(input?.id || '');
      if (!ID.test(id) || !['approve','reject'].includes(input?.action)) return json({error:'Invalid review'},400);
      const row = this.sql.exec("SELECT target_type,target_id,name,text FROM comments WHERE id=? AND status=?", id, 'pending').toArray()[0] || null;
      const status = input.action === 'approve' ? 'approved' : 'rejected';
      if (status === 'approved') this.sql.exec("UPDATE comments SET status='approved' WHERE id=? AND status='pending'", id);
      else this.sql.exec("DELETE FROM comments WHERE id=? AND status='pending'", id);
      return json({ok:true, action:status, comment:row});
    }
    if (url.pathname === '/target') {
      if (request.method !== 'POST') return json({error:'Method not allowed'},405,{Allow:'POST'});
      const {action,targetType,targetId,visitor,comment,name='',moderation=false} = await request.json();
      if (!ENGAGEMENT_TARGETS.has(targetType) || !TARGET_ID.test(targetId || '') || !['status','like','unlike','comment','comments'].includes(action) || (action !== 'status' && action !== 'comments' && !ID.test(visitor || ''))) return json({error:'Invalid target engagement'},400);
      if (action === 'comments') {
        const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit')) || 50));
        const rows = this.sql.exec("SELECT id,target_type,target_id,name,text,created_at,status FROM comments WHERE target_type=? AND target_id=? AND status='approved' ORDER BY created_at DESC LIMIT ?",targetType,targetId,limit).toArray();
        return json({comments:rows.reverse()});
      }
      if (action === 'comment') {
        if (typeof comment !== 'string' || !comment.trim() || Array.from(comment.trim()).length > COMMENT_MAX_LENGTH || typeof name !== 'string' || Array.from(name).length > COMMENT_NAME_MAX_LENGTH) return json({error:'Invalid comment'},400);
        const result = this.storage.transactionSync(() => {
          const cutoff = Date.now() - COMMENT_RATE_LIMIT_MS;
          const recent = this.sql.exec('SELECT created_at FROM comments WHERE visitor=? ORDER BY created_at DESC LIMIT 1',visitor).toArray()[0]?.created_at ?? 0;
          if (recent > cutoff) return {limited:true, retryAfter:Math.ceil((recent + COMMENT_RATE_LIMIT_MS - Date.now()) / 1000)};
          const id = randomVisitorId();
          const created_at = Date.now();
          const status = moderation ? 'pending' : 'approved';
          this.sql.exec('INSERT INTO comments VALUES (?,?,?,?,?,?,?,?)',id,targetType,targetId,visitor,name.trim(),comment.trim(),created_at,status);
          return {comment:{id,target_type:targetType,target_id:targetId,name:name.trim(),text:comment.trim(),created_at,status}};
        });
        return result.limited ? json({error:'Rate limit exceeded',retry_after:result.retryAfter},429,{'Retry-After':String(result.retryAfter)}) : json(result);
      }
      const data = this.storage.transactionSync(() => {
        let changed = false;
        const legacyTarget = targetType === 'message';
        if (action === 'like') {
          changed = this.sql.exec('INSERT OR IGNORE INTO likes(target_type,target_id,visitor) VALUES (?,?,?)',targetType,targetId,visitor).rowsWritten > 0;
          if (legacyTarget) this.sql.exec('INSERT OR IGNORE INTO message_likes(message_id,visitor) VALUES (?,?)',targetId,visitor);
        }
        if (action === 'unlike') {
          changed = this.sql.exec('DELETE FROM likes WHERE target_type=? AND target_id=? AND visitor=?',targetType,targetId,visitor).rowsWritten > 0;
          if (legacyTarget) this.sql.exec('DELETE FROM message_likes WHERE message_id=? AND visitor=?',targetId,visitor);
        }
        const likedQuery = legacyTarget
          ? this.sql.exec('SELECT 1 FROM message_likes WHERE message_id=? AND visitor=?',targetId,visitor)
          : this.sql.exec('SELECT 1 FROM likes WHERE target_type=? AND target_id=? AND visitor=?',targetType,targetId,visitor);
        const countQuery = legacyTarget
          ? this.sql.exec('SELECT COUNT(*) AS count FROM message_likes WHERE message_id=?',targetId)
          : this.sql.exec('SELECT COUNT(*) AS count FROM likes WHERE target_type=? AND target_id=?',targetType,targetId);
        const like_count = countQuery.toArray()[0]?.count ?? 0;
        this.sql.exec('INSERT INTO counters(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value',`likes:${targetType}:${targetId}`,like_count);
        return {liked:!!visitor && likedQuery.toArray().length > 0,
          like_count, view_count:0, changed};
      });
      return json(data);
    }
    if (url.pathname === '/message-like') {
      if (request.method === 'GET') {
        const visitor = ID.test(url.searchParams.get('visitor') || '') ? url.searchParams.get('visitor') : '';
        const id = url.searchParams.get('id') || '';
        const liked = !!visitor && !!this.sql.exec('SELECT 1 FROM message_likes WHERE message_id=? AND visitor=?', id, visitor).toArray().length;
        const like_count = this.sql.exec('SELECT COUNT(*) AS count FROM message_likes WHERE message_id=?', id).toArray()[0]?.count ?? 0;
        return json({liked, like_count});
      }
      if (request.method !== 'POST') return json({error:'Method not allowed'},405,{Allow:'GET, POST'});
      const {id, visitor, desired = null} = await request.json();
      if (typeof id !== 'string' || !MESSAGE_ID.test(id) || !ID.test(visitor || '') || (desired !== null && typeof desired !== 'boolean')) return json({error:'Invalid message like'},400);
      const data = this.storage.transactionSync(() => {
        const currentlyLiked = !!this.sql.exec('SELECT 1 FROM message_likes WHERE message_id=? AND visitor=?', id, visitor).toArray().length;
        if (desired === null ? currentlyLiked : !desired) this.sql.exec('DELETE FROM message_likes WHERE message_id=? AND visitor=?', id, visitor);
        else this.sql.exec('INSERT OR IGNORE INTO message_likes(message_id,visitor) VALUES (?,?)', id, visitor);
        return {liked:!!this.sql.exec('SELECT 1 FROM message_likes WHERE message_id=? AND visitor=?', id, visitor).toArray().length,
          like_count:this.sql.exec('SELECT COUNT(*) AS count FROM message_likes WHERE message_id=?', id).toArray()[0]?.count ?? 0};
      });
      return json(data);
    }
    const {kind, album, liked, visitor} = await request.json();
    const day = shanghaiDate();
    const data = this.storage.transactionSync(() => {
      if (album) {
        if (kind === 'album-view') {
          this.increment('views');
          if (visitor) this.add('album-viewers', visitor);
        }
        if (kind === 'album-like') {
          if (liked && this.add('likes', visitor)) this.increment('likes');
          if (!liked && this.sql.exec('DELETE FROM seen WHERE scope=? AND visitor=?', 'likes', visitor).rowsWritten) this.increment('likes', -1);
        }
        return {views:this.count('views'), likes:this.count('likes'), liked:this.has('likes', visitor), uniqueViewers:this.sql.exec('SELECT COUNT(*) AS count FROM seen WHERE scope=?', 'album-viewers').toArray()[0]?.count ?? 0};
      }
      if (kind === 'site-view') {
        // Only today's deduplication data is needed; preserve the cumulative browser IDs.
        this.sql.exec('DELETE FROM seen WHERE scope >= ? AND scope < ?', 'day:', `day:${day}`);
        this.sql.exec("DELETE FROM counters WHERE key LIKE 'day:%' AND key NOT IN (?, ?)", `day:${day}:pv`, `day:${day}:uv`);
        this.increment('pv');
        this.increment(`day:${day}:pv`);
        if (this.add('total', visitor)) this.increment('uv');
        if (this.add(`day:${day}`, visitor)) this.increment(`day:${day}:uv`);
      }
      return {todayPv:this.count(`day:${day}:pv`), todayUv:this.count(`day:${day}:uv`), totalPv:this.count('pv'), totalUv:this.count('uv')};
    });
    return json(data);
  }
}
