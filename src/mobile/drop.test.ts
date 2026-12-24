import { describe, expect, it } from 'vitest';
import { applyChanges, createChanges, makeNode } from '../model/actions';
import { subtree } from '../model/tree';
import type { NodeMap } from '../model/types';
import { map, n, TODAY } from '../test/helpers';
import { betweenAt, cardAt, dropChanges, nestAt, placeOf, sameSpot, type Band, type Slab, type Spot } from './drop';
import { buildDays } from './rows';

const NEXT = '2026-12-11';
const H = 44;
const GAP = 9;

/** 照着手机上的排法摆好：每行 44 高、隔 9，每天开头留 40 放日期 */
function lay(nodes: NodeMap): { rows: Slab[]; bands: Band[] } {
  const rows: Slab[] = [];
  const bands: Band[] = [];
  let y = 0;
  for (const d of buildDays(nodes, { today: TODAY, showProgress: false })) {
    bands.push({ date: d.date, top: y });
    y += 40;
    for (const r of d.rows) {
      rows.push({ id: r.id, date: d.date, depth: r.depth, folded: !!r.fold, top: y, h: H });
      y += H + GAP;
    }
    y += 17;
  }
  return { rows, bands };
}

const nodes = map(
  n('a', { order: 0 }),
  n('b', { order: 1 }),
  n('b1', { parentId: 'b', order: 0 }),
  n('b2', { parentId: 'b', order: 1 }),
  n('c', { order: 2 }),
  n('明1', { date: NEXT, order: 0 }),
  n('明2', { date: NEXT, order: 1 }),
);
const { rows, bands } = lay(nodes);
const slab = (id: string) => rows.find((r) => r.id === id) as Slab;
const family = (id: string) => new Set(subtree(nodes, id).map((x) => x.id));
const look = (m: NodeMap) => buildDays(m, { today: TODAY, showProgress: false }).map((d) => d.rows.map((r) => '·'.repeat(r.depth) + r.id).join(' '));

/** 拖着 id，手指在某一行的上边（before）、下边（after）附近，缩进 depth 级 */
function aim(id: string | null, where: 'before' | 'after', row: string, depth: number): Spot | null {
  const s = slab(row);
  return betweenAt(rows, bands, { y: where === 'before' ? s.top - 2 : s.top + H + 2, depth, deeper: id ? 1 : 0 }, id ? family(id) : new Set());
}
const dropped = (id: string, spot: Spot | null) => look(applyChanges(nodes, spot ? dropChanges(nodes, id, spot, family(id)) : []));

describe('插在两行之间', () => {
  it('换位置', () => {
    expect(dropped('c', aim('c', 'before', 'b', 0))[0]).toBe('a c b ·b1 ·b2');
    expect(dropped('a', aim('a', 'after', 'c', 0))[0]).toBe('b ·b1 ·b2 c a');
  });

  it('往右拖一级：成了上一行的子项', () => {
    expect(dropped('c', aim('c', 'after', 'a', 1))[0]).toBe('a ·c b ·b1 ·b2');
  });

  it('最多比上一行深一级，最少和下一行一样深', () => {
    expect(aim('c', 'after', 'a', 9)?.depth).toBe(1);
    // 上面是 b，下面是 b1：夹在中间只能是 b 的子项
    expect(aim('c', 'after', 'b', 0)?.depth).toBe(1);
    expect(dropped('c', aim('c', 'after', 'b', 0))[0]).toBe('a b ·c ·b1 ·b2');
  });

  it('一组子项的末尾：往左是父节点的同级，往右接在里面', () => {
    expect(dropped('a', aim('a', 'after', 'b2', 0))[0]).toBe('b ·b1 ·b2 a c');
    expect(dropped('a', aim('a', 'after', 'b2', 1))[0]).toBe('b ·b1 ·b2 ·a c');
    expect(dropped('a', aim('a', 'after', 'b2', 2))[0]).toBe('b ·b1 ·b2 ··a c');
  });

  it('子项拖出来变成单独一条', () => {
    expect(dropped('b1', aim('b1', 'before', 'b', 0))[0]).toBe('a b1 b ·b2 c');
  });

  it('连子项一起挪到别的日子', () => {
    expect(dropped('b', aim('b', 'after', '明1', 0))).toEqual(['a c', '明1 b ·b1 ·b2 明2']);
  });

  it('放到一天最前面', () => {
    const y = bands[1].top + 20;
    const spot = betweenAt(rows, bands, { y, depth: 0, deeper: 1 }, family('a'));
    expect(spot).toMatchObject({ date: NEXT, afterId: null, nextId: '明1' });
    expect(dropped('a', spot)[1]).toBe('a 明1 明2');
  });

  it('拖了一圈又放回原处：什么都不改', () => {
    for (const id of ['a', 'b', 'b1', 'b2', 'c', '明2']) {
      const d = slab(id).depth;
      const spot = betweenAt(rows, bands, { y: slab(id).top + 5, depth: d, deeper: 1 }, family(id));
      expect(spot && dropChanges(nodes, id, spot, family(id)), id).toEqual([]);
    }
  });

  it('不会插进收起着的里面', () => {
    const shut = { ...nodes, b: { ...nodes.b, collapsed: true } };
    const l = lay(shut);
    const b = l.rows.find((r) => r.id === 'b') as Slab;
    expect(b.folded).toBe(true);
    expect(betweenAt(l.rows, l.bands, { y: b.top + H + 2, depth: 5, deeper: 1 }, new Set(['c']))?.depth).toBe(0);
  });

  it('新的一条：不会自己缩进成上一行的子项', () => {
    expect(aim(null, 'after', 'a', 3)?.depth).toBe(0);
    expect(aim(null, 'after', 'b2', 3)?.depth).toBe(1);
  });

  it('插进主干上方那一叠：看上去在哪就在哪', () => {
    const up = map(n('远', { side: 'above', order: 1 }), n('近', { side: 'above', order: 0 }), n('下', { side: 'below' }));
    const l = lay(up);
    const near = l.rows.find((r) => r.id === '近') as Slab;
    const spot = betweenAt(l.rows, l.bands, { y: near.top - 3, depth: 0, deeper: 1 }, new Set(['下'])) as Spot;
    expect(look(applyChanges(up, dropChanges(up, '下', spot, new Set(['下']))))[0]).toBe('远 下 近');
  });
});

describe('放进子项', () => {
  it('只有卡片中间那一段算', () => {
    const s = slab('a');
    expect(cardAt(rows, s.top + H / 2, new Set())?.id).toBe('a');
    expect(cardAt(rows, s.top + 4, new Set())).toBeNull();
    expect(cardAt(rows, s.top + H + GAP / 2, new Set())).toBeNull();
    expect(cardAt(rows, s.top + H / 2, new Set(['a']))).toBeNull();
  });

  it('排在最后一个子项下面', () => {
    const spot = nestAt(rows, slab('b'), family('a'));
    expect(spot).toMatchObject({ kind: 'nest', afterId: 'b2', depth: 1 });
    expect(dropped('a', spot)[0]).toBe('b ·b1 ·b2 ·a c');
  });

  it('本来就是它最后一个子项：什么都不改', () => {
    expect(dropChanges(nodes, 'b2', nestAt(rows, slab('b'), family('b2')), family('b2'))).toEqual([]);
  });

  it('放进别的日子的卡片：日期跟着变', () => {
    expect(dropped('b', nestAt(rows, slab('明2'), family('b')))).toEqual(['a c', '明1 明2 ·b ··b1 ··b2']);
  });
});

describe('未定那一页', () => {
  const loose = map(n('甲', { date: null, order: 0 }), n('乙', { date: null, order: 1 }), n('乙1', { date: null, parentId: '乙' }), n('丙', { date: null, col: 1, order: 0 }), n('今', { order: 0 }), n('今1', { parentId: '今' }));
  const cols = (m: NodeMap) => buildDays(m, { today: TODAY, showProgress: false, undated: true }).map((d) => d.rows.map((r) => '·'.repeat(r.depth) + r.id).join(' '));
  const between = (date: string, prevId: string | null, nextId: string | null): Spot => ({ kind: 'between', date, depth: 0, parentId: null, prevId, nextId, afterId: prevId });
  const drop = (id: string, spot: Spot) => applyChanges(loose, dropChanges(loose, id, spot, new Set(subtree(loose, id).map((x) => x.id))));

  it('换先后、换一栏、放回原处', () => {
    expect(cols(drop('甲', between('u0', '乙', null)))).toEqual(['乙 ·乙1 甲', '丙', '', '']);
    expect(cols(drop('乙', between('u1', null, '丙')))).toEqual(['甲', '乙 ·乙1 丙', '', '']);
    expect(cols(drop('丙', between('u3', null, null)))).toEqual(['甲 乙 ·乙1', '', '', '丙']);
    expect(dropChanges(loose, '丙', between('u1', null, null), new Set(['丙']))).toEqual([]);
  });

  it('翻过页放下的：从时间轴到一栏里，从一栏到某一天，子项跟着', () => {
    const away = drop('今', between('u1', '丙', null));
    expect(cols(away)).toEqual(['甲 乙 ·乙1', '丙 今 ·今1', '', '']);
    expect(away['今1'].date).toBeNull();
    const back = drop('乙', between(TODAY, '今', null));
    expect(look(back)[0]).toBe('今 ·今1 乙 ·乙1');
    expect(back['乙1'].date).toBe(TODAY);
  });
});

describe('新建在拖到的地方', () => {
  const put = (spot: Spot) => {
    const { placement, pre } = placeOf(nodes, spot);
    return look(applyChanges(nodes, [...pre, ...createChanges({ ...makeNode({ id: '新', title: '新', date: null }), ...placement })]));
  };
  it('两行之间、某张卡片里面', () => {
    expect(put(aim(null, 'after', 'a', 0) as Spot)[0]).toBe('a 新 b ·b1 ·b2 c');
    expect(put(aim(null, 'after', 'b1', 1) as Spot)[0]).toBe('a b ·b1 ·新 ·b2 c');
    expect(put(nestAt(rows, slab('明1'), new Set()))[1]).toBe('明1 ·新 明2');
  });
});

it('是不是同一个落点', () => {
  const a = aim('c', 'after', 'a', 0);
  expect(sameSpot(a, aim('c', 'before', 'b', 0))).toBe(true);
  expect(sameSpot(a, aim('c', 'after', 'a', 1))).toBe(false);
  expect(sameSpot(a, null)).toBe(false);
  expect(sameSpot(null, null)).toBe(true);
});
