import { describe, expect, it } from 'vitest';
import { around, between, seat, seed, veil } from './place';

const room = { x: 16, y: 56, w: 1000, h: 600 };
const card = { w: 300, h: 100 };

describe('说明放哪', () => {
  it('先放下面，对准中间', () => {
    expect(seat({ x: 400, y: 200, w: 200, h: 100 }, card, room)).toEqual({ x: 350, y: 320, way: 0 });
  });

  it('下面放不下就上面', () => {
    const p = seat({ x: 400, y: 500, w: 200, h: 120 }, card, room);
    expect([p.way, p.y]).toEqual([1, 380]);
  });

  it('上下都放不下去旁边；对着要点的那一行，不出窗口', () => {
    const p = seat({ x: 300, y: 100, w: 340, h: 520 }, card, room, { focus: { x: 300, y: 120, w: 340, h: 30 } });
    expect(p).toEqual({ x: 660, y: 85, way: 2 });
    expect(seat({ x: 660, y: 100, w: 340, h: 520 }, card, room).way).toBe(3);
  });

  it('别的地方也别挡', () => {
    const by = { x: 400, y: 200, w: 200, h: 100 };
    expect(seat(by, card, room, { avoid: [{ x: 300, y: 310, w: 400, h: 200 }] }).way).toBe(1);
  });

  it('原来在的那边还放得下就不挪', () => {
    const by = { x: 400, y: 250, w: 200, h: 100 };
    expect(seat(by, card, room, { stay: 1 }).way).toBe(1);
    expect(seat({ ...by, y: 60 }, card, room, { stay: 1 }).way).toBe(0);
  });

  it('让它先放两边', () => {
    const by = { x: 400, y: 250, w: 200, h: 100 };
    expect(seat(by, card, room, { beside: true }).way).toBe(2);
    expect(seat({ ...by, x: 700 }, card, room, { beside: true }).way).toBe(3);
  });

  it('不贴着谁：底下中间', () => {
    expect(seat(null, card, room)).toMatchObject({ x: 366, y: 556 });
  });
});

describe('开洞', () => {
  it('没有洞就是盖满；每个洞一圈', () => {
    expect(veil(100, 50, [], 14)).toBe('M0 0H100V50H0z');
    expect(veil(100, 50, [{ x: 10, y: 10, w: 40, h: 20 }], 14).match(/M/g)).toHaveLength(2);
    expect(veil(100, 50, [seed({ x: 10, y: 10, w: 40, h: 20 })], 14)).toBe('M0 0H100V50H0z');
  });

  it('换地方时从旧的走到新的', () => {
    const [a, b] = [{ x: 0, y: 0, w: 10, h: 10 }, { x: 100, y: 50, w: 30, h: 20 }];
    expect(between(a, b, 0)).toEqual(a);
    expect(between(a, b, 1)).toEqual(b);
    expect(around([a, b])).toEqual({ x: 0, y: 0, w: 130, h: 70 });
  });
});
