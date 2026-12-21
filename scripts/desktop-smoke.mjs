// 桌面版冒烟测试：启动调试版 exe（数据写到临时目录），通过 WebView2 调试接口
// 操作界面新建一个节点，确认写进了 SQLite；重启后确认还在；顺便截一张图。
//
// 用法：先 `npx tauri build --debug --no-bundle`，再 `node scripts/desktop-smoke.mjs [截图路径]`

import { mkdtempSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { connect as connectCdp, launch as launchExe, wait, waitFor, freePort } from './cdp.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
// 默认测调试版；设 LIFELINE_EXE 可以测别的 exe（比如正式版）
const exe = process.env.LIFELINE_EXE ?? join(root, 'src-tauri', 'target', 'debug', 'lifeline.exe');
const shot = process.argv[2] ?? join(tmpdir(), 'lifeline-desktop.png');
const PORT = await freePort(9333);
const dataDir = mkdtempSync(join(tmpdir(), 'lifeline-smoke-'));

if (!existsSync(exe)) {
  console.error('找不到 ' + exe + '，先运行 npx tauri build --debug --no-bundle');
  process.exit(1);
}

const launch = () => launchExe(exe, dataDir, PORT);
const connect = () => connectCdp(PORT);

const result = {};
let app = launch();
try {
  let cdp = await connect();
  result.canvasReady = await waitFor(cdp, `!!document.querySelector('.canvas .pill.today')`);
  result.tauriBridge = await cdp.evaluate(`'__TAURI_INTERNALS__' in window`);
  result.windowControls = await cdp.evaluate(`document.querySelectorAll('.winctl button').length`);

  // 双击今天的框新建一个节点，输入标题回车
  result.created = await cdp.evaluate(`(async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const pill = document.querySelector('.pill.today').getBoundingClientRect();
    document.querySelector('.canvas').dispatchEvent(new MouseEvent('dblclick', { bubbles: true, clientX: pill.left + pill.width / 2, clientY: pill.bottom + 40 }));
    await wait(150);
    const ta = document.querySelector('.node textarea');
    if (!ta) return 'no editor';
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(ta, '桌面版测试节点');
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    await wait(50);
    // 回车就是保存（Ctrl+回车是接着写子项）
    ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    await wait(400);
    return [...document.querySelectorAll('.node[data-node-id]')].some((t) => t.textContent.trim() === '桌面版测试节点');
  })()`);

  result.savedToDb = await cdp.evaluate(`window.__TAURI_INTERNALS__.invoke('db_load').then((rows) => rows.some((r) => JSON.parse(r).title === '桌面版测试节点'))`);
  result.dbPath = await cdp.evaluate(`window.__TAURI_INTERNALS__.invoke('db_path')`);
  // 第 2 段：打开时自动备份、立即备份
  result.autoBackup = await cdp.evaluate(`window.__TAURI_INTERNALS__.invoke('data_info').then((i) => i.lastBackup)`);
  result.backupNow = await cdp.evaluate(`window.__TAURI_INTERNALS__.invoke('backup_now', { stamp: '20991231-235959' }).then((p) => p.endsWith('.db'))`);
  result.overdueTab = await cdp.evaluate(`[...document.querySelectorAll('.tab')].map((t) => t.textContent).join('|')`);
  result.undatedPanel = await cdp.evaluate(`!!document.querySelector('.panel, .panel-pill')`);
  // 系统通知：权限和实际发送（会在屏幕右下角弹一条测试通知）
  result.notifyPermission = await cdp.evaluate(`window.__TAURI_INTERNALS__.invoke('plugin:notification|is_permission_granted')`);
  result.notifySent = await cdp.evaluate(
    `window.__TAURI_INTERNALS__.invoke('plugin:notification|notify', { options: { title: 'LifeLine 测试通知', body: '桌面版冒烟测试，可以忽略' } }).then(() => true, (e) => String(e))`,
  );
  // 第 3 段：附件复制进数据文件夹、图片能通过资源协议读到、修改历史、链接只认安全的协议
  const sample = join(dataDir, '样例图片.png');
  writeFileSync(
    sample,
    Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'),
  );
  result.attach = await cdp.evaluate(
    `window.__TAURI_INTERNALS__.invoke('attach_file', { src: ${JSON.stringify(sample)} }).then((a) => a.kind + ':' + a.size, (e) => 'ERR ' + e)`,
  );
  result.attachmentServed = await cdp.evaluate(`(async () => {
    const dir = await window.__TAURI_INTERNALS__.invoke('attachments_dir');
    const list = await window.__TAURI_INTERNALS__.invoke('attach_file', { src: ${JSON.stringify(sample)} });
    const url = window.__TAURI_INTERNALS__.convertFileSrc(dir + '\\\\' + list.path);
    const res = await fetch(url).catch((e) => ({ ok: false, status: String(e) }));
    return res.ok ? 'ok' : 'HTTP ' + res.status;
  })()`);
  result.history = await cdp.evaluate(`(async () => {
    const rows = (await window.__TAURI_INTERNALS__.invoke('db_load')).map((r) => JSON.parse(r));
    const n = rows.find((x) => x.title === '桌面版测试节点');
    const h = await window.__TAURI_INTERNALS__.invoke('node_history', { id: n.id, limit: 10 });
    return h.map((x) => x.kind).join(',');
  })()`);
  result.badLinkRejected = await cdp.evaluate(
    `window.__TAURI_INTERNALS__.invoke('open_link', { url: 'file:///C:/Windows/notepad.exe' }).then(() => false, () => true)`,
  );
  result.monthNav = await cdp.evaluate(`document.querySelector('.month-label')?.textContent ?? null`);

  const png = await cdp.send('Page.captureScreenshot', { format: 'png' });
  if (png.result?.data) {
    writeFileSync(shot, Buffer.from(png.result.data, 'base64'));
    result.screenshot = shot;
  }
  cdp.ws.close();
  app.kill();
  await wait(1500);

  // 重启，确认数据还在
  app = launch();
  cdp = await connect();
  result.persistedAfterRestart = await waitFor(
    cdp,
    `[...document.querySelectorAll('.node[data-node-id]')].some((t) => t.textContent.trim() === '桌面版测试节点')`,
  );

  // 关窗口前没按回车：正在改的标题也要存下来（关闭会等保存写完）
  result.editBeforeClose = await cdp.evaluate(`(async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const st = window.__TAURI_INTERNALS__;
    const node = [...document.querySelectorAll('.node[data-node-id]')].find((n) => n.textContent.trim() === '桌面版测试节点');
    const r = node.getBoundingClientRect();
    node.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: r.left + 40, clientY: r.top + 10, button: 0, buttons: 1, pointerId: 1 }));
    document.querySelector('.canvas').dispatchEvent(new PointerEvent('pointerup', { bubbles: true, clientX: r.left + 40, clientY: r.top + 10, button: 0, buttons: 0, pointerId: 1 }));
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    await wait(150);
    const ta = document.querySelector('.node textarea');
    if (!ta) return 'no editor';
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(ta, '关窗前没按回车');
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    await wait(50);
    st.invoke('plugin:window|close', { label: 'main' });
    return 'closing';
  })()`);
  const exited = await new Promise((res) => {
    const t = setTimeout(() => res(false), 8000);
    app.once('exit', () => {
      clearTimeout(t);
      res(true);
    });
  });
  result.closedItself = exited;
  cdp.ws.close();
  if (!exited) app.kill();
  await wait(1500);
  app = launch();
  cdp = await connect();
  result.editSavedOnClose = await waitFor(
    cdp,
    `[...document.querySelectorAll('.node[data-node-id]')].some((t) => t.textContent.trim() === '关窗前没按回车')`,
  );
  cdp.ws.close();
  app.kill();
  await wait(1500);

  // 数据换到的位置不在了（比如移动硬盘没插）：不闪退，显示原因，可以改回默认位置
  const blocker = join(dataDir, 'not-a-folder');
  writeFileSync(blocker, 'x');
  writeFileSync(join(dataDir, 'config.json'), JSON.stringify({ data_dir: join(blocker, 'data') }));
  app = launch();
  cdp = await connect();
  result.loadErrorShown = await waitFor(cdp, `document.querySelector('.fallback-title')?.textContent === '数据没有打开'`);
  result.loadErrorText = await cdp.evaluate(`document.querySelector('.fallback-error')?.textContent ?? null`);
  result.writeRefused = await cdp.evaluate(
    `window.__TAURI_INTERNALS__.invoke('db_apply', { changes: [{ id: 'z', before: null, after: { id: 'z' } }] }).then(() => false, () => true)`,
  );
  result.useDefaultWorks = await cdp.evaluate(`(async () => {
    const btn = [...document.querySelectorAll('.fallback-card button')].find((b) => b.textContent === '改用默认位置');
    if (!btn) return 'no button';
    btn.click();
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    for (let i = 0; i < 30; i++) {
      await wait(200);
      if ([...document.querySelectorAll('.node[data-node-id]')].some((t) => t.textContent.trim() === '关窗前没按回车')) return true;
    }
    return false;
  })()`);
  cdp.ws.close();
} catch (e) {
  result.error = String(e);
} finally {
  app.kill();
  await wait(1000);
  try {
    rmSync(dataDir, { recursive: true, force: true });
  } catch {
    /* 文件可能还被占用 */
  }
}

console.log(JSON.stringify(result, null, 2));
const ok = !result.error && result.persistedAfterRestart && result.editSavedOnClose && result.loadErrorShown && result.useDefaultWorks === true;
process.exit(ok ? 0 : 1);
