// 手指拖着一张卡片（或者从「＋」拖出来的新的一条）时，松手会落在哪。
// 上下决定排在哪两行之间，左右决定缩进几级；停在一张卡片中间就是放进它的子项。
// 坐标都是列表里的（不随滚动变），而且不算预览小节点占掉的地方：小节点一出来，后面的行往下让，不能因此又算出别的落点。

import type { Change, NodeMap } from '../model/types';
import { applyChanges, mergeChanges, moveChanges, nestChanges } from '../model/actions';
import { dayKeyOf, isRoot, kids } from '../model/tree';
import { childPlace, flatRoots, rootPlace, type Place } from './rows';

/** 拖起来那一刻量好的一行 */
export interface Slab {
  id: string;
  date: string;
  depth: number;
  /** 收起着的（底下藏着子项） */
  folded: boolean;
  /** 卡片的上边、高度（不含和上一行的间距） */
  top: number;
  h: number;
}

/** 一天从哪到哪（下一天的开头就是这一天的结尾） */
export interface Band {
  date: string;
  top: number;
}

export type Spot =
  | {
      kind: 'between';
      date: string;
      depth: number;
      parentId: string | null;
      /** 前后挨着的同级 */
      prevId: string | null;
      nextId: string | null;
      /** 小节点画在哪一行后面；null 是这天最前面 */
      afterId: string | null;
    }
  | { kind: 'nest'; date: string; depth: number; targetId: string; afterId: string };

export interface Aim {
  y: number;
  /** 按左右挪了多远，想缩进几级 */
  depth: number;
  /** 最多比上一行再缩进几级：拖卡片是 1（往右拖就成了上一行的子项），新的一条是 0（和上一行同级） */
  deeper: 0 | 1;
}

/** 卡片上下边缘留给「插在中间」的高度 */
const edgeOf = (h: number) => Math.min(20, Math.max(10, h * 0.28));

/** 停在哪张卡片的中间（被拖的那些不算） */
export function cardAt(rows: Slab[], y: number, dragged: Set<string>): Slab | null {
  return rows.find((r) => !dragged.has(r.id) && y > r.top + edgeOf(r.h) && y < r.top + r.h - edgeOf(r.h)) ?? null;
}

const bandAt = (bands: Band[], y: number): Band => {
  let hit = bands[0];
  for (const b of bands) if (b.top <= y) hit = b;
  return hit;
};

export function betweenAt(rows: Slab[], bands: Band[], aim: Aim, dragged: Set<string>): Spot | null {
  if (!bands.length) return null;
  const { date } = bandAt(bands, aim.y);
  const list = rows.filter((r) => r.date === date && !dragged.has(r.id));
  let i = 0;
  while (i < list.length && list[i].top + list[i].h / 2 < aim.y) i++;
  const prev = list[i - 1];
  const next = list[i];
  const min = next?.depth ?? 0;
  // 收起着的不往里插：看不见它的子项，不知道会落在哪
  const max = Math.max(min, prev ? prev.depth + (prev.folded ? 0 : aim.deeper) : 0);
  const depth = Math.min(max, Math.max(min, aim.depth));
  let parentId: string | null = null;
  let prevId: string | null = null;
  let nextId: string | null = null;
  for (let j = i - 1; j >= 0; j--) {
    if (list[j].depth === depth && !prevId) prevId = list[j].id;
    if (list[j].depth < depth) {
      parentId = list[j].id;
      break;
    }
    if (depth === 0 && prevId) break;
  }
  for (let j = i; j < list.length && list[j].depth >= depth; j++) {
    if (list[j].depth === depth) {
      nextId = list[j].id;
      break;
    }
  }
  return { kind: 'between', date, depth, parentId, prevId, nextId, afterId: prev?.id ?? null };
}

/** 放进这张卡片的子项：排在它看得见的最后一个后代下面 */
export function nestAt(rows: Slab[], target: Slab, dragged: Set<string>): Spot {
  let after = target.id;
  for (let j = rows.findIndex((r) => r.id === target.id) + 1; j < rows.length; j++) {
    const r = rows[j];
    if (r.date !== target.date || r.depth <= target.depth) break;
    if (!dragged.has(r.id)) after = r.id;
  }
  return { kind: 'nest', date: target.date, depth: target.depth + 1, targetId: target.id, afterId: after };
}

export const sameSpot = (a: Spot | null, b: Spot | null): boolean =>
  a === b ||
  (!!a &&
    !!b &&
    a.kind === b.kind &&
    a.date === b.date &&
    a.depth === b.depth &&
    a.afterId === b.afterId &&
    (a.kind === 'nest' ? a.targetId === (b as typeof a).targetId : a.parentId === (b as typeof a).parentId && a.prevId === (b as typeof a).prevId));

/** 落在这里具体是什么位置（新建用） */
export function placeOf(nodes: NodeMap, spot: Spot, leaving?: Set<string>): Place {
  if (spot.kind === 'nest') return childPlace(nodes, spot.targetId, null, null, leaving);
  const prev = spot.prevId ? nodes[spot.prevId] : null;
  const next = spot.nextId ? nodes[spot.nextId] : null;
  return spot.parentId ? childPlace(nodes, spot.parentId, prev, next, leaving) : rootPlace(nodes, spot.date, prev, next, leaving);
}

/** 拖回原处：前后挨着的还是那两个 */
function stays(nodes: NodeMap, id: string, spot: Spot): boolean {
  const n = nodes[id];
  if (spot.kind === 'nest') {
    const ks = kids(nodes, spot.targetId);
    return n.parentId === spot.targetId && ks[ks.length - 1]?.id === id;
  }
  const root = isRoot(nodes, n);
  if (dayKeyOf(nodes, id) !== spot.date || (root ? null : n.parentId) !== spot.parentId) return false;
  const list = root ? flatRoots(nodes, spot.date) : kids(nodes, n.parentId as string);
  const at = list.findIndex((x) => x.id === id);
  return (list[at - 1]?.id ?? null) === spot.prevId && (list[at + 1]?.id ?? null) === spot.nextId;
}

/** 把节点（连同子项）放到这里要改什么；没变就是空的 */
export function dropChanges(nodes: NodeMap, id: string, spot: Spot, dragged: Set<string>): Change[] {
  if (stays(nodes, id, spot)) return [];
  if (spot.kind === 'nest') return nestChanges(nodes, [id], spot.targetId);
  const { placement, pre } = placeOf(nodes, spot, dragged);
  const moved = moveChanges(applyChanges(nodes, pre), id, placement);
  return moved.length ? mergeChanges(nodes, [...pre, ...moved]) : [];
}
