import { describe, expect, it } from 'vitest';
import {
  applyChanges,
  childPlacement,
  dateChanges,
  datesChanges,
  deleteChanges,
  frontPlacement,
  indentChanges,
  invert,
  moveChanges,
  moveManyChanges,
  outdentChanges,
  shiftChanges,
  siblingPlacement,
  toggleDoneChanges,
  undateChanges,
  undatedRoots,
} from './actions';
import { kids, stackRoots } from './tree';
import type { NodeMap } from './types';
import { addDays } from '../lib/dates';
import { map, n, TODAY } from '../test/helpers';

describe('好几个一起改日期、移到未定', () => {
  let seed = 7;
  const rnd = (k: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % k;
  /** 五天里随便放一些，三成是别人的子项 */
  const random = (count: number): NodeMap => {
    const list = [] as ReturnType<typeof n>[];
    for (let i = 0; i < count; i++) {
      const parent = list.length && rnd(10) < 3 ? list[rnd(list.length)] : null;
      list.push(n('r' + i, parent ? { parentId: parent.id, date: parent.date, order: i } : { date: addDays(TODAY, rnd(5) - 2), col: rnd(3), side: rnd(2) ? 'above' : 'below', order: rnd(9) }));
    }
    return map(...list);
  };
  const shape = (nodes: NodeMap, date: string) => [0, 1, 2].map((col) => (['above', 'below'] as const).map((side) => stackRoots(nodes, date, col, side).map((x) => x.id)));

  it('挪到同一天：和一个个改的结果一样，子项跟着走', () => {
    for (let round = 0; round < 40; round++) {
      const nodes = random(30);
      const ids = Object.keys(nodes).filter(() => rnd(3) === 0);
      const set = new Set(ids);
      const under = (id: string | null): boolean => !!id && (set.has(id) || under(nodes[id].parentId));
      const tops = ids.filter((id) => !under(nodes[id].parentId));
      const one = tops.reduce((acc, id) => applyChanges(acc, dateChanges(acc, id, TODAY)), nodes);
      const all = applyChanges(nodes, datesChanges(nodes, ids, TODAY));
      expect(shape(all, TODAY)).toEqual(shape(one, TODAY));
      for (const id of Object.keys(nodes)) expect([id, all[id].date, all[id].parentId]).toEqual([id, one[id].date, one[id].parentId]);
    }
  });

  it('各自推后一天：日子都对，没有两个占同一个位置', () => {
    const nodes = random(40);
    const next = applyChanges(nodes, shiftChanges(nodes, Object.keys(nodes), 1));
    for (const id of Object.keys(nodes)) expect(next[id].date).toBe(addDays(nodes[id].date as string, 1));
    const spots = Object.values(next)
      .filter((x) => !x.parentId)
      .map((x) => `${x.date}|${x.col}|${x.side}|${x.order}`);
    expect(new Set(spots).size).toBe(spots.length);
  });

  it('移到未定：依次排在最后，子项跟着走', () => {
    const nodes = map(n('u', { date: null, order: 3 }), n('a'), n('b', { order: 1 }), n('b1', { parentId: 'b' }));
    const next = applyChanges(nodes, undateChanges(nodes, ['b', 'b1', 'a']));
    expect(undatedRoots(next).map((x) => x.id)).toEqual(['u', 'b', 'a']);
    expect(next.b1).toMatchObject({ date: null, parentId: 'b' });
  });

  it('八千个节点里挪两百多个，不卡', () => {
    const nodes = map(...Array.from({ length: 8000 }, (_, i) => n('x' + i, { date: addDays(TODAY, -(i % 400)), order: i })));
    const ids = Object.keys(nodes).filter((_, i) => i % 32 === 5);
    const t0 = performance.now();
    expect(datesChanges(nodes, ids, TODAY)).toHaveLength(250);
    expect(performance.now() - t0).toBeLessThan(120);
  });
});

describe('缩进和升级', () => {
  it('Tab 变成上一个同级节点的最后一个子项', () => {
    const nodes = map(n('a', { order: 0 }), n('b', { order: 1 }), n('a1', { parentId: 'a', order: 0 }));
    const next = applyChanges(nodes, indentChanges(nodes, 'b'));
    expect(next.b.parentId).toBe('a');
    expect(kids(next, 'a').map((k) => k.id)).toEqual(['a1', 'b']);
  });

  it('第一个节点不能再缩进', () => {
    const nodes = map(n('a', { order: 0 }), n('b', { order: 1 }));
    expect(indentChanges(nodes, 'a')).toEqual([]);
  });

  it('Shift+Tab 升到根层级，排在原父节点后面，并继承列和侧', () => {
    const nodes = map(
      n('a', { order: 0, col: 2, side: 'above' }),
      n('c', { order: 1, col: 2, side: 'above' }),
      n('a1', { parentId: 'a', order: 0 }),
    );
    const next = applyChanges(nodes, outdentChanges(nodes, 'a1'));
    expect(next.a1.parentId).toBeNull();
    expect(next.a1.col).toBe(2);
    expect(next.a1.side).toBe('above');
    expect(next.a1.order).toBeGreaterThan(next.a.order);
    expect(next.a1.order).toBeLessThan(next.c.order);
  });
});

describe('改日期', () => {
  it('子项改日期就脱离父节点，连同后代移到新日期最前面', () => {
    const nodes = map(
      n('p', { order: 0 }),
      n('c', { parentId: 'p', order: 0 }),
      n('g', { parentId: 'c', order: 0 }),
      n('x', { date: '2026-12-12', order: 5, col: 3 }),
    );
    const next = applyChanges(nodes, dateChanges(nodes, 'c', '2026-12-12'));
    expect(next.c.parentId).toBeNull();
    expect(next.c.date).toBe('2026-12-12');
    expect(next.c.col).toBe(3);
    expect(next.c.order).toBeLessThan(next.x.order);
    expect(next.g.date).toBe('2026-12-12');
    expect(next.g.parentId).toBe('c');
  });

  it('新日期没有节点时放在第 0 列下方', () => {
    expect(frontPlacement(map(), '2026-12-20')).toEqual({
      date: '2026-12-20',
      parentId: null,
      col: 0,
      side: 'below',
      order: 0,
    });
  });
});

describe('删除和撤销', () => {
  it('删除整棵子树，反向修改能完整恢复', () => {
    const nodes = map(n('p'), n('c', { parentId: 'p' }), n('g', { parentId: 'c' }), n('other'));
    const changes = deleteChanges(nodes, ['p']);
    const after = applyChanges(nodes, changes);
    expect(Object.keys(after)).toEqual(['other']);
    expect(applyChanges(after, invert(changes))).toEqual(nodes);
  });
});

describe('完成', () => {
  it('有没完成的就全部标完成，全都完成了就取消', () => {
    const nodes = map(n('a', { status: 'done', completedAt: 1 }), n('b'));
    const once = applyChanges(nodes, toggleDoneChanges(nodes, ['a', 'b']));
    expect(once.a.status).toBe('done');
    expect(once.b.status).toBe('done');
    expect(once.b.completedAt).not.toBeNull();
    const twice = applyChanges(once, toggleDoneChanges(once, ['a', 'b']));
    expect(twice.a.status).toBe('todo');
    expect(twice.a.completedAt).toBeNull();
  });
});

describe('新建位置', () => {
  it('同级：紧跟在后面', () => {
    const nodes = map(n('a', { order: 0 }), n('b', { order: 1 }));
    const { placement } = siblingPlacement(nodes, 'a');
    expect(placement.order).toBeGreaterThan(0);
    expect(placement.order).toBeLessThan(1);
    expect(placement.parentId).toBeNull();
  });

  it('排序值挤得太近时先重新编号', () => {
    const nodes = map(n('a', { order: 0 }), n('b', { order: 1e-9 }));
    const { placement, pre } = siblingPlacement(nodes, 'a');
    const next = applyChanges(nodes, pre);
    expect(next.a.order).toBeLessThan(placement.order);
    expect(placement.order).toBeLessThan(next.b.order);
  });

  it('子项：排在最后，父节点折叠着就先展开', () => {
    const nodes = map(n('p', { collapsed: true }), n('c', { parentId: 'p', order: 3 }));
    const { placement, pre } = childPlacement(nodes, 'p');
    expect(placement.parentId).toBe('p');
    expect(placement.order).toBe(4);
    expect(pre.map((c) => c.after?.collapsed)).toEqual([false]);
  });
});

describe('一起拖多个', () => {
  it('按顺序连续排在落点和下一个同级之间', () => {
    const nodes = map(n('a', { order: 0 }), n('b', { order: 1 }), n('x', { order: 2, col: 1 }), n('y', { order: 3, col: 1 }));
    const next = applyChanges(nodes, moveManyChanges(nodes, ['x', 'y'], { date: TODAY, parentId: null, col: 0, side: 'below', order: 0.5 }));
    expect(next.x).toMatchObject({ col: 0, order: 0.5 });
    expect(next.y.col).toBe(0);
    expect(next.y.order).toBeGreaterThan(next.x.order);
    expect(next.y.order).toBeLessThan(next.b.order);
  });

  it('祖先也在里面时只移动祖先，跨日期时后代的日期跟着改', () => {
    const nodes = map(n('p'), n('c', { parentId: 'p' }), n('q', { order: 1 }));
    const next = applyChanges(nodes, moveManyChanges(nodes, ['p', 'c', 'q'], { date: '2026-12-12', parentId: null, col: 0, side: 'above', order: 0 }));
    expect(next.c.parentId).toBe('p');
    expect([next.p.date, next.c.date, next.q.date]).toEqual(['2026-12-12', '2026-12-12', '2026-12-12']);
    expect(next.p.side).toBe('above');
  });
});

describe('移动', () => {
  it('不能移进自己的后代', () => {
    const nodes = map(n('p'), n('c', { parentId: 'p' }));
    expect(moveChanges(nodes, 'p', { date: TODAY, parentId: 'c', col: 0, side: 'below', order: 0 })).toEqual([]);
  });

  it('变成根节点时带上列和侧', () => {
    const nodes = map(n('p'), n('c', { parentId: 'p' }));
    const next = applyChanges(
      nodes,
      moveChanges(nodes, 'c', { date: TODAY, parentId: null, col: 4, side: 'above', order: 2 }),
    );
    expect(next.c).toMatchObject({ parentId: null, col: 4, side: 'above', order: 2 });
  });
});

describe('每个字段的修改都能记下来', () => {
  it('颜色、类型、价格这些都算修改（漏了就会被当成没变丢掉）', async () => {
    const { updateChanges } = await import('./actions');
    const { map, n } = await import('../test/helpers');
    const nodes = map(n('a'));
    expect(updateChanges(nodes, 'a', { color: 'red' })).toHaveLength(1);
    expect(updateChanges(nodes, 'a', { type: 'event' })).toHaveLength(1);
    expect(updateChanges(nodes, 'a', { price: 3 })).toHaveLength(1);
    expect(updateChanges(nodes, 'a', { location: '家' })).toHaveLength(1);
  });
});
