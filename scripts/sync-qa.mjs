// 登录和同步的自测：真的服务器（临时数据，只在本机），几台「手机」、几个电脑网页和真的桌面程序一起用。
// 用的是没加密的地址（浏览器里把 lifeline.test 指到本机），和家里局域网的情形一样。账号、密码都是当场随机编的。
//
// 用法：node scripts/sync-qa.mjs            全跑
//       node scripts/sync-qa.mjs 断网 登录   只跑名字里带这些字的组
//       node scripts/sync-qa.mjs --shots 文件夹   每组结束时存图
// 桌面程序先用 `npx tauri build` 打好；设 LIFELINE_EXE 可以测别的 exe。没有 exe 就跳过电脑那几组。
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from '../server/index.mjs';
import { sweep, wait } from './cdp.mjs';
import { openDesk, openPc } from './pc.mjs';
import { openBrowser, openPhone } from './phone.mjs';
import { sample } from './sample.mjs';
import { buildWeb } from './web.mjs';

const src = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const at = args.indexOf('--shots');
const shots = at >= 0 ? args.splice(at, 2)[1] : null;
if (shots) mkdirSync(shots, { recursive: true });
const exe = process.env.LIFELINE_EXE ?? join(src, 'src-tauri', 'target', 'release', 'lifeline.exe');

const day = (off) => {
  const d = new Date();
  d.setDate(d.getDate() + off);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const T = day(0);
const OLD = Date.now() - 3 * 86_400_000;
const blank = { title: '', type: 'text', status: 'todo', date: T, time: null, parentId: null, col: 0, side: 'below', order: 0, collapsed: false, repeat: null, seriesId: null, repeatChildren: 'ask', priority: 0, deadline: null, location: '', price: null, qty: null, links: [], tags: [], color: null, createdAt: OLD, updatedAt: OLD, completedAt: null, v: 2, reminders: [], note: '', attachments: [], store: '', estimate: null };
const FEW = [
  { id: 'milk', title: '买牛奶', type: 'shopping', order: 0 },
  { id: 'book', title: '还书', type: 'todo', order: 1 },
  { id: 'trip', title: '周末去哪', order: 2 },
  { id: 'call', title: '打电话', type: 'todo', date: day(1), order: 0 },
].map((p) => ({ ...blank, ...p }));
/** 前后铺满，看位置会不会跳 */
const MANY = [...FEW, ...sample({ today: T, past: 60, next: 40 }).filter((n) => n.date && n.date !== T && n.date !== day(1)).map((n) => ({ ...n, updatedAt: OLD, createdAt: OLD }))];

const t0 = Date.now();
const tmp = mkdtempSync(join(tmpdir(), 'lifeline-sync-qa-'));
const dist = join(tmp, 'dist');
const packed = buildWeb(dist);
const [browser] = await Promise.all([openBrowser(tmp, ['--host-resolver-rules=MAP lifeline.test 127.0.0.1']), packed]);

/** 浏览器和 fetch 都不让连的端口（留给别的协议用的），随机抽到就换一个 */
const BAD_PORTS = new Set([1719, 1720, 1723, 2049, 3659, 4045, 4190, 5060, 5061, 6000, 6566, 6665, 6666, 6667, 6668, 6669, 6679, 6697, 10080]);

/** 开一台服务器。account：先建好账号；nodes：先放好数据 */
async function serve({ nodes = FEW, account = true } = {}) {
  const dir = mkdtempSync(join(tmp, 'srv-'));
  const s = { dir, ahead: 0, name: 'tester', password: randomUUID(), hits: [], broken: null };
  const start = async (port = 0) => {
    s.app = createApp({ dataDir: dir, publicDir: dist, now: () => Date.now() + s.ahead });
    // 记下谁来问过什么；broken：装作出错
    const [handler] = s.app.server.listeners('request');
    s.app.server.removeAllListeners('request');
    s.app.server.on('request', (req, res) => {
      s.hits.push(req.url);
      if (s.broken && req.url.startsWith(s.broken)) return res.writeHead(500, { 'content-type': 'application/json' }).end('{"error":"服务器出错了"}');
      // mute：照样收下，就是不回话
      if (s.mute && req.url.startsWith(s.mute)) res.end = () => res;
      handler(req, res);
    });
    await new Promise((r) => s.app.server.listen(port, '127.0.0.1', r));
    s.port = s.app.server.address().port;
    if (BAD_PORTS.has(s.port)) {
      s.app.close();
      return start();
    }
    s.url = `http://lifeline.test:${s.port}/`;
    s.addr = `127.0.0.1:${s.port}`;
  };
  await start();
  /** 关掉，过一会儿再在同一个端口开：装作 NAS 重启 */
  s.stop = () => s.app.close();
  s.start = () => start(s.port);
  s.post = async (path, body, token) => {
    const r = await fetch(`http://127.0.0.1:${s.port}/api/${path}`, { method: 'POST', headers: { connection: 'close', 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) }, body: JSON.stringify(body) });
    return { status: r.status, ...(await r.json()) };
  };
  if (account) s.token = (await s.post('register', { name: s.name, password: s.password, token: true })).token;
  /** 服务器上现在的样子 */
  s.all = () => Object.fromEntries(s.app.data.sync({ epoch: null, since: 0, schema: 2, changes: [] }).nodes.filter((d) => !d.gone).map((d) => [d.id, d.n]));
  /** 第三台设备直接改服务器上的 */
  s.put = (id, patch, ts = Date.now() + s.ahead) => s.app.data.sync({ epoch: null, since: 0, schema: 2, changes: [{ id, n: patch, t: Object.fromEntries(Object.keys(patch).map((k) => [k, ts])) }] });
  s.del = (id, ts = Date.now() + s.ahead) => s.app.data.sync({ epoch: null, since: 0, schema: 2, changes: [{ id, n: {}, t: {}, del: ts }] });
  if (nodes.length) s.app.data.sync({ epoch: null, since: 0, schema: 2, changes: nodes.map(({ id, ...n }) => ({ id, n, t: Object.fromEntries(Object.keys(n).map((k) => [k, n.updatedAt])) })) });
  return s;
}

/** 手机网页、电脑网页都有的：断网、本机存着什么、切到后台 */
async function web(m) {
  await m.send('Network.enable');
  return {
    offline: (off) => m.send('Network.emulateNetworkConditions', { offline: off, latency: 0, downloadThroughput: -1, uploadThroughput: -1 }),
    stored: () => m.run(() => new Promise((res) => {
      const q = indexedDB.open('lifeline');
      q.onsuccess = () => {
        const db = q.result;
        const out = {};
        const tx = db.transaction(['nodes', 'ops', 'meta']);
        tx.objectStore('nodes').getAll().onsuccess = (e) => (out.nodes = Object.fromEntries(e.target.result.map((n) => [n.id, n])));
        tx.objectStore('ops').count().onsuccess = (e) => (out.ops = e.target.result);
        tx.objectStore('meta').get('user').onsuccess = (e) => (out.user = e.target.result ?? null);
        tx.oncomplete = () => (db.close(), res(out));
      };
    })),
    hide: (h) => m.run((h) => { Object.defineProperty(document, 'hidden', { value: h, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); }, h),
    error: () => m.run(() => document.querySelector('.say.bad')?.textContent ?? null),
    /** 重新打开这一页 */
    async reload() {
      await m.run(() => location.reload());
      await wait(200);
    },
  };
}

/** 开一个电脑网页；enter：登录进去 */
async function desk(s, { enter = true, ...opts } = {}) {
  const d = await openDesk(browser, s.url, { ready: opts.together ? '.canvas .pill' : '.door', ...opts });
  Object.assign(d, await web(d), {
    pill: (text) => d.until((t) => document.querySelector('.door .pill')?.textContent === t, text),
    /** 设置里现在这一页写着什么 */
    menu: () => d.run(() => document.querySelector('.settings-veil:not([data-out]) .set-page').innerText),
  });
  if (enter && !opts.together) {
    await d.login(s);
    await d.inside();
    await d.until(() => !document.querySelector('.toast'));
  }
  return d;
}

/** 开一台手机；enter：登录进去 */
async function phone(s, { enter = true, ...opts } = {}) {
  const m = await openPhone(browser, s.url, { ready: opts.together ? '.phone' : '.door', height: 852, ...opts });
  Object.assign(m, await web(m), {
    async fill(name, text) {
      await m.tap(`[name="${name}"]`, 60);
      await m.run((n) => document.querySelector(`[name="${n}"]`).select(), name);
      await m.type(text);
    },
    async login(password = s.password, name = s.name) {
      await m.until(() => document.querySelector('.door .pill')?.textContent.includes('登录'));
      await m.fill('username', name);
      await m.fill('password', password);
      await m.tap('.go', 60);
    },
    inside: () => m.until(() => !!document.querySelector('.day') && !document.querySelector('.door')),
    title: (id) => m.run((id) => document.querySelector(`.tl [data-id="${id}"] .card`)?.innerText ?? null, id),
    async sees(id, text) {
      const got = () => m.run((id) => document.querySelector(`.tl [data-id="${id}"] .card`)?.innerText ?? null, id);
      if (!(await until(async () => (await got())?.includes(text)))) throw new Error(`${id} 没变成「${text}」，还是 ${JSON.stringify(await got())}`);
    },
    gone: (id) => m.until((id) => !document.querySelector(`.tl [data-id="${id}"]`), id),
    /** 改一条的正文。刚换了位置的等它滑到位再点 */
    async write(id, text) {
      await m.until((id) => document.querySelector(`.tl [data-id="${id}"]`)?.getAnimations().length === 0, id);
      await m.tap(`.tl [data-id="${id}"] .tx`, 260);
      await m.until((id) => !!document.querySelector(`.tl [data-id="${id}"] textarea`), id);
      await m.run((id) => document.querySelector(`.tl [data-id="${id}"] textarea`).select(), id);
      await m.type(text);
    },
    async save() {
      await m.key('Enter');
      await m.until(() => !document.querySelector('.card.edit'));
    },
    top: (id) => m.run((id) => document.querySelector(`.tl [data-id="${id}"]`).getBoundingClientRect().top, id),
    /** 设置里账号那一行的状态 */
    async status() {
      await m.tap('设置', 420);
      const t = await m.run(() => document.querySelector('.f-note')?.textContent ?? null);
      await m.tapAt(200, 90, 420);
      return t;
    },
  });
  if (enter && !opts.together) {
    await m.login();
    await m.inside();
    await wait(120);
  }
  return m;
}

// ── 一组一组 ──────────────────────────────────────────

const results = [];
const spent = [];
const groups = [];
const group = (name, fn) => groups.push({ name, fn });
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
async function until(fn, ms = 6000) {
  for (const end = Date.now() + ms; Date.now() < end; await wait(40)) if (await fn()) return true;
  return false;
}

async function go({ name, fn }) {
  const out = [];
  const check = (what, ok, detail) => out.push({ ok: !!ok, text: `${name} · ${what}`, detail });
  const eq = (what, got, want) => check(what, same(got, want), { got, want });
  const servers = [];
  const phones = [];
  const desks = [];
  const pcs = [];
  const t = Date.now();
  const kit = {
    check,
    eq,
    serve: async (o) => (servers.push(await serve(o)), servers.at(-1)),
    phone: async (s, o) => (phones.push(await phone(s, o)), phones.at(-1)),
    desk: async (s, o) => (desks.push(await desk(s, o)), desks.at(-1)),
    /** 开一台电脑。dir：接着用上次那份数据 */
    pc: async ({ nodes = null, dir = mkdtempSync(join(tmp, 'pc-')), login = null } = {}) => {
      const p = await openPc(exe, dir);
      pcs.push(p);
      await p.ready();
      if (nodes) await p.seed(nodes, OLD);
      if (login) {
        await p.login({ server: login.addr, name: login.name, password: login.password });
        await p.synced();
        await p.settings(false);
      }
      return Object.assign(p, { dir });
    },
    shot: async (m, label) => shots && m.shot(join(shots, `${name}-${label}.png`)),
  };
  try {
    await fn(kit);
  } catch (e) {
    check('跑完', false, String(e.message ?? e) + (e.cause ? ` ${e.cause.message}` : ''));
  }
  for (const [what, list] of [['手机', phones], ['网页', desks]])
    for (const [i, m] of list.entries()) {
      // 断网、没登录时浏览器自己会记一笔，不算错
      const errors = m.errors.filter((e) => !/Failed to load resource|ERR_INTERNET_DISCONNECTED|ERR_CONNECTION/.test(e));
      check(`第 ${i + 1} 台${what}没有报错`, !errors.length, errors);
      if (shots) await m.shot(join(shots, `${name}-${what}${i + 1}.png`)).catch(() => {});
    }
  for (const [i, p] of pcs.entries()) {
    check(`第 ${i + 1} 台电脑没有报错`, !p.errors.length, p.errors);
    if (shots && p.alive()) await p.shot(join(shots, `${name}-电脑${i + 1}.png`)).catch(() => {});
  }
  await Promise.all([...[...phones, ...desks].map((m) => m.close().catch(() => {})), ...pcs.map((p) => p.kill())]);
  for (const s of servers) s.app.close();
  results.push(...out);
  for (const r of out) console.log(`${r.ok ? '✓' : '✗'} ${r.text}${r.ok ? '' : '  ' + JSON.stringify(r.detail)}`);
  spent.push([name, ((Date.now() - t) / 1000).toFixed(1)]);
}

group('建账号', async ({ check, eq, serve, phone, shot }) => {
  const s = await serve({ account: false });
  const m = await phone(s, { enter: false });
  await m.until(() => !!document.querySelector('.door .pill'));
  eq('第一次打开是建账号', await m.run(() => document.querySelector('.door .pill').textContent), '建账号');
  check('说清楚地址没加密', (await m.run(() => document.querySelector('.door-in').innerText)).includes('没有加密'));
  eq('输入框 16px，点下去不会放大', await m.run(() => [...document.querySelectorAll('.door input')].map((i) => getComputedStyle(i).fontSize)), ['16px', '16px', '16px']);
  eq('每一格都够高', await m.run(() => [...document.querySelectorAll('.blank, .go')].every((e) => e.offsetHeight >= 44)), true);
  await shot(m, '空的');
  await m.tap('.go');
  eq('什么都没填', await m.error(), '还没填用户名');
  await m.fill('username', '小满');
  await m.fill('password', 'short');
  await m.fill('twice', 'short');
  await shot(m, '键盘');
  check('键盘弹出来，按钮还露在上面', (await m.find('.go')).bottom < 852 - 382, await m.find('.go'));
  await m.tap('.go');
  eq('密码太短', await m.error(), '密码至少 8 位');
  const password = randomUUID();
  await m.fill('password', password);
  await m.fill('twice', password + 'x');
  await m.tap('.go');
  eq('两次不一样', await m.error(), '两次填的密码不一样');
  await m.fill('twice', password);
  await m.key('Enter');
  await m.inside();
  await m.sees('milk', '买牛奶');
  check('建好就看到服务器上已有的数据', true);
  const auth = readFileSync(join(s.dir, 'auth.json'), 'utf8');
  check('服务器上不存密码原文', auth.includes('小满') && !auth.includes(password));
  eq('网址里、本机都没有密码', await m.run((p) => [location.href, JSON.stringify(localStorage), document.cookie].some((x) => x.includes(p)), password), false);
  await m.tap('设置', 420);
  eq('设置里写着账号和状态', await m.run(() => document.querySelector('.into.sync').innerText.replace(/\s+/g, ' ')), '小满 已同步');
  await shot(m, '设置');
  await m.run(() => location.reload());
  await wait(200);
  await m.inside();
  check('再打开不用重新登录', true);
  await m.close();
  const other = await phone(s, { enter: false });
  await other.until(() => !!document.querySelector('.door .pill'));
  eq('有了账号，别人打开只能登录', await other.run(() => document.querySelector('.door .pill').textContent), '登录');
  eq('直接去注册也不行', (await s.post('register', { name: 'x', password: 'xxxxxxxx' })).status, 409);
});

group('登录', async ({ check, eq, serve, phone, shot }) => {
  const s = await serve();
  const m = await phone(s, { enter: false });
  await m.login('不是这个密码');
  await m.until(() => !!document.querySelector('.say.bad'));
  eq('密码不对', await m.error(), '用户名或密码不对');
  await shot(m, '不对');
  for (let i = 0; i < 4; i++) {
    await m.run(() => (document.querySelector('.say.bad').textContent = ''));
    await m.tap('.go', 60);
    await m.until(() => !!document.querySelector('.say.bad')?.textContent && !document.querySelector('.go').disabled);
  }
  await m.tap('.go', 60);
  await m.until(() => document.querySelector('.say.bad')?.textContent.includes('秒后再试'));
  check('连错五次停一分钟', true);
  await m.login();
  await wait(300);
  check('这时候密码对了也不让进', (await m.error())?.includes('秒后再试') && (await m.run(() => !!document.querySelector('.door'))), await m.error());
  s.ahead = 61_000;
  await m.login(s.password, 'TESTER ');
  await m.inside();
  await m.sees('book', '还书');
  check('过一分钟再登录就进来了，用户名不分大小写', true);
  const { nodes, user } = await m.stored();
  eq('数据存在这台手机上了', [Object.keys(nodes).sort(), user], [FEW.map((n) => n.id).sort(), 'tester']);
  eq('示例数据没混进来', await m.run(() => localStorage.getItem('lifeline.demo.nodes')), null);
  eq('没登录拿不到数据', (await s.post('sync', { epoch: null, since: 0, schema: 2, changes: [] })).status, 401);
});

group('两台手机', async ({ check, eq, serve, phone }) => {
  const s = await serve();
  const a = await phone(s);
  const b = await phone(s, { theme: 'light' });
  await a.sees('milk', '买牛奶');
  let t = Date.now();
  await a.write('milk', '买两盒牛奶');
  await a.save();
  await b.sees('milk', '买两盒牛奶');
  check(`这边改完，那边 ${Date.now() - t} 毫秒以内看到`, Date.now() - t < 2500, Date.now() - t);
  // 新建：写的时候那边先不冒出空卡片
  await a.tap('.dock .add', 420);
  await wait(900);
  eq('刚新建还没写字，那边没有冒出空卡片', await b.run(() => document.querySelectorAll('.tl .card').length), 4);
  await a.type('晚上跑步');
  await a.save();
  await b.until(() => [...document.querySelectorAll('.tl .card')].some((c) => c.innerText.includes('晚上跑步')));
  check('写好以后那边看到了', true);
  // 勾选、删除、挪到明天
  await b.tap('.tl [data-id="book"] .ck', 200);
  await a.until(() => !!document.querySelector('.tl [data-id="book"] .card.done, .tl [data-id="book"] [aria-checked="true"]'));
  check('那边勾掉，这边也勾掉了', true);
  await b.hold('trip');
  await b.drop(320);
  await b.tap('删除', 300);
  await a.gone('trip');
  check('那边删掉，这边也没了', true);
  await b.tap('撤销', 300);
  await a.sees('trip', '周末去哪');
  check('那边撤销，这边又回来了', true);
  await a.hold('milk');
  await a.drop(320);
  await a.tap('明天', 300);
  await b.until((d) => !!document.querySelector(`.day[data-date="${d}"] [data-id="milk"]`), day(1));
  check('改日期也跟着', true);
  // 这边撤销只撤自己的
  await b.write('milk', '牛奶不买了');
  await b.save();
  await a.sees('milk', '牛奶不买了');
  await a.undo();
  await a.until((d) => !!document.querySelector(`.day[data-date="${d}"] [data-id="milk"]`), T);
  check('这边撤销改日期，那边改的正文还在', (await a.title('milk')).includes('牛奶不买了'), await a.title('milk'));
  await until(() => s.all().milk.date === T);
  eq('最后服务器和两台都一样', await Promise.all([a, b].map(async (m) => { const { nodes } = await m.stored(); return Object.values(nodes).map((n) => `${n.id}|${n.title}|${n.date}|${n.status}`).sort(); })).then(([x, y]) => same(x, y) && same(x, Object.entries(s.all()).map(([id, n]) => `${id}|${n.title}|${n.date}|${n.status}`).sort())), true);
});

group('断网', async ({ check, eq, serve, phone, shot }) => {
  const s = await serve();
  const a = await phone(s);
  const b = await phone(s);
  await a.offline(true);
  await a.write('milk', '断网时改的');
  await a.save();
  await a.tap('.tl [data-id="book"] .ck', 200);
  await a.until(() => true);
  await until(async () => (await a.stored()).ops > 0);
  await wait(700);
  eq('设置里说清楚', await a.status(), '连不上，改的先存在这里');
  await shot(a, '断着');
  // 那边同时改同一条的别的地方，和同一处
  await b.hold('milk');
  await b.drop(320);
  await b.tap('.menu .dots button:nth-child(3)', 300);
  await b.write('book', '还图书馆的书');
  await b.save();
  await until(() => s.all().book.title === '还图书馆的书');
  eq('断着的时候不会自己变', await a.title('book'), await a.title('book'));
  const color = s.all().milk.color;
  // 断着网关掉再打开：改的还在（网页本身打不开，这里只看存下来的）
  const kept = await a.stored();
  check('没送出去的记在本机', kept.ops >= 2 && kept.nodes.milk.title === '断网时改的', kept.ops);
  await a.offline(false);
  await a.run(() => dispatchEvent(new Event('online')));
  await a.sees('book', '还图书馆的书');
  await b.sees('milk', '断网时改的');
  await b.until(() => !!document.querySelector('.tl [data-id="book"] [aria-checked="true"]'));
  const n = s.all();
  eq('连上以后两边改的都在', [n.milk.title, n.milk.color, n.book.title, n.book.status], ['断网时改的', color, '还图书馆的书', 'done']);
  check('颜色真的改过', !!color);
  // 服务器重启
  s.stop();
  await a.write('trip', '服务器关着的时候改的');
  await a.save();
  await wait(1200);
  await s.start();
  await b.sees('trip', '服务器关着的时候改的');
  check('服务器重启，自己接着对上', true);
});

group('正在写', async ({ check, eq, serve, phone }) => {
  const s = await serve();
  const a = await phone(s);
  await a.write('milk', '写到一半');
  const dips = await a.run(() => window.__dips);
  s.put('milk', { title: '别处改的', color: 'red' });
  await wait(700);
  eq('正在写的字不会被换掉', await a.run(() => document.querySelector('.card.edit textarea').value), '写到一半');
  eq('键盘没有收起来过', await a.run(() => window.__dips), dips);
  await a.save();
  await until(() => s.all().milk.title === '写到一半');
  eq('后写完的算数，别处改的颜色也在', [s.all().milk.title, s.all().milk.color], ['写到一半', 'red']);
  // 写着的时候在别处被删
  await a.write('book', '这句话不能丢');
  s.del('book');
  await wait(700);
  eq('写着的这条被删了，还能接着写', await a.run(() => document.querySelector('.card.edit textarea')?.value ?? null), '这句话不能丢');
  await a.save();
  await until(() => s.all().book?.title === '这句话不能丢');
  eq('存下来了，别的地方也有', s.all().book?.title, '这句话不能丢');
  // 点开了还没写就被删：安静地收起来
  await a.tap('.tl [data-id="trip"] .tx', 400);
  s.del('trip');
  await a.gone('trip');
  check('点开没写字的，跟着没了，键盘也收起来', await until(() => a.run(() => !document.querySelector('.card.edit') && !document.querySelector('[data-keyboard]'))));
  // 属性开着时被删
  await a.attrs('milk');
  s.del('milk');
  await a.until(() => !document.querySelector('.layer:not(.out) .sheet'));
  check('属性开着时被删，属性自己收起来', true);
  s.put('call', { title: '打给妈妈' });
  await a.sees('call', '打给妈妈');
  // 菜单开着时被删
  await a.hold('call');
  await a.drop(320);
  s.del('call');
  await a.until(() => !document.querySelector('.menu'));
  check('菜单开着时被删，菜单自己收起来', true);
});

group('小屏', async ({ check, eq, serve, phone, shot }) => {
  const s = await serve({ account: false });
  const m = await phone(s, { enter: false, width: 320, height: 568, insets: [20, 0], reduce: true, keyboard: 297 });
  const above = 568 - 297;
  const moving = () => m.run(() => document.getAnimations().filter((a) => a.effect.getTiming().duration > 5 && a.effect.getKeyframes().some((k) => k.transform && k.transform !== 'none')).length);
  eq('减少动画：登录页没有东西在移动', await moving(), 0);
  await m.until(() => !!document.querySelector('.door .pill'));
  const outside = () => m.run(() => [...document.querySelectorAll('.door *')].filter((e) => { const r = e.getBoundingClientRect(); return r.width && (r.left < -0.5 || r.right > innerWidth + 0.5); }).map((e) => e.className || e.tagName));
  eq('320 宽放得下', await outside(), []);
  await shot(m, '建账号');
  for (const name of ['username', 'password', 'twice']) {
    await m.fill(name, 'abcdefgh');
    await wait(120);
    const r = await m.find(`[name=${name}]`);
    check(`键盘开着，正在填的「${name}」看得见`, r.y >= 0 && r.bottom <= above, r);
  }
  const go = await m.find('.go');
  check('填到最后一格，按钮也露出来了', go.bottom <= above, go);
  await shot(m, '键盘');
  await m.key('Enter');
  await m.inside();
  eq('进去的时候也没有东西在移动', await moving(), 0);
  await m.tap('设置', 420);
  await shot(m, '设置');
  await m.tap('.into.sync', 420);
  await m.tap('改密码', 420);
  eq('改密码也放得下', await m.run(() => [...document.querySelectorAll('.pw *')].filter((e) => { const r = e.getBoundingClientRect(); return r.width && (r.left < -0.5 || r.right > innerWidth + 0.5); }).length), 0);
  await m.type('abcdefgh');
  await m.key('Enter');
  await m.until(() => document.activeElement?.name === 'next');
  check('按「下一项」到下一格', true);
  await m.type('abcdefgh1');
  await wait(120);
  const r = await m.find('[name=next]');
  check('改密码时正在填的看得见', r.y >= 0 && r.bottom <= above, r);
  await shot(m, '改密码');
});

group('位置', async ({ check, serve, phone, shot }) => {
  const s = await serve({ nodes: MANY });
  const a = await phone(s);
  // 往回滑到前些天
  await a.swipe(300, 760, 500);
  await a.swipe(300, 760, 900);
  await a.stop();
  const pick = await a.run(() => { const e = [...document.querySelectorAll('.tl .row[data-id]')].find((r) => r.getBoundingClientRect().top > 330); return { id: e.dataset.id, top: e.getBoundingClientRect().top, date: e.closest('.day').dataset.date }; });
  const all = s.all();
  const above = Object.keys(all).filter((id) => all[id].date && all[id].date < pick.date).sort((x, y) => (all[x].date < all[y].date ? 1 : -1));
  s.put(above[0], { title: '上面这条在别处改得很长\n\n'.repeat(4) + '一共有好多行' });
  s.put('newone', { ...blank, date: all[above[1]].date, title: '上面多出来一条', updatedAt: Date.now() });
  s.del(above[3]);
  await wait(1500);
  const now = await a.top(pick.id);
  check('上面多了、长了、少了，眼前这条没动', Math.abs(now - pick.top) < 1, { was: pick.top, now });
  await shot(a, '滑开以后');
  // 手指按着的时候先不换
  const r = await a.find(`.day[data-date="${pick.date}"] .pill`);
  await a.touch('touchStart', [r.cx, r.cy]);
  s.put(pick.id, { title: '按着的时候别处改的' });
  await wait(300);
  const held = await a.title(pick.id);
  await a.touch('touchEnd');
  await a.sees(pick.id, '按着的时候别处改的');
  check('手指按着的时候先不换，松开再换', !held.includes('按着的时候'), held);
});

group('未定和备注', async ({ check, eq, serve, desk, phone, shot }) => {
  const loose = (id, title, more) => ({ ...blank, id, title, type: 'todo', date: null, ...more });
  const s = await serve({ nodes: [...FEW, ...Array.from({ length: 14 }, (_, i) => loose(`idea${i}`, `想法 ${i}`, { order: i + 1 })), loose('sushi', '学做寿司'), loose('piano', '学钢琴', { col: 2 })] });
  const [d, m] = await Promise.all([desk(s), phone(s)]);
  await d.key('u', 'KeyU', 85, 0, 'u');
  await d.until(() => !!document.querySelector('.panel.big .board .node[data-node-id="sushi"]'));
  await m.tap('.dock .tray', 520);
  const bring = async (i) => {
    await m.run((i) => document.querySelectorAll('.pill.when')[i].scrollIntoView({ block: 'center' }), i);
    await m.stop();
  };
  const inCol = (i, id) => until(async () => (await m.order(`u${i}`)).split(' ').includes(id));

  await bring(2);
  await m.tap('记在「过阵子」', 480);
  await m.type('学潜水');
  await m.save();
  const find = () => Object.keys(s.all()).find((id) => s.all()[id].title === '学潜水');
  check('手机记在「过阵子」，送到了', await until(() => !!find()));
  const dive = find();
  await d.until((id) => !!document.querySelector(`.board .node[data-node-id="${id}"]`), dive);
  eq('电脑上也在那一栏', [s.all()[dive].date, s.all()[dive].col, (await d.stored()).nodes[dive].col], [null, 2, 2]);

  await d.click('.board .node[data-node-id="sushi"]');
  await d.key('ArrowRight', 'ArrowRight', 39, 1);
  check('电脑上换到「最近」，手机跟着', await inCol(1, 'sushi'));

  // 一边断着网写备注，另一边挪地方
  await m.offline(true);
  await bring(1);
  await m.write('sushi', '学做寿司');
  await m.tap('备注', 200);
  await m.type('先买竹帘');
  await m.save();
  await d.key('ArrowRight', 'ArrowRight', 39, 1);
  await d.key('ArrowRight', 'ArrowRight', 39, 1);
  await until(() => s.all().sushi.col === 3);
  await m.offline(false);
  await m.run(() => dispatchEvent(new Event('online')));
  await until(() => s.all().sushi.note === '先买竹帘');
  eq('手机写的备注、电脑换的栏，都留下', [s.all().sushi.note, s.all().sushi.col, s.all().sushi.title], ['先买竹帘', 3, '学做寿司']);
  await d.until(() => document.querySelector('.board .node[data-node-id="sushi"]')?.innerText.includes('先买竹帘'));
  check('两边看到的都一样', await inCol(3, 'sushi'));
  await shot(d, '电脑');

  await bring(2);
  const was = await m.top('piano');
  s.put('more', loose('more', '别处新写的', { updatedAt: Date.now() }));
  await m.until(() => !!document.querySelector('.tl [data-id="more"]'));
  await wait(500);
  check('「没想好」多一条，正看着的没动', Math.abs((await m.top('piano')) - was) < 1, [was, await m.top('piano')]);
  s.put('piano', { date: day(1), col: 0 });
  // 时间轴那一页一直留在旁边，只看未定这一页
  await m.until(() => !document.querySelector('.tl[data-page="undated"] [data-id="piano"]'));
  await m.tap('.dock .tray', 520);
  check('别处排了日子：从未定没了，时间轴上有', await until(async () => (await m.order(day(1))).split(' ').includes('piano')));
  await shot(m, '手机');
});

group('停在今天', async ({ check, eq, serve, phone }) => {
  /** 盯着日期牌、一条：别处改的换上来的那一会儿，每一帧都看它挪了多少 */
  const watch = async (m, keys, change) => {
    await m.run((keys) => {
      const top = (k) => document.querySelector(`.tl [data-flip="${k}"]`)?.getBoundingClientRect().top;
      const was = keys.map(top);
      window.most = 0;
      const me = (window.on = {});
      const look = () => {
        if (window.on !== me) return;
        for (const [i, k] of keys.entries()) window.most = Math.max(window.most, Math.abs((top(k) ?? 9999) - was[i]));
        requestAnimationFrame(look);
      };
      look();
    }, keys);
    const n = await m.run(() => document.querySelectorAll('.tl [data-id]').length);
    change();
    await m.until((n) => document.querySelectorAll('.tl [data-id]').length !== n, n);
    await wait(500);
    return m.run(() => ((window.on = null), window.most));
  };
  const fresh = (id, date) => ({ ...blank, date, title: `别处新写的 ${id}`, order: 9, updatedAt: Date.now() });
  // 今天只有几条，底下紧挨着明天
  const few = await serve();
  const a = await phone(few);
  check('别处往今天加一条，今天的一个像素都没动', (await watch(a, [`d:${T}`, 'n:milk', 'n:book', 'n:trip'], () => few.put('more', fresh('甲', T)))) < 1, await a.run(() => window.most));
  check('别处删掉今天的一条，上面的没动', (await watch(a, [`d:${T}`, 'n:milk'], () => few.del('book'))) < 1, await a.run(() => window.most));
  // 前后都有日子
  const many = await serve({ nodes: MANY });
  const b = await phone(many);
  check('前几天多一条，今天的没动', (await watch(b, [`d:${T}`, 'n:milk'], () => many.put('before', fresh('乙', day(-1))))) < 1, await b.run(() => window.most));
  check('今天多一条，今天的也没动', (await watch(b, [`d:${T}`, 'n:milk'], () => many.put('after', fresh('丙', T)))) < 1, await b.run(() => window.most));
  eq('底栏还是记在今天', await b.run(() => document.querySelector('.dock .add').innerText.trim()), '记在今天');
});

group('登录过期', async ({ check, eq, serve, phone, shot }) => {
  const s = await serve();
  const a = await phone(s);
  const b = await phone(s);
  // 在 b 上改密码：a 要重新登录
  await a.offline(true);
  await a.write('milk', '过期之前改的');
  await a.save();
  await b.tap('设置', 420);
  await b.tap('.into.sync', 420);
  await b.tap('改密码', 420);
  await shot(b, '改密码');
  const next = randomUUID();
  await b.fill('old', '不是这个');
  await b.fill('next', next);
  await b.tap('.pw .go', 60);
  await b.until(() => !!document.querySelector('.pw .say.bad')?.textContent);
  eq('原来的密码不对，改不了', await b.run(() => document.querySelector('.pw .say.bad').textContent), '原来的密码不对');
  await b.fill('old', s.password);
  await b.tap('.pw .go', 60);
  await b.until(() => !document.querySelector('.pw'));
  await b.tapAt(200, 90, 420);
  s.password = next;
  await b.write('book', '改完密码接着用');
  await b.save();
  check('改密码的这台不用重新登录', await until(() => s.all().book.title === '改完密码接着用'));
  await a.offline(false);
  await a.run(() => dispatchEvent(new Event('online')));
  await a.until(() => document.querySelector('.door .pill')?.textContent === '重新登录');
  await shot(a, '过期');
  eq('用户名已经填好', await a.run(() => document.querySelector('[name=username]').value), 'tester');
  check('没送的还在', (await a.stored()).ops > 0);
  await a.fill('password', next);
  await a.tap('.go', 60);
  await a.inside();
  await until(() => s.all().milk.title === '过期之前改的');
  eq('登录以后接着送', s.all().milk.title, '过期之前改的');
  await a.sees('book', '改完密码接着用');
});

group('退出登录', async ({ check, eq, serve, phone, shot }) => {
  const s = await serve();
  const a = await phone(s);
  await a.write('milk', '退出前一刻改的');
  await a.save();
  await a.tap('设置', 420);
  await a.tap('.into.sync', 420);
  await a.tap('退出登录', 120);
  check('先问一次', await a.run(() => !!document.querySelector('.sheet') && !document.querySelector('.door')));
  await shot(a, '再问一次');
  await a.tap('.acct .danger', 60);
  await a.until(() => document.querySelector('.door .pill')?.textContent === '登录');
  eq('退出前改的送到了', s.all().milk.title, '退出前一刻改的');
  const { nodes, ops, user } = await a.stored();
  eq('这台手机上什么都没留', [Object.keys(nodes).length, ops, user], [0, 0, null]);
  await a.run(() => location.reload());
  await wait(300);
  await a.until(() => document.querySelector('.door .pill')?.textContent === '登录');
  check('再打开还是要登录', true);
  await a.login();
  await a.inside();
  await a.sees('milk', '退出前一刻改的');
  check('再登录，数据又回来了', true);
  await a.offline(true);
  await a.tap('设置', 420);
  await a.tap('.into.sync', 420);
  await a.tap('退出登录', 120);
  await a.tap('.acct .danger', 60);
  await a.until(() => !!document.querySelector('.acct .say.bad'));
  eq('断着网退不了，说清楚', await a.run(() => document.querySelector('.acct .say.bad').textContent), '连不上服务器，现在退不了');
  check('数据还在', Object.keys((await a.stored()).nodes).length === 4);
});

group('开着两个窗口', async ({ check, eq, serve, phone }) => {
  const s = await serve();
  const a = await phone(s);
  await a.write('milk', '写了一半没存');
  const b = await phone(s, { together: a, enter: false });
  await b.inside();
  await a.until(() => !!document.querySelector('.broken'));
  eq('先开的那个停下来', await a.run(() => document.querySelector('.broken b').textContent), '在另一个窗口里开着');
  await b.sees('milk', '写了一半没存');
  check('写了一半的带过来了', true);
  await b.write('book', '第二个窗口改的');
  await b.save();
  await until(() => s.all().book.title === '第二个窗口改的');
  await a.tap('在这里用', 200);
  await a.inside();
  await a.sees('book', '第二个窗口改的');
  await b.until(() => !!document.querySelector('.broken'));
  check('点「在这里用」换回来，另一个停下', true);
});

group('切到后台', async ({ check, eq, serve, phone }) => {
  const s = await serve();
  const a = await phone(s);
  await a.write('milk', '写着写着去接电话');
  await a.hide(true);
  check('切走的那一下就存好、送到了', await until(() => s.all().milk.title === '写着写着去接电话', 1500), s.all().milk.title);
  s.put('book', { title: '在后台的时候别处改的' });
  await wait(1200);
  await a.hide(false);
  await a.sees('book', '在后台的时候别处改的');
  check('切回来马上对一次', true);
  eq('接着写的还在', await a.run(() => document.querySelector('.card.edit textarea')?.value ?? null), '写着写着去接电话');
});

group('第一次就没拿到', async ({ check, eq, serve, phone, shot }) => {
  const s = await serve();
  s.broken = '/api/sync';
  const a = await phone(s, { enter: false });
  await a.login();
  await a.until(() => document.querySelector('.door .pill')?.textContent === '没拿到');
  eq('说清楚没拿到', await a.run(() => document.querySelector('.say').textContent), '服务器出错了');
  await shot(a, '没拿到');
  eq('不会让人对着空的时间轴写', await a.run(() => !!document.querySelector('.dock')), false);
  await a.run(() => location.reload());
  await a.until(() => document.querySelector('.door .pill')?.textContent === '没拿到');
  s.broken = null;
  await a.tap('再试一次', 60);
  await a.inside();
  await a.sees('milk', '买牛奶');
  check('好了以后就进来了', true);
  // 连不上服务器时打开（网页本身已经开着）
  const c = await phone(s, { enter: false });
  await c.until(() => !!document.querySelector('.door .pill'));
  s.broken = '/api/me';
  await c.run(() => location.reload());
  await c.until(() => document.querySelector('.door .pill')?.textContent === '服务器出错了');
  s.broken = null;
  await c.tap('再试一次', 200);
  await c.until(() => document.querySelector('.door .pill')?.textContent === '登录');
  check('登录页也能再试', true);
});

// ── 电脑网页 ──────────────────────────────────────────

group('网页建账号', async ({ check, eq, serve, desk, shot }) => {
  const s = await serve({ account: false });
  const d = await desk(s, { enter: false });
  await d.pill('建账号');
  eq('电脑上打开是电脑布局', await d.run(() => [!!document.querySelector('.topbar'), !!document.querySelector('.phone')]), [true, false]);
  check('说清楚地址没加密', (await d.run(() => document.querySelector('.door').innerText)).includes('没有加密'));
  eq('光标已经在用户名里', await d.run(() => document.activeElement?.name), 'username');
  await shot(d, '空的');
  await d.enter();
  eq('什么都没填', await d.error(), '还没填用户名');
  await d.type('小满');
  await d.fill('password', 'short');
  await d.fill('twice', 'short');
  await d.enter();
  eq('密码太短', await d.error(), '密码至少 8 位');
  const password = randomUUID();
  await d.fill('password', password);
  await d.fill('twice', password + 'x');
  await d.click('.door-go');
  eq('两次不一样', await d.error(), '两次填的密码不一样');
  await d.fill('twice', password);
  await d.enter();
  await d.inside();
  await d.sees('milk', '买牛奶');
  check('建好就看到服务器上已有的数据', true);
  eq('网址里、本机都没有密码', await d.run((p) => [location.href, JSON.stringify(localStorage), document.cookie].some((x) => x.includes(p)), password), false);
  await d.settings();
  await d.synced();
  eq('设置里写着账号和状态', await d.run(() => document.querySelector('.set-row:has(.sync-state) .set-text').innerText.replace(/\s+/g, ' ').trim()), '小满 已同步');
  await shot(d, '同步');
  let menu = await d.menu();
  for (const page of ['通用', '数据', '关于']) {
    await d.settings(true, page);
    menu += await d.menu();
  }
  eq('没有桌面程序才有的那几样', ['数据库', '自动备份', '桌面通知'].filter((x) => menu.includes(x)), []);
  await d.reload();
  await d.inside();
  check('再打开不用重新登录', true);
  const other = await desk(s, { enter: false });
  await other.pill('登录');
  check('有了账号，别人打开只能登录', true);
});

group('网页和手机', async ({ check, eq, serve, desk, phone }) => {
  const s = await serve();
  const [d, m] = await Promise.all([desk(s), phone(s)]);
  await d.write('milk', '电脑网页上改的');
  await d.enter();
  await m.sees('milk', '电脑网页上改的');
  await m.write('book', '手机上改的');
  await m.save();
  await d.sees('book', '手机上改的');
  check('两边的改动都马上到了对面', true);
  // 正写着，别处改了别的属性
  await d.write('trip', '网页上写了一半');
  s.put('trip', { color: 'blue' });
  s.put('call', { title: '别处改的' });
  await d.sees('call', '别处改的');
  eq('正在写的没被冲掉', await d.run(() => document.querySelector('.node.editing textarea')?.value ?? null), '网页上写了一半');
  await d.enter();
  await until(() => s.all().trip.title === '网页上写了一半');
  eq('写的和别处改的都留下', [s.all().trip.title, s.all().trip.color], ['网页上写了一半', 'blue']);
  // 删掉、撤销
  await d.still();
  await d.click('.node[data-node-id="milk"]');
  await d.key('Delete', 'Delete', 46);
  await m.gone('milk');
  await d.ctrl('z');
  await m.sees('milk', '电脑网页上改的');
  check('网页上删掉、撤销，手机都跟着', true);
});

group('网页教程', async ({ check, eq, serve, desk, phone }) => {
  const s = await serve();
  const m = await phone(s);
  const d = await desk(s, { enter: false, tour: true });
  eq('没登录时先登录，不出教程', await d.run(() => [!!document.querySelector('.door'), !!document.querySelector('.tour')]), [true, false]);
  await d.login(s);
  await d.inside();
  const at = (act) => d.until((a) => ((e) => e?.dataset.act ?? e?.dataset.stage)(document.querySelector('.tour')) === a, act);
  await at('hello');
  const mine = () => d.run(() => [...document.querySelectorAll('.node[data-node-id]')].map((e) => e.dataset.nodeId).filter((id) => !id.startsWith('tour-')));
  eq('登录进来就是教程，画布上是示例', await mine(), []);
  const names = () => Object.values(s.all()).map((n) => n.title).sort();
  const before = names();
  await d.button('开始', 0);
  await at('blank');
  await wait(700);
  const r = await d.box('.tour-ring');
  await d.click([r.cx, r.cy], 30);
  await d.press(r.cx, r.cy, { clickCount: 2 });
  await d.mouse('mouseReleased', r.cx, r.cy, { clickCount: 2 });
  await at('write');
  await d.type('练手写的');
  await d.enter();
  await at('open');
  // 练着的时候手机上在改
  await m.write('milk', '买两盒牛奶');
  await m.save();
  await until(() => s.all().milk.title === '买两盒牛奶');
  await wait(1200);
  eq('练手写的没有传上去', names(), before.map((t) => (t === '买牛奶' ? '买两盒牛奶' : t)).sort());
  eq('手机上改的也没跑进示例里', (await mine()).length, 1);
  await d.button('跳过教程', 0);
  await d.until(() => !document.querySelector('.tour'));
  await d.sees('milk', '买两盒牛奶');
  check('练完回到自己的，手机上改的已经在了', true);
  eq('练手写的一条没留', (await d.run(() => [...document.querySelectorAll('.node')].some((e) => e.textContent.includes('练手')))), false);
  await d.write('book', '练完写的');
  await d.enter();
  check('练完改的照常同步', await until(() => s.all().book.title === '练完写的'));
  await d.reload();
  await d.inside();
  await wait(600);
  eq('看过了就不再出来', await d.run(() => !!document.querySelector('.tour')), false);
});

group('网页断网', async ({ check, eq, serve, desk }) => {
  const s = await serve();
  const d = await desk(s);
  await d.offline(true);
  await d.write('milk', '断着网改的');
  await d.enter();
  s.put('book', { title: '断网时别处改的' });
  await wait(300);
  eq('断着网没送出去，存在本机', [s.all().milk.title, (await d.stored()).nodes.milk.title], ['买牛奶', '断着网改的']);
  await d.settings();
  await d.until(() => /连不上|没网|没送/.test(document.querySelector('.sync-state')?.textContent ?? ''));
  check('设置里说得清楚', true);
  await d.settings(false);
  await d.offline(false);
  await d.run(() => dispatchEvent(new Event('online')));
  await d.sees('book', '断网时别处改的');
  check('连上了自己接着送', await until(() => s.all().milk.title === '断着网改的'));
  // 服务器重启，偏偏赶上正送着：收下了，没来得及回话。关着的时候又改了好几回，每改一回都试着送、都没成
  s.mute = '/api/sync';
  await d.write('book', '收下了，没回话');
  await d.enter();
  await until(() => s.all().book.title === '收下了，没回话');
  s.stop();
  s.mute = null;
  for (let i = 1; i <= 4; i++) {
    await d.write('trip', `服务器关着的时候改的 ${i}`);
    await d.enter();
    await wait(900);
  }
  await s.start();
  const t = Date.now();
  check('服务器重启，几秒里自己接上', await until(() => s.all().trip.title === '服务器关着的时候改的 4', 8000), Date.now() - t);
  eq('没回话的那一条没有送重、送丢', [s.all().book.title, (await d.stored()).nodes.book.title], ['收下了，没回话', '收下了，没回话']);
});

group('网页写着就关', async ({ check, eq, serve, desk }) => {
  const s = await serve();
  const d = await desk(s);
  // 打了字马上刷新：没按保存的也留着
  const lost = [];
  for (let i = 0; i < 6; i++) {
    const text = `第 ${i} 次写到一半`;
    await d.write('milk', text);
    await d.run(() => location.reload());
    await d.inside();
    await d.still();
    if (!(await d.title('milk'))?.includes(text)) lost.push([i, await d.title('milk')]);
  }
  eq('写到一半刷新，字都在', lost, []);
  // Safari 关页面时不等数据库写完：这时候才开始写的，装作永远写不完
  await d.write('trip', '数据库没来得及写');
  await d.run(() => {
    const real = IDBDatabase.prototype.transaction;
    const lazy = { objectStore: () => ({ put() {}, add() {}, delete() {} }), commit() {}, abort() {} };
    IDBDatabase.prototype.transaction = function (t, mode) {
      return mode === 'readwrite' ? lazy : real.call(this, t, mode);
    };
    location.reload();
  });
  await d.inside();
  await d.sees('trip', '数据库没来得及写');
  eq('数据库没来得及写的，下次打开补上，补完收掉', [(await d.stored()).nodes.trip.title, await d.run(() => localStorage.getItem('lifeline.unsaved'))], ['数据库没来得及写', null]);
  check('补上的也送到了服务器', await until(() => s.all().trip.title === '数据库没来得及写'));
  // 回车存好的同一瞬间关掉标签页；断着网，只能靠本机存的
  let last = d;
  for (let i = 0; i < 4; i++) {
    const next = await desk(s, { together: d, enter: false });
    await next.offline(true);
    await next.write('book', `第 ${i} 次关掉前改的`);
    await next.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r', unmodifiedText: '\r' });
    await next.close();
    last = await desk(s, { together: d, enter: false });
    if (!(await last.title('book'))?.includes(`第 ${i} 次关掉前改的`)) lost.push([i, await last.title('book')]);
    await last.close();
  }
  eq('回车以后马上关掉，再打开还在', lost, []);
  await until(() => s.all().book.title === '第 3 次关掉前改的');
  eq('也送到了服务器', s.all().book.title, '第 3 次关掉前改的');
});

group('网页登录过期', async ({ check, eq, serve, desk, phone, shot }) => {
  const s = await serve();
  const d = await desk(s);
  await d.offline(true);
  await d.write('milk', '过期之前改的');
  await d.enter();
  const next = randomUUID();
  await s.post('password', { old: s.password, password: next }, s.token);
  await d.offline(false);
  await d.run(() => dispatchEvent(new Event('online')));
  await d.pill('重新登录');
  eq('用户名已经填好，光标在密码里', await d.run(() => [document.querySelector('[name=username]').value, document.activeElement?.name]), ['tester', 'password']);
  check('没送的还在', (await d.stored()).ops > 0);
  await shot(d, '过期');
  await d.type('不是这个密码');
  await d.enter();
  await d.until(() => document.querySelector('.say.bad')?.textContent === '用户名或密码不对');
  await d.fill('password', next);
  await d.enter();
  await d.inside();
  check('登录以后接着送', await until(() => s.all().milk.title === '过期之前改的'));
  // 在网页上改密码：自己不用重新登录，手机要
  s.password = next;
  const m = await phone(s);
  await d.settings();
  await d.button('改密码');
  const third = randomUUID();
  await d.fill('old', '不是这个');
  await d.fill('next', third);
  await d.enter();
  await d.until(() => document.querySelector('.sync-form .say.bad')?.textContent === '原来的密码不对');
  await d.fill('old', next);
  await shot(d, '改密码');
  await d.enter();
  await d.until(() => !document.querySelector('[name=next]'));
  await d.settings(false);
  await d.write('book', '改完密码接着用');
  await d.enter();
  check('改密码的这台不用重新登录', await until(() => s.all().book.title === '改完密码接着用'));
  await m.run(() => dispatchEvent(new Event('online')));
  await m.until(() => document.querySelector('.door .pill')?.textContent === '重新登录');
  check('别的设备要重新登录', true);
});

group('网页退出登录', async ({ check, eq, serve, desk, shot }) => {
  const s = await serve();
  const d = await desk(s);
  await d.settings();
  await d.button('退出登录', 320);
  check('先问一句，说清楚会清掉什么', (await d.menu()).includes('这个浏览器里的数据会清掉') && (await d.run(() => document.querySelector('.set-ask')?.innerText ?? '')).includes('退出以后要重新登录'));
  await shot(d, '再问一句');
  await d.button('不退了', 420);
  eq('不退就还是原来那样', await d.run(() => [...document.querySelectorAll('.set-page button')].map((b) => [b.innerText, b.disabled])), [['改密码…', false], ['退出登录', false]]);
  await d.settings(false);
  await d.write('milk', '退出前一刻改的');
  await d.enter();
  await d.settings();
  await d.button('退出登录', 320);
  await d.click('.set-ask .danger', 60);
  await d.pill('登录');
  eq('退出前改的送到了', s.all().milk.title, '退出前一刻改的');
  const { nodes, ops, user } = await d.stored();
  eq('这个浏览器里什么都没留', [Object.keys(nodes).length, ops, user], [0, 0, null]);
  await d.login(s);
  await d.inside();
  await d.sees('milk', '退出前一刻改的');
  check('再登录，数据又回来了', true);
  await d.offline(true);
  await d.settings();
  await d.button('退出登录', 320);
  await d.click('.set-ask .danger', 60);
  await d.until(() => !!document.querySelector('.toast')?.innerText.includes('现在退不了'));
  check('断着网退不了，数据还在', Object.keys((await d.stored()).nodes).length === 4);
});

group('网页开着两个', async ({ check, eq, serve, desk, phone }) => {
  const s = await serve();
  const a = await desk(s);
  await a.write('milk', '写了一半没存');
  const b = await desk(s, { together: a, enter: false });
  await a.until(() => !!document.querySelector('.fallback'));
  check('先开的那个停下来，说清楚', (await a.run(() => document.querySelector('.fallback').innerText)).includes('在另一个窗口里开着'));
  await b.sees('milk', '写了一半没存');
  check('写了一半的带过来了', true);
  await b.write('book', '第二个窗口改的');
  await b.enter();
  await until(() => s.all().book.title === '第二个窗口改的');
  await a.button('在这里用');
  await a.inside();
  await a.sees('book', '第二个窗口改的');
  await b.until(() => !!document.querySelector('.fallback'));
  check('点「在这里用」换回来，另一个停下', true);
  // 同一个浏览器换成手机的样子打开：手机布局，用的是同一份登录
  const m = await phone(s, { together: a, enter: false });
  await m.inside();
  eq('手机上打开是手机布局', await m.run(() => [!!document.querySelector('.phone'), !!document.querySelector('.canvas')]), [true, false]);
});

group('网页复制', async ({ check, eq, serve, desk }) => {
  // 没加密的地址用不了 navigator.clipboard。只记下来，不动真的剪贴板
  const s = await serve();
  const d = await desk(s);
  eq('这个地址没有 navigator.clipboard', await d.run(() => [isSecureContext, !!navigator.clipboard]), [false, false]);
  await d.run(() => (document.execCommand = (what) => ((window.took = [what, getSelection().toString() || document.activeElement.value]), true)));
  await d.still();
  await d.click('.node[data-node-id="milk"]', 200, { button: 'right' });
  await d.button('复制');
  eq('右键菜单的复制照样到系统剪贴板', await d.run(() => window.took), ['copy', '买牛奶']);
  eq('没留下东西', await d.run(() => [document.querySelectorAll('body > textarea').length, document.activeElement === document.body]), [0, true]);
  await d.click('.node[data-node-id="book"]', 200, { button: 'right' });
  await d.button('粘贴到后面');
  check('在程序里能粘贴', await until(() => Object.values(s.all()).filter((n) => n.title === '买牛奶').length === 2));
  await d.reload();
  await d.inside();
  await d.still();
  await d.click('.node[data-node-id="book"]', 200, { button: 'right' });
  await d.button('粘贴到后面');
  check('读不到系统剪贴板就说一声', (await d.run(() => document.querySelector('.toast')?.innerText ?? '')).includes('用 Ctrl+V 粘贴'));
});

// ── 桌面程序 ──────────────────────────────────────────

const pcGroup = (name, fn) => existsSync(exe) && group(`电脑${name}`, fn);
const brief = (nodes) => Object.values(nodes).map((n) => `${n.id}|${n.title}|${n.date}|${n.status}|${n.parentId}|${n.color}`).sort();
const byId = (nodes) => Object.entries(nodes).map(([id, n]) => ({ ...n, id }));

pcGroup('第一次登录', async ({ check, eq, serve, phone, pc, shot }) => {
  // 服务器是空的，也没有账号；数据都在电脑上
  const s = await serve({ account: false, nodes: [] });
  const p = await pc({ nodes: FEW.map((n) => (n.id === 'trip' ? { ...n, parentId: 'book' } : n)) });
  await p.settings();
  await shot(p, '没登录');
  await p.click('.sync-form .btn', 120);
  eq('没填地址', await p.run(() => document.querySelector('.say.bad')?.textContent), '还没填服务器地址');
  await p.fill('server', '127.0.0.1:1');
  await p.click('[name=username]', 60);
  await p.until(() => document.querySelector('.say.bad')?.textContent === '连不上服务器');
  check('地址不通，马上说', true);
  await p.fill('server', s.addr);
  await p.click('[name=username]', 60);
  await p.until(() => !!document.querySelector('[name=twice]'));
  check('那边没有账号，自己变成建账号', await p.run(() => document.querySelector('.sync-form .btn').textContent === '建账号'));
  s.password = randomUUID();
  await p.fill('username', '小满');
  await p.fill('password', s.password);
  await p.fill('twice', s.password + 'x');
  await shot(p, '建账号');
  await p.click('.sync-form .btn', 60);
  eq('两次不一样', await p.run(() => document.querySelector('.say.bad')?.textContent), '两次填的密码不一样');
  await p.fill('twice', s.password);
  await p.enter();
  await p.synced();
  await shot(p, '登录好了');
  eq('电脑上的都到服务器了', brief(Object.fromEntries(byId(s.all()).map((n) => [n.id, n]))), brief(await p.db()));
  const cfg = readFileSync(join(p.dir, 'config.json'), 'utf8');
  const sync = JSON.parse(cfg).sync;
  check('本机不存密码，令牌是加密的', !cfg.includes(s.password) && sync.user === '小满' && /^[0-9a-f]{100,}$/.test(sync.token), Object.keys(sync));
  eq('修改历史没有多出东西', await Promise.all(FEW.map(async (n) => (await p.invoke('node_history', { id: n.id })).length)), [1, 1, 1, 1]);
  const kept = () => readdirSync(join(p.dir, 'backups')).filter((f) => f.startsWith('before-sync-'));
  eq('合在一起之前单独备份了一份', kept().length, 1);
  const m = await phone(s, { enter: false });
  await m.login(s.password, '小满');
  await m.inside();
  await m.sees('trip', '周末去哪');
  check('手机登录就看到电脑上的', true);
  // 关掉再开：不用重新登录
  const took = await p.close();
  check(`关窗口不拖泥带水（${took} 毫秒）`, took !== null && took < 2500, took);
  await m.write('milk', '电脑关着的时候改的');
  await m.save();
  await until(() => s.all().milk.title === '电脑关着的时候改的');
  const q = await pc({ dir: p.dir });
  await q.sees('milk', '电脑关着的时候改的');
  check('再打开自己接上，不用重新登录', true);
  eq('以后不再多留', kept().length, 1);
});

pcGroup('接上已有的数据', async ({ check, eq, serve, pc }) => {
  // 服务器上先放好了和电脑一样的一份（第一次部署就是这样）
  const s = await serve({ nodes: MANY });
  const before = s.app.data.at().rev;
  const p = await pc({ nodes: MANY, login: s });
  eq('两边本来就一样：服务器上什么都没改', s.app.data.at().rev, before);
  eq('一条没多一条没少', brief(await p.db()), brief(Object.fromEntries(MANY.map((n) => [n.id, n]))));
  eq('修改历史没有多出东西', (await p.invoke('node_history', { id: 'milk' })).length, 1);
  eq('没有可以撤销的', await p.run(() => document.querySelector('button[aria-label="撤销"]').disabled), true);
  check('没有冒出提示', !(await p.run(() => document.querySelector('.toast')?.textContent)));
  await p.settings(false);
});

pcGroup('和手机', async ({ check, eq, serve, phone, pc }) => {
  const s = await serve();
  const [p, m] = await Promise.all([pc({ login: s }), phone(s)]);
  let t = Date.now();
  await p.write('milk', '买两盒牛奶');
  await p.enter();
  await m.sees('milk', '买两盒牛奶');
  check(`电脑改完，手机 ${Date.now() - t} 毫秒以内看到`, Date.now() - t < 3000, Date.now() - t);
  t = Date.now();
  await m.write('book', '还图书馆的书');
  await m.save();
  await p.sees('book', '还图书馆的书');
  check(`手机改完，电脑 ${Date.now() - t} 毫秒以内看到`, Date.now() - t < 3000, Date.now() - t);
  eq('电脑上看得到这次修改的历史', (await p.invoke('node_history', { id: 'book' })).map((h) => h.kind), ['update', 'create']);
  // 电脑上新建：写的时候手机上先不冒出空卡片
  const pill = await p.box('.pill.today');
  await p.click([pill.cx, pill.y - 120], 30);
  await p.press(pill.cx, pill.y - 120, { clickCount: 2 });
  await p.mouse('mouseReleased', pill.cx, pill.y - 120, { clickCount: 2 });
  await p.until(() => !!document.querySelector('.node.editing textarea'));
  await wait(900);
  eq('电脑刚新建还没写字，手机上没有冒出空卡片', await m.run(() => document.querySelectorAll('.tl .card').length), 4);
  await p.type('晚上跑步');
  await p.enter();
  await m.until(() => [...document.querySelectorAll('.tl .card')].some((c) => c.innerText.includes('晚上跑步')));
  check('写好以后手机看到了', true);
  // 手机上挪到明天，电脑上撤销自己的
  await m.hold('milk');
  await m.drop(320);
  await m.tap('明天', 300);
  await until(async () => (await p.db()).milk.date === day(1));
  await p.still();
  await p.click('.node[data-node-id="trip"]');
  await p.ctrl('z'); // 撤销新建
  await p.ctrl('z'); // 撤销改正文
  await m.sees('milk', '买牛奶');
  check('电脑上撤销只撤自己改的：正文回去了，手机改的日期还在', s.all().milk.date === day(1) && s.all().milk.title === '买牛奶', s.all().milk);
  // 手机上删掉
  await m.hold('trip');
  await m.drop(320);
  await m.tap('删除', 300);
  await p.gone('trip');
  eq('手机上删掉，电脑上也没了，选中也跟着没了', await p.run(() => document.querySelectorAll('.node.selected[data-node-id]').length), 0);
  await until(async () => same(brief(await p.db()), brief((await m.stored()).nodes)));
  const [a, b, c] = [brief(await p.db()), brief((await m.stored()).nodes), brief(Object.fromEntries(byId(s.all()).map((n) => [n.id, n])))];
  check('最后三处都一样', same(a, b) && same(b, c), { a, b, c });
});

pcGroup('断网', async ({ check, eq, serve, phone, pc, shot }) => {
  const s = await serve();
  const p = await pc({ login: s });
  s.stop();
  await p.write('milk', '服务器关着的时候改的');
  await p.enter();
  await p.settings();
  await p.until(() => document.querySelector('.sync-state')?.textContent.startsWith('连不上'));
  eq('设置里说清楚', await p.status(), '连不上，改的先存在这里');
  eq('连不上不打扰：设置按钮上没有红点', await p.run(() => document.querySelector('.settings-btn').classList.contains('warn')), false);
  await shot(p, '断着');
  await p.settings(false);
  const took = await p.close();
  check(`连不上也能马上关掉（${took} 毫秒）`, took !== null && took < 2500, took);
  // 还断着就再打开：照常用
  const q = await pc({ dir: p.dir });
  await q.sees('milk', '服务器关着的时候改的');
  await q.write('book', '再打开以后又改的');
  await q.enter();
  await s.start();
  const m = await phone(s);
  await m.sees('milk', '服务器关着的时候改的');
  await m.sees('book', '再打开以后又改的');
  check('服务器回来了，两次改的都送到', true);
});

pcGroup('关窗口', async ({ check, eq, serve, pc }) => {
  const s = await serve();
  const p = await pc({ login: s });
  await p.write('milk', '写完直接点叉');
  const took = await p.close();
  eq('没按回车就关：也送到了', s.all().milk.title, '写完直接点叉');
  check(`关得不慢（${took} 毫秒）`, took !== null && took < 2500, took);
});

pcGroup('备份不了', async ({ check, eq, serve, pc }) => {
  const s = await serve();
  const dir = mkdtempSync(join(tmp, 'pc-'));
  // 放备份的地方被一个文件占着
  writeFileSync(join(dir, 'backups'), 'x');
  const p = await pc({ dir, nodes: [{ ...blank, id: 'mine', title: '电脑上原来的' }] });
  await p.login({ server: s.addr, name: s.name, password: s.password });
  await p.until(() => document.querySelector('.sync-state')?.textContent.startsWith('同步前备份失败'));
  await wait(500);
  check('备份不成就先不合：两边都没动', !s.all().mine && Object.keys(await p.db()).length === 1);
  rmSync(join(dir, 'backups'));
  await p.button('再试');
  await p.synced();
  eq('能备份了再试：两边合在一起', [Object.keys(await p.db()).length, !!s.all().mine], [5, true]);
});

pcGroup('位置', async ({ check, serve, pc, shot }) => {
  const s = await serve({ nodes: MANY });
  const p = await pc({ login: s });
  const seen = () => p.run(() => {
    const c = document.querySelector('.canvas').getBoundingClientRect();
    const mid = c.left + c.width / 2;
    return [...document.querySelectorAll('.node[data-node-id]')]
      .map((e) => ({ id: e.dataset.nodeId, r: e.getBoundingClientRect(), left: parseFloat(e.style.getPropertyValue('--x')) }))
      .filter(({ r }) => r.left > c.left && r.right < c.right && r.top > c.top && r.bottom < c.bottom)
      .sort((a, b) => Math.abs(a.r.left - mid) - Math.abs(b.r.left - mid))
      .slice(0, 6)
      .map(({ id, r, left }) => ({ id, x: r.left, y: r.top, left }));
  });
  const wheel = async (x, times, modifiers = 0) => {
    for (let i = 0; i < times; i++) {
      await p.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 600, y: 400, deltaX: 0, deltaY: x, modifiers });
      await wait(30);
    }
    await wait(500);
    await p.still();
  };
  const moved = async (was) => {
    const now = await p.run((ids) => ids.map((id) => { const r = document.querySelector(`.node[data-node-id="${id}"]`)?.getBoundingClientRect(); return r ? { id, x: r.left, y: r.top } : null; }), was.map((w) => w.id));
    return was.map((w, i) => (now[i] ? Math.round(Math.hypot(now[i].x - w.x, now[i].y - w.y) * 10) / 10 : null));
  };
  /** 排版里真的挪了多少：没挪的话，「眼前没动」就是白测 */
  const shoved = async (was) => Math.abs((await p.run((id) => parseFloat(document.querySelector(`.node[data-node-id="${id}"]`).style.getPropertyValue('--x')), was[0].id)) - was[0].left);
  let seq = 0;
  /** 今天和眼前之间：多一天，长一条，删一条 */
  const stir = (dir) => {
    const all = s.all();
    // 还没被动过的
    const ids = Object.keys(all).filter((id) => all[id].date && !all[id].parentId && !all[id].title.startsWith('别处') && (dir > 0 ? all[id].date > day(1) && all[id].date < day(6) : all[id].date < day(-1) && all[id].date > day(-8)));
    seq += 1;
    s.put(ids[0], { title: `别处改得特别特别特别特别特别特别特别特别长 ${seq}` });
    s.put(`fresh${seq}`, { ...blank, date: all[ids[1]].date, col: 9 + seq, title: `别处新加的 ${seq}`, updatedAt: Date.now() });
    s.del(ids.at(-1));
  };
  // 100%、只剩标题、概览，往后、往前各看一次
  for (const [name, dir] of [['往后', 1], ['往前', -1]]) {
    await p.key('Home', 'Home', 36);
    await wait(500);
    await wheel(dir * 100, 34, 8);
    const was = await seen();
    stir(dir);
    await wait(900);
    await p.still();
    const d = await moved(was);
    const by = await shoved(was);
    check(`${name}看着远处：中间多了、长了、没了（排版挪了 ${Math.round(by)}），眼前的卡片没动`, by > 20 && was.length >= 3 && d.every((x) => x !== null && x < 1), { by, was, d });
  }
  await shot(p, '滑开以后');
  await wheel(100, 3, 2);
  const small = await seen();
  stir(-1);
  await wait(900);
  await p.still();
  const d = await moved(small);
  const by = await shoved(small);
  check(`缩小看也一样（排版挪了 ${Math.round(by)}）`, by > 20 && small.length >= 3 && d.every((x) => x !== null && x < 1), { by, small, d });
  await p.key('Home', 'Home', 36);
  await wait(500);
  await p.still();
  const pill = await p.box('.pill.today');
  stir(1);
  await wait(900);
  await p.still();
  const now = await p.box('.pill.today');
  check('看着今天附近时，今天不动', Math.abs(now.cx - pill.cx) < 1 && Math.abs(now.y - pill.y) < 1, { pill, now });
});

pcGroup('正在写', async ({ check, eq, serve, pc }) => {
  const s = await serve();
  const p = await pc({ login: s });
  await p.write('milk', '写到一半');
  s.put('milk', { title: '别处改的', color: 'red' });
  await wait(700);
  eq('正在写的字不会被换掉', await p.run(() => document.querySelector('.node.editing textarea')?.value), '写到一半');
  await p.enter();
  await until(() => s.all().milk.title === '写到一半');
  eq('后写完的算数，别处改的颜色也在', [s.all().milk.title, s.all().milk.color], ['写到一半', 'red']);
  await p.write('book', '这句话不能丢');
  s.del('book');
  await wait(700);
  eq('写着的这条被删了，还能接着写', await p.run(() => document.querySelector('.node.editing textarea')?.value), '这句话不能丢');
  await p.enter();
  await until(() => s.all().book?.title === '这句话不能丢');
  eq('存下来了，别的地方也有', s.all().book?.title, '这句话不能丢');
  // 正拖着的时候：别处改的先不换；松手以后两边都算
  await p.still();
  const a = await p.box('.node[data-node-id="trip"]');
  await p.mouse('mouseMoved', a.x + 30, a.cy);
  await p.press(a.x + 30, a.cy);
  for (let i = 1; i <= 8; i++) await p.mouse('mouseMoved', a.x + 30 + i * 12, a.cy, { buttons: 1 });
  s.put('call', { title: '拖着的时候别处改的' });
  await wait(700);
  const during = await p.title('call');
  await p.mouse('mouseReleased', a.x + 126, a.cy);
  await p.sees('call', '拖着的时候别处改的');
  check('拖着的时候先不换，松手再换', !during.includes('拖着的时候'), during);
  // 菜单、搜索、属性开着时被删
  await p.still();
  const b = await p.box('.node[data-node-id="trip"]');
  await p.click([b.x + 30, b.cy], 260, { button: 'right', buttons: 2 });
  check('菜单开着', await p.run(() => !!document.querySelector('.ctxmenu')));
  s.del('trip');
  await p.until(() => !document.querySelector('.ctxmenu'));
  check('菜单开着时被删，菜单自己收起来', true);
  await p.ctrl('f');
  await p.type('打电话 拖着');
  await p.run(() => document.querySelector('.search-field input').select());
  await p.type('拖着');
  await p.until(() => document.querySelectorAll('.search-list [role=option]').length === 1);
  s.del('call');
  await p.until(() => !!document.querySelector('.search-empty'));
  check('搜索结果里的被删了，列表跟着变', true);
  await p.esc();
});

pcGroup('重新登录和退出', async ({ check, eq, serve, phone, pc, shot }) => {
  const s = await serve();
  const p = await pc({ login: s });
  const m = await phone(s);
  // 手机上改密码：电脑要重新登录
  const next = randomUUID();
  await m.tap('设置', 420);
  await m.tap('.into.sync', 420);
  await m.tap('改密码', 420);
  await m.fill('old', s.password);
  await m.fill('next', next);
  await m.tap('.pw .go', 60);
  await m.until(() => !document.querySelector('.pw'));
  await m.tapAt(200, 90, 420);
  s.password = next;
  await p.run(() => dispatchEvent(new Event('online')));
  await p.until(() => document.querySelector('.settings-btn').classList.contains('warn'));
  check('要重新登录：设置按钮上有个红点', true);
  await p.write('milk', '过期的时候照常用');
  await p.enter();
  await shot(p, '红点');
  await p.settings();
  eq('写着要重新登录', await p.status(), '要重新登录');
  eq('地址和用户名都填好了', await p.run(() => ['server', 'username', 'password'].map((n) => document.querySelector(`[name=${n}]`).value)), [`http://${s.addr}`, 'tester', '']);
  await shot(p, '重新登录');
  await p.fill('password', '不是这个密码');
  await p.enter();
  await p.until(() => document.querySelector('.say.bad')?.textContent === '用户名或密码不对');
  await p.fill('password', next);
  await p.enter();
  await p.synced();
  await m.sees('milk', '过期的时候照常用');
  check('登录以后接着送', true);
  eq('红点没了', await p.run(() => document.querySelector('.settings-btn').classList.contains('warn')), false);
  // 电脑上改密码：自己不用重新登录
  await p.button('改密码');
  const third = randomUUID();
  await p.fill('old', next);
  await p.fill('next', third);
  await shot(p, '改密码');
  await p.enter();
  await p.until(() => !document.querySelector('[name=next]'));
  s.password = third;
  await p.settings(false);
  await p.write('trip', '改完密码接着用');
  await p.enter();
  check('在电脑上改密码，自己不用重新登录', await until(() => s.all().trip.title === '改完密码接着用'));
  // 退出：数据留在电脑上，照常用；再登录接着对
  await p.settings();
  await p.button('退出登录');
  await p.until(() => !document.querySelector('.sync-state'));
  await p.until(() => document.querySelector('[name=server]')?.value.length > 5);
  await p.settings(false);
  eq('数据还在电脑上', Object.keys(await p.db()).length, 4);
  eq('令牌删掉了', JSON.parse(readFileSync(join(p.dir, 'config.json'), 'utf8')).sync.token, null);
  await p.write('book', '退出以后改的');
  await p.enter();
  s.put('call', { title: '退出以后别处改的' });
  await wait(700);
  check('退出以后两边不再通', s.all().book.title === '还书' && (await p.db()).call.title === '打电话');
  await p.login({ server: s.addr, name: s.name, password: third });
  await p.synced();
  await p.settings(false);
  await p.sees('call', '退出以后别处改的');
  eq('再登录，两边改的都在', s.all().book.title, '退出以后改的');
});

try {
  if (!existsSync(exe)) console.log(`没有 ${exe}，跳过电脑那几组`);
  const list = args.length ? groups.filter((g) => args.some((a) => g.name.includes(a))) : groups;
  let i = 0;
  await Promise.all(Array.from({ length: 6 }, async () => { while (i < list.length) await go(list[i++]); }));
} finally {
  browser.close();
  await wait(500);
  sweep(tmp);
}
const bad = results.filter((r) => !r.ok);
console.log('\n' + spent.map(([a, b]) => `${a} ${b}`).join('，'));
console.log(`共 ${results.length} 项，通过 ${results.length - bad.length}，不通过 ${bad.length}（${Math.round((Date.now() - t0) / 1000)} 秒）`);
if (process.env.QA_JSON) writeFileSync(process.env.QA_JSON, JSON.stringify(results));
process.exit(bad.length ? 1 : 0);
