// LifeLine 的服务器：发网页（手机、电脑各一套布局）、管登录、存一份数据给各台设备对。
// 不装别的东西，Node 24.2 以上就能跑：
//   npm run build:web
//   npm run serve
// 环境变量：PORT（8080）、HOST（不写就是哪儿都能连）、DATA_DIR（./data）、PUBLIC_DIR（dist-web，上面打出来的那一份）

import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { openAuth } from './auth.mjs';
import { openData, Refused } from './data.mjs';

const TYPE = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
};
const SAFE = {
  // 页面只和这台服务器说话，不往外连
  'content-security-policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  'x-content-type-options': 'nosniff',
  // 点开外面的链接时，不告诉对方是从哪个地址来的
  'referrer-policy': 'no-referrer',
};
/** 登录这些最多收这么大，对数据可以大得多 */
const SMALL = 4096;
const LARGE = 12 * 1024 * 1024;
/** 没有新改动时，挂着等多久 */
const WAIT = 25_000;

/** 网页文件：启动时全读进内存，之后不碰硬盘，也不认别的路径 */
function loadPages(root) {
  const files = new Map();
  if (!existsSync(root)) return files;
  for (const e of readdirSync(root, { recursive: true, withFileTypes: true })) {
    if (!e.isFile()) continue;
    const full = join(e.parentPath, e.name);
    const path = full.slice(root.length).replaceAll('\\', '/');
    const body = readFileSync(full);
    const ext = extname(e.name);
    files.set(path, {
      body,
      zip: ext === '.png' ? null : gzipSync(body, { level: 9 }),
      head: {
        'content-type': TYPE[ext] ?? 'application/octet-stream',
        etag: `"${createHash('sha256').update(body).digest('hex').slice(0, 20)}"`,
        // 带哈希名字的永远不会变；别的每次来问一下有没有换
        'cache-control': path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
      },
    });
  }
  if (files.has('/index.html')) files.set('/', files.get('/index.html'));
  return files;
}

const wantsZip = (req) => /\bgzip\b/.test(req.headers['accept-encoding'] ?? '');

function readBody(req, limit) {
  return new Promise((res, rej) => {
    if (Number(req.headers['content-length']) > limit) return rej(new Refused(413, '内容太大了'));
    const parts = [];
    let size = 0;
    req.on('data', (d) => {
      size += d.length;
      if (size > limit) rej(new Refused(413, '内容太大了'));
      else parts.push(d);
    });
    req.on('end', () => {
      try {
        const v = JSON.parse(Buffer.concat(parts).toString('utf8') || '{}');
        if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error();
        res(v);
      } catch {
        rej(new Refused(400, '看不懂送来的内容'));
      }
    });
    req.on('error', rej);
  });
}

export function createApp({ dataDir, publicDir, now, wait = WAIT }) {
  const pages = loadPages(resolve(publicDir));
  const data = openData(resolve(dataDir), { now });
  const auth = openAuth(resolve(dataDir), { now });

  /** 挂着等：别的设备一改，马上就知道 */
  function hold(req, res, body) {
    const { epoch, rev } = data.at();
    if (body.epoch !== epoch || body.rev !== rev) return data.at();
    return new Promise((done) => {
      const end = () => {
        clearTimeout(timer);
        off();
        done(data.at());
      };
      const timer = setTimeout(end, wait);
      const off = data.onChange(end);
      res.on('close', end);
    });
  }

  /** 登录过才能用的：[最多收多大, 做什么] */
  const inside = {
    sync: [LARGE, (_req, _res, body) => ({ json: data.sync(body) })],
    wait: [SMALL, async (req, res, body) => ({ json: await hold(req, res, body) })],
    password: [SMALL, (req, _res, body) => auth.password(req, body)],
  };
  const outside = {
    login: [SMALL, (req, _res, body) => auth.login(req, body)],
    register: [SMALL, (req, _res, body) => auth.register(req, body)],
    logout: [SMALL, (req) => auth.logout(req)],
  };

  /** 浏览器从别的网站发来的不收：同一台机器上别的端口也算别的网站 */
  function sameOrigin(req) {
    const { origin, host, 'sec-fetch-site': site } = req.headers;
    // 走 https 时浏览器会自己说是不是同一个网站（网页改不了），反向代理换掉了 Host 也认得
    if (site) return site === 'same-origin';
    if (!origin) return true;
    try {
      const from = new URL(origin).host;
      return from === host || from === req.headers['x-forwarded-host'];
    } catch {
      return false;
    }
  }

  async function api(req, res, name) {
    if (name === 'me' && req.method === 'GET') return auth.me(req);
    const job = Object.hasOwn(inside, name) ? inside[name] : Object.hasOwn(outside, name) ? outside[name] : null;
    if (!job) throw new Refused(404, '没有这个接口');
    if (req.method !== 'POST') throw new Refused(405, '要用 POST');
    if (!sameOrigin(req)) throw new Refused(403, '不收别的网站发来的');
    if (!/^application\/json\b/.test(req.headers['content-type'] ?? '')) throw new Refused(415, '只收 JSON');
    if (Object.hasOwn(inside, name) && !auth.user(req)) throw new Refused(401, '要先登录');
    return job[1](req, res, await readBody(req, job[0]));
  }

  function answer(req, res, status, { json, cookie }) {
    let body = Buffer.from(JSON.stringify(json));
    const zip = body.length > 1500 && wantsZip(req);
    if (zip) body = gzipSync(body);
    res.writeHead(status, {
      'content-type': 'application/json; charset=utf-8',
      'content-length': body.length,
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      ...(zip && { 'content-encoding': 'gzip' }),
      ...(cookie && { 'set-cookie': cookie }),
      // 没读完的内容不要了：别让它接着传
      ...(status === 413 && { connection: 'close' }),
    });
    res.end(body);
  }

  const server = createServer(async (req, res) => {
    const path = req.url.split('?')[0];
    if (path === '/healthz') return res.writeHead(200, { 'content-type': 'text/plain' }).end('ok');
    if (path.startsWith('/api/')) {
      try {
        answer(req, res, 200, await api(req, res, path.slice(5)));
      } catch (e) {
        if (!(e instanceof Refused)) console.error(e);
        if (!res.headersSent) answer(req, res, e instanceof Refused ? e.status : 500, { json: { error: e instanceof Refused ? e.message : '服务器出错了' } });
      }
      return;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') return res.writeHead(405, { allow: 'GET, HEAD' }).end();
    const f = pages.get(path);
    if (!f) return res.writeHead(404, { ...SAFE, 'content-type': 'text/plain; charset=utf-8' }).end('没有这一页');
    if (req.headers['if-none-match'] === f.head.etag) return res.writeHead(304, { ...SAFE, ...f.head }).end();
    const zip = f.zip && wantsZip(req);
    const body = zip ? f.zip : f.body;
    res.writeHead(200, { ...SAFE, ...f.head, vary: 'accept-encoding', 'content-length': body.length, ...(zip && { 'content-encoding': 'gzip' }) });
    res.end(req.method === 'HEAD' ? undefined : body);
  });

  return {
    server,
    data,
    /** 网页文件在不在 */
    pages: pages.size > 0,
    close() {
      server.close();
      server.closeAllConnections();
      data.close();
    },
  };
}

if (import.meta.main) {
  const publicDir = process.env.PUBLIC_DIR ?? join(import.meta.dirname, '..', 'dist-web');
  const app = createApp({ dataDir: process.env.DATA_DIR ?? 'data', publicDir });
  if (!app.pages) console.warn(`${publicDir} 里没有网页，先跑 npm run build:web（桌面程序照样能同步）`);
  app.data.backup();
  app.server.listen(Number(process.env.PORT) || 8080, process.env.HOST, () => console.log(`LifeLine 开着，端口 ${app.server.address().port}`));
  for (const s of ['SIGTERM', 'SIGINT'])
    process.on(s, () => {
      app.close();
      process.exit(0);
    });
}
