// 登录。只有一个账号：第一个注册的人就是主人，之后不再开放注册。
// 账号和登录状态在 data/auth.json：密码只存 scrypt 摘要，登录只存令牌的 SHA-256，拿到这个文件也登不进来。
// 忘了密码：删掉 data/auth.json、重启，重新注册一次；数据不受影响。

import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { isIP } from 'node:net';
import { join } from 'node:path';
import { Refused } from './data.mjs';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** 这么久没用过就要重新登录 */
const STAY = 365 * DAY;
const COOKIE = 'lifeline';
const MIN_PASSWORD = 8;
/** 同一个来源连着输错几次就停一会儿 */
const FAILS = 5;
/** 从同一个入口来的，合起来错几次就停一会儿 */
const FAILS_ALL = 30;
const COST = { N: 32_768, r: 8, p: 1 };

const sha = (s) => createHash('sha256').update(s).digest('hex');
const text = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');

// 算一次要占 32 MB 内存：排队一个个算，同时来一堆也不会把内存占满
let queue = Promise.resolve();
function digest(password, salt, { N, r, p }) {
  const job = queue.then(
    () =>
      new Promise((res, rej) => {
        scrypt(password.normalize('NFKC'), Buffer.from(salt, 'hex'), 32, { N, r, p, maxmem: 256 * N * r }, (e, key) => (e ? rej(e) : res(key)));
      }),
  );
  queue = job.catch(() => {});
  return job;
}

/** 家里的、本机的地址。反向代理、Docker 的网关都是从这些地址连过来的 */
const HOME = /^(127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|::1$|f[cd]|fe[89ab])/i;
const plain = (ip) => {
  const s = String(ip ?? '').trim().replace(/^::ffff:(?=\d+\.)/i, '');
  return isIP(s) ? s : '';
};
/** IPv6 一家人用的是一整段（/64），换着后半截来的算同一个 */
function block(ip) {
  if (isIP(ip) !== 6) return ip;
  const [a, b] = ip.split('%')[0].split('::');
  const left = a ? a.split(':') : [];
  const right = b ? b.split(':') : [];
  const gap = b === undefined ? 0 : 8 - left.length - right.length;
  return [...left, ...Array(gap).fill('0'), ...right].slice(0, 4).map((x) => parseInt(x, 16).toString(16)).join(':');
}
/**
 * 这个请求从哪来。door：直接连到这里的那一头；who：真正来的那台。
 * 反向代理会把来源写在 X-Forwarded-For 的最后，它在家里才信；外面直接连进来的，自己写的不算
 */
export function source(req) {
  const near = plain(req.socket.remoteAddress);
  const told = HOME.test(near) ? plain(String(req.headers['x-forwarded-for'] ?? '').split(',').pop()) : '';
  return { door: block(near), who: block(told || near) };
}

export function openAuth(dir, { now = Date.now } = {}) {
  const file = join(dir, 'auth.json');
  let state = { user: null, sessions: {} };
  try {
    const s = JSON.parse(readFileSync(file, 'utf8'));
    state = { user: s.user ?? null, sessions: s.sessions ?? {} };
  } catch (e) {
    // 文件坏了就停下：不能当成没注册过，又开放注册
    if (e.code !== 'ENOENT') throw e;
  }

  function save() {
    mkdirSync(dir, { recursive: true });
    writeFileSync(file + '.tmp', JSON.stringify(state, null, 1), { mode: 0o600, flush: true });
    renameSync(file + '.tmp', file);
  }

  // ── 输错太多次就停一会儿 ──
  // 同一个来源：错 5 次停一分钟，再错 5 次停两分钟，一直翻倍到一小时。
  // 同一个入口再合起来管一道：换着地址来试、自己编一个来源，都绕不过去。
  // 在家直接连进来的是另一个入口，外面有人乱试也不耽误自己登录
  const tries = new Map();
  /** 停着就不收 */
  function stopped(key) {
    const left = (tries.get(key)?.until ?? 0) - now();
    if (left > 0) throw new Refused(429, `输错太多次了，${left > MINUTE ? `${Math.ceil(left / MINUTE)} 分钟` : `${Math.ceil(left / 1000)} 秒`}后再试`);
  }
  /** 记一次；stop：错到第几次要停多久。一小时没再错就从头数 */
  function miss(key, stop) {
    const t = tries.get(key);
    const n = t && now() - t.at < HOUR ? t.n + 1 : 1;
    tries.delete(key);
    tries.set(key, { n, at: now(), until: now() + stop(n) });
    // 记得太多了：丢掉最久没来的
    if (tries.size > 1000) tries.delete(tries.keys().next().value);
  }
  /** 每次试之前先记一次，对了再清掉：同时来一堆也数得清。有一道停着就不收，也不往另一道上记 */
  function count(req) {
    const { who, door } = source(req);
    stopped(`who ${who}`);
    stopped(`door ${door}`);
    miss(`who ${who}`, (n) => (n % FAILS ? 0 : Math.min(MINUTE * 2 ** (n / FAILS - 1), HOUR)));
    miss(`door ${door}`, (n) => (n % FAILS_ALL ? 0 : 10 * MINUTE));
  }
  function right(req) {
    const { who, door } = source(req);
    tries.delete(`who ${who}`);
    const t = tries.get(`door ${door}`);
    if (t) Object.assign(t, { n: t.n - 1, until: 0 });
  }

  const goodPassword = (p) => {
    if (typeof p !== 'string' || p.length < MIN_PASSWORD) throw new Refused(400, `密码至少 ${MIN_PASSWORD} 位`);
    if (p.length > 200) throw new Refused(400, '密码太长了');
    return p;
  };
  async function secret(password) {
    const salt = randomBytes(16).toString('hex');
    return { salt, cost: COST, hash: (await digest(password, salt, COST)).toString('hex') };
  }
  async function matches(password) {
    const { salt, cost, hash } = state.user;
    return timingSafeEqual(await digest(text(password, 200), salt, cost), Buffer.from(hash, 'hex'));
  }

  // ── 令牌：网页放在 cookie 里（脚本读不到），桌面版自己收着 ──
  function tokenOf(req) {
    const bearer = /^Bearer ([\w-]{20,100})$/.exec(req.headers.authorization ?? '')?.[1];
    if (bearer) return bearer;
    for (const part of (req.headers.cookie ?? '').split(';')) {
      const [k, v] = part.trim().split('=');
      if (k === COOKIE && v) return v;
    }
    return '';
  }
  const cookie = (req, token, age) => `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${age}${req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : ''}`;

  function sessionOf(req) {
    const token = tokenOf(req);
    const s = token && state.user ? state.sessions[sha(token)] : undefined;
    if (!s) return null;
    if (s.seen + STAY < now()) {
      delete state.sessions[sha(token)];
      save();
      return null;
    }
    return { key: sha(token), token, ...s };
  }

  /** 登上了：记一条登录状态，返回要给它的东西 */
  function start(req, body) {
    const token = randomBytes(32).toString('base64url');
    for (const [k, s] of Object.entries(state.sessions)) if (s.seen + STAY < now()) delete state.sessions[k];
    state.sessions[sha(token)] = { createdAt: now(), seen: now() };
    save();
    const name = state.user.name;
    return body.token === true ? { json: { user: name, token } } : { json: { user: name }, cookie: cookie(req, token, STAY / 1000) };
  }

  let registering = false;
  return {
    /** 这个请求是登录过的吗。用着就一直有效：一天最多记一次 */
    user(req) {
      const s = sessionOf(req);
      if (!s) return null;
      if (now() - s.seen > DAY) {
        state.sessions[s.key].seen = now();
        save();
      }
      return state.user.name;
    },
    /** 打开网页时问一句：有没有账号、我登录着吗。顺便把 cookie 续上 */
    me(req) {
      const s = sessionOf(req);
      return {
        json: { app: 'lifeline', registered: !!state.user, user: s ? state.user.name : null },
        ...(s && !req.headers.authorization && { cookie: cookie(req, s.token, STAY / 1000) }),
      };
    },
    async register(req, body) {
      if (state.user || registering) throw new Refused(409, '已经有账号了，直接登录');
      const name = text(body.name, 200).trim();
      if (!name || name.length > 40) throw new Refused(400, '用户名填 1 到 40 个字');
      registering = true;
      try {
        const made = await secret(goodPassword(body.password));
        state = { user: { name, ...made, createdAt: now() }, sessions: {} };
        return start(req, body);
      } finally {
        registering = false;
      }
    },
    async login(req, body) {
      if (!state.user) throw new Refused(409, '这里还没有账号，先建一个');
      count(req);
      const nameOk = text(body.name, 200).trim().toLowerCase() === state.user.name.toLowerCase();
      // 名字不对也照样算一遍密码：快慢一样，猜不出是哪个不对
      if (!(await matches(body.password)) || !nameOk) throw new Refused(401, '用户名或密码不对');
      right(req);
      return start(req, body);
    },
    logout(req) {
      const s = sessionOf(req);
      if (s) {
        delete state.sessions[s.key];
        save();
      }
      return { json: {}, cookie: cookie(req, '', 0) };
    },
    /** 改密码：别的设备都要重新登录 */
    async password(req, body) {
      count(req);
      if (!(await matches(body.old))) throw new Refused(403, '原来的密码不对');
      right(req);
      const made = await secret(goodPassword(body.password));
      const { key } = sessionOf(req) ?? {};
      state = { user: { ...state.user, ...made }, sessions: key ? { [key]: state.sessions[key] } : {} };
      save();
      return { json: {} };
    },
  };
}
