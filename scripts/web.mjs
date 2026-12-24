// 自测用的网页版：现打一份示例数据版的包，在本机发出去。跑完关掉。

import { createReadStream, existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

const src = join(dirname(fileURLToPath(import.meta.url)), '..');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };

/** 打包到 dist。demo：一打开就是示例数据，存在 localStorage 里，不用登录 */
export const buildWeb = (dist, { demo = false } = {}) =>
  build({ configFile: join(src, 'web', 'vite.config.ts'), mode: demo ? 'demo' : 'production', logLevel: 'error', build: { outDir: dist, emptyOutDir: true } });

/** 发一个文件夹里的网页，返回地址和关掉它的办法 */
export async function serveWeb(dist) {
  const web = createServer((req, res) => {
    const file = join(dist, decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/\/$/, '/index.html'));
    if (!file.startsWith(dist) || !existsSync(file)) return res.writeHead(404).end();
    res.writeHead(200, { 'content-type': MIME[extname(file)] ?? 'application/octet-stream' });
    createReadStream(file).pipe(res);
  });
  await new Promise((r) => web.listen(0, '127.0.0.1', r));
  return {
    url: `http://127.0.0.1:${web.address().port}/`,
    close() {
      web.close();
      web.closeAllConnections();
    },
  };
}

/** 示例数据存在 localStorage 的哪里（src/persist/env.ts 的 DEMO_KEY） */
export const DEMO_KEY = 'lifeline.demo.nodes';
