// 给真机 QA 用：用临时数据目录开一个测试实例（顶栏显示「测试数据」），塞一组示例数据，开着不关。
// 停掉这个脚本（Ctrl+C）时测试实例一起关掉。不碰正式数据。
//
// 用法：先 `npx tauri build --debug --no-bundle`，再 `node scripts/desktop-qa.mjs`

import { mkdtempSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { connect, launch, waitFor, freePort } from './cdp.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const exe = process.env.LIFELINE_EXE ?? join(root, 'src-tauri', 'target', 'debug', 'lifeline.exe');
const PORT = await freePort(9337);
const dataDir = mkdtempSync(join(tmpdir(), 'lifeline-qa-'));
if (!existsSync(exe)) {
  console.error('找不到 ' + exe);
  process.exit(1);
}

const key = (off) => {
  const d = new Date();
  d.setDate(d.getDate() + off);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
let seq = 0;
const node = (p) => {
  seq += 1;
  return { id: 'qa' + seq, title: '', type: 'text', status: 'todo', date: key(0), time: null, parentId: null, col: 0, side: 'below', order: seq, collapsed: false, repeat: null, seriesId: null, repeatChildren: 'ask', priority: 0, deadline: null, location: '', price: null, qty: null, links: [], tags: [], color: null, createdAt: 1, updatedAt: 1, completedAt: null, v: 2, reminders: [], note: '', attachments: [], store: '', estimate: null, ...p };
};
const nodes = [
  node({ date: key(-1), title: '昨天记的一笔：\n\n> 慢慢来，比较快。', side: 'above' }),
  node({ date: key(-1), title: '交房租', type: 'todo', status: 'done' }),
  node({ title: '周会\n带上周报', type: 'event', time: '10:00', location: '3 楼会议室', side: 'above', color: 'blue' }),
  node({ title: '## 想法\n- 阳台改成小花园\n- 周末去花市', side: 'above', col: 1 }),
  node({ id: 'buy', title: '买菜', type: 'shopping', color: 'green', tags: ['家里'] }),
  node({ title: '牛奶', type: 'shopping', parentId: 'buy', price: 6.5 }),
  node({ title: '电池 5 号', type: 'shopping', parentId: 'buy', price: 2.5, qty: 4 }),
  node({ title: '取快递\n菜鸟驿站，取件码 3-2-1108', type: 'todo', time: '15:00', priority: 2, col: 1, color: 'orange' }),
  node({ title: '倒垃圾', type: 'todo', time: '20:00', repeat: { freq: 'daily', interval: 1, anchor: key(0) } }),
  node({ date: key(2), title: '寄包裹', type: 'todo', deadline: key(3) }),
  node({ date: key(5), title: '看展\n记得提前约票', type: 'event', time: '14:00', location: '美术馆', side: 'above' }),
];

// 这个是给真机操作看的：照常显示在屏幕上
const app = launch(exe, dataDir, PORT, 'show');
const cdp = await connect(PORT);
await waitFor(cdp, `!!document.querySelector('.canvas .pill.today')`);
await cdp.evaluate(`window.__TAURI_INTERNALS__.invoke('db_apply', { changes: ${JSON.stringify(nodes.map((n) => ({ id: n.id, before: null, after: n })))} }).then(() => location.reload())`);
await waitFor(cdp, `document.querySelectorAll('.node[data-node-id]').length >= 8`, 15000);
cdp.ws.close();
console.log(JSON.stringify({ pid: app.pid, dataDir }));
// 一直开着，直到这个脚本被停掉（停掉时连同测试实例一起关）
const stop = () => {
  app.kill();
  process.exit(0);
};
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
setInterval(() => {}, 1 << 30);
