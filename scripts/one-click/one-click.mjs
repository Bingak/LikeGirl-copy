#!/usr/bin/env node
// LikeGirl 一键整套流程：01 部署网站（GitHub + Cloudflare Workers，实际入口 lib/cloudflare-deploy.mjs）→ 等待完成 → 02 构建安卓 APK。
// 由 04-one-click-all.bat 调用。全程共用同一终端，唯一的 pause 在 04 的 .bat 末尾。
//
// 用法:
//   node scripts/one-click/one-click.mjs [--apk <底包.apk>] [--out <APK输出目录>] [--tools <工具目录>]
//
// 说明:
//   - 域名由 01 部署完成后写入的 .likegirl-deploy.json 的 host 决定，自动传给 APK 构建脚本。
//   - 不支持 --dry-run 或 --domain：整套流程必须真实部署成功后才会构建 APK。
//   - 若 01 失败/中止，不会继续构建 APK；已经生成的部分不会回滚，可修正问题后安全重跑。

import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SCRIPT_FILE = fileURLToPath(import.meta.url);
const ONECLICK_DIR = path.dirname(SCRIPT_FILE);
const ROOT = path.resolve(ONECLICK_DIR, '..', '..');
// 01-deploy-likegirl.bat 只是双击包装；真正的部署入口是 lib/cloudflare-deploy.mjs（文件末尾有直接运行判断）。
const DEPLOY_SCRIPT = path.join(ONECLICK_DIR, 'lib', 'cloudflare-deploy.mjs');
const APK_SCRIPT = path.join(ONECLICK_DIR, 'lib', 'apk-build.mjs');
const STATE_FILE = path.join(ROOT, '.likegirl-deploy.json');

function usage() {
  return [
    'LikeGirl 一键完整流程（网站部署 + 安卓 APK 构建）',
    '',
    '用法:',
    '  node scripts/one-click/one-click.mjs [APK 参数]',
    '',
    'APK 参数（可选，全部省略时使用脚本默认值）:',
    '  --apk     底包 .apk 路径（默认: Desktop\\LoveNest\\base.apk）',
    '  --out     签名后的 APK 输出目录（默认: Desktop\\LoveNest\\输出apk）',
    '  --tools   apktool.jar / uber-apk-signer.jar / JDK 所在目录（默认: 本仓库 tools 目录）',
    '  --help    显示本帮助',
    '',
    '流程:',
    '  1) 运行 lib/cloudflare-deploy.mjs（按提示交互登录 GitHub / Cloudflare 并部署网站）',
    '  2) 读取部署生成的 .likegirl-deploy.json 里的 host',
    '  3) 运行 lib/apk-build.mjs --domain <host> [...APK 参数]',
    '',
    '注意：本入口不会调用 --dry-run；01 部署未成功退出时不会继续构建 APK。',
  ].join('\n');
}

// 只接受 APK 构建的可选参数；--domain 由部署状态决定，--dry-run 不适用于整套真实流程。
function parseApkArgs(argv) {
  const args = [];
  const names = new Set(['apk', 'out', 'tools']);
  for (let i = 0; i < argv.length; i++) {
    let arg = argv[i];
    if (arg === '--help' || arg === '-h') return { help: true, args: [] };
    if (!arg.startsWith('--')) throw new Error(`无法识别的参数：${arg}\n\n${usage()}`);
    let value;
    const eq = arg.indexOf('=');
    if (eq !== -1) { value = arg.slice(eq + 1); arg = arg.slice(0, eq); }
    const key = arg.slice(2);
    if (!names.has(key)) {
      if (key === 'domain') throw new Error('整套流程的域名由 01 部署结果自动决定，请不要传 --domain。');
      if (key === 'dry-run') throw new Error('整套流程不支持 --dry-run；它需要真实部署网站后才能构建 APK。');
      throw new Error(`未知参数：--${key}\n\n${usage()}`);
    }
    if (value === undefined) {
      i++;
      if (i >= argv.length) throw new Error(`参数 --${key} 缺少取值`);
      value = argv[i];
    }
    if (!value) throw new Error(`参数 --${key} 的取值不能为空`);
    args.push('--' + key, value);
  }
  return { help: false, args };
}

function readStateHost() {
  if (!fs.existsSync(STATE_FILE)) return '';
  const state = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8').replace(/^\uFEFF/, ''));
  return typeof state.host === 'string' ? state.host.trim() : '';
}

// 用异步 spawn + stdio: inherit，让 01 的交互式提问与中文输出直接使用当前终端；父进程等待子进程真正退出。
function runStage(scriptFile, args, label) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [scriptFile, ...args], {
      cwd: ROOT,
      stdio: 'inherit',
      windowsHide: false,
      env: { ...process.env, LIKE_GIRL_ONECLICK: '1' },
    });
    child.once('error', (err) => reject(new Error(`${label}无法启动：${err.message}`)));
    child.once('exit', (code, signal) => resolve({ code: typeof code === 'number' ? code : 1, signal }));
  });
}

async function main() {
  if (!fs.existsSync(DEPLOY_SCRIPT)) throw new Error(`缺少部署脚本：${DEPLOY_SCRIPT}`);
  if (!fs.existsSync(APK_SCRIPT)) throw new Error(`缺少 APK 构建脚本：${APK_SCRIPT}`);

  console.log('======================================================');
  console.log('  LikeGirl 一键完整流程：部署网站 → 构建安卓 APK');
  console.log('======================================================');
  console.log(`仓库目录 : ${ROOT}`);
  console.log('请按提示完成第 1 步的登录与参数输入；部署成功后会继续第 2 步。\n');

  console.log('──────────────── 第 1 步 / 共 2 步：部署网站 ────────────────');
  const deploy = await runStage(DEPLOY_SCRIPT, [], '网站部署脚本');
  if (deploy.code !== 0) {
    console.error(`\n[中止] 网站部署未成功（退出码 ${deploy.code}${deploy.signal ? '，信号 ' + deploy.signal : ''}），不会继续构建 APK。`);
    console.error('请查看上方错误信息；修正后可重新双击 04 一键重跑（已完成的远端资源会按脚本逻辑复用）。');
    process.exitCode = deploy.code || 1;
    return;
  }

  let host = '';
  try { host = readStateHost(); }
  catch (err) { throw new Error(`部署脚本已退出，但读取 ${STATE_FILE} 失败：${err.message}`); }
  if (!host) throw new Error(`部署脚本已退出，但 ${STATE_FILE} 中缺少 host，无法自动确定 APK 要连接的域名。请直接运行 02/03 并在提示时输入完整域名。`);

  console.log('\n──────────────── 第 2 步 / 共 2 步：构建安卓 APK ────────────────');
  console.log(`复用部署域名：${host}（来自 .likegirl-deploy.json）`);
  const apk = await runStage(APK_SCRIPT, ['--domain', host, ...apkArgs], 'APK 构建脚本');
  if (apk.code !== 0) {
    console.error(`\n[失败] 网站已部署成功，但 APK 构建失败（退出码 ${apk.code}${apk.signal ? '，信号 ' + apk.signal : ''}）。`);
    console.error('网站线上运行不受影响。请查看上方错误；修正后可直接双击 03-apk-domain-build.bat（会复用已保存的域名），不必重新部署。');
    process.exitCode = apk.code || 1;
    return;
  }

  // 展示成品位置（与 apk-build.mjs 的默认值/--out 保持一致）
  const outArg = apkArgs.indexOf('--out');
  const outDir = outArg !== -1 ? path.resolve(apkArgs[outArg + 1]) : path.join(process.env.USERPROFILE || process.env.HOME || '', 'Desktop', 'LoveNest', '输出apk');
  const hostNoDot = host.replace(/\.$/, '');
  const finalApk = path.join(outDir, `LoveNest-${hostNoDot}.apk`);
  console.log('\n✅ 整套流程完成：网站已部署，APK 已用同一域名构建成功。');
  console.log(`   网站地址：https://${hostNoDot}/`);
  console.log(`   APK 成品：${finalApk}${fs.existsSync(finalApk) ? '' : '（未按默认文件名找到，请以上方 APK 构建输出为准）'}`);
}

let apkArgs = [];
try {
  const parsed = parseApkArgs(process.argv.slice(2));
  if (parsed.help) { console.log(usage()); process.exit(0); }
  apkArgs = parsed.args;
} catch (err) {
  console.error('[参数错误] ' + err.message);
  process.exit(2);
}

main().catch((err) => {
  console.error('\n[错误] ' + (err && err.message ? err.message : String(err)));
  process.exitCode = 1;
});
