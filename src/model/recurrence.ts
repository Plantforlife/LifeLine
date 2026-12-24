// 勾完成时处理重复事项（只有待办能重复）：
// - 同一时间只有一个实例。完成时，在下一次的日子、同一列同一侧同一序号生成新实例。
// - 晚完成就跳过错过的日子：从「原定日期」和「完成那天」中较晚的一天往后找。
// - 有子项时问要不要带过去（可以记住这一串的选择）。

import type { Change, LNode, NodeMap, Status } from './types';
import { hasCheck, isActive } from './types';
import { between, newId } from '../lib/order';
import { nextOccurrence } from '../lib/recur';
import { addDays, daysBetween, todayKey } from '../lib/dates';
import { isRoot, kids, stackRoots } from './tree';
import { frontPlacement, type Placement } from './actions';
import { Tx } from './tx';

export interface StatusAnswers {
  /** 子项要不要带到下一次 */
  children?: 'carry' | 'skip';
  /** 这一串以后都这样，不再问 */
  remember?: boolean;
}

export interface StatusQuestion {
  kind: 'children';
  /** 问的是哪些节点 */
  about: string[];
  /** 下一次的日期（问子项时显示用） */
  nextDate?: string | null;
}

export type StatusResult = { question: StatusQuestion } | { changes: Change[] };

/** 下一次的位置：同一列、同一侧、同一个序号；子项生成的下一次放到「新节点放哪」的位置 */
function nextPlacement(nodes: NodeMap, n: LNode, date: string): Placement {
  if (!isRoot(nodes, n) || !n.date) return frontPlacement(nodes, date);
  const stack = stackRoots(nodes, n.date, n.col, n.side);
  const idx = Math.max(0, stack.findIndex((s) => s.id === n.id));
  const target = stackRoots(nodes, date, n.col, n.side);
  const i = Math.min(idx, target.length);
  return { date, parentId: null, col: n.col, side: n.side, order: between(target[i - 1]?.order, target[i]?.order) };
}

/** 这一串里还有没做的实例（不算 n 自己）就不再生成 */
function hasPending(nodes: NodeMap, n: LNode): boolean {
  const sid = n.seriesId ?? n.id;
  return Object.values(nodes).some((x) => x.id !== n.id && (x.seriesId ?? x.id) === sid && isActive(x));
}

/**
 * 下一次的编号由「哪一串、哪一天」定下来：两台设备断着网各自勾了完成，合到一起还是同一条，不会变成两份。
 * 这个编号已经有了（比如之前那次还在）就另起一个。
 */
function nextId(tx: Tx, from: string, date: string): string {
  const id = `${from.split('@')[0]}@${date}`;
  return tx.get(id) ? newId() : id;
}

export function nextDateOf(n: LNode, today: string = todayKey()): string | null {
  if (!n.repeat || !n.date) return null;
  return nextOccurrence(n.repeat, n.date > today ? n.date : today);
}

export function resolveStatus(
  nodes: NodeMap,
  ids: string[],
  status: Status,
  answers: StatusAnswers = {},
  today: string = todayKey(),
): StatusResult {
  const targets = [...new Set(ids)].map((id) => nodes[id]).filter((n): n is LNode => !!n && hasCheck(n) && n.status !== status);
  if (!targets.length) return { changes: [] };

  const repeating = targets.filter((n) => n.repeat && n.date && n.type === 'todo');
  const spawning = status === 'done' ? repeating.filter((n) => !hasPending(nodes, n)) : [];

  const asking = spawning.filter((n) => n.repeatChildren === 'ask' && kids(nodes, n.id).length > 0);
  if (asking.length === 1 && !answers.children) {
    const n = asking[0];
    return { question: { kind: 'children', about: [n.id], nextDate: nextDateOf(n, today) } };
  }

  const tx = new Tx(nodes);
  for (const n of targets) {
    tx.set(n.id, { status, completedAt: status === 'done' ? tx.now : null });
  }

  let work = nodes;
  for (const n of spawning) {
    const date = nextDateOf(n, today);
    if (!date) continue;
    const seriesId = n.seriesId ?? n.id;
    let choice = n.repeatChildren;
    if (choice === 'ask') choice = asking.includes(n) ? (answers.children ?? 'carry') : 'carry';
    const remembered = asking.includes(n) && answers.remember ? choice : n.repeatChildren;
    if (n.seriesId !== seriesId || remembered !== n.repeatChildren) tx.set(n.id, { seriesId, repeatChildren: remembered });

    const p = nextPlacement(work, n, date);
    // 截止日期跟着平移：原来比计划日晚几天，下一次也晚几天
    const deadline = n.deadline && n.date ? addDays(date, daysBetween(n.date, n.deadline)) : null;
    const clone: LNode = {
      ...n,
      id: nextId(tx, seriesId, date),
      status: 'todo',
      completedAt: null,
      date,
      deadline,
      parentId: null,
      col: p.col,
      side: p.side,
      order: p.order,
      seriesId,
      repeatChildren: remembered,
      createdAt: tx.now,
      updatedAt: tx.now,
    };
    tx.create(clone);
    work = { ...work, [clone.id]: clone };

    if (choice === 'carry') {
      const copyKids = (fromId: string, toId: string) => {
        for (const k of kids(nodes, fromId)) {
          const c: LNode = {
            ...k,
            id: nextId(tx, k.id, date),
            status: 'todo',
            completedAt: null,
            date,
            parentId: toId,
            repeat: null,
            seriesId: null,
            createdAt: tx.now,
            updatedAt: tx.now,
          };
          tx.create(c);
          copyKids(k.id, c.id);
        }
      };
      copyKids(n.id, clone.id);
    }
  }
  return { changes: tx.changes() };
}

/** 这一串的全部实例，按日期排 */
export function seriesOf(nodes: NodeMap, n: LNode): LNode[] {
  const sid = n.seriesId ?? n.id;
  return Object.values(nodes)
    .filter((x) => (x.seriesId ?? x.id) === sid && (x.repeat || x.seriesId))
    .sort((a, b) => (a.date ?? '').localeCompare(b.date ?? '') || a.createdAt - b.createdAt);
}
