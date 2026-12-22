// LifeLine 自动 QA：逐项用真实输入（CDP Input.*，和真鼠标键盘走同一条路）操作正式版测试窗口，
// 读数据库和界面核对。每项开跑前把数据重置成同一套种子数据。用临时数据目录，不碰正式数据；
// 不动系统剪贴板（复制粘贴用模拟的剪贴板事件）。最后正常关窗口，查 -wal 有没有并回主库。
// 测不到的：真键盘的浏览器快捷键（F5 等，CDP 的按键不走那条路）、真的中文输入法、到点通知、单实例和记窗口位置。
//
// 用法：先 `npx tauri build`，再 `node scripts/desktop-qa-suite.mjs [只跑这些编号，逗号分隔，比如 A20,B9]`
//   跑全套用 `node scripts/desktop-qa-suite.mjs all`：分成 6 份，6 个窗口一起跑，比一个一个跑快得多
//   只跑其中一份：`node scripts/desktop-qa-suite.mjs 2/6`
//   窗口都开在屏幕外面，不打扰正在用电脑的人；想看着它跑就设 LIFELINE_TEST_WINDOW=show
//   设 LIFELINE_EXE 可以测别的 exe
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const src = join(dirname(fileURLToPath(import.meta.url)), '..');
const arg = process.argv[2] ?? '';

// 全套：分成几份，每份一个进程、一个窗口、一份自己的临时数据，互不影响。
// 大部分时间在等动画，不占多少 CPU；机器慢就用 QA_PARTS 调小
if (arg === 'all') {
  const { spawn } = await import('node:child_process');
  const N = Number(process.env.QA_PARTS) || 6;
  const outs = await Promise.all(
    Array.from({ length: N }, (_, i) =>
      new Promise((res) => {
        let out = '';
        const p = spawn(process.execPath, [fileURLToPath(import.meta.url), `${i + 1}/${N}`], { env: process.env });
        p.stdout.on('data', (d) => (out += d));
        p.stderr.on('data', (d) => (out += d));
        p.on('exit', (code) => res({ out, code }));
      }),
    ),
  );
  const lines = outs.flatMap((o) => o.out.split('\n'));
  const pass = lines.filter((l) => l.startsWith('✓')).length;
  const fail = lines.filter((l) => l.startsWith('✗'));
  for (const l of lines) if (/^[✓✗]|QA 中断/.test(l)) console.log(l);
  // 有一份中途断了（没打出合计）也算没过，不能只看打出来的那些
  const broken = outs.filter((o) => !/共 \d+ 组/.test(o.out) || /QA 中断/.test(o.out)).length;
  console.log(`\n共 ${pass + fail.length} 组，通过 ${pass}，不通过 ${fail.length}${broken ? `，中途断掉 ${broken} 份` : ''}`);
  process.exit(fail.length || broken ? 1 : 0);
}

const part = /^(\d+)\/(\d+)$/.exec(arg);
const only = arg && !part ? new Set(arg.split(',')) : null;
const { connect, launch, waitFor, wait, freePort } = await import(pathToFileURL(join(src, 'scripts', 'cdp.mjs')).href);
const exe = process.env.LIFELINE_EXE ?? join(src, 'src-tauri', 'target', 'release', 'lifeline.exe');
// 每份从不同的端口找起：同时开跑的两个进程找到同一个端口，就会连到同一个窗口上互相捣乱
const PORT = await freePort(part ? 9370 + Number(part[1]) * 20 : 9600 + (process.pid % 300));
const dataDir = mkdtempSync(join(tmpdir(), 'lifeline-qa-'));

const day = (off) => {
  const d = new Date();
  d.setDate(d.getDate() + off);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const T = day(0);
const md = (s) => `${Number(s.slice(5, 7))}/${Number(s.slice(8, 10))}`;
const node = (p) => ({ title: '', type: 'text', status: 'todo', date: T, time: null, parentId: null, col: 0, side: 'below', order: 0, collapsed: false, repeat: null, seriesId: null, repeatChildren: 'ask', priority: 0, deadline: null, location: '', price: null, qty: null, links: [], tags: [], color: null, createdAt: 1, updatedAt: 1, completedAt: null, v: 2, reminders: [], note: '', attachments: [], store: '', estimate: null, ...p });
const SEED = [
  node({ id: 'A', title: '节点A', order: 1 }),
  node({ id: 'A1', title: '子A1', parentId: 'A', order: 1 }),
  node({ id: 'B', title: '待办B', type: 'todo', order: 2 }),
  node({ id: 'C', title: '购物C', type: 'shopping', order: 3, price: 6.5, qty: 1 }),
  node({ id: 'D', title: '日程D', type: 'event', side: 'above', order: 1, time: '23:59', location: '3楼' }),
  node({ id: 'F', title: '后天F', type: 'todo', date: day(2), order: 1 }),
  node({ id: 'O', title: '昨天O', type: 'todo', date: day(-1), order: 1 }),
  node({ id: 'U', title: '未定U', type: 'todo', date: null, order: 1 }),
];
const VISIBLE = 7;

const app = launch(exe, dataDir, PORT);
const results = [];
let cdp;
try {
  cdp = await connect(PORT);
  await waitFor(cdp, `!!document.querySelector('.canvas .pill.today')`);

  // ── 工具 ──
  const $ = (expr) => cdp.evaluate(expr);
  const json = async (expr) => {
    const v = await cdp.evaluate(/^await /.test(expr) ? `(async () => JSON.stringify(${expr}))()` : `JSON.stringify(${expr})`);
    return v === undefined ? undefined : JSON.parse(v);
  };
  const db = async () => {
    const rows = JSON.parse(await cdp.evaluate(`window.__TAURI_INTERNALS__.invoke('db_load').then((r) => JSON.stringify(r))`) ?? '[]');
    return Object.fromEntries(rows.map((s) => JSON.parse(s)).map((n) => [n.id, n]));
  };
  /** 等画面停稳：所有卡片的位置连着几次看都没变。机器忙的时候，刚打开的窗口要过一会儿才停 */
  let slowest = 0;
  const settle = async () => {
    const t0 = Date.now();
    let last = null;
    for (let same = 0; same < 4 && Date.now() - t0 < 8000; ) {
      const now = await $(`[...document.querySelectorAll('.node[data-node-id], .pill')].map((e) => { const r = e.getBoundingClientRect(); return Math.round(r.left) + ',' + Math.round(r.top); }).join(';')`);
      same = now === last ? same + 1 : 0;
      last = now;
      await wait(60);
    }
    slowest = Math.max(slowest, Date.now() - t0);
  };
  const reset = async (extra = []) => {
    const all = [...SEED, ...extra];
    await $(`(async () => {
      const inv = window.__TAURI_INTERNALS__.invoke;
      const rows = (await inv('db_load')).map((s) => JSON.parse(s));
      const del = rows.map((n) => ({ id: n.id, before: n, after: null }));
      const add = ${JSON.stringify(all)}.map((n) => ({ id: n.id, before: null, after: n }));
      await inv('db_apply', { changes: [...del, ...add] });
      location.reload();
    })()`);
    await wait(400);
    await waitFor(cdp, `document.querySelectorAll('.node[data-node-id]').length >= ${VISIBLE} && !!document.querySelector('.pill.today')`, 15000);
    await wait(250);
    await settle();
  };
  const R = (id) => json(`(() => { const e = document.querySelector('[data-node-id="${id}"]:not(.leaving)'); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height, cx: r.left + r.width / 2, cy: r.top + r.height / 2 }; })()`);
  const at = (r, fx = 0.3) => [r.x + Math.min(40, r.w * fx), r.cy];
  const vp = await json(`(() => { const r = document.querySelector('.canvas').getBoundingClientRect(); return { l: r.left, t: r.top, w: r.width, h: r.height }; })()`);
  const BLANK = [vp.l + 60, vp.t + vp.h - 60];
  const M = { alt: 1, ctrl: 2, shift: 8 };
  const mask = (b) => (b === 'right' ? 2 : b === 'middle' ? 4 : 1);
  const mouse = (type, x, y, o = {}) => cdp.send('Input.dispatchMouseEvent', { type, x, y, button: o.button ?? 'left', buttons: o.buttons ?? 0, clickCount: o.clickCount ?? 1, modifiers: o.modifiers ?? 0, deltaX: o.deltaX, deltaY: o.deltaY });
  const click = async (x, y, o = {}) => {
    await mouse('mouseMoved', x, y, { modifiers: o.modifiers });
    await mouse('mousePressed', x, y, { ...o, buttons: mask(o.button) });
    await mouse('mouseReleased', x, y, { ...o, buttons: 0 });
    await wait(o.after ?? 250);
  };
  const dbl = async (x, y) => {
    await click(x, y, { after: 30 });
    await mouse('mousePressed', x, y, { clickCount: 2, buttons: 1 });
    await mouse('mouseReleased', x, y, { clickCount: 2 });
    await wait(350);
  };
  const drag = async (from, to, o = {}) => {
    const steps = o.steps ?? 10;
    await mouse('mouseMoved', ...from, { modifiers: o.modifiers });
    await mouse('mousePressed', ...from, { ...o, buttons: mask(o.button) });
    for (let i = 1; i <= steps; i++) {
      await mouse('mouseMoved', from[0] + ((to[0] - from[0]) * i) / steps, from[1] + ((to[1] - from[1]) * i) / steps, { ...(o.mid?.(i) ?? o), buttons: mask(o.button) });
      if (o.stepWait) await wait(o.stepWait);
    }
    if (o.hold) await wait(o.hold);
    const during = o.probe ? await o.probe() : undefined;
    await mouse('mouseReleased', ...to, { ...o, modifiers: o.upModifiers ?? o.modifiers, buttons: 0 });
    await wait(o.after ?? 450);
    return during;
  };
  const key = async (k, code, vk, mods = 0, text) => {
    await cdp.send('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', key: k, code, windowsVirtualKeyCode: vk, modifiers: mods, ...(text ? { text, unmodifiedText: text } : {}) });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk, modifiers: mods });
    await wait(180);
  };
  const K = {
    enter: (m = 0) => key('Enter', 'Enter', 13, m, '\r'),
    esc: () => key('Escape', 'Escape', 27),
    tab: (m = 0) => key('Tab', 'Tab', 9, m),
    space: () => key(' ', 'Space', 32, 0, ' '),
    f2: () => key('F2', 'F2', 113),
    f1: () => key('F1', 'F1', 112),
    del: () => key('Delete', 'Delete', 46),
    home: () => key('Home', 'Home', 36),
    end: (m = 0) => key('End', 'End', 35, m),
    tick: () => key('`', 'Backquote', 192, 0, '`'),
    digit: (n) => key(String(n), `Digit${n}`, 48 + n, 0, String(n)),
    arrow: (d) => key(`Arrow${d}`, `Arrow${d}`, { Left: 37, Up: 38, Right: 39, Down: 40 }[d]),
    ctrl: (ch, m = 0) => key(ch, `Key${ch.toUpperCase()}`, ch.toUpperCase().charCodeAt(0), M.ctrl | m),
  };
  const type = async (text) => {
    await cdp.send('Input.insertText', { text });
    await wait(150);
  };
  const editing = () => json(`(() => { const e = document.querySelector('.node.editing'); return e ? { id: e.dataset.nodeId, value: e.querySelector('textarea')?.value } : null; })()`);
  const selected = () => json(`[...document.querySelectorAll('.node.selected:not(.leaving)')].map((e) => e.dataset.nodeId).sort()`);
  const menu = () => json(`(() => { const m = document.querySelector('.ctxmenu'); return m ? [...m.querySelectorAll('.menu-item-btn')].map((b) => b.querySelector('.menu-text-line').textContent.trim()) : null; })()`);
  const toast = () => $(`document.querySelector('.toast .toast-text')?.textContent ?? null`);
  /** 画布的变换：.cam 管平移和临时放大缩小，.world 是按几倍画的；合起来写成一个，好比较、好取数 */
  const world = () => $(`(() => { const c = document.querySelector('.cam')?.style.transform ?? ''; const w = document.querySelector('.world')?.style.transform ?? ''; const z = (t) => Number(/scale\\(([\\d.e-]+)\\)/.exec(t)?.[1] ?? 1); return c.replace(/scale\\(.*/, '') + 'scale(' + (z(c) * z(w)).toFixed(4) + ')'; })()`);
  const focusField = () => $(`document.activeElement?.closest('[data-field]')?.dataset.field ?? document.activeElement?.dataset?.field ?? (document.activeElement?.className || document.activeElement?.tagName)`);
  const undoEnabled = () => $(`!document.querySelector('button[aria-label="撤销"]')?.disabled`);
  const live = () => $(`document.querySelectorAll('.node[data-node-id]:not(.leaving)').length`);
  const fire = (type, text) => json(`(() => { const dt = new DataTransfer(); ${text ? `dt.setData('text/plain', ${JSON.stringify(text)});` : ''} const e = new ClipboardEvent('${type}', { clipboardData: dt, bubbles: true, cancelable: true }); document.dispatchEvent(e); return { prevented: e.defaultPrevented, text: dt.getData('text/plain') }; })()`);

  // ── 用例 ──
  const cases = [];
  const c = (id, name, fn, extra) => cases.push({ id, name, fn, extra });

  c('A1', '左键点选中；Ctrl+点只是选中', async () => {
    await click(...at(await R('A')));
    const s1 = await selected();
    await click(...at(await R('B')), { modifiers: M.ctrl });
    const s2 = await selected();
    return [s1.join() === 'A' && s2.join() === 'B', { s1, s2 }];
  });
  c('A2', '双击节点进编辑', async () => {
    await dbl(...at(await R('A')));
    const e = await editing();
    return [e?.id === 'A', e];
  });
  c('A3', '双击空白新建文字节点并打字', async () => {
    const pill = await json(`(() => { const r = document.querySelector('.pill.today').getBoundingClientRect(); return [r.left + r.width / 2, r.top]; })()`);
    await dbl(pill[0], pill[1] - 150);
    const e = await editing();
    await type('新建的');
    await click(...BLANK);
    const n = Object.values(await db()).find((x) => x.title === '新建的');
    return [!!e && n?.type === 'text', { editing: e, saved: n?.title }];
  });
  c('A4', '左键拖节点到另一个节点下边缘：排到它后面', async () => {
    const b = await R('B');
    const c2 = await R('C');
    await drag(at(b), [c2.x + 30, c2.y + c2.h - 3]);
    const d = await db();
    return [d.B.order > d.C.order && d.B.parentId === null, { B: d.B.order, C: d.C.order, parent: d.B.parentId }];
  });
  c('A5', 'Ctrl+左键拖出新子项', async () => {
    const b = await R('B');
    await drag(at(b), [b.x + 80, b.y + b.h + 30], { modifiers: M.ctrl });
    const e = await editing();
    await type('新子项');
    await K.enter();
    const n = Object.values(await db()).find((x) => x.title === '新子项');
    return [n?.parentId === 'B' && n?.type === 'todo', { editing: e, parent: n?.parentId, type: n?.type }];
  });
  c('A6', 'Shift+左键拖节点到右边：换到下一天', async () => {
    const b = await R('B');
    const pill = await json(`(() => { const r = document.querySelector('.pill.today').getBoundingClientRect(); return [r.right, r.top]; })()`);
    const chip = await drag(at(b), [pill[0] + 140, b.cy], { modifiers: M.shift, probe: () => $(`document.querySelector('.hint-chip')?.textContent ?? null`) });
    const d = await db();
    return [d.B.date !== T, { date: d.B.date, chip, toast: await toast() }];
  });
  c('A7', 'Alt+左键拖复制（连子项）', async () => {
    const a = await R('A');
    const n0 = Object.keys(await db()).length;
    await drag(at(a), [a.x + 30, a.y + a.h * 3], { modifiers: M.alt });
    const n1 = Object.keys(await db()).length;
    return [n1 - n0 === 2, { added: n1 - n0, toast: await toast() }];
  });
  c('A8', '左键拖空白平移', async () => {
    const w0 = await world();
    await drag(BLANK, [BLANK[0] + 100, BLANK[1] - 50]);
    const w1 = await world();
    return [w0 !== w1 && (await selected()).length === 0, { w0, w1 }];
  });
  c('A9', '右键拖平移、不弹菜单', async () => {
    const w0 = await world();
    await drag(at(await R('A')), [BLANK[0], BLANK[1] - 40], { button: 'right' });
    return [w0 !== (await world()) && !(await menu()), { menu: await menu() }];
  });
  c('A10', '右键点节点：节点菜单', async () => {
    await click(...at(await R('B')), { button: 'right' });
    const m = await menu();
    return [!!m && m.some((x) => x.startsWith('删除')), m];
  });
  c('A11', '右键点空白：在这里新建、粘贴、回到今天', async () => {
    await click(...BLANK, { button: 'right' });
    const m = await menu();
    return [!!m && m.some((x) => x.startsWith('在这里新建')) && m.some((x) => x.startsWith('回到今天')), m];
  });
  c('A12', 'Shift+左键点：菜单', async () => {
    await click(...at(await R('A')), { modifiers: M.shift });
    const m1 = await menu();
    await K.esc();
    await click(...BLANK, { modifiers: M.shift });
    const m2 = await menu();
    return [!!m1 && !!m2, { node: !!m1, blank: !!m2 }];
  });
  c('A13', '滚轮上下滚', async () => {
    const w0 = await world();
    await mouse('mouseWheel', ...BLANK, { deltaX: 0, deltaY: 300 });
    await wait(500);
    const w1 = await world();
    return [w0 !== w1, { w0, w1 }];
  });
  c('A14', 'Shift+滚轮左右滚；Ctrl+滚轮缩放', async () => {
    const w0 = await world();
    await mouse('mouseWheel', ...BLANK, { deltaX: 0, deltaY: 300, modifiers: M.shift });
    await wait(500);
    const w1 = await world();
    await mouse('mouseWheel', ...BLANK, { deltaX: 0, deltaY: -300, modifiers: M.ctrl });
    await wait(500);
    const w2 = await world();
    const zoom = await $(`document.querySelector('button.tool.zoom')?.textContent`);
    return [w0 !== w1 && /scale/.test(w2) && zoom !== '100%', { w0, w1, w2, zoom }];
  });
  c('A15', '拖节点到画布边缘停住：自动滚动', async () => {
    const w0 = await world();
    await drag(at(await R('B')), [vp.l + vp.w - 10, vp.t + vp.h / 2], { hold: 800, after: 200, probe: () => world() });
    await K.esc();
    const w1 = await world();
    return [w0 !== w1, { w0, w1 }];
  });
  c('A16', '按住 Ctrl / Shift / Alt：鼠标旁出提示', async () => {
    const out = {};
    for (const [k, m] of [['ctrl', M.ctrl], ['shift', M.shift], ['alt', M.alt]]) {
      await mouse('mouseMoved', ...at(await R('A')), { modifiers: m });
      await wait(150);
      out[k] = await $(`document.querySelector('.hint-chip')?.textContent ?? null`);
    }
    await mouse('mouseMoved', ...BLANK);
    return [!!out.ctrl && !!out.shift && !!out.alt, out];
  });
  c('A17', 'Shift+左键拖空白框选；+Ctrl 加选', async () => {
    const a = await R('A');
    const b = await R('B');
    await drag([a.x - 16, a.y - 6], [b.x + b.w + 10, b.cy], { modifiers: M.shift });
    const s1 = await selected();
    const cc = await R('C');
    await drag([cc.x - 16, cc.y - 4], [cc.x + cc.w + 10, cc.y + cc.h + 4], { modifiers: M.shift | M.ctrl });
    const s2 = await selected();
    return [s1.includes('A') && s1.includes('B') && s2.includes('C') && s2.includes('A'), { s1, s2 }];
  });
  c('A18', 'Shift+右键点节点加选、再点取消', async () => {
    await click(...at(await R('A')));
    await click(...at(await R('B')), { button: 'right', modifiers: M.shift });
    const s1 = await selected();
    await click(...at(await R('B')), { button: 'right', modifiers: M.shift });
    const s2 = await selected();
    return [s1.join() === 'A,B' && s2.join() === 'A' && !(await menu()), { s1, s2 }];
  });
  c('A19', 'Ctrl 拖出新子项半路松开 Ctrl：变回移动', async () => {
    const b = await R('B');
    const probe = await drag(at(b), [b.x + 60, b.y + b.h * 2.2], { modifiers: M.ctrl, mid: (i) => ({ modifiers: i < 5 ? M.ctrl : 0 }), upModifiers: 0, probe: () => json(`({ fresh: !!document.querySelector('.node.ghost.fresh'), lifted: !!document.querySelector('[data-node-id="B"].lifted') })`) });
    await K.esc();
    return [probe && !probe.fresh && probe.lifted, probe];
  });
  c('A20', '拖到节点中间：出小节点，挪过去不闪，松手放进', async () => {
    const b = await R('B');
    const a = await R('A');
    const seen = new Set();
    await mouse('mouseMoved', ...at(b));
    await mouse('mousePressed', ...at(b), { buttons: 1 });
    for (let i = 1; i <= 8; i++) await mouse('mouseMoved', at(b)[0] + ((a.x + 40 - at(b)[0]) * i) / 8, b.cy + ((a.cy - b.cy) * i) / 8, { buttons: 1 });
    await wait(450);
    const mini = await R('__none__');
    const m = await json(`(() => { const e = document.querySelector('.mini-node'); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left + 12, y: r.top + r.height / 2, t: e.textContent }; })()`);
    if (m) {
      for (let i = 1; i <= 8; i++) {
        await mouse('mouseMoved', a.x + 40 + ((m.x - a.x - 40) * i) / 8, a.cy + ((m.y - a.cy) * i) / 8, { buttons: 1 });
        await wait(40);
        seen.add(await $(`document.querySelector('.node.drop-parent')?.dataset.nodeId ?? null`));
      }
    }
    await mouse('mouseReleased', ...(m ? [m.x, m.y] : [a.x + 40, a.cy]), { buttons: 0 });
    await wait(450);
    const d = await db();
    return [!!m && d.B.parentId === 'A' && [...seen].join() === 'A' && d.B.order > d.A1.order, { mini: m?.t, seen: [...seen], parent: d.B.parentId, mini0: mini }];
  });
  c('A21', '停在卡片边缘：不出小节点，是插入线', async () => {
    const b = await R('B');
    const cc = await R('C');
    const probe = await drag(at(b), [cc.x + 30, cc.y + 2], { hold: 400, probe: () => json(`({ mini: !!document.querySelector('.mini-node'), line: !!document.querySelector('.drop-line') })`) });
    const d = await db();
    return [probe && !probe.mini && probe.line && d.B.parentId === null, { probe, parent: d.B.parentId }];
  });
  c('A22', '一路拖过几个节点：不提前出小节点', async () => {
    const d0 = await R('D');
    const cc = await R('C');
    const minis = new Set();
    await mouse('mouseMoved', ...at(cc));
    await mouse('mousePressed', ...at(cc), { buttons: 1 });
    for (let i = 1; i <= 14; i++) {
      await mouse('mouseMoved', at(cc)[0], cc.cy + ((d0.cy - cc.cy) * i) / 14, { buttons: 1 });
      await wait(25);
      if (await $(`!!document.querySelector('.mini-node')`)) minis.add(i);
    }
    await K.esc();
    await mouse('mouseReleased', at(cc)[0], d0.cy, { buttons: 0 });
    await wait(300);
    return [minis.size === 0, { stepsWithMini: [...minis] }];
  });
  c('A23', 'Shift+右键拖：平移', async () => {
    const w0 = await world();
    await drag(BLANK, [BLANK[0] + 80, BLANK[1] - 40], { button: 'right', modifiers: M.shift });
    return [w0 !== (await world()) && (await selected()).length === 0 && !(await menu()), {}];
  });

  c('A24', 'Shift+左键框选拖到画布边缘：自动滚动，起点跟着内容走', async () => {
    const a = await R('A');
    const b = await R('B');
    const w0 = await world();
    const t0 = Date.now();
    const probe = await drag([a.x - 16, a.y - 6], [vp.l + vp.w - 6, b.cy], { modifiers: M.shift, hold: 1000, probe: async () => ({ w: await world(), bar: await $(`document.querySelector('.selbar')?.textContent ?? null`), ms: Date.now() - t0 }) });
    // 滚出视口的节点不画，回到今天再看选中了谁
    await K.home();
    await wait(700);
    const sel = await selected();
    // 滚了多远：按时间算速度，停 1 秒左右应该在 2000 像素以内（以前每帧固定 18 像素，高刷新率的屏幕上 1 秒能滚 3000）
    const dx = (() => { const m0 = /translate3d\(([-\d.]+)px/.exec(w0); const m1 = /translate3d\(([-\d.]+)px/.exec(probe.w); return m0 && m1 ? Math.round(Number(m0[1]) - Number(m1[1])) : null; })();
    return [probe.w !== w0 && sel.includes('A') && sel.includes('B') && dx !== null && dx > 0 && dx < 2000, { scrolledPx: dx, bar: probe.bar, sel }];
  });
  c('A25', '拖动排完顺序：提示「已移动」带撤销，点了回到原位', async () => {
    const b = await R('B');
    const c2 = await R('C');
    const o0 = (await db()).B.order;
    await drag(at(b), [c2.x + 30, c2.y + c2.h - 3]);
    const t = await toast();
    const btn = await $(`document.querySelector('.toast-action')?.textContent ?? null`);
    const o1 = (await db()).B.order;
    const r = await json(`(() => { const e = document.querySelector('.toast-action'); if (!e) return null; const q = e.getBoundingClientRect(); return [q.left + q.width / 2, q.top + q.height / 2]; })()`);
    if (r) await click(...r);
    await wait(300);
    const o2 = (await db()).B.order;
    return [t === '已移动' && btn === '撤销' && o1 !== o0 && o2 === o0, { toast: t, btn, moved: o1 !== o0, back: o2 === o0 }];
  });

  c('M1', '右键菜单「改到明天」：带撤销', async () => {
    await click(...at(await R('B')), { button: 'right' });
    const m = await menu();
    await $(`[...document.querySelectorAll('.ctxmenu button')].find((b) => b.textContent.startsWith('改到明天'))?.click()`);
    await wait(300);
    const d = (await db()).B.date;
    const btn = await $(`document.querySelector('.toast-action')?.textContent ?? null`);
    return [!!m && m.some((x) => x.startsWith('选日期')) && d === day(1) && btn === '撤销', { menu: m, date: d, btn }];
  });
  c('M2', '右键菜单「选日期…」：快填直接停在日期上', async () => {
    await click(...at(await R('B')), { button: 'right' });
    await $(`[...document.querySelectorAll('.ctxmenu button')].find((b) => b.textContent.startsWith('选日期'))?.click()`);
    await wait(350);
    const f = await focusField();
    await type('后天');
    await K.enter();
    await wait(300);
    return [f === 'date' && (await db()).B.date === day(2), { focus: f, date: (await db()).B.date }];
  });
  c('K1', 'Alt+→ 推后一天、Alt+← 提前一天（可以连按）', async () => {
    await click(...at(await R('B')));
    await key('ArrowRight', 'ArrowRight', 39, M.alt);
    await key('ArrowRight', 'ArrowRight', 39, M.alt);
    await wait(300);
    const d1 = (await db()).B.date;
    await key('ArrowLeft', 'ArrowLeft', 37, M.alt);
    await wait(300);
    const d2 = (await db()).B.date;
    return [d1 === day(2) && d2 === day(1), { d1, d2, toast: await toast(), sel: await selected() }];
  });
  c('J1', '跳到一个还没有事的日子：显示那天的空框，双击就能加', async () => {
    const off = day(5).slice(0, 7) === T.slice(0, 7) ? 5 : -5;
    const target = day(off);
    await $(`document.querySelector('.month-label')?.click()`);
    await wait(300);
    await $(`[...document.querySelectorAll('.cal-day')].find((b) => b.textContent === '${Number(day(off).slice(8))}')?.click()`);
    await wait(1000);
    const t = await toast();
    const pill = await json(`(() => { const p = [...document.querySelectorAll('.pill')].find((x) => x.textContent.includes('${md(target)}')); if (!p) return null; const r = p.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    if (!pill) return [false, { toast: t, target }];
    await dbl(pill.x, pill.y + 50);
    await type('那天的事');
    await K.enter();
    await wait(300);
    const n = Object.values(await db()).find((x) => x.title === '那天的事');
    return [n?.date === target, { toast: t, date: n?.date, target }];
  });
  c('U1', '从未定面板拖到今天的框里：排到今天', async () => {
    const u = await json(`(() => { const e = [...document.querySelectorAll('.u-row')].find((x) => x.textContent.includes('未定U')); if (!e) return null; const r = e.getBoundingClientRect(); return [r.left + 60, r.top + r.height / 2]; })()`);
    const b = await R('B');
    const probe = await drag(u, [b.x + 40, b.y + b.h + 4], { probe: () => json(`({ ghost: !!document.querySelector('.node.ghost'), chip: document.querySelector('.hint-chip, .drag-chip')?.textContent ?? null })`) });
    const d = (await db()).U;
    return [d.date === T && probe.ghost, { probe, date: d.date, toast: await toast() }];
  });
  c('U2', '把时间轴上的节点拖进未定面板：移到未定，带撤销', async () => {
    const panel = await json(`(() => { const r = document.querySelector('.panel').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`);
    const probe = await drag(at(await R('B')), panel, { probe: () => json(`({ dropping: !!document.querySelector('.panel.dropping'), chip: document.querySelector('.hint-chip, .drag-chip')?.textContent ?? null })`) });
    const d = (await db()).B;
    const btn = await $(`document.querySelector('.toast-action')?.textContent ?? null`);
    const inPanel = await $(`[...document.querySelectorAll('.u-row')].some((x) => x.textContent.includes('待办B'))`);
    return [probe.dropping && d.date === null && inPanel && btn === '撤销', { probe, date: d.date, inPanel, btn }];
  });
  c('U3', '未定面板里点一下：还是打开属性', async () => {
    const u = await json(`(() => { const e = [...document.querySelectorAll('.u-row')].find((x) => x.textContent.includes('未定U')); const r = e.getBoundingClientRect(); return [r.left + 60, r.top + r.height / 2]; })()`);
    await click(...u);
    await wait(200);
    return [await $(`!!document.querySelector('.popover')`), { u }];
  });

  c('U4', '未定的事很多：面板在里面滚动，不盖到主干下面；输入框还看得见', async () => {
    const info = await json(`(() => { const p = document.querySelector('.panel').getBoundingClientRect(); const l = document.querySelector('.panel-list'); const i = document.querySelector('.panel-input').getBoundingClientRect(); const t = document.querySelector('.pill.today').getBoundingClientRect(); return { bottom: p.bottom, trunk: t.top, scrolls: l.scrollHeight > l.clientHeight + 10, input: i.bottom <= p.bottom && i.height > 20 }; })()`);
    return [info.bottom <= info.trunk && info.scrolls && info.input, info];
  }, Array.from({ length: 30 }, (_, i) => node({ id: 'W' + i, title: '没定哪天的事 ' + i, date: null, order: 10 + i })));

  // ── 搜索（0.4.12） ──
  const LIFA = [
    node({ id: 'S0', title: '预约理发', date: T, order: 4 }),
    node({ id: 'S1', title: '理发', date: day(-10), order: 1 }),
    node({ id: 'S2', title: '理发', date: day(-40), order: 1 }),
    node({ id: 'S3', title: '理发店办卡', date: null, order: 2 }),
  ];
  const sOpen = () => $(`!!document.querySelector('.search-pop')`);
  const sFocused = () => $(`document.activeElement === document.querySelector('.search-pop input')`);
  const sRows = () => json(`[...document.querySelectorAll('.s-row')].map((r) => ({ t: r.querySelector('.s-title')?.textContent, d: r.querySelector('.s-detail')?.textContent ?? null, date: r.querySelector('.s-date')?.textContent, on: r.classList.contains('active') }))`);
  const sCount = () => $(`document.querySelector('.search-count')?.textContent ?? null`);
  const inView = (id) => json(`(() => { const e = document.querySelector('.node[data-node-id="${id}"]:not(.leaving)'); const c = document.querySelector('.canvas').getBoundingClientRect(); if (!e) return false; const r = e.getBoundingClientRect(); return r.left >= c.left && r.right <= c.right && r.top >= c.top && r.bottom <= c.bottom; })()`);
  /** 把画布往右边（以后）拖远：过去的节点都出了视口 */
  const panFar = async () => {
    const from = [vp.l + vp.w - 60, vp.t + vp.h - 40];
    for (let i = 0; i < 3; i++) await drag(from, [vp.l + 60, from[1]], { steps: 6, after: 250 });
    await wait(300);
  };

  c('S1', 'Ctrl+F 打开搜索框；打字列出结果（日期从新到旧，未定最后），画布上没匹配的变淡', async () => {
    await K.ctrl('f');
    await wait(200);
    const focused = await sFocused();
    await type('理发');
    await wait(250);
    const rows = await sRows();
    const count = await sCount();
    const dim = await json(`({ B: !!document.querySelector('.node[data-node-id="B"].dimmed'), S0: !!document.querySelector('.node[data-node-id="S0"].dimmed'), ring: document.querySelector('.node.peek')?.dataset.nodeId ?? null })`);
    await K.esc();
    await wait(250);
    const after = await json(`({ open: !!document.querySelector('.search-pop'), dimmed: document.querySelectorAll('.node.dimmed').length })`);
    const order = rows.map((r) => r.date);
    const ok = focused && count === '4 条' && rows.length === 4 && order[0] === '今天' && order[3] === '未定' && rows[1].t === '理发' && rows[0].on && dim.ring === 'S0' && dim.B && !dim.S0 && !after.open && after.dimmed === 0;
    return [ok, { focused, count, rows, dim, after }];
  }, LIFA);
  c('S2', '↓ 选下一条：画布滑过去描一圈；Esc 关掉回到原来的位置', async () => {
    await panFar();
    const w0 = await world();
    await K.ctrl('f');
    await type('理发');
    await wait(200);
    await K.arrow('Down');
    await wait(450);
    const active = (await sRows()).findIndex((r) => r.on);
    const peek = await $(`document.querySelector('.node.peek')?.dataset.nodeId ?? null`);
    const seen = await inView('S1');
    await K.esc();
    await wait(500);
    const w1 = await world();
    return [active === 1 && peek === 'S1' && seen && !(await sOpen()) && w1 === w0, { active, peek, seen, w0, w1 }];
  }, LIFA);
  c('S3', '回车跳过去：选中、放到视口中间、闪一下，搜索框关掉', async () => {
    await panFar();
    await K.ctrl('f');
    await type('理发');
    await wait(200);
    await K.arrow('Down');
    await K.enter();
    await wait(320);
    const flash = await $(`document.querySelector('.node.flash')?.dataset.nodeId ?? null`);
    await wait(400);
    const r = await R('S1');
    const sel = await selected();
    const centered = !!r && Math.abs(r.cx - (vp.l + vp.w / 2)) < 24 && Math.abs(r.cy - (vp.t + vp.h / 2)) < 24;
    return [!(await sOpen()) && sel.join() === 'S1' && centered && flash === 'S1', { sel, r, flash, vp }];
  }, LIFA);
  c('S4', '结果在收起的父节点里：描父节点；回车先展开再选中它', async () => {
    await K.ctrl('f');
    await type('西红柿');
    await wait(200);
    await K.arrow('Down');
    await wait(400);
    const peek = await $(`document.querySelector('.node.peek')?.dataset.nodeId ?? null`);
    await K.enter();
    await wait(700);
    const d = await db();
    const sel = await selected();
    return [peek === 'P' && d.P.collapsed === false && sel.join() === 'PK' && (await inView('PK')), { peek, collapsed: d.P.collapsed, sel }];
  }, [node({ id: 'P', title: '周末', date: day(-5), collapsed: true }), node({ id: 'PK', title: '买西红柿', parentId: 'P', date: day(-5) })]);
  c('S5', '未定的结果：回车展开未定面板、选中那一条', async () => {
    await $(`document.querySelector('[aria-label="收起未定面板"]')?.click()`);
    await wait(250);
    const pill = await $(`!!document.querySelector('.panel-pill')`);
    await K.ctrl('f');
    await type('未定U');
    await wait(200);
    await K.enter();
    await wait(350);
    const row = await json(`(() => { const r = document.querySelector('.u-row.selected'); return r ? { t: r.textContent, flash: r.classList.contains('flash') } : null; })()`);
    return [pill && (await $(`!!document.querySelector('.panel')`)) && !!row && row.t.includes('未定U') && row.flash, { pill, row }];
  });
  c('S6', '# 只找标签；地点、后面几行也搜得到，结果里显示在哪找到的', async () => {
    await K.ctrl('f');
    await type('#运动');
    await wait(200);
    const tag = await sRows();
    await K.ctrl('a');
    await type('3楼');
    await wait(200);
    const place = await sRows();
    await K.ctrl('a');
    await type('拉伸');
    await wait(200);
    const body = await sRows();
    await K.esc();
    const ok = tag.length === 1 && tag[0].t === '跑步' && tag[0].d === '#运动' && place.length === 1 && place[0].t === '日程D' && place[0].d === '3楼' && body.length === 1 && body[0].t === '晨练' && body[0].d === '先跑步再拉伸';
    return [ok, { tag, place, body }];
  }, [node({ id: 'T1', title: '跑步', tags: ['运动'], date: day(-3) }), node({ id: 'T2', title: '晨练\n先跑步再拉伸', date: day(-6) })]);
  c('S7', '在搜索框里按 Delete、Ctrl+A、空格：不会动到画布上选中的节点', async () => {
    await click(...at(await R('B')));
    await K.ctrl('f');
    await type('abc');
    await K.del();
    await K.space();
    await K.ctrl('a');
    await key('Backspace', 'Backspace', 8);
    await wait(200);
    const v = await $(`document.querySelector('.search-pop input')?.value`);
    await K.esc();
    await wait(200);
    const d = await db();
    return [!!d.B && d.B.status === 'todo' && v === '' && (await selected()).join() === 'B', { v, B: !!d.B, status: d.B?.status, sel: await selected() }];
  });
  c('S8', '中文输入法还在拼（li\'fa）就按拼音出结果、回车不跳；选好字照样搜', async () => {
    await K.ctrl('f');
    // 输入法一个字母一个字母地拼，中间会自己加隔音符号
    for (const t of ['l', 'li', "li'f", "li'fa"]) {
      await cdp.send('Input.imeSetComposition', { text: t, selectionStart: t.length, selectionEnd: t.length });
      await wait(120);
    }
    await wait(150);
    const during = (await sRows()).length;
    const value = await $(`document.querySelector('.search-pop input').value`);
    await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Process', code: 'Enter', windowsVirtualKeyCode: 229 });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
    await wait(200);
    const still = await sOpen();
    await cdp.send('Input.insertText', { text: '理发' });
    await wait(250);
    const rows = await sRows();
    await K.esc();
    // 有的输入法在拼音中间加的是空格；前面已经选好的字不动
    await K.ctrl('f');
    await type('预约');
    await cdp.send('Input.imeSetComposition', { text: 'li fa', selectionStart: 5, selectionEnd: 5 });
    await wait(250);
    const spaced = (await sRows()).map((r) => r.t);
    await cdp.send('Input.insertText', { text: '理发' });
    await K.esc();
    return [during === 4 && value === "li'fa" && still && rows.length === 4 && spaced.join() === '预约理发', { during, value, still, rows: rows.length, spaced }];
  }, LIFA);
  c('S9', '点顶栏的放大镜打开；没找到有提示；点一条结果跳过去', async () => {
    await $(`document.querySelector('.search-btn')?.click()`);
    await wait(250);
    const focused = await sFocused();
    await type('zzz');
    await wait(200);
    const empty = await $(`document.querySelector('.search-empty')?.textContent ?? null`);
    await K.ctrl('a');
    await type('日程');
    await wait(200);
    const row = await json(`(() => { const r = document.querySelector('.s-row'); if (!r) return null; const b = r.getBoundingClientRect(); return [b.left + 60, b.top + b.height / 2]; })()`);
    if (row) await click(...row);
    await wait(700);
    return [focused && empty === '没有找到「zzz」' && !(await sOpen()) && (await selected()).join() === 'D', { focused, empty, sel: await selected() }];
  });
  c('S10', '正在编辑时按 Ctrl+F：写的字先保存，搜索框打开', async () => {
    await dbl(...at(await R('A')));
    await K.end(M.ctrl);
    await type('改');
    await K.ctrl('f');
    await wait(250);
    const d = await db();
    return [(await sOpen()) && (await sFocused()) && !(await editing()) && d.A.title === '节点A改', { title: d.A.title }];
  });

  c('S11', '快填、未定输入框里打到一半按 Ctrl+F：打的先保存，搜索框打开', async () => {
    await click(...at(await R('B')));
    await K.tick();
    await wait(300);
    for (let i = 0; i < 12 && (await focusField()) !== 'date'; i++) await K.tab();
    const f = await focusField();
    await K.ctrl('a');
    await type('明天');
    await K.ctrl('f');
    await wait(350);
    const open1 = (await sOpen()) && (await sFocused());
    const date = (await db()).B.date;
    await K.esc();
    await wait(200);
    await $(`document.querySelector('.panel-input')?.focus()`);
    await type('临时想到的事');
    await K.ctrl('f');
    await wait(350);
    const open2 = (await sOpen()) && (await sFocused());
    const added = Object.values(await db()).some((n) => n.title === '临时想到的事' && n.date === null);
    return [f === 'date' && open1 && date === day(1) && open2 && added, { f, open1, date, open2, added }];
  });

  c('S12', '有以后的也有以前的：一开始停在上一次，回车跳到它；↑ 是以后的', async () => {
    await K.ctrl('f');
    await type('理发');
    await wait(250);
    const rows = await sRows();
    const on = rows.findIndex((r) => r.on);
    await K.arrow('Up');
    await wait(400);
    const up = (await sRows()).findIndex((r) => r.on);
    await K.arrow('Down');
    await K.enter();
    await wait(700);
    return [rows.length === 3 && on === 1 && up === 0 && (await selected()).join() === 'S1', { rows, on, up, sel: await selected() }];
  }, [node({ id: 'S1', title: '理发', date: day(-10) }), node({ id: 'S2', title: '理发', date: day(-40) }), node({ id: 'S9', title: '理发', date: day(30) })]);
  c('S13', '结果超过 100 条：停在今天那条、看得见，上面写着更晚的还有几条', async () => {
    await K.ctrl('f');
    await type('每天吃药');
    await wait(400);
    const r = await json(`(() => { const l = document.querySelector('.search-list'); const a = document.querySelector('.s-row.active'); const lr = l.getBoundingClientRect(); const ar = a.getBoundingClientRect(); return { count: document.querySelector('.search-count').textContent, rows: document.querySelectorAll('.s-row').length, date: a.querySelector('.s-date').textContent, seen: ar.top >= lr.top && ar.bottom <= lr.bottom, more: [...document.querySelectorAll('.search-more')].map((x) => x.textContent) }; })()`);
    return [r.count === '130 条' && r.rows === 100 && r.date === '今天' && r.seen && r.more.join() === '更晚的还有 30 条', r];
  }, Array.from({ length: 130 }, (_, i) => node({ id: 'M' + i, title: '每天吃药', date: day(i - 10), order: 9 })));
  c('S14', '跳过去以后再按 Ctrl+F：还是刚才的词、停在刚才那条，↓ 回车就是下一条', async () => {
    await K.ctrl('f');
    await type('理发');
    await wait(200);
    await K.arrow('Down');
    await K.enter();
    await wait(700);
    const s1 = (await selected()).join();
    await K.ctrl('f');
    await wait(250);
    const v = await $(`document.querySelector('.search-pop input')?.value`);
    const on = (await sRows()).findIndex((r) => r.on);
    await K.arrow('Down');
    await K.enter();
    await wait(700);
    return [s1 === 'S1' && v === '理发' && on === 1 && (await selected()).join() === 'S2', { s1, v, on, sel: await selected() }];
  }, LIFA);
  c('S15', '拉远到概览时搜：回车放大回 100%，停在那条上', async () => {
    const mid = [vp.l + vp.w / 2, vp.t + vp.h / 2];
    for (let i = 0; i < 14; i++) await mouse('mouseWheel', ...mid, { deltaX: 0, deltaY: 120, modifiers: M.ctrl });
    await wait(700);
    const far = await $(`!!document.querySelector('.ov-layer')`);
    await K.ctrl('f');
    await type('理发');
    await wait(200);
    await K.arrow('Down');
    await K.enter();
    await wait(800);
    const r = await R('S1');
    const zoom = await $(`document.querySelector('.tool.zoom')?.textContent`);
    const centered = !!r && Math.abs(r.cx - mid[0]) < 24 && Math.abs(r.cy - mid[1]) < 24;
    return [far && zoom === '100%' && centered && (await selected()).join() === 'S1', { far, zoom, r, sel: await selected() }];
  }, LIFA);
  c('S16', '在逾期画布里搜：回车切回时间轴、选中它', async () => {
    await $(`[...document.querySelectorAll('.tab')].find((t) => t.textContent.includes('逾期'))?.click()`);
    await wait(500);
    await K.ctrl('f');
    await type('日程');
    await wait(200);
    await K.enter();
    await wait(800);
    const tab = await $(`document.querySelector('.tab.active')?.textContent ?? null`);
    return [tab === '时间轴' && (await selected()).join() === 'D' && (await inView('D')), { tab, sel: await selected() }];
  });

  c('B1', 'F2 / Enter 进编辑', async () => {
    await click(...at(await R('A')));
    await K.f2();
    const e1 = await editing();
    await K.esc();
    await click(...at(await R('A')));
    await K.enter();
    const e2 = await editing();
    return [e1?.id === 'A' && e2?.id === 'A', { e1, e2 }];
  });
  c('B2', '选中按 `：属性快填', async () => {
    await click(...at(await R('A')));
    await key('`', 'Backquote', 192);
    return [await $(`!!document.querySelector('.quick')`), { focus: await focusField() }];
  });
  c('B3', '空格：待办勾完成，文字没反应', async () => {
    await click(...at(await R('B')));
    await K.space();
    await click(...at(await R('A')));
    await K.space();
    await wait(200);
    const d = await db();
    return [d.B.status === 'done' && d.A.status === 'todo', { B: d.B.status, A: d.A.status }];
  });
  c('B4', '复制（连子项）再粘贴到后面', async () => {
    await click(...at(await R('A')));
    const cp = await fire('copy');
    const n0 = Object.keys(await db()).length;
    await fire('paste', cp.text);
    await wait(300);
    const n1 = Object.keys(await db()).length;
    return [cp.prevented && cp.text.includes('节点A') && n1 - n0 === 2, { text: cp.text, added: n1 - n0 }];
  });
  c('B5', '剪切再粘贴回来', async () => {
    await click(...at(await R('B')));
    const ct = await fire('cut');
    await wait(300);
    const gone = !(await db()).B;
    await fire('paste', ct.text);
    await wait(300);
    const back = Object.values(await db()).some((x) => x.title === '待办B');
    return [gone && back, { gone, back, text: ct.text }];
  });
  c('B6', '粘贴外部文字：变成文字节点', async () => {
    await click(...at(await R('A')));
    await fire('paste', '从记事本复制来的');
    await wait(300);
    const n = Object.values(await db()).find((x) => x.title === '从记事本复制来的');
    return [n?.type === 'text', { type: n?.type, date: n?.date }];
  });
  c('B7', 'Ctrl+Z 撤销；Ctrl+Y、Ctrl+Shift+Z 重做', async () => {
    await click(...at(await R('B')));
    await K.del();
    await wait(300);
    await K.ctrl('z');
    const u = !!(await db()).B;
    await K.ctrl('y');
    const r1 = !(await db()).B;
    await K.ctrl('z');
    await K.ctrl('z', M.shift);
    await wait(200);
    const r2 = !(await db()).B;
    return [u && r1 && r2, { undo: u, redoY: r1, redoShiftZ: r2 }];
  });
  c('B8', 'Alt+Enter 新建同级、Ctrl+Enter 新建子项（类型跟原节点）', async () => {
    await click(...at(await R('B')));
    await key('Enter', 'Enter', 13, M.alt);
    const e1 = await editing();
    await type('同级');
    await K.enter();
    await click(...at(await R('B')));
    await key('Enter', 'Enter', 13, M.ctrl);
    const e2 = await editing();
    await type('子项');
    await K.enter();
    const d = Object.values(await db());
    const sib = d.find((x) => x.title === '同级');
    const kid = d.find((x) => x.title === '子项');
    return [sib?.type === 'todo' && sib?.parentId === null && kid?.parentId === 'B' && kid?.type === 'todo', { e1: !!e1, e2: !!e2, sib: sib && [sib.type, sib.parentId], kid: kid && [kid.type, kid.parentId] }];
  });
  c('B9', 'Tab / Shift+Tab、方向键、Home、Ctrl+0、Ctrl+A、Delete', async () => {
    const out = {};
    await click(...at(await R('B')));
    await K.tab();
    out.indent = (await db()).B.parentId;
    await K.tab(M.shift);
    out.outdent = (await db()).B.parentId;
    await K.arrow('Up');
    out.up = await selected();
    await mouse('mouseWheel', ...BLANK, { deltaX: 0, deltaY: -300, modifiers: M.ctrl });
    await wait(400);
    await K.ctrl('0');
    await wait(400);
    out.zoom = await $(`document.querySelector('button.tool.zoom')?.textContent`);
    await K.ctrl('a');
    out.all = (await selected()).length;
    await click(...at(await R('C')));
    await K.del();
    await wait(300);
    out.deleted = !(await db()).C;
    await drag(BLANK, [BLANK[0] + 300, BLANK[1] - 200]);
    const w0 = await world();
    await K.home();
    await wait(600);
    out.home = w0 !== (await world());
    return [out.indent === 'A' && out.outdent === null && out.up.length === 1 && out.zoom === '100%' && out.all >= 6 && out.deleted && out.home, out];
  });
  c('B10', 'F1 / ? 速查', async () => {
    await K.f1();
    const h1 = await $(`!!document.querySelector('.help')`);
    await K.esc();
    await key('?', 'Slash', 191, M.shift, '?');
    const h2 = await $(`!!document.querySelector('.help')`);
    await K.esc();
    return [h1 && h2, { h1, h2 }];
  });

  c('C1', '新建打字不按回车点别处：存下', async () => {
    const pill = await json(`(() => { const r = document.querySelector('.pill.today').getBoundingClientRect(); return [r.left + r.width / 2, r.top]; })()`);
    await dbl(pill[0], pill[1] - 160);
    await type('不按回车');
    await click(...BLANK);
    return [Object.values(await db()).some((x) => x.title === '不按回车'), {}];
  });
  c('C2', '新建什么都不打按 Esc：不留、没有撤销记录', async () => {
    const u0 = await undoEnabled();
    const pill = await json(`(() => { const r = document.querySelector('.pill.today').getBoundingClientRect(); return [r.left + r.width / 2, r.top]; })()`);
    const n0 = await live();
    await dbl(pill[0], pill[1] - 160);
    await K.esc();
    await wait(500);
    return [(await live()) === n0 && (await undoEnabled()) === u0, { before: n0, after: await live(), undo: await undoEnabled() }];
  });
  c('C3', '编辑时 Esc：结束、改动保留', async () => {
    await dbl(...at(await R('A')));
    await K.end(M.ctrl);
    await type('改');
    await K.esc();
    return [(await db()).A.title === '节点A改' && !(await editing()), { title: (await db()).A.title }];
  });
  c('C4', '回车保存、Shift+回车换行', async () => {
    await dbl(...at(await R('A')));
    await K.end(M.ctrl);
    await K.enter(M.shift);
    await type('第二行');
    const mid = await editing();
    await K.enter();
    return [(await db()).A.title === '节点A\n第二行' && !(await editing()), { mid, title: (await db()).A.title }];
  });
  c('C5', '待办第二行显示成小字', async () => {
    await dbl(...at(await R('B')));
    await K.end(M.ctrl);
    await K.enter(M.shift);
    await type('小字');
    await K.enter();
    await wait(200);
    return [await $(`[...document.querySelectorAll('[data-node-id="B"] .small')].some((e) => e.textContent.includes('小字'))`), { title: (await db()).B.title }];
  });
  c('C6', '日程第二行是备注，最多两行', async () => {
    await dbl(...at(await R('D')));
    await K.end(M.ctrl);
    await K.enter(M.shift);
    await type('带周报');
    await K.enter(M.shift);
    const ended = !(await editing());
    await wait(200);
    return [ended && (await db()).D.title === '日程D\n带周报' && (await $(`[...document.querySelectorAll('[data-node-id="D"] .small')].some((e) => e.textContent.includes('带周报'))`)), { ended, title: (await db()).D.title }];
  });
  c('C7', '新建填属性后 Ctrl+Z 一次：整个撤销', async () => {
    const pill = await json(`(() => { const r = document.querySelector('.pill.today').getBoundingClientRect(); return [r.left + r.width / 2, r.top]; })()`);
    await dbl(pill[0], pill[1] - 160);
    await type('撤销我');
    await K.tick();
    await K.digit(2);
    await K.enter();
    const made = Object.values(await db()).find((x) => x.title === '撤销我');
    await K.ctrl('z');
    await wait(300);
    return [made?.type === 'todo' && !Object.values(await db()).some((x) => x.title === '撤销我'), { made: made && made.type }];
  });
  c('C8', '中文输入法组字时按回车：不提前结束', async () => {
    await dbl(...at(await R('A')));
    await K.end(M.ctrl);
    await cdp.send('Input.imeSetComposition', { text: 'ni', selectionStart: 2, selectionEnd: 2 });
    await wait(100);
    await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Process', code: 'Enter', windowsVirtualKeyCode: 229 });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
    await wait(150);
    const still = await editing();
    await cdp.send('Input.insertText', { text: '你' });
    await wait(150);
    const after = await editing();
    await K.esc();
    return [!!still && (await db()).A.title.endsWith('你'), { still, after, title: (await db()).A.title }];
  });

  c('D1', '编辑时按 `：弹快填、停在类型', async () => {
    await dbl(...at(await R('A')));
    await K.tick();
    return [(await $(`!!document.querySelector('.quick')`)) && (await focusField()) === 'type', { focus: await focusField() }];
  });
  c('D2-D5', '数字 2 换待办；Tab 到日期打「明天」；时刻打 930；回车', async () => {
    await dbl(...at(await R('A')));
    await K.tick();
    await K.digit(2);
    const fields = await json(`[...document.querySelectorAll('.quick [data-field]')].map((e) => e.dataset.field)`);
    for (let i = 0; i < 8 && (await focusField()) !== 'date'; i++) await K.tab();
    await type('明天');
    const hint = await $(`document.querySelector('.quick [data-field="date"]')?.closest('.q-ctl')?.querySelector('.q-hint')?.textContent ?? null`);
    for (let i = 0; i < 8 && (await focusField()) !== 'time'; i++) await K.tab();
    await type('930');
    await K.enter();
    await wait(300);
    const d = (await db()).A;
    return [d.type === 'todo' && d.date === day(1) && d.time === '09:30' && !(await $(`!!document.querySelector('.quick')`)), { fields, hint, type: d.type, date: d.date, time: d.time }];
  });
  c('D6', '中文输入法下按 `（打出「·」）：也能开快填，正文不多「·」', async () => {
    await dbl(...at(await R('A')));
    await K.end(M.ctrl);
    await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Process', code: 'Backquote', windowsVirtualKeyCode: 229 });
    await cdp.send('Input.insertText', { text: '·' });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: '`', code: 'Backquote', windowsVirtualKeyCode: 192 });
    await wait(250);
    const quick = await $(`!!document.querySelector('.quick')`);
    const val = (await editing())?.value;
    await K.esc();
    await K.esc();
    return [quick && val === '节点A', { quick, val, title: (await db()).A.title }];
  });
  c('D7', '快填里再按 `：关面板、正文打出反引号', async () => {
    await dbl(...at(await R('A')));
    await K.end(M.ctrl);
    await K.tick();
    await K.tick();
    await wait(200);
    const quick = await $(`!!document.querySelector('.quick')`);
    const val = (await editing())?.value;
    await K.enter();
    return [!quick && (await db()).A.title === '节点A`', { quick, val, title: (await db()).A.title }];
  });
  c('D8', '认不出来的日期：标红、不乱改', async () => {
    await dbl(...at(await R('B')));
    await K.tick();
    for (let i = 0; i < 8 && (await focusField()) !== 'date'; i++) await K.tab();
    await type('啦啦啦');
    const bad = await $(`!!document.querySelector('.quick .q-hint.bad')`);
    await K.tab();
    await K.esc();
    await K.esc();
    return [bad && (await db()).B.date === T, { bad, date: (await db()).B.date }];
  });

  c('D9-D10', '选中多个：提示条、` 弹批量编辑', async () => {
    await click(...at(await R('A')));
    await click(...at(await R('B')), { button: 'right', modifiers: M.shift });
    await click(...at(await R('C')), { button: 'right', modifiers: M.shift });
    const bar = await $(`document.querySelector('.selbar')?.textContent ?? null`);
    await key('`', 'Backquote', 192);
    const head = await $(`document.querySelector('.quick')?.textContent?.slice(0, 12) ?? null`);
    return [!!bar && /3/.test(bar) && /批量编辑 3 项/.test(head ?? ''), { bar, head }];
  });
  c('D11-D12', '批量：属性标「1/3」、「多个值」；改颜色一起变', async () => {
    await click(...at(await R('A')));
    await click(...at(await R('B')), { button: 'right', modifiers: M.shift });
    await click(...at(await R('C')), { button: 'right', modifiers: M.shift });
    await key('`', 'Backquote', 192);
    const counts = await json(`[...document.querySelectorAll('.quick .q-count')].map((e) => e.textContent)`);
    for (let i = 0; i < 12 && (await focusField()) !== 'color'; i++) await K.tab();
    await K.digit(1);
    await K.enter();
    await wait(300);
    const d = await db();
    return [d.A.color === 'red' && d.B.color === 'red' && d.C.color === 'red', { counts, colors: [d.A.color, d.B.color, d.C.color], focus: await focusField() }];
  });
  c('D13-D15', '批量改日期到明天、加标签，Ctrl+Z 一次全回去', async () => {
    await click(...at(await R('B')));
    await click(...at(await R('C')), { button: 'right', modifiers: M.shift });
    await key('`', 'Backquote', 192);
    for (let i = 0; i < 12 && (await focusField()) !== 'tags'; i++) await K.tab();
    await type('周末');
    for (let i = 0; i < 12 && (await focusField()) !== 'date'; i++) await K.tab(M.shift);
    await type('明天');
    await K.enter();
    await wait(400);
    const d = await db();
    const moved = d.B.date === day(1) && d.C.date === day(1) && d.B.tags.includes('周末') && d.C.tags.includes('周末');
    await K.ctrl('z');
    await wait(400);
    const u = await db();
    return [moved && u.B.date === T && u.C.date === T && !u.B.tags.length, { moved, after: [d.B.date, d.C.date, d.B.tags], undone: [u.B.date, u.C.date, u.B.tags] }];
  });

  c('E1', 'Markdown 排版（标题、列表、任务、引用、链接）', async () => {
    const html = await json(`(() => { const e = document.querySelector('[data-node-id="M"] .card-md'); return e ? { h: !!e.querySelector('h2'), li: e.querySelectorAll('li').length, task: !!e.querySelector('input[type=checkbox]'), quote: !!e.querySelector('blockquote'), a: e.querySelector('a')?.getAttribute('href') } : null; })()`);
    return [!!html && html.h && html.li >= 2 && html.task && html.quote && html.a === 'https://example.com', html];
  }, [node({ id: 'M', title: '## 标题\n- 列表项\n- [ ] 任务\n> 引用\n\n[链接](https://example.com)', order: 9, side: 'above' })]);
  c('E2', '待办：! 号、截止（过期变红）、↻、时刻', async () => {
    const info = await json(`(() => { const e = document.querySelector('[data-node-id="P"]'); return e ? { prio: e.querySelector('.prio')?.textContent?.trim(), late: !!e.querySelector('.deadline.late'), repeat: !!e.querySelector('[aria-label="重复"]'), time: e.textContent.includes('09:00') } : null; })()`);
    return [!!info && info.prio === '!!' && info.late && info.repeat && info.time, info];
  }, [node({ id: 'P', title: '重要的', type: 'todo', order: 8, priority: 2, deadline: day(-1), repeat: { freq: 'weekly', interval: 1, anchor: T }, time: '09:00' })]);
  c('E3-E4', '日程：图标、地点；购物：价格', async () => {
    const info = await json(`({ icon: !!document.querySelector('[data-node-id="D"] .type'), place: document.querySelector('[data-node-id="D"] .place')?.textContent ?? null, c: document.querySelector('[data-node-id="C"] .price')?.textContent ?? null, q: document.querySelector('[data-node-id="Q"] .price')?.textContent ?? null })`);
    return [info.icon && info.place === '3楼' && info.c === '¥6.50' && info.q === '¥2.50 × 4 = ¥10', info];
  }, [node({ id: 'Q', title: '电池', type: 'shopping', order: 7, price: 2.5, qty: 4 })]);
  c('E5', '菜单里点颜色', async () => {
    await click(...at(await R('A')), { button: 'right' });
    await $(`document.querySelectorAll('.ctxmenu .menu-colors button')[1]?.click()`);
    await wait(300);
    return [(await db()).A.color !== null && (await $(`document.querySelector('[data-node-id="A"]').classList.contains('colored')`)), { color: (await db()).A.color }];
  });
  c('E6', '标签、链接图标', async () => {
    const info = await json(`({ tags: document.querySelector('[data-node-id="L"] .tags')?.textContent ?? null, link: !!document.querySelector('[data-node-id="L"] [data-links]') })`);
    return [info.tags === '#家里' && info.link, info];
  }, [node({ id: 'L', title: '有标签', type: 'todo', order: 6, tags: ['家里'], links: [{ url: 'https://example.com', title: '' }] })]);
  c('E7', '重复待办勾完成：生成下一次；有子项时问', async () => {
    await click(...at(await R('RP')));
    await K.space();
    await wait(400);
    const next = Object.values(await db()).filter((x) => x.title === '倒垃圾');
    await click(...at(await R('RK')));
    await K.space();
    await wait(400);
    const dialog = await $(`document.querySelector('.dialog, [role="dialog"]')?.textContent?.slice(0, 40) ?? null`);
    await K.esc();
    return [next.length === 2 && !!dialog, { series: next.map((x) => [x.date, x.status]), dialog }];
  }, [
    node({ id: 'RP', title: '倒垃圾', type: 'todo', order: 5, repeat: { freq: 'daily', interval: 1, anchor: T }, seriesId: 'S1' }),
    node({ id: 'RK', title: '每周采购', type: 'todo', order: 4, repeat: { freq: 'weekly', interval: 1, anchor: T }, seriesId: 'S2' }),
    node({ id: 'RK1', title: '鸡蛋', type: 'todo', order: 1, parentId: 'RK' }),
  ]);

  c('F2', '设置里有「到了时刻发系统通知」开关', async () => {
    await $(`document.querySelector('button[aria-label="设置"]')?.click()`);
    await wait(300);
    const box = await $(`[...document.querySelectorAll('label')].some((l) => /时刻.*通知|通知/.test(l.textContent) && l.querySelector('input[type=checkbox]'))`);
    await K.esc();
    await click(...BLANK);
    return [box, {}];
  });
  c('F3', '逾期画布：只有过了当天没勾的待办、购物', async () => {
    await $(`[...document.querySelectorAll('.tab')].find((b) => b.textContent.includes('逾期'))?.click()`);
    await wait(500);
    const ids = await json(`[...document.querySelectorAll('.node[data-node-id]')].map((e) => e.dataset.nodeId)`);
    await $(`[...document.querySelectorAll('.tab')].find((b) => b.textContent.includes('时间轴'))?.click()`);
    await wait(300);
    return [ids.includes('O') && !ids.includes('X') && !ids.includes('A'), ids];
  }, [node({ id: 'X', title: '昨天的文字', date: day(-1), order: 2 })]);
  c('F4', '未定面板：勾选框；输入框不按回车点别处也能加上', async () => {
    const box = await $(`!!document.querySelector('.panel [role="checkbox"], .panel .check, .panel input[type=checkbox]')`);
    const input = await json(`(() => { const r = document.querySelector('.panel input[placeholder="添加未定事项"]').getBoundingClientRect(); return [r.left + 20, r.top + r.height / 2]; })()`);
    await click(...input);
    await type('新的未定');
    await click(...BLANK);
    await wait(300);
    return [box && Object.values(await db()).some((x) => x.title === '新的未定' && x.date === null), { box }];
  });
  c('F5', '新建、删除时卡片动画', async () => {
    await click(...at(await R('C')));
    await K.del();
    const anim = await $(`document.querySelector('.world')?.dataset.anim ?? null`);
    const leaving = await $(`!!document.querySelector('.node.leaving')`);
    return [anim === 'on' && leaving, { anim, leaving }];
  });
  c('F6-F7', '换主题；点「今天」、下个月有动画', async () => {
    const t0 = await $(`document.documentElement.dataset.theme`);
    await $(`document.querySelector('button[aria-label="切换主题"]')?.click()`);
    // 整页淡过去的 0.24 秒里鼠标点不到画布（浏览器的整页过渡就是这样），等它淡完
    await wait(450);
    const t1 = await $(`document.documentElement.dataset.theme`);
    await drag(BLANK, [BLANK[0] + 400, BLANK[1] - 200]);
    const w0 = await world();
    await key('Home', 'Home', 36);
    const frames = new Set();
    for (let i = 0; i < 8; i++) {
      frames.add(await world());
      await wait(40);
    }
    await wait(500);
    const w2 = await world();
    return [t0 !== t1 && w0 !== w2 && frames.size >= 3, { t0, t1, frames: frames.size }];
  });

  c('H1-H3', '删除后提示条带撤销；新的改动后按钮收掉', async () => {
    await click(...at(await R('C')));
    await K.del();
    await wait(300);
    const btn = await $(`document.querySelector('.toast-action')?.textContent ?? null`);
    await click(...at(await R('A')), { button: 'right' });
    await $(`document.querySelectorAll('.ctxmenu .menu-colors button')[2]?.click()`);
    await wait(300);
    const after = await $(`document.querySelector('.toast-action')?.textContent ?? null`);
    return [btn === '撤销' && after === null, { btn, after }];
  });
  c('H6', '右键菜单从点的地方长出来', async () => {
    const p = await R('B');
    await click(p.x + 30, p.cy, { button: 'right' });
    const o = await json(`(() => { const m = document.querySelector('.ctxmenu'); if (!m) return null; const r = m.getBoundingClientRect(); return { origin: m.style.transformOrigin, l: r.left, t: r.top }; })()`);
    await K.esc();
    if (!o) return [false, null];
    const [ox, oy] = o.origin.split(' ').map(parseFloat);
    return [Math.abs(o.l + ox - (p.x + 30)) < 2 && Math.abs(o.t + oy - p.cy) < 2, o];
  });

  // ── 0.4.13：接着往下拆、折叠、链接、菜单、逾期 ──
  // 打开链接用程序不认的协议试：走完整条路，最后由后台拒绝、弹提示，不会真的打开浏览器
  const FTP = '只能打开';
  const TREE = [
    node({ id: 'P', title: '搬家', order: 6 }),
    node({ id: 'P1', title: '纸箱', parentId: 'P', order: 1 }),
    node({ id: 'P11', title: '大号十个', parentId: 'P1', order: 1 }),
    node({ id: 'P2', title: '胶带', parentId: 'P', order: 2 }),
  ];
  const caretAt = () => $(`document.activeElement?.selectionStart ?? null`);
  const item = (t) => $(`(() => { const b = [...document.querySelectorAll('.ctxmenu .menu-item-btn')].find((x) => x.textContent.startsWith(${JSON.stringify(t)})); b?.click(); return !!b; })()`);
  const foldText = (id) => $(`document.querySelector('[data-node-id="${id}"] .fold')?.textContent ?? null`);
  const shown = (id) => $(`!!document.querySelector('[data-node-id="${id}"]:not(.leaving)')`);
  const tab = async (name) => {
    await $(`[...document.querySelectorAll('.tab')].find((b) => b.textContent.includes('${name}'))?.click()`);
    await wait(450);
  };
  /** 今天的标签离画布中间多远（屏幕像素） */
  const todayOff = () => json(`(() => { const c = document.querySelector('.canvas').getBoundingClientRect(); const p = document.querySelector('.pill.today').getBoundingClientRect(); return [Math.round(p.left + p.width / 2 - c.left - c.width / 2), Math.round(p.top + p.height / 2 - c.top - c.height / 2)]; })()`);

  // ── 拼音搜索（0.4.14） ──
  const PY = [
    node({ id: 'Y1', title: '买菜\n西红柿 牛奶', order: 8 }),
    node({ id: 'Y2', title: '去上海出差', date: day(-3), order: 1 }),
    node({ id: 'Y3', title: '看电影', type: 'event', location: '万达影城', date: day(-5), order: 1 }),
    node({ id: 'Y4', title: '拍照', tags: ['摄影'], date: day(-6), order: 1 }),
  ];
  /** 打一个词，返回列出来的标题和标出来的字 */
  const ask = async (q) => {
    await K.ctrl('f');
    await type(q);
    await wait(200);
    const r = await json(`({ rows: [...document.querySelectorAll('.s-row .s-title')].map((e) => e.textContent), marks: [...document.querySelectorAll('.s-row mark')].map((e) => e.textContent), empty: document.querySelector('.search-empty')?.textContent ?? null, lit: [...document.querySelectorAll('.node[data-node-id]:not(.dimmed):not(.leaving)')].map((e) => e.dataset.nodeId) })`);
    return r;
  };
  c('P1', '打拼音、首字母：标题、后面几行、地点、标签都找得到，标出对上的字', async () => {
    const out = {};
    for (const [q, want, mark] of [['maicai', '买菜', '买菜'], ['mc', '买菜', '买菜'], ['xhs', '买菜', '西红柿'], ['wanda', '看电影', '万达'], ['#sheying', '拍照', '摄影'], ['买cai', '买菜', '买菜']]) {
      const r = await ask(q);
      out[q] = [r.rows, r.marks, r.rows.join() === want && r.marks.join() === mark];
    }
    await K.esc();
    return [Object.values(out).every((x) => x[2]), out];
  }, PY);
  c('P2', '模糊音：n 和 l、结尾 n 和 ng 当成一样', async () => {
    const a = await ask('liulai');
    const b = await ask('niunai');
    const d = await ask('shanhai');
    const e = await ask('shanghai');
    const f = await ask('lian');
    await K.esc();
    return [a.marks.join() === '牛奶' && b.marks.join() === '牛奶' && d.rows.join() === '去上海出差' && e.rows.join() === '去上海出差' && f.rows.length === 0, { a, b, d: d.rows, e: e.rows, f: f.rows }];
  }, PY);
  c('P3', '没打完也出结果（shangh），画布上没对上的变淡；回车跳过去', async () => {
    const r = await ask('shangh');
    await K.enter();
    await wait(800);
    return [r.rows.join() === '去上海出差' && !r.lit.includes('A') && (await selected()).join() === 'Y2', { r, sel: await selected() }];
  }, PY);

  c('T1', '编辑时 Alt+Enter：保存，接着写下一条同级（类型沿用），手不离键盘', async () => {
    await click(...at(await R('B')));
    await K.f2();
    await K.end();
    await type('改过');
    await K.enter(M.alt);
    const e1 = await editing();
    await type('第二条');
    await K.enter(M.alt);
    await type('第三条');
    await K.enter();
    await wait(300);
    const d = await db();
    const find = (t) => Object.values(d).find((n) => n.title === t);
    const [a, b] = [find('第二条'), find('第三条')];
    return [d.B.title === '待办B改过' && e1 && e1.id !== 'B' && e1.value === '' && a?.type === 'todo' && b?.type === 'todo' && a.parentId === null && d.B.order < a.order && a.order < b.order && b.order < d.C.order, { B: d.B.title, e1, orders: [d.B.order, a?.order, b?.order, d.C.order] }];
  });
  c('T2', '编辑时 Ctrl+Enter：接着写子项；空着按 Alt+Enter 就结束，不留空的', async () => {
    await click(...at(await R('B')));
    await K.f2();
    await K.enter(M.ctrl);
    await type('子一');
    await K.enter(M.ctrl);
    await type('孙一');
    await K.enter(M.alt);
    const n0 = Object.keys(await db()).length;
    await K.enter(M.alt);
    await wait(300);
    const d = await db();
    const c1 = Object.values(d).find((n) => n.title === '子一');
    const c2 = Object.values(d).find((n) => n.title === '孙一');
    return [c1?.parentId === 'B' && c2?.parentId === c1.id && (await editing()) === null && Object.keys(d).length === n0 - 1 && !Object.values(d).some((n) => !n.title), { c1: c1?.parentId, c2: c2?.parentId === c1?.id, n0, n1: Object.keys(d).length }];
  });
  c('T3', '编辑时 Tab 缩进、Shift+Tab 升级：光标不动，接着打字；撤销一次全回去', async () => {
    await click(...at(await R('C')));
    await K.f2();
    await key('Home', 'Home', 36);
    await key('ArrowRight', 'ArrowRight', 39);
    const c0 = await caretAt();
    await K.tab();
    await wait(350);
    const e1 = await editing();
    const c1 = await caretAt();
    const p1 = (await db()).C.parentId;
    await type('〇');
    await K.tab(M.shift);
    await wait(350);
    const c2 = await caretAt();
    const p2 = (await db()).C.parentId;
    await K.tab();
    await K.enter();
    await wait(300);
    const d = (await db()).C;
    await K.ctrl('z');
    await wait(400);
    const u = (await db()).C;
    return [c0 === 1 && e1?.id === 'C' && c1 === 1 && p1 === 'B' && c2 === 2 && p2 === null && d.title === '购〇物C' && d.parentId === 'B' && u.title === '购物C' && u.parentId === null, { c0, c1, c2, p1, p2, title: d.title, undone: [u.title, u.parentId] }];
  });
  c('T4', '升级时后面的同级会换位置：编辑框不丢焦点', async () => {
    await click(...at(await R('P1')));
    await K.f2();
    await K.tab(M.shift);
    await wait(350);
    const e = await editing();
    const f = await $(`document.activeElement?.dataset?.editor ?? null`);
    await type('！');
    await K.enter();
    await wait(300);
    const d = await db();
    return [e?.id === 'P1' && f === 'P1' && d.P1.parentId === null && d.P1.title === '纸箱！' && d.P11.parentId === 'P1' && d.P2.parentId === 'P', { e, f, parent: d.P1.parentId, title: d.P1.title }];
  }, TREE);
  c('T5', '什么都没选时按 Enter：在今天新建，直接打字', async () => {
    await click(...BLANK);
    await K.enter();
    const e = await editing();
    await type('随手记');
    await K.enter();
    await wait(300);
    const n = Object.values(await db()).find((x) => x.title === '随手记');
    return [!!e && n?.date === T && n?.parentId === null && n?.type === 'text', { e, date: n?.date }];
  });
  c('T6', '折叠纯文字的子项：父节点上写着藏了几个，点一下又展开', async () => {
    const t0 = await foldText('P');
    const r = await json(`(() => { const q = document.querySelector('[data-node-id="P"] .fold').getBoundingClientRect(); return [q.left + q.width / 2, q.top + q.height / 2]; })()`);
    await click(...r, { after: 400 });
    const t1 = await foldText('P');
    const s1 = [await shown('P1'), await shown('P11'), await shown('P2')];
    const r2 = await json(`(() => { const q = document.querySelector('[data-node-id="P"] .fold').getBoundingClientRect(); return [q.left + q.width / 2, q.top + q.height / 2]; })()`);
    await click(...r2, { after: 400 });
    return [t0 === '' && t1 === '+3' && !s1.includes(true) && (await shown('P11')) && (await foldText('P')) === '', { t0, t1, s1 }];
  }, TREE);
  c('T7', 'Ctrl+↑ 折叠、Ctrl+↓ 展开；在子项上按 Ctrl+↑ 收起它的父节点并停在父节点', async () => {
    await click(...at(await R('P')));
    await key('ArrowUp', 'ArrowUp', 38, M.ctrl);
    const a = (await db()).P.collapsed;
    await key('ArrowDown', 'ArrowDown', 40, M.ctrl);
    const b = (await db()).P.collapsed;
    await wait(400);
    await click(...at(await R('P2')));
    await key('ArrowUp', 'ArrowUp', 38, M.ctrl);
    await wait(300);
    return [a === true && b === false && (await db()).P.collapsed === true && (await selected()).join() === 'P', { a, b, sel: await selected() }];
  }, TREE);
  c('T8', '选中的子项被折叠进去：改成选中父节点，Delete 不会删掉看不见的', async () => {
    await click(...at(await R('P11')));
    const r = await json(`(() => { const q = document.querySelector('[data-node-id="P"] .fold').getBoundingClientRect(); return [q.left + q.width / 2, q.top + q.height / 2]; })()`);
    await click(...r, { after: 400 });
    return [(await selected()).join() === 'P', await selected()];
  }, TREE);
  c('T9', '点正文里的链接：打开；双击是改正文、拖动是移动，都不打开', async () => {
    const r = async () => json(`(() => { const q = document.querySelector('[data-node-id="L1"] a').getBoundingClientRect(); return [q.left + q.width / 2, q.top + q.height / 2]; })()`);
    await click(...(await r()), { after: 600 });
    const t1 = await toast();
    await wait(2700);
    await dbl(...(await r()));
    await wait(400);
    const e = await editing();
    const t2 = await toast();
    await K.esc();
    await wait(200);
    const from = await r();
    const to = await R('C');
    await drag(from, [to.x + 30, to.y + 2]);
    await wait(400);
    const t3 = await toast();
    const d = await db();
    return [(t1 ?? '').includes(FTP) && e?.id === 'L1' && t2 === null && t3 === '已移动' && d.L1.order < d.C.order, { t1, e: e?.id, t2, t3 }];
  }, [node({ id: 'L1', title: '看 [说明](ftp://example.com/x) 一下', order: 9 })]);
  c('T10', '点卡片上的链接图标：一个就打开，好几个先列出来；右键菜单里也有', async () => {
    const r = async (id) => json(`(() => { const q = document.querySelector('[data-node-id="${id}"] [data-links]').getBoundingClientRect(); return [q.left + q.width / 2, q.top + q.height / 2]; })()`);
    await click(...(await r('L1')), { after: 600 });
    const t1 = await toast();
    await click(...(await r('L2')), { after: 400 });
    const m = await menu();
    await K.esc();
    await click(...at(await R('L2'), 0.2), { button: 'right' });
    const m2 = await menu();
    await K.esc();
    return [(t1 ?? '').includes(FTP) && m?.length === 2 && m[1] === '打开 路线' && m2.filter((x) => x.startsWith('打开 ')).length === 2, { t1, m, m2 }];
  }, [node({ id: 'L1', title: '一个链接', type: 'todo', order: 8, links: [{ url: 'ftp://example.com/a', title: '' }] }), node({ id: 'L2', title: '两个链接', type: 'todo', order: 9, links: [{ url: 'ftp://example.com/a', title: '' }, { url: 'ftp://example.com/b', title: '路线' }] })]);
  c('T11', '快填里看得到已经加的链接，点 × 去掉；回车以后还在编辑的整条一起撤销', async () => {
    await click(...at(await R('L2')));
    await K.tick();
    const chips = await json(`[...document.querySelectorAll('.q-link .q-link-open')].map((b) => b.textContent)`);
    const x = await json(`(() => { const q = document.querySelector('.q-link button[aria-label^="去掉"]').getBoundingClientRect(); return [q.left + q.width / 2, q.top + q.height / 2]; })()`);
    await click(...x);
    const open = await $(`!!document.querySelector('.quick')`);
    await K.enter();
    await wait(300);
    const d = (await db()).L2.links.map((l) => l.url);
    await K.ctrl('z');
    await wait(300);
    return [chips.join('|') === 'ftp://example.com/a|路线' && open && d.join() === 'ftp://example.com/b' && (await db()).L2.links.length === 2, { chips, open, d }];
  }, [node({ id: 'L2', title: '两个链接', type: 'todo', order: 9, links: [{ url: 'ftp://example.com/a', title: '' }, { url: 'ftp://example.com/b', title: '路线' }] })]);
  c('T12', '快填「每隔几天」：能填几天', async () => {
    await click(...at(await R('B')));
    await K.tick();
    for (let i = 0; i < 12 && (await focusField()) !== 'repeat'; i++) await K.tab();
    await K.digit(8);
    await K.tab();
    const f = await focusField();
    const v = await $(`document.activeElement?.value ?? null`);
    await type('3');
    await K.enter();
    await wait(300);
    const r = (await db()).B.repeat;
    return [f === 'interval' && v === '2' && r?.freq === 'daily' && r?.interval === 3, { f, v, r }];
  });
  c('T13', '快填右上角「…」：打开全部属性，看得到修改历史', async () => {
    await click(...at(await R('B')));
    await K.tick();
    await $(`document.querySelector('.quick .icon-btn')?.click()`);
    await wait(300);
    const pop = await $(`!!document.querySelector('.popover')`);
    await $(`[...document.querySelectorAll('.popover .link-btn')].find((b) => b.textContent.includes('修改历史'))?.click()`);
    await wait(400);
    const li = await $(`document.querySelectorAll('.popover .history li').length`);
    return [pop && li >= 1 && !(await $(`!!document.querySelector('.quick')`)), { pop, li }];
  });
  c('T14', '属性浮层里改文字类型的正文：回车也是保存，Shift+回车换行', async () => {
    const u = await json(`(() => { const r = [...document.querySelectorAll('.u-row')].find((x) => x.textContent.includes('未定的文字')).getBoundingClientRect(); return [r.left + 60, r.top + r.height / 2]; })()`);
    await click(...u);
    await $(`document.querySelector('.popover .pop-title')?.focus()`);
    await K.end();
    await K.enter(M.shift);
    await type('第二行');
    await K.enter();
    await wait(300);
    const t = (await db()).V.title;
    const focus = await $(`document.activeElement?.className ?? ''`);
    return [t === '未定的文字\n第二行' && focus !== 'pop-title', { t, focus }];
  }, [node({ id: 'V', title: '未定的文字', date: null, order: 2 })]);
  c('T15', '快填日期写「月/日」：离得太远就认成明年（12 月写 1/5）', async () => {
    const [y, m] = T.split('-').map(Number);
    // 从今天往后数 5 个月的 5 号：跨年了就该认成明年
    const want = new Date(y, m - 1 + 5, 5);
    const w = `${want.getFullYear()}-${String(want.getMonth() + 1).padStart(2, '0')}-05`;
    await click(...at(await R('B')), { button: 'right' });
    await item('选日期');
    await wait(350);
    await type(`${want.getMonth() + 1}/5`);
    const hint = await $(`document.querySelector('.q-row.active .q-hint')?.textContent ?? null`);
    await K.enter();
    await wait(300);
    return [(await db()).B.date === w && (w.slice(0, 4) === T.slice(0, 4) || (hint ?? '').includes(w.slice(0, 4))), { w, got: (await db()).B.date, hint }];
  });
  c('T16', '右键菜单直接换类型（选了好几个一起换）；空白处选新建哪一种', async () => {
    await click(...at(await R('A')));
    await click(...at(await R('C')), { button: 'right', modifiers: M.shift });
    await click(...at(await R('C')), { button: 'right' });
    await $(`document.querySelectorAll('.ctxmenu .menu-types button')[1]?.click()`);
    await wait(300);
    const d = await db();
    await click(...BLANK);
    const b = await R('B');
    await click(b.x + b.w + 60, b.cy, { button: 'right' });
    await $(`document.querySelectorAll('.ctxmenu .menu-types button')[2]?.click()`);
    await wait(300);
    const e = await editing();
    await type('新日程');
    await K.enter();
    await wait(300);
    const n = Object.values(await db()).find((x) => x.title === '新日程');
    return [d.A.type === 'todo' && d.C.type === 'todo' && d.B.type === 'todo' && !!e && n?.type === 'event', { A: d.A.type, C: d.C.type, n: n?.type }];
  });
  c('T17', '右键菜单：↑ ↓ 选、回车执行；点顶栏也会关掉', async () => {
    await click(...at(await R('B')), { button: 'right' });
    await K.arrow('Down');
    const a1 = await $(`document.querySelector('.menu-item-btn.active')?.textContent ?? null`);
    await K.arrow('Up');
    const a2 = await $(`document.querySelector('.menu-item-btn.active')?.textContent ?? null`);
    await K.arrow('Down');
    await K.enter();
    await wait(200);
    const e = await editing();
    await K.esc();
    await click(...at(await R('B')), { button: 'right' });
    const on = !!(await menu());
    const z = await json(`(() => { const r = document.querySelector('.brand').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`);
    await mouse('mousePressed', ...z, { buttons: 1 });
    await wait(150);
    const off = !(await menu());
    await mouse('mouseReleased', ...z);
    return [(a1 ?? '').startsWith('编辑') && (a2 ?? '').startsWith('删除') && e?.id === 'B' && on && off, { a1, a2, e: e?.id, on, off }];
  });
  c('T18', '未定面板右键：排到今天、属性都有用', async () => {
    const u = async () => json(`(() => { const r = [...document.querySelectorAll('.u-row')].find((x) => x.textContent.includes('未定U')).getBoundingClientRect(); return [r.left + 60, r.top + r.height / 2]; })()`);
    await click(...(await u()), { button: 'right' });
    const m = await menu();
    await item('属性');
    await wait(250);
    const pop = await $(`!!document.querySelector('.popover')`);
    await K.esc();
    await click(...(await u()), { button: 'right' });
    await item('排到今天');
    await wait(300);
    return [m.some((x) => x.startsWith('排到明天')) && !m.some((x) => x.startsWith('粘贴')) && pop && (await db()).U.date === T, { m, pop, date: (await db()).U.date }];
  });
  c('T19', '逾期画布：Ctrl+A 全选，多选条上「改到今天」；带撤销', async () => {
    await tab('逾期');
    await K.ctrl('a');
    const s = await selected();
    const bar = await $(`document.querySelector('.selbar')?.textContent ?? null`);
    await $(`[...document.querySelectorAll('.selbar button')].find((b) => b.textContent.includes('改到今天'))?.click()`);
    await wait(350);
    const d = await db();
    const btn = await $(`document.querySelector('.toast-action')?.textContent ?? null`);
    const empty = await $(`document.querySelector('.canvas-empty-title')?.textContent ?? null`);
    await tab('时间轴');
    return [s.join() === 'O,O2' && d.O.date === T && d.O2.date === T && btn === '撤销' && empty === '没有逾期的事', { s, bar, dates: [d.O.date, d.O2.date], btn, empty }];
  }, [node({ id: 'O2', title: '前天O2', type: 'shopping', date: day(-2), order: 1 })]);
  c('T20', '去逾期看一眼再回来：时间轴还停在原处；再点一下时间轴是回到今天', async () => {
    await drag(BLANK, [BLANK[0] + 260, BLANK[1] - 90]);
    const w0 = await world();
    await tab('逾期');
    const w1 = await world();
    await tab('时间轴');
    const w2 = await world();
    await tab('时间轴');
    await wait(500);
    const off = await todayOff();
    return [w0 !== w1 && w0 === w2 && Math.abs(off[0]) < 3 && Math.abs(off[1]) < 3, { w0, w1, w2, off }];
  });
  c('T31', '逾期很多天、一屏放不下：停在最近几天，不被未定面板盖住', async () => {
    await $(`[...document.querySelectorAll('.tab')].find((b) => b.textContent.includes('逾期'))?.click()`);
    await wait(600);
    const info = await json(`(() => { const o = document.querySelector('[data-node-id="O"]')?.getBoundingClientRect(); const p = document.querySelector('.panel').getBoundingClientRect(); return { right: o?.right ?? null, panel: p.left, far: !!document.querySelector('[data-node-id="V14"]') }; })()`);
    return [info.right !== null && info.right < info.panel && !info.far, info];
  }, Array.from({ length: 15 }, (_, i) => node({ id: 'V' + i, title: '很久以前没做完的事', type: 'todo', date: day(-2 - i), order: 1 })));
  c('T21', '逾期里父节点的路径只写第一行；右键「在时间轴里看」', async () => {
    await tab('逾期');
    const crumb = await $(`document.querySelector('[data-node-id="Q1"] .crumb')?.textContent ?? null`);
    await click(...at(await R('Q1')), { button: 'right' });
    await item('在时间轴里看');
    await wait(900);
    const on = await $(`document.querySelector('.tab.active')?.textContent ?? null`);
    return [crumb === '周会 › ' && on === '时间轴' && (await selected()).join() === 'Q1', { crumb, on, sel: await selected() }];
  }, [node({ id: 'Q', title: '周会\n带上周报', date: day(-3), order: 1 }), node({ id: 'Q1', title: '倒垃圾', type: 'todo', parentId: 'Q', date: day(-3), order: 1 })]);
  c('T22', '窗口变大变小：原来在中间的还在中间', async () => {
    const o0 = await todayOff();
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1700, height: 1000, deviceScaleFactor: 0, mobile: false });
    await wait(500);
    const o1 = await todayOff();
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 960, height: 640, deviceScaleFactor: 0, mobile: false });
    await wait(500);
    const o2 = await todayOff();
    await cdp.send('Emulation.clearDeviceMetricsOverride');
    await wait(400);
    const o3 = await todayOff();
    const same = (a, b) => Math.abs(a[0] - b[0]) < 3 && Math.abs(a[1] - b[1]) < 3;
    return [same(o0, o1) && same(o0, o2) && same(o0, o3), { o0, o1, o2, o3 }];
  });
  c('T23', '撤销的地方在视口外：滑过去闪一下；看得见就不动', async () => {
    await click(...at(await R('B')));
    await K.space();
    const w0 = await world();
    await K.ctrl('z');
    await wait(500);
    const w1 = await world();
    await K.ctrl('y');
    await drag(BLANK, [BLANK[0], BLANK[1] - vp.h + 120]);
    await drag(BLANK, [BLANK[0], BLANK[1] - vp.h + 120]);
    const w2 = await world();
    await K.ctrl('z');
    await wait(300);
    const flash = new Set();
    for (let i = 0; i < 12; i++) {
      flash.add(await $(`document.querySelector('.node.flash')?.dataset.nodeId ?? null`));
      await wait(60);
    }
    const b = await R('B');
    return [w0 === w1 && w2 !== (await world()) && b.y > vp.t && b.y + b.h < vp.t + vp.h && flash.has('B'), { same: w0 === w1, b, flash: [...flash] }];
  });
  c('T24', '撤销删除：选中恢复的那些', async () => {
    await click(...at(await R('A')));
    await K.del();
    await wait(300);
    await K.ctrl('z');
    await wait(400);
    return [(await selected()).join() === 'A' && (await shown('A1')), await selected()];
  });
  c('T25', '删掉以后接着按方向键：从旁边那个开始；再按 Delete 不会多删', async () => {
    await click(...at(await R('B')));
    await K.del();
    await wait(300);
    const n1 = Object.keys(await db()).length;
    await K.del();
    await wait(200);
    const n2 = Object.keys(await db()).length;
    await K.arrow('Down');
    return [n1 === n2 && (await selected()).join() === 'C', { n1, n2, sel: await selected() }];
  });
  c('T26', '粘贴别处复制来的列表：按缩进变成一棵树，[ ] 是待办；普通文字还是一个节点', async () => {
    await click(...BLANK);
    await fire('paste', '- 搬家\n  - [ ] 纸箱\n    - 大号\n  - [x] 胶带');
    await wait(400);
    const d = await db();
    const f = (t) => Object.values(d).find((x) => x.title === t);
    const [a, b, c1, e] = ['搬家', '纸箱', '大号', '胶带'].map(f);
    const tree = a && a.date === T && a.parentId === null && b?.parentId === a.id && b.type === 'todo' && c1?.parentId === b.id && e?.parentId === a.id && e.status === 'done';
    const t = await toast();
    const n0 = Object.keys(d).length;
    await click(...BLANK);
    await fire('paste', '就是一段话\n第二行');
    await wait(300);
    const d2 = await db();
    return [!!tree && t === '已粘贴 4 项' && Object.keys(d2).length === n0 + 1 && Object.values(d2).some((x) => x.title === '就是一段话\n第二行'), { tree, t }];
  });
  c('T27', '编辑正文时地点、时刻还在卡片上，卡片不缩', async () => {
    const r0 = await R('D');
    await dbl(...at(r0));
    const info = await json(`(() => { const e = document.querySelector('[data-node-id="D"]'); return { place: e.querySelector('.place')?.textContent ?? null, time: e.textContent.includes('23:59') }; })()`);
    const r1 = await R('D');
    await K.esc();
    return [info.place === '3楼' && info.time && Math.abs(r1.h - r0.h) < 1.5, { info, h: [r0.h, r1.h], w: [r0.w, r1.w] }];
  });
  c('T28', '折叠着的父节点：搜到里面的子项，跳过去会展开；撤销又收起', async () => {
    await K.ctrl('f');
    await type('大号');
    await wait(300);
    await K.enter();
    await wait(800);
    const a = (await db()).P.collapsed;
    await K.ctrl('z');
    await wait(400);
    return [a === false && (await db()).P.collapsed === true && (await foldText('P')) === '+3', { a, fold: await foldText('P') }];
  }, TREE.map((n) => (n.id === 'P' ? { ...n, collapsed: true } : n)));

  c('T29', '提示条不挡刚打开的菜单；滚轮滚画布时菜单收掉', async () => {
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 900, height: 560, deviceScaleFactor: 0, mobile: false });
    await wait(400);
    await click(...at(await R('C')));
    await K.del();
    await wait(300);
    const tip = await json(`(() => { const r = document.querySelector('.toast').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`);
    await click(tip[0] - 20, vp.t + 300, { button: 'right' });
    const onTop = await $(`!!document.elementFromPoint(${tip[0]}, ${tip[1]})?.closest('.ctxmenu')`);
    const fits = await json(`(() => { const r = document.querySelector('.ctxmenu').getBoundingClientRect(); return [Math.round(r.top), Math.round(r.bottom), innerHeight]; })()`);
    await mouse('mouseWheel', vp.l + 40, vp.t + 300, { deltaX: 0, deltaY: 120 });
    await wait(400);
    const closed = !(await menu());
    await cdp.send('Emulation.clearDeviceMetricsOverride');
    await wait(300);
    return [onTop && fits[0] >= 0 && fits[1] <= fits[2] && closed, { onTop, fits, closed }];
  }, Array.from({ length: 3 }, (_, i) => node({ id: 'Z' + i, title: '占地方', order: 20 + i })));
  c('T30', '最小窗口（900 宽）：顶栏不折行、不溢出，跨年时月份名变长也放得下', async () => {
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 900, height: 560, deviceScaleFactor: 0, mobile: false });
    await wait(300);
    const info = await json(`(() => {
      const badge = document.querySelector('.test-badge');
      const label = document.querySelector('.month-label');
      const text = label.textContent;
      badge.style.display = 'none';
      label.textContent = '2027 年 12 月';
      const bar = document.querySelector('.topbar');
      const tall = [...bar.querySelectorAll('.tab, .tool')].filter((e) => e.scrollHeight > 33).map((e) => e.textContent);
      const right = Math.round(document.querySelector('.winctl').getBoundingClientRect().right);
      const out = { tall, right, scroll: bar.scrollWidth, w: innerWidth };
      badge.style.display = '';
      label.textContent = text;
      return out;
    })()`);
    await cdp.send('Emulation.clearDeviceMetricsOverride');
    await wait(300);
    return [info.tall.length === 0 && info.right <= info.w && info.scroll <= info.w, info];
  });

  // ── 缩放 ──
  const ctrlWheel = async (n, dy = 100, p) => {
    for (let i = 0; i < n; i++) {
      await mouse('mouseWheel', ...p, { deltaX: 0, deltaY: dy, modifiers: M.ctrl });
      await wait(60);
    }
  };
  /** 一边做一边每帧记下：这张卡片的中心在哪、现在的比例 */
  const watch = async (id, fn) => {
    await $(`(() => {
      window.__t = [];
      const z = (s) => Number(/scale\\(([\\d.e-]+)\\)/.exec(document.querySelector(s).style.transform)?.[1] ?? 1);
      const f = () => {
        if (!window.__t) return;
        const r = document.querySelector('.cam:not(.off) .node[data-node-id="${id}"]')?.getBoundingClientRect();
        window.__t.push([r ? r.left + r.width / 2 : null, r ? r.top + r.height / 2 : null, z('.cam') * z('.world')]);
        requestAnimationFrame(f);
      };
      f();
      return 1;
    })()`);
    await fn();
    return json(`(() => { const t = window.__t; window.__t = null; return t; })()`);
  };
  /** 离画布中间最近的那张卡片 */
  const nearMid = () => json(`(() => { const c = document.querySelector('.canvas').getBoundingClientRect(); const X = c.left + c.width / 2, Y = c.top + c.height / 2; let b = null, d = 1e9; for (const e of document.querySelectorAll('.node[data-node-id]')) { const r = e.getBoundingClientRect(); const x = r.left + r.width / 2, y = r.top + r.height / 2; if (Math.hypot(x - X, y - Y) < d) { d = Math.hypot(x - X, y - Y); b = { id: e.dataset.nodeId, x, y }; } } return b; })()`);
  const nodeUnder = (p) => $(`document.elementFromPoint(${p[0]}, ${p[1]})?.closest('[data-node-id]')?.dataset.nodeId ?? null`);
  const zoomText = () => $(`document.querySelector('button.tool.zoom')?.textContent`);
  const HISTORY = Array.from({ length: 80 }, (_, i) => node({ id: 'H' + i, title: '以前的事 ' + i, date: day(-3 - i), order: 1 }));
  c('Z1', '滚轮缩放的每一帧，指针下的卡片都不动；滚到两个月以前也一样', async () => {
    const worst = [];
    for (const far of [false, true]) {
      if (far) {
        for (let i = 0; i < 8; i++) await mouse('mouseWheel', ...BLANK, { deltaX: 0, deltaY: -1200, modifiers: M.shift });
        await wait(900);
      }
      const n = await nearMid();
      const t = await watch(n.id, async () => {
        await ctrlWheel(2, 100, [n.x, n.y]);
        await wait(500);
        await ctrlWheel(4, -100, [n.x, n.y]);
        await wait(700);
      });
      worst.push({ id: n.id, frames: t.length, off: Math.max(...t.map((p) => Math.hypot(p[0] - n.x, p[1] - n.y))), zooms: new Set(t.map((p) => p[2].toFixed(3))).size });
    }
    return [worst.every((w) => w.off < 1.6 && w.zooms > 10) && worst[1].id.startsWith('H'), worst];
  }, HISTORY);
  c('Z2', '缩到只剩标题、缩到概览再放回来：指针下还是那张卡片，来回一趟回到原处', async () => {
    const n = await nearMid();
    const p = [n.x, n.y];
    const out = { id: n.id };
    await ctrlWheel(3, 100, p);
    await wait(700);
    out.compact = [await zoomText(), await nodeUnder(p), await $(`!!document.querySelector('.node.compact')`)];
    await ctrlWheel(3, 100, p);
    await wait(800);
    out.overview = [await zoomText(), await $(`document.querySelectorAll('.node[data-node-id]').length`), await $(`document.querySelectorAll('.ov-col').length > 0`)];
    await ctrlWheel(3, -100, p);
    await wait(800);
    out.back = [await zoomText(), await $(`document.querySelectorAll('.ov-col').length`)];
    await ctrlWheel(3, -100, p);
    await wait(800);
    const r = await R(n.id);
    out.home = [await zoomText(), Math.round(r.cx - n.x), Math.round(r.cy - n.y)];
    const ok = out.compact[0] === '64%' && out.compact[1] === n.id && out.compact[2] && out.overview[0] === '41%' && out.overview[1] === 0 && out.overview[2];
    // 概览里只分得清哪一天：左右回到这一天的同一处，上下以主干为准，差几个像素正常
    return [ok && out.back[0] === '64%' && out.back[1] === 0 && out.home[0] === '100%' && Math.abs(out.home[1]) < 30 && Math.abs(out.home[2]) < 60, out];
  });
  c('Z3', '只剩标题来回一趟：分毫不差；卡片的内容只是藏起来，没有拆掉重建', async () => {
    const n = await nearMid();
    const p = [n.x, n.y];
    await $(`document.querySelector('[data-node-id="${n.id}"] .whole').__same = 1`);
    const t = await watch(n.id, async () => {
      await ctrlWheel(3, 100, p);
      await wait(700);
    });
    const hidden = await $(`getComputedStyle(document.querySelector('[data-node-id="${n.id}"] .whole')).display`);
    await ctrlWheel(3, -100, p);
    await wait(800);
    const r = await R(n.id);
    const same = await $(`document.querySelector('[data-node-id="${n.id}"] .whole').__same === 1`);
    // 换档时卡片变小一圈，中心会挪一点点，但不会跳走
    const off = Math.max(...t.map((q) => Math.hypot(q[0] - n.x, q[1] - n.y)));
    return [hidden === 'none' && same && Math.hypot(r.cx - n.x, r.cy - n.y) < 1.5 && off < 40, { hidden, same, home: [r.cx - n.x, r.cy - n.y], off }];
  });
  c('Z4', '缩放停下来：按停住的比例重新画清楚，对准屏幕像素', async () => {
    const n = await nearMid();
    const out = [];
    for (const [k, dy] of [[1, 100], [5, -100], [2, 100]]) {
      await ctrlWheel(k, dy, [n.x, n.y]);
      const moving = await $(`document.querySelector('.cam').style.transform`);
      await wait(900);
      out.push(await json(`(() => { const m = /translate3d\\(([-\\d.e]+)px, ([-\\d.e]+)px, 0(?:px)?\\) scale\\(([\\d.e-]+)\\)/.exec(document.querySelector('.cam').style.transform); const w = Number(/scale\\(([\\d.e-]+)\\)/.exec(document.querySelector('.world').style.transform)[1]); const d = devicePixelRatio; return { left: Number(m[3]), drawn: Math.round(w * 100) + '%', text: document.querySelector('button.tool.zoom').textContent, sub: [Number(m[1]) * d, Number(m[2]) * d].map((v) => Math.abs(v - Math.round(v)) < 0.01), moving: ${JSON.stringify(moving)} }; })()`));
    }
    return [out.every((o) => o.left === 1 && o.drawn === o.text && o.sub.every(Boolean)) && out.some((o) => !/scale\(1\)$/.test(o.moving)), out];
  });
  c('Z5', '概览里点一天：从概览一路放大到那一天，不是一下子跳过去', async () => {
    const n = await nearMid();
    await ctrlWheel(7, 100, [n.x, n.y]);
    await wait(900);
    const bar = await json(`(() => { const r = document.querySelector('.ov-hit[data-day="${day(2)}"]').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`);
    const t = await watch('F', async () => {
      await click(...bar, { after: 1000 });
    });
    const z = t.map((q) => q[2]);
    const step = Math.max(...z.slice(1).map((v, i) => v / z[i]));
    const off = await json(`(() => { const r = document.querySelector('.pill[data-date="${day(2)}"]').getBoundingClientRect(); return Math.round(r.left + r.width / 2 - ${vp.l + vp.w / 2}); })()`);
    return [z[0] < 0.4 && z.at(-1) === 1 && z.every((v, i) => !i || v >= z[i - 1] - 1e-6) && new Set(z.map((v) => v.toFixed(3))).size > 8 && step < 1.5 && Math.abs(off) < 3, { from: z[0], to: z.at(-1), kinds: new Set(z.map((v) => v.toFixed(3))).size, step, off }];
  });
  c('Z6', '按住右键拖着画布时滚轮缩放：抓着的那一点一直在指针下', async () => {
    const n = await nearMid();
    let p = [n.x, n.y];
    const move = async (dx, dy) => {
      for (let i = 1; i <= 8; i++) {
        await mouse('mouseMoved', p[0] + (dx * i) / 8, p[1] + (dy * i) / 8, { button: 'right', buttons: 2 });
        await wait(12);
      }
      p = [p[0] + dx, p[1] + dy];
    };
    await mouse('mouseMoved', ...p);
    await mouse('mousePressed', ...p, { button: 'right', buttons: 2 });
    const off = [];
    const look = async () => {
      const r = await R(n.id);
      off.push(Math.round(Math.hypot(r.cx - p[0], r.cy - p[1])));
    };
    await move(60, 30);
    await look();
    for (let i = 0; i < 2; i++) {
      await mouse('mouseWheel', ...p, { deltaX: 0, deltaY: 100, modifiers: M.ctrl, button: 'right', buttons: 2 });
      await wait(60);
    }
    await move(40, -30);
    await wait(600);
    await look();
    await move(-80, 20);
    await look();
    await mouse('mouseReleased', ...p, { button: 'right' });
    await wait(300);
    return [off.every((d) => d < 4) && (await zoomText()) === '74%' && !(await menu()), { off, zoom: await zoomText() }];
  });
  c(
    'Z7',
    '缩到只剩标题、列在未定里时，文字节点不露出 Markdown 记号',
    async () => {
      const n = await nearMid();
      await ctrlWheel(3, 100, [n.x, n.y]);
      await wait(700);
      const out = await json(`(() => { const t = (id) => { const e = document.querySelector('.node.compact[data-node-id="' + id + '"] > .title'); return e && [e.textContent, e.scrollWidth <= e.clientWidth]; }; return { text: t('MT'), todo: t('MD'), undated: [...document.querySelectorAll('.u-title')].map((e) => e.textContent) }; })()`);
      return [out.text?.[0] === '粗体标题' && out.text[1] && out.todo?.[0] === '**待办**' && out.undated.includes('未定的标题') && !out.undated.some((t) => t.includes('#')), out];
    },
    [
      node({ id: 'MT', type: 'text', title: '**粗体标题**\n> 引用', date: day(0), order: 90 }),
      node({ id: 'MD', type: 'todo', title: '**待办**', date: day(0), order: 91 }),
      node({ id: 'MU', type: 'text', title: '## 未定的标题', date: null, order: 90 }),
    ],
  );

  // ── 跑 ──
  for (const [i, t] of cases.entries()) {
    if (only && !only.has(t.id)) continue;
    if (part && i % Number(part[2]) !== Number(part[1]) - 1) continue;
    let ok = false;
    let detail;
    try {
      await reset(t.extra);
      [ok, detail] = await t.fn();
    } catch (err) {
      detail = { error: String(err?.message ?? err) };
    }
    results.push({ id: t.id, ok, name: t.name, detail });
    console.log(`${ok ? '✓' : '✗'} ${t.id} ${t.name}${ok ? '' : '  ' + JSON.stringify(detail)}`);
  }
  await cdp.send('Page.captureScreenshot', { format: 'png' }).then((r) => writeFileSync(join(tmpdir(), `lifeline-qa-last${part ? '-' + part[1] : ''}.png`), Buffer.from(r.result.data, 'base64')));
  // 正常关窗口退出：-wal 应该并回主库、清空
  if (!only) {
    await cdp.evaluate(`window.__TAURI_INTERNALS__.invoke('plugin:window|close', { label: 'main' })`).catch(() => {});
    const exited = await new Promise((res) => {
      const t = setTimeout(() => res(false), 8000);
      app.once('exit', () => {
        clearTimeout(t);
        res(true);
      });
    });
    const { statSync, existsSync } = await import('node:fs');
    const size = (f) => (existsSync(join(dataDir, f)) ? statSync(join(dataDir, f)).size : -1);
    const w = { exited, db: size('lifeline.db'), wal: size('lifeline.db-wal'), slowest };
    const ok = w.exited && w.wal <= 0 && w.db > 4096;
    results.push({ id: 'WAL', ok, name: '正常关窗口后 -wal 并回主库', detail: w });
    console.log(`${ok ? '✓' : '✗'} WAL 正常关窗口后 -wal 并回主库  ${JSON.stringify(w)}`);
  }
  cdp.ws.close();
} catch (err) {
  console.log('QA 中断：', String(err?.stack ?? err));
} finally {
  app.kill();
  await wait(800);
  try {
    rmSync(dataDir, { recursive: true, force: true });
  } catch {
    /* WebView2 还没完全退出 */
  }
}
const bad = results.filter((r) => !r.ok);
console.log(`\n共 ${results.length} 组，通过 ${results.length - bad.length}，不通过 ${bad.length}`);
