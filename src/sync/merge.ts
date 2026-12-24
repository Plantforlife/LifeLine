// 同步的规则，都是纯函数：把改动算成要送出去的，把服务器给的并进来。
// 服务器只管「每个字段后改的算数」（server/merge.mjs），节点之间的关系（父子、日期）在这里理顺。

import { LAYOUT, same } from '../../server/merge.mjs';
import type { Change, LNode, NodeMap } from '../model/types';
import { rootOf } from '../model/tree';

/** 一次本机的改动：改了哪条、哪些字段、什么时候 */
export interface Op {
  ts: number;
  id: string;
  kind: 'create' | 'update' | 'delete';
  fields: string[];
  /** 改之前，这一条最后是什么时候改的 */
  base?: number;
}

/** 送给服务器的一条：n 是现在的值，t 是每个字段什么时候改的，del 是什么时候删的 */
export interface Push {
  id: string;
  n: Record<string, unknown>;
  t: Record<string, number>;
  del?: number;
}

/** 服务器给的一条 */
export type Doc = { id: string; n: Record<string, unknown>; gone?: undefined } | { id: string; gone: true };

/** 挪一次要一起算的：别只有一半是后来那次的 */
const PLACE = ['date', 'parentId', 'col', 'side', 'order'];

/** 服务器认的字段名和编号（server/data.mjs）。导入的文件里有怪的，不送：不然整批都被退回来 */
const FIELD = /^[a-z][A-Za-z0-9]{0,39}$/;
const goodId = (id: string): boolean => id !== '' && id.length <= 200;
const keysOf = (n: LNode): string[] => Object.keys(n).filter((k) => k !== 'id' && FIELD.test(k));
const at = (n: LNode, k: string): unknown => (n as unknown as Record<string, unknown>)[k];

/** 前后两个样子有哪些字段不一样 */
export function changedFields(a: LNode, b: LNode): string[] {
  const out = [...new Set([...keysOf(a), ...keysOf(b)])].filter((k) => !same(at(a, k), at(b, k)));
  const moved = out.filter((k) => PLACE.includes(k));
  // 父节点改了日期，子项的日期跟着变：这不算挪了子项，只送日期
  const along = b.parentId !== null && moved.length === 1 && moved[0] === 'date';
  return moved.length && !along ? [...new Set([...out, ...PLACE])] : out;
}

export function opOf(c: Change, ts: number): Op | null {
  if (!c.after) return c.before ? { ts, id: c.id, kind: 'delete', fields: [] } : null;
  if (!c.before) return { ts, id: c.id, kind: 'create', fields: keysOf(c.after) };
  const fields = changedFields(c.before, c.after);
  return fields.length ? { ts, id: c.id, kind: 'update', fields, base: c.before.updatedAt } : null;
}

/** 攒下的改动合成每条一份；值取现在的 */
export function foldOps(ops: Op[], now: (id: string) => LNode | undefined): Push[] {
  const by = new Map<string, Push>();
  for (const op of ops) {
    if (op.kind === 'delete') {
      by.set(op.id, { id: op.id, n: {}, t: {}, del: op.ts });
      continue;
    }
    const p = by.get(op.id) ?? { id: op.id, n: {}, t: {} };
    for (const k of op.fields) p.t[k] = Math.max(p.t[k] ?? 0, op.ts);
    by.set(op.id, p);
  }
  const out: Push[] = [];
  for (const p of by.values()) {
    if (!goodId(p.id)) continue;
    const n = now(p.id);
    if (n) for (const k of Object.keys(p.t)) p.n[k] = at(n, k) ?? null;
    // 改过又删了的：只说删了
    else p.t = {};
    if (n || p.del) out.push(p);
  }
  return out;
}

const time = (v: unknown): number => Math.max(1, Math.floor(Number(v)) || 1);

/**
 * 整份都送（第一次对、服务器那份换过）。ops 是记得的那些改动，deleted 是更早以前删掉的。
 * 改动里有的字段按改的时候算；没动过的，按第一次动它之前算：别处改了同一条的别的字段，就不会被盖掉。
 */
export function pushAll(nodes: LNode[], ops: Op[], deleted: { id: string; ts: number }[] = []): Push[] {
  const now = new Map(nodes.map((n) => [n.id, n]));
  const known = new Map(foldOps(ops, (id) => now.get(id)).map((p) => [p.id, p]));
  const base = new Map<string, number>();
  for (const op of ops) if (op.base && !base.has(op.id)) base.set(op.id, op.base);
  const whole = nodes.filter((n) => goodId(n.id)).map((n): Push => {
    const p = known.get(n.id);
    const ts = time(base.get(n.id) ?? n.updatedAt);
    const t = { ...Object.fromEntries(keysOf(n).map((k) => [k, ts])), ...p?.t };
    return { id: n.id, n: Object.fromEntries(Object.keys(t).map((k) => [k, at(n, k) ?? null])), t, ...(p?.del && { del: p.del }) };
  });
  const gone = new Map(deleted.map((d) => [d.id, time(d.ts)]));
  for (const p of known.values()) if (p.del) gone.set(p.id, Math.max(gone.get(p.id) ?? 0, p.del));
  return [...whole, ...[...gone].filter(([id]) => !now.has(id)).map(([id, del]) => ({ id, n: {}, t: {}, del }))];
}

/** 一次别送太大：按大约多少个字切成几批 */
export function batches(out: Push[], size = 3_000_000): Push[][] {
  const list: Push[][] = [[]];
  let sum = 0;
  for (const p of out) {
    const len = JSON.stringify(p).length;
    if (sum && sum + len > size) {
      list.push([]);
      sum = 0;
    }
    list[list.length - 1].push(p);
    sum += len;
  }
  return list;
}

/** 一问一答之间本机又改了哪些：服务器还不知道，别被它给的盖掉 */
export class Touched {
  private by = new Map<string, Set<string> | 'deleted'>();
  add(changes: Change[]) {
    for (const c of changes) {
      const op = opOf(c, 0);
      if (!op) continue;
      if (op.kind === 'delete') {
        this.by.set(c.id, 'deleted');
        continue;
      }
      const had = this.by.get(c.id);
      this.by.set(c.id, new Set([...(had && had !== 'deleted' ? had : []), ...op.fields]));
    }
  }
  get(id: string) {
    return this.by.get(id);
  }
  get size(): number {
    return this.by.size;
  }
}

/** 服务器给的并进本机：返回要改的那些。clean 把一份原始数据补齐成节点 */
export function mergeDocs(nodes: NodeMap, docs: Doc[], touched: Touched, clean: (raw: { id: string }) => LNode): Change[] {
  const out: Change[] = [];
  for (const d of docs) {
    const cur = nodes[d.id] ?? null;
    const mine = touched.get(d.id);
    // 刚在这边删掉：等着送出去
    if (mine === 'deleted') continue;
    if (d.gone) {
      // 别处删了，可这边刚改过它的内容：留着，送出去以后服务器也会留着
      if (cur && !(mine && [...mine].some((k) => !LAYOUT.has(k)))) out.push({ id: d.id, before: cur, after: null });
      continue;
    }
    const next = clean({ ...d.n, id: d.id });
    // 没变的字段留着原来那个对象：不然界面以为变了，要重画
    if (cur) for (const k of keysOf(next)) if (mine?.has(k) || same(at(cur, k), at(next, k))) Object.assign(next, { [k]: at(cur, k) });
    if (cur && keysOf(next).every((k) => at(cur, k) === at(next, k))) continue;
    out.push({ id: d.id, before: cur, after: next });
  }
  return out;
}

/** 互相成了对方的子项（绕成一圈）的，每一圈断开一个：编号最小的那个，哪台设备来断都一样 */
function loops(nodes: NodeMap): string[] {
  const out: string[] = [];
  const done = new Set<string>();
  for (const start of Object.keys(nodes)) {
    const path = new Set<string>();
    let id: string | null = start;
    while (id && nodes[id] && !done.has(id) && !path.has(id)) {
      path.add(id);
      id = nodes[id].parentId;
    }
    if (id && path.has(id)) {
      const all = [...path];
      out.push(all.slice(all.indexOf(id)).reduce((a, b) => (a < b ? a : b)));
    }
    for (const p of path) done.add(p);
  }
  return out;
}

/**
 * 两边的改动各自都对，合到一起可能对不上：互相成了对方的子项、子项还留在父节点原来的日子。
 * 理顺它们。哪台设备来算结果都一样，所以谁先算都行。
 */
export function tidy(nodes: NodeMap, now: number): Change[] {
  const map = { ...nodes };
  const out = new Map<string, LNode>();
  const fix = (id: string, patch: Partial<LNode>) => {
    map[id] = { ...map[id], ...patch, updatedAt: now };
    out.set(id, map[id]);
  };
  for (const id of loops(nodes)) fix(id, { parentId: null });
  for (const n of Object.values(map)) {
    if (!n.parentId || !map[n.parentId]) continue;
    const { date } = rootOf(map, n.id);
    if (date !== n.date) fix(n.id, { date });
  }
  return [...out.values()].map((after) => ({ id: after.id, before: nodes[after.id], after }));
}
