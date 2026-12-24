import type { LNode, NodeMap, Side } from './types';
import { whenKey, whenOf } from './when';

export const byOrder = (a: LNode, b: LNode): number =>
  a.order - b.order || a.createdAt - b.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

export interface TreeIndex {
  /** parentId -> 排好序的子项 */
  children: Map<string, LNode[]>;
  /** date -> 当天的根节点（未排序） */
  roots: Map<string, LNode[]>;
  /** 没有日期的根节点：按大概什么时候分栏，栏里排好序 */
  undated: LNode[];
}

const cache = new WeakMap<NodeMap, TreeIndex>();

function push<K, V>(m: Map<K, V[]>, k: K, v: V) {
  const list = m.get(k);
  if (list) list.push(v);
  else m.set(k, [v]);
}

/** 按 nodes 对象缓存的索引；状态是不可变更新，所以对象没变索引就不用重建 */
export function getIndex(nodes: NodeMap): TreeIndex {
  const hit = cache.get(nodes);
  if (hit) return hit;
  const children = new Map<string, LNode[]>();
  const roots = new Map<string, LNode[]>();
  const undated: LNode[] = [];
  for (const n of Object.values(nodes)) {
    if (n.parentId && nodes[n.parentId]) push(children, n.parentId, n);
    else if (n.date) push(roots, n.date, n);
    else undated.push(n);
  }
  for (const list of children.values()) list.sort(byOrder);
  undated.sort((a, b) => whenOf(a) - whenOf(b) || byOrder(a, b));
  const idx = { children, roots, undated };
  cache.set(nodes, idx);
  return idx;
}

export function kids(nodes: NodeMap, id: string): LNode[] {
  return getIndex(nodes).children.get(id) ?? [];
}

export function isRoot(nodes: NodeMap, n: LNode): boolean {
  return !n.parentId || !nodes[n.parentId];
}

export function rootOf(nodes: NodeMap, id: string): LNode {
  let n = nodes[id];
  while (n.parentId && nodes[n.parentId]) n = nodes[n.parentId];
  return n;
}

/** 看得见的是哪个：收在父节点里的，是最外面那个收起着的祖先 */
export function shownId(nodes: NodeMap, id: string): string {
  let shown = id;
  for (let p = nodes[id]?.parentId ? nodes[nodes[id].parentId as string] : undefined; p; p = p.parentId ? nodes[p.parentId] : undefined) if (p.collapsed) shown = p.id;
  return shown;
}

/** 节点本身加上全部后代，先序 */
export function subtree(nodes: NodeMap, id: string): LNode[] {
  const out: LNode[] = [];
  const walk = (n: LNode) => {
    out.push(n);
    for (const k of kids(nodes, n.id)) walk(k);
  };
  if (nodes[id]) walk(nodes[id]);
  return out;
}

export function isAncestor(nodes: NodeMap, ancestorId: string, id: string): boolean {
  let n = nodes[id];
  while (n && n.parentId) {
    if (n.parentId === ancestorId) return true;
    n = nodes[n.parentId];
  }
  return false;
}

/** 某天、某列、某一侧的根节点，从主干往外排 */
export function stackRoots(nodes: NodeMap, date: string, col: number, side: Side): LNode[] {
  return (getIndex(nodes).roots.get(date) ?? [])
    .filter((r) => r.col === col && r.side === side)
    .sort(byOrder);
}

/** 还没定日子的：大概什么时候那一栏里的根节点，排好序 */
export function undatedIn(nodes: NodeMap, when: number): LNode[] {
  return getIndex(nodes).undated.filter((r) => whenOf(r) === when);
}

/** 归在哪一天；还没定日子的归在哪一栏（when.ts 的 u0…u3） */
export const dayKeyOf = (nodes: NodeMap, id: string): string => nodes[id].date ?? whenKey(whenOf(rootOf(nodes, id)));

/** 某个落点那里的同级节点，排好序 */
export function siblingsAt(nodes: NodeMap, p: { date: string | null; parentId: string | null; col: number; side: Side }): LNode[] {
  if (p.parentId) return kids(nodes, p.parentId);
  return p.date ? stackRoots(nodes, p.date, p.col, p.side) : undatedIn(nodes, whenOf(p));
}

/** 同级节点（含自己），排好序 */
export function siblings(nodes: NodeMap, n: LNode): LNode[] {
  return siblingsAt(nodes, isRoot(nodes, n) ? { ...n, parentId: null } : n);
}

export function rootsOfDay(nodes: NodeMap, date: string): LNode[] {
  return getIndex(nodes).roots.get(date) ?? [];
}

/**
 * 读进来的数据里父子成环（包括自己是自己的父节点）时断开，免得排版和查找祖先时死循环。
 * 界面上的操作不会造成成环，只有坏掉的数据或导入的文件会。返回修好的整份节点和被改动的那些。
 */
export function repairTree(list: LNode[]): { nodes: LNode[]; fixed: LNode[] } {
  const byId = new Map(list.map((n) => [n.id, n]));
  const fixed: LNode[] = [];
  const done = new Set<string>();
  for (const start of list) {
    const path = new Set<string>();
    let cur = byId.get(start.id);
    while (cur && !done.has(cur.id)) {
      path.add(cur.id);
      const pid = cur.parentId;
      if (!pid) break;
      if (path.has(pid)) {
        const repaired = { ...cur, parentId: null };
        byId.set(cur.id, repaired);
        fixed.push(repaired);
        break;
      }
      cur = byId.get(pid);
    }
    for (const id of path) done.add(id);
  }
  return { nodes: fixed.length ? [...byId.values()] : list, fixed };
}
