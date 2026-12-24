import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync, copyFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { request } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { openAuth, source } from './auth.mjs';
import { openData } from './data.mjs';
import { createApp } from './index.mjs';
import { blank, isGone, merge } from './merge.mjs';

const undo = [];
afterEach(async () => {
  while (undo.length) await undo.pop()();
});
function folder() {
  const dir = mkdtempSync(join(tmpdir(), 'll-server-'));
  undo.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}
function data(dir = folder(), opt) {
  const d = openData(dir, opt);
  undo.push(() => d.close());
  return d;
}

const NOW = Date.now();
const edit = (id, n, at = NOW, extra = {}) => ({ id, n, t: Object.fromEntries(Object.keys(n).map((k) => [k, at])), ...extra });
const kill = (id, at = NOW) => ({ id, n: {}, t: {}, del: at });
const first = (changes = [], schema = 2) => ({ epoch: null, since: 0, schema, changes });

describe('合并：每个字段后改的算数', () => {
  it('先并谁后并谁，结果都一样', () => {
    let seed = 7;
    const rnd = (n) => (seed = (seed * 48271) % 2147483647) % n;
    for (let round = 0; round < 300; round++) {
      const list = Array.from({ length: 5 }, (_, i) => {
        const n = {};
        for (const k of ['title', 'date', 'color']) if (rnd(2)) n[k] = `${k}${i}`;
        // 时间互不相同，才分得出先后
        const at = 10 + rnd(40) * 5 + i;
        return { n, t: Object.fromEntries(Object.keys(n).map((k) => [k, at])), ...(rnd(4) === 0 && { del: at + 200 * rnd(2) }) };
      });
      const run = (order) => {
        const doc = blank();
        for (const c of order) merge(doc, c);
        return [doc.n, doc.del, isGone(doc)];
      };
      expect(run([...list].reverse())).toEqual(run(list));
    }
  });

  it('删掉以后别处挪过它，还算删掉；写过内容，就留着', () => {
    const doc = blank();
    merge(doc, { n: { title: '买牛奶', date: '2026-12-10' }, t: { title: 1, date: 1 } });
    expect(merge(doc, { n: {}, t: {}, del: 5 })).toBe(true);
    expect(isGone(doc)).toBe(true);
    expect(merge(doc, { n: { date: '2026-12-12' }, t: { date: 9 } })).toBe(false);
    expect(isGone(doc)).toBe(true);
    expect(merge(doc, { n: { title: '买牛奶和面包' }, t: { title: 8 } })).toBe(true);
    expect(isGone(doc)).toBe(false);
    expect(doc.n).toEqual({ title: '买牛奶和面包', date: '2026-12-12' });
  });

  it('钟走快了的设备：时间按服务器的算，删了又拿回来的还在', () => {
    const doc = blank();
    merge(doc, { n: { title: 'a' }, t: { title: 9_000 }, del: 8_000 }, 100);
    expect(doc.t.title).toBe(100);
    expect(isGone(doc)).toBe(false);
    // 从此别人晚一点改，也压得过它
    merge(doc, { n: { title: 'b' }, t: { title: 101 } }, 200);
    expect(doc.n.title).toBe('b');
  });
});

describe('数据', () => {
  it('第一次来整份给；之后只给新的；没变就不涨版本', () => {
    const d = data();
    const a = d.sync(first([edit('a', { title: '一' }), edit('b', { title: '二' })]));
    expect(a).toMatchObject({ rev: 1, count: 2 });
    const pos = { epoch: a.epoch, schema: 2 };
    const b = d.sync({ ...pos, since: 1, changes: [edit('a', { title: '一一' }, NOW + 5)] });
    expect(b).toMatchObject({ rev: 2, nodes: [{ id: 'a', n: { title: '一一' } }] });
    expect(d.sync({ ...pos, since: 1 }).nodes).toHaveLength(1);
    expect(d.sync({ ...pos, since: 2 }).nodes).toEqual([]);
    // 同样的再送一遍（回音丢了、重送）：不算新改动
    expect(d.sync({ ...pos, since: 2, changes: [edit('a', { title: '一一' }, NOW + 5)] })).toMatchObject({ rev: 2 });
    expect(d.sync(first()).nodes).toHaveLength(2);
  });

  it('送来的比服务器上的旧：不采用，把新的还给它', () => {
    const d = data();
    d.sync(first([edit('a', { title: '新' }, NOW)]));
    const r = d.sync({ epoch: d.at().epoch, since: 1, schema: 2, changes: [edit('a', { title: '旧' }, NOW - 1000)] });
    expect(r).toMatchObject({ rev: 1, nodes: [{ id: 'a', n: { title: '新' } }] });
  });

  it('删掉的告诉别的设备；没听说过的不用记', () => {
    const d = data();
    const { epoch } = d.sync(first([edit('a', { title: '一' })]));
    const r = d.sync({ epoch, since: 1, schema: 2, changes: [kill('a', NOW + 1), kill('没见过', NOW + 1)] });
    expect(r).toMatchObject({ rev: 2, count: 0, nodes: [{ id: 'a', gone: true }] });
    expect(d.sync(first()).nodes).toEqual([]);
  });

  it('分几批送：前几批只收不给，最后一起给', () => {
    const d = data();
    expect(d.sync({ ...first([edit('a', { title: '一' })]), more: true })).toMatchObject({ rev: 1, nodes: [] });
    expect(d.sync(first([edit('b', { title: '二' })])).nodes.map((x) => x.id).sort()).toEqual(['a', 'b']);
  });

  it('不是同一份、或者比服务器还新：让它从头来', () => {
    const d = data();
    const { epoch, rev } = d.sync(first([edit('a', { title: '一' })]));
    expect(d.sync({ epoch: '别的', since: 0, schema: 2 })).toEqual({ reset: true });
    expect(d.sync({ epoch, since: rev + 1, schema: 2 })).toEqual({ reset: true });
  });

  it('旧版程序先更新再来', () => {
    const d = data();
    const { epoch } = d.sync(first([edit('a', { title: '一' })], 3));
    expect(() => d.sync({ epoch, since: 1, schema: 2 })).toThrow('要先更新');
  });

  it('有一条格式不对，整批都不要', () => {
    const d = data();
    const bad = [
      { id: 'x' },
      { id: '', n: {}, t: {} },
      { id: 'x'.repeat(201), n: {}, t: {} },
      { id: 'x', n: { title: 1 }, t: { title: 'now' } },
      { id: 'x', n: { title: 1 }, t: { title: -1 } },
      { id: 'x', n: {}, t: { title: NOW } },
      { id: 'x', n: {}, t: {}, del: 1.5 },
      JSON.parse('{"id":"x","n":{"__proto__":1},"t":{"__proto__":5}}'),
      null,
    ];
    for (const c of bad) expect(() => d.sync(first([edit('a', { title: '好的' }), c])), JSON.stringify(c)).toThrow('格式不对');
    expect(() => d.sync({ ...first(), since: -1 })).toThrow('格式不对');
    expect(() => d.sync({ ...first(), changes: 'x' })).toThrow('格式不对');
    expect(d.at().rev).toBe(0);
  });

  it('关掉再开还在；每天备份一份，拿备份恢复后编号换了、让设备重新对', () => {
    const dir = folder();
    let now = NOW;
    const a = openData(dir, { now: () => now });
    const { epoch } = a.sync(first([edit('a', { title: '一' })]));
    for (let i = 0; i < 35; i++) {
      now += 86_400_000;
      a.sync({ epoch, since: 0, schema: 2, changes: [edit('a', { title: `第 ${i} 天` }, now)] });
    }
    a.close();
    const names = readdirSync(join(dir, 'backups')).sort();
    expect(names).toHaveLength(30);

    const b = openData(dir, { now: () => now });
    expect(b.at()).toEqual({ epoch, rev: 36 });
    b.close();
    // 备份是当天第一次改之前的样子
    const other = folder();
    copyFileSync(join(dir, 'backups', names.at(-1)), join(other, 'lifeline.db'));
    const c = data(other, { now: () => now });
    expect(c.at().epoch).not.toBe(epoch);
    expect(c.sync(first()).nodes).toEqual([{ id: 'a', n: { title: '第 33 天' } }]);
    expect(c.sync({ epoch, since: 36, schema: 2 })).toEqual({ reset: true });
  });
});

describe('登录', () => {
  const PASS = 'test-only-password';
  async function start(opt = {}) {
    const dir = folder();
    const publicDir = folder();
    mkdirSync(join(publicDir, 'assets'));
    writeFileSync(join(publicDir, 'index.html'), '<!doctype html>你好');
    writeFileSync(join(publicDir, 'assets/a-123.js'), 'console.log(1)'.repeat(200));
    const clock = { now: NOW };
    const app = createApp({ dataDir: dir, publicDir, now: () => clock.now, wait: 300, ...opt });
    await new Promise((res) => app.server.listen(0, '127.0.0.1', res));
    undo.push(() => app.close());
    const base = `http://127.0.0.1:${app.server.address().port}`;
    const call = async (path, body, headers = {}) => {
      const r = await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) });
      return { status: r.status, body: await r.json(), cookie: r.headers.get('set-cookie') ?? '' };
    };
    const owner = async () => {
      const r = await call('/api/register', { name: ' 小明 ', password: PASS });
      return { cookie: r.cookie.split(';')[0] };
    };
    return { dir, base, call, owner, clock, app };
  }

  it('第一个注册的是主人，之后不再开放注册', async () => {
    const { base, call, dir } = await start();
    expect(await (await fetch(base + '/api/me')).json()).toEqual({ app: 'lifeline', registered: false, user: null });
    expect((await call('/api/login', { name: 'a', password: PASS })).status).toBe(409);
    expect((await call('/api/register', { name: '小明', password: 'short' })).status).toBe(400);
    expect((await call('/api/register', { name: '  ', password: PASS })).status).toBe(400);
    // 两个一起来，只成一个
    const two = await Promise.all([call('/api/register', { name: '小明', password: PASS }), call('/api/register', { name: '小红', password: PASS })]);
    expect(two.map((r) => r.status).sort()).toEqual([200, 409]);
    expect((await call('/api/register', { name: '小红', password: PASS })).status).toBe(409);
    // 文件里没有密码，也没有能拿来登录的令牌
    const saved = readFileSync(join(dir, 'auth.json'), 'utf8');
    const { cookie } = two.find((r) => r.status === 200);
    expect(cookie).toMatch(/^lifeline=[\w-]{43}; Path=\/; HttpOnly; SameSite=Strict; Max-Age=31536000$/);
    expect(saved).not.toContain(PASS);
    expect(saved).not.toContain(/=([\w-]{43})/.exec(cookie)[1]);
  });

  it('没登录什么都拿不到；登录了才行；退出就作废', async () => {
    const { base, call, owner } = await start();
    for (const path of ['sync', 'wait', 'password']) expect((await call(`/api/${path}`, {})).status).toBe(401);
    const me = await owner();
    expect((await call('/api/sync', first([edit('a', { title: '一' })]), me)).body).toMatchObject({ rev: 1, count: 1 });
    expect((await call('/api/sync', first(), { cookie: 'lifeline=' + 'x'.repeat(43) })).status).toBe(401);
    expect(await (await fetch(base + '/api/me', { headers: me })).json()).toMatchObject({ user: '小明', registered: true });
    await call('/api/logout', {}, me);
    expect((await call('/api/sync', first(), me)).status).toBe(401);
  });

  it('桌面版拿令牌登录；名字不分大小写；https 进来的 cookie 只走 https', async () => {
    const { call } = await start();
    await call('/api/register', { name: 'Ming', password: PASS });
    const r = await call('/api/login', { name: 'MING', password: PASS, token: true });
    expect(r).toMatchObject({ status: 200, body: { user: 'Ming' }, cookie: '' });
    expect((await call('/api/sync', first(), { authorization: `Bearer ${r.body.token}` })).status).toBe(200);
    expect((await call('/api/login', { name: 'ming', password: PASS }, { 'x-forwarded-proto': 'https' })).cookie).toMatch(/; Secure$/);
  });

  it('错五次停一分钟，一起来一堆也数得清', async () => {
    const { call, owner, clock } = await start();
    await owner();
    const all = await Promise.all(Array.from({ length: 12 }, () => call('/api/login', { name: '小明', password: 'wrong-wrong' })));
    expect(all.filter((r) => r.status === 401)).toHaveLength(5);
    expect(all.filter((r) => r.status === 429)).toHaveLength(7);
    // 停着的时候，对的也不收
    expect((await call('/api/login', { name: '小明', password: PASS })).body.error).toMatch('60 秒后再试');
    clock.now += 61_000;
    expect((await call('/api/login', { name: '小明', password: PASS })).status).toBe(200);
    for (let i = 0; i < 4; i++) expect((await call('/api/login', { name: '不对', password: PASS })).status).toBe(401);
    // 对了一次就重新数
    expect((await call('/api/login', { name: '小明', password: PASS })).status).toBe(200);
    expect((await call('/api/login', { name: '小明', password: 'wrong-wrong' })).status).toBe(401);
  });

  it('从哪来：家里的反向代理写的才信；IPv6 换着后半截来的算一个', () => {
    const from = (remoteAddress, told) => source({ socket: { remoteAddress }, headers: told === undefined ? {} : { 'x-forwarded-for': told } });
    expect(from('::ffff:10.0.0.1', '1.1.1.1, 203.0.113.5')).toEqual({ door: '10.0.0.1', who: '203.0.113.5' });
    // 外面直接连进来的，自己写的不算
    expect(from('198.51.100.7', '203.0.113.5')).toEqual({ door: '198.51.100.7', who: '198.51.100.7' });
    for (const ip of ['2001:db8:1:2:aaaa:bbbb:cccc:dddd', '2001:db8:1:2::9', '2001:0DB8:0001:0002::']) expect(from('172.18.0.1', ip).who).toBe('2001:db8:1:2');
    expect(from('::1').who).toBe('0:0:0:0');
    for (const odd of ['乱写的', '', '203.0.113.5:80']) expect(from('127.0.0.1', odd).who).toBe('127.0.0.1');
  });

  it('放在反向代理后面：谁输错停谁，越错停得越久', async () => {
    const { call, owner, clock } = await start();
    await owner();
    const login = (password, ip) => call('/api/login', { name: '小明', password }, { 'x-forwarded-for': `1.1.1.1, ${ip}` });
    for (let i = 0; i < 5; i++) expect((await login('wrong-wrong', '203.0.113.5')).status).toBe(401);
    expect((await login(PASS, '203.0.113.5')).status).toBe(429);
    expect((await login(PASS, '198.51.100.7')).status).toBe(200);
    clock.now += 61_000;
    for (let i = 0; i < 5; i++) expect((await login('wrong-wrong', '203.0.113.5')).status).toBe(401);
    expect((await login(PASS, '203.0.113.5')).body.error).toBe('输错太多次了，2 分钟后再试');
  });

  it('换着地址来试：从同一个入口合起来错三十次，也停', { timeout: 30_000 }, async () => {
    const { call, owner, clock } = await start();
    await owner();
    const login = (password, i) => call('/api/login', { name: '小明', password }, { 'x-forwarded-for': `203.0.113.${i}` });
    const all = await Promise.all(Array.from({ length: 34 }, (_, i) => login('wrong-wrong', i)));
    expect(all.filter((r) => r.status === 401)).toHaveLength(30);
    // 停着的时候来试不算他错
    for (let i = 0; i < 6; i++) expect((await login(PASS, 99)).body.error).toBe('输错太多次了，10 分钟后再试');
    clock.now += 601_000;
    expect((await login(PASS, 99)).status).toBe(200);
  });

  it('改密码：要原来的；别的设备都要重新登录', async () => {
    const { call, owner } = await start();
    const me = await owner();
    const pc = { authorization: `Bearer ${(await call('/api/login', { name: '小明', password: PASS, token: true })).body.token}` };
    expect((await call('/api/password', { old: 'wrong-wrong', password: 'another-password' }, me)).status).toBe(403);
    expect((await call('/api/password', { old: PASS, password: 'short' }, me)).status).toBe(400);
    expect((await call('/api/password', { old: PASS, password: 'another-password' }, me)).status).toBe(200);
    expect((await call('/api/sync', first(), me)).status).toBe(200);
    expect((await call('/api/sync', first(), pc)).status).toBe(401);
    expect((await call('/api/login', { name: '小明', password: PASS })).status).toBe(401);
    expect((await call('/api/login', { name: '小明', password: 'another-password' })).status).toBe(200);
  });

  it('一年没用才要重新登录；重启服务器不用重新登录', async () => {
    const { call, owner, clock, dir } = await start();
    const me = await owner();
    for (let i = 0; i < 3; i++) {
      clock.now += 300 * 86_400_000;
      expect((await call('/api/sync', first(), me)).status).toBe(200);
    }
    const again = openAuth(dir, { now: () => clock.now });
    expect(again.user({ headers: me, socket: {} })).toBe('小明');
    clock.now += 366 * 86_400_000;
    expect((await call('/api/sync', first(), me)).status).toBe(401);
  });

  it('账号文件坏了就停下，不会又开放注册', () => {
    const dir = folder();
    writeFileSync(join(dir, 'auth.json'), '{坏的');
    expect(() => openAuth(dir)).toThrow();
  });

  it('别的网站发来的、不是 JSON 的、太大的，都不收', async () => {
    const { base, call, owner } = await start();
    const me = await owner();
    const { host } = new URL(base);
    const send = (headers, body = first()) => call('/api/sync', body, { ...me, ...headers });
    expect((await send({ origin: 'http://evil.example' })).status).toBe(403);
    expect((await send({ origin: 'http://127.0.0.1:1' })).status).toBe(403);
    expect((await send({ origin: 'null' })).status).toBe(403);
    expect((await send({ origin: `http://${host}` })).status).toBe(200);
    expect((await send({ origin: 'https://life.example', 'x-forwarded-host': 'life.example' })).status).toBe(200);
    // 反向代理换掉了 Host：浏览器自己说的算
    expect((await send({ origin: 'https://life.example', 'sec-fetch-site': 'same-origin' })).status).toBe(200);
    for (const site of ['cross-site', 'same-site', 'none']) expect((await send({ origin: `http://${host}`, 'sec-fetch-site': site })).status).toBe(403);
    expect((await send({ 'content-type': 'text/plain' })).status).toBe(415);
    expect((await send({}, '{坏的')).status).toBe(400);
    expect((await send({}, '[]')).status).toBe(400);
    expect((await call('/api/login', { name: 'x'.repeat(5000), password: PASS })).status).toBe(413);
    expect((await fetch(base + '/api/sync', { headers: me })).status).toBe(405);
    for (const p of ['/api/none', '/api/constructor', '/api/__proto__']) expect((await call(p, {}, me)).status).toBe(404);
  });

  it('挂着等：别的设备一改就知道；没有新的，到点也回来', async () => {
    const { call, owner, app } = await start();
    const me = await owner();
    const { epoch, rev } = (await call('/api/sync', first([edit('a', { title: '一' })]), me)).body;
    expect((await call('/api/wait', { epoch, rev: 0 }, me)).body).toEqual({ epoch, rev });
    const t0 = performance.now();
    expect((await call('/api/wait', { epoch, rev }, me)).body).toEqual({ epoch, rev });
    expect(performance.now() - t0).toBeGreaterThan(250);
    const t1 = performance.now();
    const hold = call('/api/wait', { epoch, rev }, me);
    setTimeout(() => app.data.sync({ epoch, since: rev, schema: 2, changes: [edit('a', { title: '二' }, NOW + 9)] }), 40);
    expect((await hold).body).toEqual({ epoch, rev: rev + 1 });
    expect(performance.now() - t1).toBeLessThan(250);
  });

  it('网页文件：压缩、不变就不重发、只认有的那些', async () => {
    const { base, call, owner } = await start();
    const page = await fetch(base + '/');
    expect(await page.text()).toBe('<!doctype html>你好');
    expect(page.headers.get('content-security-policy')).toMatch("default-src 'self'");
    expect(page.headers.get('cache-control')).toBe('no-cache');
    expect((await fetch(base + '/', { headers: { 'if-none-match': page.headers.get('etag') } })).status).toBe(304);
    expect((await fetch(base + '/assets/a-123.js')).headers.get('cache-control')).toMatch('immutable');
    for (const p of ['/data/auth.json', '/../auth.json', '/%2e%2e/auth.json', '/assets/']) expect((await fetch(base + p)).status, p).toBe(404);
    expect(await (await fetch(base + '/healthz')).text()).toBe('ok');
    // 数据多了也压缩
    const me = await owner();
    await call('/api/sync', first(Array.from({ length: 50 }, (_, i) => edit(`n${i}`, { title: '同样的话'.repeat(20) }))), me);
    const raw = await new Promise((res, rej) => {
      const r = request(base + '/api/sync', { method: 'POST', headers: { ...me, 'content-type': 'application/json', 'accept-encoding': 'gzip' } }, (m) => {
        const parts = [];
        m.on('data', (d) => parts.push(d)).on('end', () => res({ enc: m.headers['content-encoding'], body: Buffer.concat(parts) }));
      });
      r.on('error', rej).end(JSON.stringify(first()));
    });
    expect(raw.enc).toBe('gzip');
    expect(JSON.parse(gunzipSync(raw.body)).nodes).toHaveLength(50);
    expect(raw.body.length).toBeLessThan(3000);
  });
});
