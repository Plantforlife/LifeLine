// 未定靠在画布的哪里：四个角、四条边的中间。胶囊、清单、放大的小时间轴都贴着那里，也从那里长出来。

export const DOCKS = ['tl', 't', 'tr', 'l', 'r', 'bl', 'b', 'br'] as const;
export type Dock = (typeof DOCKS)[number];
export const DOCK: Dock = 'tr';

export const DOCK_NAMES: Record<Dock, string> = { tl: '左上', t: '上边', tr: '右上', l: '左边', r: '右边', bl: '左下', b: '下边', br: '右下' };

/** 横着、竖着各靠哪头：0 是左、上，0.5 是中间，1 是右、下 */
export const dockX = (at: Dock): number => (at.includes('l') ? 0 : at.includes('r') ? 1 : 0.5);
export const dockY = (at: Dock): number => (at.includes('t') ? 0 : at.includes('b') ? 1 : 0.5);
const dockOf = (x: number, y: number) => DOCKS.find((d) => dockX(d) === x && dockY(d) === y);

/** 从哪一点长出来、收回去（transform-origin、object-position 用） */
export const dockOrigin = (at: Dock): string => `${dockX(at) * 100}% ${dockY(at) * 100}%`;

export const readDock = (v: unknown): Dock => DOCKS.find((d) => d === v) ?? DOCK;

/** 往一个方向挪一格；那边没有了就不动 */
export function stepDock(at: Dock, dx: number, dy: number): Dock {
  const go = (v: number, d: number) => Math.min(1, Math.max(0, v + d / 2));
  // 正中间没有位置：上下左右走到那里就跨过去
  return dockOf(go(dockX(at), dx), go(dockY(at), dy)) ?? dockOf(go(dockX(at), dx * 2), go(dockY(at), dy * 2)) ?? at;
}

interface Size {
  w: number;
  h: number;
}
export interface Box extends Size {
  x: number;
  y: number;
}

/** 拖到这里松手，离哪一块最近：要靠哪条边，就看两块的那条边差多远 */
export function nearest<T extends Box & { d: Dock }>(box: Box, spots: T[]): T {
  const far = (s: T) => {
    const [ax, ay] = [dockX(s.d), dockY(s.d)];
    return Math.hypot(s.x + ax * s.w - box.x - ax * box.w, s.y + ay * s.h - box.y - ay * box.h);
  };
  return spots.reduce((a, b) => (far(b) < far(a) ? b : a));
}

/** 这一块被面板盖住了：往哪边挪、挪多少最快露出来。哪边都放不下就往上下宽的那一头 */
export function uncover(box: Box, cover: Box, size: Size): { dx: number; dy: number } {
  const [gap, edge] = [12, 12];
  if (box.x >= cover.x + cover.w || box.x + box.w <= cover.x || box.y >= cover.y + cover.h || box.y + box.h <= cover.y) return { dx: 0, dy: 0 };
  const left = cover.x - gap - box.w - box.x;
  const right = cover.x + cover.w + gap - box.x;
  const up = cover.y - gap - box.h - box.y;
  const down = cover.y + cover.h + gap - box.y;
  const ways = [
    { dx: left, dy: 0, ok: box.x + left >= edge },
    { dx: right, dy: 0, ok: box.x + right + box.w <= size.w - edge },
    { dx: 0, dy: up, ok: box.y + up >= edge },
    { dx: 0, dy: down, ok: box.y + down + box.h <= size.h - edge },
  ];
  const fits = ways.filter((w) => w.ok).sort((a, b) => Math.abs(a.dx + a.dy) - Math.abs(b.dx + b.dy))[0];
  const { dx, dy } = fits ?? (cover.y > size.h - cover.y - cover.h ? ways[2] : ways[3]);
  return { dx, dy };
}
