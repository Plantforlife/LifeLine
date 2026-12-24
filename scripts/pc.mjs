// 自测用的「电脑」：真的桌面程序，或者电脑网页。两边是同一套界面，鼠标键盘走和真的一样的路，用法也一样。
// 桌面程序用临时数据目录，窗口开在屏幕外面；网页用无头浏览器。

import { writeFileSync } from 'node:fs';
import { connect, freePort, launch, TOURED, wait } from './cdp.mjs';

/** 每开一台换一段端口：同时开的不会抢到同一个 */
let port = 9700 + (process.pid % 150);

/** 鼠标、键盘、看界面。send：发一条调试命令，返回结果；evaluate：在页面里算一句 */
function drive(send, evaluate) {
  const run = (fn, ...a) => evaluate(`(${fn})(${a.map((x) => JSON.stringify(x)).join(',')})`);
  const until = async (fn, ...a) => {
    for (const end = Date.now() + 8000; Date.now() < end; await wait(40)) if (await run(fn, ...a)) return true;
    throw new Error(`等不到 ${fn.toString().slice(0, 120)} ${JSON.stringify(a)}`);
  };
  const box = (sel) =>
    run((sel) => {
      const e = document.querySelector(sel);
      if (!e) return null;
      const r = e.getBoundingClientRect();
      return { x: r.left, y: r.top, w: r.width, h: r.height, cx: r.left + r.width / 2, cy: r.top + r.height / 2 };
    }, sel);
  const mouse = (type, x, y, o = {}) => send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: 0, clickCount: 1, ...o });
  const press = (x, y, o = {}) => mouse('mousePressed', x, y, { buttons: o.button === 'right' ? 2 : 1, ...o });
  const card = (id) => `.node[data-node-id="${id}"]`;
  const key = async (k, code, vk, modifiers = 0, text) => {
    await send('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', key: k, code, windowsVirtualKeyCode: vk, modifiers, ...(text && { text, unmodifiedText: text }) });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk, modifiers });
    await wait(120);
  };

  const pc = {
    send,
    evaluate,
    run,
    until,
    box,
    mouse,
    press,
    key,
    /** 点一下：选择器，或者一个点 */
    async click(sel, after = 200, o = {}) {
      const r = typeof sel === 'string' ? await box(sel) : { cx: sel[0], cy: sel[1] };
      if (!r) throw new Error(`没有 ${sel}`);
      await mouse('mouseMoved', r.cx, r.cy);
      await press(r.cx, r.cy, o);
      await mouse('mouseReleased', r.cx, r.cy, { ...o, buttons: 0 });
      await wait(after);
    },
    async type(text) {
      await send('Input.insertText', { text });
      await wait(100);
    },
    enter: () => key('Enter', 'Enter', 13, 0, '\r'),
    esc: () => key('Escape', 'Escape', 27),
    ctrl: (ch) => key(ch, `Key${ch.toUpperCase()}`, ch.toUpperCase().charCodeAt(0), 2),
    /** 填一格 */
    async fill(name, text) {
      await pc.click(`[name="${name}"]`, 60);
      await run((n) => document.querySelector(`[name="${n}"]`).select(), name);
      await pc.type(text);
    },
    /** 点有这几个字的按钮 */
    async button(text, after = 200) {
      const r = await run((t) => {
        const e = [...document.querySelectorAll('button')].find((b) => b.innerText.trim().startsWith(t) && b.offsetWidth);
        if (!e) return null;
        e.scrollIntoView({ block: 'nearest' });
        const r = e.getBoundingClientRect();
        return [r.left + r.width / 2, r.top + r.height / 2];
      }, text);
      if (!r) throw new Error(`没有写着「${text}」的按钮`);
      await pc.click(r, after);
    },
    title: (id) => run((s) => document.querySelector(s)?.innerText ?? null, card(id)),
    async sees(id, text) {
      for (const end = Date.now() + 8000; Date.now() < end; await wait(40)) if ((await pc.title(id))?.includes(text)) return;
      throw new Error(`电脑上 ${id} 没变成「${text}」，还是 ${JSON.stringify(await pc.title(id))}`);
    },
    gone: (id) => until((s) => !document.querySelector(s), card(id)),
    /** 双击进去改正文，还没保存 */
    async write(id, text) {
      await pc.still();
      const r = await box(card(id));
      const x = r.x + Math.min(40, r.w * 0.4);
      await pc.click([x, r.y + 14], 30);
      await press(x, r.y + 14, { clickCount: 2 });
      await mouse('mouseReleased', x, r.y + 14, { clickCount: 2 });
      await until(() => !!document.querySelector('.node.editing textarea'));
      await run(() => document.querySelector('.node.editing textarea').select());
      await pc.type(text);
    },
    /** 等画面停稳：卡片和日期的位置连着几次都没变 */
    async still() {
      let last = null;
      for (let same = 0, end = Date.now() + 6000; same < 4 && Date.now() < end; await wait(50)) {
        const now = await run(() => [...document.querySelectorAll('.node[data-node-id], .pill')].map((e) => e.getBoundingClientRect()).map((r) => `${r.left.toFixed(1)},${r.top.toFixed(1)}`).join(';'));
        same = now === last ? same + 1 : 0;
        last = now;
      }
    },
    /** 打开设置、翻到哪一页。open 是 false 就关上 */
    async settings(open = true, page = '同步') {
      if ((await run(() => !!document.querySelector('.settings-veil:not([data-out])'))) !== open) await (open ? pc.click('.settings-btn', 320) : pc.esc().then(() => wait(260)));
      if (open) await pc.click(`.set-nav [title="${page}"]`, 320);
    },
    /** 同步那一页上写的状态 */
    status: () => run(() => document.querySelector('.sync-state')?.textContent ?? null),
    synced: () => until(() => document.querySelector('.sync-state')?.textContent === '已同步'),
    async shot(file) {
      const { data } = await send('Page.captureScreenshot', { format: 'png' });
      writeFileSync(file, Buffer.from(data, 'base64'));
    },
  };
  return pc;
}

/** 开一台桌面程序。dataDir 里有上次的数据就接着用 */
export async function openPc(exe, dataDir) {
  port += 9;
  const at = await freePort(port);
  const app = launch(exe, dataDir, at);
  let alive = true;
  const exited = new Promise((res) => app.once('exit', () => ((alive = false), res(true))));
  const cdp = await connect(at);
  const errors = [];
  cdp.ws.addEventListener('message', (m) => {
    const { method, params: p } = JSON.parse(m.data);
    if (method === 'Runtime.exceptionThrown') errors.push(p.exceptionDetails.exception?.description ?? p.exceptionDetails.text);
    if (method === 'Runtime.consoleAPICalled' && p.type === 'error') errors.push(p.args.map((a) => a.value ?? a.description).join(' '));
  });
  await cdp.send('Runtime.enable');

  const pc = drive((m, p) => cdp.send(m, p).then((r) => r.result), cdp.evaluate);
  return Object.assign(pc, {
    errors,
    alive: () => alive,
    invoke: (cmd, args = {}) => cdp.evaluate(`window.__TAURI_INTERNALS__.invoke(${JSON.stringify(cmd)}, ${JSON.stringify(args)})`),
    /** 放好一套数据再重新打开页面。ts：算什么时候记的 */
    async seed(nodes, ts) {
      await pc.invoke('db_apply', { changes: nodes.map((n) => ({ id: n.id, before: null, after: n })), ts });
      await pc.run(() => location.reload());
      await wait(300);
      await pc.ready();
    },
    ready: () => pc.until(() => !!document.querySelector('.canvas .pill, .fallback')),
    db: async () => Object.fromEntries((await pc.invoke('db_load')).map((s) => JSON.parse(s)).map((n) => [n.id, n])),
    /** 登录：设置里填地址、用户名、密码 */
    async login({ server, name, password }) {
      await pc.settings();
      await pc.fill('server', server);
      await pc.fill('username', name);
      await pc.fill('password', password);
      await pc.click('.sync-form .btn', 60);
    },
    /** 点右上角的叉。返回过了多久才真的退出（毫秒）；没退出返回 null */
    async close(ms = 9000) {
      if (!alive) return 0;
      const t = Date.now();
      await pc.click('.winctl .close', 0).catch(() => {});
      return (await Promise.race([exited, wait(ms)])) ? Date.now() - t : null;
    },
    async kill() {
      cdp.ws.close();
      if (alive) app.kill();
      await Promise.race([exited, wait(3000)]);
    },
  });
}

/**
 * 用无头浏览器（phone.mjs 的 openBrowser）开一个电脑大小的窗口。ready：出现什么算打开了。
 * together：和这个窗口用同一份 cookie、同一份存储（同一个浏览器里的两个标签页）。tour：第一次打开，会出来新手教程
 */
export async function openDesk(browser, url, { width = 1440, height = 900, scheme = 'dark', theme = null, before = '', ready = '.canvas .pill', together = null, tour = false } = {}) {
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
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  await send('Emulation.setFocusEmulationEnabled', { enabled: true });
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
  if (theme) before += `localStorage.setItem('lifeline.settings', '{"themePref":"${theme}"}');`;
  if (!tour) before += TOURED;
  if (before) await send('Page.addScriptToEvaluateOnNewDocument', { source: `if (location.href.startsWith(${JSON.stringify(url)})) { ${before} }` });
  const evaluate = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description?.split('\n').slice(0, 2).join(' ') ?? r.exceptionDetails.text);
    return r.result.value;
  };
  const pc = drive(send, evaluate);
  await send('Page.navigate', { url });
  await pc.until((w) => !!document.querySelector(w), ready);
  await wait(200);
  return Object.assign(pc, {
    context: browserContextId,
    errors,
    /** 登录页上填用户名、密码 */
    async login({ name, password }) {
      await pc.until(() => document.querySelector('.door .pill')?.textContent.includes('登录'));
      await pc.fill('username', name);
      await pc.fill('password', password);
      await pc.click('.door-go', 60);
    },
    inside: () => pc.until(() => !!document.querySelector('.canvas .pill') && !document.querySelector('.door')),
    close: () => (together ? browser.send('Target.closeTarget', { targetId }) : browser.send('Target.disposeBrowserContext', { browserContextId })),
  });
}
