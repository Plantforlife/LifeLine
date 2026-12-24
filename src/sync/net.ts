// 和服务器说话。网页问的就是它自己来的那个地址，登录状态在 cookie 里，脚本读不到；
// 桌面版由 Rust 去问，令牌存在本机、不交给页面。

import { invoke } from '@tauri-apps/api/core';
import { isTauri } from '../persist/env';
import * as idb from '../persist/idb';
import { NetError, type Net } from './engine';

const AWAY = '连不上服务器';

/** 服务器的回答。没办成的，error 里写着为什么 */
function unpack<T>(status: number, text: string): T {
  let v: { error?: unknown } | null = null;
  try {
    v = JSON.parse(text);
  } catch {
    /* 不是我们的服务器回的 */
  }
  if (status === 200 && v) return v as T;
  // 中间的反向代理还在，后面的服务器没开
  if (status >= 502 && status <= 504) throw new NetError(0, AWAY);
  throw new NetError(status, typeof v?.error === 'string' ? v.error : `服务器的回答看不懂（${status}）`);
}

/** 等不及了、不要了：不再等它 */
function untilCut<T>(job: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return job;
  return new Promise((res, rej) => {
    const cut = () => rej(new NetError(0, AWAY));
    if (signal.aborted) return cut();
    signal.addEventListener('abort', cut, { once: true });
    job.then(res, rej).finally(() => signal.removeEventListener('abort', cut));
  });
}

async function web<T>(path: string, body: object | null, secs: number, signal?: AbortSignal): Promise<T> {
  const ctl = new AbortController();
  const cut = () => ctl.abort();
  const timer = setTimeout(cut, secs * 1000);
  signal?.addEventListener('abort', cut);
  if (signal?.aborted) cut();
  try {
    const text = body && JSON.stringify(body);
    const r = await fetch(`api/${path}`, {
      method: text ? 'POST' : 'GET',
      headers: text ? { 'content-type': 'application/json' } : undefined,
      body: text,
      cache: 'no-store',
      signal: ctl.signal,
      // 切到后台的那一下才送的：页面停了也让它送完（浏览器只肯替小的这么做）
      keepalive: !!text && document.hidden && text.length < 20_000,
    });
    return unpack<T>(r.status, await r.text());
  } catch (e) {
    throw e instanceof NetError ? e : new NetError(0, AWAY);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', cut);
  }
}

/** Rust 那边的错都是一句话 */
async function native<T>(command: string, args: Record<string, unknown> = {}): Promise<T> {
  try {
    return await invoke<T>(command, args);
  } catch (e) {
    throw new NetError(0, typeof e === 'string' ? e : AWAY);
  }
}

interface Raw {
  status: number;
  body: string;
}

export const net: Net = {
  call: isTauri
    ? async <T>(path: string, body: object, secs: number, signal?: AbortSignal) => {
        const r = await untilCut(native<Raw>('sync_call', { path, body: JSON.stringify(body), secs }), signal);
        return unpack<T>(r.status, r.body);
      }
    : web,
};

export interface Look {
  /** 整理过的地址 */
  server: string;
  /** 那边有没有账号：没有就是第一次用，先建一个 */
  registered: boolean;
  /** 登录着的是谁 */
  user: string | null;
}

export interface Entry {
  server: string;
  name: string;
  password: string;
  /** 建账号，不是登录 */
  create: boolean;
}

/** 登录、退出。网页不用填地址 */
export interface Door {
  /** 这台设备上记着的，不用连服务器 */
  saved(): Promise<{ user: string | null; server: string }>;
  look(server: string): Promise<Look>;
  /** 返回用户名 */
  enter(a: Entry): Promise<string>;
  leave(): Promise<void>;
}

const phone: Door = {
  saved: async () => ({ user: await idb.getUser(), server: '' }),
  async look() {
    const { registered, user } = await web<Look>('me', null, 10);
    // 登录还有效，本机记的却没了（浏览器清过数据）：接着用
    if (user) await idb.setUser(user);
    return { server: '', registered, user };
  },
  async enter({ name, password, create }) {
    const { user } = await web<{ user: string }>(create ? 'register' : 'login', { name, password }, 20);
    await idb.setUser(user);
    return user;
  },
  async leave() {
    // 登录状态在 cookie 里，只有服务器能清：连不上就先不退
    await web('logout', {}, 10);
    await idb.wipe();
  },
};

const desktop: Door = {
  saved: () => native('sync_account'),
  async look(server) {
    const r = await native<Raw & { server: string }>('sync_look', { server });
    const { app, registered } = unpack<Look & { app?: string }>(r.status, r.body);
    if (app !== 'lifeline') throw new NetError(r.status, '这个地址上不是 LifeLine 的服务器');
    return { server: r.server, registered, user: null };
  },
  async enter({ server, name, password, create }) {
    const r = await native<Raw>('sync_enter', { server, name, password, create });
    return unpack<{ user: string }>(r.status, r.body).user;
  },
  leave: () => native('sync_leave'),
};

export const door = isTauri ? desktop : phone;

/** 改密码。别的设备都要重新登录 */
export const changePassword = (old: string, password: string): Promise<object> => net.call('password', { old, password }, 20);
