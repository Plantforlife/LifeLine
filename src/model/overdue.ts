// 逾期：日期早于今天、还没做完（今天的事当天都不算逾期）。
// 逾期画布用的是同一份数据的过滤视图：父节点没逾期的子项提到根层级，并记下它的父节点路径。

import type { LNode, NodeMap } from './types';
import { firstLine, isActive } from './types';
import { rootOf } from './tree';

export function isOverdue(n: LNode, today: string): boolean {
  return !!n.date && n.date < today && isActive(n);
}

export function overdueIds(nodes: NodeMap, today: string): string[] {
  return Object.values(nodes)
    .filter((n) => isOverdue(n, today))
    .map((n) => n.id);
}

export interface OverdueView {
  nodes: NodeMap;
  /** 节点 id -> 父节点路径（「买菜 › 」） */
  crumbs: Map<string, string>;
}

export function overdueView(nodes: NodeMap, today: string): OverdueView {
  const out: NodeMap = {};
  const crumbs = new Map<string, string>();
  for (const n of Object.values(nodes)) {
    if (!isOverdue(n, today)) continue;
    const parent = n.parentId ? nodes[n.parentId] : undefined;
    if (parent && isOverdue(parent, today)) {
      out[n.id] = n.collapsed ? { ...n, collapsed: false } : n;
      continue;
    }
    if (parent) {
      const root = rootOf(nodes, n.id);
      const path: string[] = [];
      let p: LNode | undefined = parent;
      while (p) {
        // 只写第一行：父节点下面几行小字不该混进路径里
        path.unshift(firstLine(p.title) || '未命名');
        p = p.parentId ? nodes[p.parentId] : undefined;
      }
      crumbs.set(n.id, path.join(' › ') + ' › ');
      out[n.id] = { ...n, parentId: null, col: root.col, side: root.side, collapsed: false };
    } else {
      out[n.id] = n.collapsed ? { ...n, collapsed: false } : n;
    }
  }
  return { nodes: out, crumbs };
}
