// 拍 README 里的截图和动图：用随机样本（sample.mjs）开一个测试窗口，把页面里的时间接管过来，
// 一帧一帧地推进、一帧一帧地截图，再交给 ffmpeg 合成。拍出来不掉帧，每次都一样。
//
// 用法：先 `npx tauri build`，再 `node scripts/readme-media.mjs [hero,details,undated,phone,zoom,outline,drag,search] [输出文件夹]`
// 要装好 ffmpeg（带 libsvtav1）。

import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { connect, freePort, launch, wait, waitFor } from './cdp.mjs';
import { openBrowser, openPhone } from './phone.mjs';
import { sample } from './sample.mjs';
import { buildWeb, DEMO_KEY, serveWeb } from './web.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const exe = process.env.LIFELINE_EXE ?? join(root, 'src-tauri', 'target', 'release', 'lifeline.exe');
const want = (process.argv[2] ?? 'hero,details,undated,phone,zoom,outline,drag,search').split(',');
const out = process.argv[3] ?? join(root, 'docs');
mkdirSync(out, { recursive: true });
if (!existsSync(exe)) throw new Error('找不到 ' + exe + '，先运行 npx tauri build');

/** 图里的「现在」 */
const NOW = '2026-10-15T10:24:00';
const TODAY = NOW.slice(0, 10);
const FPS = 60;

/** 接管页面里的时间：平时照常走，manual 以后只有 step 才往前走（定时器、requestAnimationFrame、CSS 动画一起） */
const CLOCK = `(() => {
  const RealDate = Date, realRaf = requestAnimationFrame.bind(window), realNow = performance.now.bind(performance);
  const epoch = new RealDate('${NOW}').getTime();
  let now = 0, manual = false, last = realNow(), seq = 1, raf = [];
  const timers = new Map(), anims = new Map(), over = new WeakSet();
  window.Date = class extends RealDate { constructor(...a) { if (a.length) super(...a); else super(epoch + now); } static now() { return Math.floor(epoch + now); } };
  performance.now = () => now;
  window.setTimeout = (f, ms, ...a) => { timers.set(seq, { at: now + Math.max(0, ms || 0), f, a }); return seq++; };
  window.setInterval = (f, ms, ...a) => { timers.set(seq, { at: now + Math.max(1, ms || 0), every: Math.max(1, ms || 0), f, a }); return seq++; };
  window.clearTimeout = window.clearInterval = (id) => { timers.delete(id); };
  window.requestAnimationFrame = (f) => { raf.push([seq, f]); return seq++; };
  window.cancelAnimationFrame = (id) => { raf = raf.filter((x) => x[0] !== id); };
  /** 刚冒出来的动画按住，从头开始由 step 推进 */
  const hold = (ms) => {
    for (const a of document.getAnimations()) {
      if (over.has(a)) continue; // 放完了、停在最后一格的也会列出来，别再放一遍
      const t = anims.has(a) ? anims.get(a) + ms : 0;
      if (!anims.has(a)) a.pause();
      const end = a.effect.getComputedTiming().endTime;
      if (t >= end) { a.finish(); anims.delete(a); over.add(a); } else { a.currentTime = t; anims.set(a, t); }
    }
  };
  const step = (ms) => {
    now += ms;
    for (let n = 0; n < 500; n++) {
      let id = 0;
      for (const [k, t] of timers) if (t.at <= now && (!id || t.at < timers.get(id).at)) id = k;
      if (!id) break;
      const t = timers.get(id);
      if (t.every) t.at += t.every; else timers.delete(id);
      t.f(...t.a);
    }
    const q = raf; raf = [];
    for (const [, f] of q) f(now);
  };
  const loop = () => { const t = realNow(); if (!manual) step(t - last); last = t; realRaf(loop); };
  realRaf(loop);
  const settle = () => new Promise((r) => { const c = new MessageChannel(); c.port1.onmessage = () => r(); c.port2.postMessage(0); });
  window.__clock = {
    manual() { manual = true; },
    async step(ms) { hold(ms); step(ms); await settle(); await settle(); hold(0); await new Promise((r) => realRaf(() => r())); hold(0); },
  };
})()`;

/** 画在页面最上面的指针和按键提示 */
const OVERLAY = `(() => {
  const css = document.createElement('style');
  css.textContent = \`
    .test-badge { display: none !important; }
    * { caret-animation: manual; }
    #cur { position: fixed; left: 0; top: 0; z-index: 2147483647; pointer-events: none; }
    #cur svg { display: block; transform-origin: 3px 3px; filter: drop-shadow(0 1px 2px rgba(0,0,0,.45)); }
    #cur i { position: absolute; left: -15px; top: -15px; width: 36px; height: 36px; border-radius: 50%; border: 1.5px solid currentColor; color: var(--text); opacity: 0; }
    #keys { position: fixed; left: 20px; bottom: 20px; z-index: 2147483646; pointer-events: none; display: flex; align-items: center; gap: 6px; height: 40px; padding: 0 14px 0 10px; border-radius: 12px;
      font-size: 13px; color: var(--text-2); background: var(--raised); box-shadow: inset 0 0 0 1px var(--hairline-2), inset 0 1px 0 var(--highlight), var(--shadow-pop); }
    #keys b { font-weight: 500; min-width: 24px; height: 24px; padding: 0 8px; line-height: 23px; text-align: center; border-radius: 6px; color: var(--text); background: var(--raised-2); box-shadow: inset 0 0 0 1px var(--hairline-2), inset 0 -1px 0 rgba(0,0,0,.25); }
    #keys span { margin-left: 4px; }\`;
  document.head.append(css);
  const cur = document.createElement('div');
  cur.id = 'cur';
  cur.innerHTML = '<i></i><svg width="17" height="24" viewBox="0 0 17 24"><path d="M1.2 1.2v17.6l4.3-4 2.7 6.4 3-1.3-2.7-6.2h5.9z" fill="#fff" stroke="#111" stroke-width="1.3" stroke-linejoin="round"/></svg>';
  const keys = document.createElement('div');
  keys.id = 'keys';
  document.body.append(cur, keys);
  window.__cur = (x, y, down, ring) => {
    cur.style.transform = 'translate(' + x + 'px,' + y + 'px)';
    cur.lastChild.style.transform = 'scale(' + (1 - down * 0.1) + ')';
    const i = cur.firstChild;
    i.style.opacity = ring > 0 && ring < 1 ? (1 - ring) * 0.55 : 0;
    i.style.transform = 'scale(' + (0.35 + ring * 0.75) + ')';
  };
  window.__keys = (html, o) => { if (html !== null) keys.innerHTML = html; keys.style.opacity = o; keys.style.transform = 'translateY(' + (1 - o) * 6 + 'px)'; };
  window.__keys('', 0);
  window.__cur(-100, -100, 0, 0);
})()`;

const ease = (t) => t * t * t * (t * (t * 6 - 15) + 10);

/** 开一个测试窗口，放好样本，停在今天 */
async function studio({ w, h, dpr, theme = 'dark', seed = 71, panel = true, nodes: edit = (x) => x }) {
  const dir = mkdtempSync(join(tmpdir(), 'lifeline-media-'));
  const port = await freePort(9100 + Math.floor(Math.random() * 180));
  const app = launch(exe, dir, port);
  const cdp = await connect(port);
  const $ = (e) => cdp.evaluate(e);
  await cdp.send('Page.enable');
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: dpr, mobile: false });
  await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: CLOCK });
  await waitFor(cdp, `!!document.querySelector('.canvas .pill.today')`, 20000);
  const nodes = edit(sample({ seed, today: TODAY }));
  await $(`window.__TAURI_INTERNALS__.invoke('db_apply', { changes: ${JSON.stringify(nodes.map((n) => ({ id: n.id, before: null, after: n })))} })`);
  await $(`localStorage.setItem('lifeline.settings', JSON.stringify({ themePref: '${theme}', showProgress: true, panelCollapsed: ${!panel}, panelBig: ${panel === 'big'}, notifyAtTime: false })); 1`);
  await cdp.send('Page.reload');
  await wait(600);
  await waitFor(cdp, `document.querySelectorAll('.node[data-node-id]').length > 5 && !!document.querySelector('.pill.today')`, 20000);
  await $(OVERLAY);
  await wait(1200);
  await $(`document.querySelector('.toast')?.remove(); 1`);
  const close = async () => {
    cdp.ws.close();
    app.kill();
    await wait(700);
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      /* WebView2 还没退完 */
    }
  };
  const grab = async () => Buffer.from((await cdp.send('Page.captureScreenshot', { format: 'png', optimizeForSpeed: true })).result.data, 'base64');
  const shot = async (file) => writeFileSync(file, await grab());
  return { cdp, $, grab, shot, close, w, h, dpr };
}

/**
 * 把截图裁好、切圆角、描一圈细边，拼成一张透明底的 PNG。都按像素一比一贴，不缩放，字不会糊。
 * 坐标、大小都是屏幕像素；items：{ png, sx, sy, w, h, x, y }
 */
async function compose(s, file, { w, h, items, radius, line, shadow }) {
  const data = items.map((i) => ({ ...i, png: i.png.toString('base64') }));
  const url = await s.$(`(async () => {
    const c = document.createElement('canvas');
    c.width = ${w};
    c.height = ${h};
    const g = c.getContext('2d');
    const box = (i, inset) => { g.beginPath(); g.roundRect(i.x + inset, i.y + inset, i.w - inset * 2, i.h - inset * 2, ${radius} - inset); };
    for (const i of ${JSON.stringify(data)}) {
      const img = await createImageBitmap(await (await fetch('data:image/png;base64,' + i.png)).blob());
      const shadow = ${JSON.stringify(shadow ?? null)};
      if (shadow) {
        g.save();
        Object.assign(g, { shadowColor: shadow.color, shadowBlur: shadow.blur, shadowOffsetY: shadow.y, fillStyle: '#000' });
        box(i, 1);
        g.fill();
        g.restore();
      }
      g.save();
      box(i, 0);
      g.clip();
      g.drawImage(img, i.sx, i.sy, i.w, i.h, i.x, i.y, i.w, i.h);
      g.restore();
      box(i, 1);
      g.lineWidth = 2;
      g.strokeStyle = '${line}';
      g.stroke();
    }
    return c.toDataURL('image/png');
  })()`);
  writeFileSync(file, Buffer.from(url.split(',')[1], 'base64'));
}

/** 一段动图：act 里的每个动作都会往后拍若干帧 */
async function film(name, opt, act) {
  const s = await studio(opt);
  const frames = mkdtempSync(join(tmpdir(), `lifeline-${name}-`));
  let n = 0;
  let ring = 1;
  let down = 0;
  let hint = 0;
  let hintTo = 0;
  let [x, y] = opt.cursor ?? [opt.w * 0.7, opt.h * 0.8];
  const send = (type, o = {}) => s.cdp.send('Input.dispatchMouseEvent', { type, x, y, button: 'none', buttons: 0, modifiers: mods, ...o });
  let mods = 0;
  await s.$(`window.__clock.manual(); 1`);
  const frame = async () => {
    ring = Math.min(1, ring + 1 / 24);
    hint += (hintTo - hint) * 0.28;
    await s.$(`(async () => { window.__cur(${x}, ${y}, ${down}, ${ring}); window.__keys(null, ${hint.toFixed(3)}); await window.__clock.step(${1000 / FPS}); return 1; })()`);
    if (d.rolling) await s.shot(join(frames, `f${String(n++).padStart(5, '0')}.png`));
  };
  const d = {
    ...s,
    rolling: false,
    frame,
    hold: async (ms) => {
      for (let i = 0; i < Math.round((ms / 1000) * FPS); i++) await frame();
    },
    rect: async (sel) => JSON.parse(await s.$(`(() => { const e = ${sel.startsWith('(') ? sel : `document.querySelector(${JSON.stringify(sel)})`}; if (!e) return 'null'; const r = e.getBoundingClientRect(); return JSON.stringify({ x: r.left, y: r.top, w: r.width, h: r.height }); })()`)),
    /** 按标题找卡片 */
    card: (title) => d.rect(`([...document.querySelectorAll('.node[data-node-id]')].find((e) => (e.querySelector('.title, .card-md')?.textContent ?? '').trim() === ${JSON.stringify(title)}))`),
    /** 指针走过去：起步、停下都慢 */
    move: async (tx, ty, ms = 600) => {
      const [fx, fy] = [x, y];
      const k = Math.max(1, Math.round((ms / 1000) * FPS));
      for (let i = 1; i <= k; i++) {
        const t = ease(i / k);
        x = fx + (tx - fx) * t;
        // 走一点点弧线，像手在动
        y = fy + (ty - fy) * t - Math.sin(Math.PI * t) * Math.min(18, Math.hypot(tx - fx, ty - fy) * 0.04);
        await send('mouseMoved', { button: down ? 'left' : 'none', buttons: down ? 1 : 0 });
        await frame();
      }
    },
    press: async () => {
      down = 1;
      ring = 0;
      await send('mousePressed', { button: 'left', buttons: 1, clickCount: 1 });
      await frame();
    },
    release: async () => {
      down = 0;
      await send('mouseReleased', { button: 'left', clickCount: 1 });
      await frame();
    },
    click: async (count = 1) => {
      for (let c = 1; c <= count; c++) {
        down = 1;
        ring = 0;
        await send('mousePressed', { button: 'left', buttons: 1, clickCount: c });
        for (let i = 0; i < 4; i++) await frame();
        down = 0;
        await send('mouseReleased', { button: 'left', clickCount: c });
        for (let i = 0; i < 4; i++) await frame();
      }
    },
    wheel: async (dy, m = 0) => {
      await s.cdp.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: 0, deltaY: dy, modifiers: m });
      await frame();
    },
    key: async (key, code, vk, m = 0, text) => {
      await s.cdp.send('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', key, code, windowsVirtualKeyCode: vk, modifiers: m, ...(text ? { text, unmodifiedText: text } : {}) });
      await s.cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk, modifiers: m });
      await frame();
    },
    mods: (m) => {
      mods = m;
    },
    /** 这一段不拍（画面先摆好、等提示条自己消失） */
    offstage: async (fn) => {
      const was = d.rolling;
      d.rolling = false;
      await fn();
      d.rolling = was;
    },
    /** 时间往前走，直到页面上没有它为止 */
    until: async (gone) => {
      for (let i = 0; i < 60 * 8 && (await s.$(`!!document.querySelector('${gone}')`)); i++) await frame();
    },
    type: async (text, ms = 95) => {
      for (const c of text) {
        await s.cdp.send('Input.insertText', { text: c });
        await d.hold(ms);
      }
    },
    /** 左下角的按键提示；不给就收起来 */
    hint: async (html) => {
      if (html) await s.$(`window.__keys(${JSON.stringify(html)}, ${hint.toFixed(3)}); 1`);
      hintTo = html ? 1 : 0;
    },
  };
  try {
    await act(d);
  } finally {
    await s.close();
  }
  const input = ['-y', '-loglevel', 'error', '-framerate', String(FPS), '-i', join(frames, 'f%05d.png')];
  const run = (args) => {
    const r = spawnSync('ffmpeg', [...input, ...args], { stdio: ['ignore', 'inherit', 'inherit'], env: { ...process.env, SVT_LOG: '1' } });
    if (r.status) throw new Error('ffmpeg 没合成出来：' + args.join(' '));
  };
  run(['-c:v', 'libsvtav1', '-crf', '14', '-preset', '3', '-g', '600', '-vf', 'scale=out_color_matrix=bt709:out_range=tv:flags=accurate_rnd+full_chroma_int', '-pix_fmt', 'yuv420p10le', '-svtav1-params', 'tune=0:scm=1:enable-overlays=1', '-color_range', 'tv', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'iec61966-2-1', '-f', 'avif', join(out, name + '.avif')]);
  // 不认 AVIF 的地方（比如有些看 Markdown 的软件）显示这一张
  copyFileSync(join(frames, `f${String(Math.round(n * (opt.poster ?? 0))).padStart(5, '0')}.png`), join(out, name + '.png'));
  console.log(`${name}：${n} 帧，${(n / FPS).toFixed(1)} 秒`);
  if (process.env.KEEP_FRAMES) console.log('帧在 ' + frames);
  else rmSync(frames, { recursive: true, force: true });
}

const HOME = ['Home', 'Home', 36];
const kbd = (...k) => k.map((x) => `<b>${x}</b>`).join('');
const M = { alt: 1, ctrl: 2, shift: 8 };
/** 动图的画面：窗口小一点，README 里缩着看字也认得出 */
const STAGE = { w: 1040, h: 650, dpr: 2, panel: false };
/** 开拍前把主干往上挪一点，底下留出地方 */
const lift = (d) =>
  d.offstage(async () => {
    for (let i = 0; i < 3; i++) await d.wheel(50);
    await d.hold(900);
  });

/** 未定的四栏都放上几条 */
function spread(all) {
  const when = { 给台式机清灰: 1, 学会游自由泳: 2, 把老照片扫进电脑: 2, '想去的地方：敦煌': 3 };
  const loose = all.find((n) => !n.date && !n.parentId);
  const far = all.find((n) => n.title === '想去的地方：敦煌');
  const more = (id, title, o) => ({ ...loose, id, title, type: 'todo', order: 9, ...o });
  return [
    ...all.map((n) => (n.date ? n : { ...n, col: when[n.title] ?? n.col })),
    more('u1', '换一把办公椅', { type: 'shopping', price: 1299 }),
    more('u2', '约牙医', { col: 1, note: '最好周末上午' }),
    more('u3', '先约莫高窟的票', { type: 'text', col: 3, parentId: far.id }),
  ];
}

const scenes = {
  /** 整个窗口，深色、浅色各一张 */
  async hero() {
    for (const theme of ['dark', 'light']) {
      const s = await studio({ w: 1280, h: 760, dpr: 2, theme });
      const pad = 48;
      const [w, h] = [1280 * 2, 760 * 2];
      await compose(s, join(out, `hero-${theme}.png`), {
        w: w + pad * 2,
        h: h + pad * 2,
        radius: 24,
        line: theme === 'dark' ? 'rgba(237,237,237,0.12)' : 'rgba(23,23,23,0.12)',
        shadow: { color: theme === 'dark' ? 'rgba(0,0,0,0.5)' : 'rgba(0,0,0,0.16)', blur: 56, y: 14 },
        items: [{ png: await s.grab(), sx: 0, sy: 0, w, h, x: pad, y: pad }],
      });
      await s.close();
    }
  },

  /** 三个细节：属性快填、右键菜单、按月跳转 */
  async details() {
    const H = 720;
    const s = await studio({ w: 1040, h: H, dpr: 2, panel: false });
    const at = async (sel) => JSON.parse(await s.$(`(() => { const r = (${sel}).getBoundingClientRect(); return JSON.stringify([r.left + r.width * 0.75, r.top + Math.min(20, r.height / 2)]); })()`));
    const card = (t) => at(`[...document.querySelectorAll('.node[data-node-id]')].find((e) => e.querySelector('.title')?.textContent.trim() === ${JSON.stringify(t)})`);
    const mouse = (type, [x, y], o = {}) => s.cdp.send('Input.dispatchMouseEvent', { type, x, y, button: 'none', buttons: 0, clickCount: 1, ...o });
    const click = async (p, button = 'left') => {
      await mouse('mouseMoved', p);
      await mouse('mousePressed', p, { button, buttons: button === 'left' ? 1 : 2 });
      await mouse('mouseReleased', p, { button });
      await wait(500);
    };
    const key = async (k, code, vk, text) => {
      await s.cdp.send('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', key: k, code, windowsVirtualKeyCode: vk, ...(text ? { text, unmodifiedText: text } : {}) });
      await wait(500);
    };
    const [w, h, gap] = [370 * 2, 576 * 2, 16 * 2];
    const items = [];
    const take = async (sx, sy) => items.push({ png: await s.grab(), sx: sx * 2, sy: sy * 2, w, h, x: items.length * (w + gap), y: 0 });
    /** 对着弹出来的那一块拍：左边、上边各留一点 */
    const around = async (sel, left, top) => {
      const [x, y] = JSON.parse(await s.$(`(() => { const r = document.querySelector('${sel}').getBoundingClientRect(); return JSON.stringify([r.left, r.top]); })()`));
      await take(Math.round(x - left), Math.round(Math.max(0, Math.min(y - top, H - h / 2))));
    };
    await click(await card('订高铁票'));
    await key('`', 'Backquote', 192, '`');
    await around('.attrs', 12, 28);
    await key('Escape', 'Escape', 27);
    await key('Escape', 'Escape', 27);
    await click(await card('回复评审意见'), 'right');
    await around('.ctxmenu', 128, 28);
    await key('Escape', 'Escape', 27);
    await key('Escape', 'Escape', 27);
    await click(await at(`document.querySelector('.month-label')`));
    await take(340, 0);
    await compose(s, join(out, 'details.png'), { w: w * 3 + gap * 2, h, radius: 24, line: 'rgba(237,237,237,0.12)', items });
    await s.close();
  },

  /** 未定放大成小时间轴，底下是大时间轴 */
  async undated() {
    const s = await studio({
      w: 1280,
      h: 760,
      dpr: 2,
      panel: 'big',
      nodes: spread,
    });
    const [w, h] = [1280 * 2, 664 * 2];
    await compose(s, join(out, 'undated.png'), { w, h, radius: 24, line: 'rgba(237,237,237,0.12)', items: [{ png: await s.grab(), sx: 0, sy: 0, w, h, x: 0, y: 0 }] });
    await s.close();
  },

  /** 手机上：时间轴、总览、未定 */
  async phone() {
    const dir = mkdtempSync(join(tmpdir(), 'lifeline-media-'));
    await buildWeb(join(dir, 'web'), { demo: true });
    const web = await serveWeb(join(dir, 'web'));
    const browser = await openBrowser(dir);
    const all = Object.fromEntries(spread(sample({ seed: 71, today: TODAY })).map((n) => [n.id, n]));
    const [w, h, gap] = [393, 760, 24];
    const m = await openPhone(browser, web.url, {
      width: w,
      height: h,
      insets: [14, 14],
      theme: 'dark',
      before: `${CLOCK}; if (!localStorage.getItem('${DEMO_KEY}')) localStorage.setItem('${DEMO_KEY}', ${JSON.stringify(JSON.stringify(all))});`,
    });
    const $ = async (expression) => (await m.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result.value;
    const items = [];
    const take = async () => items.push({ png: Buffer.from((await m.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'), sx: 0, sy: 0, w: w * 2, h: h * 2, x: items.length * (w + gap) * 2, y: 0 });
    await wait(900);
    await take();
    await m.tap('总览', 1200);
    await take();
    await m.tap('总览', 1200);
    await m.tap('.tray', 1200);
    await take();
    await compose({ $ }, join(out, 'phone.png'), { w: (w * 3 + gap * 2) * 2, h: h * 2, radius: 40, line: 'rgba(237,237,237,0.12)', items });
    browser.close();
    web.close();
    await wait(500);
    rmSync(dir, { recursive: true, force: true });
  },

  /** 缩放三档：完整卡片 → 只剩标题 → 概览，再点一天放大进去，最后回到今天（首尾接得上） */
  async zoom() {
    await film('zoom', { ...STAGE, cursor: [620, 560], poster: 0.46 }, async (d) => {
      const at = await d.card('种番茄');
      await d.move(at.x + at.w * 0.62, at.y + at.h * 0.6, 200);
      d.rolling = true;
      await d.hold(700);
      await d.hint(kbd('Ctrl') + '<span>+ 滚轮</span>');
      for (const pause of [900, 900, 700]) {
        for (let i = 0; i < 3; i++) {
          await d.wheel(100, M.ctrl);
          await d.hold(100);
        }
        await d.hold(pause);
      }
      await d.hint(null);
      const bar = await d.rect('.ov-hit[data-day="2026-10-17"]');
      await d.move(bar.x + bar.w / 2, bar.y + bar.h * 0.62, 650);
      await d.hold(150);
      await d.click();
      await d.hold(1300);
      await d.hint(kbd('Home'));
      await d.hold(120);
      await d.key(...HOME);
      const back = d.move(at.x + at.w * 0.62, at.y + at.h * 0.6, 750);
      await back;
      await d.hold(500);
      await d.hint(null);
      await d.hold(700);
    });
  },

  /** 只用键盘往下拆：双击新建，Ctrl + 回车写子项，Alt + 回车写下一条，Shift + Tab 升一级；最后一路撤销回到开头 */
  async outline() {
    const nodes = (list) => {
      const drop = new Set(list.filter((n) => n.date === TODAY && !n.parentId && n.col > 0).map((n) => n.id));
      for (let more = true; more; ) {
        more = false;
        for (const n of list) if (n.parentId && drop.has(n.parentId) && !drop.has(n.id)) more = !!drop.add(n.id);
      }
      return list.filter((n) => !drop.has(n.id));
    };
    await film('outline', { ...STAGE, cursor: [820, 560], nodes, poster: 0.72 }, async (d) => {
      await lift(d);
      const day = await d.rect('.frame.today');
      const key = { child: ['Enter', 'Enter', 13, M.ctrl, '\r'], next: ['Enter', 'Enter', 13, M.alt, '\r'], up: ['Tab', 'Tab', 9, M.shift], save: ['Enter', 'Enter', 13, 0, '\r'] };
      const then = async (hint, k, text) => {
        await d.hint(hint);
        await d.hold(260);
        await d.key(...key[k]);
        await d.hold(200);
        if (text) await d.type(text);
        await d.hold(170);
      };
      const CHILD = kbd('Ctrl', 'Enter') + '<span>写子项</span>';
      const NEXT = kbd('Alt', 'Enter') + '<span>写下一条</span>';
      d.rolling = true;
      await d.hold(400);
      await d.hint('<span>双击空白处新建</span>');
      const trunk = await d.rect('.pill.today');
      await d.move(day.x + day.w + 8, trunk.y + 78, 650);
      await d.click(2);
      await d.hold(120);
      await d.move(day.x + day.w - 40, trunk.y + 330, 500);
      await d.type('周末去露营');
      await d.hold(200);
      await then(CHILD, 'child', '装备');
      await then(CHILD, 'child', '帐篷');
      await then(NEXT, 'next', '炉子和气罐');
      await then(NEXT, 'next', '头灯');
      await then(NEXT, 'next', '');
      await then(kbd('Shift', 'Tab') + '<span>升一级</span>', 'up', '吃的');
      await then(CHILD, 'child', '玉米');
      await then(NEXT, 'next', '腌好的鸡翅');
      await then(kbd('Enter') + '<span>保存</span>', 'save', '');
      await d.hold(1300);
      await d.hint(kbd('Ctrl', 'Z') + '<span>撤销</span>');
      await d.hold(350);
      for (let i = 0; i < 20 && (await d.card('周末去露营')); i++) {
        await d.key('z', 'KeyZ', 90, M.ctrl);
        await d.hold(110);
      }
      await d.hold(300);
      await d.hint(null);
      await d.move(820, 560, 600);
      await d.offstage(() => d.until('.toast'));
      await d.hold(400);
    });
  },

  /** 拖：换顺序、放进别的节点、换到明天；最后一路撤销回到开头 */
  async drag() {
    const nodes = (list) => {
      const today = list.filter((n) => n.date === TODAY);
      const tree = today.find((n) => n.title === '种番茄');
      const rest = list.filter((n) => n.date !== TODAY || (n.col === 0 && n.side === 'below'));
      const make = (id, title, o = {}) => ({ ...tree, id, title, parentId: null, color: null, tags: [], status: 'todo', ...o });
      return [
        ...rest.filter((n) => n.date !== TODAY).filter((n) => n.date !== '2026-10-16' || n.side === 'below'),
        make('d1', '羽毛球', { type: 'event', time: '19:30', location: '体育馆 2 号场', col: 0, order: 1 }),
        make('d2', '给绿萝浇水', { col: 0, order: 2 }),
        make('d3', '取快递\n驿站 3 号架', { col: 0, order: 3 }),
        make('d4', '订高铁票', { col: 0, order: 4 }),
        make('d5', '去海边三天', { col: 1, order: 1, color: 'cyan' }),
        make('d6', '订民宿', { col: 1, order: 1, parentId: 'd5', status: 'done' }),
        make('d7', '行李', { col: 1, order: 2, parentId: 'd5' }),
        make('d8', '防晒霜', { col: 1, order: 1, parentId: 'd7' }),
        make('d9', '泳镜', { col: 1, order: 2, parentId: 'd7' }),
      ];
    };
    await film('drag', { ...STAGE, cursor: [330, 590], nodes, poster: 0.42 }, async (d) => {
      await lift(d);
      const grip = (r) => [r.x + r.w * 0.72, r.y + Math.min(r.h / 2, 20)];
      d.rolling = true;
      await d.hold(400);
      // 换顺序
      await d.hint('<span>拖动换顺序</span>');
      const water = await d.card('给绿萝浇水');
      const parcel = await d.card('取快递');
      await d.move(...grip(water), 650);
      await d.hold(120);
      await d.press();
      await d.move(grip(water)[0] + 6, parcel.y + parcel.h + 3, 750);
      await d.hold(250);
      await d.release();
      await d.hold(750);
      // 放进别的节点
      await d.hint('<span>拖到另一个节点上，放进它的子项</span>');
      const ticket = await d.card('订高铁票');
      const trip = await d.card('去海边三天');
      await d.move(...grip(ticket), 550);
      await d.hold(120);
      await d.press();
      await d.move(trip.x + trip.w * 0.55, trip.y + trip.h * 0.5, 850);
      await d.hold(750);
      await d.release();
      await d.hold(950);
      // 换到明天
      await d.hint(kbd('Shift') + '<span>+ 拖动，换到别的日子</span>');
      const parcel2 = await d.card('取快递');
      await d.move(...grip(parcel2), 600);
      await d.hold(120);
      d.mods(M.shift);
      await d.press();
      const near = await d.card('核对预算表');
      await d.move(near.x + near.w * 0.62, near.y + near.h + 6, 950);
      await d.hold(500);
      await d.release();
      d.mods(0);
      await d.hold(1000);
      await d.hint(kbd('Ctrl', 'Z') + '<span>撤销</span>');
      await d.hold(300);
      for (let i = 0; i < 3; i++) {
        await d.key('z', 'KeyZ', 90, M.ctrl);
        await d.hold(420);
      }
      await d.key('Escape', 'Escape', 27);
      await d.hint(null);
      await d.move(330, 590, 550);
      await d.offstage(() => d.until('.toast'));
      await d.hold(400);
    });
  },

  /** 拼音搜索：边打边出结果，回车飞过去，再回到今天 */
  async search() {
    await film('search', { ...STAGE, cursor: [700, 585], poster: 0.38 }, async (d) => {
      d.rolling = true;
      await d.hold(500);
      await d.hint(kbd('Ctrl', 'F'));
      await d.hold(250);
      await d.key('f', 'KeyF', 70, M.ctrl);
      await d.hold(450);
      await d.hint('<span>打拼音就行</span>');
      await d.type('niunai', 130);
      await d.hold(900);
      await d.hint(kbd('↓'));
      for (let i = 0; i < 2; i++) {
        await d.key('ArrowDown', 'ArrowDown', 40);
        await d.hold(380);
      }
      await d.hint(kbd('Enter') + '<span>跳过去</span>');
      await d.hold(300);
      await d.key('Enter', 'Enter', 13, 0, '\r');
      await d.hold(1800);
      await d.hint(kbd('Home') + '<span>回到今天</span>');
      await d.hold(250);
      await d.key(...HOME);
      await d.hold(900);
      await d.key('Escape', 'Escape', 27);
      await d.hint(null);
      await d.hold(600);
    });
  },
};

for (const name of want) {
  if (!scenes[name]) throw new Error('没有这一段：' + name);
  await scenes[name]();
}
