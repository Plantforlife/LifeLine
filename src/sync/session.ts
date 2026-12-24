// 登录和同步的状态，界面看它；引擎要界面帮的忙也在这里接上。手机、电脑共用。

import { create } from 'zustand';
import { normalize, repo } from '../persist/repo';
import { refs } from '../store/refs';
import { flushSaves, ownNodes, queued, useStore } from '../store/store';
import { hear } from './clock';
import { createEngine, type Device, type Engine, type SyncState } from './engine';
import { door, net, type Entry } from './net';

export interface Session extends Omit<SyncState, 'phase'> {
  phase: Exclude<SyncState['phase'], 'busy'>;
  /** 正在对，而且过了一会儿还没对完：一眨眼就好的不用说 */
  slow: boolean;
  /** 登录着的是谁。undefined：还没看；null：没登录 */
  user: string | null | undefined;
  /** 桌面版：服务器的地址 */
  server: string;
  /** 完整地对过一次：这台设备上有整份数据了 */
  ready: boolean;
}

export const useSync = create<Session>(() => ({ phase: 'off', at: null, waiting: false, error: null, slow: false, user: undefined, server: '', ready: false }));
const set = useSync.setState;

/** 手机、电脑不一样的地方，各自填 */
export const hands = {
  /** 手指、鼠标正按着，或者还在滑 */
  busy: () => false,
  /** 切到后台了 */
  hidden: () => false,
};

/** 手上的东西放下来再换。一直不放也得收，不等了 */
const CALM = 8000;
const SLOW = 1000;
let slow: ReturnType<typeof setTimeout> | undefined;

const st = useStore.getState;
const dev: Device = {
  nodes: () => ownNodes(),
  queued,
  hear,
  take: (changes) => st().takeRemote(changes),
  mend: (changes) => st().mend(changes),
  clean: normalize,
  async calm() {
    for (const end = Date.now() + CALM; hands.busy() && Date.now() < end; ) await new Promise((r) => setTimeout(r, 60));
  },
  hidden: () => hands.hidden(),
  // 看存下来的正文：打了字还没存的，送出去也是空的
  blank: () => {
    const { freshId, nodes, mine } = st();
    return !mine && freshId && !nodes[freshId]?.title.trim() ? freshId : null;
  },
  report({ phase, ...rest }) {
    if (!phase) return set(rest);
    clearTimeout(slow);
    if (phase === 'busy') slow = setTimeout(() => set({ slow: true }), SLOW);
    else set({ ...rest, phase, slow: false, ...(phase === 'ok' && { ready: true }) });
  },
};

/** 同步得怎么样，一句话 */
export function syncText({ phase, slow, error }: Session): string {
  if (slow) return '正在同步…';
  if (phase === 'ok') return '已同步';
  if (phase === 'away') return '连不上，改的先存在这里';
  if (phase === 'login') return '要重新登录';
  if (phase === 'old') return '服务器更新了，要换新版';
  return phase === 'bad' ? (error ?? '出错了') : '正在连…';
}

/** 同步不对了，要自己动手的才说（连不上不算，它会自己再试） */
export const useTrouble = (): string | null => useSync((s) => (s.phase === 'login' || s.phase === 'old' || s.phase === 'bad' ? syncText(s) : null));

/** 填的有什么不对；null：可以交了。twice 是 null：登录，不是建账号 */
export function wrongEntry(name: string, password: string, twice: string | null): string | null {
  if (!name) return '还没填用户名';
  if (!password) return '还没填密码';
  if (twice === null) return null;
  return password.length < 8 ? '密码至少 8 位' : password !== twice ? '两次填的密码不一样' : null;
}

export const wrongPassword = (old: string, next: string): string | null => (!old ? '先填现在的密码' : next.length < 8 ? '新密码至少 8 位' : null);

/** 这个地址没加密，而且不是就在这台机器上：密码会明着走一段路 */
export const unsafe = (url: string): boolean => /^http:\/\/(?!(localhost|127\.0\.0\.1)([:/]|$))/i.test(url);

let engine: Engine | null = null;

async function begin(): Promise<boolean> {
  if (!repo.sync) return false;
  engine ??= createEngine(repo.sync, net, dev);
  refs.edited = engine.edited;
  // 头一回把两边合在一起：先把这台电脑上原来的单独留一份（只留一次，不参与自动清理）。留不下就先不合
  if (!useSync.getState().ready) {
    try {
      await queued(() => repo.backupBefore('sync'));
    } catch (e) {
      set({ phase: 'bad', slow: false, error: `同步前备份失败：${e instanceof Error ? e.message : String(e)}` });
      return false;
    }
    // 备份的时候又退出登录了
    if (!useSync.getState().user) return false;
  }
  return engine.start();
}

/** 打开程序，本机的数据读好以后：登录过就接着对 */
export async function resume(): Promise<void> {
  if (!repo.sync) return;
  const [{ user, server }, pos] = await Promise.all([door.saved(), repo.sync.pos()]);
  set({ user, server, ready: pos.epoch !== null });
  if (user) void begin();
}

/** 看看那边有没有账号。登录还有效的话就直接进去了 */
export async function look(server = ''): Promise<{ server: string; registered: boolean }> {
  const r = await door.look(server);
  if (r.user) {
    set({ user: r.user });
    void begin();
  }
  return r;
}

export async function enter(a: Entry): Promise<void> {
  const user = await door.enter(a);
  set({ user, server: a.server, phase: 'off', error: null });
  void begin();
}

/** 退出登录：没送完的先送完。连不上、退不了就抛错，照旧登录着 */
export async function leave(): Promise<void> {
  st().saveDraft();
  await push(4000);
  engine?.stop();
  refs.edited = null;
  try {
    await door.leave();
  } catch (e) {
    void begin();
    throw e;
  }
  set({ user: null, phase: 'off', waiting: false, error: null, slow: false });
}

/** 有没送出去的就现在送，最多等这么久 */
export async function push(ms: number): Promise<void> {
  const { phase, waiting } = useSync.getState();
  if (!engine || !waiting || phase === 'away') return;
  await Promise.race([flushSaves(), new Promise((r) => setTimeout(r, ms))]);
  await engine.flush(ms);
}

/** 回到前台、连上网了 */
export const wake = () => engine?.wake();
/** 不对了（手机上：在另一个窗口里打开了） */
export const halt = () => engine?.stop();
/** 出错以后点一下重来 */
export const retry = () => void begin();
