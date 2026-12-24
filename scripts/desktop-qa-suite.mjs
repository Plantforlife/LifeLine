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
//   设 QA_WEB=1 就改测电脑网页：两边是同一套界面，用示例数据版的网页在无头浏览器里跑一遍同样的，不用先打包
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const src = join(dirname(fileURLToPath(import.meta.url)), '..');
const arg = process.argv[2] ?? '';

// 测网页：先打一份包，在本机发出去。分成几份跑的时候，几份用同一个地址（各开各的浏览器，数据互不影响）
let page = process.env.QA_URL;
let done = () => {};
if (process.env.QA_WEB && !page) {
  const { buildWeb, serveWeb } = await import('./web.mjs');
  const dist = mkdtempSync(join(tmpdir(), 'lifeline-web-'));
  await buildWeb(dist, { demo: true });
  const web = await serveWeb(dist);
  page = web.url;
  done = () => {
    web.close();
    rmSync(dist, { recursive: true, force: true });
  };
}

// 全套：分成几份，每份一个进程、一个窗口、一份自己的临时数据，互不影响。
// 大部分时间在等动画，不占多少 CPU；机器慢就用 QA_PARTS 调小
if (arg === 'all') {
  const { spawn } = await import('node:child_process');
  const N = Number(process.env.QA_PARTS) || 6;
  const outs = await Promise.all(
    Array.from({ length: N }, (_, i) =>
      new Promise((res) => {
        let out = '';
        const p = spawn(process.execPath, [fileURLToPath(import.meta.url), `${i + 1}/${N}`], { env: { ...process.env, ...(page && { QA_URL: page }) } });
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
  done();
  process.exit(fail.length || broken ? 1 : 0);
}

const part = /^(\d+)\/(\d+)$/.exec(arg);
const only = arg && !part ? new Set(arg.split(',')) : null;
const { connect, launch, sweep, waitFor, wait, freePort } = await import(pathToFileURL(join(src, 'scripts', 'cdp.mjs')).href);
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
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const app = page ? (await import('./phone.mjs')).startBrowser(dataDir, PORT, page, ['--window-size=1280,800']) : launch(exe, dataDir, PORT);
/** 网页的示例数据存在哪里（web.mjs 的 DEMO_KEY） */
const KEY = 'lifeline.demo.nodes';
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
    if (page) return json(`JSON.parse(localStorage.getItem('${KEY}') ?? '{}')`);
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
  /** 刷新，等新的那一页出来：旧的那页先做个记号，不然刷新还没真的发生，就在旧页面上接着测了 */
  const refresh = async (first, ready, ms = 15000) => {
    await $(`(async () => { ${first}; window.qaOld = 1; location.reload(); })()`);
    await wait(100);
    await waitFor(cdp, `!window.qaOld && ${ready}`, ms);
  };
  /** board：未定放大成小时间轴，不给就是清单；dock：靠在哪，不给就是右上（每项开跑前都放回去，上一项改过的不带过来） */
  const reset = async (extra = [], { board = false, dock } = {}) => {
    const all = [...SEED, ...extra];
    await $(`sessionStorage.removeItem('qa.tour'); localStorage.setItem('lifeline.settings', JSON.stringify({ ...JSON.parse(localStorage.getItem('lifeline.settings') ?? '{}'), panelBig: ${board}, panelCollapsed: false, panelSize: null, dock: ${dock ? `'${dock}'` : 'undefined'}, keys: undefined, roam: undefined, pace: undefined, wheel: undefined }))`);
    const put = page
      ? `localStorage.setItem('${KEY}', ${JSON.stringify(JSON.stringify(Object.fromEntries(all.map((n) => [n.id, n]))))})`
      : `const inv = window.__TAURI_INTERNALS__.invoke;
      const rows = (await inv('db_load')).map((s) => JSON.parse(s));
      const del = rows.map((n) => ({ id: n.id, before: n, after: null }));
      const add = ${JSON.stringify(all)}.map((n) => ({ id: n.id, before: null, after: n }));
      await inv('db_apply', { changes: [...del, ...add] })`;
    await refresh(put, `document.querySelectorAll('.node[data-node-id]').length >= ${VISIBLE} && !!document.querySelector('.pill.today')`);
    await wait(250);
    await settle();
  };
  const R = (id) => json(`(() => { const e = document.querySelector('[data-node-id="${id}"]'); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height, cx: r.left + r.width / 2, cy: r.top + r.height / 2 }; })()`);
  const at = (r, fx = 0.3) => [r.x + Math.min(40, r.w * fx), r.cy];
  const vp = await json(`(() => { const r = document.querySelector('.canvas').getBoundingClientRect(); return { l: r.left, t: r.top, w: r.width, h: r.height }; })()`);
  const BLANK = [vp.l + 60, vp.t + vp.h - 60];
  const M = { alt: 1, ctrl: 2, shift: 8 };
  const mask = (b) => ({ right: 2, middle: 4, back: 8, forward: 16 })[b] ?? 1;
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
    /** 勾完成 */
    x: () => key('x', 'KeyX', 88, 0, 'x'),
    /** 写备注 */
    n: () => key('n', 'KeyN', 78, 0, 'n'),
    f2: () => key('F2', 'F2', 113),
    f1: () => key('F1', 'F1', 112),
    del: () => key('Delete', 'Delete', 46),
    home: () => key('Home', 'Home', 36),
    end: (m = 0) => key('End', 'End', 35, m),
    tick: () => key('`', 'Backquote', 192, 0, '`'),
    digit: (n) => key(String(n), `Digit${n}`, 48 + n, 0, String(n)),
    arrow: (d) => key(`Arrow${d}`, `Arrow${d}`, { Left: 37, Up: 38, Right: 39, Down: 40 }[d]),
    ctrl: (ch, m = 0) => key(ch, `${/\d/.test(ch) ? 'Digit' : 'Key'}${ch.toUpperCase()}`, ch.toUpperCase().charCodeAt(0), M.ctrl | m),
  };
  const type = async (text) => {
    await cdp.send('Input.insertText', { text });
    await wait(150);
  };
  const editing = () => json(`(() => { const e = document.querySelector('.node.editing'); return e ? { id: e.dataset.nodeId, value: e.querySelector('textarea')?.value } : null; })()`);
  const selected = () => json(`[...document.querySelectorAll('.node.selected[data-node-id]')].map((e) => e.dataset.nodeId).sort()`);
  const menu = () => json(`(() => { const m = document.querySelector('.ctxmenu:not([data-out])'); return m ? [...m.querySelectorAll('.menu-item-btn')].map((b) => b.querySelector('.menu-text-line').textContent.trim()) : null; })()`);
  const toast = () => $(`document.querySelector('.toast:not([data-out]) .toast-text')?.textContent ?? null`);
  /** 画布的变换：.cam 管平移和临时放大缩小，.world 是按几倍画的；合起来写成一个，好比较、好取数 */
  const world = () => $(`(() => { const c = document.querySelector('.cam')?.style.transform ?? ''; const w = document.querySelector('.world')?.style.transform ?? ''; const z = (t) => Number(/scale\\(([\\d.e-]+)\\)/.exec(t)?.[1] ?? 1); return c.replace(/scale\\(.*/, '') + 'scale(' + (z(c) * z(w)).toFixed(4) + ')'; })()`);
  const focusField = () => $(`document.activeElement?.closest('[data-field]')?.dataset.field ?? document.activeElement?.dataset?.field ?? (document.activeElement?.className || document.activeElement?.tagName)`);
  const undoEnabled = () => $(`!document.querySelector('button[aria-label="撤销"]')?.disabled`);
  const live = () => $(`document.querySelectorAll('.node[data-node-id]').length`);
  const fire = (type, text) => json(`(() => { const dt = new DataTransfer(); ${text ? `dt.setData('text/plain', ${JSON.stringify(text)});` : ''} const e = new ClipboardEvent('${type}', { clipboardData: dt, bubbles: true, cancelable: true }); document.dispatchEvent(e); return { prevented: e.defaultPrevented, text: dt.getData('text/plain') }; })()`);

  // ── 用例 ──
  const cases = [];
  const c = (id, name, fn, extra, opts) => cases.push({ id, name, fn, extra, opts });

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
    await $(`document.querySelector('.cal-day[aria-label="${target}"]')?.click()`);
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
    return [await $(`!!document.querySelector('.attrs[data-kind="list"]')`), { u }];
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
  const inView = (id) => json(`(() => { const e = document.querySelector('.node[data-node-id="${id}"]'); const c = document.querySelector('.canvas').getBoundingClientRect(); if (!e) return false; const r = e.getBoundingClientRect(); return r.left >= c.left && r.right <= c.right && r.top >= c.top && r.bottom <= c.bottom; })()`);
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
  c('S7', '在搜索框里按 Delete、Ctrl+A、空格、X、D：不会动到画布', async () => {
    await click(...at(await R('B')));
    const w0 = await world();
    await K.ctrl('f');
    await type('abc');
    await K.del();
    await K.space();
    await K.x();
    await key('d', 'KeyD', 68, 0, 'd');
    await K.ctrl('a');
    await key('Backspace', 'Backspace', 8);
    await wait(200);
    const v = await $(`document.querySelector('.search-pop input')?.value`);
    await K.esc();
    await wait(200);
    const d = await db();
    return [!!d.B && d.B.status === 'todo' && v === '' && (await selected()).join() === 'B' && (await world()) === w0, { v, B: !!d.B, status: d.B?.status, sel: await selected() }];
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
    return [await $(`!!document.querySelector('.attrs')`), { focus: await focusField() }];
  });
  c('B3', 'X：待办勾完成，文字没反应；空格不再勾', async () => {
    await click(...at(await R('B')));
    await K.x();
    await click(...at(await R('A')));
    await K.x();
    await click(...at(await R('C')));
    await K.space();
    await wait(200);
    const d = await db();
    return [d.B.status === 'done' && d.A.status === 'todo' && d.C.status === 'todo', { B: d.B.status, A: d.A.status, C: d.C.status }];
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
    const help = () => $(`!!document.querySelector('.help-backdrop:not([data-out]) .help')`);
    const h1 = await help();
    await K.esc();
    await key('?', 'Slash', 191, M.shift, '?');
    const h2 = await help();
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
  c('C5', '待办的备注显示成小字', async () => {
    await dbl(...at(await R('B')));
    await K.end(M.ctrl);
    await K.enter(M.shift);
    await type('小字');
    await K.enter();
    await wait(200);
    return [await $(`[...document.querySelectorAll('[data-node-id="B"] .small')].some((e) => e.textContent.includes('小字'))`), { title: (await db()).B.title }];
  });
  c('C6', '日程、待办里 Shift+回车是去写备注；备注里 Shift+回车换行，回车保存；卡片上显示成小字', async () => {
    await dbl(...at(await R('D')));
    await K.end(M.ctrl);
    await K.enter(M.shift);
    await type('带周报');
    await K.enter(M.shift);
    await type('提前十分钟到');
    await K.enter();
    const ended = !(await editing());
    await wait(200);
    const { title, note } = (await db()).D;
    const small = await $(`document.querySelector('[data-node-id="D"] .note, [data-node-id="D"] .small')?.innerText ?? ''`);
    return [ended && title === '日程D' && note === '带周报\n提前十分钟到' && small.includes('带周报') && small.includes('提前十分钟到'), { ended, title, note, small }];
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
    return [(await $(`!!document.querySelector('.attrs')`)) && (await focusField()) === 'type', { focus: await focusField() }];
  });
  c('D2-D5', '数字 2 换待办；Tab 到日期打「明天」；时刻打 930；回车', async () => {
    await dbl(...at(await R('A')));
    await K.tick();
    await K.digit(2);
    const fields = await json(`[...document.querySelectorAll('.attrs [data-field]')].map((e) => e.dataset.field)`);
    for (let i = 0; i < 8 && (await focusField()) !== 'date'; i++) await K.tab();
    await type('明天');
    const hint = await $(`document.querySelector('.attrs [data-field="date"]')?.closest('.q-ctl')?.querySelector('.q-hint')?.textContent ?? null`);
    for (let i = 0; i < 8 && (await focusField()) !== 'time'; i++) await K.tab();
    await type('930');
    await K.enter();
    await wait(300);
    const d = (await db()).A;
    return [d.type === 'todo' && d.date === day(1) && d.time === '09:30' && !(await $(`!!document.querySelector('.attrs')`)), { fields, hint, type: d.type, date: d.date, time: d.time }];
  });
  c('D6', '中文输入法下按 `（打出「·」）：也能开快填，正文不多「·」', async () => {
    await dbl(...at(await R('A')));
    await K.end(M.ctrl);
    await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Process', code: 'Backquote', windowsVirtualKeyCode: 229 });
    await cdp.send('Input.insertText', { text: '·' });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: '`', code: 'Backquote', windowsVirtualKeyCode: 192 });
    await wait(250);
    const quick = await $(`!!document.querySelector('.attrs')`);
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
    const quick = await $(`!!document.querySelector('.attrs')`);
    const val = (await editing())?.value;
    await K.enter();
    return [!quick && (await db()).A.title === '节点A`', { quick, val, title: (await db()).A.title }];
  });
  c('D8', '认不出来的日期：标红、不乱改', async () => {
    await dbl(...at(await R('B')));
    await K.tick();
    for (let i = 0; i < 8 && (await focusField()) !== 'date'; i++) await K.tab();
    await type('啦啦啦');
    const bad = await $(`!!document.querySelector('.attrs .q-hint.bad')`);
    await K.tab();
    await K.esc();
    await K.esc();
    return [bad && (await db()).B.date === T, { bad, date: (await db()).B.date }];
  });

  c('D8b', '点进日期：原来的字先选中，再点一下才放光标，重新点进来直接打就换掉；地点是点哪里就从哪里接着写', async () => {
    const into = async (k) => {
      const [x, y] = await json(`(() => { const r = document.querySelector('.attrs [data-field="${k}"]').getBoundingClientRect(); return [r.left + 20, r.top + r.height / 2]; })()`);
      await click(x, y);
      return json(`(() => { const e = document.activeElement; const n = e.selectionEnd - e.selectionStart; return [e.dataset.field, n === e.value.length ? '全选' : n ? '选了一段' : '光标']; })()`);
    };
    await dbl(...at(await R('LOC')));
    await K.tick();
    const got = [await into('date'), await into('date'), await into('location'), await into('date')];
    await type('明天');
    await K.enter();
    await wait(300);
    const { date, location } = (await db()).LOC;
    return [same(got, [['date', '全选'], ['date', '光标'], ['location', '光标'], ['date', '全选']]) && date === day(1) && location === '河边老地方', { got, date, location }];
  }, [node({ id: 'LOC', title: '看展', type: 'event', date: T, order: 9, location: '河边老地方' })]);

  c('D8c', '点属性面板里某一行的名字：光标停在那一格', async () => {
    await dbl(...at(await R('LOC')));
    await K.tick();
    const got = [];
    for (const k of ['location', 'date']) {
      const [x, y, on] = await json(`(() => { const r = document.querySelector('.attrs [data-line="${k}"]').getBoundingClientRect(); const [x, y] = [r.left + 14, r.top + r.height / 2]; return [x, y, !!document.elementFromPoint(x, y).closest('input')]; })()`);
      await click(x, y);
      got.push([on, await $(`document.activeElement.dataset.field ?? document.activeElement.tagName`)]);
    }
    return [same(got, [[false, 'location'], [false, 'date']]), got];
  }, [node({ id: 'LOC', title: '看展', type: 'event', date: T, order: 9, location: '河边老地方' })]);

  c('D9-D10', '选中多个：提示条、` 弹批量编辑', async () => {
    await click(...at(await R('A')));
    await click(...at(await R('B')), { button: 'right', modifiers: M.shift });
    await click(...at(await R('C')), { button: 'right', modifiers: M.shift });
    const bar = await $(`document.querySelector('.selbar')?.textContent ?? null`);
    await key('`', 'Backquote', 192);
    const head = await $(`document.querySelector('.attrs')?.textContent?.slice(0, 12) ?? null`);
    return [!!bar && /3/.test(bar) && /批量编辑 3 项/.test(head ?? ''), { bar, head }];
  });
  c('D11-D12', '批量：属性标「1/3」、「多个值」；改颜色一起变', async () => {
    await click(...at(await R('A')));
    await click(...at(await R('B')), { button: 'right', modifiers: M.shift });
    await click(...at(await R('C')), { button: 'right', modifiers: M.shift });
    await key('`', 'Backquote', 192);
    const counts = await json(`[...document.querySelectorAll('.attrs .q-count')].map((e) => e.textContent)`);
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
    await K.x();
    await wait(400);
    const next = Object.values(await db()).filter((x) => x.title === '倒垃圾');
    await click(...at(await R('RK')));
    await K.x();
    await wait(400);
    const dialog = await $(`document.querySelector('.dialog, [role="dialog"]')?.textContent?.slice(0, 40) ?? null`);
    await K.esc();
    return [next.length === 2 && !!dialog, { series: next.map((x) => [x.date, x.status]), dialog }];
  }, [
    node({ id: 'RP', title: '倒垃圾', type: 'todo', order: 5, repeat: { freq: 'daily', interval: 1, anchor: T }, seriesId: 'S1' }),
    node({ id: 'RK', title: '每周采购', type: 'todo', order: 4, repeat: { freq: 'weekly', interval: 1, anchor: T }, seriesId: 'S2' }),
    node({ id: 'RK1', title: '鸡蛋', type: 'todo', order: 1, parentId: 'RK' }),
  ]);

  c('F2', '设置里有「到时刻发系统通知」开关', async () => {
    await $(`document.querySelector('button[aria-label="设置"]')?.click()`);
    await wait(300);
    const box = await $(`!!document.querySelector('.settings [role="switch"][aria-label="到时刻发系统通知"]')`);
    await K.esc();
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
    const input = await json(`(() => { const r = document.querySelector('.panel .panel-input').getBoundingClientRect(); return [r.left + 20, r.top + r.height / 2]; })()`);
    await click(...input);
    await type('新的未定');
    await click(...BLANK);
    await wait(300);
    return [box && Object.values(await db()).some((x) => x.title === '新的未定' && x.date === null), { box }];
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
  const shown = (id) => $(`!!document.querySelector('[data-node-id="${id}"]')`);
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
    const r = await json(`({ rows: [...document.querySelectorAll('.s-row .s-title')].map((e) => e.textContent), marks: [...document.querySelectorAll('.s-row mark')].map((e) => e.textContent), empty: document.querySelector('.search-empty')?.textContent ?? null, lit: [...document.querySelectorAll('.node[data-node-id]:not(.dimmed)')].map((e) => e.dataset.nodeId) })`);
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
    const open = await $(`!!document.querySelector('.attrs')`);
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
  c('T13', '快填右上角「…」：在原处往下多几行，上面的不动，看得到修改历史（网页没有历史，不留空的）；再点收起', async () => {
    await click(...at(await R('B')));
    await K.tick();
    await wait(250);
    const look = () => json(`(() => { const a = document.querySelector('.attrs:not([data-out])'); const r = a.getBoundingClientRect(); return { rows: [...a.querySelectorAll('.q-line')].map((x) => Math.round(x.getBoundingClientRect().top - r.top)).join(), h: Math.round(r.height), acts: [...a.querySelectorAll('.q-more .link-btn')].map((x) => x.textContent).join('|'), past: a.querySelectorAll('.history li').length }; })()`);
    const shut = await look();
    await $(`document.querySelector('.attrs .q-dots').click()`);
    await wait(350);
    const open = await look();
    await $(`[...document.querySelectorAll('.attrs .link-btn')].find((b) => b.textContent === '修改历史')?.click()`);
    await wait(500);
    const { past } = await look();
    await $(`document.querySelector('.attrs .q-dots').click()`);
    await wait(350);
    const again = await look();
    await K.esc();
    const back = await editing();
    return [open.rows === shut.rows && open.h > shut.h + 40 && open.acts === `${page ? '' : '修改历史|'}移到未定|删除` && (page ? past === 0 : past >= 1) && again.h === shut.h && back?.id === 'B', { shut, open, past, again, back }];
  });
  c('N1', '清单里点开属性后，没停在哪一格：Delete 照常删除，Esc 关上', async () => {
    const u = async () => json(`(() => { const r = [...document.querySelectorAll('.u-row')].find((x) => x.textContent.includes('未定U')).getBoundingClientRect(); return [r.left + 60, r.top + r.height / 2]; })()`);
    const open = () => $(`!!document.querySelector('.attrs:not([data-out])')`);
    await click(...(await u()));
    const a = await open();
    await K.esc();
    const b = await open();
    await click(...(await u()));
    await key('Delete', 'Delete', 46);
    await wait(300);
    return [a && !b && !(await db()).U && !(await open()), { a, b, gone: !(await db()).U }];
  });
  c('N2', '属性里：标签按空格变成小块，空着按退格去掉最后一个；日期写「未定」就放到未定里', async () => {
    await click(...at(await R('B')));
    await K.tick();
    for (let i = 0; i < 14 && (await focusField()) !== 'tags'; i++) await K.tab();
    const chips = () => json(`[...document.querySelectorAll('.attrs [data-line="tags"] .q-chip')].map((x) => x.textContent)`);
    await type('甲');
    await key(' ', 'Space', 32, 0, ' ');
    await type('乙');
    await key(' ', 'Space', 32, 0, ' ');
    const two = await chips();
    await key('Backspace', 'Backspace', 8);
    const one = await chips();
    for (let i = 0; i < 14 && (await focusField()) !== 'date'; i++) await K.tab();
    await type('未定');
    await K.enter();
    await wait(350);
    const b = (await db()).B;
    return [two.join() === '#甲,#乙' && one.join() === '#甲' && b.tags.join() === '甲' && b.date === null && !(await $(`!!document.querySelector('.attrs:not([data-out])')`)), { two, one, tags: b.tags, date: b.date }];
  });
  c('T14', '从未定清单里打开的属性：最上面改正文，回车保存、关上，Shift+回车换行', async () => {
    const u = await json(`(() => { const r = [...document.querySelectorAll('.u-row')].find((x) => x.textContent.includes('未定的文字')).getBoundingClientRect(); return [r.left + 60, r.top + r.height / 2]; })()`);
    await click(...u);
    const focus = await $(`document.activeElement?.className ?? ''`);
    await K.tab();
    const at1 = await focusField();
    await K.end();
    await K.enter(M.shift);
    await type('第二行');
    await K.enter();
    await wait(300);
    const t = (await db()).V.title;
    const open = await $(`!!document.querySelector('.attrs:not([data-out])')`);
    return [/attrs-in/.test(focus) && at1 === 'title' && t === '未定的文字\n第二行' && !open, { focus, at1, t, open }];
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
    const hint = await $(`[...document.querySelectorAll('.q-line.active :is(.year-step, .q-hint)')].map((e) => e.textContent).join(' ')`);
    await K.enter();
    await wait(300);
    return [(await db()).B.date === w && (w.slice(0, 4) === T.slice(0, 4) || hint.includes(w.slice(0, 4))), { w, got: (await db()).B.date, hint }];
  });
  c('N3', '改的是一年前的那条：只写月/日还是它那一年，点年份旁边的箭头换一年', async () => {
    const [old, next] = [day(-345), day(-344)];
    const fill = async (act) => {
      await K.tick();
      for (let i = 0; i < 14 && (await focusField()) !== 'date'; i++) await K.tab();
      await act();
      const year = await $(`document.querySelector('.q-line.active .year-step')?.textContent ?? null`);
      await K.enter();
      await wait(500);
      return year;
    };
    await click(...at(await R('B')));
    await fill(() => type(old.replaceAll('-', '/')));
    const a = (await db()).B.date;
    const year = await fill(() => type(md(next)));
    const b = (await db()).B.date;
    const step = async () => click(...(await json(`(() => { const r = document.querySelector('.q-line.active .year-step button:last-child').getBoundingClientRect(); return [r.left + 9, r.top + 10]; })()`)));
    const later = await fill(step);
    const d = (await db()).B.date;
    return [a === old && b === next && year === next.slice(0, 4) && Number(later) === Number(year) + 1 && d === `${later}${next.slice(4)}`, { old, a, b, year, later, d }];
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
    const pop = await $(`!!document.querySelector('.attrs[data-kind="list"]')`);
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
  c('T31', '逾期很多天、一屏放不下，未定靠在左边：停在最近几天，不被它盖住', async () => {
    await $(`[...document.querySelectorAll('.tab')].find((b) => b.textContent.includes('逾期'))?.click()`);
    await wait(600);
    const info = await json(`(() => { const o = document.querySelector('[data-node-id="O"]')?.getBoundingClientRect(); const p = document.querySelector('.panel').getBoundingClientRect(); return { left: o?.left ?? null, right: o?.right ?? null, panel: p.right, w: innerWidth, far: !!document.querySelector('[data-node-id="V14"]') }; })()`);
    return [info.right !== null && info.right <= info.w - 24 && info.left > info.panel && !info.far, info];
  }, Array.from({ length: 15 }, (_, i) => node({ id: 'V' + i, title: '很久以前没做完的事', type: 'todo', date: day(-2 - i), order: 1 })), { dock: 'tl' });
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
    await K.x();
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
      if (badge) badge.style.display = 'none';
      label.textContent = '2027 年 12 月';
      const bar = document.querySelector('.topbar');
      const tall = [...bar.querySelectorAll('.tab, .tool')].filter((e) => e.scrollHeight > 33).map((e) => e.textContent);
      const right = Math.round(bar.lastElementChild.getBoundingClientRect().right);
      const out = { tall, right, scroll: bar.scrollWidth, w: innerWidth };
      if (badge) badge.style.display = '';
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

  // ── 日期时刻的写法、备注、W A S D、未定的小时间轴（1.1.0） ──
  c('W1', '快填里日期写 27/01/12、时刻写 8pm 和 10am：都认得', async () => {
    const yy = String(Number(T.slice(2, 4)) + 1).padStart(2, '0');
    const fill = async (field, text) => {
      await click(...at(await R('B')));
      await K.tick();
      for (let i = 0; i < 14 && (await focusField()) !== field; i++) await K.tab();
      await type(text);
      const hint = await $(`[...document.querySelectorAll('.q-line.active :is(.year-step, .q-hint)')].map((e) => e.textContent).join(' ')`);
      await K.enter();
      await wait(250);
      return hint;
    };
    const hint = await fill('date', `${yy}/01/12`);
    const date = (await db()).B.date;
    await reset();
    await fill('time', '8pm');
    const pm = (await db()).B.time;
    await reset();
    await fill('time', '10am');
    const am = (await db()).B.time;
    return [date === `20${yy}-01-12` && hint.includes(`20${yy}`) && pm === '20:00' && am === '10:00', { date, hint, pm, am }];
  });
  c('W2', '每种类型都有备注：选中按 N 直接写；标题不变；清空就没有了', async () => {
    const out = [];
    for (const id of ['A', 'B', 'C', 'D']) {
      await click(...at(await R(id)));
      await K.n();
      await type(`${id} 的备注`);
      await K.enter();
      await wait(250);
      const n = (await db())[id];
      out.push([n.title, n.note, await $(`document.querySelector('[data-node-id="${id}"]').innerText.includes('${id} 的备注')`)]);
    }
    await click(...at(await R('C')));
    await K.n();
    await K.ctrl('a');
    await K.del();
    await K.enter();
    await wait(250);
    const gone = (await db()).C.note;
    return [same(out, ['节点A', '待办B', '购物C', '日程D'].map((t) => [t, `${t.slice(-1)} 的备注`, true])) && gone === '', { out, gone }];
  });
  c('W3', '属性面板、快填里都能写备注', async () => {
    await click(...at(await R('B')));
    await K.tick();
    for (let i = 0; i < 14 && (await focusField()) !== 'note'; i++) await K.tab();
    const f = await focusField();
    await type('快填里写的');
    await K.enter();
    await wait(250);
    const a = (await db()).B.note;
    const u = await json(`(() => { const r = [...document.querySelectorAll('.u-row')].find((x) => x.textContent.includes('未定U')).getBoundingClientRect(); return [r.left + 60, r.top + r.height / 2]; })()`);
    await click(...u);
    await $(`document.querySelector('.attrs [data-field="note"]')?.focus()`);
    await type('浮层里写的');
    await K.esc();
    await K.esc();
    await wait(250);
    return [f === 'note' && a === '快填里写的' && (await db()).U.note === '浮层里写的', { f, a, u: (await db()).U.note }];
  });
  /** 按住一个键一会儿，系统会一直重复 */
  const holdKey = async (code, ms, mods = 0) => {
    const k = code.slice(3).toLowerCase();
    const ev = (type, more = {}) => cdp.send('Input.dispatchKeyEvent', { type, key: k, code, windowsVirtualKeyCode: code.charCodeAt(3), modifiers: mods, ...(type === 'keyUp' ? {} : { text: k }), ...more });
    await ev('keyDown');
    for (const t0 = Date.now(); Date.now() - t0 < ms; ) {
      await wait(33);
      await ev('keyDown', { autoRepeat: true });
    }
    await ev('keyUp');
    await wait(450);
  };
  c('W4', '按住 W A S D 推着画布走，松手停下；空格回到今天；正在打字时是打字', async () => {
    const o = [await todayOff()];
    for (const code of ['KeyD', 'KeyA', 'KeyS', 'KeyW']) {
      await holdKey(code, 260);
      o.push(await todayOff());
    }
    const [z, d, a, s, w] = o;
    const w0 = await world();
    await wait(300);
    const still = w0 === (await world());
    await holdKey('KeyD', 500);
    const far = await todayOff();
    await K.space();
    await wait(900);
    const home = await todayOff();
    await dbl(...at(await R('A')));
    await K.end(M.ctrl);
    const w1 = await world();
    await holdKey('KeyD', 120);
    await key(' ', 'Space', 32, 0, ' ');
    const text = (await editing())?.value ?? '';
    const calm = w1 === (await world());
    await K.esc();
    return [d[0] < z[0] - 100 && a[0] > d[0] + 100 && s[1] < a[1] - 100 && w[1] > s[1] + 100 && still && far[0] < -200 && Math.abs(home[0]) < 3 && Math.abs(home[1]) < 3 && /^节点Ad+ $/.test(text) && calm, { o, still, far, home, text, calm }];
  });
  c('W5', '搜得到填过的每一样：时刻、价格、日期、备注、未定的哪一栏', async () => {
    await $(`document.querySelector('.tool[aria-label*="搜索"], button[title*="搜索"]')?.click()`);
    await wait(250);
    const got = {};
    for (const [q, want] of [['23:59', '日程D'], ['11:59pm', '日程D'], ['6.5', '购物C'], [md(day(2)), '后天F'], ['记得带伞', '待办B2'], ['过阵子', '学游泳']]) {
      await $(`document.querySelector('.search-pop input').select()`);
      await type(q);
      await wait(200);
      const rows = await sRows();
      got[q] = rows.some((r) => r.t === want) || rows.map((r) => r.t);
    }
    return [Object.values(got).every((x) => x === true), got];
  }, [node({ id: 'B2', title: '待办B2', type: 'todo', note: '记得带伞', order: 5 }), node({ id: 'SW', title: '学游泳', type: 'todo', date: null, col: 2, order: 1 })]);
  const LOOSE = [
    node({ id: 'L1', title: '没想好1', type: 'todo', date: null, order: 2 }),
    node({ id: 'N1', title: '最近1', type: 'todo', date: null, col: 1, order: 0 }),
    node({ id: 'N2', title: '最近2', type: 'shopping', date: null, col: 1, order: 1 }),
    node({ id: 'N3', title: '最近2的子项', type: 'todo', date: null, col: 1, parentId: 'N2' }),
    node({ id: 'Y1', title: '以后1', date: null, col: 3, order: 0 }),
  ];
  const big = { board: true };
  c('W6', '未定按 U：清单 → 小时间轴 → 收起 → 小时间轴；四栏都在，记得住', async () => {
    const look = () => $(`document.querySelector('.panel.big') ? '大' : document.querySelector('.panel') ? '清单' : document.querySelector('.panel-pill') ? '胶囊' : '没有'`);
    const u = () => key('u', 'KeyU', 85, 0, 'u').then(() => wait(250));
    const seen = [await look()];
    for (let i = 0; i < 3; i++) {
      await u();
      seen.push(await look());
    }
    const cols = await json(`[...document.querySelectorAll('.board .pill.when')].map((e) => e.textContent)`);
    const kept = await json(`JSON.parse(localStorage.getItem('lifeline.settings'))`);
    return [seen.join() === '清单,大,胶囊,大' && cols.join() === '没想好,最近,过阵子,以后' && kept.panelBig === true && kept.panelCollapsed === false, { seen, cols }];
  }, LOOSE);
  c('W7', '小时间轴里拖：换一栏、换先后、放进子项；撤销就回去', async () => {
    const n1 = await R('N1');
    await drag(at(await R('L1')), [n1.x + 30, n1.y - 3]);
    const a = (await db()).L1;
    const said = await toast();
    await K.ctrl('z');
    await wait(300);
    const b = (await db()).L1;
    await drag(at(await R('N2')), [n1.x + 30, n1.y - 3]);
    const { N1, N2 } = await db();
    const y1 = await R('Y1');
    await drag(at(await R('L1')), [y1.cx, y1.cy], { hold: 400 });
    const child = (await db()).L1.parentId;
    return [a.col === 1 && a.date === null && said === '已放到「最近」' && b.col === 0 && N2.order < N1.order && child === 'Y1', { col: a.col, said, back: b.col, order: [N2.order, N1.order], child }];
  }, LOOSE, big);
  c('W8', '小时间轴和大时间轴之间拖：拖出来排到那天，拖进来移到那一栏，子项跟着', async () => {
    const b = await R('B');
    await drag(at(await R('N2')), [b.x + 30, b.y - 3]);
    const out = await db();
    const said = await toast();
    const n1 = await R('N1');
    await drag(at(await R('A')), [n1.x + 30, n1.y - 3]);
    const back = await db();
    return [out.N2.date === T && out.N3.date === T && back.A.date === null && back.A.col === 1 && back.A1.date === null, { out: [out.N2.date, out.N3.date], said, back: [back.A.date, back.A.col, back.A1.date] }];
  }, LOOSE, big);
  c('W9', '点栏名、双击空白在那一栏新建；Alt+→ 换到下一栏；右键菜单里也能换', async () => {
    await $(`[...document.querySelectorAll('.board .pill.when')][2].click()`);
    await wait(300);
    await type('学潜水');
    await K.enter();
    await wait(300);
    const made = Object.values(await db()).find((n) => n.title === '学潜水');
    const y = await R('Y1');
    await dbl(y.x + 30, y.y + y.h + 6);
    await type('去看极光');
    await K.enter();
    await wait(300);
    const more = Object.values(await db()).find((n) => n.title === '去看极光');
    await click(...at(await R('N1')));
    await key('ArrowRight', 'ArrowRight', 39, M.alt);
    await wait(250);
    const next = (await db()).N1.col;
    await click(...at(await R('N1')), { button: 'right' });
    await $(`[...document.querySelectorAll('.ctxmenu .menu-types button')].find((b) => b.textContent === '没想好')?.click()`);
    await wait(300);
    return [made?.col === 2 && made.date === null && more?.col === 3 && next === 2 && (await db()).N1.col === 0, { made: made?.col, more: more?.col, next, menu: (await db()).N1.col }];
  }, LOOSE, big);
  c('W10', '在小时间轴里改正文、加子项、勾完成、用方向键走，都和大时间轴一样', async () => {
    await dbl(...at(await R('N1')));
    await K.end(M.ctrl);
    await type('改过');
    await K.enter(M.ctrl);
    await type('新子项');
    await K.enter();
    await wait(300);
    const d = await db();
    const kid = Object.values(d).find((n) => n.title === '新子项');
    await click(...at(await R('N1')));
    await K.x();
    await K.arrow('Right');
    const to = await selected();
    return [d.N1.title === '最近1改过' && kid?.parentId === 'N1' && kid.date === null && (await db()).N1.status === 'done' && to.length === 1 && to[0] !== 'N1', { title: d.N1.title, kid: kid?.parentId, status: (await db()).N1.status, to }];
  }, LOOSE, big);
  c('W11', '清单里按栏分开写着，拖到时间轴上就排到那天', async () => {
    const heads = await json(`[...document.querySelectorAll('.u-when')].map((e) => e.textContent)`);
    const row = await json(`(() => { const r = [...document.querySelectorAll('.u-row')].find((x) => x.textContent.includes('最近1')).getBoundingClientRect(); return [r.left + 60, r.top + r.height / 2]; })()`);
    const b = await R('B');
    await drag(row, [b.x + 40, b.y + b.h + 4]);
    return [heads.join() === '没想好,最近,以后' && (await db()).N1.date === T, { heads, date: (await db()).N1.date }];
  }, LOOSE);

  // ── 设置 ──
  const SET = '.settings-veil:not([data-out])';
  /** 这个元素的中间，先滚到看得见。expr：在页面里怎么找到它 */
  const spot = (expr) => json(`(() => { const e = ${expr}; if (!e) return null; e.scrollIntoView({ block: 'nearest' }); const r = e.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`);
  const tap = async (expr, after = 300) => {
    const p = await spot(expr);
    if (!p) throw new Error(`找不到 ${expr}，教程在 ${await $(`(() => { const e = document.querySelector('.tour'); return e ? JSON.stringify([e.dataset.stage, e.dataset.act, [...e.querySelectorAll('button')].map((b) => b.textContent.trim())]) : null; })()`)}`);
    await click(...p, { after });
  };
  const gear = () => tap(`document.querySelector('.settings-btn')`);
  const setOn = () => $(`!!document.querySelector('${SET}')`);
  const setPage = async (name) => {
    if (!(await setOn())) await gear();
    await tap(`document.querySelector('${SET} .set-nav [title="${name}"]')`);
  };
  /** 设置里叫这个名字的那一行 */
  const setRow = (name) => `[...document.querySelectorAll('${SET} .set-row')].find((r) => r.querySelector('.set-name').textContent.replace(/\\s/g, '') === '${name}')`;
  const setBtn = (name, text) => `[...${setRow(name)}.querySelectorAll('button')].find((b) => b.textContent.trim() === '${text}')`;
  /** 快捷键那几组里的一行（「操作速查」上面还有一行是打开它的） */
  const keyRow = (name) => setRow(name).replace('.set-row', '.tight .set-row');
  /** 这件事现在有哪几个触发（两个位置，空着的不算） */
  const rowKeys = (name) => json(`[...${keyRow(name)}.querySelectorAll('.key')].map((k) => [...k.querySelectorAll('kbd')].map((x) => x.textContent).join('+')).filter(Boolean)`);
  /** 改这件事的第 i 个触发：点一下那个位置，再 press（按键盘、按鼠标都行） */
  const record = async (name, i, press) => {
    await tap(`${keyRow(name)}.querySelectorAll('.key')[${i}]`, 150);
    await press();
    await wait(260);
  };
  /** 单按一下 Ctrl、Shift 这些：依次按下，再依次松开 */
  const MODS = { Control: [M.ctrl, 17], Alt: [M.alt, 18], Shift: [M.shift, 16] };
  const solo = async (names, { between, hold = 0 } = {}) => {
    let m = 0;
    const ev = (type, k) => cdp.send('Input.dispatchKeyEvent', { type, key: k, code: `${k}Left`, windowsVirtualKeyCode: MODS[k][1], modifiers: m });
    for (const k of names) {
      m |= MODS[k][0];
      await ev('rawKeyDown', k);
    }
    await between?.();
    if (hold) await wait(hold);
    for (const k of names) {
      m &= ~MODS[k][0];
      await ev('keyUp', k);
    }
    await wait(220);
  };
  /** 鼠标上别的键：middle、back、forward */
  const press = (button, p = BLANK, modifiers = 0) => click(...p, { button, modifiers });
  const kept = () => json(`JSON.parse(localStorage.getItem('lifeline.settings'))`);
  const asks = () => $(`document.querySelector('${SET} .set-ask')?.innerText.replace(/\\s+/g, ' ') ?? null`);
  const searching = () => $(`!!document.querySelector('.search-pop:not([data-out])')`);
  /** 真的把 Ctrl 按下去再做（光写着 modifiers 的滚轮，是触控板两指捏合） */
  const withCtrl = async (fn) => {
    const ev = (type, modifiers) => cdp.send('Input.dispatchKeyEvent', { type, key: 'Control', code: 'ControlLeft', windowsVirtualKeyCode: 17, modifiers });
    await ev('rawKeyDown', M.ctrl);
    await fn();
    await ev('keyUp', 0);
  };
  c('G1', '设置：右上角按钮、Ctrl+, 打开；六页都翻得到，选中的底色跟过去；Esc、点外面、再点按钮都关得掉', async () => {
    const seen = [];
    const note = async () => seen.push(await setOn());
    await gear();
    await note();
    const pages = [];
    for (const name of ['画布漫游', '快捷键', '同步', '数据', '关于', '通用']) {
      await setPage(name);
      pages.push(await json(`(() => { const on = document.querySelector('${SET} [role="tab"][aria-selected="true"]'); const [a, b] = [on, document.querySelector('${SET} .set-thumb')].map((e) => e.getBoundingClientRect()); return on.title === '${name}' && Math.abs(a.top - b.top) < 2 && document.querySelector('${SET} .set-page').innerText.length > 3; })()`));
    }
    await K.esc();
    await note();
    await key(',', 'Comma', 188, M.ctrl);
    await wait(200);
    await note();
    await click(...BLANK, { after: 300 });
    await note();
    await gear();
    await note();
    await gear();
    await note();
    await wait(150);
    const left = await $(`document.querySelectorAll('[data-out]').length`);
    return [seen.join() === 'true,false,true,false,true,false' && pages.every(Boolean) && left === 0, { seen, pages, left }];
  });
  c('G2', '设置开着：画布上的键都不管用，选中的、数据、画面都不动', async () => {
    await click(...at(await R('B')));
    await gear();
    const snap = async () => JSON.stringify([await db(), await world(), await selected(), await editing(), await searching()]);
    const was = await snap();
    for (const k of [[' ', 'Space', 32], ['Delete', 'Delete', 46], ['ArrowLeft', 'ArrowLeft', 37], ['x', 'KeyX', 88], ['w', 'KeyW', 87], ['Enter', 'Enter', 13], ['z', 'KeyZ', 90, M.ctrl], ['ArrowLeft', 'ArrowLeft', 37, M.alt], ['Home', 'Home', 36], ['a', 'KeyA', 65, M.ctrl], ['u', 'KeyU', 85], ['Tab', 'Tab', 9, M.shift]]) {
      await $(`document.querySelector('.settings').focus()`);
      await key(...k);
    }
    const now = await snap();
    const inside = await $(`!!document.activeElement.closest('.settings')`);
    await K.esc();
    return [was === now && inside && (await selected()).join() === 'B', { was, now, inside }];
  });
  c('G3', '设置里能搜：中文、拼音、键名都行，搜出来的当场能改；Esc 先清空再关', async () => {
    await gear();
    const look = async (text) => {
      await $(`document.querySelector('.set-find input').select()`);
      await type(text);
      return json(`[...document.querySelectorAll('${SET} .set-page .set-name')].map((e) => e.textContent.replace(/\\s/g, ''))`);
    };
    const wheel = await look('gunlun');
    const combo = await look('ctrl f');
    const none = [await look('没有这个'), await $(`getComputedStyle(document.querySelector('${SET} .set-found ~ .set-none')).display !== 'none'`)];
    const one = await look('进度');
    await tap(`${setRow('父节点上写着子项的进度')}.querySelector('[role="switch"]')`);
    const off = (await kept()).showProgress;
    await tap(`${setRow('父节点上写着子项的进度')}.querySelector('[role="switch"]')`);
    await K.esc();
    const first = [await setOn(), await $(`document.querySelector('.set-find input').value`)];
    await K.esc();
    return [['直接滚', '按住Ctrl滚', '按住Shift滚'].every((x) => wheel.includes(x)) && combo.join() === '搜索' && none[0].length === 0 && none[1] && one.length === 1 && off === false && (await kept()).showProgress && first.join() === 'true,' && !(await setOn()), { wheel, combo, none, one, off, first }];
  });
  c('G4', '最小窗口（900×560）：每一页横着不多出来，滚得到最后一行，关得掉', async () => {
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 900, height: 560, deviceScaleFactor: 0, mobile: false });
    await wait(300);
    await gear();
    const bad = [];
    for (const name of ['画布漫游', '快捷键', '同步', '数据', '关于', '通用']) {
      await setPage(name);
      const v = await json(`(() => { const b = document.querySelector('${SET} .set-body'); b.scrollTop = 1e6; const s = document.querySelector('.settings').getBoundingClientRect(); const last = [...b.querySelectorAll('.set-row, .set-none')].at(-1)?.getBoundingClientRect(); const wide = [...b.querySelectorAll('*')].filter((e) => e.getClientRects().length && !e.closest('svg') && e.getBoundingClientRect().right > s.right + 1).length; return { over: b.scrollWidth - b.clientWidth, wide, last: last.bottom <= s.bottom + 1, fits: s.top >= 0 && s.bottom <= innerHeight && s.left >= 0 && s.right <= innerWidth }; })()`);
      if (v.over > 0 || v.wide || !v.last || !v.fits) bad.push([name, v]);
    }
    await tap(`document.querySelector('${SET} [aria-label="关闭设置"]')`);
    const shut = !(await setOn());
    await cdp.send('Emulation.clearDeviceMetricsOverride');
    await wait(300);
    return [!bad.length && shut, { bad, shut }];
  });

  // ── 改快捷键 ──
  c('G5', '改快捷键：点一下键、按新的就换好，马上管用；提示和速查跟着变；全部恢复', async () => {
    await setPage('快捷键');
    await tap(`${setRow('搜索')}.querySelector('.key')`, 150);
    const waiting = await $(`document.querySelector('${SET} .key-wait')?.textContent`);
    await K.ctrl('k');
    const keys = [await rowKeys('搜索'), (await kept()).keys];
    await K.esc();
    const tip = await $(`document.querySelector('.search-btn').title`);
    await K.ctrl('f');
    const old = await searching();
    await K.ctrl('k');
    const now = await searching();
    await K.esc();
    await K.f1();
    const help = await $(`[...document.querySelectorAll('.help-backdrop:not([data-out]) .help-row')].find((r) => r.textContent.includes('搜索'))?.textContent ?? ''`);
    await K.esc();
    await setPage('快捷键');
    await tap(setBtn('恢复默认', '全部恢复'));
    const back = [await rowKeys('搜索'), Object.keys((await kept()).keys ?? {}).length];
    await K.esc();
    return [waiting === '按一下' && same(keys, [['Ctrl+K'], { find: ['Ctrl+K'] }]) && tip.includes('Ctrl+K') && !old && now && help.includes('K') && !help.includes('F') && same(back, [['Ctrl+F'], 0]), { waiting, keys, tip, old, now, help, back }];
  });
  c('G6', '新的键已经有人用：先问，给它用原来的就空出来；单独恢复会要回来；算了就什么都不变', async () => {
    await setPage('快捷键');
    await record('完成、取消完成', 0, () => K.n());
    const asked = await asks();
    const before = (await kept()).keys;
    await tap(`[...document.querySelectorAll('${SET} .set-ask button')][0]`);
    const taken = [await rowKeys('完成、取消完成'), await rowKeys('写备注')];
    await record('搜索', 0, () => K.ctrl('c'));
    const copy = await asks();
    await tap(`[...document.querySelectorAll('${SET} .set-ask button')][1]`);
    const kept2 = [await rowKeys('搜索'), await rowKeys('复制')];
    await K.esc();
    await click(...at(await R('B')));
    await K.n();
    const done = (await db()).B.status;
    await setPage('快捷键');
    await tap(`${setRow('写备注')}.querySelector('[aria-label$="变回原来的"]')`);
    const back = [await rowKeys('完成、取消完成'), await rowKeys('写备注')];
    await K.esc();
    return [asked.startsWith('N 现在是「写备注」') && !Object.keys(before ?? {}).length && same(taken, [['N'], []]) && copy.startsWith('Ctrl+C 现在是「复制」') && same(kept2, [['Ctrl+F'], ['Ctrl+C']]) && done === 'done' && same(back, [[], ['N']]), { asked, before, taken, copy, kept2, done, back }];
  });
  c('G7', '每件事两个位置：删除本来就是 Delete 和 Backspace；换掉一个、去掉一个、再加一个都行；等着按时 Esc 只是不改了', async () => {
    await setPage('快捷键');
    const slots = await json(`[...document.querySelectorAll('${SET} .tight .set-row')].map((r) => r.querySelectorAll('.key').length)`);
    const two = await rowKeys('删除');
    await record('删除', 0, () => K.esc());
    const calm = [await setOn(), await rowKeys('删除')];
    await tap(`${setRow('删除')}.querySelector('.key')`, 150);
    await tap(`document.querySelector('${SET} .key-slot.recording .icon-btn')`);
    const one = await rowKeys('删除');
    await K.esc();
    await click(...at(await R('B')));
    await K.del();
    const still = !!(await db()).B;
    await key('Backspace', 'Backspace', 8);
    await wait(200);
    const gone = !(await db()).B;
    await setPage('快捷键');
    await record('删除', 1, () => key('F6', 'F6', 117));
    const added = await rowKeys('删除');
    return [slots.length > 25 && slots.every((n) => n === 2) && same(two, ['Delete', 'Backspace']) && same(calm, [true, two]) && same(one, ['Backspace']) && still && gone && same(added, ['Backspace', 'F6']), { slots: slots.length, two, calm, one, still, gone, added }];
  });
  c('G8', '写字的时候也认改过的键：填属性换成 F4，边写边按就打开，再按一次关掉；` 变成打出一个 `，面板的备注里也是', async () => {
    await setPage('快捷键');
    await tap(`${setRow('填属性')}.querySelector('.key')`, 150);
    await key('F4', 'F4', 115);
    await K.esc();
    await dbl(...at(await R('B')));
    await K.end(M.ctrl);
    await key('`', 'Backquote', 192, 0, '`');
    const typed = (await editing())?.value;
    const none = !(await $(`!!document.querySelector('.attrs')`));
    await key('F4', 'F4', 115);
    await wait(150);
    const shown = () => $(`!!document.querySelector('.attrs:not([data-out])')`);
    const open = await shown();
    await key('F4', 'F4', 115);
    await wait(150);
    const shut = [await shown(), (await editing())?.value];
    await key('F4', 'F4', 115);
    await wait(150);
    for (let i = 0; i < 8 && (await focusField()) !== 'note'; i++) await K.tab();
    await key('`', 'Backquote', 192, 0, '`');
    const noted = [await $('document.activeElement.value'), await shown()];
    await K.esc();
    await K.esc();
    return [typed === '待办B`' && none && open && same(shut, [false, '待办B`']) && same(noted, ['`', true]), { typed, none, open, shut, noted }];
  });
  c('G9', '写着字、快填也开着时按 Tab：进快填里填，不去缩进那张卡片', async () => {
    await dbl(...at(await R('B')));
    await K.tick();
    await wait(150);
    await $(`document.querySelector('textarea[data-editor="B"]').focus()`);
    await K.tab();
    const inside = await $(`!!document.activeElement.closest('.attrs')`);
    const parent = (await db()).B.parentId;
    await K.esc();
    await K.esc();
    return [inside && parent === null, { inside, parent }];
  });

  c('G13', '鼠标侧键、中键：录得进去；指着哪张卡片就对着哪张做，不用先选中；再按一次关掉属性，指着另一张就换成那一张的；按住中键拖还是平移', async () => {
    await setPage('快捷键');
    await record('完成、取消完成', 1, () => press('back'));
    await record('填属性', 1, () => press('middle'));
    await record('撤销', 1, () => press('forward', BLANK, M.ctrl));
    const keys = [await rowKeys('完成、取消完成'), await rowKeys('填属性'), await rowKeys('撤销')];
    await K.esc();
    await click(...at(await R('A')));
    await press('back', at(await R('B')));
    const done = [(await db()).B.status, await selected()];
    // 没指着卡片：对着选中的做
    await press('back');
    const again = (await db()).B.status;
    await press('forward', BLANK, M.ctrl);
    const undone = (await db()).B.status;
    await press('middle', at(await R('A')));
    const shown = () => json(`[!!document.querySelector('.attrs:not([data-out])'), document.querySelector('.node.editing')?.dataset.nodeId ?? null]`);
    const open = [await $(`!!document.querySelector('.attrs:not([data-out])')`), await selected()];
    await press('middle', at(await R('A')));
    const twice = await shown();
    await press('middle', at(await R('A')));
    /** 没被面板盖住的另一张 */
    const clear = (not) => $(`[...document.querySelectorAll('.canvas .node[data-node-id]')].find((e) => { const r = e.getBoundingClientRect(); return e.dataset.nodeId !== '${not}' && document.elementFromPoint(r.left + Math.min(40, r.width * 0.3), r.top + r.height / 2)?.closest('[data-node-id]') === e; })?.dataset.nodeId ?? null`);
    const one = await clear('A');
    await press('middle', at(await R(one)));
    const other = [await shown()];
    // 正在面板里打字时也一样
    for (let i = 0; i < 8 && (await focusField()) !== 'date'; i++) await K.tab();
    const field = await focusField();
    const two = await clear(one);
    await press('middle', at(await R(two)));
    other.push(await shown());
    await K.esc();
    await K.esc();
    const was = await world();
    await drag(BLANK, [BLANK[0] + 120, BLANK[1] - 40], { button: 'middle' });
    const moved = [(await world()) !== was, await $(`!!document.querySelector('.attrs:not([data-out])')`)];
    return [same(keys, [['X', '侧键后退'], ['`', '鼠标中键'], ['Ctrl+Z', 'Ctrl+侧键前进']]) && same(done, ['done', ['B']]) && again === 'todo' && undone === 'done' && same(open, [true, ['A']]) && same(twice, [false, 'A']) && !!one && !!two && field === 'date' && same(other, [[true, one], [true, two]]) && same(moved, [true, false]), { keys, done, again, undone, open, twice, one, field, two, other, moved }];
  });
  c('G14', '单按一下 Ctrl、Ctrl+Shift：松开才算；和别的键一起按、中间点了鼠标、按太久、正在打字都不算', async () => {
    await setPage('快捷键');
    await record('操作速查', 1, () => solo(['Control']));
    await record('放大、收起未定', 1, () => solo(['Control', 'Shift']));
    const keys = [await rowKeys('操作速查'), await rowKeys('放大、收起未定')];
    await K.esc();
    const help = async () => {
      const on = await $(`!!document.querySelector('.help-backdrop:not([data-out])')`);
      if (on) await K.esc();
      return on;
    };
    const big = () => $(`!!document.querySelector('.panel.big')`);
    await solo(['Control']);
    const one = [await help(), await big()];
    await solo(['Control', 'Shift']);
    const two = [await help(), await big()];
    await solo(['Control', 'Shift']);
    const not = [];
    await solo(['Control'], { between: () => K.ctrl('0') });
    not.push(await help());
    await solo(['Control'], { between: () => click(...BLANK, { modifiers: M.ctrl }) });
    not.push(await help());
    await solo(['Control'], { hold: 700 });
    not.push(await help());
    await dbl(...at(await R('B')));
    await solo(['Control']);
    not.push(await help());
    const writing = (await editing())?.id;
    await K.esc();
    return [same(keys, [['F1', 'Ctrl'], ['U', 'Ctrl+Shift']]) && same(one, [true, false]) && same(two, [false, true]) && !not.some(Boolean) && writing === 'B', { keys, one, two, not, writing }];
  });
  c('G15', '复制、粘贴、取消也能换：新的键管用，原来的不管用；打字时粘贴到字里', async () => {
    await setPage('快捷键');
    await record('复制', 0, () => key('F8', 'F8', 119));
    await record('粘贴', 1, () => key('F9', 'F9', 120));
    await record('取消、关掉浮层', 0, () => key('q', 'KeyQ', 81, 0, 'q'));
    const keys = [await rowKeys('复制'), await rowKeys('粘贴'), await rowKeys('取消、关掉浮层')];
    await K.esc();
    const open = await setOn();
    await key('q', 'KeyQ', 81, 0, 'q');
    const shut = !(await setOn());
    // 不碰系统剪贴板：换成假的；Ctrl + C / V 看完有没有被拦，也不让浏览器真的去做
    await $(`window.__clip = ''; Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t) => { window.__clip = t; }, readText: async () => window.__clip } }); window.__held = []; window.addEventListener('keydown', (e) => { window.__held.push(e.defaultPrevented); if (e.ctrlKey && /^[cv]$/i.test(e.key)) e.preventDefault(); }); 0`);
    await click(...at(await R('A')));
    // 浏览器自己的复制也不能再做
    await K.ctrl('c');
    await K.ctrl('v');
    const native = await json('window.__held');
    await key('F8', 'F8', 119);
    const clip = await $('window.__clip');
    const n = Object.keys(await db()).length;
    await key('F9', 'F9', 120);
    await wait(250);
    const pasted = Object.keys(await db()).length - n;
    await $(`window.__clip = '别处来的'`);
    await dbl(...at(await R('B')));
    await K.end(M.ctrl);
    await key('F9', 'F9', 120);
    const typed = (await editing())?.value;
    await key('q', 'KeyQ', 81, 0, 'q');
    const letter = (await editing())?.value;
    await K.enter();
    await click(...at(await R('C')));
    await K.esc();
    const kept1 = await selected();
    await key('q', 'KeyQ', 81, 0, 'q');
    return [same(keys, [['F8'], ['Ctrl+V', 'F9'], ['Q']]) && open && shut && same(native, [true, false]) && /节点A/.test(clip) && pasted === 2 && typed === '待办B别处来的' && letter === '待办B别处来的q' && same(kept1, ['C']) && same(await selected(), []), { keys, open, shut, native, clip, pasted, typed, letter, kept1 }];
  });
  c('G16', '写字的时候只认现在的键：新建同级换成 F8、缩进换成 F9 以后，Alt + 回车只是存好，Tab 不缩进也不跳走；速查里跟着写', async () => {
    await setPage('快捷键');
    await record('新建同级', 0, () => key('F8', 'F8', 119));
    await record('变成上一条的子项', 0, () => key('F9', 'F9', 120));
    await K.esc();
    const n = Object.keys(await db()).length;
    await dbl(...at(await R('B')));
    await K.tab();
    const calm = [(await db()).B.parentId, await $('document.activeElement.dataset.editor')];
    await K.enter(M.alt);
    const saved = [await editing(), Object.keys(await db()).length - n];
    await dbl(...at(await R('B')));
    await key('F9', 'F9', 120);
    const into = (await db()).B.parentId;
    await key('F8', 'F8', 119);
    await type('接着写的');
    await K.enter();
    const next = Object.values(await db()).find((x) => x.title === '接着写的')?.parentId;
    await K.f1();
    const says = await json(`[...document.querySelectorAll('.help-sub + .help-rows dt')].map((e) => e.textContent)`);
    await K.esc();
    return [same(calm, [null, 'B']) && same(saved, [null, 0]) && into === 'A' && next === 'A' && same(says, ['Enter', 'F8', 'F9', 'Shift+Enter', 'Esc', '`']), { calm, saved, into, next, says }];
  });
  // ── 画布漫游、滚轮 ──
  c('G10', '画布漫游：关掉就不动；换一个键、换快慢都马上管用；恢复默认', async () => {
    const go = async (code, ms = 240) => {
      // 走到头就停：每次都从今天开始，往右边走（上下没多远就到头了；日子要够多，不然也到头）
      await K.home();
      await wait(500);
      const a = await todayOff();
      await holdKey(code, ms);
      const b = await todayOff();
      return [b[0] - a[0], b[1] - a[1]];
    };
    const out = { on: await go('KeyD') };
    await setPage('画布漫游');
    await tap(`${setRow('画布漫游')}.querySelector('[role="switch"]')`);
    await K.esc();
    out.off = await go('KeyD');
    await setPage('画布漫游');
    await tap(`${setRow('画布漫游')}.querySelector('[role="switch"]')`);
    await tap(`document.querySelector('${SET} .cap.panRight button')`, 150);
    await key('e', 'KeyE', 69, 0, 'e');
    await tap(setBtn('快慢', '快'));
    await K.esc();
    out.old = await go('KeyD');
    out.fast = await go('KeyE');
    await setPage('画布漫游');
    await tap(setBtn('恢复默认', '恢复'));
    const { keys, pace, roam } = await kept();
    await K.esc();
    out.back = await go('KeyD');
    return [out.on[0] < -60 && same(out.off, [0, 0]) && same(out.old, [0, 0]) && out.fast[0] < out.on[0] * 1.3 && out.back[0] < -60 && !Object.keys(keys ?? {}).length && pace === 'mid' && roam, { ...out, keys, pace, roam }];
  }, [2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map((n) => node({ id: `R${n}`, title: `往后第${n}天`, date: day(n) })));
  c('G11', '滚轮三种用法：缩放、上下、左右，直接滚选哪种，占着的那一处就和它对调；触控板捏合一直是缩放', async () => {
    const zoom = () => $(`document.querySelector('button.tool.zoom').textContent`);
    const roll = async (modifiers = 0, deltaY = 100) => {
      await K.home();
      await wait(500);
      const [a, z] = [await todayOff(), await zoom()];
      await mouse('mouseWheel', vp.l + vp.w / 2, vp.t + vp.h / 2, { deltaX: 0, deltaY, modifiers });
      await wait(500);
      const [b, y] = [await todayOff(), await zoom()];
      const what = y !== z ? '缩放' : b[0] !== a[0] ? '左右' : b[1] !== a[1] ? '上下' : '没动';
      await K.ctrl('0');
      await wait(300);
      return what;
    };
    const three = async () => {
      const out = [await roll()];
      await withCtrl(async () => out.push(await roll(M.ctrl)));
      // 捏合是小幅的，键盘上没按着 Ctrl
      return [...out, await roll(M.shift), await roll(M.ctrl, 20)];
    };
    const pick = async (text) => {
      await setPage('画布漫游');
      await tap(setBtn('直接滚', text));
      await K.esc();
    };
    const seen = [await three()];
    await pick('缩放画面');
    seen.push(await three());
    await pick('左右移动');
    seen.push(await three());
    await setPage('画布漫游');
    await tap(setBtn('恢复默认', '恢复'));
    const { wheel } = await kept();
    await K.esc();
    return [same(seen, [['上下', '缩放', '左右', '缩放'], ['缩放', '上下', '左右', '缩放'], ['左右', '上下', '缩放', '缩放']]) && same(wheel, { plain: 'y', ctrl: 'zoom', shift: 'x' }), { seen, wheel }];
  });
  c('G12', '漫游那一页的小画布：滚轮、按住 W 都能当场试，后面的真画布不动', async () => {
    await setPage('画布漫游');
    const was = await world();
    const small = () => $(`document.querySelector('${SET} .try g').getAttribute('transform')`);
    const p = await spot(`document.querySelector('${SET} .try')`);
    const seen = [await small()];
    await mouse('mouseWheel', ...p, { deltaX: 0, deltaY: 100 });
    await wait(500);
    seen.push(await small());
    await holdKey('KeyW', 200);
    seen.push(await small());
    await K.esc();
    return [new Set(seen).size === 3 && was === (await world()), seen];
  });

  // ── 进场、退场 ──
  /** 一边做一边每帧记下：这几张卡片（. 开头的是选择器）在哪、多透明，退场的影子有哪些、在哪、多透明 */
  const film = async (ids, fn, ms = 520) => {
    await $(`(() => {
      window.__f = [];
      const at = (e) => { if (!e) return null; const r = e.getBoundingClientRect(); return [Math.round(r.left * 10) / 10, Math.round(r.top * 10) / 10, Number(Number(getComputedStyle(e).opacity).toFixed(2))]; };
      const f = () => {
        if (!window.__f) return;
        const o = { turn: document.documentElement.dataset.turn ?? null, out: [...document.querySelectorAll('[data-out]')].map((e) => [e.classList[0] ?? e.tagName, ...at(e)]) };
        for (const id of ${JSON.stringify(ids)}) o[id] = at(document.querySelector(id[0] === '.' ? id : '.canvas .node[data-node-id="' + id + '"]'));
        window.__f.push(o);
        requestAnimationFrame(f);
      };
      requestAnimationFrame(f);
      return 1;
    })()`);
    await fn();
    await wait(ms);
    return json(`(() => { const t = window.__f; window.__f = null; return t; })()`);
  };
  /** 一路上的位置（同一处只算一次）、最大的一步占全程多少 */
  const way = (t, id, k = 1) => {
    const v = t.map((o) => o[id]?.[k]).filter((x) => x !== undefined);
    const whole = Math.abs(v.at(-1) - v[0]);
    return { from: v[0], to: v.at(-1), stops: new Set(v).size, leap: whole ? Math.max(...v.slice(1).map((x, i) => Math.abs(x - v[i]))) / whole : 0 };
  };
  const shades = (t, kind = 'node') => t.map((o) => o.out.find((x) => x[0] === kind)).filter(Boolean);
  const clean = (t) => t.at(-1).out.length === 0;
  c('V1', '删除：删掉的在原处淡掉，别的滑过去补上，走完不留影子；撤销反过来', async () => {
    await click(...at(await R('B')));
    const was = await R('B');
    const t = await film(['C'], () => K.del());
    const [gone, c1] = [shades(t), way(t, 'C')];
    const u = await film(['B', 'C'], () => K.ctrl('z'));
    const c2 = way(u, 'C');
    const seen = u.map((o) => o.B?.[2]).filter((x) => x !== undefined);
    const fades = gone.length > 3 && gone.every((g, i) => !i || g[3] <= gone[i - 1][3]) && gone.at(-1)[3] < 0.3 && gone.every((g) => Math.abs(g[2] - was.y) < 6);
    return [fades && c1.stops > 4 && c1.leap < 0.8 && Math.abs(c2.to - c1.from) < 1 && c2.stops > 4 && seen[0] < 0.6 && seen.at(-1) === 1 && clean(t) && clean(u), { gone: gone.map((g) => g[3]), c1, c2, seen, left: [t.at(-1).out, u.at(-1).out] }];
  });
  c('V2', '折叠：子项收进父节点里；展开：从父节点里出来', async () => {
    await click(...at(await R('A')));
    const [a, k] = [await R('A'), await R('A1')];
    const t = await film(['A1', 'B'], () => key('ArrowUp', 'ArrowUp', 38, M.ctrl));
    const gone = shades(t);
    const u = await film(['A1', 'B'], () => key('ArrowDown', 'ArrowDown', 40, M.ctrl));
    const back = way(u, 'A1');
    const near = (y) => Math.abs(y - a.y) < Math.abs(k.y - a.y) * 0.4;
    return [gone.length > 3 && near(gone.at(-1)[2]) && gone.at(-1)[3] < 0.3 && back.stops > 4 && Math.abs(back.from - a.y) < Math.abs(k.y - a.y) && Math.abs(back.to - k.y) < 1 && way(t, 'B').leap < 0.8 && clean(t) && clean(u), { a: a.y, k: k.y, gone: gone.map((g) => g.slice(2)), back, b: way(t, 'B') }];
  });
  c('V3', '走到一半又改了：连着删三个、马上撤销三次，停在原处，不留影子', async () => {
    const ids = ['A', 'B', 'C', 'D', 'F'];
    const spots = async () => JSON.stringify(await Promise.all(ids.map(async (id) => { const r = await R(id); return r && [Math.round(r.x), Math.round(r.y)]; })));
    const was = await spots();
    const quick = (k, code, vk, modifiers = 0) => cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: k, code, windowsVirtualKeyCode: vk, modifiers }).then(() => cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk, modifiers }));
    const t = await film([], async () => {
      for (const id of ['B', 'C', 'A']) {
        await click(...at(await R(id)), { after: 0 });
        await quick('Delete', 'Delete', 46);
        await wait(50);
      }
      for (let i = 0; i < 3; i++) {
        await quick('z', 'KeyZ', 90, M.ctrl);
        await wait(40);
      }
    }, 700);
    const now = await spots();
    return [was === now && clean(t) && Object.keys(await db()).length === SEED.length, { was, now, left: t.at(-1).out }];
  });
  c('V4', '换页签：去逾期往一边、回来往另一边；连点两次停在后点的；换过去的那页能用', async () => {
    const tab = (text) => $(`[...document.querySelectorAll('.tab')].find((b) => b.textContent.includes('${text}')).click()`);
    const kinds = (t) => [...new Set(t.map((o) => o.turn).filter(Boolean))].join();
    const go = kinds(await film([], () => tab('逾期')));
    const there = await json(`[...document.querySelectorAll('.node[data-node-id]')].map((e) => e.dataset.nodeId)`);
    await click(...at(await R('O')));
    const picked = await selected();
    const back = kinds(await film([], () => tab('时间轴')));
    await tab('逾期');
    await tab('时间轴');
    await wait(600);
    const last = [await $(`document.querySelector('.tab.on, .tab[aria-selected="true"], .tab.active')?.textContent ?? null`), !!(await R('B')), await $(`document.documentElement.dataset.turn ?? null`)];
    return [go === 'next' && back === 'prev' && there.join() === 'O' && picked.join() === 'O' && last[1] && last[2] === null, { go, back, there, picked, last }];
  });
  c('V5', '菜单、搜索、月历、速查、快填、多选条、设置：关掉时淡出，影子点不到，走完就没了', async () => {
    const esc = () => K.esc();
    const sets = [
      ['ctxmenu', async () => click(...at(await R('A')), { button: 'right' }), esc],
      ['search-pop', () => K.ctrl('f'), esc],
      ['calendar', () => tap(`document.querySelector('.month-label')`), () => tap(`document.querySelector('.month-label')`, 100)],
      ['help-backdrop', () => K.f1(), esc],
      ['attrs', async () => (await click(...at(await R('B'))), await K.tick()), esc],
      ['selbar', async () => (await click(...at(await R('A'))), await click(...at(await R('B')), { button: 'right', modifiers: M.shift })), async () => (await click(...BLANK, { after: 60 }))],
      ['settings-veil', () => gear(), esc],
    ];
    const bad = [];
    for (const [kind, open, shut] of sets) {
      await open();
      await wait(200);
      const on = await $(`!!document.querySelector('.${kind}:not([data-out])')`);
      const t = await film([], shut, 300);
      const s = shades(t, kind);
      const reach = await $(`document.querySelectorAll('.${kind}').length`);
      if (!on || s.length < 3 || s.at(-1)[3] > 0.5 || reach || !clean(t)) bad.push([kind, on, s.map((x) => x[3]), reach, t.at(-1).out]);
      await K.esc();
    }
    return [!bad.length, bad];
  });
  c('V6', '拖到未定清单：手里那张飞进那一行；清单多一行、少一行，高度慢慢变', async () => {
    const tall = () => $(`Math.round(document.querySelector('.panel').getBoundingClientRect().height)`);
    const h0 = await tall();
    const p = await spot(`document.querySelector('.panel .u-row')`);
    const t = await film([], async () => drag(at(await R('B')), p, { after: 0 }), 600);
    const fly = shades(t);
    const [h1, row] = [await tall(), await $(`!!document.querySelector('.panel .u-row[data-id="B"]')`)];
    await K.ctrl('z');
    await wait(400);
    return [fly.length > 3 && row && h1 > h0 && (await tall()) === h0 && clean(t) && (await db()).B.date === T, { fly: fly.length, row, h: [h0, h1, await tall()], left: t.at(-1).out }];
  });
  c('V7', '月历：翻到哪个月都是六行、不变高；前后两个月的日子灰着，也点得了', async () => {
    await tap(`document.querySelector('.month-label')`);
    const cal = () => json(`(() => { const c = document.querySelector('.calendar:not([data-out])'); const p = c.querySelector('.cal-page:not([data-out])') ?? c; return { h: Math.round(c.getBoundingClientRect().height), n: p.querySelectorAll('.cal-day').length, other: p.querySelectorAll('.cal-day.other').length }; })()`);
    const seen = [];
    for (let i = 0; i < 4; i++) {
      await tap(`document.querySelector('.calendar [aria-label="下个月"]')`, 320);
      seen.push(await cal());
    }
    const day1 = await $(`document.querySelector('.calendar .cal-page:not([data-out]) .cal-day.other')?.getAttribute('aria-label')`);
    await tap(`document.querySelector('.calendar .cal-page:not([data-out]) .cal-day.other')`, 900);
    const there = await $(`!!document.querySelector('.pill[data-date="${day1}"]')`);
    return [seen.every((s) => s.n === 42 && s.other > 0 && s.h === seen[0].h) && /^\d{4}-\d\d-\d\d$/.test(day1) && there, { seen, day1, there }];
  });
  c('V8', '系统里开了「减少动画」：删除、折叠、开合面板都只淡，不挪', async () => {
    await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    const spots = (t, id) => new Set(t.map((o) => o[id]).filter(Boolean).map((x) => `${x[0]},${x[1]}`)).size;
    await click(...at(await R('B')));
    const del = await film(['C'], () => K.del());
    await click(...at(await R('A')));
    const fold = await film(['C'], () => key('ArrowUp', 'ArrowUp', 38, M.ctrl));
    await K.ctrl('f');
    const pop = await film([], () => K.esc());
    const still = (t, kind) => new Set(shades(t, kind).map((x) => `${x[1]},${x[2]}`)).size;
    const kinds = [...new Set(del.flatMap((o) => o.out.map((x) => x[0])))];
    await cdp.send('Emulation.setEmulatedMedia', { features: [] });
    return [spots(del, 'C') <= 2 && spots(fold, 'C') <= 2 && still(del, 'shades') === 1 && shades(pop, 'search-pop').length > 2 && still(pop, 'search-pop') === 1 && clean(del) && clean(fold), { del: spots(del, 'C'), fold: spots(fold, 'C'), kinds, shade: still(del, 'shades'), pop: shades(pop, 'search-pop') }];
  });

  // ── 未定靠在哪 ──
  const DOCKS = { 左上: 'tl', 上边: 't', 右上: 'tr', 左边: 'l', 右边: 'r', 左下: 'bl', 下边: 'b', 右下: 'br' };
  /** 未定（不管是哪种样子）在画布的哪里：靠着的那几边离边 16，居中的两边一样 */
  const docked = () => json(`(() => { const o = document.querySelector('.canvas').getBoundingClientRect(); const e = document.querySelector('.docked'); const r = e.getBoundingClientRect(); return { l: Math.round(r.left - o.left), t: Math.round(r.top - o.top), r: Math.round(o.right - r.right), b: Math.round(o.bottom - r.bottom), w: Math.round(r.width), h: Math.round(r.height) }; })()`);
  const isAt = (d, at) =>
    Math.min(d.l, d.t, d.r, d.b) >= 15 &&
    (at.includes('l') ? d.l === 16 : at.includes('r') ? d.r === 16 : Math.abs(d.l - d.r) <= 1) &&
    (at.includes('t') ? d.t === 16 : at.includes('b') ? d.b === 16 : Math.abs(d.t - d.b) <= 1);
  /** 两个东西叠着吗（都在的时候） */
  const overlap = (a, b) => $(`(() => { const [a, b] = ['${a}', '${b}'].map((x) => [...document.querySelectorAll(x)].find((e) => !e.closest('[data-out]'))?.getBoundingClientRect()); return !!a && !!b && a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top; })()`);
  const dockAt = () => $(`JSON.parse(localStorage.getItem('lifeline.settings')).dock ?? 'tr'`);
  /** 按住标题条（收着的是胶囊）拖过去 */
  const carry = async (to, o) => drag(await spot(`document.querySelector('.panel-title') ?? document.querySelector('.panel-pill')`), to, o);
  for (const [id, name, opts, shape] of [['X1', '清单', {}, 'list'], ['X2', '小时间轴', { board: true }, 'big'], ['X3', '胶囊', {}, 'pill']])
    c(id, `未定靠边（${name}）：默认右上；设置里八个位置点哪里就到哪里，记得住；多选条、提示条都不和它叠着`, async () => {
      if (shape === 'pill') await tap(`document.querySelector('.panel [aria-label="收起未定面板"]')`, 400);
      await click(...at(await R('B')));
      await click(...at(await R('C')), { button: 'right', modifiers: M.shift });
      const first = [await docked(), await dockAt()];
      const bad = [];
      for (const [name, at] of Object.entries(DOCKS)) {
        await setPage('通用');
        await tap(`document.querySelector('${SET} .docks [aria-label="${name}"]')`, 450);
        await K.esc();
        await K.ctrl('c');
        const d = await docked();
        const over = [await overlap('.docked', '.selbar:not(.in-head)'), await overlap('.selbar', '.toast'), await overlap('.docked', '.toast')];
        const inHead = await $(`!!document.querySelector('.panel-head .selbar')`);
        if (!isAt(d, at) || over.some(Boolean) || (await dockAt()) !== at || inHead !== (shape === 'big' && at.includes('t'))) bad.push([name, d, over, inHead, await toast()]);
      }
      return [isAt(...first) && first[1] === 'tr' && !bad.length, { first, bad }];
    }, [], opts);
  c('X4', '小窗里用方向键换：正中间跨过去；换的时候从原来那里滑过去', async () => {
    await setPage('通用');
    await tap(`document.querySelector('${SET} .docks [aria-label="上边"]')`, 450);
    const t = await film(['.docked'], () => key('ArrowDown', 'ArrowDown', 40));
    const [down, name] = [await dockAt(), await $(`document.activeElement.getAttribute('aria-label')`)];
    await key('ArrowLeft', 'ArrowLeft', 37);
    const left = await dockAt();
    const { stops, leap } = way(t, '.docked');
    return [down === 'b' && name === '下边' && left === 'bl' && stops > 4 && leap < 0.6, { down, name, left, stops, leap }];
  });
  c('X5', '按住标题条拖：松手滑到最近的位置；拖一点点、按 Esc 都回原处；胶囊也能拖，拖完不算点了一下', async () => {
    const [w, h] = [vp.w, vp.h];
    const spotSeen = await carry([vp.l + w - 120, vp.t + h - 200], { probe: () => $(`!!document.querySelector('.dock-spot')`) });
    const a = [await dockAt(), await docked()];
    const p = await spot(`document.querySelector('.panel-title')`);
    await drag(p, [p[0] - 60, p[1] - 30]);
    const b = [await dockAt(), await docked()];
    await carry([vp.l + 200, vp.t + 60], { probe: () => K.esc() });
    const c1 = [await dockAt(), await docked()];
    await tap(`document.querySelector('.panel [aria-label="收起未定面板"]')`, 400);
    await carry([vp.l + 60, vp.t + h / 2]);
    const d = [await dockAt(), await docked(), await $(`!!document.querySelector('.panel-pill')`)];
    await tap(`document.querySelector('.panel-pill')`, 400);
    const open = await $(`!!document.querySelector('.panel')`);
    const left = await $(`!!document.querySelector('.dock-spot') || !!document.querySelector('.docked').style.translate`);
    return [spotSeen && a[0] === 'br' && isAt(a[1], 'br') && b[0] === 'br' && isAt(b[1], 'br') && c1[0] === 'br' && isAt(c1[1], 'br') && d[0] === 'l' && isAt(d[1], 'l') && d[2] && open && !left, { spotSeen, a, b, c1, d, open, left }];
  });
  c('X6', '小时间轴改大小：抓没靠着的边、角；居中的两边一起长；双击回到原来', async () => {
    const out = {};
    const pull = async (dock, side, dx, dy) => {
      await setPage('通用');
      await tap(`document.querySelector('${SET} .docks [data-at="${dock}"]')`, 450);
      await K.esc();
      const was = await docked();
      const g = await spot(`document.querySelector('.panel-grip[data-side="${side}"]')`);
      await drag(g, [g[0] + dx, g[1] + dy]);
      const now = await docked();
      const g2 = await spot(`document.querySelector('.panel-grip[data-side="${side}"]')`);
      await dbl(...g2);
      const back = await docked();
      out[`${dock} ${side}`] = [was, now, back];
      return [now.w - was.w, now.h - was.h, isAt(now, dock) && same(back, was)];
    };
    const got = [await pull('tl', 'right bottom', 50, 30), await pull('br', 'left top', -50, -30), await pull('t', 'left', -40, 0), await pull('l', 'top', 0, -20)];
    return [same(got, [[50, 30, true], [50, 30, true], [80, 0, true], [0, 40, true]]), { got, out }];
  }, [], { board: true });
  for (const [id, dock] of [['X7', 'tl'], ['X8', 'br'], ['X9', 'l']])
    c(id, `小时间轴靠在${Object.keys(DOCKS).find((k) => DOCKS[k] === dock)}：搜到的那条跳过去，不被它盖住`, async () => {
      const bad = [];
      for (const q of ['后天F', '昨天O', '很远的一条']) {
        await K.ctrl('f');
        await $(`document.querySelector('.search-pop input').select()`);
        await type(q);
        await K.enter();
        await wait(700);
        const card = `.node[data-node-id].selected`;
        if ((await selected()).length !== 1 || (await overlap(card, '.docked')) || !(await $(`(() => { const [r, o] = [document.querySelector('${card}').getBoundingClientRect(), document.querySelector('.canvas').getBoundingClientRect()]; return r.left >= o.left && r.right <= o.right && r.top >= o.top && r.bottom <= o.bottom; })()`))) bad.push([q, await selected(), await docked()]);
      }
      return [!bad.length, bad];
    }, [node({ id: 'FAR', title: '很远的一条', type: 'todo', date: day(60), order: 1 }), node({ id: 'UU', title: '没定的', date: null, order: 5 })], { board: true, dock });
  c('X10', '逾期很多天，未定在默认的右上：最近几天停在它左边', async () => {
    await tab('逾期');
    await wait(400);
    const info = await json(`(() => { const o = document.querySelector('[data-node-id="O"]')?.getBoundingClientRect(); const p = document.querySelector('.panel').getBoundingClientRect(); return { right: o?.right ?? null, panel: p.left }; })()`);
    return [info.right !== null && info.right < info.panel, info];
  }, Array.from({ length: 15 }, (_, i) => node({ id: 'V' + i, title: '很久以前没做完的事', type: 'todo', date: day(-2 - i), order: 1 })));

  // ── 新手教程 ──
  /** 现在在哪一小步；开场 hello，收尾 bye，没有教程是 null */
  const act = () => $(`(() => { const e = document.querySelector('.tour'); return e ? (e.dataset.act ?? e.dataset.stage) : null; })()`);
  const come = async (want, ms = 5000) => {
    let now;
    for (const t0 = Date.now(); Date.now() - t0 < ms; await wait(40)) if ((now = await act()) === want) return;
    throw new Error(`没走到 ${want}，停在 ${now}：${await says()}`);
  };
  const says = () => $(`document.querySelector('.tour-say')?.textContent ?? null`);
  const inTour = (text) => `[...document.querySelectorAll('.tour button')].find((b) => b.textContent.trim() === '${text}')`;
  const rectOf = (sel) => json(`(() => { const e = document.querySelector('${sel}'); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height, cx: r.left + r.width / 2, cy: r.top + r.height / 2 }; })()`);
  /** 当作没看过，重新打开 */
  const firstTime = async (settings = {}) => {
    await refresh(`sessionStorage.setItem('qa.tour', '1'); localStorage.removeItem('lifeline.toured'); localStorage.setItem('lifeline.settings', JSON.stringify({ ...JSON.parse(localStorage.getItem('lifeline.settings')), ...${JSON.stringify(settings)} }))`, `!!document.querySelector('.tour')`);
    await come('hello', 8000);
    await settle();
  };
  /** 光圈走到位、说明停稳 */
  const steady = async () => {
    let last = null;
    for (let same = 0, t0 = Date.now(); same < 3 && Date.now() - t0 < 3000; await wait(50)) {
      const now = await $(`['.tour-ring', '.tour-tip'].map((s) => document.querySelector(s).getBoundingClientRect()).map((r) => [r.left, r.top, r.width].map(Math.round)).join()`);
      same = now === last ? same + 1 : 0;
      last = now;
    }
  };
  /** 每一步都要成立：说明整个在窗口里，不盖着光圈套住的、要拖过去的 */
  const fair = async () => {
    await steady();
    return json(`(() => {
      const box = (s) => { const e = document.querySelector(s); return e && !e.hasAttribute('data-off') && e.checkVisibility({ visibilityProperty: true }) ? e.getBoundingClientRect() : null; };
      const [tip, ring, dock] = ['.tour-tip', '.tour-ring', '.docked'].map(box);
      const over = (a, b) => !!a && !!b && a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
      const out = [];
      if (!tip || tip.left < 0 || tip.top < 44 || tip.right > innerWidth || tip.bottom > innerHeight) out.push('说明出去了');
      if (over(tip, ring)) out.push('说明盖着光圈');
      if (over(tip, dock)) out.push('说明盖着未定');
      return out;
    })()`);
  };
  /** 做对这一小步 */
  const DO = {
    hello: () => tap(inTour('开始'), 0),
    blank: async () => {
      const r = await rectOf('.tour-ring');
      await dbl(r.cx, r.cy);
    },
    write: async () => {
      await type('练手一下');
      await K.enter();
    },
    open: () => K.tick(),
    field: () => tap(`document.querySelector('.attrs [data-line="date"] .q-ctl')`, 100),
    date: async () => {
      await type('明天');
      await K.enter();
    },
    pull: async () => {
      const r = await rectOf('.tour-ring');
      await drag([r.x + 40, r.cy], [r.x + 100, r.cy + 60], { modifiers: M.ctrl });
    },
    name: async () => {
      await type('它的子项');
      await K.enter();
    },
    go: () => holdKey('KeyD', 2600),
    home: () => K.space(),
    drop: async () => {
      const [r, box] = [await rectOf('.tour-ring'), await rectOf('.docked')];
      await drag([r.x + 60, r.cy], [box.cx, box.cy]);
    },
    place: () => tap(inTour('就放这里'), 0),
  };
  const STEPS = Object.keys(DO);
  /** 一路做到 act 这一小步 */
  const upTo = async (want) => {
    for (const s of STEPS) {
      await come(s);
      await steady();
      if (s === want) return;
      await DO[s]();
    }
  };
  /** 跳着去：一件一件跳过，到了那一件 */
  const skipTo = async (want) => {
    await come('hello');
    await DO.hello();
    for (const s of ['blank', 'open', 'pull', 'go', 'drop']) {
      await come(s);
      await steady();
      if (s === want) return;
      await tap(inTour('跳过这步'), 60);
    }
  };
  /** 画布上现在是谁的：自己的、示例的 */
  const whose = () => json(`(() => { const ids = [...document.querySelectorAll('.node[data-node-id]')].map((e) => e.dataset.nodeId); return [ids.includes('A'), ids.some((x) => x.startsWith('tour-'))]; })()`);
  const seen = () => $(`localStorage.getItem('lifeline.toured')`);

  c('Y1', '第一次打开：一出来就是铺满窗口的教程，不先闪一下自己的；跳过了就不再出来', async () => {
    const watch = `new MutationObserver(() => { if (document.querySelector('.node[data-node-id="A"]') && !document.querySelector('.tour')) window.qaFlash = 1; }).observe(document, { childList: true, subtree: true });`;
    const { result } = await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: watch });
    await firstTime();
    const flash = await $(`window.qaFlash ?? null`);
    await cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: result.identifier });
    const full = await json(`(() => { const r = document.querySelector('.tour').getBoundingClientRect(); return [[r.left, r.top, innerWidth - r.right, innerHeight - r.bottom].every((x) => Math.abs(x) < 1), getComputedStyle(document.querySelector('.topbar')).visibility]; })()`);
    const first = [await whose(), await $(`document.querySelectorAll('.tour-track li').length`), await seen()];
    await tap(inTour('跳过'), 900);
    const gone = [await act(), await whose(), await toast(), await seen(), await $(`getComputedStyle(document.querySelector('.topbar')).visibility`)];
    await refresh('', `!!document.querySelector('.pill.today')`);
    await wait(800);
    const again = await act();
    return [flash === null && same(full, [true, 'hidden']) && same(first, [[false, true], 5, null]) && same(gone, [null, [true, false], '想再练，设置的「快捷键」里有新手教程', '2', 'visible']) && again === null, { flash, full, first, gone, again }];
  });
  c('Y2', '跟着从头做到尾：每做对一步自己往下走，说明不挡着要动手的；练手的一条没进数据，自己的一条没动，选的位置留下了', async () => {
    await firstTime();
    const before = JSON.stringify(await db());
    const [bad, path] = [[], []];
    for (const s of STEPS) {
      await come(s);
      path.push(s);
      if (s !== 'hello') for (const what of await fair()) bad.push([s, what]);
      if (s === 'place') await tap(`document.querySelector('.tour-spot[data-at="bl"]')`, 500);
      await DO[s]();
      if (JSON.stringify(await db()) !== before) bad.push([s, '写进数据了']);
    }
    await come('bye');
    await tap(inTour('开始用'), 1000);
    const end = [await act(), await whose(), await dockAt(), await seen(), JSON.stringify(await db()) === before, await $(`document.querySelectorAll('.node[data-node-id]').length >= ${VISIBLE}`)];
    return [!bad.length && same(end, [null, [true, false], 'bl', '2', true, true]), { bad, end, path }];
  });
  c('Y3', '不是这一步该做的都不管用：点一下、点别处、双击别的卡片、右键、滚轮、拖空白、各种快捷键，画面一点没变', async () => {
    await firstTime();
    await DO.hello();
    await come('blank');
    await steady();
    const look = async () => [await act(), await world(), await $(`[...document.querySelectorAll('.node[data-node-id]')].map((e) => e.dataset.nodeId + e.className).sort().join()`), await $(`!!document.querySelector('.ctxmenu, .search-pop, .settings-veil, .help, .attrs')`)];
    const was = await look();
    const [r, photo] = [await rectOf('.tour-ring'), await R('tour-photo')];
    const bad = [];
    const tries = {
      点一下: () => click(r.cx, r.cy, { after: 600 }),
      双击别处: () => dbl(vp.l + 200, vp.t + 80),
      双击别的卡片: () => dbl(photo.cx, photo.cy),
      右键: () => click(r.cx, r.cy, { button: 'right' }),
      右键别的卡片: () => click(photo.cx, photo.cy, { button: 'right' }),
      拖别的卡片: () => drag([photo.cx, photo.cy], [photo.cx + 200, photo.cy + 200]),
      拖空白: () => drag([r.cx, r.cy], [r.cx + 200, r.cy]),
      滚轮: () => mouse('mouseWheel', r.cx, r.cy, { deltaX: 0, deltaY: 300 }),
      放大: () => mouse('mouseWheel', r.cx, r.cy, { deltaX: 0, deltaY: -300, modifiers: M.ctrl }),
      搜索: () => K.ctrl('f'),
      撤销: () => K.ctrl('z'),
      全选: () => K.ctrl('a'),
      删除: () => K.del(),
      属性: () => K.tick(),
      备注: () => K.n(),
      说明: () => K.f1(),
      空格: () => K.space(),
      方向键: () => K.arrow('Right'),
      漫游: () => holdKey('KeyD', 200),
      回车: () => K.enter(),
      Esc: () => K.esc(),
    };
    for (const [name, go] of Object.entries(tries)) {
      await go();
      await wait(120);
      const now = await look();
      if (!same(now, was)) bad.push([name, now.filter((x, i) => !same(x, was[i]))]);
    }
    await DO.blank();
    return [!bad.length && (await act()) === 'write', { bad, now: await act() }];
  });
  c('Y4', '做到一半不对：没写字按了回车、日期没改或者认不出来、没按 Ctrl 就拖、半路松了 Ctrl、没拖到未定上，都留在这一步再来', async () => {
    await firstTime();
    await upTo('write');
    await click(vp.l + 100, vp.t + 100);
    const kept = [await $(`document.activeElement?.tagName`), await act()];
    await K.enter();
    await come('blank');
    await DO.blank();
    await come('write');
    await DO.write();
    await come('open');
    await K.tick();
    await come('field');
    await K.enter();
    const field = await act();
    await DO.field();
    await come('date');
    await K.enter();
    const none = await act();
    await type('啥时候');
    await K.enter();
    const odd = [await act(), await $(`document.querySelector('.attrs [data-line="date"] .bad')?.textContent ?? null`)];
    await K.ctrl('a');
    await DO.date();
    await come('pull');
    await steady();
    const count = () => $(`document.querySelectorAll('.node[data-node-id]').length`);
    const [n, r] = [await count(), await rectOf('.tour-ring')];
    const from = [r.x + 40, r.cy];
    const id = await $(`document.elementFromPoint(${from}).closest('[data-node-id]')?.dataset.nodeId ?? null`);
    const spot0 = await R(id);
    await drag(from, [from[0] + 60, from[1] + 60]);
    const plain = [await act(), (await count()) - n, same(await R(id), spot0)];
    await drag(from, [from[0] + 60, from[1] + 60], { modifiers: M.ctrl, upModifiers: 0 });
    const loose = [await act(), (await count()) - n, same(await R(id), spot0)];
    await tap(inTour('跳过这步'), 0);
    await come('go');
    await tap(inTour('跳过这步'), 0);
    await come('drop');
    await steady();
    const p = await R('tour-photo');
    await drag([p.cx, p.cy], [p.cx - 260, p.cy + 160]);
    const missed = [await act(), same(await R('tour-photo'), p)];
    return [same(kept, ['TEXTAREA', 'write']) && field === 'field' && none === 'date' && same(odd, ['date', '认不出来']) && same(plain, ['pull', 0, true]) && same(loose, ['pull', 0, true]) && same(missed, ['drop', true]), { kept, field, none, odd, plain, loose, missed }];
  });
  c('Y5', '哪一小步都能跳过，写到一半、开着面板也接得上；全跳过也能走到头', async () => {
    await firstTime();
    const path = [];
    for (const s of ['write', 'date', 'name', 'home', 'drop']) {
      const from = { write: 'blank', date: 'open', name: 'pull', home: 'go', drop: 'drop' }[s];
      for (const x of s === 'write' ? ['hello', ...STEPS.slice(1)] : STEPS.slice(STEPS.indexOf(from))) {
        await come(x);
        await steady();
        if (x === s) break;
        await DO[x]();
      }
      if (s === 'write' || s === 'name') await type('写到一半');
      await tap(inTour('跳过这步'), 350);
      path.push([s, await act(), await $(`!!document.querySelector('.attrs, .node.editing')`)]);
    }
    await come('bye');
    await K.enter();
    await wait(900);
    const end = [await act(), await whose()];
    return [same(path, [['write', 'open', false], ['date', 'pull', false], ['name', 'go', false], ['home', 'drop', false], ['drop', 'bye', false]]) && same(end, [null, [true, false]]), { path, end }];
  });
  c('Y6', '设置里能再练一遍；练完回到原来的画布、原来的地方，做到一半跳过也是；之前的还能撤销', async () => {
    await click(...at(await R('B')));
    await K.x();
    await drag(BLANK, [BLANK[0] + 130, BLANK[1] - 40]);
    await mouse('mouseWheel', vp.l + vp.w / 2, vp.t + vp.h / 2, { deltaX: 0, deltaY: 200, modifiers: M.ctrl });
    await wait(600);
    const line = await world();
    await tab('逾期');
    await settle();
    const was = await world();
    const start = async () => {
      await setPage('快捷键');
      await tap(setBtn('新手教程', '再练一遍'), 100);
      await come('hello');
      return [await setOn(), await whose()];
    };
    const a = await start();
    await upTo('date');
    await type('后天');
    await tap(inTour('跳过教程'), 1000);
    const mid = [await act(), await $(`document.querySelector('.tab.active')?.textContent.slice(0, 2)`), (await world()) === was];
    await tab('时间轴');
    await settle();
    const back = (await world()) === line;
    const b = await start();
    await skipTo('drop');
    await tap(inTour('跳过这步'), 0);
    await come('bye');
    await tap(inTour('开始用'), 1000);
    const end = [await act(), (await world()) === line, (await db()).B.status];
    await K.ctrl('z');
    await wait(300);
    const undone = (await db()).B.status;
    return [same([a, b], [[false, [false, true]], [false, [false, true]]]) && same(mid, [null, '逾期', true]) && back && same(end, [null, true, 'done']) && undone === 'todo', { a, mid, back, b, end, undone, line }];
  });
  c('Y7', '改过快捷键，教程里说的跟着变，按新的才管用；没有键的、关了漫游的不教', async () => {
    const dots = () => $(`document.querySelectorAll('.tour-track li').length`);
    await firstTime({ keys: { attrs: ['F2'], today: ['Home'] }, roam: false });
    const n = await dots();
    await skipTo('open');
    const say = await says();
    await K.tick();
    const old = await act();
    await K.f2();
    await come('field');
    await tap(inTour('跳过这步'), 0);
    await come('pull');
    await tap(inTour('跳过这步'), 0);
    await come('drop');
    await firstTime({ keys: { attrs: [] }, roam: true });
    const none = await dots();
    await DO.hello();
    await come('blank');
    await tap(inTour('跳过这步'), 0);
    await come('pull');
    return [n === 4 && say === '按 F2 打开它的属性' && old === 'open' && none === 4, { n, say, old, none }];
  });
  c('Y8', '教程里选未定放哪：八个地方都点得到，它就过去；方向键、拖标题条也行；大小窗口里说明都不盖着它', async () => {
    await firstTime();
    await skipTo('drop');
    await DO.drop();
    await come('place');
    const bad = [];
    for (const small of [false, true]) {
      if (small) await cdp.send('Emulation.setDeviceMetricsOverride', { width: 900, height: 560, deviceScaleFactor: 0, mobile: false });
      await wait(200);
      for (const [name, at] of Object.entries(DOCKS)) {
        if ((await dockAt()) !== at) await tap(`document.querySelector('.tour-spot[data-at="${at}"]')`, 450);
        const [d, off] = [await docked(), await fair()];
        // 露出来的就是它：点它自己不会点到盖子
        const open = await $(`(() => { const r = document.querySelector('.docked').getBoundingClientRect(); return !!document.elementFromPoint(r.left + r.width / 2, r.top + 20).closest('.docked'); })()`);
        if (!isAt(d, at) || off.length || !open || (await dockAt()) !== at) bad.push([small, name, d, off, open]);
      }
    }
    await cdp.send('Emulation.clearDeviceMetricsOverride');
    await wait(300);
    await tap(`document.querySelector('.tour-spot[data-at="t"]')`, 450);
    await key('ArrowDown', 'ArrowDown', 40);
    const down = await dockAt();
    await wait(400);
    await carry([vp.l + vp.w - 120, vp.t + vp.h - 120]);
    const pulled = await dockAt();
    await K.enter();
    await come('bye');
    await K.enter();
    await wait(900);
    const end = [await act(), await dockAt(), isAt(await docked(), 'br')];
    return [!bad.length && down === 'b' && pulled === 'br' && same(end, [null, 'br', true]), { bad, down, pulled, end }];
  });
  c('Y9', '走过去那步：拖画布、滚轮也算；走过头了会说往回走；窗口变了大小，光圈跟着走', async () => {
    await firstTime();
    await skipTo('go');
    const side = () => $(`document.querySelector('.tour-way')?.dataset.side ?? null`);
    const first = [await side(), await says()];
    // 一下子甩过头
    for (let i = 0; i < 6; i++) await mouse('mouseWheel', vp.l + vp.w / 2, vp.t + 80, { deltaX: 0, deltaY: 900, modifiers: M.shift });
    await wait(700);
    const over = [await act(), await side(), await says()];
    if (over[0] === 'go') await holdKey('KeyA', 2600);
    await come('home');
    await drag([vp.l + 200, vp.t + 90], [vp.l + 400, vp.t + 90]);
    const still = await act();
    await K.space();
    await come('drop');
    await steady();
    const near = async () => {
      const [r, p] = [await rectOf('.tour-ring'), await R('tour-photo')];
      return Math.abs(r.cx - p.cx) < 2 && Math.abs(r.cy - p.cy) < 2;
    };
    const a = await near();
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 960, height: 600, deviceScaleFactor: 0, mobile: false });
    await wait(400);
    const [b, off] = [await near(), await fair()];
    await cdp.send('Emulation.clearDeviceMetricsOverride');
    await wait(300);
    return [first[0] === 'right' && first[1] === '按住 D 往右走' && (over[0] === 'home' || (over[1] === 'left' && over[2] === '按住 A 往回走')) && still === 'home' && a && b && !off.length, { first, over, still, a, b, off }];
  });
  c('Y10', '教程开着刷新了、开着的时候自己的数据变了：都没丢，下次还是从头来', async () => {
    await firstTime();
    await upTo('pull');
    const before = JSON.stringify(await db());
    await refresh('', `!!document.querySelector('.tour')`);
    await come('hello', 8000);
    const again = [await seen(), await whose(), JSON.stringify(await db()) === before];
    await tap(inTour('跳过'), 900);
    await dbl(...at(await R('A')));
    await type('练完改的');
    await K.enter();
    await wait(300);
    const now = (await db()).A.title;
    return [same(again, [null, [false, true], true]) && now === '节点A练完改的', { again, now }];
  });
  c('Y11', '减少动画：不演手、不走来走去，照样一步步做到头', async () => {
    await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    try {
      await firstTime();
      await DO.hello();
      await come('blank');
      await wait(1600);
      const hand = await $(`Number(document.querySelector('.tour-hand').style.opacity)`);
      const spots = new Set();
      await DO.blank();
      await come('write');
      for (let i = 0; i < 8; i++) spots.add(await $(`document.querySelector('.tour-ring').getBoundingClientRect().left.toFixed(0)`)) && (await wait(30));
      await DO.write();
      for (const s of STEPS.slice(STEPS.indexOf('open'))) {
        await come(s);
        await steady();
        await DO[s]();
      }
      await come('bye');
      await tap(inTour('开始用'), 700);
      return [hand === 0 && spots.size === 1 && same([await act(), await whose()], [null, [true, false]]), { hand, spots: [...spots], end: await act() }];
    } finally {
      await cdp.send('Emulation.setEmulatedMedia', { features: [] });
    }
  });
  c('Y12', '全用键盘：Tab 到「跳过这步」按回车跳过，焦点不留在上面，下一步按的键照常管用', async () => {
    const on = () => $(`document.activeElement?.closest('.tour')?.className && document.activeElement.textContent.trim()`);
    const skip = async () => {
      await steady();
      await K.tab();
      const was = await on();
      await K.enter();
      return was;
    };
    await firstTime();
    await K.enter();
    await come('blank');
    const got = [await skip()];
    await come('open');
    await steady();
    got.push(await on());
    await K.tab();
    got.push(await on());
    await K.tick();
    await come('field');
    await tap(inTour('跳过这步'), 0);
    await come('pull');
    got.push(await skip());
    await come('go');
    await steady();
    got.push(await on());
    await DO.go();
    await come('home');
    await steady();
    await K.space();
    await come('done', 1500);
    await come('drop');
    return [same(got, ['跳过这步', null, '跳过这步', '跳过这步', null]), got];
  });
  c('Y13', '挑位置、收尾这两屏：光标不小心在底下的输入框里，按回车照样往下走，没在未定里多写一条', async () => {
    await firstTime();
    await skipTo('drop');
    await DO.drop();
    const count = () => $(`document.querySelectorAll('.docked [data-node-id], .docked .u-row').length`);
    const got = [];
    for (const s of ['place', 'bye']) {
      await come(s);
      await wait(300);
      const had = await count();
      await $(`document.querySelector('.panel-input').focus()`);
      await K.enter();
      await wait(200);
      got.push([await act() !== s || (await $(`document.querySelector('.tour')?.dataset.stage`)) === 'out', s === 'bye' || (await count()) === had]);
    }
    await wait(900);
    return [got.flat().every(Boolean) && (await act()) === null && (await seen()) === '2', { got, act: await act(), seen: await seen() }];
  });

  // ── 跑 ──
  for (const [i, t] of cases.entries()) {
    if (only && !only.has(t.id)) continue;
    if (part && i % Number(part[2]) !== Number(part[1]) - 1) continue;
    let ok = false;
    let detail;
    try {
      await reset(t.extra, t.opts);
      [ok, detail] = await t.fn();
    } catch (err) {
      detail = { error: String(err?.message ?? err) };
    }
    results.push({ id: t.id, ok, name: t.name, detail });
    console.log(`${ok ? '✓' : '✗'} ${t.id} ${t.name}${ok ? '' : '  ' + JSON.stringify(detail)}`);
  }
  await cdp.send('Page.captureScreenshot', { format: 'png' }).then((r) => writeFileSync(join(tmpdir(), `lifeline-qa-last${part ? '-' + part[1] : ''}.png`), Buffer.from(r.result.data, 'base64')));
  // 正常关窗口退出：-wal 应该并回主库、清空
  if (!only && !page) {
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
  sweep(dataDir);
  done();
}
const bad = results.filter((r) => !r.ok);
console.log(`\n共 ${results.length} 组，通过 ${results.length - bad.length}，不通过 ${bad.length}`);
