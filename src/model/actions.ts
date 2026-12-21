// 所有修改都先算成 Change[]（纯函数），再交给 store 应用、保存、进撤销栈。

import type { Change, LNode, NodeMap, Side, Status } from './types';
import { hasCheck, SCHEMA } from './types';
import { newId } from '../lib/order';
import { addDays } from '../lib/dates';
import { getIndex, isAncestor, isRoot, kids, rootsOfDay, siblings, stackRoots, subtree } from './tree';
import { insertOrder, Tx } from './tx';

/** 节点要放到哪里 */
export interface Placement {
  date: string;
  parentId: string | null;
  col: number;
  side: Side;
  order: number;
}

export function makeNode(p: Partial<LNode> & { date: string | null }): LNode {
  const now = Date.now();
  return {
    id: newId(),
    title: '',
    // 很多节点只是记一笔：默认是文字
    type: 'text',
    status: 'todo',
    time: null,
    parentId: null,
    col: 0,
    side: 'below',
    order: 0,
    collapsed: false,
    repeat: null,
    seriesId: null,
    repeatChildren: 'ask',
    priority: 0,
    deadline: null,
    location: '',
    price: null,
    qty: null,
    links: [],
    tags: [],
    color: null,
    createdAt: now,
    updatedAt: now,
    completedAt: null,
    v: SCHEMA,
    reminders: [],
    note: '',
    attachments: [],
    store: '',
    estimate: null,
    ...p,
  };
}

export function nodeAt(p: Placement, extra: Partial<LNode> = {}): LNode {
  return makeNode({ date: p.date, parentId: p.parentId, col: p.col, side: p.side, order: p.order, ...extra });
}

export function applyChanges(nodes: NodeMap, changes: Change[]): NodeMap {
  const next = { ...nodes };
  for (const c of changes) {
    if (c.after) next[c.id] = c.after;
    else delete next[c.id];
  }
  return next;
}

export function invert(changes: Change[]): Change[] {
  return changes
    .slice()
    .reverse()
    .map((c) => ({ id: c.id, before: c.after, after: c.before }));
}

/** 「新节点放哪」：第 1 列主干下方、紧挨主干的位置；leaving 是正要从这天挪走的，当它们不在 */
export function frontPlacement(nodes: NodeMap, date: string, leaving?: Set<string>): Placement {
  const stays = (n: LNode) => !leaving?.has(n.id);
  const roots = rootsOfDay(nodes, date).filter(stays);
  if (!roots.length) return { date, parentId: null, col: 0, side: 'below', order: 0 };
  const col = Math.min(...roots.map((r) => r.col));
  const stack = stackRoots(nodes, date, col, 'below').filter(stays);
  return { date, parentId: null, col, side: 'below', order: stack.length ? stack[0].order - 1 : 0 };
}

/** 紧跟在某节点后面的同级位置（Alt+Enter / Alt 点击） */
export function siblingPlacement(nodes: NodeMap, id: string): { placement: Placement; pre: Change[] } {
  const n = nodes[id];
  const tx = new Tx(nodes);
  const sibs = siblings(nodes, n);
  const i = sibs.findIndex((s) => s.id === id);
  const order = insertOrder(tx, sibs, i + 1);
  const root = isRoot(nodes, n);
  return {
    placement: {
      date: n.date as string,
      parentId: root ? null : n.parentId,
      col: n.col,
      side: n.side,
      order,
    },
    pre: tx.changes(),
  };
}

/** 某节点的最后一个子项位置（Ctrl+Enter / Ctrl 点击）；父节点折叠着就先展开 */
export function childPlacement(nodes: NodeMap, id: string): { placement: Placement; pre: Change[] } {
  const n = nodes[id];
  const ks = kids(nodes, id);
  const tx = new Tx(nodes);
  if (n.collapsed) tx.set(id, { collapsed: false });
  return {
    placement: {
      date: n.date as string,
      parentId: id,
      col: n.col,
      side: n.side,
      order: ks.length ? ks[ks.length - 1].order + 1 : 0,
    },
    pre: tx.changes(),
  };
}

export function createChanges(node: LNode): Change[] {
  return [{ id: node.id, before: null, after: node }];
}

export function updateChanges(nodes: NodeMap, id: string, patch: Partial<LNode>): Change[] {
  if (!nodes[id]) return [];
  const tx = new Tx(nodes);
  tx.set(id, patch);
  return tx.changes();
}

/** 拖动：只改位置和归属，不改日期 */
export function moveChanges(nodes: NodeMap, id: string, p: Placement): Change[] {
  const n = nodes[id];
  if (!n) return [];
  if (p.parentId && (p.parentId === id || isAncestor(nodes, id, p.parentId))) return [];
  const tx = new Tx(nodes);
  const patch: Partial<LNode> = { parentId: p.parentId, order: p.order };
  if (!p.parentId) {
    patch.col = p.col;
    patch.side = p.side;
  }
  tx.set(id, patch);
  if (p.date !== n.date) {
    for (const d of subtree(nodes, id)) tx.set(d.id, { date: p.date });
  }
  return tx.changes();
}

/**
 * 一起拖多个节点：按给定顺序依次排在落点上，连续占用落点和下一个同级之间的位置。
 * 某个节点的祖先也在里面时只移动祖先（后代跟着走）。
 */
export function moveManyChanges(nodes: NodeMap, ids: string[], p: Placement): Change[] {
  const set = new Set(ids);
  const moving = ids.filter((id) => {
    if (!nodes[id]) return false;
    let q = nodes[id].parentId;
    while (q) {
      if (set.has(q)) return false;
      q = nodes[q]?.parentId ?? null;
    }
    return true;
  });
  if (!moving.length) return [];
  if (moving.length === 1) return moveChanges(nodes, moving[0], p);
  if (p.parentId && moving.some((id) => p.parentId === id || isAncestor(nodes, id, p.parentId as string))) return [];
  const sibs = (p.parentId ? kids(nodes, p.parentId) : stackRoots(nodes, p.date, p.col, p.side)).filter((s) => !set.has(s.id));
  const next = sibs.find((s) => s.order > p.order)?.order;
  const step = next !== undefined ? (next - p.order) / moving.length : 1;
  const tx = new Tx(nodes);
  moving.forEach((id, i) => {
    const n = nodes[id];
    const patch: Partial<LNode> = { parentId: p.parentId, order: p.order + i * step };
    if (!p.parentId) {
      patch.col = p.col;
      patch.side = p.side;
    }
    tx.set(id, patch);
    if (p.date !== n.date) for (const d of subtree(nodes, id)) tx.set(d.id, { date: p.date });
  });
  return tx.changes();
}

/** 删除节点和它的全部后代 */
export function deleteChanges(nodes: NodeMap, ids: string[]): Change[] {
  const tx = new Tx(nodes);
  for (const id of ids) for (const n of subtree(nodes, id)) tx.remove(n.id);
  return tx.changes();
}

/** 只改完成状态（不处理重复事项；重复事项走 recurrence.resolveStatus）。没有勾选框的类型跳过 */
export function statusChanges(nodes: NodeMap, ids: string[], status: Status): Change[] {
  const tx = new Tx(nodes);
  for (const id of ids) {
    const n = nodes[id];
    if (!n || !hasCheck(n) || n.status === status) continue;
    tx.set(id, { status, completedAt: status === 'done' ? tx.now : null });
  }
  return tx.changes();
}

/** 空格：全都完成了就取消完成，否则全部标为完成 */
export function toggleTarget(nodes: NodeMap, ids: string[]): Status | null {
  const list = ids.map((id) => nodes[id]).filter((n) => n && hasCheck(n));
  if (!list.length) return null;
  return list.every((n) => n.status === 'done') ? 'todo' : 'done';
}

export function toggleDoneChanges(nodes: NodeMap, ids: string[]): Change[] {
  const target = toggleTarget(nodes, ids);
  return target ? statusChanges(nodes, ids, target) : [];
}

/** Tab：变成上一个同级节点的最后一个子项 */
export function indentChanges(nodes: NodeMap, id: string): Change[] {
  const n = nodes[id];
  if (!n) return [];
  const sibs = siblings(nodes, n);
  const i = sibs.findIndex((s) => s.id === id);
  if (i <= 0) return [];
  const prev = sibs[i - 1];
  const pk = kids(nodes, prev.id);
  const tx = new Tx(nodes);
  if (prev.collapsed) tx.set(prev.id, { collapsed: false });
  tx.set(id, { parentId: prev.id, order: pk.length ? pk[pk.length - 1].order + 1 : 0 });
  return tx.changes();
}

/** Shift+Tab：升一级，排在原父节点后面 */
export function outdentChanges(nodes: NodeMap, id: string): Change[] {
  const n = nodes[id];
  if (!n || isRoot(nodes, n)) return [];
  const parent = nodes[n.parentId as string];
  const tx = new Tx(nodes);
  const psibs = siblings(nodes, parent);
  const pi = psibs.findIndex((s) => s.id === parent.id);
  const order = insertOrder(tx, psibs, pi + 1);
  const toRoot = isRoot(nodes, parent);
  const patch: Partial<LNode> = { parentId: toRoot ? null : parent.parentId, order };
  if (toRoot) {
    patch.col = parent.col;
    patch.side = parent.side;
  }
  tx.set(id, patch);
  return tx.changes();
}

/**
 * 改日期（只能在属性浮层里改）：连同后代移到新日期，按「新节点放哪」的规则放。
 * 子项改了日期就脱离原父节点，在新日期成为独立节点。未定的节点定了日期也走这里。
 */
export function dateChanges(nodes: NodeMap, id: string, date: string): Change[] {
  return toDays(nodes, [{ id, date }]);
}

/**
 * 好几个一起改日期，各去各的日子：按顺序一个个放到那天的最前面（后放的更靠前，和一个个改的结果一样）。
 * 每一天的落点只算一次，几百个一起改也不卡。ids 里不能有谁是谁的子项。
 */
function toDays(nodes: NodeMap, moves: { id: string; date: string }[]): Change[] {
  const list = moves.filter((m) => nodes[m.id] && nodes[m.id].date !== m.date);
  const leaving = new Set(list.map((m) => m.id));
  const spots = new Map<string, Placement>();
  const tx = new Tx(nodes);
  for (const { id, date } of list) {
    const p = spots.get(date) ?? frontPlacement(nodes, date, leaving);
    tx.set(id, { date, parentId: null, col: p.col, side: p.side, order: p.order });
    for (const d of subtree(nodes, id).slice(1)) tx.set(d.id, { date });
    spots.set(date, { ...p, order: p.order - 1 });
  }
  return tx.changes();
}

/** 已经有祖先也在里面的去掉（它们跟着祖先走） */
function topsOf(nodes: NodeMap, ids: string[]): string[] {
  const set = new Set(ids);
  return ids.filter((id) => {
    let p = nodes[id]?.parentId;
    while (p) {
      if (set.has(p)) return false;
      p = nodes[p]?.parentId ?? null;
    }
    return !!nodes[id];
  });
}

/** 各自提前 / 推后几天（没有日期的不动） */
export function shiftChanges(nodes: NodeMap, ids: string[], delta: number): Change[] {
  return toDays(
    nodes,
    topsOf(nodes, ids).flatMap((id) => (nodes[id].date ? [{ id, date: addDays(nodes[id].date as string, delta) }] : [])),
  );
}

/** 批量改日期（逾期画布里「改到今天」）；已经是另一个被改节点的后代的跳过 */
export function datesChanges(nodes: NodeMap, ids: string[], date: string): Change[] {
  return toDays(
    nodes,
    topsOf(nodes, ids).map((id) => ({ id, date })),
  );
}

/** 把一串修改合并成每个节点一条 */
export function mergeChanges(base: NodeMap, changes: Change[]): Change[] {
  const after = new Map<string, LNode | null>();
  for (const c of changes) after.set(c.id, c.after);
  const out: Change[] = [];
  for (const [id, a] of after) {
    const b = base[id] ?? null;
    if (b !== a) out.push({ id, before: b, after: a });
  }
  return out;
}

/** 未定面板里的根节点，排好序 */
export function undatedRoots(nodes: NodeMap): LNode[] {
  return getIndex(nodes).undated;
}

/** 移到未定：连同后代变成没日期，依次排在未定面板最后 */
export function undateChanges(nodes: NodeMap, ids: string[]): Change[] {
  const list = undatedRoots(nodes);
  let order = list.length ? list[list.length - 1].order + 1 : 0;
  const tx = new Tx(nodes);
  for (const id of topsOf(nodes, ids)) {
    if (nodes[id].date === null) continue;
    tx.set(id, { date: null, parentId: null, col: 0, side: 'below', order: order++ });
    for (const d of subtree(nodes, id).slice(1)) tx.set(d.id, { date: null });
  }
  return tx.changes();
}

/** 在未定面板最后新建一个节点 */
export function undatedNode(nodes: NodeMap, title: string): LNode {
  const list = undatedRoots(nodes);
  return makeNode({ date: null, title, order: list.length ? list[list.length - 1].order + 1 : 0 });
}

/** 子项进度：只算有勾选框的子项（文字、日程没有完成这回事） */
export function progressOf(nodes: NodeMap, id: string): { done: number; total: number } | null {
  const ks = kids(nodes, id).filter(hasCheck);
  if (!ks.length) return null;
  return { done: ks.filter((k) => k.status === 'done').length, total: ks.length };
}

/** 放进某个节点的子项（Ctrl + 右键拖到节点上）：按给定顺序排在它最后，日期跟着它 */
export function nestChanges(nodes: NodeMap, ids: string[], targetId: string): Change[] {
  const t = nodes[targetId];
  if (!t || t.date === null) return [];
  if (ids.some((id) => id === targetId || isAncestor(nodes, id, targetId))) return [];
  const { placement, pre } = childPlacement(nodes, targetId);
  const base = applyChanges(nodes, pre);
  const moves = ids.length > 1 ? moveManyChanges(base, ids, placement) : moveChanges(base, ids[0], placement);
  if (!moves.length) return [];
  return mergeChanges(nodes, [...pre, ...moves]);
}
