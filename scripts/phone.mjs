// 手机自测共用：用无头 Edge（没有就用 Chrome）开成手机大小的窗口，用真实的触摸事件点、按住、拖、捏。
// 键盘是假的：输入框一聚焦，看得见的那块就变矮，和 iPhone 一样。

import { spawn } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { freePort, wait } from './cdp.mjs';

const EXES = [
  process.env.QA_BROWSER,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
].filter(Boolean);

/** 起一个无头浏览器，打开 url。配置放在 tmp 里，不碰平时用的那个 */
export function startBrowser(tmp, port, url, more = []) {
  const exe = EXES.find((f) => existsSync(f));
  if (!exe) throw new Error('找不到 Edge 或 Chrome，用环境变量 QA_BROWSER 指一个');
  return spawn(exe, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${join(tmp, 'profile')}`, '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', ...more, url], { stdio: 'ignore' });
}

/** 开一个无头浏览器，可以在里面开好几个互不影响的窗口 */
export async function openBrowser(tmp, more = []) {
  const port = await freePort(9800 + (process.pid % 90));
  const app = startBrowser(tmp, port, 'about:blank', more);
  // 连上整个浏览器；每个窗口一个会话，自己的 localStorage，互不影响
  let url;
  for (let i = 0; i < 80 && !url; i++) {
    url = await fetch(`http://127.0.0.1:${port}/json/version`).then((r) => r.json(), () => null).then((v) => v?.webSocketDebuggerUrl);
    if (!url) await wait(100);
  }
  const ws = new WebSocket(url);
  await new Promise((res, rej) => ((ws.onopen = res), (ws.onerror = rej)));
  let seq = 0;
  const pending = new Map();
  const events = new Map();
  ws.onmessage = (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id) {
      const p = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) p.rej(new Error(`${p.method}: ${msg.error.message}`));
      else p.res(msg.result);
    } else events.get(msg.sessionId)?.(msg);
  };
  const send = (method, params = {}, sessionId) =>
    new Promise((res, rej) => {
      pending.set(++seq, { res, rej, method });
      ws.send(JSON.stringify({ id: seq, method, params, ...(sessionId && { sessionId }) }));
    });
  const close = () => {
    ws.close();
    app.kill();
  };
  return { send, events, close };
}

/** 假的 iPhone 键盘：输入框聚焦以后，看得见的那块变矮；页面本身不变 */
function fakeKeyboard(size) {
  let h = null;
  const vv = new EventTarget();
  const get = (fn) => ({ get: fn });
  Object.defineProperties(vv, { height: get(() => h ?? innerHeight), width: get(() => innerWidth), offsetTop: get(() => 0), offsetLeft: get(() => 0), scale: get(() => 1) });
  Object.defineProperty(window, 'visualViewport', { get: () => vv });
  window.__dips = 0;
  const field = () => {
    const e = document.activeElement;
    return !!e && (e.tagName === 'TEXTAREA' || (e.tagName === 'INPUT' && !/checkbox|time/.test(e.type)));
  };
  const set = (on) => {
    if (on === (h !== null)) return;
    if (!on) window.__dips++;
    h = on ? innerHeight - size : null;
    vv.dispatchEvent(new Event('resize'));
  };
  document.addEventListener('focusin', () => setTimeout(() => field() && set(true), 60));
  document.addEventListener('focusout', () => setTimeout(() => !field() && set(false), 30));
}

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1';

/** 找一个看得见的元素：选择器，或者按钮上的字 */
function pick(w) {
  const all = /^[.#[]/.test(w) ? [...document.querySelectorAll(w)] : [...document.querySelectorAll('button,label')].filter((e) => e.innerText?.trim() === w || e.getAttribute('aria-label') === w);
  const seen = all.filter((e) => e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden' && !e.closest('.out, [data-out]'));
  // 同名的先要屏幕上看得见的
  return seen.find((e) => { const r = e.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight; }) ?? seen[0];
}

/**
 * 开一个手机大小的窗口。before：每次打开网页之前跑的一段脚本；ready：出现什么算打开了。
 * together：和这个窗口用同一份 cookie、同一份存储（同一台手机上的两个窗口）；apple：自称是 iPhone
 */
export async function openPhone(browser, url, { width = 393, height = 852, screen = [width, height], insets = [59, 34], installed = false, scheme = 'dark', theme = null, reduce = false, slow = 0, before = '', ready = '.day', together = null, keyboard = 382, apple = false } = {}) {
  const browserContextId = together?.context ?? (await browser.send('Target.createBrowserContext')).browserContextId;
  const { targetId } = await browser.send('Target.createTarget', { url: 'about:blank', browserContextId, width, height, newWindow: true });
  const { sessionId } = await browser.send('Target.attachToTarget', { targetId, flatten: true });
  const send = (m, p) => browser.send(m, p, sessionId);
  const errors = [];
  browser.events.set(sessionId, ({ method, params: p }) => {
    if (method === 'Runtime.exceptionThrown') errors.push(p.exceptionDetails.exception?.description?.split('\n')[0] ?? p.exceptionDetails.text);
    if (method === 'Runtime.consoleAPICalled' && /error|warning/.test(p.type)) errors.push(p.args.map((a) => a.value ?? a.description).join(' ').slice(0, 200));
    if (method === 'Log.entryAdded' && /error|warning/.test(p.entry.level)) errors.push(`${p.entry.text} ${p.entry.url ?? ''}`);
  });
  await Promise.all([send('Page.enable'), send('Runtime.enable'), send('Log.enable')]);
  await send('Emulation.setDeviceMetricsOverride', { width, height, screenWidth: screen[0], screenHeight: screen[1], deviceScaleFactor: 2, mobile: true });
  await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  await send('Emulation.setFocusEmulationEnabled', { enabled: true });
  await send('Emulation.setSafeAreaInsetsOverride', { insets: { top: insets[0], topMax: insets[0], bottom: insets[1], bottomMax: insets[1] } });
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }, { name: 'prefers-reduced-motion', value: reduce ? 'reduce' : 'no-preference' }] });
  if (slow) await send('Emulation.setCPUThrottlingRate', { rate: slow });
  if (apple) await send('Emulation.setUserAgentOverride', { userAgent: IPHONE });
  const source = `if (location.href.startsWith(${JSON.stringify(url)})) {
    ${before}
    ${theme ? `localStorage.setItem('lifeline.settings', '{"themePref":"${theme}"}');` : ''}
    ${installed ? "Object.defineProperty(navigator, 'standalone', { value: true });" : ''}
    window.__pick = ${pick};
    (${fakeKeyboard})(${keyboard});
  }`;
  await send('Page.addScriptToEvaluateOnNewDocument', { source });

  const run = async (fn, ...a) => {
    const r = await send('Runtime.evaluate', { expression: `(${fn})(...${JSON.stringify(a)})`, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description?.split('\n').slice(0, 2).join(' ') ?? r.exceptionDetails.text);
    return r.result.value;
  };
  const until = async (fn, ...a) => {
    for (let i = 0; i < 100; i++) {
      const v = await run(fn, ...a);
      if (v) return v;
      await wait(50);
    }
    const over = await run((w) => { const r = window.__pick?.(w)?.getBoundingClientRect(); const e = r && document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return r ? `，它在 ${[r.x, r.y, r.width, r.height].map(Math.round)}，那里是 ${e?.outerHTML.slice(0, 120)}` : ''; }, a[0]).catch(() => '');
    throw new Error(`等不到 ${a[0] ?? String(fn).slice(0, 90)}${over}`);
  };
  const t0 = Date.now();
  await send('Page.navigate', { url });
  await until((w) => !!document.querySelector(w), ready);
  const opened = Date.now() - t0;
  await wait(300);

  const pts = (list) => list.map(([x, y], id) => ({ x, y, id }));
  /** 上一个手势是几点（毫秒）；swift：手指还在动，马上就要松开 */
  let at = 0;
  let swift = false;
  /** 手势带上它该有的时间：电脑忙、送晚了，甩得多快也不变。真手机上记的也是手指碰屏幕那一刻，不是送到网页的时候 */
  const fire = (type, list, due = Date.now()) => {
    at = Math.min(due, Date.now());
    swift = false;
    return send('Input.dispatchTouchEvent', { type, touchPoints: pts(list), timestamp: at / 1000 });
  };
  const touch = (type, ...list) => fire(type, list, type === 'touchEnd' && swift ? at + 5 : undefined);
  const find = (what) =>
    until((w) => {
      const r = window.__pick(w)?.getBoundingClientRect();
      return r && { x: r.x, y: r.y, w: r.width, h: r.height, cx: r.x + r.width / 2, cy: r.y + r.height / 2, bottom: r.bottom, right: r.right };
    }, what);
  /** 手指点得到它的地方：中间被别的盖住就换个露出来的地方，全盖住就是点不到。还在滑的等它停稳，不然照着旧位置点空了（hasty：就要趁它动着点） */
  const reach = (what, hasty) =>
    until(async (w, hasty) => {
      const at = () => window.__pick(w)?.getBoundingClientRect();
      const was = !hasty && at();
      if (was) await new Promise((f) => setTimeout(f, 50));
      const el = window.__pick(w);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      if (was && Math.abs(r.x - was.x) + Math.abs(r.y - was.y) > 0.5) return null;
      const spots = [[0.5, 0.5], [0.5, 0.2], [0.5, 0.8], [0.2, 0.5], [0.8, 0.5]].map(([a, b]) => [r.x + r.width * a, r.y + r.height * b]);
      return spots.find(([x, y]) => el.contains(document.elementFromPoint(x, y)));
    }, what, hasty);
  const m = {
    context: browserContextId,
    send,
    run,
    until,
    errors,
    opened,
    touch,
    find,
    async tapAt(x, y, rest = 260) {
      await touch('touchStart', [x, y]);
      await wait(30);
      await touch('touchEnd');
      await wait(rest);
    },
    async tap(what, rest = 260, hasty = false) {
      const [x, y] = await reach(what, hasty);
      await m.tapAt(x, y, rest);
    },
    type: (text) => send('Input.insertText', { text }).then(() => wait(40)),
    async key(key, mod = 0) {
      const code = { Enter: 13, Escape: 27 }[key];
      const p = { key, code: key, windowsVirtualKeyCode: code, modifiers: mod, ...(key === 'Enter' && { text: '\r' }) };
      await send('Input.dispatchKeyEvent', { type: 'keyDown', ...p });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', ...p });
      await wait(120);
    },
    /** 按住，从菜单里打开属性 */
    async attrs(id) {
      await m.hold(id);
      await m.drop(320);
      await m.tap('属性', 520);
    },
    /** 从设置里撤销一次 */
    async undo() {
      await m.tap('设置', 420);
      await m.tap('.undo button', 200);
      await m.tapAt(200, 90, 420);
    },
    /** 时间轴上某一条的卡片 */
    card: (id) => find(`.tl [data-id="${id}"] .card`),
    /** 滑一下，停住再松手（松手时还在动的话有惯性，无头浏览器会把接下来的第一下点击吃掉） */
    async swipe(from, to, rest = 60) {
      m.x = 200;
      m.y = from;
      await touch('touchStart', [m.x, m.y]);
      await m.to(200, to, { n: 8, ms: 80, rest: 160 });
      await touch('touchEnd');
      await wait(rest);
    },
    /** 甩一下：松手时还在动，后面跟着一段惯性。电脑忙起来，手势送晚了会没有惯性，那就再甩一次 */
    async fling(from, to) {
      for (let n = 0; n < 3; n++) {
        m.x = 330;
        m.y = from;
        await touch('touchStart', [m.x, m.y]);
        await m.to(330, to, { n: 6, ms: 60, rest: 0 });
        await touch('touchEnd');
        const was = await m.scroll();
        await wait(50);
        if ((await m.scroll()) !== was) return;
      }
    },
    /** 等它自己停下来 */
    async stop() {
      for (let was = NaN, now = await m.scroll(); was !== now; now = await m.scroll()) {
        was = now;
        await wait(120);
      }
    },
    /** 按住一张卡片，直到浮起来。再按着不动，菜单就出来 */
    async hold(id, dx = 60) {
      const r = await m.card(id);
      m.x = r.x + dx;
      m.y = r.y + 18;
      await touch('touchStart', [m.x, m.y]);
      await until(() => !!document.querySelector('.tl .card.held, .menu:not(.out)'));
    },
    menu: () => run(() => !!document.querySelector('.menu:not(.out) .pop')),
    editing: () => run(() => !!document.querySelector('.card.edit')),
    /** 手指滑到 */
    async to(x, y, { n = 12, ms = 170, rest = 240 } = {}) {
      const [a, b, start] = [m.x, m.y, Date.now()];
      for (let i = 1; i <= n; i++) {
        await fire('touchMove', [[a + ((x - a) * i) / n, b + ((y - b) * i) / n]], start + (ms * i) / n);
        await wait(ms / n);
      }
      swift = rest === 0;
      m.x = x;
      m.y = y;
      await wait(rest);
    },
    /** 拖到这一条的上边。路上停顿久了别的会先让开，它就挪了地方：和人一样，看着再对准一次 */
    async above(id, rest = 240) {
      await m.to(m.x, (await m.card(id)).y - 3, { rest: 200 });
      const { y } = await m.card(id);
      if (Math.abs(y - 3 - m.y) > 1) await m.to(m.x, y - 3, { n: 4, ms: 60, rest: 0 });
      await wait(rest);
    },
    async drop(rest = 380) {
      await touch('touchEnd');
      await wait(rest);
    },
    async pinch(a, b, cy = 430, rest = 420) {
      const two = (d) => [[196, cy - d / 2], [196, cy + d / 2]];
      await touch('touchStart', two(a)[0]);
      await touch('touchStart', ...two(a));
      for (let i = 1; i <= 12; i++) {
        await touch('touchMove', ...two(a + ((b - a) * i) / 12));
        await wait(15);
      }
      await touch('touchEnd');
      await wait(rest);
    },
    /** 屏幕上某天从上到下 */
    order: (date) => run((d) => [...document.querySelectorAll(`.day[data-date="${d}"] .row[data-id]`)].map((r) => '·'.repeat(Number(r.style.getPropertyValue('--d'))) + r.dataset.id).join(' '), date),
    sheet: () => run(() => document.querySelector('.layer:not(.out) .sheet h2')?.firstChild.textContent ?? null),
    scroll: () => run(() => document.querySelector(`.tl[data-page="${document.querySelector('.phone').dataset.page}"]`).scrollTop),
    /** 在哪一页：时间轴 time、未定 undated */
    page: () => run(() => document.querySelector('.phone').dataset.page),
    /** 伸到屏幕右边外面去的（能横着滑的那几排不算） */
    outside: () => run(() => [...document.querySelectorAll('.phone *')].filter((e) => { const r = e.getBoundingClientRect(); return r.width && r.right > innerWidth + 1 && !e.closest('.chips.scroll, .md pre'); }).map((e) => e.className).slice(0, 5)),
    async shot(file) {
      const { data } = await send('Page.captureScreenshot', { format: 'png' });
      writeFileSync(file, Buffer.from(data, 'base64'));
    },
    close: () => (together ? browser.send('Target.closeTarget', { targetId }) : browser.send('Target.disposeBrowserContext', { browserContextId })),
  };
  return m;
}
