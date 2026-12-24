// 网页什么时候开着：打开、切到后台、回到前台、又在别的窗口里打开。

import { create } from 'zustand';
import { isDemo } from '../persist/env';
import { repo } from '../persist/repo';
import { flushSaves, unsaved, useStore } from '../store/store';
import { halt, hands, push, resume, useSync, wake } from '../sync/session';
import { seedDemo } from './demo';

/** 同一台设备上又开了一个：两个窗口各存各的会互相盖掉，只让后开的那个用 */
export const useMoved = create<boolean>(() => false);

/** 能进去了：登录着，这台设备上也有整份数据了 */
export const useInside = (): boolean => useSync((s) => isDemo || (!!s.user && s.ready && s.phase !== 'login'));

const RELOADED = 'lifeline.reloaded';

/** 服务器换了新版，这一页还是旧的：存好重新打开。刚重开过还是旧的就算了，不来回转 */
async function renew() {
  const last = Number(sessionStorage.getItem(RELOADED));
  if (Date.now() - last < 60_000) return;
  sessionStorage.setItem(RELOADED, String(Date.now()));
  useStore.getState().saveDraft();
  await flushSaves();
  location.reload();
}

const LEFT = 'lifeline.unsaved';

/**
 * 页面要没了，还没写进数据库的先放进 localStorage，下次打开补上：Safari 关页面、刷新时不等数据库写完。
 * 页面没关、都写完了，就收掉
 */
function stash(): void {
  const left = unsaved();
  try {
    if (left.length) localStorage.setItem(LEFT, JSON.stringify(left));
    else localStorage.removeItem(LEFT);
  } catch {
    /* 太大了放不下 */
  }
  if (left.length) void flushSaves().then(stash);
}

/** 上次没来得及写完的补上。其实写完了的再写一遍，也是一样的 */
async function unstash(): Promise<void> {
  const left = localStorage.getItem(LEFT);
  if (!left) return;
  for (const { changes, ts } of JSON.parse(left) as ReturnType<typeof unsaved>) await repo.apply(changes, ts);
  localStorage.removeItem(LEFT);
}

async function live(): Promise<void> {
  hands.hidden = () => document.hidden;

  const tabs = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('lifeline');
  tabs?.addEventListener('message', () => {
    useStore.getState().saveDraft();
    halt();
    useMoved.setState(true, true);
  });
  tabs?.postMessage('open');

  const away = () => {
    useStore.getState().saveDraft();
    stash();
    void push(4000);
  };
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) away();
    else if (useMoved.getState()) location.reload();
    else wake();
  });
  addEventListener('pagehide', away);
  addEventListener('pageshow', (e) => e.persisted && wake());
  addEventListener('online', wake);
  useSync.subscribe((s, p) => {
    if (s.phase === 'old' && p.phase !== 'old') void renew();
  });

  await unstash().catch(() => {});
  await useStore.getState().load();
  await resume();
}

/** 示例数据：没有就编一份 */
async function demo(): Promise<void> {
  // 存不下（无痕浏览）：LocalRepo 会用一小份自带的
  await seedDemo().catch(() => {});
  await useStore.getState().load();
}

/** 读出这台设备上的数据，登录过就接着同步 */
export function open(): void {
  (isDemo ? demo() : live()).catch((e) => useStore.getState().setLoadError(e instanceof Error ? e.message : String(e)));
}
