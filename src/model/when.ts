// 还没定日子的事，大概什么时候做。
// 记在最外层那个节点的 col 上：没有日子就没有「第几列」，正好空着，数据格式不用变。
// 排到某一天、又移回来，就从「没想好」重新开始。

import type { LNode } from './types';

export interface When {
  /** 存在 col 里的数，也是从左到右（手机上从上到下）的顺序 */
  col: number;
  label: string;
  /** 这一栏空着时写的话 */
  hint: string;
}

export const WHENS: readonly When[] = [
  { col: 0, label: '没想好', hint: '先记下来' },
  { col: 1, label: '最近', hint: '有空就做' },
  { col: 2, label: '过阵子', hint: '不着急' },
  { col: 3, label: '以后', hint: '有机会再说' },
];

/** 在哪一栏。认不出来的（别处写进来的数）都算没想好 */
export const whenOf = (n: Pick<LNode, 'col'>): number => (WHENS[n.col] ? n.col : 0);

/** 排版里用的「日子」：u0、u1…… 和真的日期（2026-12-23）不会混 */
export const whenKey = (col: number): string => `u${col}`;
/** 反过来：u2 是第 2 栏；真的日期是 null */
export const whenOfKey = (key: string): number | null => (key[0] === 'u' ? Number(key.slice(1)) : null);
