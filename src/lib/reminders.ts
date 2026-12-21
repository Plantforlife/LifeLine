// 到时刻发通知：待办（还没完成的）和日程，有日期和时刻的，到点提醒一次。
// 0.3 的「提前多少分钟提醒」不再用（数据里的 reminders 字段原样保留）；设置里可以整个关掉。

import type { LNode, NodeMap } from '../model/types';

export interface Fire {
  id: string;
  at: number;
}

/** 这个节点什么时候提醒；不提醒返回 null */
export function fireTime(n: LNode): number | null {
  if (!n.date || !n.time) return null;
  if (n.type === 'todo') {
    if (n.status === 'done') return null;
  } else if (n.type !== 'event') {
    return null;
  }
  const [y, m, d] = n.date.split('-').map(Number);
  const [hh, mm] = n.time.split(':').map(Number);
  return new Date(y, m - 1, d, hh, mm).getTime();
}

export const fireKey = (f: Fire): string => `${f.id}|${f.at}`;

/** 在 (from, to] 之间到点的提醒，按时间排 */
export function dueBetween(nodes: NodeMap, from: number, to: number): Fire[] {
  const out: Fire[] = [];
  for (const n of Object.values(nodes)) {
    const at = fireTime(n);
    if (at !== null && at > from && at <= to) out.push({ id: n.id, at });
  }
  return out.sort((a, b) => a.at - b.at);
}
