#!/usr/bin/env node
// LoveNest 安卓安装包 · 域名改写 + 启动页去字 + 重签名 一键构建脚本
// 仅依赖 Node.js 内置模块。可单独运行，也可由 03-apk-domain-build.bat 调用。
//
// 用法:
//   node apk-build.mjs --apk <底包.apk> --domain <新域名> --out <输出目录> [--tools <工具目录>]
// 未传 --domain 时：优先复用 01 部署脚本写下的 .likegirl-deploy.json 里的 host；
// 状态文件不存在时才交互式询问完整域名。

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import readline from 'node:readline/promises';

const SCRIPT_FILE = fileURLToPath(import.meta.url);
const SCRIPT_DIR = path.dirname(SCRIPT_FILE);
const REPO_ROOT = path.resolve(SCRIPT_DIR, '..', '..', '..');
const APP_TOOLS_DIR = path.join(REPO_ROOT, 'tools');
const DEPLOY_STATE_FILE = path.join(REPO_ROOT, '.likegirl-deploy.json');

const KEYSTORE_ALIAS = 'likegirl';
const KEYSTORE_PASSWORD = 'abc123456';
const KEYSTORE_FILE = 'likegirl-release.jks';
const CONFIG_NAME = 'app_config.json';
const ENC_CONFIG_NAME = 'app_config.json.enc';

const HOME = os.homedir();
// 可选的本机工具目录（JDK / apktool / uber-apk-signer）；存在时优先使用，
// 这样双击 02/03/04 不需要额外传 --tools。没有该目录时才使用仓库 tools（可自动下载两个 jar）。
const DESKTOP_TOOLS_DIR = path.join(HOME, 'Desktop', 'LoveNest', 'tools');
const DEFAULT_TOOLS_DIR = (existingFile(path.join(DESKTOP_TOOLS_DIR, 'apktool.jar')) || existingDir(path.join(DESKTOP_TOOLS_DIR, 'jdk')))
  ? DESKTOP_TOOLS_DIR : APP_TOOLS_DIR;
const DEFAULT_APK_PATH = path.join(HOME, 'Desktop', 'LoveNest', 'base.apk');
const EXISTING_SPACED_APK_PATH = path.join(HOME, 'Desktop', 'Love Nest', 'base.apk');
const DEFAULTS = {
  apk: existingFile(DEFAULT_APK_PATH) ? DEFAULT_APK_PATH
    : existingFile(EXISTING_SPACED_APK_PATH) ? EXISTING_SPACED_APK_PATH : DEFAULT_APK_PATH,
  out: path.join(HOME, 'Desktop', 'LoveNest', '输出apk'),
  tools: DEFAULT_TOOLS_DIR,
};

class BuildError extends Error {}

function log(msg = '') { console.log(msg); }
function step(n, total, msg) { console.log(`\n[${n}/${total}] ${msg}`); }
function tail(text, max = 3500) {
  const s = String(text || '').trim();
  return s.length > max ? '…\n' + s.slice(-max) : s;
}

// ---------------------------------------------------------------------------
// 子进程
// ---------------------------------------------------------------------------
function run(bin, args, { label = '命令', allowFail = false, env } = {}) {
  const res = spawnSync(bin, args, {
    encoding: 'utf8',
    maxBuffer: 128 * 1024 * 1024,
    windowsHide: true,
    env: env || process.env,
  });
  if (res.error) {
    if (!allowFail) throw new BuildError(`${label} 无法启动：${res.error.message}`);
    return { status: -1, stdout: '', stderr: res.error.message, error: res.error };
  }
  if (res.status !== 0 && !allowFail) {
    const detail = tail((res.stderr || '') + '\n' + (res.stdout || ''));
    throw new BuildError(`${label} 失败（退出码 ${res.status}）${detail ? '\n' + detail : ''}`);
  }
  return { status: res.status, stdout: res.stdout || '', stderr: res.stderr || '' };
}

// ---------------------------------------------------------------------------
// 参数、域名
// ---------------------------------------------------------------------------
function usage() {
  return [
    'LoveNest APK 一键构建（改域名 / 去启动页文字 / 重签名）',
    '',
    '用法:',
    '  node apk-build.mjs --apk <底包路径> --domain <新域名> --out <输出目录> [--tools <工具目录>]',
    '',
    '参数:',
    '  --apk     底包 .apk 路径（默认: Desktop\\LoveNest\\base.apk）',
    '  --domain  新网站域名（优先级最高）；省略时先读根目录 .likegirl-deploy.json 的 host，没有才交互输入',
    '  --out     签名后的 APK 输出目录（默认: Desktop\\LoveNest\\输出apk）',
    '  --tools   apktool.jar / uber-apk-signer.jar / JDK 所在目录（默认: Desktop\\LoveNest\\tools（若存在），否则本仓库 tools）',
    '  --help    显示本帮助',
  ].join('\n');
}

function parseArgs(argv) {
  const opts = { ...DEFAULTS, domain: null, help: false };
  const names = new Set(['apk', 'domain', 'out', 'tools']);
  for (let i = 0; i < argv.length; i++) {
    let arg = argv[i];
    if (arg === '--help' || arg === '-h') { opts.help = true; continue; }
    if (!arg.startsWith('--')) throw new BuildError(`无法识别的参数：${arg}\n\n${usage()}`);
    let value;
    const eq = arg.indexOf('=');
    if (eq !== -1) { value = arg.slice(eq + 1); arg = arg.slice(0, eq); }
    const key = arg.slice(2);
    if (!names.has(key)) throw new BuildError(`未知参数：--${key}\n\n${usage()}`);
    if (value === undefined) {
      i++;
      if (i >= argv.length) throw new BuildError(`参数 --${key} 缺少取值`);
      value = argv[i];
    }
    opts[key] = value;
  }
  return opts;
}

// 01-deploy-likegirl 会把非敏感部署信息写到仓库根 .likegirl-deploy.json。
// 这里只读取 host 字段；文件缺失/损坏/无 host 时返回空串，由调用方回退到交互输入。
function readDeployStateHost(warn = log) {
  if (!existingFile(DEPLOY_STATE_FILE)) return '';
  try {
    const state = JSON.parse(fs.readFileSync(DEPLOY_STATE_FILE, 'utf8').replace(/^\uFEFF/, ''));
    return typeof state.host === 'string' ? state.host.trim() : '';
  } catch (err) {
    warn(`  ! 读取部署状态文件失败（${DEPLOY_STATE_FILE}）：${err.message}；将改为手动输入域名`);
    return '';
  }
}

function normalizeDomain(raw) {
  let s = String(raw ?? '').trim().replace(/^\uFEFF/, '');
  if (!s) throw new BuildError('域名不能为空');
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = 'https://' + s;
  let u;
  try { u = new URL(s); } catch { throw new BuildError(`域名格式不正确：${raw}`); }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new BuildError('仅支持 http/https 域名');
  if (u.username || u.password) throw new BuildError('域名中请不要包含用户名或密码');
  const host = u.hostname.toLowerCase().replace(/\.$/, '');
  if (!host) throw new BuildError(`域名格式不正确：${raw}`);
  if (!host.includes('.') || host.length > 253) throw new BuildError(`请输入完整域名（例如 example.com 或 love.example.com），当前为：${raw}`);
  const labels = host.split('.');
  for (const label of labels) {
    if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)) throw new BuildError(`域名包含非法字符：${raw}`);
  }
  if (u.port) console.log(`提示：已忽略端口 :${u.port}，仅改写域名为 ${host}`);
  if (u.pathname && u.pathname !== '/' || u.search || u.hash) console.log(`提示：只使用域名 ${host}，路径/参数将被忽略`);
  return host;
}

function escapeRegex(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function stripWww(host) {
  return host.startsWith('www.') ? host.slice(4) : host;
}

// 原站点域名从用户自己提供的底包配置中动态读取，不在源码中内置任何具体域名。
function readLegacyDomains(decodedDir) {
  const assetsDir = path.join(decodedDir, 'assets');
  let cfg = null;
  const encPath = path.join(assetsDir, ENC_CONFIG_NAME);
  const plainPath = path.join(assetsDir, CONFIG_NAME);
  if (existingFile(encPath)) {
    const metaPath = path.join(assetsDir, 'encryption_meta.json');
    if (!existingFile(metaPath)) throw new BuildError('缺少 assets/encryption_meta.json，无法识别底包原站点配置');
    const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
    cfg = decryptConfig(fs.readFileSync(encPath), meta).json;
  } else if (existingFile(plainPath)) {
    cfg = JSON.parse(fs.readFileSync(plainPath, 'utf8'));
  }
  if (!cfg || typeof cfg.targetUrl !== 'string') {
    throw new BuildError('底包配置中缺少 targetUrl，无法识别原站点域名；请确认这是受支持的底包 APK');
  }
  let primary;
  try {
    primary = new URL(cfg.targetUrl).hostname.toLowerCase().replace(/\.$/, '');
  } catch {
    throw new BuildError(`底包配置的 targetUrl 格式不正确：${cfg.targetUrl}`);
  }
  if (!primary.includes('.')) throw new BuildError(`底包配置的 targetUrl 缺少有效域名：${cfg.targetUrl}`);

  const rawLinks = Array.isArray(cfg.deepLinkHosts) ? cfg.deepLinkHosts : [];
  const links = [...new Set(rawLinks.map((h) => String(h).trim().toLowerCase().replace(/\.$/, '')).filter((h) => h.includes('.')))];
  const primaryBare = stripWww(primary);
  const baseCandidates = [...new Set(links.map(stripWww))]
    .filter((h) => primaryBare === h || primaryBare.endsWith('.' + h))
    .sort((a, b) => a.split('.').length - b.split('.').length || a.length - b.length || a.localeCompare(b));
  const base = baseCandidates[0] || primaryBare;
  const canonical = [...new Set([primary, base, 'www.' + base, 'www.' + primary])];
  return {
    primary,
    base,
    wwwHost: 'www.' + primary,
    links: links.length ? links : canonical,
    allHosts: [...new Set([...links, ...canonical])],
  };
}

function buildDomainPlan(primary, legacy) {
  const oldPrimary = legacy.primary;
  const oldBase = legacy.base;
  const base = primary.startsWith('www.') ? primary.slice(4) : primary;
  const wwwHost = 'www.' + base;
  const identity = primary === oldPrimary;
  const map = {};
  for (const h of legacy.allHosts) {
    if (identity) { map[h] = h; continue; }
    const bare = stripWww(h);
    if (bare === oldPrimary) map[h] = h.startsWith('www.') ? wwwHost : primary;
    else if (bare === oldBase) map[h] = h.startsWith('www.') ? wwwHost : base;
    else map[h] = h;
  }
  // 较长的域名优先匹配，避免短后缀先吃掉长主机名的前缀。
  const hostRegex = new RegExp(
    legacy.allHosts.slice().sort((a, b) => b.length - a.length).map(escapeRegex).join('|'),
    'gi',
  );
  return { primary, base, wwwHost, identity, map, legacy, hostRegex };
}

function replaceHosts(text, plan) {
  return text.replace(plan.hostRegex, (m) => {
    const mapped = plan.map[m.toLowerCase()];
    return mapped === undefined ? m : mapped;
  });
}

function countMatches(text, regex) {
  regex.lastIndex = 0;
  const m = text.match(regex);
  return m ? m.length : 0;
}

// ---------------------------------------------------------------------------
// JDK / jar 定位与下载
// ---------------------------------------------------------------------------
function existingFile(p) { try { return fs.statSync(p).isFile(); } catch { return false; } }
function existingDir(p) { try { return fs.statSync(p).isDirectory(); } catch { return false; } }

function probeJava(javaBin) {
  const res = run(javaBin, ['-version'], { label: 'java -version', allowFail: true });
  if (res.status !== 0) return { ok: false };
  const text = (res.stderr || '') + '\n' + (res.stdout || '');
  const m = text.match(/version\s+"([^"]+)"/i);
  let major = NaN;
  if (m) {
    const first = m[1].split(/[._+-]/)[0];
    major = first === '1' ? Number(m[1].split(/[._+-]/)[1]) : Number(first);
  }
  return { ok: true, major, text: text.split('\n')[0].trim() };
}

function walkForJava(root, maxDepth = 3) {
  const found = [];
  if (!existingDir(root)) return found;
  const queue = [{ dir: root, depth: 0 }];
  while (queue.length) {
    const { dir, depth } = queue.shift();
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
    for (const e of entries) {
      if (!e.isDirectory()) continue;
      const full = path.join(dir, e.name);
      if (e.name === 'bin' && depth > 0) {
        const exe = process.platform === 'win32' ? 'java.exe' : 'java';
        if (existingFile(path.join(full, exe))) found.push(path.join(full, exe));
        continue;
      }
      if (depth < maxDepth) queue.push({ dir: full, depth: depth + 1 });
    }
  }
  return found;
}

function resolveJava(toolsDir) {
  const exe = process.platform === 'win32' ? '.exe' : '';
  const candidates = [];
  const jdkRoots = [];
  const envJh = process.env.JAVA_HOME;
  if (envJh) jdkRoots.push(envJh.replace(/^"|"$/g, ''));
  jdkRoots.push(path.join(toolsDir, 'jdk'), path.join(toolsDir, 'jre'), path.join(APP_TOOLS_DIR, 'jdk'));
  for (const k of ['ProgramFiles', 'ProgramFiles(x86)']) {
    if (process.env[k]) {
      for (const brand of ['Java', path.join('Eclipse Adoptium', ''), 'Microsoft', 'Zulu', 'Amazon Corretto', 'BellSoft', 'AdoptOpenJDK', path.join('Android', 'Android Studio', 'jbr')]) {
        jdkRoots.push(path.join(process.env[k], brand));
      }
    }
  }
  if (process.env.LOCALAPPDATA) jdkRoots.push(path.join(process.env.LOCALAPPDATA, 'Programs', 'Eclipse Adoptium'));
  if (process.env.USERPROFILE) jdkRoots.push(path.join(process.env.USERPROFILE, '.jdks'));
  for (const root of jdkRoots) {
    if (!root) continue;
    if (existingFile(path.join(root, 'bin', 'java' + exe))) candidates.push(path.join(root, 'bin', 'java' + exe));
    else candidates.push(...walkForJava(root, 3));
  }
  candidates.push('java');
  const seen = new Set();
  let badVersion = null;
  for (const cand of candidates) {
    const key = cand.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    if (cand !== 'java' && !existingFile(cand)) continue;
    const info = probeJava(cand);
    if (!info.ok) continue;
    if (!(info.major >= 17)) { badVersion = info; continue; }
    let binDir = null;
    if (cand !== 'java') binDir = path.dirname(cand);
    const keytool = binDir ? path.join(binDir, 'keytool' + exe) : 'keytool';
    const jarsigner = binDir ? path.join(binDir, 'jarsigner' + exe) : 'jarsigner';
    return { java: cand, version: info.major, keytool: existingFile(keytool) ? keytool : 'keytool', jarsigner: existingFile(jarsigner) ? jarsigner : 'jarsigner' };
  }
  const found = badVersion ? `（检测到 Java ${badVersion.major}：${badVersion.text}）` : '';
  throw new BuildError(
    '未找到可用的 JDK 17 或更高版本' + found + '。\n' +
    '请安装 JDK 17（例如 Eclipse Temurin 17），设置 JAVA_HOME 后重试；\n' +
    '也可以把 JDK 解压到工具目录的 jdk 子目录下（例如 tools\\jdk\\jdk-17...）。'
  );
}

function findJar(toolsDir, kind) {
  let names = [];
  try { names = fs.readdirSync(toolsDir); } catch { /* ignore */ }
  const lower = (n) => n.toLowerCase();
  if (kind === 'apktool') {
    const matches = names.filter((n) => lower(n).startsWith('apktool') && lower(n).endsWith('.jar') && !lower(n).includes('source') && existingFile(path.join(toolsDir, n)));
    const exact = matches.find((n) => lower(n) === 'apktool.jar');
    if (exact) return path.join(toolsDir, exact);
    if (matches.length) return path.join(toolsDir, matches.sort().pop());
  } else {
    const matches = names.filter((n) => lower(n).startsWith('uber-apk-signer') && lower(n).endsWith('.jar') && existingFile(path.join(toolsDir, n)));
    const exact = matches.find((n) => lower(n) === 'uber-apk-signer.jar');
    if (exact) return path.join(toolsDir, exact);
    if (matches.length) return path.join(toolsDir, matches.sort().pop());
  }
  return null;
}

async function downloadJar(toolsDir, kind) {
  const cfg = kind === 'apktool'
    ? {
        label: 'apktool', repo: 'iBotPeaches/Apktool', assetRe: /^apktool_.+\.jar$/i,
        fileName: 'apktool.jar',
        fallback: ['https://github.com/iBotPeaches/Apktool/releases/download/v2.11.1/apktool_2.11.1.jar', 'apktool_2.11.1.jar'],
      }
    : {
        label: 'uber-apk-signer', repo: 'patrickfav/uber-apk-signer', assetRe: /^uber-apk-signer-.+\.jar$/i,
        fileName: 'uber-apk-signer.jar',
        fallback: ['https://github.com/patrickfav/uber-apk-signer/releases/download/v1.3.0/uber-apk-signer-1.3.0.jar', 'uber-apk-signer-1.3.0.jar'],
      };
  let url = null, sourceName = cfg.fallback[1];
  try {
    const r = await fetch(`https://api.github.com/repos/${cfg.repo}/releases/latest`, {
      headers: { 'User-Agent': 'LikeGirl-LoveNest-APK-Builder', Accept: 'application/vnd.github+json' },
      signal: AbortSignal.timeout(30000),
    });
    if (r.ok) {
      const j = await r.json();
      const asset = (j.assets || []).find((a) => cfg.assetRe.test(a.name));
      if (asset) { url = asset.browser_download_url; sourceName = asset.name; }
    }
  } catch { /* 网络/限流失败时退回固定版本直链 */ }
  if (!url) url = cfg.fallback[0];
  let buf;
  try {
    const r = await fetch(url, { headers: { 'User-Agent': 'LikeGirl-LoveNest-APK-Builder' }, redirect: 'follow', signal: AbortSignal.timeout(240000) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    buf = Buffer.from(await r.arrayBuffer());
    if (buf.length < 10000 || buf[0] !== 0x50 || buf[1] !== 0x4b) throw new Error('下载内容不是有效的 jar 文件');
  } catch (e) {
    throw new BuildError(
      `下载 ${cfg.label} 失败：${e.message || e}\n` +
      `可手动下载后放到工具目录：${toolsDir}\n` +
      `  - ${cfg.fallback[0]}\n` +
      `  - ${cfg.fallback[1]}（重命名为 ${cfg.fileName}）\n` +
      '如网络需要代理，请先在当前命令行设置 HTTPS_PROXY / HTTP_PROXY 环境变量后重试。'
    );
  }
  fs.mkdirSync(toolsDir, { recursive: true });
  const dest = path.join(toolsDir, cfg.fileName);
  const part = dest + '.part';
  fs.writeFileSync(part, buf);
  fs.renameSync(part, dest);
  console.log(`已下载 ${cfg.label}（${sourceName}，${(buf.length / 1024 / 1024).toFixed(1)} MB）→ ${dest}`);
  return dest;
}

function ensureKeystore(jdk) {
  fs.mkdirSync(APP_TOOLS_DIR, { recursive: true });
  const ks = path.join(APP_TOOLS_DIR, KEYSTORE_FILE);
  if (existingFile(ks)) return ks;
  log(`首次运行：正在生成发布签名证书 ${KEYSTORE_FILE}（别名 ${KEYSTORE_ALIAS}）…`);
  run(jdk.keytool, [
    '-genkeypair', '-noprompt', '-storetype', 'PKCS12',
    '-keystore', ks, '-alias', KEYSTORE_ALIAS,
    '-keyalg', 'RSA', '-keysize', '2048', '-validity', '36500',
    '-storepass', KEYSTORE_PASSWORD, '-keypass', KEYSTORE_PASSWORD,
    '-dname', 'CN=LikeGirl, OU=LoveNest, O=LikeGirl, C=CN',
  ], { label: '生成签名证书(keytool)' });
  if (!existingFile(ks)) throw new BuildError('签名证书生成失败：未产生 keystore 文件');
  return ks;
}

// ---------------------------------------------------------------------------
// PNG 解码 / 启动页去字 / 重编码（纯 Node）
// ---------------------------------------------------------------------------
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0);
  const t = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
  return Buffer.concat([len, t, data, crc]);
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]);

function decodePng(buf) {
  if (buf.length < 8 || !buf.subarray(0, 8).equals(PNG_SIGNATURE)) throw new Error('不是有效的 PNG 文件');
  let off = 8;
  let ihdr = null;
  const chunks = [];
  const idat = [];
  while (off + 12 <= buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.toString('ascii', off + 4, off + 8);
    if (off + 12 + len > buf.length) throw new Error('PNG 数据块越界');
    const data = Buffer.from(buf.subarray(off + 8, off + 8 + len));
    chunks.push({ type, data });
    if (type === 'IHDR') ihdr = data;
    else if (type === 'IDAT') idat.push(data);
    off += 12 + len;
    if (type === 'IEND') break;
  }
  if (!ihdr || ihdr.length !== 13) throw new Error('PNG 缺少 IHDR');
  const width = ihdr.readUInt32BE(0);
  const height = ihdr.readUInt32BE(4);
  const bitDepth = ihdr[8];
  const colorType = ihdr[9];
  const interlace = ihdr[12];
  if (bitDepth !== 8) throw new Error(`暂不支持 ${bitDepth} 位深的 PNG`);
  if (interlace !== 0) throw new Error('暂不支持隔行扫描(Adam7) PNG');
  const channelMap = { 0: 1, 2: 3, 4: 2, 6: 4 };
  const channels = channelMap[colorType];
  if (!channels) throw new Error(`暂不支持的 PNG 颜色类型 ${colorType}`);
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const bpp = channels;
  if (raw.length !== height * (stride + 1)) throw new Error('PNG 解压后的像素数据长度异常');
  const pixels = Buffer.alloc(height * stride);
  let prev = Buffer.alloc(stride);
  for (let y = 0; y < height; y++) {
    const base = y * (stride + 1);
    const filter = raw[base];
    const src = raw.subarray(base + 1, base + 1 + stride);
    const row = pixels.subarray(y * stride, (y + 1) * stride);
    if (filter === 0) {
      row.set(src);
    } else if (filter === 1) {
      for (let x = 0; x < stride; x++) row[x] = (src[x] + (x >= bpp ? row[x - bpp] : 0)) & 0xFF;
    } else if (filter === 2) {
      for (let x = 0; x < stride; x++) row[x] = (src[x] + prev[x]) & 0xFF;
    } else if (filter === 3) {
      for (let x = 0; x < stride; x++) {
        const a = x >= bpp ? row[x - bpp] : 0;
        row[x] = (src[x] + ((a + prev[x]) >> 1)) & 0xFF;
      }
    } else if (filter === 4) {
      for (let x = 0; x < stride; x++) {
        const a = x >= bpp ? row[x - bpp] : 0;
        const b = prev[x];
        const c = x >= bpp ? prev[x - bpp] : 0;
        const p = a + b - c;
        const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        const pr = pa <= pb && pa <= pc ? a : (pb <= pc ? b : c);
        row[x] = (src[x] + pr) & 0xFF;
      }
    } else {
      throw new Error(`未知的 PNG 行过滤器类型 ${filter}`);
    }
    prev = row;
  }
  return { width, height, bitDepth, colorType, channels, pixels, chunks, ihdr };
}

function encodePng(img, pixels) {
  const { width, height, channels } = img;
  const stride = width * channels;
  const raw = Buffer.alloc(height * (stride + 1));
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0; // 统一使用 None 过滤器，保证无损且实现简单
    pixels.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const compressed = zlib.deflateSync(raw, { level: 9 });
  const parts = [PNG_SIGNATURE, pngChunk('IHDR', img.ihdr)];
  for (const c of img.chunks) {
    if (c.type === 'IHDR' || c.type === 'IDAT' || c.type === 'IEND') continue;
    parts.push(pngChunk(c.type, c.data));
  }
  parts.push(pngChunk('IDAT', compressed));
  parts.push(pngChunk('IEND', Buffer.alloc(0)));
  return Buffer.concat(parts);
}

// 底包 1080x2340 启动图中原有署名文字的实际包围盒为 x:455..625, y:1415..1440
// 这里四周留出安全边距，只在该矩形内以同一行的背景色做水平插值回填。
const SPLASH_REGION = { x0: 444, x1: 636, y0: 1407, y1: 1449 }; // x1 / y1 为开区间

function splashFillColor(pixels, width, channels, x, sample) {
  // sample: { left: Float64Array(channels), right: Float64Array(channels) }
  const leftRef = SPLASH_REGION.x0 - 1;
  const rightRef = SPLASH_REGION.x1;
  const t = (x - leftRef) / (rightRef - leftRef);
  const out = [];
  for (let c = 0; c < channels; c++) out.push(Math.round(sample.left[c] * (1 - t) + sample.right[c] * t));
  return out;
}

function rowSample(pixels, width, channels, y) {
  const left = new Float64Array(channels);
  const right = new Float64Array(channels);
  const n = 12;
  for (let c = 0; c < channels; c++) {
    let sl = 0, sr = 0;
    for (let i = 1; i <= n; i++) {
      sl += pixels[(y * width + (SPLASH_REGION.x0 - i)) * channels + c];
      sr += pixels[(y * width + (SPLASH_REGION.x1 - 1 + i)) * channels + c];
    }
    left[c] = sl / n; right[c] = sr / n;
  }
  return { left, right };
}

function eraseSplashWatermark(pngBuffer) {
  const img = decodePng(pngBuffer);
  const { width, height, channels, pixels } = img;
  if (width !== 1080 || height !== 2340) {
    throw new BuildError(`启动图尺寸为 ${width}x${height}，与当前底包预期的 1080x2340 不一致，无法定位启动页文字`);
  }
  const before = Buffer.from(pixels);
  const R = SPLASH_REGION;
  let textPixels = 0;
  for (let y = R.y0; y < R.y1; y++) {
    const sample = rowSample(before, width, channels, y);
    for (let x = R.x0; x < R.x1; x++) {
      const fill = splashFillColor(before, width, channels, x, sample);
      const idx = (y * width + x) * channels;
      let maxDiff = 0;
      for (let c = 0; c < 3; c++) maxDiff = Math.max(maxDiff, Math.abs(before[idx + c] - fill[c]));
      if (maxDiff > 5) textPixels++;
      for (let c = 0; c < channels; c++) pixels[idx + c] = fill[c];
    }
  }
  const out = encodePng(img, pixels);
  // 回读验证：编码无损、仅矩形内被修改、矩形内已无文字像素
  const check = decodePng(out);
  if (check.width !== width || check.height !== height || check.channels !== channels) throw new BuildError('启动图重编码校验失败');
  let outsideDiff = 0, insideBad = 0;
  for (let y = 0; y < height; y++) {
    const sample = rowSample(before, width, channels, y);
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * channels;
      const inRegion = x >= R.x0 && x < R.x1 && y >= R.y0 && y < R.y1;
      if (!inRegion) {
        for (let c = 0; c < channels; c++) if (check.pixels[idx + c] !== before[idx + c]) { outsideDiff++; break; }
      } else {
        const fill = splashFillColor(before, width, channels, x, sample);
        for (let c = 0; c < channels; c++) if (check.pixels[idx + c] !== fill[c]) { insideBad++; break; }
      }
    }
  }
  if (outsideDiff || insideBad) throw new BuildError(`启动图去字校验失败（区域外差异 ${outsideDiff}，区域内异常 ${insideBad}）`);
  return { buffer: out, width, height, textPixels, regionPixels: (R.x1 - R.x0) * (R.y1 - R.y0) };
}

// ---------------------------------------------------------------------------
// 配置加解密（AES-256-GCM，EMBEDDED 密钥派生）与改写
// ---------------------------------------------------------------------------
function deriveEmbeddedKey(meta) {
  if (!meta || String(meta.keyMode).toUpperCase() !== 'EMBEDDED') {
    throw new BuildError(`不支持的配置加密方式：${meta && meta.keyMode ? meta.keyMode : '未知'}（当前仅支持 EMBEDDED 内置密钥）`);
  }
  const embedded = Buffer.from(String(meta.embeddedKey || ''), 'hex');
  if (embedded.length !== 32) throw new BuildError('encryption_meta.json 中的 embeddedKey 无效');
  const packageName = String(meta.packageName || 'com.w2a.m51t');
  const mask = crypto.createHash('sha256').update(packageName + ':wta.embedded-key.v1', 'utf8').digest();
  const key = Buffer.alloc(32);
  for (let i = 0; i < 32; i++) key[i] = embedded[i] ^ mask[i % mask.length];
  return key;
}

function decryptConfig(encBuffer, meta) {
  if (encBuffer.length < 4 + 12 + 16) throw new BuildError('app_config.json.enc 文件过短');
  const nameLen = encBuffer.readUInt32BE(0);
  if (nameLen <= 0 || 4 + nameLen + 28 > encBuffer.length) throw new BuildError('app_config.json.enc 头部格式异常');
  const name = encBuffer.subarray(4, 4 + nameLen);
  const ivStart = 4 + nameLen;
  const iv = encBuffer.subarray(ivStart, ivStart + 12);
  const tag = encBuffer.subarray(encBuffer.length - 16);
  const ciphertext = encBuffer.subarray(ivStart + 12, encBuffer.length - 16);
  const key = deriveEmbeddedKey(meta);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAAD(name);
  decipher.setAuthTag(tag);
  let plain;
  try {
    plain = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  } catch (e) {
    throw new BuildError('配置文件解密失败：密钥/元数据不匹配或数据已损坏（' + e.message + '）');
  }
  const text = plain.toString('utf8');
  let json;
  try { json = JSON.parse(text); } catch { throw new BuildError('配置解密成功但 JSON 解析失败'); }
  return { name: Buffer.from(name), json };
}

function encryptConfig(plainBuffer, meta, name) {
  const key = deriveEmbeddedKey(meta);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(name);
  const ciphertext = Buffer.concat([cipher.update(plainBuffer), cipher.final()]);
  const tag = cipher.getAuthTag();
  const head = Buffer.alloc(4); head.writeUInt32BE(name.length, 0);
  return Buffer.concat([head, name, iv, ciphertext, tag]);
}

function rewriteConfigObject(input, plan, isPrimary) {
  const out = JSON.parse(JSON.stringify(input));
  const walk = (v) => {
    if (typeof v === 'string') return replaceHosts(v, plan);
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === 'object') {
      for (const k of Object.keys(v)) v[k] = walk(v[k]);
    }
    return v;
  };
  walk(out);
  if (isPrimary) out.targetUrl = 'https://' + plan.primary;
  else if (!out.targetUrl) out.targetUrl = 'https://' + plan.primary;
  if (Array.isArray(out.deepLinkHosts)) {
    out.deepLinkHosts = [...new Set(out.deepLinkHosts.map((h) => replaceHosts(String(h), plan)))];
  }
  return out;
}

function expectedDeepLinks(plan) {
  return [...new Set(plan.legacy.links.map((h) => plan.map[h] ?? h))];
}

function patchEncryptedConfig(decodedDir, plan) {
  const assetsDir = path.join(decodedDir, 'assets');
  const encPath = path.join(assetsDir, ENC_CONFIG_NAME);
  const metaPath = path.join(assetsDir, 'encryption_meta.json');
  if (!existingFile(encPath)) return null;
  if (!existingFile(metaPath)) throw new BuildError('缺少 assets/encryption_meta.json，无法重写加密配置');
  const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
  const encBuffer = fs.readFileSync(encPath);
  const { name, json } = decryptConfig(encBuffer, meta);
  if (JSON.stringify(json).length < 10) throw new BuildError('配置内容异常');
  const updated = rewriteConfigObject(json, plan, true);
  const plain = Buffer.from(JSON.stringify(updated), 'utf8');
  const encNew = encryptConfig(plain, meta, name);
  // 写回前先自校验
  const round = decryptConfig(encNew, meta);
  if (round.json.targetUrl !== 'https://' + plan.primary) throw new BuildError('配置重新加密后回读校验失败');
  fs.writeFileSync(encPath, encNew);
  return { cfg: updated, encBytes: encNew.length, meta };
}

function patchPlainConfig(decodedDir, plan) {
  const p = path.join(decodedDir, 'assets', CONFIG_NAME);
  if (!existingFile(p)) return null;
  const obj = JSON.parse(fs.readFileSync(p, 'utf8'));
  const updated = rewriteConfigObject(obj, plan, false);
  fs.writeFileSync(p, JSON.stringify(updated, null, 2) + '\n', 'utf8');
  return updated;
}

// ---------------------------------------------------------------------------
// 改写解码目录中的域名文本 + 优化白名单数组
// ---------------------------------------------------------------------------
function patchDecodedDomains(decodedDir, plan) {
  const TEXT_EXTS = new Set(['.xml', '.smali', '.json', '.txt', '.properties', '.html', '.htm', '.js', '.css', '.yml', '.yaml', '.svg', '.webmanifest']);
  const SKIP_DIRS = new Set(['original', 'lib', 'unknown']);
  let filesChanged = 0, replacements = 0;
  const walk = (dir) => {
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) walk(full); continue; }
      if (!e.isFile()) continue;
      const rel = path.relative(decodedDir, full).split(path.sep).join('/');
      if (rel === 'assets/' + CONFIG_NAME) continue;
      if (!TEXT_EXTS.has(path.extname(e.name).toLowerCase())) continue;
      let text;
      try { text = fs.readFileSync(full, 'utf8'); } catch { continue; }
      const matches = text.match(plan.hostRegex);
      if (!matches) continue;
      const changedOcc = matches.filter((m) => plan.map[m.toLowerCase()] !== m).length;
      if (!changedOcc) continue;
      const next = replaceHosts(text, plan);
      if (next !== text) {
        fs.writeFileSync(full, next, 'utf8');
        filesChanged++;
        replacements += changedOcc;
      }
    }
  };
  walk(decodedDir);

  let allowListPatched = false;
  let allowList = null;
  if (!plan.identity) {
    const optPath = path.join(decodedDir, 'smali', 'defpackage', 'LoveNestOptimizer.smali');
    if (existingFile(optPath)) {
      let src = fs.readFileSync(optPath, 'utf8');
      const entries = [...new Set([plan.primary, plan.wwwHost, plan.base, 'localhost', '127.0.0.1'])];
      const lines = [
        '.method static constructor <clinit>()V',
        '    .locals 3', '',
        `    const/4 v0, 0x${entries.length.toString(16)}`, '',
        '    new-array v0, v0, [Ljava/lang/String;', '',
      ];
      entries.forEach((h, i) => {
        lines.push(`    const/4 v1, 0x${i.toString(16)}`, '', `    const-string v2, "${h}"`, '', '    aput-object v2, v0, v1', '');
      });
      lines.push('    sput-object v0, Ldefpackage/LoveNestOptimizer;->ALLOWED_HOSTS:[Ljava/lang/String;', '', '    return-void', '.end method');
      const re = /\.method static constructor <clinit>\(\)V[\s\S]*?\.end method/;
      if (/ALLOWED_HOSTS/.test(src) && re.test(src)) {
        src = src.replace(re, lines.join('\n'));
        fs.writeFileSync(optPath, src, 'utf8');
        allowListPatched = true;
        allowList = entries;
      }
    }
  }
  return { filesChanged, replacements, allowListPatched, allowList };
}

// ---------------------------------------------------------------------------
// APK(ZIP) 读取与扫描校验
// ---------------------------------------------------------------------------
function readZipEntries(file) {
  const buf = fs.readFileSync(file);
  let eocd = -1;
  const minPos = Math.max(0, buf.length - 22 - 65535);
  for (let i = buf.length - 22; i >= minPos; i--) {
    if (buf.readUInt32LE(i) === 0x06054B50) { eocd = i; break; }
  }
  if (eocd < 0) throw new BuildError('生成的 APK 不是有效的 ZIP 文件（找不到 EOCD）');
  const total = buf.readUInt16LE(eocd + 10);
  const cdOffset = buf.readUInt32LE(eocd + 16);
  const cdSize = buf.readUInt32LE(eocd + 12);
  if (cdOffset === 0xFFFFFFFF || cdSize === 0xFFFFFFFF || total === 0xFFFF) throw new BuildError('暂不支持 ZIP64 格式的 APK');
  const entries = [];
  let pos = cdOffset;
  for (let i = 0; i < total; i++) {
    if (buf.readUInt32LE(pos) !== 0x02014B50) throw new BuildError('APK 中央目录损坏');
    const method = buf.readUInt16LE(pos + 10);
    const compSize = buf.readUInt32LE(pos + 20);
    const uncompSize = buf.readUInt32LE(pos + 24);
    const nameLen = buf.readUInt16LE(pos + 28);
    const extraLen = buf.readUInt16LE(pos + 30);
    const commentLen = buf.readUInt16LE(pos + 32);
    const localOff = buf.readUInt32LE(pos + 42);
    const name = buf.subarray(pos + 46, pos + 46 + nameLen).toString('utf8');
    pos += 46 + nameLen + extraLen + commentLen;
    if (name.endsWith('/')) continue;
    if (buf.readUInt32LE(localOff) !== 0x04034B50) throw new BuildError(`APK 本地文件头损坏：${name}`);
    const lNameLen = buf.readUInt16LE(localOff + 26);
    const lExtraLen = buf.readUInt16LE(localOff + 28);
    const dataStart = localOff + 30 + lNameLen + lExtraLen;
    const raw = buf.subarray(dataStart, dataStart + compSize);
    let data = null;
    if (method === 0) data = Buffer.from(raw);
    else if (method === 8) {
      try { data = zlib.inflateRawSync(raw, { maxOutputLength: Math.max(uncompSize, 1) }); }
      catch (e) { throw new BuildError(`APK 条目解压失败：${name}（${e.message}）`); }
    } else throw new BuildError(`APK 条目使用了不支持的压缩方式 ${method}：${name}`);
    entries.push({ name, method, data });
  }
  return entries;
}

function countOccurrences(buf, needle) {
  let count = 0, from = 0;
  while (true) {
    const idx = buf.indexOf(needle, from);
    if (idx === -1) break;
    count++;
    from = idx + needle.length;
  }
  return count;
}

function scanDomainPresence(entries, domain) {
  const a = Buffer.from(domain, 'ascii');
  const u = Buffer.from(domain, 'utf16le');
  let ascii = 0, utf16 = 0;
  const hits = [];
  for (const e of entries) {
    const ca = countOccurrences(e.data, a);
    const cu = countOccurrences(e.data, u);
    if (ca || cu) { ascii += ca; utf16 += cu; hits.push({ name: e.name, ascii: ca, utf16: cu }); }
  }
  return { ascii, utf16, total: ascii + utf16, hits };
}

function verifyFinalApk(finalApk, plan, splashResult) {
  const entries = readZipEntries(finalApk);
  const report = { zipEntries: entries.length, checks: [] };

  // 1) 域名替换检查
  const oldA = scanDomainPresence(entries, plan.legacy.base);
  const newA = scanDomainPresence(entries, plan.primary);
  const underOld = plan.base === plan.legacy.base || plan.base.endsWith('.' + plan.legacy.base);
  if (!plan.identity && !underOld && oldA.total !== 0) {
    const where = oldA.hits.map((h) => `  - ${h.name}: ascii=${h.ascii}, utf16=${h.utf16}`).join('\n');
    throw new BuildError(`校验失败：最终 APK 中仍残留旧域名 ${oldA.total} 处\n${where}`);
  }
  if (newA.total === 0) throw new BuildError(`校验失败：最终 APK 中找不到新域名 ${plan.primary}`);
  report.oldDomain = oldA;
  report.newDomain = newA;

  // 2) 加密配置回读
  const encEntry = entries.find((e) => e.name === 'assets/' + ENC_CONFIG_NAME);
  const metaEntry = entries.find((e) => e.name === 'assets/encryption_meta.json');
  if (encEntry) {
    if (!metaEntry) throw new BuildError('校验失败：最终 APK 缺少 encryption_meta.json');
    const meta = JSON.parse(metaEntry.data.toString('utf8'));
    const { json } = decryptConfig(encEntry.data, meta);
    if (json.targetUrl !== 'https://' + plan.primary) throw new BuildError(`校验失败：加密配置 targetUrl=${json.targetUrl}，预期 https://${plan.primary}`);
    const expDl = expectedDeepLinks(plan);
    if (!Array.isArray(json.deepLinkHosts) || JSON.stringify(json.deepLinkHosts) !== JSON.stringify(expDl)) {
      throw new BuildError(`校验失败：加密配置 deepLinkHosts=${JSON.stringify(json.deepLinkHosts)}，预期 ${JSON.stringify(expDl)}`);
    }
    report.config = { targetUrl: json.targetUrl, deepLinkHosts: json.deepLinkHosts };
  }
  // 3) 明文备份配置检查
  const plainEntry = entries.find((e) => e.name === 'assets/' + CONFIG_NAME);
  if (plainEntry) {
    const plain = JSON.parse(plainEntry.data.toString('utf8'));
    if (plain.targetUrl !== 'https://' + plan.primary) throw new BuildError(`校验失败：明文配置 targetUrl=${plain.targetUrl}`);
    report.plainTargetUrl = plain.targetUrl;
  }

  // 4) 白名单 smali 编译结果检查（classes*.dex 中应出现新主域名）
  const dexHits = newA.hits.filter((h) => /^classes\d*\.dex$/.test(h.name));
  if (!dexHits.length) throw new BuildError('校验失败：DEX 中未找到新域名，白名单改写可能未生效');
  const manifestHits = newA.hits.find((h) => h.name === 'AndroidManifest.xml');
  if (!manifestHits) throw new BuildError('校验失败：AndroidManifest.xml 中未找到新域名');
  report.dexHosts = dexHits;
  report.manifestHosts = manifestHits;

  // 5) 启动页像素检查
  const splashEntry = entries.find((e) => e.name === 'assets/splash_media.png');
  if (!splashEntry) throw new BuildError('校验失败：最终 APK 缺少 assets/splash_media.png');
  if (!splashEntry.data.equals(splashResult.buffer)) {
    // 即使重新压缩导致字节不同，也再次做像素级校验
    const img = decodePng(splashEntry.data);
    if (img.width !== splashResult.width || img.height !== splashResult.height) throw new BuildError('校验失败：APK 中启动图尺寸异常');
    const src = decodePng(splashResult.buffer);
    if (!img.pixels.equals(src.pixels)) throw new BuildError('校验失败：APK 中启动图与去字后的图片像素不一致');
  }
  report.splashOk = true;

  // 6) 签名条目存在性（启动页原署名已在像素级校验中确认清除）
  report.signatureFiles = entries.map((e) => e.name).filter((n) => /^META-INF\/.*\.(RSA|DSA|EC|SF)$/i.test(n) || /^META-INF\/MANIFEST\.MF$/i.test(n));
  if (!report.signatureFiles.length) throw new BuildError('校验失败：APK 缺少签名文件');
  return report;
}

// ---------------------------------------------------------------------------
// 主流程
// ---------------------------------------------------------------------------
async function main() {
  // 若设置了代理环境变量，让 Node 的 fetch 识别代理（Node 需 NODE_USE_ENV_PROXY=1）
  const proxySet = ['HTTPS_PROXY', 'https_proxy', 'HTTP_PROXY', 'http_proxy', 'ALL_PROXY', 'all_proxy'].some((k) => process.env[k]);
  if (proxySet && process.env.NODE_USE_ENV_PROXY !== '1' && !process.env.LOVENEST_REEXEC) {
    const r = spawnSync(process.execPath, [SCRIPT_FILE, ...process.argv.slice(2)], {
      stdio: 'inherit',
      env: { ...process.env, NODE_USE_ENV_PROXY: '1', LOVENEST_REEXEC: '1' },
    });
    process.exit(typeof r.status === 'number' ? r.status : 1);
  }

  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) { log(usage()); return; }

  const apkPath = path.resolve(opts.apk);
  const outDir = path.resolve(opts.out);
  const toolsDir = path.resolve(opts.tools);
  if (!existingFile(apkPath)) throw new BuildError(`找不到底包 APK：${apkPath}\n请用 --apk 指定正确的 base.apk 路径。`);

  let rawDomain = opts.domain;
  let domainSource = '命令行 --domain';
  if (!rawDomain) {
    const stateHost = readDeployStateHost((msg) => log(msg));
    if (stateHost) { rawDomain = stateHost; domainSource = '.likegirl-deploy.json'; }
  }
  if (rawDomain === null || rawDomain === undefined) {
    domainSource = '交互输入';
    if (!process.stdin.isTTY) {
      // 支持管道输入
      const chunks = [];
      for await (const c of process.stdin) chunks.push(c);
      rawDomain = Buffer.concat(chunks).toString('utf8').split(/\r?\n/).find((l) => l.trim()) || '';
    }
    if (!rawDomain || opts.domain === null) {
      // 若有管道内容则以管道为准；交互终端则询问
      if (!rawDomain) {
        const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
        try { rawDomain = await rl.question('请输入新的网站域名（例如 love.example.com）：'); } finally { rl.close(); }
      }
    }
    if (!rawDomain || !String(rawDomain).trim()) throw new BuildError('未输入域名，已取消构建。');
  }
  const primary = normalizeDomain(rawDomain);
  let plan = null;

  log('======================================================');
  log('  LoveNest 安卓安装包 · 一键构建');
  log('======================================================');
  log(`底包 APK : ${apkPath}`);
  log(`网站域名 : ${primary}${domainSource ? `  [来源: ${domainSource}]` : ''}`);
  log(`输出目录 : ${outDir}`);
  log(`工具目录 : ${toolsDir}`);

  // 准备工具
  log('\n[准备] 检查 JDK、apktool、签名工具…');
  const jdk = resolveJava(toolsDir);
  log(`  ✓ Java ${jdk.version}: ${jdk.java}`);
  let apktoolJar = findJar(toolsDir, 'apktool');
  if (!apktoolJar) { log(`  未在 ${toolsDir} 找到 apktool.jar，尝试自动下载…`); apktoolJar = await downloadJar(toolsDir, 'apktool'); }
  let signerJar = findJar(toolsDir, 'signer');
  if (!signerJar) { log(`  未在 ${toolsDir} 找到 uber-apk-signer.jar，尝试自动下载…`); signerJar = await downloadJar(toolsDir, 'signer'); }
  log(`  ✓ apktool: ${apktoolJar}`);
  log(`  ✓ 签名工具: ${signerJar}`);
  const keystore = ensureKeystore(jdk);
  log(`  ✓ 签名证书: ${keystore}`);
  fs.mkdirSync(outDir, { recursive: true });

  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lovenest-apk-'));
  const decodedDir = path.join(workDir, 'decoded');
  const unsignedApk = path.join(workDir, 'unsigned.apk');
  const signDir = path.join(workDir, 'signed');
  const TOTAL = 8;
  const cleanup = () => {
    if (process.env.LOVENEST_KEEP_TMP === '1') { console.log(`（调试模式：临时目录保留在 ${workDir}）`); return; }
    try { fs.rmSync(workDir, { recursive: true, force: true }); } catch { /* Windows 偶发占用忽略 */ }
  };

  try {
    // 1. 解码
    step(1, TOTAL, '解码 APK（apktool d）…');
    run(jdk.java, ['-Xmx2g', '-jar', apktoolJar, 'd', '-f', '-o', decodedDir, apkPath], { label: 'apktool 反编译' });
    if (!existingFile(path.join(decodedDir, 'AndroidManifest.xml'))) throw new BuildError('apktool 解码失败：未生成 AndroidManifest.xml');
    plan = buildDomainPlan(primary, readLegacyDomains(decodedDir));
    log('  ✓ 解码完成');

    // 2. 启动页去字
    step(2, TOTAL, '移除启动页原有署名文字…');
    const splashPath = path.join(decodedDir, 'assets', 'splash_media.png');
    if (!existingFile(splashPath)) throw new BuildError('底包中找不到 assets/splash_media.png，无法处理启动页文字');
    const splashResult = eraseSplashWatermark(fs.readFileSync(splashPath));
    fs.writeFileSync(splashPath, splashResult.buffer);
    log(`  ✓ 已清除文字区域（${SPLASH_REGION.x1 - SPLASH_REGION.x0}×${SPLASH_REGION.y1 - SPLASH_REGION.y0} 像素，原文字像素 ${splashResult.textPixels} 个），其余像素零改动`);

    // 3. 改写加密配置 + 明文备份配置
    step(3, TOTAL, '改写网站地址配置（AES-256-GCM 解密 → 修改 → 重新加密）…');
    const encInfo = patchEncryptedConfig(decodedDir, plan);
    const plainCfg = patchPlainConfig(decodedDir, plan);
    if (encInfo) log(`  ✓ 加密配置已重写并回读验证：targetUrl=${encInfo.cfg.targetUrl}，deepLinkHosts=${JSON.stringify(encInfo.cfg.deepLinkHosts)}`);
    else log('  ! 未发现加密配置，已跳过（仅处理明文配置）');
    if (plainCfg) log(`  ✓ 明文备份配置 targetUrl=${plainCfg.targetUrl}`);

    // 4. 改写清单 / smali 中的域名
    step(4, TOTAL, '改写 AndroidManifest.xml、白名单字节码中的旧域名…');
    const patchInfo = patchDecodedDomains(decodedDir, plan);
    if (plan.identity) log('  ✓ 域名与原包相同，保持原有映射（仅重新加密配置）');
    else log(`  ✓ 共改写 ${patchInfo.filesChanged} 个文本文件、${patchInfo.replacements} 处域名`);
    if (patchInfo.allowListPatched) log(`  ✓ 代码白名单已重建：${patchInfo.allowList.join(', ')}`);

    // 5. 重新打包
    step(5, TOTAL, '重新打包（apktool b）…');
    run(jdk.java, ['-Xmx2g', '-jar', apktoolJar, 'b', decodedDir, '-o', unsignedApk], { label: 'apktool 回编译' });
    if (!existingFile(unsignedApk)) throw new BuildError('apktool 回编译失败：未生成 APK');
    log(`  ✓ 已生成未签名包（${(fs.statSync(unsignedApk).size / 1024 / 1024).toFixed(2)} MB）`);

    // 6. 对齐 + 签名
    step(6, TOTAL, 'ZipAlign 对齐并用自有证书签名（uber-apk-signer）…');
    fs.mkdirSync(signDir, { recursive: true });
    const signRes = run(jdk.java, [
      '-jar', signerJar, '--allowResign', '--ks', keystore, '--ksAlias', KEYSTORE_ALIAS,
      '--ksPass', KEYSTORE_PASSWORD, '--ksKeyPass', KEYSTORE_PASSWORD,
      '--out', signDir, '--apks', unsignedApk,
    ], { label: 'APK 签名' });
    const signedCandidates = fs.readdirSync(signDir).filter((f) => f.toLowerCase().endsWith('.apk'));
    if (!signedCandidates.length) throw new BuildError('uber-apk-signer 未输出签名后的 APK\n' + tail(signRes.stdout + '\n' + signRes.stderr));
    const candidate = path.join(signDir, signedCandidates.sort()[0]);
    log(`  ✓ 签名完成：${signedCandidates.sort()[0]}`);

    // 7. 校验（签名 + 内容）
    step(7, TOTAL, '校验签名、配置、域名、启动页…');
    // 强制英文输出，避免不同系统区域设置导致 "jar verified" 文本被本地化
    const jarVerify = run(jdk.jarsigner, ['-J-Duser.language=en', '-J-Duser.country=US', '-verify', candidate], { label: 'jarsigner 验签', allowFail: true });
    const jarOut = (jarVerify.stdout || '') + '\n' + (jarVerify.stderr || '');
    if (jarVerify.status !== 0 || !/jar verified/i.test(jarOut)) {
      throw new BuildError(`jarsigner 验签失败：\n${tail(jarOut)}`);
    }
    log('  ✓ jarsigner：jar verified');
    const verifySig = run(jdk.java, ['-jar', signerJar, '-y', '--verbose', '--apks', candidate], { label: '签名/对齐复验', allowFail: true });
    // uber-apk-signer 的 --verify 需要 -y/--onlyVerify 或 --verbose；不同的版本输出略有差异，只要没有报 verify failed 且退出码为 0 即通过
    if (verifySig.status !== 0) {
      const vOut = (verifySig.stdout || '') + (verifySig.stderr || '');
      if (/verif/i.test(vOut) && !/fail|error/i.test(vOut)) log('  ✓ uber-apk-signer：签名与对齐复验通过');
      else log(`  ! uber-apk-signer 复验未返回成功（退出码 ${verifySig.status}），以 jarsigner 验签结果为准`);
    } else log('  ✓ uber-apk-signer：签名与对齐复验通过');

    const contentReport = verifyFinalApk(candidate, plan, splashResult);
    log(`  ✓ APK 内容扫描：共 ${contentReport.zipEntries} 个 ZIP 条目`);
    if (plan.identity) {
      log(`  ✓ 域名未变：旧域名出现 ${contentReport.oldDomain.total} 处（classes.dex / AndroidManifest.xml 等），符合预期`);
    } else {
      log(`  ✓ 旧域名残留：${contentReport.oldDomain.total} 处（文本 ${contentReport.oldDomain.ascii} + UTF-16 ${contentReport.oldDomain.utf16}）`);
      log(`  ✓ 新域名出现：${contentReport.newDomain.total} 处（文本 ${contentReport.newDomain.ascii} + UTF-16 ${contentReport.newDomain.utf16}）`);
    }
    log(`  ✓ 加密配置回读：targetUrl=${contentReport.config ? contentReport.config.targetUrl : '-'}`);
    if (contentReport.config) log(`  ✓ deepLinkHosts=${JSON.stringify(contentReport.config.deepLinkHosts)}`);
    log('  ✓ 启动页像素校验通过；原有署名文字已清除，区域外零改动');

    // 证书指纹
    let certSha256 = '';
    try {
      const kt = run(jdk.keytool, ['-J-Duser.language=en', '-J-Duser.country=US', '-list', '-v', '-keystore', keystore, '-alias', KEYSTORE_ALIAS, '-storepass', KEYSTORE_PASSWORD], { label: '读取证书指纹', allowFail: true });
      const m = (kt.stdout || '').match(/SHA256:\s*([0-9A-F:]+)/i);
      if (m) certSha256 = m[1].replace(/:/g, '').toLowerCase();
    } catch { /* 指纹仅用于展示 */ }

    // 8. 输出最终文件
    step(8, TOTAL, '写出最终 APK…');
    const finalName = `LoveNest-${plan.primary}.apk`;
    const finalPath = path.join(outDir, finalName);
    const tmpFinal = finalPath + '.building-' + process.pid;
    fs.copyFileSync(candidate, tmpFinal);
    fs.rmSync(finalPath, { force: true });
    fs.renameSync(tmpFinal, finalPath);
    const size = fs.statSync(finalPath).size;

    log('');
    log('======================= 构建成功 =======================');
    log(`输出文件   : ${finalPath}`);
    log(`文件大小   : ${(size / 1024 / 1024).toFixed(2)} MB（${size} 字节）`);
    log(`网站地址   : https://${plan.primary}`);
    log(`启动页文字 : 已移除（清除 ${splashResult.textPixels} 个文字像素，区域外零改动）`);
    // 若新域名本身就位于原站点裸域之下（例如子域名沿用原裸域），旧域名子串必然仍出现在新域名中，属正常现象
    const underOldSuffix = !plan.identity && plan.primary.endsWith('.' + plan.legacy.base);
    log(`旧域名残留 : ${plan.identity ? '域名未更改，保留原值' : (underOldSuffix ? '新域名以旧域为后缀，旧子串保留属正常（见上方扫描）' : contentReport.oldDomain.total + ' 处')}`);
    log(`签名校验   : jarsigner 通过（自有证书 alias=${KEYSTORE_ALIAS}）`);
    if (certSha256) log(`证书 SHA256: ${certSha256}`);
    log(`签名证书   : ${keystore}`);
    log('========================================================');
    log('提示：新包使用自有证书，与底包签名不同，手机安装前请先卸载旧版；');
    log('      若更换了域名，请确认新域名的网站已经部署并可正常访问。');
  } finally {
    cleanup();
  }
}

main().catch((err) => {
  console.error('\n构建失败：' + (err instanceof BuildError ? err.message : (err && err.stack) || String(err)));
  process.exitCode = 1;
});
