// 拖动、双击新建时的落点计算：落在哪一天、哪一列、哪一侧、排第几、挂在谁下面。
// 普通左键拖只在节点自己那一天里找落点；Shift + 左键拖换日子（computeDayMove）；Ctrl + 左键拖出新子项（mode: 'child'）；
// 普通拖、Shift 拖、Alt 拖到另一个节点卡片的中间，就是放进（复制进）它的子项（nestTargetAt；预览的小节点由排版排进去）。

import type { NodeMap, Side } from '../model/types';
import { between } from '../lib/order';
import { addDays, daysBetween } from '../lib/dates';
import { isRoot, kids, rootOf } from '../model/tree';
import type { Placement } from '../model/actions';
import { L } from './constants';
import { dayAtX, stackKey, type DayBox, type Layout, type NodeBox } from './layout';

export type DropMode = 'move' | 'sibling' | 'child' | 'create';

export interface DropTarget extends Placement {
  depth: number;
  newColumn: boolean;
  /** 横向插入线（世界坐标） */
  line: { x: number; y: number; w: number } | null;
  /** 「新开一列」的竖线（世界坐标） */
  colLine: { x: number; top: number; bottom: number } | null;
}

export interface DropInput {
  mode: DropMode;
  /** move：被拖的节点；sibling / child：从哪个节点拖出来 */
  sourceId: string | null;
  /** 指针的世界坐标，决定落在哪一侧、排第几 */
  pointer: { x: number; y: number };
  /** 幽灵卡片左边缘的世界坐标，决定缩进几级（只有 move / create 用） */
  leftX?: number;
  /** 被拖节点的整棵子树，计算时排除 */
  exclude?: Set<string>;
  /** 移动时可以换到别的日子（按住 Alt 右键拖）：落在指针所在的那一天 */
  crossDate?: boolean;
}

export function computeDrop(nodes: NodeMap, layout: Layout, input: DropInput): DropTarget | null {
  const exclude = input.exclude ?? new Set<string>();
  const src = input.sourceId ? nodes[input.sourceId] : null;

  if (input.mode === 'child' && src) return dropAmongChildren(nodes, layout, src.id, input.pointer, exclude);
  if (input.mode === 'sibling' && src && !isRoot(nodes, src)) {
    return dropAmongChildren(nodes, layout, src.parentId as string, input.pointer, exclude);
  }

  const ownDay = input.mode === 'move' && input.crossDate ? null : src?.date;
  const day = ownDay ? layout.dayByDate.get(ownDay) : dayAtX(layout, input.pointer.x);
  if (!day) return null;
  const allowDepth = input.mode === 'move' || input.mode === 'create';
  return dropInDay(nodes, day, input.pointer, input.leftX ?? input.pointer.x, allowDepth, exclude);
}

function lastVisibleBox(nodes: NodeMap, layout: Layout, id: string, exclude: Set<string>): NodeBox | undefined {
  const b = layout.boxes.get(id);
  const n = nodes[id];
  if (!b || !n || n.collapsed) return b;
  const ks = kids(nodes, id).filter((k) => !exclude.has(k.id));
  if (!ks.length) return b;
  return lastVisibleBox(nodes, layout, ks[ks.length - 1].id, exclude) ?? b;
}

function dropAmongChildren(
  nodes: NodeMap,
  layout: Layout,
  parentId: string,
  pointer: { x: number; y: number },
  exclude: Set<string>,
): DropTarget | null {
  const parent = nodes[parentId];
  const pb = layout.boxes.get(parentId);
  if (!parent || !pb) return null;
  const root = rootOf(nodes, parentId);
  const side = root.side;
  const dir = side === 'below' ? 1 : -1;
  const ks = kids(nodes, parentId).filter((k) => !exclude.has(k.id));

  let i = ks.length;
  if (!parent.collapsed) {
    i = 0;
    for (const k of ks) {
      const kb = layout.boxes.get(k.id);
      if (!kb || (pointer.y - (kb.y + kb.h / 2)) * dir <= 0) break;
      i++;
    }
  }
  const prev = ks[i - 1];
  const next = ks[i];
  const anchor = (prev && !parent.collapsed ? lastVisibleBox(nodes, layout, prev.id, exclude) : undefined) ?? pb;
  const y = dir === 1 ? anchor.y + anchor.h + L.V_GAP / 2 : anchor.y - L.V_GAP / 2;
  const x = pb.x + L.INDENT;
  const col = layout.dayByDate.get(pb.date)?.columns[pb.colIndex];
  const right = col ? col.x + col.w : pb.x + pb.w;
  return {
    date: parent.date,
    parentId,
    col: root.col,
    side,
    order: between(prev?.order, next?.order),
    depth: pb.depth + 1,
    newColumn: false,
    line: { x, y, w: Math.max(80, right - x) },
    colLine: null,
  };
}

function dropInDay(
  nodes: NodeMap,
  day: DayBox,
  pointer: { x: number; y: number },
  leftX: number,
  allowDepth: boolean,
  exclude: Set<string>,
): DropTarget {
  // 还没定日子的一栏：都在主干下方，也不能再分列
  const loose = day.when !== undefined;
  const side: Side = pointer.y >= 0 || loose ? 'below' : 'above';
  const dir = side === 'below' ? 1 : -1;
  const cols = day.columns;
  const base = { date: loose ? null : day.date, parentId: null, side, depth: 0 };
  const sideTop = side === 'below' ? 0 : day.top;
  const sideBottom = side === 'below' ? day.bottom : 0;

  if (!cols.length) {
    return {
      ...base,
      col: day.when ?? 0,
      order: 0,
      newColumn: !loose,
      line: { x: day.x + L.FRAME_PAD_X, y: dir * (L.TRUNK_GAP - L.V_GAP / 2), w: day.w - L.FRAME_PAD_X * 2 },
      colLine: null,
    };
  }

  const first = cols[0];
  const last = cols[cols.length - 1];
  if (!loose && pointer.x > last.x + last.w + L.COL_GAP / 2) {
    return {
      ...base,
      col: last.value + 1,
      order: 0,
      newColumn: true,
      line: null,
      colLine: { x: last.x + last.w + L.COL_GAP / 2, top: sideTop, bottom: sideBottom },
    };
  }
  if (!loose && pointer.x < first.x - L.COL_GAP / 2) {
    return {
      ...base,
      col: first.value - 1,
      order: 0,
      newColumn: true,
      line: null,
      colLine: { x: first.x - L.COL_GAP / 2, top: sideTop, bottom: sideBottom },
    };
  }

  let col = first;
  let best = Infinity;
  for (const c of cols) {
    const d = pointer.x < c.x ? c.x - pointer.x : pointer.x > c.x + c.w ? pointer.x - (c.x + c.w) : 0;
    if (d < best) {
      best = d;
      col = c;
    }
  }

  const items = (day.stacks.get(stackKey(col.index, side)) ?? []).filter((b) => !exclude.has(b.id));
  let i = 0;
  while (i < items.length && (items[i].y + items[i].h / 2) * dir < pointer.y * dir) i++;

  let depth = 0;
  if (allowDepth) {
    const maxD = items[i - 1] ? items[i - 1].depth + 1 : 0;
    const minD = items[i] ? items[i].depth : 0;
    const want = Math.round((leftX - col.x) / L.INDENT);
    depth = Math.min(maxD, Math.max(minD, want));
  } else {
    while (i < items.length && items[i].depth > 0) i++;
  }

  let parentId: string | null = null;
  if (depth > 0) {
    for (let j = i - 1; j >= 0; j--) {
      if (items[j].depth === depth - 1) {
        parentId = items[j].id;
        break;
      }
    }
  }
  let prevSib: NodeBox | undefined;
  let nextSib: NodeBox | undefined;
  for (let j = i - 1; j >= 0; j--) {
    if (items[j].depth < depth) break;
    if (items[j].depth === depth) {
      prevSib = items[j];
      break;
    }
  }
  for (let j = i; j < items.length; j++) {
    if (items[j].depth < depth) break;
    if (items[j].depth === depth) {
      nextSib = items[j];
      break;
    }
  }
  const order = between(prevSib ? nodes[prevSib.id]?.order : undefined, nextSib ? nodes[nextSib.id]?.order : undefined);

  const prevItem = items[i - 1];
  const y =
    dir === 1
      ? prevItem
        ? prevItem.y + prevItem.h + L.V_GAP / 2
        : L.TRUNK_GAP - L.V_GAP / 2
      : prevItem
        ? prevItem.y - L.V_GAP / 2
        : -L.TRUNK_GAP + L.V_GAP / 2;
  const x = col.x + depth * L.INDENT;
  return {
    ...base,
    parentId,
    col: col.value,
    order,
    depth,
    newColumn: false,
    line: { x, y, w: Math.max(60, col.w - depth * L.INDENT) },
    colLine: null,
  };
}

/** Shift + 右键拖的落点：dayGhost 是目标那天现在没显示（没有事）时，主干上临时标出来的位置 */
export interface DayMove {
  target: DropTarget;
  dayGhost: { x: number; date: string } | null;
}

/**
 * Shift + 右键拖：换到别的日子。
 * 指针在某天的框上就落在那天、指针所在的位置；在两天之间的空隙里就落在挨着的那一天
 * （默认是上一天 / 下一天，那天现在没有事、没显示也行），放在第一列主干下方（指针在主干上方就放上方）。
 */
export function computeDayMove(
  nodes: NodeMap,
  layout: Layout,
  pointer: { x: number; y: number },
  leftX: number,
  exclude: Set<string>,
): DayMove | null {
  const days = layout.days;
  if (!days.length) return null;
  const inside = days.find((d) => pointer.x >= d.x && pointer.x <= d.x + d.w);
  if (inside) return { target: dropInDay(nodes, inside, pointer, leftX, true, exclude), dayGhost: null };
  let before: DayBox | undefined;
  let after: DayBox | undefined;
  for (const d of days) {
    if (d.x + d.w < pointer.x) before = d;
    else if (d.x > pointer.x && !after) after = d;
  }
  let date: string;
  if (before && after) {
    const hidden = daysBetween(before.date, after.date) - 1;
    if (hidden <= 0) {
      const near = pointer.x - (before.x + before.w) < after.x - pointer.x ? before : after;
      return { target: dropInDay(nodes, near, pointer, leftX, true, exclude), dayGhost: null };
    }
    const mid = (before.x + before.w + after.x) / 2;
    date = pointer.x < mid ? addDays(before.date, 1) : addDays(after.date, -1);
  } else if (before) {
    date = addDays(before.date, 1);
  } else if (after) {
    date = addDays(after.date, -1);
  } else {
    return null;
  }
  const side: Side = pointer.y >= 0 ? 'below' : 'above';
  return {
    target: { date, parentId: null, col: 0, side, order: 0, depth: 0, newColumn: true, line: null, colLine: null },
    dayGhost: { x: pointer.x, date },
  };
}

/** 指针下的节点；被拖的那些和它们的后代不算 */
export function nodeAtPoint(layout: Layout, pointer: { x: number; y: number }, exclude: Set<string>): NodeBox | null {
  for (const b of layout.boxes.values()) {
    if (exclude.has(b.id)) continue;
    if (pointer.x >= b.x && pointer.x <= b.x + b.w && pointer.y >= b.y && pointer.y <= b.y + b.h) return b;
  }
  return null;
}

/**
 * 拖到另一个节点卡片的中间那一段 = 放进它的子项；卡片上下边缘留给插入线（排在它前面、后面）。
 * date：只认这一天的节点（普通拖只在同一天里动）
 */
export function nestTargetAt(
  layout: Layout,
  pointer: { x: number; y: number },
  exclude: Set<string>,
  date?: string,
): NodeBox | null {
  const hit = nodeAtPoint(layout, pointer, exclude);
  if (!hit || (date !== undefined && hit.date !== date)) return null;
  const edge = Math.min(14, Math.max(6, hit.h / 4));
  return pointer.y > hit.y + edge && pointer.y < hit.y + hit.h - edge ? hit : null;
}
