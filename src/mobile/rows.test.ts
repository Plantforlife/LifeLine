import { describe, expect, it } from 'vitest';
import { applyChanges, createChanges, makeNode } from '../model/actions';
import type { NodeMap } from '../model/types';
import { map, n, TODAY } from '../test/helpers';
import { buildDays, childPlace, endPlace, linesOf, nextPlace, prevSibling, rangeAround, sizeIn, type Place } from './rows';

const opts = { today: TODAY, showProgress: true };
/** 一天里从上到下看到的：缩进几级就写几个点 */
const seen = (nodes: NodeMap, date = TODAY) => buildDays(nodes, opts).find((d) => d.date === date)?.rows.map((r) => '·'.repeat(r.depth) + r.id);
/** 在这个位置新建一个叫 new 的，看看它出现在哪 */
const put = (nodes: NodeMap, p: Place, date = TODAY) =>
  seen(applyChanges(nodes, [...p.pre, ...createChanges({ ...makeNode({ id: 'new', title: 'new', date: null }), ...p.placement })]), date);

describe('一天里的顺序', () => {
  it('一列一列来，每列先主干上方（从外往里）再主干下方', () => {
    const nodes = map(
      n('a', { side: 'below', order: 0 }),
      n('b', { side: 'below', order: 1 }),
      n('近', { side: 'above', order: 0 }),
      n('远', { side: 'above', order: 1 }),
      n('第二列', { col: 1, side: 'below' }),
    );
    expect(seen(nodes)).toEqual(['远', '近', 'a', 'b', '第二列']);
  });

  it('子项跟在父节点后面；收起的不列，记着藏了几个', () => {
    const nodes = map(n('p'), n('c1', { parentId: 'p', order: 0 }), n('g', { parentId: 'c1' }), n('c2', { parentId: 'p', order: 1 }));
    expect(seen(nodes)).toEqual(['p', '·c1', '··g', '·c2']);
    const shut = { ...nodes, p: { ...nodes.p, collapsed: true } };
    const [day] = buildDays(shut, opts);
    expect(day.rows.map((r) => [r.id, r.fold])).toEqual([['p', 3]]);
    expect(day.total).toBe(4);
  });

  it('没有事的日子不列，今天和特意跳过去的那天总列', () => {
    const nodes = map(n('x', { date: '2026-12-01' }));
    expect(buildDays(nodes, { ...opts, extra: '2027-01-08' }).map((d) => d.date)).toEqual(['2026-12-01', TODAY, '2027-01-08']);
  });

  it('没变的那些天原样用回，不用重画', () => {
    const nodes = map(n('a'), n('b', { date: '2026-12-11' }));
    const one = buildDays(nodes, opts);
    const two = buildDays({ ...nodes, b: { ...nodes.b, title: '改了' } }, opts, one);
    expect(two[0]).toBe(one[0]);
    expect(two[1]).not.toBe(one[1]);
  });

  it('子项进度可以关掉', () => {
    const nodes = map(n('p'), n('c', { parentId: 'p', status: 'done' }));
    expect(buildDays(nodes, opts)[0].rows[0].progress).toBe('1/1');
    expect(buildDays(nodes, { ...opts, showProgress: false })[0].rows[0].progress).toBeNull();
  });

  it('日子怎么写：和电脑上一样，不是今年的写上年份', () => {
    const nodes = map(n('a', { date: '2026-12-25' }), n('b', { date: '2027-01-08' }));
    expect(buildDays(nodes, { ...opts, today: '2026-12-23' }).map((d) => d.label)).toEqual(expect.arrayContaining(['12/25 周五', '2027/1/8 周五']));
  });
});

describe('左边的竖线', () => {
  it('下面还有同一组的才接着走', () => {
    // p / ·a / ··x / ·b / q
    expect(linesOf([0, 1, 2, 1, 0])).toEqual([[], [true], [true, false], [false], []]);
  });
  it('隔着更深的也接得上，换了父节点就断开', () => {
    // p / ·a / ··x / ··y / q / ·c
    expect(linesOf([0, 1, 2, 2, 0, 1])).toEqual([[], [false], [false, true], [false, false], [], [false]]);
  });
});

describe('新的一条放哪', () => {
  it('下一条：看上去就在它（连同子项）的下面', () => {
    const nodes = map(n('a', { order: 0 }), n('a1', { parentId: 'a' }), n('b', { order: 1 }));
    expect(put(nodes, nextPlace(nodes, 'a'))).toEqual(['a', '·a1', 'new', 'b']);
    expect(put(nodes, nextPlace(nodes, 'a1'))).toEqual(['a', '·a1', '·new', 'b']);
  });

  it('下一条：主干上方是倒着排的，也还是在下面', () => {
    const nodes = map(n('远', { side: 'above', order: 1 }), n('近', { side: 'above', order: 0 }), n('下', { side: 'below' }));
    expect(put(nodes, nextPlace(nodes, '远'))).toEqual(['远', 'new', '近', '下']);
    expect(put(nodes, nextPlace(nodes, '近'))).toEqual(['远', '近', 'new', '下']);
  });

  it('记在今天：排在这天最后；最后一个在主干上方也一样', () => {
    const below = map(n('a', { col: 0 }), n('b', { col: 1 }));
    expect(put(below, endPlace(below, TODAY))).toEqual(['a', 'b', 'new']);
    const above = map(n('a', { col: 0 }), n('b', { col: 1, side: 'above' }));
    expect(put(above, endPlace(above, TODAY))).toEqual(['a', 'b', 'new']);
    expect(put({}, endPlace({}, TODAY))).toEqual(['new']);
  });

  it('加到收起的父节点里：先展开', () => {
    const nodes = map(n('p', { collapsed: true }), n('c', { parentId: 'p' }));
    expect(put(nodes, childPlace(nodes, 'p', null, null))).toEqual(['p', '·c', '·new']);
  });

  it('排序值挤在一起时也插得进去', () => {
    const nodes = map(n('a', { order: 1 }), n('b', { order: 1 }), n('c', { order: 1 }));
    const [first, second, third] = seen(nodes) as string[];
    expect(put(nodes, nextPlace(nodes, first))).toEqual([first, 'new', second, third]);
  });

  it('缩进看的是手机上挨着的前一个同级，不管电脑上在哪一列、哪一侧', () => {
    const nodes = map(n('上', { side: 'above' }), n('下', { side: 'below' }), n('右', { col: 1 }), n('子', { parentId: '右' }));
    expect(prevSibling(nodes, '上')).toBeNull();
    expect(prevSibling(nodes, '下')?.id).toBe('上');
    expect(prevSibling(nodes, '右')?.id).toBe('下');
    expect(prevSibling(nodes, '子')).toBeNull();
  });
});

describe('未定那一页：四栏当成四天', () => {
  const nodes = map(
    n('a', { date: null, col: 0, order: 0 }),
    n('b', { date: null, col: 0, order: 1 }),
    n('b1', { date: null, parentId: 'b' }),
    n('近', { date: null, col: 1, order: 0 }),
    // 从电脑上主干上方移过来的老数据：在未定里不分上下
    n('上', { date: null, col: 1, order: 1, side: 'above' }),
    n('今', {}),
  );
  const days = buildDays(nodes, { ...opts, undated: true });
  const cols = (m: NodeMap) => buildDays(m, { ...opts, undated: true }).map((d) => d.rows.map((r) => '·'.repeat(r.depth) + r.id).join(' '));
  const add = (p: Place) => cols(applyChanges(nodes, [...p.pre, ...createChanges({ ...makeNode({ id: 'new', title: 'new', date: null }), ...p.placement })]));

  it('空着的栏也列，有日子的不列', () => {
    expect(days.map((d) => [d.date, d.label, d.isToday])).toEqual([['u0', '没想好', false], ['u1', '最近', false], ['u2', '过阵子', false], ['u3', '以后', false]]);
    expect(cols(nodes)).toEqual(['a b ·b1', '近 上', '', '']);
  });

  it('记在一栏的最后、两条之间、空着的栏里', () => {
    expect(add(endPlace(nodes, 'u0'))).toEqual(['a b ·b1 new', '近 上', '', '']);
    expect(add(endPlace(nodes, 'u1'))).toEqual(['a b ·b1', '近 上 new', '', '']);
    expect(add(endPlace(nodes, 'u3'))).toEqual(['a b ·b1', '近 上', '', 'new']);
    expect(add(nextPlace(nodes, 'a'))).toEqual(['a new b ·b1', '近 上', '', '']);
    expect(add(nextPlace(nodes, '近'))).toEqual(['a b ·b1', '近 new 上', '', '']);
    expect(add(childPlace(nodes, '近', null, null))).toEqual(['a b ·b1', '近 ·new 上', '', '']);
    expect(add(nextPlace(nodes, 'b1'))).toEqual(['a b ·b1 ·new', '近 上', '', '']);
  });

  it('缩进看同一栏里的前一个', () => {
    expect(prevSibling(nodes, 'b')?.id).toBe('a');
    expect(prevSibling(nodes, '近')).toBeNull();
    expect(prevSibling(nodes, '上')?.id).toBe('近');
  });
});

describe('先画多少', () => {
  const nodes = map(...Array.from({ length: 40 }, (_, i) => n(`d${i}`, { date: `2026-11-${String((i % 28) + 1).padStart(2, '0')}` })), n('t'));
  const days = buildDays(nodes, opts);
  it('那天前后各画一段', () => {
    const r = rangeAround(days, '2026-11-15', 6, 6);
    expect(r.from < '2026-11-15' && r.to > '2026-11-15').toBe(true);
    expect(r.from > days[0].date && r.to < days[days.length - 1].date).toBe(true);
  });
  it('一天一条时一天只算一行：画得出更多天', () => {
    const drawn = (level: 'days' | 'titles') => {
      const r = rangeAround(days, '2026-11-15', 6, 6, sizeIn(level));
      return days.filter((d) => d.date >= r.from && d.date <= r.to).length;
    };
    expect(drawn('days')).toBe(13);
    expect(drawn('titles')).toBeLessThan(13);
  });
  it('那天没有事：停在后面最近的一天；再后面没有了就是最后一天', () => {
    expect(rangeAround(days, '2026-12-05', 0, 0)).toEqual({ from: TODAY, to: TODAY });
    expect(rangeAround(days, '2030-01-01', 0, 0)).toEqual({ from: TODAY, to: TODAY });
  });
});
