// 数据迁移测试，两件事：0.3 的数据格式升级；1.0 改名以前的数据库文件 lifelist.db 能接着用。
// 前一件：在临时目录里放一份 0.3 格式的数据（备忘、想法、进行中、放弃、备注、在哪买、耗时……），
// 启动程序，确认升级后内容一个不少、升级前单独备份了一份、修改历史里有升级记录，再开一次也不会重复升级。
// 全程用临时数据目录，不碰正式数据。
//
// 用法：先 `npx tauri build --debug --no-bundle`，再 `node scripts/desktop-migrate.mjs [截图路径]`

import { mkdtempSync, rmSync, existsSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { connect, launch, wait, waitFor, freePort } from './cdp.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const exe = process.env.LIFELINE_EXE ?? join(root, 'src-tauri', 'target', 'debug', 'lifeline.exe');
const shot = process.argv[2] ?? join(tmpdir(), 'lifeline-migrate.png');
const PORT = await freePort(9335);
const dataDir = mkdtempSync(join(tmpdir(), 'lifeline-migrate-'));

if (!existsSync(exe)) {
  console.error('找不到 ' + exe + '，先运行 npx tauri build --debug --no-bundle');
  process.exit(1);
}

const d = new Date();
const TODAY = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const base = { status: 'todo', date: TODAY, time: null, parentId: null, col: 0, side: 'below', order: 0, collapsed: false, reminders: [], repeat: null, seriesId: null, repeatChildren: 'ask', priority: 0, deadline: null, note: '', links: [], tags: [], attachments: [], qty: null, price: null, store: '', location: '', estimate: null, createdAt: 1, updatedAt: 1, completedAt: null };
// 0.3 的样子：没有 v、color 字段
const old = [
  { ...base, id: 'm1', order: 1, title: '一个想法', type: 'idea', note: '细节在这里\n第二行' },
  { ...base, id: 'm2', order: 2, title: '买菜', type: 'shopping', status: 'doing', store: '楼下超市', qty: 2, price: 3.5 },
  { ...base, id: 'm3', order: 3, title: '周会', type: 'event', time: '10:00', note: '带周报', location: '3楼', reminders: [10] },
  { ...base, id: 'm4', order: 4, title: '跑步', type: 'todo', status: 'dropped', estimate: 30, location: '公园' },
  { ...base, id: 'm5', order: 5, title: '备忘一下', type: 'memo', status: 'done', attachments: [{ id: 'a', name: 'x.png', path: 'a-x.png', size: 3, kind: 'image' }] },
];

const result = {};
let app = launch(exe, dataDir, PORT);
try {
  let cdp = await connect(PORT);
  await waitFor(cdp, `!!document.querySelector('.canvas .pill.today')`);
  await cdp.evaluate(`window.__TAURI_INTERNALS__.invoke('db_apply', { changes: ${JSON.stringify(old.map((n) => ({ id: n.id, before: null, after: n })))} })`);
  cdp.ws.close();
  app.kill();
  await wait(1500);

  // 重开：读到旧格式就迁移
  app = launch(exe, dataDir, PORT);
  cdp = await connect(PORT);
  await waitFor(cdp, `document.querySelectorAll('.node[data-node-id]').length >= 5`, 15000);
  await wait(1500);
  result.toast = await cdp.evaluate(`document.querySelector('.toast')?.textContent ?? null`);
  const rows = await cdp.evaluate(`window.__TAURI_INTERNALS__.invoke('db_load').then((r) => r.map((x) => JSON.parse(x)))`);
  const by = Object.fromEntries(rows.map((r) => [r.id, r]));
  result.allV2 = rows.every((r) => r.v === 2);
  result.m1 = `${by.m1.type} | ${JSON.stringify(by.m1.title)}`;
  result.m2 = `${by.m2.status} | ${JSON.stringify(by.m2.title)} | ¥${by.m2.price}×${by.m2.qty}`;
  result.m3 = `${JSON.stringify(by.m3.title)} | ${by.m3.location} | reminders=${JSON.stringify(by.m3.reminders)}`;
  result.m4 = `${by.m4.status} | ${JSON.stringify(by.m4.title)}`;
  result.m5 = `${by.m5.type} | attachments=${by.m5.attachments.length}`;
  const backups = readdirSync(join(dataDir, 'backups'));
  result.beforeBackup = backups.filter((n) => n.startsWith('before-0.4-'));
  result.history = await cdp.evaluate(`window.__TAURI_INTERNALS__.invoke('node_history', { id: 'm1', limit: 10 }).then((h) => h.map((x) => x.kind).join(','))`);
  const png = await cdp.send('Page.captureScreenshot', { format: 'png' });
  if (png.result?.data) {
    writeFileSync(shot, Buffer.from(png.result.data, 'base64'));
    result.screenshot = shot;
  }
  cdp.ws.close();
  app.kill();
  await wait(1500);

  // 再开一次：不会再迁移、不会再备份
  app = launch(exe, dataDir, PORT);
  cdp = await connect(PORT);
  await waitFor(cdp, `document.querySelectorAll('.node[data-node-id]').length >= 5`, 15000);
  await wait(1000);
  const rows2 = await cdp.evaluate(`window.__TAURI_INTERNALS__.invoke('db_load').then((r) => r.map((x) => JSON.parse(x)))`);
  result.notMigratedTwice = rows2.find((r) => r.id === 'm1').title === by.m1.title;
  result.backupsAfterSecondOpen = readdirSync(join(dataDir, 'backups')).filter((n) => n.startsWith('before-')).length;
  cdp.ws.close();
  app.kill();
  await wait(1500);

  // 数据库还叫旧名字（连同没并回去的 -wal）：打开时拷成新名字接着用，旧的留着
  for (const x of ['', '-wal', '-shm']) if (existsSync(join(dataDir, 'lifeline.db' + x))) renameSync(join(dataDir, 'lifeline.db' + x), join(dataDir, 'lifelist.db' + x));
  app = launch(exe, dataDir, PORT);
  cdp = await connect(PORT);
  await waitFor(cdp, `document.querySelectorAll('.node[data-node-id]').length >= 5`, 15000);
  const rows3 = await cdp.evaluate(`window.__TAURI_INTERNALS__.invoke('db_load').then((r) => r.map((x) => JSON.parse(x)))`);
  result.oldName = rows3.length === rows2.length && existsSync(join(dataDir, 'lifeline.db')) && existsSync(join(dataDir, 'lifelist.db'));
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
const ok = !result.error && result.allV2 && result.beforeBackup?.length === 1 && result.notMigratedTwice && result.backupsAfterSecondOpen === 1 && result.oldName;
process.exit(ok ? 0 : 1);
