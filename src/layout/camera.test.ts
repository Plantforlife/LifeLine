import { describe, expect, it } from 'vitest';
import { lerpView, rasterScale, rebase, samePlace, seen, stayPut, viewGap, zoomAround, type View } from './camera';
import { addDays } from '../lib/dates';
import { computeLayout } from './layout';
import { computeOverview, overviewAsLayout } from './overview';
import { map, n, TODAY } from '../test/helpers';

/** 屏幕上的 p 现在对着画布上的哪一点 */
const under = (v: View, p: number) => (p - v.panX) / v.zoom;
/** 以屏幕上的 (f, f) 为中心放大 k 倍 */
const zoomed = (v: View, f: number, k: number): View => zoomAround(v, { x: f, y: f }, v.zoom * k);

describe('缩放、平移动画', () => {
  it('缩放的每一步，指针下的那一点都不动，离今天多远都一样', () => {
    for (const panX of [0, 800, -60_000, 250_000]) {
      const a: View = { panX, panY: 300, zoom: 1 };
      for (const k of [0.3, 0.86, 1.16, 2]) {
        const b = zoomed(a, 640, k);
        for (let i = 0; i <= 10; i++) expect(under(lerpView(a, b, i / 10), 640)).toBeCloseTo(under(a, 640), 6);
      }
    }
  });

  it('两头就是起点和终点；比例不变时匀着走', () => {
    const a: View = { panX: 10, panY: 20, zoom: 0.5 };
    const b: View = { panX: -300, panY: 80, zoom: 1.4 };
    expect(lerpView(a, b, 0)).toEqual(a);
    const end = lerpView(a, b, 1);
    expect(end.panX).toBeCloseTo(b.panX);
    expect(end.zoom).toBeCloseTo(b.zoom);
    expect(lerpView(a, { ...b, zoom: 0.5 }, 0.25)).toEqual({ panX: -67.5, panY: 35, zoom: 0.5 });
  });

  it('还差多少看屏幕上差多少像素：离今天很远时也不会拖着尾巴不停', () => {
    const near: View = { panX: 0, panY: 0, zoom: 1 };
    const far: View = { panX: -200_000, panY: 0, zoom: 1 };
    const gap = (v: View) => viewGap(v, zoomed(v, 500, 1.001), 1600, 900);
    expect(gap(near)).toBeCloseTo(1.1, 1);
    expect(gap(far)).toBeCloseTo(gap(near), 6);
    expect(viewGap(near, near, 1600, 900)).toBe(0);
  });

  it('以一点为中心缩放：那一点对着的地方不变；视口看得见的范围跟着变', () => {
    const a: View = { panX: 100, panY: 50, zoom: 1 };
    const b = zoomAround(a, { x: 300, y: 200 }, 0.5);
    expect([under(b, 300), (200 - b.panY) / b.zoom]).toEqual([under(a, 300), 150]);
    expect(seen(a, 800, 600)).toEqual([-100, -50, 700, 550]);
    expect(seen(b, 800, 600)[2] - seen(b, 800, 600)[0]).toBe(1600);
  });

  it('换了排版以后换算视图：屏幕上看不出来，动画也能接着走', () => {
    const a: View = { panX: 120, panY: -40, zoom: 0.8 };
    const b = zoomed(a, 700, 0.8);
    const d = { x: 350, y: -90 };
    const a2 = rebase(a, d);
    expect(under(a2, 700)).toBeCloseTo(under(a, 700) + d.x);
    const half = lerpView(a, b, 0.4);
    const half2 = lerpView(a2, rebase(b, d), 0.4);
    expect(under(half2, 33)).toBeCloseTo(under(half, 33) + d.x);
  });

  it('一起步就按要停的比例画；停的地方太远先凑合着用，太虚、太大了才换一张近的', () => {
    expect(rasterScale(1, 1, 0.86)).toBe(0.86);
    expect(rasterScale(1, 1, 1.16)).toBe(1.16);
    expect(rasterScale(0.86, 0.9, 0.86)).toBe(0.86);
    // 一口气缩到 30%：先留着原来的，走近了再换成 30% 的
    expect(rasterScale(1, 0.8, 0.3)).toBe(1);
    expect(rasterScale(1, 0.55, 0.3)).toBeCloseTo(0.55 / 1.35);
    expect(rasterScale(0.41, 0.4, 0.3)).toBe(0.3);
    expect(rasterScale(0.35, 0.6, 2)).toBeCloseTo(0.9);
  });
});

describe('换排版时指针下的东西不动', () => {
  const nodes = map(
    n('a', { title: '第一件事' }),
    n('b', { title: '第二件事\n还有一行小字\n再来一行' }),
    n('c', { title: '第三件事', side: 'above' }),
    n('p', { date: '2026-12-01', title: '以前的事' }),
    n('f', { date: '2026-12-20', title: '以后的一件标题特别特别特别特别特别特别长的事情' }),
  );
  const full = computeLayout(nodes, { today: TODAY, showProgress: true });
  const compact = computeLayout(nodes, { today: TODAY, showProgress: true, compact: true });
  const ov = overviewAsLayout(computeOverview(nodes, TODAY));

  it('指针在卡片上：换完还在这张卡片上的同一个地方', () => {
    for (const id of ['a', 'b', 'c', 'p', 'f']) {
      const x = full.boxes.get(id)!;
      const y = compact.boxes.get(id)!;
      const q = samePlace(full, compact, { x: x.x + x.w * 0.3, y: x.y + x.h * 0.5 });
      expect(q.x).toBeCloseTo(y.x + y.w * 0.3);
      expect(q.y).toBeCloseTo(y.y + y.h * 0.5);
    }
  });

  it('指针在主干附近、在卡片外面：主干不动，离卡片多远还是多远', () => {
    const d = full.dayByDate.get(TODAY)!;
    expect(samePlace(full, compact, { x: d.x + d.w / 2, y: 2 }).y).toBe(2);
    const b = full.boxes.get('b')!;
    const to = compact.boxes.get('b')!;
    expect(samePlace(full, compact, { x: b.x - 6, y: b.y + b.h + 30 })).toEqual({ x: to.x - 6, y: to.y + to.h + 30 });
  });

  it('换到概览再回来：还是那一天，主干不动', () => {
    const d = compact.dayByDate.get('2026-12-20')!;
    const o = ov.dayByDate.get('2026-12-20')!;
    const q = samePlace(compact, ov, { x: d.x + d.w / 4, y: 60 });
    expect(q).toEqual({ x: o.x + o.w / 4, y: 60 });
    expect(samePlace(ov, compact, q).x).toBeCloseTo(d.x + d.w / 4);
  });

  it('那一天在新排版里没有：原样不动', () => {
    const only = computeLayout(map(n('a')), { today: TODAY, showProgress: true });
    const p = full.boxes.get('p')!;
    expect(samePlace(full, only, { x: p.x, y: p.y })).toEqual({ x: p.x, y: p.y });
  });
});

describe('别处改的换上来，眼前的东西留在原处', () => {
  const W = 1000;
  const H = 700;
  /** 前后各三十天，正负 3 那两天空着；编号就是离今天几天 */
  const base = Array.from({ length: 61 }, (_, i) => i - 30)
    .filter((k) => Math.abs(k) !== 3)
    .map((k) => n(`d${k}`, { date: addDays(TODAY, k), title: `离今天 ${k} 天` }));
  const lay = (list: ReturnType<typeof n>[]) => computeLayout(map(...list), { today: TODAY, showProgress: true });
  const from = lay(base);
  /** 把某一天放在视口中间 */
  const at = (k: number, zoom = 1, y = 0): View => {
    const d = from.dayByDate.get(addDays(TODAY, k))!;
    return { zoom, panX: W / 2 - (d.x + d.w / 2) * zoom, panY: H / 2 - y * zoom };
  };
  /** 一张卡片换之前、换之后各在屏幕哪里 */
  const seenAt = (id: string, v: View, to: ReturnType<typeof lay>, hold: string | null = null) => {
    const d = stayPut(from, to, v, W, H, hold);
    const w = rebase(v, { x: d.x, y: d.y });
    const [a, b] = [from.boxes.get(id)!, to.boxes.get(id)!];
    return [a.x * v.zoom + v.panX, a.y * v.zoom + v.panY, b.x * w.zoom + w.panX, b.y * w.zoom + w.panY];
  };

  it('看着远处，中间多了、长了、没了：看着的那天没动', () => {
    const wide = '在别处改得很长很长很长很长很长很长很长很长';
    for (const zoom of [0.5, 1, 1.7])
      for (const [to, look] of [
        [lay([...base, n('new', { date: addDays(TODAY, 3), title: '多出来的一天' })]), 25],
        [lay(base.map((x) => (x.id === 'd5' ? { ...x, title: wide } : x))), 25],
        [lay(base.filter((x) => x.id !== 'd4')), 25],
        [lay([...base, n('new', { date: addDays(TODAY, -3), title: '多出来的一天' })]), -25],
        [lay(base.filter((x) => x.id !== 'd-4')), -25],
      ] as const) {
        const id = `d${look}`;
        const [x0, y0, x1, y1] = seenAt(id, at(look, zoom), to);
        expect(Math.abs(from.boxes.get(id)!.x - to.boxes.get(id)!.x)).toBeGreaterThan(20);
        expect(x1).toBeCloseTo(x0);
        expect(y1).toBeCloseTo(y0);
      }
  });

  it('看得见今天：今天不动', () => {
    const to = lay([...base, n('new', { date: addDays(TODAY, 3), title: '多出来的一天' })]);
    expect(stayPut(from, to, at(2), W, H, null)).toEqual({ x: 0, y: 0 });
  });

  it('看着的那天正好没了：旁边那天不动', () => {
    const to = lay(base.filter((x) => x.id !== 'd25' && x.id !== 'd4'));
    const near = [seenAt('d24', at(25), to), seenAt('d26', at(25), to)];
    expect(near.some(([a, , b]) => Math.abs(a - b) < 0.01)).toBe(true);
  });

  it('正在写的那张不动，哪怕它被挪到了别的日子', () => {
    const to = lay(base.map((x) => (x.id === 'd25' ? { ...x, date: addDays(TODAY, 22) } : x)).concat(n('new', { date: addDays(TODAY, 3), title: '多出来的一天' })));
    const [x0, y0, x1, y1] = seenAt('d25', at(25), to, 'd25');
    expect(x1).toBeCloseTo(x0);
    expect(y1).toBeCloseTo(y0);
    // 正在写的不在眼前：按眼前的算
    expect(stayPut(from, to, at(-25), W, H, 'd25')).toEqual(stayPut(from, to, at(-25), W, H, null));
  });

  it('看得见主干就不上下挪；滚远了，眼前的卡片不跳', () => {
    const many = Array.from({ length: 30 }, (_, i) => n('m' + i, { date: '2026-12-20', title: '第 ' + i + ' 件', order: i + 1 }));
    const before = lay(many);
    const after = lay([n('top', { date: '2026-12-20', title: '最上面多了一件', order: 0 }), ...many]);
    const b = before.boxes.get('m20')!;
    const near: View = { zoom: 1, panX: W / 2 - b.x, panY: H / 2 - 200 };
    expect(stayPut(before, after, near, W, H, null).y).toBe(0);
    const far: View = { zoom: 1, panX: W / 2 - b.x, panY: H / 2 - b.y };
    expect(stayPut(before, after, far, W, H, null).y).toBeCloseTo(after.boxes.get('m20')!.y - b.y);
    expect(after.boxes.get('m20')!.y).toBeGreaterThan(b.y + 20);
  });

  it('眼前什么都没有：不动', () => {
    expect(stayPut(from, lay(base.slice(0, 9)), { zoom: 1, panX: -90_000, panY: 0 }, W, H, null)).toEqual({ x: 0, y: 0 });
  });
});
