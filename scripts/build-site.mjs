import { spawnSync } from 'node:child_process';
import process from 'node:process';

const candidates = process.platform === 'win32'
  ? [['py', ['-3']], ['python', []], ['python3', []]]
  : [['python3', []], ['python', []]];
let lastError = null;
for (const [executable, prefix] of candidates) {
  const result = spawnSync(executable, [...prefix, 'scripts/build_site.py'], {
    cwd: process.cwd(),
    stdio: 'inherit',
    windowsHide: true,
  });
  if (result.error?.code === 'ENOENT') {
    lastError = result.error;
    continue;
  }
  if (result.error) {
    console.error(`无法启动 Python：${result.error.message}`);
    process.exit(1);
  }
  if (result.status === 0) process.exit(0);
  process.exit(result.status ?? 1);
}
console.error(`未找到 Python 3。${lastError?.message ?? ''}`);
process.exit(1);
