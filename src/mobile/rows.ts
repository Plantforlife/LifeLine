// 手机上的时间轴：主干竖着，日子从上往下排，一天里的节点摊平成一行一行。
// 电脑上的「哪一列、主干上方还是下方」手机上不显示，但一直留着：手机上排过顺序，电脑上还在原来的列。
// 未定那一页也是它：四栏当成四个日子，日子的键是 u0…u3（model/when.ts）。

import type { Change, LNode, NodeMap } from '../model/types';
import type { Placement } from '../model/actions';
import { progressOf } from '../model/actions';
import { byOrder, dayKeyOf, getIndex, isRoot, kids, siblingsAt, subtree, undatedIn } from '../model/tree';
import { insertOrder, Tx } from '../model/tx';
import { whenOfKey, whenKey, WHENS } from '../model/when';
import { dayLabel } from '../lib/dates';
import type { Level } from './ui';

export interface Row {
  id: string;
  node: LNode;
  depth: number;
  parentId: string | null;
  /** 子项进度「2/3」 */
  progress: string | null;
  /** 有子项时：收起着藏了几个，展开着是 0；没有子项是 null */
  fold: number | null;
  /** 从第 1 级到自己这一级，每一级的竖线在这一行下面还接不接着走 */
  lines: boolean[];
}

export interface Day {
  /** 哪一天；未定那一页里是哪一栏：u0…u3 */
  date: string;
  /** 「12/23 周三」；「最近」 */
  label: string;
  isToday: boolean;
  rows: Row[];
  /** 这天一共几件（连收起来的） */
  total: number;
}

/**
 * 一天里根节点的顺序：一列一列来，每列先主干上方（从外往里）、再主干下方（从里往外），
 * 就是电脑上从左往右、从上往下看到的顺序。
 */
const flatOrder = (a: LNode, b: LNode): number =>
  a.col - b.col || (a.side !== b.side ? (a.side === 'above' ? -1 : 1) : a.side === 'above' ? byOrder(b, a) : byOrder(a, b));

export function flatRoots(nodes: NodeMap, date: string): LNode[] {
  const when = whenOfKey(date);
  return when === null ? (getIndex(nodes).roots.get(date) ?? []).slice().sort(flatOrder) : undatedIn(nodes, when);
}

/** 每一行左边的竖线：只看各行缩进几级就能算出来 */
export function linesOf(depths: number[]): boolean[][] {
  const out: boolean[][] = [];
  // 第 k 级在下面还有没有同一组的
  const more: boolean[] = [];
  for (let i = depths.length - 1; i >= 0; i--) {
    const d = depths[i];
    out[i] = Array.from({ length: d }, (_, k) => !!more[k + 1]);
    more[d] = true;
    more.length = d + 1;
  }
  return out;
}

/** 缩进几级 */
export function depthOf(nodes: NodeMap, id: string): number {
  let d = 0;
  for (let n = nodes[id]; n && !isRoot(nodes, n); n = nodes[n.parentId as string]) d++;
  return d;
}

/** 到这一级卡片就窄了：时刻、进度挪到字的下面，别把字挤成一列 */
export const NARROW = 3;

const sameLines = (a: boolean[], b: boolean[]) => a.length === b.length && a.every((x, i) => x === b[i]);

function sameDay(a: Day, b: Day): boolean {
  return (
    a.label === b.label &&
    a.isToday === b.isToday &&
    a.total === b.total &&
    a.rows.length === b.rows.length &&
    a.rows.every((x, i) => {
      const y = b.rows[i];
      return x.node === y.node && x.depth === y.depth && x.progress === y.progress && x.fold === y.fold && sameLines(x.lines, y.lines);
    })
  );
}

/** 全部日子（没有事的不列；今天、extra 没有事也列）。undated：列未定的四栏。prev 是上一次的结果：没变的那些天原样用回，不用重画 */
export function buildDays(nodes: NodeMap, opts: { today: string; showProgress: boolean; extra?: string | null; undated?: boolean }, prev: Day[] = []): Day[] {
  const dates = new Set(opts.undated ? WHENS.map((w) => whenKey(w.col)) : getIndex(nodes).roots.keys());
  if (!opts.undated) dates.add(opts.today);
  if (!opts.undated && opts.extra) dates.add(opts.extra);
  const old = new Map(prev.map((d) => [d.date, d]));
  return [...dates].sort().map((date) => {
    const rows: Row[] = [];
    let hidden = 0;
    const walk = (n: LNode, depth: number, parentId: string | null) => {
      const ks = kids(nodes, n.id);
      const inside = ks.length && n.collapsed ? subtree(nodes, n.id).length - 1 : 0;
      hidden += inside;
      const p = opts.showProgress ? progressOf(nodes, n.id) : null;
      rows.push({ id: n.id, node: n, depth, parentId, progress: p && `${p.done}/${p.total}`, fold: ks.length ? inside : null, lines: [] });
      if (!inside) for (const k of ks) walk(k, depth + 1, n.id);
    };
    for (const r of flatRoots(nodes, date)) walk(r, 0, null);
    linesOf(rows.map((r) => r.depth)).forEach((l, i) => (rows[i].lines = l));
    const when = whenOfKey(date);
    const day: Day = { date, label: when === null ? dayLabel(date, opts.today) : WHENS[when].label, isToday: date === opts.today, rows, total: rows.length + hidden };
    const was = old.get(date);
    return was && sameDay(was, day) ? was : day;
  });
}

export interface Place {
  placement: Placement;
  /** 排序值挤得太近时要先重新编号的那几个 */
  pre: Change[];
}

/** 这天的两个根节点之间：接在 prev 后面；没有 prev 就在 next 前面；都没有就是这天第一个 */
export function rootPlace(nodes: NodeMap, date: string, prev: LNode | null, next: LNode | null, leaving?: Set<string>): Place {
  const near = prev ?? next;
  const when = whenOfKey(date);
  // 未定的一栏里没有第几列、主干上下之分
  const spot = when === null ? { date, parentId: null, col: near?.col ?? 0, side: near?.side ?? 'below' } : { date: null, parentId: null, col: when, side: 'below' as const };
  if (!near) return { placement: { ...spot, order: 0 }, pre: [] };
  const stack = siblingsAt(nodes, spot).filter((n) => !leaving?.has(n.id));
  const at = stack.findIndex((n) => n.id === near.id);
  // 主干上方是倒着排的：看上去的「后面」是离主干更近，排序值更小
  const after = !!prev === (spot.side === 'below');
  const tx = new Tx(nodes);
  const order = insertOrder(tx, stack, after ? at + 1 : at);
  return { placement: { ...spot, order }, pre: tx.changes() };
}

/** 某个节点的子项之间：接在 prev 后面；没有 prev 就在 next 前面；都没有就排最后。收起着的先展开 */
export function childPlace(nodes: NodeMap, parentId: string, prev: LNode | null, next: LNode | null, leaving?: Set<string>): Place {
  const p = nodes[parentId];
  const ks = kids(nodes, parentId).filter((n) => !leaving?.has(n.id));
  const at = prev ? ks.findIndex((n) => n.id === prev.id) + 1 : next ? ks.findIndex((n) => n.id === next.id) : ks.length;
  const tx = new Tx(nodes);
  if (p.collapsed) tx.set(parentId, { collapsed: false });
  const order = insertOrder(tx, ks, at);
  return { placement: { date: p.date, parentId, col: p.col, side: p.side, order }, pre: tx.changes() };
}

/** 这天的最后面（「记在今天」）。最后一列只有主干上方的，就放到它的主干下方：两边看都是最后一个 */
export function endPlace(nodes: NodeMap, date: string): Place {
  const roots = flatRoots(nodes, date);
  const last = roots[roots.length - 1] ?? null;
  if (last?.date && last.side === 'above') return { placement: { date, parentId: null, col: last.col, side: 'below', order: 0 }, pre: [] };
  return rootPlace(nodes, date, last, null);
}

/** 紧接着某个节点的同级（「下一条」）：手机上看就是它（连同子项）的下面 */
export function nextPlace(nodes: NodeMap, id: string): Place {
  const n = nodes[id];
  return isRoot(nodes, n) ? rootPlace(nodes, dayKeyOf(nodes, id), n, null) : childPlace(nodes, n.parentId as string, n, null);
}

/** 手机上能不能缩进、能不能升一级。前一个同级按手机上看到的顺序算 */
export function prevSibling(nodes: NodeMap, id: string): LNode | null {
  const n = nodes[id];
  if (!n) return null;
  const list = isRoot(nodes, n) ? flatRoots(nodes, dayKeyOf(nodes, id)) : kids(nodes, n.parentId as string);
  const i = list.findIndex((x) => x.id === id);
  return i > 0 ? list[i - 1] : null;
}

/** 一打开先画多少：今天前后各这么多行，再远的滚到附近再接上 */
export interface Range {
  from: string;
  to: string;
}

/** 一天占几行：日期一行，每件事一行；远看时一天就是一行 */
export const sizeIn = (level: Level) => (d: Day): number => (level === 'days' ? 1 : d.rows.length + 1);

export function rangeAround(days: Day[], date: string, before: number, after: number, size = sizeIn('full')): Range {
  let i = days.findIndex((d) => d.date >= date);
  if (i < 0) i = days.length - 1;
  let a = i;
  let b = i;
  for (let n = 0; a > 0 && n < before; ) n += size(days[--a]);
  for (let n = 0; b < days.length - 1 && n < after; ) n += size(days[++b]);
  return { from: days[a].date, to: days[b].date };
}
