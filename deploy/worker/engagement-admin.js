/**
 * Admin API for reviewing comments stored in the Engagement Durable Object.
 * Pattern mirrors messages.js handleMessageAdmin.
 */
import { notifyNewComment } from './notify.js';

const json = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), {
  status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers },
});
const ID = /^[a-f0-9]{32}$/;

export async function handleCommentAdmin(request, env) {
  const path = new URL(request.url).pathname;
  if (!path.startsWith('/api/admin/comments/')) return null;
  if (!env.ENGAGEMENT) return json({ error: '评论服务暂不可用' }, 503);
  const stub = env.ENGAGEMENT.get(env.ENGAGEMENT.idFromName('comments'));
  const forward = async (internalPath, options) => {
    const response = await stub.fetch('https://engagement.internal' + internalPath, options);
    return new Response(response.body, { status: response.status, headers: response.headers });
  };
  if (path === '/api/admin/comments/pending') {
    if (request.method !== 'GET') return json({ error: 'Method not allowed' }, 405, { Allow: 'GET' });
    return forward('/comments/pending');
  }
  if (path === '/api/admin/comments/review') {
    if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405, { Allow: 'POST' });
    let body; try { body = await request.json(); } catch { return json({ error: 'Invalid JSON' }, 400); }
    if (!body || !ID.test(String(body.id || '')) || !['approve', 'reject'].includes(body.action)) return json({ error: '审核参数无效' }, 400);
    const response = await forward('/comments/review', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: body.id, action: body.action }) });
    if (response.ok && body.action === 'approve') {
      try {
        const result = await response.clone().json();
        if (result?.comment?.text) await notifyNewComment(env, { ...result.comment, status: 'approved' }).catch(() => {});
      } catch { /* notification is best effort */ }
    }
    return response;
  }
  return json({ error: 'Not found' }, 404);
}
