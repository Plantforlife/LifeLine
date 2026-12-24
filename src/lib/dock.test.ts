import { describe, expect, it } from 'vitest';
import { DOCKS, dockOrigin, dockX, dockY, nearest, readDock, stepDock, uncover, type Dock } from './dock';

const size = { w: 1280, h: 756 };

describe('未定靠在哪', () => {
  it('八个位置各是哪头，认不出来的就是右上', () => {
    expect(DOCKS.map((d) => [dockX(d), dockY(d)].join())).toEqual(['0,0', '0.5,0', '1,0', '0,0.5', '1,0.5', '0,1', '0.5,1', '1,1']);
    expect(dockOrigin('br')).toBe('100% 100%');
    expect(dockOrigin('l')).toBe('0% 50%');
    expect([readDock('b'), readDock(undefined), readDock('中间')]).toEqual(['b', 'tr', 'tr']);
  });

  it('方向键：一格一格走，正中间没有就跨过去，到头不动', () => {
    const go = (at: Dock, ...ds: [number, number][]) => ds.map(([x, y]) => (at = stepDock(at, x, y)));
    expect(go('tl', [1, 0], [1, 0], [1, 0], [0, 1], [0, 1], [0, 1])).toEqual(['t', 'tr', 'tr', 'r', 'br', 'br']);
    expect(stepDock('t', 0, 1)).toBe('b');
    expect(stepDock('r', -1, 0)).toBe('l');
  });

  it('拖到哪里，归最近的那个位置', () => {
    const spots = (w: number, h: number) => DOCKS.map((d) => ({ d, w, h, x: 16 + dockX(d) * (size.w - w - 32), y: 16 + dockY(d) * (size.h - h - 32) }));
    const list = spots(264, 240);
    for (const s of list) expect(nearest(s, list).d).toBe(s.d);
    expect(nearest({ x: 60, y: 40, w: 264, h: 240 }, list).d).toBe('tl');
    expect(nearest({ x: 900, y: 420, w: 264, h: 240 }, list).d).toBe('br');
    // 很宽的一条：挪一点就到中间
    const wide = spots(870, 300);
    expect(nearest({ x: 160, y: 20, w: 870, h: 300 }, wide).d).toBe('t');
    // 靠左右两边时窄一点：看的是左边那条边，不是中心
    const side = wide.map((s) => (s.d === 'l' ? { ...s, w: 560, h: 340, y: 208 } : s));
    expect(nearest({ x: 50, y: 190, w: 870, h: 300 }, side).d).toBe('l');
  });
});

describe('被面板盖住的挪出来', () => {
  const card = { x: 100, y: 100, w: 200, h: 80 };

  it('没盖住就不动', () => {
    expect(uncover(card, { x: 320, y: 16, w: 900, h: 300 }, size)).toEqual({ dx: 0, dy: 0 });
    expect(uncover(card, { x: 16, y: 16, w: 900, h: 84 }, size)).toEqual({ dx: 0, dy: 0 });
  });

  it('面板在右上：往左、往下，哪边近往哪边', () => {
    const cover = { x: 400, y: 16, w: 864, h: 340 };
    expect(uncover({ ...card, x: 300 }, cover, size)).toEqual({ dx: -112, dy: 0 });
    expect(uncover({ ...card, x: 700, y: 300 }, cover, size)).toEqual({ dx: 0, dy: 68 });
    // 左边放不下：只能往下
    expect(uncover({ ...card, x: 230, w: 400 }, cover, size)).toEqual({ dx: 0, dy: 268 });
  });

  it('面板在左上、左下、中间：往没有它的那边', () => {
    expect(uncover({ ...card, x: 260 }, { x: 16, y: 16, w: 264, h: 340 }, size)).toEqual({ dx: 32, dy: 0 });
    expect(uncover({ ...card, y: 420 }, { x: 16, y: 400, w: 864, h: 340 }, size)).toEqual({ dx: 0, dy: -112 });
    expect(uncover({ ...card, x: 540, y: 330 }, { x: 205, y: 16, w: 870, h: 338 }, size)).toEqual({ dx: 0, dy: 36 });
  });

  it('哪边都放不下：往空一点的那一头', () => {
    const tall = { x: 300, y: 60, w: 700, h: 640 };
    expect(uncover(tall, { x: 16, y: 16, w: 864, h: 340 }, size)).toEqual({ dx: 0, dy: 308 });
    expect(uncover(tall, { x: 16, y: 400, w: 864, h: 340 }, size)).toEqual({ dx: 0, dy: -312 });
  });
});
