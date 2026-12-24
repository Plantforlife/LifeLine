// 桌面版测试共用：用临时数据目录启动 exe，通过 WebView2 调试接口（CDP）操作界面。

import { spawn } from 'node:child_process';
import { rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';

export const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** 删掉自测用的临时文件夹。浏览器刚关，文件还会被占着一会儿，多试几次，不然跑一次漏几十 MB */
export function sweep(dir) {
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 25, retryDelay: 200 });
  } catch {
    /* 还占着就算了 */
  }
}

/**
 * 从 start 开始找一个现在能用的端口给 WebView2 调试接口。
 * 写死端口不稳：Windows 上有些端口会被系统组件占着（绑定时报 EACCES），重启以后还会变。
 */
export async function freePort(start) {
  for (let p = start; p < start + 200; p++) {
    const ok = await new Promise((res) => {
      const s = createServer();
      s.once('error', () => res(false));
      s.listen(p, '127.0.0.1', () => s.close(() => res(true)));
    });
    if (ok) return p;
  }
  throw new Error('找不到能用的调试端口');
}

/**
 * 启动 exe：数据写到 dataDir，打开 WebView2 调试端口。
 * WebView2 的配置目录（界面设置、localStorage）也放进 dataDir：
 * 不和正在用的那个 LifeLine 共用（共用时参数不同会起不来，也会改到正式的界面设置）。
 * 被别的窗口挡住时也照常画、照常计时：几个测试窗口可以一起开着并行跑。
 * 窗口默认开在屏幕外面、不抢焦点：用户在用电脑时跑测试也不打扰。要看着它跑就设 LIFELINE_TEST_WINDOW=show。
 */
export function launch(exe, dataDir, port, window = 'offscreen') {
  return spawn(exe, [], {
    env: {
      ...process.env,
      LIFELINE_DATA_DIR: dataDir,
      LIFELINE_TEST_WINDOW: process.env.LIFELINE_TEST_WINDOW ?? window,
      WEBVIEW2_USER_DATA_FOLDER: join(dataDir, 'webview'),
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port} --disable-features=CalculateNativeWinOcclusion --disable-backgrounding-occluded-windows --disable-renderer-backgrounding`,
    },
    stdio: 'ignore',
  });
}

/** 当作看过新手教程了（还没打开网页时存不了，不用管） */
export const TOURED = `try { if (!sessionStorage.getItem('qa.tour')) localStorage.setItem('lifeline.toured', '2'); } catch {}`;

/** 连上窗口里的页面，返回 send / evaluate */
export async function connect(port) {
  for (let i = 0; i < 300; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
      const page = list.find((t) => t.type === 'page');
      if (page) {
        const ws = new WebSocket(page.webSocketDebuggerUrl);
        await new Promise((res, rej) => {
          ws.onopen = res;
          ws.onerror = rej;
        });
        let id = 0;
        const pending = new Map();
        ws.onmessage = (m) => {
          const msg = JSON.parse(m.data);
          if (msg.id && pending.has(msg.id)) {
            pending.get(msg.id)(msg);
            pending.delete(msg.id);
          }
        };
        const send = (method, params = {}) =>
          new Promise((res) => {
            id += 1;
            pending.set(id, res);
            ws.send(JSON.stringify({ id, method, params }));
          });
        const evaluate = async (expression) => {
          const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
          if (r.result?.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails));
          return r.result?.result?.value;
        };
        // 都当作看过新手教程了：它铺满整个窗口。要看第一次打开的样子，先记 sessionStorage 的 qa.tour
        // 连上的时候可能还没打开网页：先 Page.enable，不然这一段不会跟着新页面跑
        await send('Page.enable');
        await send('Page.addScriptToEvaluateOnNewDocument', { source: TOURED });
        // 连上时网页多半已经打开，教程也出来了：记上，再重新打开一次。换好了 qaOld 才是 0，正在换时什么也问不到
        const late = await evaluate(`(() => { try { if (sessionStorage.getItem('qa.tour') || localStorage.getItem('lifeline.toured') === '2') return false; } catch { return false; } ${TOURED} window.qaOld = 1; location.reload(); return true; })()`);
        for (let n = 0; late && n < 200 && (await evaluate('window.qaOld ?? 0')) !== 0; n++) await wait(30);
        // 每个窗口都当成有焦点：并行开几个时，后台的那些也收得到聚焦、失焦（不按回车点别处就保存靠的是失焦）
        await send('Emulation.setFocusEmulationEnabled', { enabled: true });
        return { ws, send, evaluate };
      }
    } catch {
      /* 还没起来 */
    }
    await wait(100);
  }
  throw new Error('连不上 WebView2 调试接口');
}

export async function waitFor(cdp, expr, ms = 10000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (await cdp.evaluate(expr)) return true;
    await wait(200);
  }
  return false;
}
