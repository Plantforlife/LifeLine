// 新手教程的几何：说明放在哪，盖住全屏的那层在哪里开洞。都是窗口坐标。

import type { Box } from '../../lib/dock';

export interface Point {
  x: number;
  y: number;
}

export const grow = (b: Box, by: number): Box => ({ x: b.x - by, y: b.y - by, w: b.w + by * 2, h: b.h + by * 2 });
export const middle = (b: Box): Point => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });
export const inside = (b: Box, { x, y }: Point) => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h;
/** 把几块都框进去 */
export function around(list: Box[]): Box {
  const [x, y] = [Math.min(...list.map((b) => b.x)), Math.min(...list.map((b) => b.y))];
  return { x, y, w: Math.max(...list.map((b) => b.x + b.w)) - x, h: Math.max(...list.map((b) => b.y + b.h)) - y };
}

/** 两块叠着多大 */
const overlap = (a: Box, b: Box) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));

/** 说明离它多远 */
const GAP = 20;

/** 下面、上面、右边、左边 */
const BELOW = [0, 1, 2, 3];
const BESIDE = [2, 3, 1, 0];

/**
 * 说明贴着 by 放：先看下面，再上面、右边、左边（beside：先看两边），对准 focus 的中间；放得下又什么都不挡的第一个。
 * 都不行就挡得最少的那个。by 是 null：底下中间。way 是第几个地方；原来在 stay 那里，只要不挡就不挪
 */
export function seat(
  by: Box | null,
  card: { w: number; h: number },
  room: Box,
  { focus = by, avoid = [], stay = -1, beside }: { focus?: Box | null; avoid?: Box[]; stay?: number; beside?: boolean } = {},
): Point & { way: number } {
  const keep = (x: number, y: number): Point => ({
    x: Math.max(room.x, Math.min(x, room.x + room.w - card.w)),
    y: Math.max(room.y, Math.min(y, room.y + room.h - card.h)),
  });
  if (!by || !focus) return { ...keep(room.x + (room.w - card.w) / 2, room.y + room.h), way: 0 };
  const c = middle(focus);
  const [x, y] = [c.x - card.w / 2, c.y - card.h / 2];
  const ways = [keep(x, by.y + by.h + GAP), keep(x, by.y - GAP - card.h), keep(by.x + by.w + GAP, y), keep(by.x - GAP - card.w, y)];
  const cost = ways.map((p) => [by, ...avoid].reduce((sum, b) => sum + overlap({ ...p, ...card }, b), 0));
  const best = (beside ? BESIDE : BELOW).reduce((a, b) => (cost[b] < cost[a] - 1 ? b : a));
  const way = ways[stay] && cost[stay] <= cost[best] + 1 ? stay : best;
  return { ...ways[way], way };
}

const n = (v: number) => Math.round(v * 10) / 10;

/** 圆角的洞 */
function hole({ x, y, w, h }: Box, round: number): string {
  if (w < 1 || h < 1) return '';
  const r = Math.min(round, w / 2, h / 2);
  const turn = (dx: number, dy: number) => `a${n(r)} ${n(r)} 0 0 1 ${n(dx)} ${n(dy)}`;
  return `M${n(x + r)} ${n(y)}h${n(w - 2 * r)}${turn(r, r)}v${n(h - 2 * r)}${turn(-r, r)}h${n(2 * r - w)}${turn(-r, -r)}v${n(2 * r - h)}${turn(r, -r)}z`;
}

/** 盖住整个窗口，只露出这几块（fill-rule 用 evenodd） */
export const veil = (w: number, h: number, holes: Box[], round: number) => `M0 0H${n(w)}V${n(h)}H0z${holes.map((b) => hole(b, round)).join('')}`;

/** 从 a 走到 b 的半路上 */
export const between = (a: Box, b: Box, k: number): Box => ({ x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, w: a.w + (b.w - a.w) * k, h: a.h + (b.h - a.h) * k });
/** 从它的正中间长出来 */
export const seed = (b: Box): Box => ({ ...middle(b), w: 0, h: 0 });
