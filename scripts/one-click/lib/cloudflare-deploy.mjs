#!/usr/bin/env node
// LikeGirl 一键部署：GitHub 新仓库 + Cloudflare Worker / D1 / Turnstile / DNS + 自动部署。
// Node 20+（建议 22）；依赖由仓库 package-lock.json 锁定。不会打印或写入任何密钥到仓库。
import { spawnSync, spawn } from 'node:child_process';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import crypto from 'node:crypto';
import nacl from './tweetnacl.cjs';

export const ROOT = path.resolve(fileURLToPath(new URL('../../../', import.meta.url)));
const WRANGLER = path.join(ROOT, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
const STATE_FILE = path.join(ROOT, '.likegirl-deploy.json');
const CF_API = 'https://api.cloudflare.com/client/v4';
const GH_API = 'https://api.github.com';
const GH_CLIENT_ID = process.env.LIKE_GIRL_GITHUB_CLIENT_ID || '178c6fc778ccc68e1d6a';
const GITHUB_SCOPES = 'repo workflow read:user';
const IS_WIN = process.platform === 'win32';

export function normalizeDomain(input) {
  let s = String(input || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/\.$/, '');
  if (!/^(?=.{4,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(s)) throw new Error('域名格式不正确，请输入例如 example.com（不要带 https:// 或路径）。');
  return s;
}
export function normalizeSubdomain(input) {
  const s = String(input || '').trim().toLowerCase().replace(/\.$/, '');
  if (!/^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(s)) throw new Error('子域名格式不正确，请输入完整主机名，例如 love.example.com。');
  return s;
}
export function validIPv4(input) {
  const m = String(input || '').trim().match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  return !!m && m.slice(1).every(x => Number(x) <= 255 && String(Number(x)) === String(x).replace(/^0+(?=\d)/, ''));
}
export function slugForName(host) { return host.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'site'; }
export function randomPassword(length = 20) {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#%_-';
  let out = '', n = 0;
  while (out.length < length) { n = (n << 8) | crypto.randomBytes(1)[0]; if (n > 0x7fffff) { n &= 0xffff; continue; } const i = n % chars.length; n = Math.floor(n / chars.length); out += chars[i]; }
  return out;
}
export function generateWranglerConfig({ workerName, host, zone, d1Name, d1Id, r2Bucket, turnstileSiteKey, githubRepo }) {
  const cfg = {
    $schema: './node_modules/wrangler/config-schema.json', name: workerName, main: './deploy/worker/index.js', compatibility_date: '2025-01-01',
    assets: { directory: './deploy/worker/assets', binding: 'ASSETS', run_worker_first: ['/*','!/assets/css/*','!/assets/js/*','!/Style/*','!/uploads/*.jpg','!/uploads/*.jpeg','!/uploads/*.png','!/uploads/*.webp','!/uploads/*.avif','!/uploads/*.gif','!/uploads/*.svg','!/uploads/*.ico','!/OwO/*','!/*.css','!/*.js','!/*.png','!/*.jpg','!/*.jpeg','!/*.gif','!/*.webp','!/*.svg','!/*.ico','!/*.woff2','!/*.woff','!/*.ttf','!/*.txt','!/*.xml','!/*.json'] },
    vars: { GITHUB_REPO: githubRepo, GITHUB_BRANCH: 'main', TURNSTILE_SITE_KEY: turnstileSiteKey || '' },
    observability: { enabled: true },
    d1_databases: [{ binding: 'DB', database_name: d1Name, database_id: d1Id }],
    durable_objects: { bindings: [{ name: 'ENGAGEMENT', class_name: 'Engagement' }, { name: 'MESSAGES', class_name: 'Messages' }] },
    migrations: [{ tag: 'engagement-v1', new_sqlite_classes: ['Engagement'] }, { tag: 'messages-v1', new_sqlite_classes: ['Messages'] }],
    routes: [{ pattern: `${host}/*`, zone_name: zone }],
  };
  if (r2Bucket) cfg.r2_buckets = [{ binding: 'MEDIA_R2', bucket_name: r2Bucket }];
  const text = JSON.stringify(cfg, null, 2);
  // JSONC is valid JSON here; this also guarantees no accidental comments with old IDs survive.
  return { cfg, text };
}
export function sealedSecret(value, publicKeyBase64) {
  const key = Uint8Array.from(Buffer.from(publicKeyBase64, 'base64'));
  if (key.length !== nacl.box.publicKeyLength) throw new Error('GitHub Actions public key is invalid');
  const ephemeral = nacl.box.keyPair();
  const nonce = nacl.randomBytes(nacl.box.nonceLength);
  const encrypted = nacl.box(Buffer.from(String(value), 'utf8'), nonce, key, ephemeral.secretKey);
  return Buffer.from(Buffer.concat([Buffer.from(ephemeral.publicKey), nonce, Buffer.from(encrypted)])).toString('base64');
}
export function githubHeaders(token, extra = {}) { return { Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}`, 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'LikeGirl-Installer', ...extra }; }
export async function cfApi(token, pathname, { method = 'GET', body } = {}) {
  let response;
  try { response = await fetch(CF_API + pathname, { method, headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined }); }
  catch (error) { throw new Error(`无法连接 Cloudflare API：${error.message}`); }
  let payload; try { payload = await response.json(); } catch (_) { payload = {}; }
  if (!response.ok || !payload.success) {
    const details = Array.isArray(payload.errors) ? payload.errors.map(e => `${e.code || ''} ${e.message || ''}`.trim()).join('；') : `HTTP ${response.status}`;
    throw new Error(`Cloudflare API ${pathname.split('?')[0]} 失败：${details}`);
  }
  return payload.result;
}
export async function githubApi(token, pathname, { method = 'GET', body, allow404 = false } = {}) {
  const response = await fetch(GH_API + pathname, { method, headers: githubHeaders(token, body !== undefined ? { 'Content-Type': 'application/json' } : {}), body: body !== undefined ? JSON.stringify(body) : undefined });
  if (allow404 && response.status === 404) return null;
  let payload; try { payload = await response.json(); } catch (_) { payload = {}; }
  if (!response.ok) {
    const details = payload.message ? `${payload.message}${Array.isArray(payload.errors) ? '：' + payload.errors.map(e => typeof e === 'string' ? e : (e.message || JSON.stringify(e))).join('；') : ''}` : `HTTP ${response.status}`;
    const error = new Error(`GitHub API ${pathname.split('?')[0]} 失败：${details}`);
    error.status = response.status; throw error;
  }
  return payload;
}
export function git(args, { inherit = false, env = {}, cwd = ROOT } = {}) {
  const r = spawnSync('git', args, { cwd, encoding: inherit ? undefined : 'utf8', stdio: inherit ? 'inherit' : ['ignore', 'pipe', 'pipe'], env: { ...process.env, GIT_TERMINAL_PROMPT: '0', ...env } });
  if (r.error) throw new Error(`无法执行 git：${r.error.message}`);
  if (r.status !== 0) throw new Error(`git ${args[0]} 失败：\n${(r.stderr || '').toString().trim()}`);
  return (r.stdout || '').toString().trim();
}
function wrangler(args, { input, inherit = false, env = {} } = {}) {
  const r = spawnSync(process.execPath, [WRANGLER, ...args], { cwd: ROOT, encoding: inherit ? undefined : 'utf8', stdio: inherit ? 'inherit' : [input !== undefined ? 'pipe' : 'ignore', 'pipe', 'pipe'], input, env: { ...process.env, WRANGLER_SEND_METRICS: 'false', ...env }, maxBuffer: 32 * 1024 * 1024 });
  if (r.error) throw new Error(`无法启动 Wrangler：${r.error.message}`);
  return r;
}
const stripAnsi = s => String(s || '').replace(/\x1b\[[0-9;]*m/g, '');
function oauthToken() {
  if (!fs.existsSync(WRANGLER)) return '';
  const r = wrangler(['auth', 'token']);
  if (r.status !== 0) return '';
  return stripAnsi(r.stdout).split(/\r?\n/).map(s => s.trim()).find(s => /^[A-Za-z0-9_.-]{40,}$/.test(s) && s.includes('.')) || '';
}
function networkErrorSummary(error) {
  const cause = error && error.cause;
  const code = cause && (cause.code || cause.name);
  const detail = String((cause && cause.message) || (error && error.message) || 'unknown network error')
    .replace(/https?:\/\/[^\s]+/g, '<URL>');
  return code ? `${detail} (${code})` : detail;
}
async function fetchGithubLogin(fetchImpl, url, options, sleep) {
  let lastError;
  for (let attempt = 0; attempt < 3; attempt++) {
    try { return await fetchImpl(url, options); }
    catch (error) {
      lastError = error;
      if (attempt < 2) await sleep(1000 * (attempt + 1));
    }
  }
  throw new Error(`无法连接 GitHub 登录服务：${networkErrorSummary(lastError)}。请检查网络或代理是否能访问 github.com，然后重新运行。`);
}
export async function waitDeviceToken({ clientId = GH_CLIENT_ID, scopes = GITHUB_SCOPES, fetchImpl = fetch, sleep = ms => new Promise(r => setTimeout(r, ms)), log = console.log } = {}) {
  const start = await fetchGithubLogin(fetchImpl, 'https://github.com/login/device/code', { method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/json' }, body: JSON.stringify({ client_id: clientId, scope: scopes }) }, sleep);
  const data = await start.json().catch(() => ({}));
  if (!start.ok || !data.device_code) throw new Error(`GitHub 设备登录启动失败：${data.error_description || data.error || start.status}`);
  log(`\n打开 ${data.verification_uri} ，输入一次性验证码： ${data.user_code}\n（验证码仅用于 GitHub 登录授权，不是账号密码。）`);
  let interval = Math.max(5, Number(data.interval) || 5);
  const deadline = Date.now() + (Number(data.expires_in) || 900) * 1000;
  while (Date.now() < deadline) {
    await sleep(interval * 1000);
    const poll = await fetchGithubLogin(fetchImpl, 'https://github.com/login/oauth/access_token', { method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/json' }, body: JSON.stringify({ client_id: clientId, device_code: data.device_code, grant_type: 'urn:ietf:params:oauth:grant-type:device_code' }) }, sleep);
    const res = await poll.json().catch(() => ({}));
    if (res.access_token) return res.access_token;
    if (res.error === 'authorization_pending') continue;
    if (res.error === 'slow_down') { interval += 5; continue; }
    throw new Error(`GitHub 登录未完成：${res.error_description || res.error || '未知错误'}`);
  }
  throw new Error('GitHub 设备登录验证码已过期，请重新运行。');
}
export async function ensureGithubAuth(log = console.log) {
  if (process.env.GH_TOKEN) { const u = await githubApi(process.env.GH_TOKEN, '/user'); return { token: process.env.GH_TOKEN, user: u }; }
  log('\n[1/6] 登录 GitHub（用于创建仓库、推送 main 分支、设置 Actions 密钥）');
  const token = await waitDeviceToken({ log });
  const user = await githubApi(token, '/user');
  return { token, user };
}
export async function ensureCloudflareAuth(log = console.log) {
  let token = oauthToken();
  const valid = async t => { try { if (!t) return null; return await cfApi(t, '/accounts'); } catch (_) { return null; } };
  let accounts = await valid(token);
  if (!accounts) {
    log('\n[2/6] 登录 Cloudflare（浏览器授权 Wrangler；不需要把密码输入本脚本）');
    const r = wrangler(['login', '--browser'], { inherit: true });
    if (r.status !== 0) throw new Error('Cloudflare 登录未完成，请重试 wrangler login。');
    token = oauthToken(); accounts = await valid(token);
    if (!accounts) throw new Error('Cloudflare 登录后无法获取账户列表，请重新运行。');
  }
  return { token, accounts };
}
export function findSecretsHelp() {}
export async function setupActionsSecret(token, owner, repo, name, value) {
  const key = await githubApi(token, `/repos/${owner}/${repo}/actions/secrets/public-key`);
  await githubApi(token, `/repos/${owner}/${repo}/actions/secrets/${name}`, { method: 'PUT', body: { encrypted_value: sealedSecret(value, key.key), key_id: key.key_id } });
}

async function walkDeploy(deps) {
  let { log, ask, secretInput } = deps;
  log = log || console.log;
  const rl = deps.rl || (deps.ask ? null : createInterface({ input: process.stdin, output: process.stdout }));
  if (rl && !deps.ask) ask = async q => (await rl.question(q)).trim();
  try {
    log('\n╭──────────────────────────────────────────────────────────╮\n│  LikeGirl 独立站 · 一键部署到自己的 GitHub + Cloudflare   │\n╰──────────────────────────────────────────────────────────╯\n');
    if (!fs.existsSync(WRANGLER)) {
      log('首次运行：安装锁定版本的 Wrangler（npm ci）…');
      const npm = IS_WIN ? 'npm.cmd' : 'npm'; const r = spawnSync(npm, ['ci', '--no-audit', '--no-fund'], { cwd: ROOT, stdio: 'inherit' });
      if (r.status !== 0) throw new Error('npm ci 失败，请确认 Node.js 22+ 与网络后重试。');
    }
    const zone = normalizeDomain(process.env.LIKE_GIRL_ZONE || await ask('1) 你的 Cloudflare 根域名（如 example.com）：'));
    const defHost = 'love.' + zone;
    const host = normalizeSubdomain(process.env.LIKE_GIRL_HOST || await ask(`2) 站点完整子域名 [回车默认 ${defHost}]：`) || defHost);
    if (host !== zone && !host.endsWith('.' + zone)) throw new Error(`站点域名 ${host} 必须属于根域名 ${zone}。`);
    let originIp = process.env.LIKE_GIRL_ORIGIN_IP || await ask('3) 源站 IPv4（仅用于开启橙色云朵的占位 A 记录，Worker 会直接响应；留空默认 192.0.2.0）：') || '192.0.2.0';
    if (!validIPv4(originIp)) throw new Error('源站 IP 格式不正确。');
    const repoName = process.env.LIKE_GIRL_REPO_NAME || await ask('4) GitHub 仓库名 [回车默认 LikeGirl-copy]：') || 'LikeGirl-copy';
    if (!/^[A-Za-z0-9._-]{1,100}$/.test(repoName)) throw new Error('GitHub 仓库名格式不正确。');
    const vis = (process.env.LIKE_GIRL_REPO_VISIBILITY || await ask('5) 仓库可见性：private 私有 / public 公开 [默认 private]：') || 'private').toLowerCase();
    const isPrivate = !['public', '公开', 'p', '0'].includes(vis);

    let gh = deps.githubAuth ? await deps.githubAuth() : await ensureGithubAuth(log);
    const cf = deps.cloudflareAuth ? await deps.cloudflareAuth() : await ensureCloudflareAuth(log);
    const accounts = cf.accounts || [];
    if (!accounts.length) throw new Error('Cloudflare 账户列表为空。');
    let account = accounts[0];
    if (accounts.length > 1) {
      log('Cloudflare 账户：'); accounts.forEach((a, i) => log(`  ${i + 1}. ${a.name} (${a.id})`));
      const pick = Number(process.env.LIKE_GIRL_ACCOUNT_INDEX || await ask('选择账户序号 [默认 1]：') || 1) - 1;
      if (!accounts[pick]) throw new Error('账户序号无效。'); account = accounts[pick];
    }
    const accountId = account.id;

    // GitHub repository (empty first, then secrets before the first push).
    log('\n[3/6] 准备 GitHub 私有/公开仓库…');
    const owner = gh.user.login;
    let repo = await githubApi(gh.token, `/repos/${owner}/${repoName}`, { allow404: true });
    if (!repo) {
      repo = await githubApi(gh.token, '/user/repos', { method: 'POST', body: { name: repoName, private: isPrivate, auto_init: false, description: 'LikeGirl 个人站点 · Cloudflare Workers 自动部署' } });
      log(`已创建仓库 ${repo.full_name}（${isPrivate ? '私有' : '公开'}）`);
    } else log(`使用已有仓库 ${repo.full_name}`);

    // Cloudflare API token for DNS + GitHub Actions (Wrangler OAuth itself is not an API token).
    let apiToken = process.env.CF_API_TOKEN || (deps.cfApiToken || await secretInput('6) 粘贴 Cloudflare API Token（用于自动添加 DNS 与 GitHub Actions 部署；浏览器创建页面会随后打开）: '));
    if (!apiToken && deps.cfApiToken === undefined) {
      await openBrowser('https://dash.cloudflare.com/profile/api-tokens/create?permissionGroupKeys=%5B%7B%22key%22%3A%22dns%22%2C%22type%22%3A%22edit%22%7D%5D');
      apiToken = (await secretInput('   已创建并复制 Token 后粘贴到这里: ')).trim();
    }
    if (!apiToken) {
      // Allow unattended tests only when explicitly told to skip GitHub Actions.
      if (process.env.LIKE_GIRL_ALLOW_NO_API_TOKEN === '1') apiToken = '';
      else throw new Error('缺少 Cloudflare API Token：GitHub 主分支自动部署需要它。请创建并重新运行。');
    }
    if (apiToken) {
      const verify = await cfApi(apiToken, '/user/tokens/verify');
      if (!verify || verify.status !== 'active') throw new Error('Cloudflare API Token 无效、过期或权限不足。');
    }

    log('\n[4/6] 配置 Cloudflare 域名、数据库、对象存储与安全验证…');
    let zones = await cfApi(apiToken || cf.token, `/zones?name=${encodeURIComponent(zone)}`);
    let zoneObj = Array.isArray(zones) ? zones[0] : null;
    if (!zoneObj) {
      if (!apiToken) throw new Error('需要具备 Zone 权限的 Cloudflare API Token 才能接入新域名。');
      zoneObj = await cfApi(apiToken, `/zones`, { method: 'POST', body: { name: zone, type: 'full', account: { id: accountId } } });
      log(`已添加根域名 ${zone}；请到域名注册商把 NS 修改为：${(zoneObj.name_servers || []).join(', ')}`);
    }
    while (zoneObj.status === 'pending') {
      log(`⏳ 域名 ${zone} 尚未生效。请先在注册商处把 NS 改为：${(zoneObj.name_servers || []).join(', ')}`);
      if (deps.waitForZone || process.env.LIKE_GIRL_SKIP_PENDING_WAIT !== '1') await ask('完成修改后按回车重新检查（DNS 生效可能需要几分钟）…');
      zones = await cfApi(apiToken || cf.token, `/zones/${zoneObj.id}`); zoneObj = zones;
      if (process.env.LIKE_GIRL_SKIP_PENDING_WAIT === '1') break;
    }
    if (zoneObj.status !== 'active') throw new Error(`域名 ${zone} 当前状态 ${zoneObj.status}，请完成 NS 接入后重试。`);
    if (apiToken) {
      const existing = await cfApi(apiToken, `/zones/${zoneObj.id}/dns_records?type=A&name=${encodeURIComponent(host)}`);
      const body = { type: 'A', name: host, content: originIp, ttl: 1, proxied: true, comment: 'LikeGirl Worker 占位源站（由 Worker 直接响应）' };
      if (existing && existing[0]) await cfApi(apiToken, `/zones/${zoneObj.id}/dns_records/${existing[0].id}`, { method: 'PUT', body });
      else await cfApi(apiToken, `/zones/${zoneObj.id}/dns_records`, { method: 'POST', body });
      log(`A 记录 ${host} → ${originIp}（Proxied / 橙色云朵）已就绪`);
    } else log('⚠ 未配置 API Token，跳过自动 DNS。请手动把子域名 A 记录指向占位 IP 并开启代理。');

    const slug = slugForName(host);
    const workerName = ('likegirl-' + slug).slice(0, 63).replace(/-+$/, '');
    const d1Name = ('likegirl-content-' + slug).slice(0, 63).replace(/-+$/, '');
    const dbs = await cfApi(cf.token, `/accounts/${accountId}/d1/database`);
    let db = (Array.isArray(dbs) ? dbs : (dbs && dbs.result) || []).find(x => x.name === d1Name);
    if (!db) {
      db = await cfApi(cf.token, `/accounts/${accountId}/d1/database`, { method: 'POST', body: { name: d1Name } });
      log(`已创建 D1 数据库 ${d1Name}`);
    } else log(`复用已有 D1 数据库 ${d1Name}`);
    const dbId = db.uuid || db.id;
    if (!dbId) throw new Error('D1 创建成功但未返回 database id。');

    const r2Name = ('likegirl-media-' + slug).slice(0, 63).replace(/-+$/, '');
    let r2Bucket = '';
    try {
      const listed = await cfApi(cf.token, `/accounts/${accountId}/r2/buckets`);
      const buckets = Array.isArray(listed) ? listed : (listed && listed.buckets) || [];
      if (buckets.some(b => b.name === r2Name)) r2Bucket = r2Name;
      else { await cfApi(cf.token, `/accounts/${accountId}/r2/buckets`, { method: 'POST', body: { name: r2Name } }); r2Bucket = r2Name; }
      log(`已就绪 R2 媒体桶 ${r2Name}（网站上传的图片/视频直接存入你自己的账户）`);
    } catch (error) {
      log(`⚠ R2 媒体桶创建/检测未成功（${error.message.split('\n')[0]}）。站点文本与管理台仍可部署；如需后台上传媒体，请在 Cloudflare 开通 R2 后重跑，或自行配置 Hugging Face 存储。`);
    }

    let widget = null;
    try {
      const name = `LikeGirl ${host} ${new Date().toISOString().slice(0, 16).replace('T', ' ')}`;
      widget = await cfApi(cf.token, `/accounts/${accountId}/challenges/widgets`, { method: 'POST', body: { name, domains: [host], mode: 'managed', clearance_level: 'no_clearance' } });
      log(`已为 ${host} 创建 Turnstile 验证`);
    } catch (error) { log(`⚠ Turnstile 自动创建未成功（${error.message.split('\n')[0]}）。将使用管理员密码登录；可稍后在 Cloudflare 配置。`); }
    const siteKey = widget && widget.sitekey || '';

    const githubRepo = `${owner}/${repoName}`;
    const generated = generateWranglerConfig({ workerName, host, zone, d1Name, d1Id: dbId, r2Bucket, turnstileSiteKey: siteKey, githubRepo });
    fs.writeFileSync(path.join(ROOT, 'wrangler.jsonc'), generated.text, 'utf8');
    fs.mkdirSync(path.join(ROOT, '.wrangler'), { recursive: true });
    const state = { zone, host, originIp, accountId, workerName, d1Name, d1Id: dbId, r2Bucket, turnstileSiteKey: siteKey, repoOwner: owner, repoName, repoUrl: repo.html_url || `https://github.com/${githubRepo}`, updatedAt: new Date().toISOString() };
    fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2) + '\n', 'utf8');

    const adminBoy = process.env.LIKE_GIRL_ADMIN_BOY_PASS || randomPassword();
    const adminGirl = process.env.LIKE_GIRL_ADMIN_GIRL_PASS || randomPassword();
    const sessionSecret = crypto.randomBytes(48).toString('hex');
    const workerSecrets = { ADMIN_BOY_PASS: adminBoy, ADMIN_GIRL_PASS: adminGirl, ADMIN_SESSION_SECRET: sessionSecret, GITHUB_TOKEN: gh.token };
    if (widget && widget.secret) workerSecrets.TURNSTILE_SECRET_KEY = widget.secret;
    if (process.env.LIKE_GIRL_RESEND_API_KEY) workerSecrets.RESEND_API_KEY = process.env.LIKE_GIRL_RESEND_API_KEY;
    if (process.env.LIKE_GIRL_HF_TOKEN) workerSecrets.HF_TOKEN = process.env.LIKE_GIRL_HF_TOKEN;
    if (!deps.skipWriteState) { /* state already written above; tests inject skip only for push/deploy */ }

    log('\n[5/6] 构建站点并部署 Worker（首次使用 Wrangler OAuth）…');
    let py = 'python'; let check = spawnSync(py, ['--version'], { encoding: 'utf8' });
    if (check.status !== 0) { py = 'python3'; check = spawnSync(py, ['--version'], { encoding: 'utf8' }); }
    if (check.status !== 0) throw new Error('未找到 Python 3，请安装 Python 并勾选 Add to PATH 后重试。');
    let r = spawnSync(py, ['scripts/build_site.py'], { cwd: ROOT, stdio: 'inherit' }); if (r.status !== 0) throw new Error('站点构建失败，请查看上方 Python 输出。');
    if (!deps.skipDeploy) {
      r = spawnSync(process.execPath, [WRANGLER, 'd1', 'execute', d1Name, '--remote', '--file', 'scripts/d1-schema.sql'], { cwd: ROOT, stdio: 'inherit', env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } });
      if (r.status !== 0) throw new Error('初始化 D1 表结构失败，请查看上方 Wrangler 输出。');
      r = spawnSync(process.execPath, [WRANGLER, 'deploy'], { cwd: ROOT, stdio: 'inherit', env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } });
      if (r.status !== 0) throw new Error('Wrangler 部署失败，请查看上方输出。');
      // Secrets batch; fallback to per-name put for older Wrangler variants.
      r = spawnSync(process.execPath, [WRANGLER, 'secret', 'bulk'], { cwd: ROOT, input: JSON.stringify(workerSecrets), encoding: 'utf8', env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } });
      if (r.status !== 0) {
        for (const [name, value] of Object.entries(workerSecrets)) {
          const s = spawnSync(process.execPath, [WRANGLER, 'secret', 'put', name], { cwd: ROOT, input: value + '\n', encoding: 'utf8', env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } });
          if (s.status !== 0) throw new Error(`写入 Worker 密钥 ${name} 失败，请稍后重试 wrangler secret put ${name}。`);
        }
      }
      log('Worker 密钥（管理员密码、GitHub Token、会话密钥、Turnstile）已写入 Cloudflare，不进入仓库。');
    }

    log('\n[6/6] 连接 GitHub main → Actions 自动部署…');
    if (apiToken) {
      await setupActionsSecret(gh.token, owner, repoName, 'CLOUDFLARE_API_TOKEN', apiToken);
      await setupActionsSecret(gh.token, owner, repoName, 'CLOUDFLARE_ACCOUNT_ID', accountId);
      log('GitHub Actions Secrets 已设置（CLOUDFLARE_API_TOKEN / CLOUDFLARE_ACCOUNT_ID）。');
    } else log('⚠ 未设置 Actions Secrets；自动部署尚未连接，请配置 Token 后重跑。');
    if (!fs.existsSync(path.join(ROOT, '.github', 'workflows', 'deploy-likegirl.yml'))) log('⚠ 未找到 .github/workflows/deploy-likegirl.yml，跳过推送自动部署配置。');
    if (!deps.skipPush) {
      if (!fs.existsSync(path.join(ROOT, '.git'))) git(['init', '-b', 'main']);
      const branch = git(['rev-parse', '--abbrev-ref', 'HEAD']);
      if (branch !== 'main') git(['branch', '-M', 'main']);
      git(['add', '-A']);
      const changed = spawnSync('git', ['diff', '--cached', '--quiet'], { cwd: ROOT });
      if (changed.status !== 0) git(['-c', `user.name=${gh.user.name || owner}`, '-c', `user.email=${gh.user.email || owner + '+likegirl@users.noreply.github.com'}`, 'commit', '-m', 'Configure LikeGirl deployment on Cloudflare Workers']);
      const remote = (() => { try { return git(['remote', 'get-url', 'origin']); } catch (_) { return ''; } })();
      if (!remote) git(['remote', 'add', 'origin', `https://github.com/${githubRepo}.git`]);
      else if (!remote.includes(`${owner}/${repoName}`)) git(['remote', 'set-url', 'origin', `https://github.com/${githubRepo}.git`]);
      const basic = Buffer.from(`x-access-token:${gh.token}`, 'utf8').toString('base64');
      git(['push', '-u', 'origin', 'main'], { inherit: true, env: { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: `http.https://github.com/.extraheader`, GIT_CONFIG_VALUE_0: `AUTHORIZATION: basic ${basic}` } });
      log(`已把 main 分支推送到 https://github.com/${githubRepo}；之后每次 push，Actions 会自动部署到 Worker。`);
    }
    log(`\n✅ 部署完成\n   站点：https://${host}/\n   管理后台：https://${host}/admin/\n   仓库：${repo.html_url || 'https://github.com/' + githubRepo}\n   管理员初始密码（请立即保存在密码管理器）：\n     男方账号 Boy：${adminBoy}\n     女方账号 Gril：${adminGirl}\n   Cloudflare Worker：${workerName}；D1：${d1Name}${r2Bucket ? '；R2：' + r2Bucket : ''}`);
    log('   提示：若 Actions 首次运行未触发，请打开仓库 Actions 页面查看；Cloudflare Token 仅保存在 GitHub Secrets 与本次内存中。');
    return state;
  } finally { if (rl && !deps.keepRlOpen) { try { rl.close(); } catch (_) {} } }
}
function openBrowser(url) {
  try {
    if (IS_WIN) spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' }).unref();
    else if (process.platform === 'darwin') spawn('open', [url], { detached: true, stdio: 'ignore' }).unref();
    else spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
  } catch (_) {}
}
export { walkDeploy as runDeploy };

async function main() {
  if (process.argv.includes('--help') || process.argv.includes('-h')) { console.log('用法: node scripts/one-click/lib/cloudflare-deploy.mjs [--dry-run]\n双击 01-deploy-likegirl.bat 即可开始交互式部署。'); return; }
  if (process.argv.includes('--dry-run')) {
    const cfg = generateWranglerConfig({ workerName: 'likegirl-demo-example-com', host: 'love.example.com', zone: 'example.com', d1Name: 'likegirl-content-love-example-com', d1Id: '00000000-0000-0000-0000-000000000000', r2Bucket: 'likegirl-media-love-example-com', turnstileSiteKey: '', githubRepo: 'buyer/LikeGirl-copy' });
    if (!fs.existsSync(WRANGLER)) throw new Error('dry-run 需要 node_modules/wrangler（先运行 npm ci）。');
    const rr = spawnSync(process.execPath, [WRANGLER, '--version'], { encoding: 'utf8' }); if (rr.status !== 0) throw new Error('Wrangler 无法运行。');
    if (!sealedSecret('dry-run', Buffer.from(nacl.box.keyPair().publicKey).toString('base64'))) throw new Error('sealed-box 自检失败');
    const dir = path.join(ROOT, '.wrangler'); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'dry-run-wrangler.json'), cfg.text, 'utf8');
    console.log('DRY-RUN OK: Wrangler=' + stripAnsi(rr.stdout).trim() + '；配置生成、sealed-box 加密均正常。未调用外部 API、未修改正式配置。'); return;
  }
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const ask = async q => (await rl.question(q)).trim();
  // 终端可能回显粘贴的 Token；脚本只在本次内存中使用，不打印、不落盘、不提交仓库。
  const secretInput = ask;
  try { await walkDeploy({ log: console.log, ask, secretInput, rl, keepRlOpen: true }); } catch (e) { console.error('\n❌ 部署中止：' + (e && e.message || e)); console.error('已完成的步骤可以安全重跑；未完成的部分不会绕过。'); process.exitCode = 1; } finally { try { rl.close(); } catch (_) {} }
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
