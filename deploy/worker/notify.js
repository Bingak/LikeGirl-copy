/**
 * Resend email notification helper.
 *
 * Official API: POST https://api.resend.com/emails
 *   Authorization: Bearer re_xxx
 *   Content-Type: application/json
 *   Body: { from, to, subject, html?, text? }   (to: string or up to 50 strings)
 *   Success: { id: "..." }   Errors: { name, message, statusCode? }
 *   Optional Idempotency-Key header: unique per request, 24h expiry, max 256 chars.
 *
 * The API key is stored as a Worker secret (RESEND_API_KEY); the sender and
 * recipient addresses plus the on/off switch live in D1 settings (notifySettings) so
 * the admin can edit them without a redeploy.
 */

const json = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), {
  status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers },
});

const EMAIL_RE = /^[^\u0000-\u001f\s@<>]+@[^\u0000-\u001f\s@<>]+\.[^\u0000-\u001f\s@<>]+$/;
const extractEmail = (value) => String(value ?? '').replace(/^.*<\s*([^>]+?)\s*>$/, '$1').trim();
const SETTINGS_KEY = 'notifySettings';
// Overridable on every request through Worker vars: PUBLIC_SITE_URL and
// NOTIFY_FROM. The neutral fallbacks never contain another owner's domain.
const FALLBACK_FROM = 'LOVE NEST <onboarding@resend.dev>';
const FALLBACK_BRAND_URL = 'https://example.com/';
let DEFAULT_FROM = FALLBACK_FROM;
/** 后台保存的“网站通知邮箱”（发件地址）优先于 Worker 变量和通用默认值。 */
export function validNotifyFrom(value) {
  if (typeof value !== 'string') return '';
  const from = value.trim();
  if (!from || from.length > 200 || /[\u0000-\u001f\u007f]/.test(from)) return '';
  return EMAIL_RE.test(extractEmail(from)) ? from : '';
}
function resolveNotifyFrom(settings) {
  return validNotifyFrom(settings?.from) || validNotifyFrom(DEFAULT_FROM) || FALLBACK_FROM;
}
const NOTIFY_SUBJECT = 'LOVE NESTの小窝上有新留言了喵~';
const REPLY_SUBJECT = 'LOVE NESTの小窝上有人回复了某人的留言喵~';
/* 发给被回复留言者的主题（站主指定，两个「的」按原文保留）；管理员抄送仍用 REPLY_SUBJECT。 */
const GUEST_REPLY_SUBJECT = 'LOVE NESTの小窝上有人回复了你的的留言喵~';
const QQ_RE = /^\d{5,12}$/;
const MAX_RECIPIENTS = 50;
let BRAND_URL = FALLBACK_BRAND_URL;
let ADMIN_URL = FALLBACK_BRAND_URL + 'admin/';
const BRAND_NAME = 'LOVE NESTの小窝';
const EMAIL_FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI','PingFang SC','Hiragino Sans GB','Microsoft YaHei',Arial,sans-serif";
const DIGITS_RE = /^\d{1,20}$/;

/** Derive email links and sender from this deployment's public configuration. */
function configureBrand(env) {
  let origin = FALLBACK_BRAND_URL;
  try {
    const parsed = new URL(String(env?.PUBLIC_SITE_URL || ''));
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') origin = parsed.origin + '/';
  } catch (_) { /* keep neutral fallback */ }
  BRAND_URL = origin;
  ADMIN_URL = origin + 'admin/';
  const sender = String(env?.NOTIFY_FROM || '').trim();
  DEFAULT_FROM = sender || FALLBACK_FROM;
}

/**
 * Warm paper tones shared by every message. Pending moderation uses honey,
 * approved / public notices use either the signature coral or a calm jade.
 */
const EMAIL_THEMES = {
  coral: {
    canvas: '#f4ece2', paper: '#fffdf9', border: '#e9dccf', shadow: 'rgba(104,70,48,0.08)',
    accent: '#c96f55', accentDark: '#ad573f', pale: '#fbede5', paleBorder: '#f2d7c8',
    badgeInk: '#a95039', title: '#2e2926', subtitle: '#776b61', footer: '#958779',
    footerStrong: '#ad573f', faint: '#b3a69a', divider: '#efe3d7',
  },
  amber: {
    canvas: '#f8f1e4', paper: '#fffdf8', border: '#efe1ca', shadow: 'rgba(119,85,42,0.09)',
    accent: '#b8843d', accentDark: '#8f6428', pale: '#fdf1d8', paleBorder: '#f0d9a9',
    badgeInk: '#835c25', title: '#302b26', subtitle: '#786a56', footer: '#95836c',
    footerStrong: '#996b2f', faint: '#b8a78f', divider: '#f1e4ce',
  },
  jade: {
    canvas: '#eef4ed', paper: '#fffdf9', border: '#dbe8db', shadow: 'rgba(69,105,84,0.08)',
    accent: '#5b967a', accentDark: '#3f765e', pale: '#eaf5ee', paleBorder: '#cfe6d6',
    badgeInk: '#356c55', title: '#2c302b', subtitle: '#65756a', footer: '#879588',
    footerStrong: '#4a8168', faint: '#a9b6aa', divider: '#dfebe2',
  },
};

/** 收件人支持多个：英文/中文逗号、分号或空白分隔，最多 50 个。 */
export function parseRecipients(value) {
  const list = Array.isArray(value) ? value : String(value ?? '').split(/[,;，；\s]+/);
  return list.map((item) => String(item || '').trim()).filter(Boolean);
}

function validRecipients(value) {
  const list = parseRecipients(value);
  if (!list.length || list.length > MAX_RECIPIENTS) return null;
  for (const item of list) if (!EMAIL_RE.test(extractEmail(item))) return null;
  return list.map((item) => extractEmail(item));
}
/* Card markup plus two fully escaped 1,000-character messages stays below this limit. */
const MAX_HTML = 64_000;

export function parseNotifySettings(value) {
  const raw = typeof value === 'string' ? (() => { try { return JSON.parse(value); } catch { return null; } })() : value;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  return raw;
}

export async function readNotifySettings(env) {
  if (!env.DB) return {};
  try {
    const row = await env.DB.prepare('SELECT value FROM settings WHERE key = ?').bind(SETTINGS_KEY).first();
    return parseNotifySettings(row?.value);
  } catch { return {}; }
}

export async function writeNotifySettings(env, settings) {
  if (!env.DB) throw new Error('通知配置存储不可用');
  await env.DB.prepare('INSERT INTO settings (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').bind(SETTINGS_KEY, JSON.stringify(settings)).run();
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/** A short, single-line inbox preview. User content is always escaped before it enters the HTML. */
function emailPreview(value, limit = 88) {
  const flat = String(value ?? '').replace(/\s+/g, ' ').trim();
  const characters = [...flat];
  return characters.length > limit ? `${characters.slice(0, limit).join('')}…` : flat;
}

function initialOf(value) {
  return [...String(value ?? '').trim()][0] || '匿';
}

/**
 * Shared, table-based email frame. Layout is inline so it survives clients that
 * strip <style>; the small media query only tightens spacing on phones.
 */
function renderEmail({ preheader, badge, title, subtitle, content, reason, cta = '回小窝看看', ctaUrl = BRAND_URL, theme = 'coral' }) {
  const palette = EMAIL_THEMES[theme] || EMAIL_THEMES.coral;
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="x-apple-disable-message-reformatting">
<meta name="color-scheme" content="light only">
<meta name="supported-color-schemes" content="light only">
<title>${escapeHtml(title)}</title>
<style>
  @media only screen and (max-width: 620px) {
    .email-shell { padding: 18px 10px !important; }
    .email-pad { padding-left: 24px !important; padding-right: 24px !important; }
    .email-hero-title { font-size: 25px !important; }
    .email-cta { display: block !important; width: auto !important; }
  }
</style>
</head>
<body style="margin:0;padding:0;width:100%;background-color:${palette.canvas};color:#332d29;-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%;">
<div style="display:none;max-height:0;max-width:0;overflow:hidden;opacity:0;mso-hide:all;font-size:1px;line-height:1px;color:${palette.canvas};">${escapeHtml(preheader)}</div>
<table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%" style="width:100%;margin:0;background-color:${palette.canvas};border-collapse:collapse;">
  <tr>
    <td align="center" class="email-shell" style="padding:36px 16px;background-color:${palette.canvas};">
      <table role="presentation" border="0" cellpadding="0" cellspacing="0" width="620" style="width:100%;max-width:620px;background-color:${palette.paper};border:1px solid ${palette.border};border-radius:28px;border-collapse:separate;overflow:hidden;box-shadow:0 12px 32px ${palette.shadow};">
        <tr><td colspan="2" height="6" style="height:6px;background-color:${palette.accent};font-size:0;line-height:0;">&nbsp;</td></tr>
        <tr>
          <td class="email-pad" style="padding:32px 40px 0 40px;">
            <table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%" style="width:100%;border-collapse:collapse;">
              <tr>
                <td align="left" valign="top" style="font-family:${EMAIL_FONT};">
                  <table role="presentation" border="0" cellpadding="0" cellspacing="0" style="border-collapse:collapse;">
                    <tr>
                      <td width="40" valign="middle" style="width:40px;">
                        <div style="width:40px;height:40px;line-height:40px;border-radius:13px;background-color:${palette.accent};color:${palette.paper};font-family:Georgia,'Times New Roman',serif;font-size:23px;font-weight:700;text-align:center;">L</div>
                      </td>
                      <td valign="middle" style="padding-left:12px;font-family:${EMAIL_FONT};">
                        <div style="font-size:11px;line-height:16px;font-weight:700;letter-spacing:3px;color:${palette.accentDark};">LOVE NEST</div>
                        <div style="margin-top:4px;font-size:12px;line-height:18px;letter-spacing:0.5px;color:${palette.footer};">留言小邮局</div>
                      </td>
                    </tr>
                  </table>
                </td>
                <td align="right" valign="top" style="font-family:${EMAIL_FONT};">
                  <span style="display:inline-block;padding:6px 12px;border-radius:999px;background-color:${palette.pale};border:1px solid ${palette.paleBorder};color:${palette.badgeInk};font-size:12px;line-height:18px;font-weight:700;letter-spacing:0.5px;white-space:nowrap;">${escapeHtml(badge)}</span>
                </td>
              </tr>
            </table>
          </td>
        </tr>
        <tr>
          <td class="email-pad" style="padding:28px 40px 0 40px;">
            <h1 class="email-hero-title" style="margin:0;font-family:${EMAIL_FONT};font-size:30px;line-height:1.38;font-weight:700;letter-spacing:-0.4px;color:${palette.title};">${escapeHtml(title)}</h1>
            <p style="margin:12px 0 0;font-family:${EMAIL_FONT};font-size:15px;line-height:1.85;color:${palette.subtitle};">${escapeHtml(subtitle)}</p>
          </td>
        </tr>
        <tr>
          <td class="email-pad" style="padding:26px 40px 0 40px;">${content}</td>
        </tr>
        <tr>
          <td class="email-pad" style="padding:30px 40px 34px 40px;text-align:center;font-family:${EMAIL_FONT};">
            <table role="presentation" border="0" cellpadding="0" cellspacing="0" align="center" style="border-collapse:separate;">
              <tr>
                <td align="center" bgcolor="${palette.accent}" style="border-radius:999px;background-color:${palette.accent};">
                  <a class="email-cta" href="${escapeHtml(ctaUrl)}" target="_blank" style="display:inline-block;padding:13px 28px;border-radius:999px;font-family:${EMAIL_FONT};font-size:14px;line-height:20px;font-weight:700;letter-spacing:0.5px;color:${palette.paper};text-decoration:none;">${escapeHtml(cta)}&nbsp;&nbsp;→</a>
                </td>
              </tr>
            </table>
            <div style="height:1px;background-color:${palette.divider};font-size:0;line-height:0;margin:28px 0 18px 0;">&nbsp;</div>
            <p style="margin:0;font-family:${EMAIL_FONT};font-size:12px;line-height:1.9;color:${palette.footer};">${escapeHtml(reason)}</p>
            <p style="margin:8px 0 0;font-family:${EMAIL_FONT};font-size:12px;line-height:1.9;color:${palette.footer};"><a href="${BRAND_URL}" target="_blank" style="color:${palette.footerStrong};font-weight:700;text-decoration:none;">${BRAND_NAME}</a>&nbsp;·&nbsp;收藏每一句温柔</p>
            <p style="margin:8px 0 0;font-family:${EMAIL_FONT};font-size:11px;line-height:1.8;color:${palette.faint};">此邮件由系统自动发送</p>
          </td>
        </tr>
      </table>
    </td>
  </tr>
</table>
</body>
</html>`;
}

/** One quoted passage: a soft paper card with a coloured spine and readable, pre-wrapped text. */
function renderMessageCard({ label, name, text, muted = false }) {
  const palette = muted
    ? { background: '#faf6f0', border: '#ebe1d5', spine: '#d5c3b2', label: '#978676', ink: '#695e55', name: '#62574f', size: '15px' }
    : { background: '#fff5ef', border: '#f2dccf', spine: '#d47a5f', label: '#a4513b', ink: '#332d29', name: '#2f2925', size: '17px' };
  return `<div style="font-family:${EMAIL_FONT};background-color:${palette.background};border:1px solid ${palette.border};border-left:4px solid ${palette.spine};border-radius:4px 18px 18px 4px;padding:19px 22px 21px 22px;">
  <div style="margin:0 0 10px 0;font-size:11px;line-height:17px;font-weight:700;letter-spacing:1.5px;color:${palette.label};">${escapeHtml(label)}</div>
  ${name ? `<div style="margin:0 0 8px 0;font-size:15px;line-height:1.65;font-weight:700;color:${palette.name};">${escapeHtml(name)}</div>` : ''}
  <div style="margin:0;font-size:${palette.size};line-height:1.85;color:${palette.ink};white-space:pre-wrap;overflow-wrap:anywhere;word-break:break-word;">${escapeHtml(text)}</div>
</div>`;
}

function renderReplyEmail({ replyName, replyText, parentName, parentText, parentLabel }) {
  return `${renderMessageCard({ label: '新的回复', name: replyName, text: replyText })}
<div style="height:20px;line-height:20px;font-size:0;">&nbsp;</div>
${renderMessageCard({ label: parentLabel, name: parentName, text: parentText, muted: true })}`;
}

/** A compact status ribbon: honey for moderation, jade / coral for public notices. */
function renderNotice({ tone = 'jade', icon = '&#10003;', title, text }) {
  const tones = {
    amber: { background: '#fff7e6', border: '#f0d9a9', icon: '#c29248', title: '#6d4e1c', text: '#7c633d' },
    jade: { background: '#eef7f1', border: '#cfe6d6', icon: '#5b967a', title: '#356c55', text: '#506e5e' },
    coral: { background: '#fff4ee', border: '#f2dccf', icon: '#d47a5f', title: '#8d4532', text: '#7b5e52' },
  };
  const palette = tones[tone] || tones.jade;
  return `<table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%" style="width:100%;margin-top:16px;border-collapse:separate;">
  <tr>
    <td style="padding:14px 16px;background-color:${palette.background};border:1px solid ${palette.border};border-radius:15px;font-family:${EMAIL_FONT};">
      <table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%" style="width:100%;border-collapse:collapse;">
        <tr>
          <td width="34" valign="top" style="width:34px;">
            <div style="width:26px;height:26px;line-height:26px;border-radius:13px;background-color:${palette.icon};color:#ffffff;font-family:${EMAIL_FONT};font-size:14px;font-weight:700;text-align:center;">${icon}</div>
          </td>
          <td valign="top" style="padding-left:6px;font-family:${EMAIL_FONT};">
            <div style="font-size:14px;line-height:1.55;font-weight:700;color:${palette.title};">${escapeHtml(title)}</div>
            <div style="margin-top:3px;font-size:13px;line-height:1.8;color:${palette.text};">${escapeHtml(text)}</div>
          </td>
        </tr>
      </table>
    </td>
  </tr>
</table>`;
}

/**
 * Links to the exact guestbook entry. Older notifications used non-numeric
 * fixture ids such as "reply-1"; those keep the warm fallback to the homepage.
 */
function messageUrl({ targetType = 'message', targetId = '', parentId = null, replyId = null } = {}) {
  if (String(targetType) !== 'message') return '';
  const id = String(targetId ?? '');
  if (!DIGITS_RE.test(id)) return '';
  if (parentId === null || parentId === undefined || parentId === '') {
    return `${BRAND_URL}messages.php#comment_${id}`;
  }
  const pid = String(parentId);
  const rid = String(replyId ?? '');
  if (!DIGITS_RE.test(pid) || !DIGITS_RE.test(rid)) return '';
  return `${BRAND_URL}messages.php#reply_${pid}_${rid}`;
}

function renderTestEmail() {
  const content = `<div style="font-family:${EMAIL_FONT};">
  <div style="background-color:#f3f8ee;border:1px solid #d9e8ce;border-radius:20px;padding:22px 24px;">
    <table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%" style="width:100%;border-collapse:collapse;">
      <tr>
        <td width="52" valign="top" style="width:52px;">
          <div style="width:42px;height:42px;line-height:42px;border-radius:21px;background-color:#6e9a62;color:#ffffff;font-size:22px;font-weight:700;text-align:center;">&#10003;</div>
        </td>
        <td valign="top" style="padding-left:14px;font-family:${EMAIL_FONT};">
          <div style="font-size:16px;line-height:1.5;font-weight:700;color:#365332;">配置成功</div>
          <div style="margin-top:6px;font-size:14px;line-height:1.85;color:#52694c;">如果你看到这封邮件，说明 LOVE NEST 的 Resend 通知配置成功。</div>
        </td>
      </tr>
    </table>
  </div>
  <div style="margin-top:18px;background-color:#fff7f2;border:1px dashed #eac7b5;border-radius:16px;padding:16px 20px;">
    <div style="font-size:11px;line-height:17px;font-weight:700;letter-spacing:1.2px;color:#a4513b;">正式通知主题预览</div>
    <div style="margin-top:6px;font-size:15px;line-height:1.7;font-weight:700;color:#3a322d;">${escapeHtml(NOTIFY_SUBJECT)}</div>
  </div>
  <p style="margin:18px 2px 0;font-size:13px;line-height:1.85;color:#8f8176;">之后的新留言与回复，都会以这样清爽的卡片样式送达你的邮箱。</p>
</div>`;
  return renderEmail({
    preheader: '测试邮件 · LOVE NEST 的 Resend 通知配置成功。',
    badge: '投递测试',
    title: '邮件通道已接通',
    subtitle: '这是一封来自 LOVE NESTの小窝的测试邮件。',
    content,
    reason: '这是一封测试邮件，用于确认你的邮箱可以正常接收通知。',
    cta: '打开小窝',
  });
}

/** Send one email through Resend. Returns {ok,id} or {ok:false,error,status}. */
export async function sendEmail(env, { from, to, subject, html, text, idempotencyKey }) {
  configureBrand(env);
  const apiKey = env.RESEND_API_KEY;
  if (!apiKey) return { ok: false, error: 'RESEND_API_KEY 未配置', status: 503 };
  if (!validNotifyFrom(from)) return { ok: false, error: '发件邮箱格式不正确', status: 400 };
  const recipients = Array.isArray(to) ? to : [to];
  if (!recipients.length || recipients.length > 50 || recipients.some((r) => typeof r !== 'string' || !EMAIL_RE.test(r))) return { ok: false, error: '收件邮箱格式不正确', status: 400 };
  if (typeof subject !== 'string' || !subject.trim() || subject.length > 200) return { ok: false, error: '邮件主题无效', status: 400 };
  const body = { from, to: recipients, subject: subject.trim(), text: typeof text === 'string' ? text.slice(0, MAX_HTML) : undefined };
  if (typeof html === 'string' && html) body.html = html.slice(0, MAX_HTML);
  let response;
  try {
    const headers = { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' };
    if (idempotencyKey) headers['Idempotency-Key'] = String(idempotencyKey).slice(0, 256);
    response = await fetch('https://api.resend.com/emails', { method: 'POST', headers, body: JSON.stringify(body) });
  } catch (error) {
    return { ok: false, error: `Resend 请求失败：${String(error?.message || error).slice(0, 120)}`, status: 502 };
  }
  let result = null;
  try { result = await response.json(); } catch { /* keep null */ }
  if (!response.ok) {
    const detail = result?.message || result?.error || `HTTP ${response.status}`;
    return { ok: false, error: `Resend 拒绝发送：${String(detail).slice(0, 200)}`, status: 502 };
  }
  return { ok: true, id: result?.id || '', status: response.status };
}

/**
 * Notify the configured recipients about a new comment. Pending comments go to
 * the admin immediately for moderation; approved comments link to the exact
 * entry. Notification failures never block the comment itself.
 */
export async function notifyNewComment(env, { targetType, targetId, name, text, status, approved = false }) {
  configureBrand(env);
  const settings = await readNotifySettings(env);
  if (settings.enabled !== true) return { skipped: true };
  const to = validRecipients(settings.to);
  if (!to) return { skipped: true };
  const who = String(name || '匿名').trim() || '匿名';
  const message = String(text ?? '').trim();
  // 邮件模板由站主指定：主题固定，正文就是「xxx留言说:xxxxx」。
  const subject = NOTIFY_SUBJECT;
  const pending = status === 'pending';
  const approvedNow = !pending && approved === true;
  const bodyText = `${who}留言说:${message}`;
  const detailUrl = messageUrl({ targetType, targetId });
  const ctaUrl = pending ? ADMIN_URL : (detailUrl || BRAND_URL);
  const cta = pending ? '前往后台审核' : (detailUrl ? '查看这条留言' : '回小窝看看');
  const avatar = pending
    ? { background: '#f9e9c7', color: '#8f6428' }
    : (approvedNow ? { background: '#dff0e5', color: '#3f765e' } : { background: '#f6e2d7', color: '#ad563f' });
  const notice = pending
    ? renderNotice({ tone: 'amber', icon: '!', title: '还没有公开，先给你看一眼', text: '这条留言正在等待审核，通过后才会公开展示。' })
    : renderNotice({
      tone: approvedNow ? 'jade' : 'coral',
      icon: approvedNow ? '&#10003;' : '&#10022;',
      title: approvedNow ? '审核通过，已经公开展示' : '已经公开展示',
      text: approvedNow
        ? '刚才等待审核的留言，现在已经可以在留言板看到了，点击下方按钮即可直达。'
        : '这条留言已经出现在留言板，点击下方按钮即可直达这段心意。',
    });
  const content = `<div style="font-family:${EMAIL_FONT};">
  <table role="presentation" border="0" cellpadding="0" cellspacing="0" style="border-collapse:collapse;">
    <tr>
      <td width="44" valign="middle" style="width:44px;">
        <div style="width:42px;height:42px;line-height:42px;border-radius:21px;background-color:${avatar.background};color:${avatar.color};font-size:18px;font-weight:700;text-align:center;">${escapeHtml(initialOf(who))}</div>
      </td>
      <td valign="middle" style="padding-left:12px;font-family:${EMAIL_FONT};">
        <div style="font-size:15px;line-height:1.6;font-weight:700;color:#302b27;">${escapeHtml(who)}<span style="font-weight:400;color:#8f7e71;">&nbsp;留言说</span></div>
        <div style="margin-top:3px;font-size:12px;line-height:1.6;color:#a08f82;">把想说的话，留在了小窝里。</div>
      </td>
    </tr>
  </table>
  <div style="height:18px;line-height:18px;font-size:0;">&nbsp;</div>
  ${renderMessageCard({ label: pending ? '待审核的留言' : '留言内容', text: message })}
  ${notice}
</div>`;
  const html = renderEmail(pending ? {
    preheader: `待审核 · ${who} 留言说：${emailPreview(message)}`,
    badge: '待审核',
    title: '有一条新留言，等你来审核',
    subtitle: '新的心意已经送达小窝，审核通过后才会公开展示。',
    content,
    reason: '你收到这封邮件，是因为小窝开启了留言审核提醒。',
    cta,
    ctaUrl,
    theme: 'amber',
  } : approvedNow ? {
    preheader: `审核通过 · ${who} 的留言已经公开：${emailPreview(message)}`,
    badge: '审核通过',
    title: '审核通过，新留言已经公开',
    subtitle: '刚才等待审核的留言，现在已经在小窝里和大家见面了。',
    content,
    reason: '你收到这封邮件，是因为这条留言已通过审核，且小窝开启了留言通知。',
    cta,
    ctaUrl,
    theme: 'jade',
  } : {
    preheader: `${who} 留言说：${emailPreview(message)}`,
    badge: '新留言',
    title: '小窝里，多了一段新留言',
    subtitle: '有人在留言板留下了一段话，快来查收这份心意吧。',
    content,
    reason: '你收到这封邮件，是因为小窝开启了新留言通知。',
    cta,
    ctaUrl,
    theme: 'coral',
  });
  return sendEmail(env, {
    from: resolveNotifyFrom(settings),
    to,
    subject,
    html,
    text: bodyText + (pending ? '\n（这条留言正在等待审核）' : ''),
    idempotencyKey: `lg-comment-${targetType}-${targetId}-${Date.now()}`,
  });
}

/**
 * Reply notifications. A pending reply alerts only the admin with a honey
 * moderation card; once published, the guest (when a QQ address exists) and
 * the admin both receive a message pointing at that exact reply.
 */
export async function notifyMessageReply(env, { reply, parent, pending = false, approved = false }) {
  configureBrand(env);
  try {
    const settings = await readNotifySettings(env);
    if (settings.enabled !== true) return { skipped: true };
    const from = resolveNotifyFrom(settings);
    const replyName = String(reply?.name || '匿名').trim() || '匿名';
    const replyText = String(reply?.text ?? '').trim();
    const parentText = String(parent?.text ?? '').trim();
    const parentName = String(parent?.name || '匿名').trim() || '匿名';
    const adminTo = validRecipients(settings.to);
    const replyId = reply?.id ?? '';
    const detailUrl = messageUrl({
      targetType: 'message',
      targetId: replyId,
      parentId: reply?.parent_id ?? parent?.id ?? null,
      replyId,
    });
    const ctaUrl = pending ? ADMIN_URL : (detailUrl || BRAND_URL);
    const cta = pending ? '前往后台审核' : (detailUrl ? '查看这条回复' : '回小窝看看');

    if (pending) {
      if (!adminTo) return { skipped: true };
      const plain = `${replyName} 回复说:${replyText}\n\n—— 被回复的留言 ——\n${parentName}: ${parentText}`;
      const html = renderEmail({
        preheader: `待审核回复 · ${replyName} 回复了 ${parentName}：${emailPreview(replyText)}`,
        badge: '待审核回复',
        title: '有一条新回复，等你来审核',
        subtitle: `${replyName} 回复了 ${parentName} 的留言，通过审核后才会公开这段回音。`,
        content: `${renderReplyEmail({ replyName, replyText, parentName, parentText, parentLabel: '被回复的留言' })}
${renderNotice({ tone: 'amber', icon: '!', title: '还没有公开，先给你看一眼', text: '这条回复正在等待审核，通过后才会公开展示。' })}`,
        reason: '你收到这封邮件，是因为小窝开启了留言审核提醒。',
        cta,
        ctaUrl,
        theme: 'amber',
      });
      const result = await sendEmail(env, {
        from, to: adminTo, subject: REPLY_SUBJECT, html,
        text: `${plain}\n（这条回复正在等待审核）`,
        idempotencyKey: `lg-reply-pending-${String(replyId || Date.now())}-${adminTo.join(',')}`,
      });
      return { sent: result.ok ? 1 : 0, results: [result] };
    }

    const approvedNow = approved === true;
    const jobs = [];
    const qq = String(parent?.qq ?? '').trim();
    if (QQ_RE.test(qq)) {
      const guestNotice = renderNotice({
        tone: approvedNow ? 'jade' : 'coral',
        icon: approvedNow ? '&#10003;' : '&#10022;',
        title: approvedNow ? '审核通过，回音已经送达' : '这份回音已经公开',
        text: approvedNow
          ? '刚才等待审核的回复已经公开展示，点击下方按钮即可看到。'
          : '有人在留言板回复了你的留言，点击下方按钮即可看到这段新的回音。',
      });
      jobs.push({
        to: [`${qq}@qq.com`],
        subject: GUEST_REPLY_SUBJECT,
        text: `${replyName} 回复说:${replyText}\n\n—— 你之前的留言 ——\n${parentName}: ${parentText}`,
        html: renderEmail({
          preheader: approvedNow
            ? `审核通过 · ${replyName} 回复了你：${emailPreview(replyText)}`
            : `${replyName} 回复了你：${emailPreview(replyText)}`,
          badge: approvedNow ? '审核通过 · 新回复' : '新回复',
          title: `${replyName} 回复了你的留言`,
          subtitle: `${parentName}，你之前留下的话有了新的回音。`,
          content: renderReplyEmail({ replyName, replyText, parentName, parentText, parentLabel: '你之前的留言' }) + guestNotice,
          reason: '你收到这封邮件，是因为有人在留言板回复了你的留言。',
          cta,
          ctaUrl,
          theme: approvedNow ? 'jade' : 'coral',
        }),
      });
    }
    if (adminTo) {
      const adminNotice = renderNotice({
        tone: approvedNow ? 'jade' : 'coral',
        icon: approvedNow ? '&#10003;' : '&#10022;',
        title: approvedNow ? '审核通过，回复已经公开' : '对话里多了一句新回复',
        text: approvedNow
          ? '这条回复已通过审核并公开展示，点击下方按钮即可直达。'
          : `${replyName} 回复了 ${parentName}，点击下方按钮即可查看这段新的对话。`,
      });
      jobs.push({
        to: adminTo,
        subject: REPLY_SUBJECT,
        text: `${replyName} 回复说:${replyText}\n\n—— 被回复的留言 ——\n${parentName}: ${parentText}`,
        html: renderEmail({
          preheader: approvedNow
            ? `审核通过 · ${replyName} 回复了 ${parentName}：${emailPreview(replyText)}`
            : `${replyName} 回复了 ${parentName}：${emailPreview(replyText)}`,
          badge: approvedNow ? '审核通过 · 新回复' : '留言新回复',
          title: '留言板上有了新的回复',
          subtitle: `${replyName} 回复了 ${parentName} 的留言，来看看这段新的对话。`,
          content: renderReplyEmail({ replyName, replyText, parentName, parentText, parentLabel: '被回复的留言' }) + adminNotice,
          reason: '你收到这封邮件，是因为小窝开启了留言回复通知。',
          cta,
          ctaUrl,
          theme: approvedNow ? 'jade' : 'coral',
        }),
      });
    }
    if (!jobs.length) return { skipped: true };
    const results = [];
    for (const job of jobs) {
      results.push(await sendEmail(env, { from, ...job, idempotencyKey: `lg-reply-${String(replyId || Date.now())}-${job.to.join(',')}` }));
    }
    return { sent: results.filter((item) => item.ok).length, results };
  } catch { return { skipped: true }; }
}

/** Admin API: GET/PUT settings, POST test email. Path is checked before calling. */
export async function handleNotifyAdmin(request, env) {
  configureBrand(env);
  const path = new URL(request.url).pathname;
  if (!path.startsWith('/api/admin/notify')) return null;
  const method = request.method;
  if (path === '/api/admin/notify') {
    if (method === 'GET') {
      const settings = await readNotifySettings(env);
      return json({
        enabled: settings.enabled === true,
        to: typeof settings.to === 'string' ? settings.to : '',
        from: resolveNotifyFrom(settings),
        configured: !!env.RESEND_API_KEY,
      });
    }
    if (method !== 'PUT') return json({ error: 'Method not allowed' }, 405, { Allow: 'GET, PUT' });
    let body; try { body = await request.json(); } catch { return json({ error: 'Invalid JSON' }, 400); }
    if (!body || typeof body !== 'object' || Array.isArray(body)) return json({ error: '配置无效' }, 400);
    const allowed = ['enabled', 'from', 'to'];
    if (Object.keys(body).some((key) => !allowed.includes(key))) return json({ error: '配置包含未知字段' }, 400);
    if (typeof body.enabled !== 'boolean') return json({ error: '启用状态必须是布尔值' }, 400);
    const to = typeof body.to === 'string' ? body.to.trim() : '';
    if (to.length > 1000) return json({ error: '收件地址过长' }, 400);
    const toList = parseRecipients(to);
    if (toList.length > MAX_RECIPIENTS) return json({ error: '收件人最多 50 个' }, 400);
    if (to && !validRecipients(to)) return json({ error: '请填写有效的收件邮箱，多个地址用英文逗号分隔' }, 400);
    const previous = await readNotifySettings(env);
    let from = validNotifyFrom(previous.from);
    if (Object.prototype.hasOwnProperty.call(body, 'from')) {
      if (typeof body.from !== 'string') return json({ error: '网站通知邮箱必须是字符串' }, 400);
      const candidate = body.from.trim();
      if (candidate && !validNotifyFrom(candidate)) {
        return json({ error: '网站通知邮箱格式不正确，请填写有效发件地址，例如：LOVE NEST <notify@example.com>' }, 400);
      }
      from = candidate;
    }
    await writeNotifySettings(env, { enabled: body.enabled, to, from });
    return json({ ok: true, enabled: body.enabled, to, from: resolveNotifyFrom({ from }) });
  }
  if (path === '/api/admin/notify/test') {
    if (method !== 'POST') return json({ error: 'Method not allowed' }, 405, { Allow: 'POST' });
    const settings = await readNotifySettings(env);
    const result = await sendEmail(env, {
      from: resolveNotifyFrom(settings),
      to: validRecipients(settings.to) || '',
      subject: '【测试】LOVE NEST 通知已发送成功',
      html: renderTestEmail(),
      text: '如果你看到这封邮件，说明 LOVE NEST 的 Resend 通知配置成功。正式的新留言通知主题：' + NOTIFY_SUBJECT,
    });
    return result.ok ? json({ ok: true, id: result.id }) : json({ error: result.error }, result.status || 502);
  }
  return json({ error: 'Not found' }, 404);
}
