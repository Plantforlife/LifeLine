// 几台设备和一台服务器，真的引擎、真的服务端数据层，网络和时间是假的。

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { scratch } from '../../server/scratch.mjs';
import { addDays } from '../lib/dates';
import { ruleFromPreset } from '../lib/recur';
import * as A from '../model/actions';
import { resolveStatus } from '../model/recurrence';
import { kids, rootOf, subtree } from '../model/tree';
import type { Change, LNode, NodeMap } from '../model/types';
import { normalize, type SyncPos, type SyncStore } from '../persist/repo';
import { map, n, TODAY } from '../test/helpers';
import { createClock } from './clock';
import { createEngine, NetError, type Device, type Engine, type Net, type SyncState } from './engine';
import { batches, foldOps, opOf, pushAll, type Op } from './merge';
import { unsafe, wrongEntry, wrongPassword } from './session';

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const sleep = (ms: number) => new Promise<void>((res) => setTimeout(res, ms));
/** 一段时间里会发生的事都让它发生 */
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);

function dice(seed: number) {
  let s = seed;
  return (max: number) => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * max);
  };
}

/** 哪几条的哪些属性不一样 */
function diff(a: NodeMap, b: NodeMap): string[] {
  const out: string[] = [];
  for (const id of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (!a[id] || !b[id]) out.push(`${id}：${a[id] ? '多出来的' : '没有'}`);
    else for (const k of Object.keys(b[id]) as (keyof LNode)[]) if (JSON.stringify(a[id][k]) !== JSON.stringify(b[id][k])) out.push(`${id}.${k}：${JSON.stringify(a[id][k])}，应该是 ${JSON.stringify(b[id][k])}`);
  }
  return out;
}

class World {
  host = scratch();
  boxes: Box[] = [];
  /** 每个字段的每次改动（写进了本机的才算） */
  wrote: { id: string; ts: number; after: LNode | null; fields: string[] }[] = [];
  constructor(readonly rnd = dice(1)) {}
  get data() {
    return this.host.data;
  }

  box(nodes: LNode[] = [], opt: { skew?: number; desktop?: boolean } = {}): Box {
    const b = new Box(this, nodes, opt);
    this.boxes.push(b);
    return b;
  }
  /** 都连上网，等到谁都没有新的了 */
  async settle(): Promise<void> {
    for (const b of this.boxes) Object.assign(b, { online: true, loss: 0, stuck: false });
    for (let i = 0; i < 200; i++) {
      await pass(3000);
      const { rev, epoch } = this.data.at();
      const same = this.boxes.every((b) => b.state.phase === 'ok' && !b.state.waiting && b.saved.rev === rev && b.saved.epoch === epoch);
      if (same) return;
    }
    throw new Error('一直没对完：' + JSON.stringify(this.boxes.map((b) => [b.state, b.saved, this.data.at()])));
  }
  server(): NodeMap {
    const r = this.data.sync({ epoch: null, since: 0, schema: 9, changes: [] }) as { nodes: { id: string; n: object }[] };
    return map(...r.nodes.map((d) => normalize({ ...d.n, id: d.id })));
  }
  /** 每台设备、每台存着的、服务器上的，都一模一样；父子关系也都理顺了 */
  agree(): NodeMap {
    const want = this.server();
    for (const [i, b] of this.boxes.entries()) {
      expect(diff(b.map, want), `第 ${i} 台看到的和服务器不一样`).toEqual([]);
      expect(diff(map(...b.disk.values()), want), `第 ${i} 台存着的和服务器不一样`).toEqual([]);
    }
    for (const x of Object.values(want)) {
      expect(subtree(want, rootOf(want, x.id).id)).toContain(want[x.id]);
      expect(x.date).toBe(rootOf(want, x.id).date);
    }
    return want;
  }
  end() {
    for (const b of this.boxes) b.engine.stop();
    this.host.end();
  }
}

/** 一台设备。desktop：修改记录一直留着（电脑）；不是的话，送到了就删（手机） */
class Box implements Device {
  map: NodeMap = {};
  disk = new Map<string, LNode>();
  log: { seq: number; ts: number; c: Change; remote: boolean }[] = [];
  seq = 0;
  sent = 0;
  saved: SyncPos = { epoch: null, rev: 0, clock: 0 };
  undoStack: Change[][] = [];
  state: SyncState = { phase: 'off', at: null, waiting: false, error: null };
  online = true;
  loss = 0;
  /** 写不进本机 */
  stuck = false;
  slow = 0;
  life = 0;
  chain: Promise<unknown> = Promise.resolve();
  clock = createClock();
  engine: Engine;
  readonly desktop: boolean;
  readonly skew: number;

  constructor(
    readonly world: World,
    nodes: LNode[],
    { skew = 0, desktop = false }: { skew?: number; desktop?: boolean },
  ) {
    this.desktop = desktop;
    this.skew = skew;
    for (const x of nodes) this.disk.set(x.id, x);
    this.engine = this.boot();
  }
  /** 打开程序：从存着的读 */
  boot(): Engine {
    this.life += 1;
    this.chain = Promise.resolve();
    this.map = map(...this.disk.values());
    this.undoStack = [];
    this.clock = createClock(() => Date.now() + this.skew);
    this.clock.hear(this.saved.clock);
    this.engine = createEngine(this.store, this.net, this);
    return this.engine;
  }
  /** 程序突然没了：还没写完的也没了 */
  crash() {
    this.engine.stop();
    void this.boot().start();
  }

  store: SyncStore = {
    pos: async () => this.saved,
    outbox: async (all, hold) => {
      const cut = hold ? this.log.findIndex((o) => o.seq > this.sent && !o.remote && o.c.id === hold) : -1;
      const log = cut < 0 ? this.log : this.log.slice(0, cut);
      const todo = log.filter((o) => all || (o.seq > this.sent && !o.remote));
      const ops = todo.map((o) => opOf(o.c, o.ts)).filter((o): o is Op => !!o);
      const mark = log[log.length - 1]?.seq ?? this.sent;
      return clone({ mark, out: all ? pushAll([...this.disk.values()].filter((n) => n.id !== hold), ops) : foldOps(ops, (id) => this.disk.get(id)) });
    },
    settle: async (pos, mark, changes) => {
      if (this.stuck) throw new Error('写不进去');
      this.write(changes);
      if (this.desktop) for (const c of changes) if (c.before !== c.after) this.log.push({ seq: ++this.seq, ts: c.after?.updatedAt ?? Date.now(), c: clone(c), remote: true });
      else this.log = this.log.filter((o) => o.seq > mark);
      this.sent = Math.max(this.sent, mark);
      this.saved = pos;
    },
  };
  write(changes: Change[]) {
    for (const c of changes) {
      if (c.after) this.disk.set(c.id, clone(c.after));
      else this.disk.delete(c.id);
    }
  }

  net: Net = {
    call: async <T>(path: string, body: object, _secs: number, signal?: AbortSignal): Promise<T> => {
      await this.wire(signal);
      const r = path === 'wait' ? await this.hold(body as SyncPos, signal) : this.world.data.sync(clone(body));
      await this.wire(signal);
      return clone(r) as T;
    },
  };
  async wire(signal?: AbortSignal) {
    await sleep(this.world.rnd(150));
    if (signal?.aborted || !this.online || this.world.rnd(100) < this.loss) throw new NetError(0, '没连上');
  }
  hold({ epoch, rev }: SyncPos, signal?: AbortSignal) {
    const { data } = this.world;
    const now = data.at();
    if (now.rev !== rev || now.epoch !== epoch) return now;
    return new Promise((res) => {
      const end = () => {
        off();
        clearTimeout(t);
        res(data.at());
      };
      const off = data.onChange(end);
      const t = setTimeout(end, 25_000);
      signal?.addEventListener('abort', end);
    });
  }

  nodes = () => this.map;
  hear = (ts: number) => this.clock.hear(ts);
  clean = normalize;
  calm = () => sleep(this.world.rnd(100));
  hidden = () => false;
  blank = (): string | null => null;
  report = (s: Partial<SyncState>) => void Object.assign(this.state, s);
  queued = <T>(job: () => Promise<T>): Promise<T> => {
    const { life } = this;
    // 写得有快有慢；程序突然没了，还没写的就没了
    const dead = new Promise<never>(() => {});
    const done = this.chain.then(async () => {
      if (this.slow) await sleep(this.world.rnd(this.slow));
      return life === this.life ? job() : dead;
    });
    this.chain = done.catch(() => {});
    return done;
  };
  take = (changes: Change[]) => {
    this.map = A.applyChanges(this.map, changes);
  };
  mend = (changes: Change[]) => {
    if (!changes.length) return;
    this.map = A.applyChanges(this.map, changes);
    this.persist(changes);
  };
  persist(changes: Change[]) {
    const ts = this.clock.tick();
    void this.queued(async () => {
      this.write(changes);
      for (const c of changes) {
        this.log.push({ seq: ++this.seq, ts, c: clone(c), remote: false });
        const op = opOf(c, ts);
        if (op) this.world.wrote.push({ id: c.id, ts, after: c.after, fields: op.fields });
      }
    });
    this.engine.edited(changes);
  }
  dispatch(changes: Change[]) {
    if (!changes.length) return;
    this.map = A.applyChanges(this.map, changes);
    this.undoStack.push(changes);
    this.persist(changes);
  }
  undo(): boolean {
    const last = this.undoStack.pop();
    if (!last) return false;
    const back = A.rebase(this.map, A.invert(last));
    if (!back.length) return false;
    this.map = A.applyChanges(this.map, back);
    this.persist(back);
    return true;
  }

  // 几个常用的动作
  add(id: string, p: Partial<LNode> = {}) {
    this.dispatch(A.createChanges(n(id, { createdAt: Date.now(), updatedAt: Date.now(), ...p })));
  }
  set(id: string, p: Partial<LNode>) {
    this.dispatch(A.updateChanges(this.map, id, p));
  }
  del(id: string) {
    this.dispatch(A.deleteChanges(this.map, [id]));
  }
  done(id: string, answers = {}) {
    const r = resolveStatus(this.map, [id], 'done', answers, TODAY);
    if ('changes' in r) this.dispatch(r.changes);
  }
}

let world: World;
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(`${TODAY}T10:00:00`));
  world = new World();
});
afterEach(() => {
  world.end();
  vi.useRealTimers();
});

/** 两台设备，一开始有同样的几条，都对好了 */
async function pair(...nodes: LNode[]): Promise<[Box, Box]> {
  const pc = world.box(nodes, { desktop: true });
  void pc.engine.start();
  await world.settle();
  const phone = world.box();
  void phone.engine.start();
  await world.settle();
  return [pc, phone];
}

describe('两台设备', () => {
  it('电脑上有的，手机登录就看到；一边改，另一边一会儿就有', async () => {
    const [pc, phone] = await pair(n('a', { title: '买牛奶' }));
    expect(phone.map.a.title).toBe('买牛奶');
    phone.set('a', { title: '买牛奶和面包' });
    await pass(1500);
    expect(pc.map.a.title).toBe('买牛奶和面包');
    pc.add('b');
    await pass(1500);
    expect(phone.map.b).toEqual(pc.map.b);
    world.agree();
  });

  it('断着网各改各的：不同的属性都留下，同一个属性后改的算数', async () => {
    const [pc, phone] = await pair(n('a', { title: '原来的' }));
    pc.online = phone.online = false;
    pc.set('a', { title: '电脑改的', color: 'red' });
    await pass(1000);
    phone.set('a', { title: '手机改的', tags: ['出门'] });
    await world.settle();
    expect(world.agree().a).toMatchObject({ title: '手机改的', color: 'red', tags: ['出门'] });
  });

  it('先改的晚连上，也盖不掉后改的', async () => {
    const [pc, phone] = await pair(n('a'));
    pc.online = false;
    pc.set('a', { title: '早' });
    await pass(5000);
    phone.set('a', { title: '晚' });
    await pass(60_000);
    await world.settle();
    expect(world.agree().a.title).toBe('晚');
  });

  it('一边删掉，另一边后来改过正文：留着；只是挪过：还是删掉', async () => {
    const [pc, phone] = await pair(n('a'), n('b'));
    pc.online = phone.online = false;
    pc.del('a');
    pc.del('b');
    await pass(1000);
    phone.set('a', { title: '还要用' });
    phone.dispatch(A.dateChanges(phone.map, 'b', addDays(TODAY, 3)));
    await world.settle();
    const all = world.agree();
    expect(all.a.title).toBe('还要用');
    expect(all.b).toBeUndefined();
  });

  it('一边删掉父节点，另一边正往里加子项：加的那条留下', async () => {
    const [pc, phone] = await pair(n('p'), n('k', { parentId: 'p' }));
    pc.online = phone.online = false;
    pc.del('p');
    phone.add('new', { parentId: 'p', title: '新加的' });
    await world.settle();
    expect(Object.keys(world.agree())).toEqual(['new']);
  });

  it('互相放进对方里面：断开一个，不会绕成一圈消失', async () => {
    const [pc, phone] = await pair(n('a'), n('b'), n('c', { parentId: 'b' }));
    pc.online = phone.online = false;
    pc.dispatch(A.nestChanges(pc.map, ['a'], 'c'));
    phone.dispatch(A.nestChanges(phone.map, ['b'], 'a'));
    await world.settle();
    const all = world.agree();
    expect(Object.keys(all).sort()).toEqual(['a', 'b', 'c']);
    expect(Object.values(all).filter((x) => !x.parentId)).toHaveLength(1);
  });

  it('一边把父节点挪到别的日子，另一边正往里加子项：子项跟过去', async () => {
    const [pc, phone] = await pair(n('p'));
    pc.online = phone.online = false;
    pc.dispatch(A.dateChanges(pc.map, 'p', addDays(TODAY, 4)));
    phone.add('k', { parentId: 'p' });
    await world.settle();
    expect(world.agree().k.date).toBe(addDays(TODAY, 4));
  });

  it('重复的事两边各勾了一次：下一次只有一条，子项也不会变两份', async () => {
    const [pc, phone] = await pair(n('a', { repeat: ruleFromPreset('daily', TODAY) }), n('k', { parentId: 'a' }));
    pc.online = phone.online = false;
    pc.done('a', { children: 'carry' });
    await pass(1000);
    phone.done('a', { children: 'carry' });
    await world.settle();
    const all = world.agree();
    expect(Object.keys(all).sort()).toEqual(['a', `a@${addDays(TODAY, 1)}`, 'k', `k@${addDays(TODAY, 1)}`]);
    // 接着往下完成也一样
    pc.done(`a@${addDays(TODAY, 1)}`, { children: 'carry' });
    await world.settle();
    expect(kids(world.agree(), `a@${addDays(TODAY, 2)}`).map((x) => x.id)).toEqual([`k@${addDays(TODAY, 2)}`]);
  });

  it('撤销只撤自己那一步，不动别处后来改的', async () => {
    const [pc, phone] = await pair(n('a', { title: '原来的' }));
    pc.set('a', { title: '电脑改的', priority: 2 });
    await world.settle();
    phone.set('a', { color: 'blue', priority: 3 });
    await world.settle();
    expect(pc.undo()).toBe(true);
    await world.settle();
    expect(world.agree().a).toMatchObject({ title: '原来的', color: 'blue', priority: 3 });
    // 整步都被别处改过了：撤不了
    pc.set('a', { title: '又改' });
    await world.settle();
    phone.set('a', { title: '手机又改' });
    await world.settle();
    expect(pc.undo()).toBe(false);
  });

  it('撤销「新建」：别处写过它就留着；撤销「删除」：拿回来', async () => {
    const [pc, phone] = await pair(n('z'));
    pc.add('a');
    pc.add('b');
    await world.settle();
    phone.set('b', { title: '手机写的' });
    await world.settle();
    expect(pc.undo()).toBe(false);
    expect(pc.undo()).toBe(true);
    pc.del('z');
    await world.settle();
    expect(phone.map.z).toBeUndefined();
    pc.undo();
    await world.settle();
    expect(Object.keys(world.agree()).sort()).toEqual(['b', 'z']);
  });
});

describe('第一次登录', () => {
  it('手机先用上了，电脑过几天才登录：两边改的都在，电脑上没动过的不会盖掉手机改的', async () => {
    const old = Date.now() - 86_400_000;
    const seed = ['a', 'b', 'c'].map((id) => n(id, { title: `${id} 原来的`, updatedAt: old }));
    // 先放到服务器上的那一份
    world.data.sync({ epoch: null, since: 0, schema: 2, changes: pushAll(clone(seed), []) });
    const phone = world.box();
    void phone.engine.start();
    await world.settle();
    expect(Object.keys(phone.map)).toHaveLength(3);
    const pc = world.box(clone(seed), { desktop: true });
    pc.set('b', { title: 'b 电脑早改的' });
    await pass(5000);
    phone.set('a', { title: 'a 手机改的' });
    phone.set('b', { color: 'green', title: 'b 手机改的' });
    phone.del('c');
    await pass(86_400_000 * 2);
    // 电脑上改了同一条的另一个属性；又删了一条、建了一条
    pc.set('a', { priority: 1 });
    pc.add('d');
    pc.add('e');
    pc.del('e');
    await pass(1000);
    void pc.engine.start();
    await world.settle();
    const all = world.agree();
    expect(all.a).toMatchObject({ title: 'a 手机改的', priority: 1 });
    expect(all.b).toMatchObject({ title: 'b 手机改的', color: 'green' });
    expect(Object.keys(all).sort()).toEqual(['a', 'b', 'd']);
  });

  it('改动太多分几批送：中间断了也不丢、不会被旧的盖掉', async () => {
    const [pc, phone] = await pair(n('a', { title: '旧' }));
    pc.online = false;
    const long = '很长的一段。'.repeat(170_000);
    for (let i = 0; i < 4; i++) pc.add(`big${i}`, { title: long + i });
    pc.set('a', { title: '新' });
    await pass(1000);
    const { out } = await pc.store.outbox(false, null);
    expect(batches(out).length).toBeGreaterThan(1);
    // 只通一小会儿：送了第一批就断
    let left = 3;
    const wire = pc.wire.bind(pc);
    pc.wire = async (s) => {
      if (left-- <= 0) throw new NetError(0, '又断了');
      return wire(s);
    };
    pc.online = true;
    pc.engine.wake();
    await pass(1200);
    expect(pc.state.phase).toBe('away');
    expect(pc.map.a.title).toBe('新');
    pc.wire = wire;
    await world.settle();
    expect(world.agree().a.title).toBe('新');
    expect(Object.keys(phone.map)).toHaveLength(5);
  });
});

describe('刚新建、还空着', () => {
  for (const desktop of [false, true])
    it(`${desktop ? '电脑' : '手机'}上：先扣着，别处看不到空卡片；别处改的照收；写好了一起送`, async () => {
      const a = world.box([n('a')], { desktop });
      const b = world.box([]);
      void a.engine.start();
      await pass(1000);
      void b.engine.start();
      await world.settle();
      a.set('a', { title: '新建之前改的' });
      a.add('new', { title: '' });
      a.blank = () => 'new';
      await pass(3000);
      expect(b.map.a.title).toBe('新建之前改的');
      b.set('a', { color: 'red' });
      await pass(3000);
      expect(a.map.a.color).toBe('red');
      expect(a.state.phase).toBe('ok');
      expect(b.map.new).toBeUndefined();
      a.set('new', { title: '写好了' });
      a.blank = () => null;
      await world.settle();
      expect(world.agree().new.title).toBe('写好了');
    });

  it('第一次登录时正空着一条：别的先送，它等写好', async () => {
    const a = world.box([n('a')], { desktop: true });
    a.add('new', { title: '' });
    a.blank = () => 'new';
    void a.engine.start();
    await pass(3000);
    expect(world.data.sync({ epoch: null, since: 0, schema: 2, changes: [] })).toMatchObject({ count: 1 });
    a.del('new');
    a.blank = () => null;
    await world.settle();
    expect(Object.keys(world.agree())).toEqual(['a']);
  });
});

describe('出岔子', () => {
  it('第一次登录就要分几批送，送到一半断了：没送到的不会被服务器上旧的盖掉', async () => {
    const old = Date.now() - 86_400_000;
    const long = '很长的一段。'.repeat(170_000);
    // 要改的那条排在最后，轮到最后一批才送
    const seed = [0, 1, 2, 3].map((i) => n(`big${i}`, { title: long + i, updatedAt: old })).concat(n('a', { title: '旧', updatedAt: old }));
    world.data.sync({ epoch: null, since: 0, schema: 2, changes: pushAll(clone(seed), []) });
    const pc = world.box(clone(seed), { desktop: true });
    pc.set('a', { title: '新' });
    const { wire } = pc;
    let left = 3;
    pc.wire = async function (this: Box, s) {
      if (left-- <= 0) throw new NetError(0, '断了');
      return wire.call(this, s);
    };
    void pc.engine.start();
    await pass(1200);
    expect(pc.state.phase).toBe('away');
    expect(pc.map.a.title).toBe('新');
    pc.wire = wire;
    await world.settle();
    expect(world.agree().a.title).toBe('新');
  });

  it('等回音的时候在这边删掉了：不会闪回来', async () => {
    const [pc, phone] = await pair(n('a'));
    let gone = false;
    const { call } = phone.net;
    phone.net.call = async <T>(path: string, body: object, secs: number, signal?: AbortSignal) => {
      const r = await call<T>(path, body, secs, signal);
      if (path === 'sync' && !gone) {
        gone = true;
        phone.del('a');
      }
      return r;
    };
    let flashed = false;
    const { take } = phone;
    phone.take = (c) => {
      take(c);
      flashed ||= gone && !!phone.map.a;
    };
    pc.set('a', { title: '新的' });
    await world.settle();
    expect(gone).toBe(true);
    expect(flashed).toBe(false);
    expect(world.agree()).toEqual({});
  });

  it('钟快了十分钟的设备，断着网删了又撤销：还在；别人后来改的也压得过它', async () => {
    const [pc] = await pair(n('a', { title: '要留着' }));
    const fast = world.box([], { skew: 600_000 });
    void fast.engine.start();
    await world.settle();
    fast.online = false;
    fast.del('a');
    fast.undo();
    await world.settle();
    expect(world.agree().a.title).toBe('要留着');
    fast.set('a', { title: '快钟改的' });
    await world.settle();
    pc.set('a', { title: '后来改的' });
    await world.settle();
    expect(world.agree().a.title).toBe('后来改的');
  });

  it('断着的时候改得再多，也不会越试越慢；断久了一分钟试一次，回到跟前又勤起来', async () => {
    const [, phone] = await pair(n('a'));
    phone.online = false;
    for (let i = 0; i < 8; i++) {
      phone.set('a', { title: `断着改的 ${i}` });
      await pass(700);
    }
    phone.online = true;
    await pass(4500);
    expect(phone.state).toMatchObject({ phase: 'ok', waiting: false });
    expect(world.server().a.title).toBe('断着改的 7');

    phone.online = false;
    await pass(3_600_000);
    let tries = 0;
    const { call } = phone.net;
    phone.net.call = (...a) => {
      tries += 1;
      return call(...a);
    };
    await pass(600_000);
    expect(tries).toBeGreaterThanOrEqual(9);
    expect(tries).toBeLessThanOrEqual(10);
    tries = 0;
    phone.engine.wake();
    await pass(5000);
    expect(tries).toBeGreaterThanOrEqual(3);
  });

  it('收到的没写进本机：下次补写', async () => {
    const [pc, phone] = await pair(n('a'));
    phone.stuck = true;
    pc.set('a', { title: '新的' });
    await pass(2000);
    expect(phone.map.a.title).toBe('新的');
    expect(phone.disk.get('a')?.title).toBe('a');
    expect(phone.state.phase).toBe('bad');
    await world.settle();
    expect(phone.disk.get('a')?.title).toBe('新的');
    world.agree();
  });

  it('服务器从旧备份恢复：后来改的、加的、删的，设备都会补上', async () => {
    const [pc, phone] = await pair(n('a'), n('b'), n('c'));
    pc.set('a', { title: '备份以后改的' });
    phone.add('d');
    phone.del('b');
    await world.settle();
    world.host.restore();
    expect(Object.keys(world.server()).sort()).toEqual(['a', 'b', 'c']);
    phone.set('c', { title: '恢复以后改的' });
    await pass(60_000);
    await world.settle();
    const all = world.agree();
    expect(Object.keys(all).sort()).toEqual(['a', 'c', 'd']);
    expect(all).toMatchObject({ a: { title: '备份以后改的' }, c: { title: '恢复以后改的' } });
  });

  it('要重新登录：停下来，改动留着；登录后接着送', async () => {
    const [pc, phone] = await pair(n('a'));
    const { net } = phone;
    phone.net.call = async () => {
      throw new NetError(401, '要先登录');
    };
    phone.set('a', { title: '没登录时改的' });
    phone.engine.wake();
    await pass(60_000);
    expect(phone.state).toMatchObject({ phase: 'login', waiting: true });
    phone.net = net;
    phone.net.call = new Box(world, [], {}).net.call;
    void phone.engine.start();
    await world.settle();
    expect(pc.map.a.title).toBe('没登录时改的');
  });
});

describe('随便折腾', () => {
  /** 随便做一件事 */
  function act(b: Box, rnd: (max: number) => number, tag: string) {
    const ids = Object.keys(b.map).sort();
    const any = () => ids[rnd(ids.length)];
    const day = () => addDays(TODAY, rnd(4));
    const id = any();
    const what = id ? rnd(15) : 0;
    if (what <= 1) b.add(tag, { date: day(), col: rnd(2), side: rnd(2) ? 'above' : 'below', order: rnd(5) });
    else if (what === 2) b.add(tag, { parentId: id, date: b.map[id].date, order: rnd(5) });
    else if (what <= 5) b.set(id, { title: `${tag} 改的` });
    else if (what === 6) b.set(id, { tags: [tag], color: rnd(2) ? 'red' : null });
    else if (what === 7) b.done(id, { children: rnd(2) ? 'carry' : 'skip' });
    else if (what === 8) b.dispatch(A.dateChanges(b.map, id, day()));
    else if (what === 9) b.dispatch(A.nestChanges(b.map, [id], any()));
    else if (what === 10) b.del(id);
    else if (what === 11) b.undo();
    else if (what === 12) b.dispatch(rnd(2) ? A.indentChanges(b.map, id) : A.outdentChanges(b.map, id));
    else if (what === 13) b.dispatch(A.undateChanges(b.map, [id]));
    else b.set(id, { repeat: rnd(2) ? ruleFromPreset('daily', TODAY) : null });
  }

  /** 平时跑 60 场。要多跑，分几份一起：VITE_SEEDS=400 VITE_FROM=1000 npx vitest run src/sync */
  const SEEDS = Array.from({ length: Number(import.meta.env.VITE_SEEDS) || 60 }, (_, i) => i + (Number(import.meta.env.VITE_FROM) || 1));
  it.each(SEEDS)('第 %i 场：断网、丢包、崩溃、写不进、恢复备份，最后都一样', async (seed) => {
    const rnd = dice(seed);
    world.end();
    world = new World(dice(seed + 1000));
    const start = Array.from({ length: 6 }, (_, i) => n(`s${i}`, { date: addDays(TODAY, i % 3), updatedAt: Date.now() - 1000 * i }));
    world.box(start, { desktop: true });
    world.box([], { skew: rnd(40_000) - 20_000 });
    world.box(rnd(2) ? [] : [n('own')], { skew: rnd(40_000) - 20_000, desktop: rnd(2) === 0 });
    for (const b of world.boxes) {
      b.slow = rnd(3) * 60;
      void b.engine.start();
    }
    let restored = false;
    for (let step = 0; step < 90; step++) {
      const b = world.boxes[rnd(world.boxes.length)];
      const what = rnd(24);
      if (what === 0) b.online = !b.online;
      else if (what === 1) b.loss = rnd(2) * 40;
      else if (what === 2) b.crash();
      else if (what === 3) b.stuck = !b.stuck;
      else if (what === 4) b.engine.wake();
      else if (what === 5 && seed % 4 === 0 && step > 40 && !restored) {
        restored = true;
        world.host.restore();
      } else act(b, rnd, `${seed}-${step}`);
      if (rnd(3)) await pass(rnd(5) ? rnd(700) : rnd(40_000));
    }
    await world.settle();
    const all = world.agree();
    // 对完就安静了：不会你来我往改个没完
    const { rev } = world.data.at();
    await pass(120_000);
    expect(world.data.at().rev).toBe(rev);
    if (restored) return;
    // 没有哪台设备删过的，一条都不能少
    const killed = new Set(world.wrote.filter((w) => !w.after).map((w) => w.id));
    for (const w of world.wrote) if (!killed.has(w.id)) expect(all, `${w.id} 不见了`).toHaveProperty([w.id]);
    // 留下的每个字段，都是最后一次改的那个值（自己改完又删了的不算：删了就没再送）
    for (const x of Object.values(all).filter((x) => !killed.has(x.id))) {
      for (const k of ['title', 'tags', 'status', 'color', 'repeat'] as const) {
        const list = world.wrote.filter((w) => w.id === x.id && w.after && w.fields.includes(k));
        if (!list.length) continue;
        const last = list.reduce((a, w) => (w.ts >= a.ts ? w : a));
        expect(x[k], `${x.id} 的 ${k}`).toEqual(last.after?.[k]);
      }
    }
  });
});

describe('登录表单', () => {
  it('填得不对的先说出来', () => {
    expect(wrongEntry('', 'x', null)).toContain('用户名');
    expect(wrongEntry('a', '', null)).toContain('密码');
    expect(wrongEntry('a', 'x', null)).toBeNull();
    expect(wrongEntry('a', 'short', 'short')).toContain('8 位');
    expect(wrongEntry('a', 'long enough', 'long enoagh')).toContain('不一样');
    expect(wrongEntry('a', 'long enough', 'long enough')).toBeNull();
    expect(wrongPassword('', 'long enough')).toContain('现在的');
    expect(wrongPassword('x', 'long enough')).toBeNull();
  });

  it('没加密的地址要提醒，就在自己机器上的不用', () => {
    expect(['http://10.0.0.2:8080', 'http://nas', 'HTTP://localhost.example.com'].map(unsafe)).toEqual([true, true, true]);
    expect(['https://life.example.com', 'http://localhost:1/', 'http://127.0.0.1:8080', 'http://localhost'].map(unsafe)).toEqual([false, false, false, false]);
  });
});
