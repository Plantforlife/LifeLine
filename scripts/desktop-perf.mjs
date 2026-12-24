// 桌面版性能测试：往临时数据目录里塞一年的数据（默认约 2800 个节点，可以用第一个参数放大倍数），
// 然后量打开、勾选完成、平移、缩放、拖动、搜索、进场退场各要多久。界面是正式版的前端，数据走真实的 SQLite。
//
// 用法：先 `npx tauri build --debug --no-bundle`，再 `node scripts/desktop-perf.mjs [倍数]`

import { mkdtempSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { connect, launch, sweep, wait, waitFor, freePort } from './cdp.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const exe = process.env.LIFELINE_EXE ?? join(root, 'src-tauri', 'target', 'debug', 'lifeline.exe');
const scale = Number(process.argv[2] ?? 1);
const PORT = await freePort(9334);
const dataDir = mkdtempSync(join(tmpdir(), 'lifeline-perf-'));

if (!existsSync(exe)) {
  console.error('找不到 ' + exe + '，先运行 npx tauri build --debug --no-bundle');
  process.exit(1);
}

/** 一年的数据：过去 200 天、未来 165 天，七成的日子有事，每天 1–10 件（乘倍数），四成带子项 */
function generate() {
  let seed = 42;
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  const words = ['买菜', '回电话', '取快递', '整理照片', '写周报', '看牙医', '交水电费', '跑步 5 公里', '读完第三章', '修自行车', '给妈妈打电话', '备份手机', '换床单', '预约体检', '订机票', '还书', '洗车', '学 30 分钟英语', '准备会议材料', '想到：可以把阳台改成小花园，周末去花市看看'];
  const base = new Date(2026, 11, 10);
  const today = new Date();
  const shift = Math.round((new Date(today.getFullYear(), today.getMonth(), today.getDate()) - base) / 86400000);
  const key = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const out = [];
  let seq = 0;
  const mk = (p) => {
    seq += 1;
    const n = { id: 'p' + seq, title: pick(words) + ' ' + seq, type: pick(['todo', 'todo', 'todo', 'event', 'shopping', 'memo', 'idea']), status: 'todo', date: null, time: null, parentId: null, col: 0, side: 'below', order: seq, collapsed: false, reminders: [], repeat: null, seriesId: null, repeatChildren: 'ask', priority: rnd() < 0.15 ? 1 + Math.floor(rnd() * 3) : 0, deadline: null, note: rnd() < 0.1 ? '备注' : '', links: [], tags: [], attachments: [], qty: null, price: null, store: '', location: '', estimate: null, createdAt: seq, updatedAt: seq, completedAt: null, ...p };
    out.push(n);
    return n;
  };
  for (let off = -200; off <= 165; off++) {
    if (rnd() < 0.3 && off !== 0) continue;
    const d = new Date(base);
    d.setDate(d.getDate() + off + shift);
    const date = key(d);
    const roots = Math.round((1 + Math.floor(rnd() * 10)) * scale);
    for (let i = 0; i < roots; i++) {
      const past = off < 0;
      const r = mk({ date, col: Math.floor(rnd() * 3), side: rnd() < 0.35 ? 'above' : 'below', order: i, status: past ? (rnd() < 0.85 ? 'done' : 'todo') : 'todo', time: rnd() < 0.2 ? '09:30' : null });
      const kids = rnd() < 0.4 ? Math.floor(rnd() * 5) : 0;
      for (let k = 0; k < kids; k++) {
        const c = mk({ date, parentId: r.id, order: k, status: r.status });
        if (rnd() < 0.2) mk({ date, parentId: c.id, order: 0, status: r.status });
      }
    }
  }
  return out;
}

const result = {};
let app = launch(exe, dataDir, PORT);
try {
  let cdp = await connect(PORT);
  await waitFor(cdp, `!!document.querySelector('.canvas .pill.today')`);
  const nodes = generate();
  result.nodes = nodes.length;
  for (let i = 0; i < nodes.length; i += 500) {
    const batch = nodes.slice(i, i + 500).map((n) => ({ id: n.id, before: null, after: n }));
    await cdp.evaluate(`window.__TAURI_INTERNALS__.invoke('db_apply', { changes: ${JSON.stringify(batch)} })`);
  }
  // 重开窗口：量从启动到画出来
  cdp.ws.close();
  app.kill();
  await wait(1500);
  const t0 = Date.now();
  app = launch(exe, dataDir, PORT);
  cdp = await connect(PORT);
  await waitFor(cdp, `document.querySelectorAll('.node[data-node-id]').length > 10`, 30000);
  result.openMs = Date.now() - t0;
  result.rendered = await cdp.evaluate(`document.querySelectorAll('.node[data-node-id]').length`);

  result.toggleMs = await cdp.evaluate(`(async () => {
    const node = [...document.querySelectorAll('.node[data-node-id]')].find((n) => n.querySelector('.check'));
    const id = node.dataset.nodeId;
    const el = () => document.querySelector('[data-node-id="' + id + '"]');
    const out = [];
    for (let i = 0; i < 8; i++) {
      const before = el().className;
      const t0 = performance.now();
      const done = new Promise((res) => {
        const mo = new MutationObserver(() => { if (el()?.className !== before) { mo.disconnect(); res(performance.now()); } });
        mo.observe(document.querySelector('.world'), { subtree: true, attributes: true, attributeFilter: ['class'] });
      });
      el().querySelector('.check').click();
      const tc = await done;
      await new Promise((r) => requestAnimationFrame(() => r()));
      out.push(Math.round(tc - t0));
      await new Promise((r) => setTimeout(r, 80));
    }
    return out.join(',');
  })()`);

  result.panMs = await cdp.evaluate(`(async () => {
    const canvas = document.querySelector('.canvas');
    const world = document.querySelector('.cam');
    const out = [];
    for (let i = 0; i < 30; i++) {
      const before = world.style.transform;
      const t0 = performance.now();
      canvas.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: 160, clientX: 400, clientY: 300 }));
      await new Promise((r) => requestAnimationFrame(() => r()));
      if (world.style.transform !== before) out.push(performance.now() - t0);
    }
    out.sort((a, b) => a - b);
    return 'p50 ' + Math.round(out[Math.floor(out.length / 2)]) + ' max ' + Math.round(out[out.length - 1]);
  })()`);

  result.zoomMs = await cdp.evaluate(`(async () => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
    await new Promise((r) => setTimeout(r, 100));
    const canvas = document.querySelector('.canvas');
    const out = [];
    for (let i = 0; i < 12; i++) {
      const t0 = performance.now();
      canvas.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: 100, ctrlKey: true, clientX: 400, clientY: 300 }));
      await new Promise((r) => requestAnimationFrame(() => r()));
      out.push(Math.round(performance.now() - t0) + '@' + document.querySelector('.tool.zoom').textContent);
    }
    return out.join(' ');
  })()`);

  // 拖到另一个节点上停住：小节点排进去、后面的节点让开都要重新排版，量这一段最慢的一帧（真实输入，走 CDP Input）
  await cdp.evaluate(`window.dispatchEvent(new KeyboardEvent('keydown', { key: '0', ctrlKey: true, bubbles: true }))`);
  await wait(600);
  await cdp.evaluate(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }))`);
  await wait(600);
  result.dragNest = await (async () => {
    const pair = JSON.parse(
      await cdp.evaluate(`JSON.stringify((() => {
        const cards = [...document.querySelectorAll('.node[data-node-id]')].map((e) => ({ r: e.getBoundingClientRect() }))
          .filter((c) => c.r.top > 90 && c.r.bottom < innerHeight - 40 && c.r.left > 40 && c.r.right < innerWidth - 320);
        for (const a of cards) for (const b of cards) if (a !== b && Math.abs(a.r.left - b.r.left) < 4 && b.r.top > a.r.bottom) {
          return { a: [a.r.left + a.r.width * 0.6, a.r.top + a.r.height / 2], b: [b.r.left + b.r.width * 0.5, b.r.top + b.r.height / 2] };
        }
        return null;
      })())`),
    );
    if (!pair) return '找不到两个上下排着的节点';
    await cdp.evaluate(`window.__frames = []; (() => { let last = performance.now(); const f = (t) => { window.__frames.push(t - last); last = t; if (window.__frames.length < 600) requestAnimationFrame(f); }; requestAnimationFrame(f); })()`);
    const send = (type, x, y, buttons) => cdp.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons, clickCount: 1 });
    await send('mouseMoved', ...pair.a, 0);
    await send('mousePressed', ...pair.a, 1);
    for (let i = 1; i <= 12; i++) {
      await send('mouseMoved', pair.a[0] + ((pair.b[0] - pair.a[0]) * i) / 12, pair.a[1] + ((pair.b[1] - pair.a[1]) * i) / 12, 1);
      await wait(16);
    }
    await wait(600);
    const mini = await cdp.evaluate(`!!document.querySelector('.mini-node')`);
    const why = mini ? null : await cdp.evaluate(`JSON.stringify({ chip: document.querySelector('.hint-chip')?.textContent ?? null, parent: document.querySelector('.node.drop-parent')?.textContent?.slice(0, 20) ?? null, line: !!document.querySelector('.drop-line'), ghost: !!document.querySelector('.node.ghost') })`);
    await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await send('mouseReleased', ...pair.b, 0);
    await wait(400);
    const frames = JSON.parse(await cdp.evaluate(`JSON.stringify(window.__frames.slice(1))`));
    const sorted = [...frames].sort((x, y) => y - x);
    return { mini, why, pair, frames: frames.length, maxFrameMs: Math.round(sorted[0]), p95FrameMs: Math.round(sorted[Math.floor(sorted.length * 0.05)]) };
  })();
  // 搜索：每换一个词，从打完字到列表和画布（没匹配的变淡）都画好要多久；再量按住 ↓ 时最慢的一帧
  result.search = JSON.parse(
    await cdp.evaluate(`(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', ctrlKey: true, bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 400));
      const input = document.querySelector('.search-pop input');
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      const typed = {};
      // 后面几个是拼音：全拼、首字母、模糊音、没打完（要放松了再找一遍）、一条都找不到的
      for (const q of ['买', '买菜', '电', '电话', '备份 手机', '1', '没有这个词', 'm', 'maicai', 'dh', 'huichuandang', 'huidianh', 'zzzz']) {
        const t0 = performance.now();
        set.call(input, q);
        input.dispatchEvent(new InputEvent('input', { bubbles: true }));
        await new Promise((r) => requestAnimationFrame(() => setTimeout(r)));
        typed[q] = Math.round(performance.now() - t0) + ' ms，' + (document.querySelector('.search-count')?.textContent ?? '0 条');
        await new Promise((r) => setTimeout(r, 150));
      }
      set.call(input, '买');
      input.dispatchEvent(new InputEvent('input', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 300));
      const frames = [];
      let last = performance.now();
      let on = true;
      const f = (t) => { frames.push(t - last); last = t; if (on) requestAnimationFrame(f); };
      requestAnimationFrame(f);
      for (let i = 0; i < 25; i++) {
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
        await new Promise((r) => setTimeout(r, 40));
      }
      await new Promise((r) => setTimeout(r, 400));
      on = false;
      frames.sort((x, y) => y - x);
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      return JSON.stringify({ typed, holdDown: { frames: frames.length, maxFrameMs: Math.round(frames[0]), p95FrameMs: Math.round(frames[Math.floor(frames.length * 0.05)]) } });
    })()`),
  );
  // 滚动、缩放时每一帧多久；几百个逾期的一起改到今天、再撤销要停多久（最长的一帧）
  const frames = async (fn) => {
    await cdp.evaluate(`window.__f = []; window.__on = true; (() => { let l = performance.now(); const f = (t) => { window.__f.push(t - l); l = t; if (window.__on) requestAnimationFrame(f); }; requestAnimationFrame(f); })()`);
    await fn();
    const f = JSON.parse(await cdp.evaluate(`window.__on = false; JSON.stringify(window.__f.slice(1))`)).sort((x, y) => y - x);
    // 正常一帧多久看中位数（跟屏幕刷新率走）；超过一帧半的就是掉帧
    const usual = f[Math.floor(f.length / 2)];
    const slow = f.filter((x) => x > usual * 1.6).length;
    return `最慢 ${f.slice(0, 3).map((x) => Math.round(x)).join('/')} ms，p95 ${Math.round(f[Math.floor(f.length * 0.05)])} ms，正常一帧 ${usual.toFixed(1)} ms，掉帧 ${slow}/${f.length}`;
  };
  const wheel = (deltaY, modifiers) => cdp.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 500, y: 400, deltaX: 0, deltaY, modifiers });
  const click = (what) => cdp.evaluate(`[...document.querySelectorAll('.tab, .selbar button')].find((b) => b.textContent.includes('${what}'))?.click()`);
  const key = (k, code, vk) => cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: k, code, windowsVirtualKeyCode: vk, modifiers: 2 });
  await wait(400);
  result.scroll = await frames(async () => {
    for (let i = 0; i < 20; i++) {
      await wheel(i < 10 ? 600 : -600, 8);
      await wait(40);
    }
    await wait(300);
  });
  // 缩放要画的东西跟窗口大小有关：按 4K 屏、175% 缩放、窗口占大半个屏幕来量（默认的小窗口量不出卡顿）
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1618, height: 775, deviceScaleFactor: 1.75, mobile: false });
  await wait(600);
  const zoom = async (...ticks) =>
    frames(async () => {
      for (const t of ticks) {
        await wheel(t, 2);
        await wait(60);
      }
      await wait(500);
    });
  await zoom(100, 100, 100, -100, -100, -100); // 第一次要现编译着色器，不算
  result.zoomNear = await zoom(-100, -100, -100, 100, 100, 100);
  result.zoomSwap = await zoom(100, 100, 100, 100, 100, 100, -100, -100, -100, -100, -100, -100);
  // 进场、退场：挑看得见的里面子项最多的那条，删掉、撤销、收起、展开；再换页签
  const press = (k, code, vk, modifiers = 0) => cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: k, code, windowsVirtualKeyCode: vk, modifiers });
  await press('0', 'Digit0', 48, 2);
  await press('Home', 'Home', 36);
  await wait(900);
  const seen = JSON.parse(await cdp.evaluate(`JSON.stringify([...document.querySelectorAll('.node[data-node-id]')].map((e) => [e.dataset.nodeId, e.getBoundingClientRect()]).filter(([, r]) => r.left > 20 && r.right < innerWidth - 330 && r.top > 60 && r.bottom < innerHeight - 60).map(([id, r]) => [id, r.left + r.width * 0.6, r.top + r.height / 2]))`));
  const kids = (id) => nodes.filter((n) => n.parentId === id).reduce((sum, n) => sum + 1 + kids(n.id), 0);
  const [most, x, y] = seen.sort((a, b) => kids(b[0]) - kids(a[0]))[0];
  for (const type of ['mousePressed', 'mouseReleased']) await cdp.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: 1 });
  await wait(300);
  const run = (act) => frames(async () => (await act(), await wait(500)));
  result.flow = {
    带子项: kids(most),
    删除: await run(() => press('Delete', 'Delete', 46)),
    撤销: await run(() => press('z', 'KeyZ', 90, 2)),
    收起: await run(() => press('ArrowUp', 'ArrowUp', 38, 2)),
    展开: await run(() => press('ArrowDown', 'ArrowDown', 40, 2)),
    去逾期: await run(() => click('逾期')),
    回时间轴: await run(() => click('时间轴')),
  };
  await cdp.send('Emulation.clearDeviceMetricsOverride');
  await wait(400);
  await click('逾期');
  await wait(700);
  await key('a', 'KeyA', 65);
  await wait(400);
  const picked = await cdp.evaluate(`document.querySelector('.selbar-count')?.textContent ?? '没选上'`);
  result.batch = `${picked}，改到今天：` + (await frames(async () => (await click('改到今天'), await wait(700))));
  result.batchUndo = await frames(async () => (await key('z', 'KeyZ', 90), await wait(700)));
  if (process.argv[3]) {
    const { writeFileSync } = await import('node:fs');
    const shot = await cdp.send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(process.argv[3], Buffer.from(shot.result.data, 'base64'));
  }

  cdp.ws.close();
} catch (e) {
  result.error = String(e);
} finally {
  app.kill();
  await wait(1000);
  sweep(dataDir);
}

console.log(JSON.stringify(result, null, 2));
process.exit(result.error ? 1 : 0);
