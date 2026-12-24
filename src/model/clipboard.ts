// 复制、剪切、粘贴：节点连同子项一起复制；粘贴时换成新的 id，排在落点上，日期跟着落点。
// 从别的程序复制来的文字：整段都是列表就按缩进拆成一棵节点树，别的变成一个文字节点。

import type { Change, LNode, NodeMap, NodeType, Status } from './types';
import { newId } from '../lib/order';
import { isAncestor, kids, siblingsAt } from './tree';
import type { Placement } from './actions';

export interface Clip {
  /** 最上层的节点 id（按给定顺序）；后代跟着它们 */
  roots: string[];
  /** 全部节点（含后代）复制那一刻的样子 */
  nodes: LNode[];
  /** 写进系统剪贴板的文字：一个节点就是它的正文、备注，多个是 Markdown 列表 */
  text: string;
}

export function makeClip(nodes: NodeMap, ids: string[]): Clip | null {
  const tops = ids.filter((id) => nodes[id] && !ids.some((o) => o !== id && isAncestor(nodes, o, id)));
  if (!tops.length) return null;
  const all: LNode[] = [];
  const lines: string[] = [];
  const textOf = (n: LNode) => (n.note ? `${n.title}\n${n.note}` : n.title);
  for (const id of tops) {
    const walk = (n: LNode, depth: number) => {
      all.push(n);
      const pad = '  '.repeat(depth);
      textOf(n).split('\n').forEach((line, i) => lines.push(i === 0 ? `${pad}- ${line}` : `${pad}  ${line}`));
      for (const k of kids(nodes, n.id)) walk(k, depth + 1);
    };
    walk(nodes[id], 0);
  }
  const single = all.length === 1;
  return { roots: tops, nodes: all, text: single ? textOf(all[0]) : lines.join('\n') };
}

/** 粘贴：最上层的节点从 p 开始依次排开（占用 p 和下一个同级之间的位置），后代照原样挂在它们下面 */
export function pasteChanges(nodes: NodeMap, clip: Clip, p: Placement, now: number = Date.now()): Change[] {
  const idMap = new Map<string, string>();
  for (const n of clip.nodes) idMap.set(n.id, newId());
  const roots = clip.roots.filter((id) => idMap.has(id));
  if (!roots.length) return [];
  const sibs = siblingsAt(nodes, p);
  const next = sibs.find((s) => s.order > p.order)?.order;
  const step = next !== undefined ? (next - p.order) / roots.length : 1;
  const rootSet = new Set(roots);
  const out: Change[] = [];
  for (const n of clip.nodes) {
    const id = idMap.get(n.id) as string;
    const top = rootSet.has(n.id);
    const i = roots.indexOf(n.id);
    const clone: LNode = {
      ...n,
      id,
      date: p.date,
      parentId: top ? p.parentId : (idMap.get(n.parentId as string) ?? null),
      col: top ? p.col : n.col,
      side: top ? p.side : n.side,
      order: top ? p.order + i * step : n.order,
      // 复制出来的是新的一件事：不接着原来那一串重复
      seriesId: null,
      createdAt: now,
      updatedAt: now,
    };
    out.push({ id, before: null, after: clone });
  }
  return out;
}

export interface OutlineItem {
  depth: number;
  title: string;
  type: NodeType;
  status: Status;
}

/** 列表的一行：缩进、记号（- * + • 1. 1) 1、）、可以带 [ ] / [x]、文字 */
const ITEM = /^([ \t]*)(?:[-*+•·](?=\s|$)|\d{1,3}(?:[.)](?=\s|$)|、))[ \t]*(?:\[([ xX])\](?=\s|$)[ \t]*)?(.*)$/;
/** 一次最多拆这么多条：再多多半是贴错了，当一段文字处理 */
const OUTLINE_MAX = 500;
const indentOf = (s: string) => [...s].reduce((w, ch) => w + (ch === '\t' ? 4 : 1), 0);

/**
 * 把一段列表（从 Obsidian、记事本、别的清单里复制来的）认成一棵树：按缩进分层，[ ] / [x] 是待办。
 * 整段都得是列表，而且至少两条；夹着普通段落的不算，返回 null。
 * 比列表项缩进更深的普通行是上一条的正文（我们自己复制多行正文时就是这样写的）。
 */
export function parseOutline(text: string): OutlineItem[] | null {
  const out: (OutlineItem & { indent: number })[] = [];
  const stack: number[] = [];
  let blanks = 0;
  for (const line of text.replace(/\r\n?/g, '\n').split('\n')) {
    if (!line.trim()) {
      blanks += 1;
      continue;
    }
    const last = out[out.length - 1];
    const m = line.match(ITEM);
    if (!m) {
      const pad = line.match(/^[ \t]*/)![0];
      if (!last || indentOf(pad) <= last.indent) return null;
      last.title += '\n'.repeat(blanks + 1) + line.trim();
      blanks = 0;
      continue;
    }
    blanks = 0;
    const indent = indentOf(m[1]);
    while (stack.length && indent <= stack[stack.length - 1]) stack.pop();
    const depth = stack.length;
    stack.push(indent);
    const box = m[2];
    out.push({ indent, depth, title: m[3].trimEnd(), type: box === undefined ? 'text' : 'todo', status: box && box !== ' ' ? 'done' : 'todo' });
    if (out.length > OUTLINE_MAX) return null;
  }
  // 空的列表项（光一个横杠）不要；它下面有子项时留着，不然子项没地方挂
  const list = out.filter((x, i) => x.title.trim() || (out[i + 1]?.depth ?? 0) > x.depth);
  return list.length >= 2 ? list.map(({ depth, title, type, status }) => ({ depth, title, type, status })) : null;
}

/** 认出来的列表做成一份剪贴内容，和自己复制的节点一样粘贴 */
export function outlineClip(items: OutlineItem[], make: (p: Partial<LNode> & { date: string | null }) => LNode, now: number = Date.now()): Clip {
  const nodes: LNode[] = [];
  const roots: string[] = [];
  const path: LNode[] = [];
  items.forEach((it, i) => {
    path.length = Math.min(path.length, it.depth);
    const parent = path[path.length - 1];
    const n = make({
      date: null,
      title: it.title,
      type: it.type,
      status: it.status,
      completedAt: it.status === 'done' ? now : null,
      parentId: parent?.id ?? null,
      order: i,
    });
    nodes.push(n);
    path.push(n);
    if (!parent) roots.push(n.id);
  });
  return { roots, nodes, text: '' };
}

/** 从别的程序粘贴进来的文字：变成一个文字节点 */
export function textNode(text: string, p: Placement, make: (p: Partial<LNode> & { date: string | null }) => LNode): LNode {
  return make({ date: p.date, parentId: p.parentId, col: p.col, side: p.side, order: p.order, title: text.replace(/\r\n?/g, '\n').trim(), type: 'text' });
}
