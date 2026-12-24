// 开一个数据量很大的测试窗口给人试用：临时数据目录，顶栏有「测试数据」红标，和正式的 LifeLine 互不影响。
// 先在屏幕外面把数据塞好，再正常打开；脚本结束后窗口还开着，用完直接关掉就行。
//
// 用法：先 `npx tauri build`，再 `node scripts/desktop-big.mjs [节点数，默认 8000]`
//   加 --no-open 只准备数据、不开窗口（给性能测试用），打印出数据目录
//   设 LIFELINE_EXE 可以换别的 exe
import { spawn } from 'node:child_process';
import { copyFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { connect, freePort, launch, wait, waitFor } from './cdp.mjs';
import { sample } from './sample.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const want = Math.max(100, Number(process.argv[2]) || 8000);
const dataDir = mkdtempSync(join(tmpdir(), 'lifeline-big-'));
// 用拷出来的 exe 开：窗口开着的时候也能接着打包
const exe = join(dataDir, 'lifeline-test.exe');
copyFileSync(process.env.LIFELINE_EXE ?? join(root, 'src-tauri', 'target', 'release', 'lifeline.exe'), exe);

// ── 数据：编的琐事（sample.mjs），前后一年多，每次一样 ──
const now = new Date();
const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
const span = { today, past: 400, next: 150 };
const nodes = sample({ ...span, busy: want / sample(span).length });

// ── 屏幕外面塞数据，正常关掉 ──
const port = await freePort(9700);
const app = launch(exe, dataDir, port);
const cdp = await connect(port);
await waitFor(cdp, `!!document.querySelector('.canvas .pill.today')`);
for (let i = 0; i < nodes.length; i += 500) {
  await cdp.evaluate(`window.__TAURI_INTERNALS__.invoke('db_apply', { changes: ${JSON.stringify(nodes.slice(i, i + 500).map((n) => ({ id: n.id, before: null, after: n })))} })`);
}
// 测试数据里的时刻不弹系统通知
await cdp.evaluate(`localStorage.setItem('lifeline.settings', JSON.stringify({ themePref: 'dark', showProgress: true, panelCollapsed: false, panelBig: true, notifyAtTime: false }))`);
await cdp.evaluate(`window.__TAURI_INTERNALS__.invoke('plugin:window|close', { label: 'main' })`).catch(() => {});
await new Promise((res) => {
  app.once('exit', res);
  setTimeout(res, 8000);
});
cdp.ws.close();
await wait(800);

if (process.argv.includes('--no-open')) {
  console.log(JSON.stringify({ 节点: nodes.length, 数据目录: dataDir }));
  process.exit(0);
}

// ── 正常打开，脱离这个脚本 ──
const env = { ...process.env, LIFELINE_DATA_DIR: dataDir, WEBVIEW2_USER_DATA_FOLDER: join(dataDir, 'webview'), LIFELINE_TEST_WINDOW: 'show' };
const win = spawn(exe, [], { env, detached: true, stdio: 'ignore' });
win.unref();
console.log(JSON.stringify({ 节点: nodes.length, 天数: new Set(nodes.map((n) => n.date)).size, 数据目录: dataDir, pid: win.pid }));
process.exit(0);
