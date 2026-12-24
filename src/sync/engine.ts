// 和服务器对数据：本机改了就送，别处改了就收。
// 没送出去的改动记在本机，断网、关掉程序都丢不了，连上了接着送。服务器不通时一切照常用。

import type { SyncPos, SyncStore } from '../persist/repo';
import type { Change, LNode, NodeMap } from '../model/types';
import { SCHEMA } from '../model/types';
import { batches, mergeDocs, pushAll, tidy, Touched, type Doc, type Push } from './merge';

export class NetError extends Error {
  /** status 是 0：没连上 */
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export interface Net {
  /** 问服务器一件事，最多等 secs 秒。连不上、没登录、服务器不收，都抛 NetError */
  call<T>(path: string, body: object, secs: number, signal?: AbortSignal): Promise<T>;
}

export interface SyncState {
  /** off 没登录；busy 正在对；ok 对好了；away 连不上；login 要重新登录；old 要先更新程序；bad 出错了 */
  phase: 'off' | 'busy' | 'ok' | 'away' | 'login' | 'old' | 'bad';
  /** 上次对好是什么时候 */
  at: number | null;
  /** 本机还有没送出去的 */
  waiting: boolean;
  error: string | null;
}

/** 引擎要界面那边帮的忙 */
export interface Device {
  nodes(): NodeMap;
  /** 排在前面的保存后面，读写一次本机的数据 */
  queued<T>(job: () => Promise<T>): Promise<T>;
  /** 见过这么晚的改动：以后本机改的都要比它晚 */
  hear(ts: number): void;
  /** 换上别处改的 */
  take(changes: Change[]): void;
  /** 理顺父子、日期：当成本机的改动存下来 */
  mend(changes: Change[]): void;
  clean(raw: { id: string }): LNode;
  /** 等手指、鼠标松开：正拖着的东西别换掉 */
  calm(): Promise<void>;
  /** 现在看不见（手机切到后台）：先别等着听新消息 */
  hidden(): boolean;
  /** 刚新建、还空着在写的那一条：先扣着不送，免得别的设备上冒出一张空卡片 */
  blank(): string | null;
  report(s: Partial<SyncState>): void;
}

type Answer = SyncPos & { reset?: undefined; count: number; nodes: Doc[] };
type Reply = Answer | { reset: true };

/** 改了以后等这么久再送：连着改的并成一次 */
const SOON = 400;
/** 没成的话，隔多久再试：看断了多久。刚断的勤一点，断久了慢下来。不看试过几回：断着的时候每改一笔也会试一回 */
const RETRY = { least: 1500, most: 60_000 };
const SYNC_SECS = 40;
/** 挂着等新消息：服务器最多挂 25 秒，再多等一会儿还没回来就是断了 */
const WAIT_SECS = 40;

export function createEngine(store: SyncStore, net: Net, dev: Device) {
  let on = false;
  /** 开始、停下过几次：停下以后，之前还在等的都不算了 */
  let life = 0;
  let pos: SyncPos = { epoch: null, rev: 0, clock: 0 };
  /** 正在对的这一轮；对完才有下一轮 */
  let busy: Promise<boolean> | null = null;
  /** 这一轮对完马上再来一轮 */
  let again = false;
  /** 下一轮整份都送一遍 */
  let whole = false;
  /** 条数对不上时，把服务器上的整份拿来比：每次打开最多比一次 */
  let compare: 'no' | 'next' | 'done' = 'no';
  /** 收到了、界面上也换了，却没写进本机的那一次 */
  let debt: { to: SyncPos; mark: number; ids: string[] } | null = null;
  /** 从上次读「还没送的」到现在，本机又改了哪些 */
  let touched: Touched | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** 从什么时候开始连不上的 */
  let since: number | null = null;
  let listening = false;
  let ctl = new AbortController();

  function later(ms: number) {
    clearTimeout(timer);
    timer = setTimeout(() => void run(), ms);
  }

  /** 上次没写进本机的先补上：写不进去就不往下走，不然存着的和看到的越差越远。前后一样：只是补写，不算改动 */
  async function repay({ to, mark, ids }: NonNullable<typeof debt>) {
    const nodes = dev.nodes();
    const left = ids.map((id) => ({ id, before: nodes[id] ?? null, after: nodes[id] ?? null }));
    await dev.queued(() => store.settle(to, mark, left));
    pos = to;
    debt = null;
  }

  /** 送出去，拿回 from 以后的（null：整份）。服务器那份换过了（比如从备份恢复）返回 null */
  async function ask(out: Push[], from: SyncPos | null): Promise<Answer | null> {
    const list = batches(out);
    const last = list.pop() as Push[];
    const send = (changes: Push[], more: boolean) =>
      net.call<Reply>('sync', { schema: SCHEMA, epoch: from?.epoch ?? null, since: from?.rev ?? 0, changes, more }, SYNC_SECS, ctl.signal);
    // 前几批只送不收，最后一次性收下：收早了，还没送的会被服务器上旧的盖掉
    for (const changes of list) if ((await send(changes, true)).reset) return null;
    const r = await send(last, false);
    return r.reset ? null : r;
  }

  /** 收下：换到界面上，写进本机 */
  async function absorb({ epoch, rev, clock, nodes }: Answer, mark: number, mine: Touched) {
    await dev.calm();
    if (!on) throw new Error('停下了');
    // 从这里到排进队列都不停：界面上换的和存下来的是同一份
    const to = { epoch, rev, clock };
    const changes = mergeDocs(dev.nodes(), nodes, mine, dev.clean);
    const saved = dev.queued(() => store.settle(to, mark, changes));
    dev.hear(clock);
    dev.take(changes);
    dev.mend(tidy(dev.nodes(), Date.now()));
    try {
      await saved;
    } catch (e) {
      debt = { to, mark, ids: changes.map((c) => c.id) };
      throw e;
    }
    pos = to;
  }

  /** 送一轮、收一轮 */
  async function round() {
    if (debt) await repay(debt);
    const all = whole || pos.epoch === null;
    const check = compare === 'next';
    const mine = new Touched();
    touched = mine;
    let hold: string | null = null;
    const { mark, out } = await dev.queued(() => store.outbox(all, (hold = dev.blank())));
    const r = await ask(out, all || check ? null : pos);
    if (!r) {
      whole = true;
      again = true;
      return;
    }
    await absorb(r, mark, mine);
    whole = false;
    if (check) {
      compare = 'done';
      // 服务器上没有、本机却有的：单独问一次，是在别处删掉了，还是从来没送到过
      const known = new Set(r.nodes.map((d) => d.id));
      const extra = Object.values(dev.nodes()).filter((n) => !known.has(n.id) && !mine.get(n.id) && n.id !== hold);
      const answer = extra.length ? await ask(pushAll(extra, []), pos) : null;
      if (answer) await absorb(answer, 0, mine);
    } else if (compare === 'no' && !hold && !mine.size && r.count !== Object.keys(dev.nodes()).length) {
      compare = 'next';
      again = true;
    }
    if (mine.size) again = true;
  }

  function fail(e: unknown) {
    const status = e instanceof NetError ? e.status : -1;
    const error = e instanceof Error ? e.message : String(e);
    if (status === 401 || status === 426) {
      stop();
      dev.report({ phase: status === 401 ? 'login' : 'old', error });
      return;
    }
    dev.report({ phase: status === 0 ? 'away' : 'bad', error });
    const now = Date.now();
    since ??= now;
    later(Math.min(RETRY.most, Math.max(RETRY.least, (now - since) / 2)));
  }

  /** 对到没有新的为止。返回成没成 */
  function run(): Promise<boolean> {
    if (!on) return Promise.resolve(false);
    if (busy) {
      again = true;
      return busy;
    }
    clearTimeout(timer);
    dev.report({ phase: 'busy' });
    busy = (async () => {
      for (;;) {
        again = false;
        const { signal } = ctl;
        try {
          await round();
        } catch (e) {
          if (!on) return false;
          // 是自己打断的（刚切回来，不等那个断掉的了）：马上重来
          if (signal.aborted) continue;
          fail(e);
          return false;
        }
        if (!on) return false;
        if (!again) break;
      }
      since = null;
      dev.report({ phase: 'ok', at: Date.now(), waiting: false, error: null });
      return true;
    })().finally(() => {
      busy = null;
      touched = null;
      // 刚对完的那一下又改了：别漏掉
      if (on && again) later(0);
    });
    void busy.then((ok) => {
      if (ok) void listen();
    });
    return busy;
  }

  /** 对好以后一直挂着听：别的设备一改，马上就来拿 */
  async function listen() {
    if (listening) return;
    listening = true;
    while (on && !dev.hidden()) {
      const { signal } = ctl;
      try {
        const r = await net.call<SyncPos>('wait', { epoch: pos.epoch, rev: pos.rev }, WAIT_SECS, signal);
        // 自己刚送的也会叫一声：等它对完再看
        if (busy && !(await busy)) break;
        if ((r.rev !== pos.rev || r.epoch !== pos.epoch) && !(await run())) break;
      } catch (e) {
        if (signal.aborted) continue;
        if (on && !busy) fail(e);
        break;
      }
    }
    listening = false;
  }

  /** 打断现在等着的：在后台待久了，之前的连接多半已经断了，别干等 */
  function cut() {
    const old = ctl;
    ctl = new AbortController();
    old.abort();
  }

  function stop() {
    on = false;
    life += 1;
    clearTimeout(timer);
    cut();
  }

  return {
    /** 开始对。返回第一轮成没成 */
    async start(): Promise<boolean> {
      if (on) return run();
      const mine = ++life;
      const at = await store.pos();
      if (mine !== life) return false;
      pos = at;
      on = true;
      since = null;
      return run();
    },
    stop,
    /** 本机改了东西 */
    edited(changes: Change[]) {
      touched?.add(changes);
      dev.report({ waiting: true });
      if (!on) return;
      if (busy) again = true;
      else later(SOON);
    },
    /** 回到前台、连上网了：马上对一次，没成也从头勤着试 */
    wake() {
      if (!on) return;
      since = null;
      cut();
      void run();
    },
    /** 现在就送，最多等这么久（关窗口、切到后台、退出登录之前） */
    async flush(ms: number): Promise<boolean> {
      if (!on) return false;
      return Promise.race([run(), new Promise<boolean>((res) => setTimeout(() => res(false), ms))]);
    },
  };
}

export type Engine = ReturnType<typeof createEngine>;
