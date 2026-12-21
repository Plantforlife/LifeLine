import { describe, expect, it } from 'vitest';
import { computeLayout } from './layout';
import { computeDrop, nestTargetAt } from './drop';
import { L } from './constants';
import { subtree } from '../model/tree';
import { map, n, TODAY } from '../test/helpers';

const opts = { today: TODAY, showProgress: true };

function setup() {
  const nodes = map(
    n('a', { order: 0 }),
    n('a1', { parentId: 'a', order: 0 }),
    n('a2', { parentId: 'a', order: 1 }),
    n('b', { order: 1 }),
  );
  return { nodes, lay: computeLayout(nodes, opts) };
}

const mid = (b: { y: number; h: number }) => b.y + b.h / 2;

describe('移动', () => {
  it('拖到两个根节点之间：排序值落在中间，插入线在两者之间', () => {
    const nodes = map(n('x', { order: 0 }), n('y', { order: 1 }), n('z', { order: 2 }));
    const lay = computeLayout(nodes, opts);
    const x = lay.boxes.get('x')!;
    const y = lay.boxes.get('y')!;
    const col = lay.days[0].columns[0];
    const t = computeDrop(nodes, lay, {
      mode: 'move',
      sourceId: 'z',
      pointer: { x: col.x + 20, y: (mid(x) + mid(y)) / 2 },
      leftX: col.x,
      exclude: new Set(['z']),
    })!;
    expect(t.parentId).toBeNull();
    expect(t.order).toBeGreaterThan(0);
    expect(t.order).toBeLessThan(1);
    expect(t.line!.y).toBeGreaterThan(x.y + x.h);
    expect(t.line!.y).toBeLessThan(y.y);
  });

  it('左边缘往右缩进一格就成为上一个节点的子项', () => {
    const nodes = map(n('x', { order: 0 }), n('y', { order: 1 }), n('z', { order: 2 }));
    const lay = computeLayout(nodes, opts);
    const x = lay.boxes.get('x')!;
    const col = lay.days[0].columns[0];
    const t = computeDrop(nodes, lay, {
      mode: 'move',
      sourceId: 'z',
      pointer: { x: col.x + 40, y: x.y + x.h + 1 },
      leftX: col.x + L.INDENT,
      exclude: new Set(['z']),
    })!;
    expect(t.parentId).toBe('x');
    expect(t.depth).toBe(1);
  });

  it('插在父节点和它第一个子项之间时只能当子项', () => {
    const { nodes, lay } = setup();
    const a = lay.boxes.get('a')!;
    const col = lay.days[0].columns[0];
    const t = computeDrop(nodes, lay, {
      mode: 'move',
      sourceId: 'b',
      pointer: { x: col.x + 10, y: a.y + a.h + 2 },
      leftX: col.x,
      exclude: new Set(['b']),
    })!;
    expect(t.parentId).toBe('a');
  });

  it('把自己整棵子树排除在外，不会挂到自己的子项下', () => {
    const { nodes, lay } = setup();
    const a2 = lay.boxes.get('a2')!;
    const col = lay.days[0].columns[0];
    const t = computeDrop(nodes, lay, {
      mode: 'move',
      sourceId: 'a',
      pointer: { x: col.x + 80, y: mid(a2) + 1 },
      leftX: col.x + L.INDENT * 3,
      exclude: new Set(subtree(nodes, 'a').map((x) => x.id)),
    })!;
    expect(t.parentId === null || t.parentId === 'b').toBe(true);
    expect(['a', 'a1', 'a2']).not.toContain(t.parentId);
  });

  it('拖到最后一列右边就新开一列', () => {
    const { nodes, lay } = setup();
    const col = lay.days[0].columns[0];
    const t = computeDrop(nodes, lay, {
      mode: 'move',
      sourceId: 'b',
      pointer: { x: col.x + col.w + 60, y: 40 },
      exclude: new Set(['b']),
    })!;
    expect(t.newColumn).toBe(true);
    expect(t.col).toBe(1);
    expect(t.colLine).not.toBeNull();
  });

  it('拖到主干上方就放到上方', () => {
    const { nodes, lay } = setup();
    const col = lay.days[0].columns[0];
    const t = computeDrop(nodes, lay, {
      mode: 'move',
      sourceId: 'b',
      pointer: { x: col.x + 10, y: -30 },
      leftX: col.x,
      exclude: new Set(['b']),
    })!;
    expect(t.side).toBe('above');
    expect(t.parentId).toBeNull();
  });

  it('按住 Alt 右键拖：落到指针所在的那一天，可以改日期', () => {
    const nodes = map(n('a'), n('far', { date: '2026-12-20' }));
    const lay = computeLayout(nodes, opts);
    const far = lay.dayByDate.get('2026-12-20')!;
    const fb = lay.boxes.get('far')!;
    const t = computeDrop(nodes, lay, {
      mode: 'move',
      sourceId: 'a',
      pointer: { x: far.x + 30, y: fb.y + fb.h + 4 },
      leftX: far.columns[0].x,
      exclude: new Set(['a']),
      crossDate: true,
    })!;
    expect(t.date).toBe('2026-12-20');
    expect(t.parentId).toBeNull();
  });

  it('移动只在自己那一天里找落点', () => {
    const nodes = map(n('a'), n('far', { date: '2026-12-20' }));
    const lay = computeLayout(nodes, opts);
    const far = lay.dayByDate.get('2026-12-20')!;
    const t = computeDrop(nodes, lay, {
      mode: 'move',
      sourceId: 'a',
      pointer: { x: far.x + 20, y: 40 },
      exclude: new Set(['a']),
    })!;
    expect(t.date).toBe(TODAY);
  });
});

describe('拖到节点上放进子项', () => {
  it('卡片中间那一段才算放进，上下边缘留给插入线', () => {
    const { lay } = setup();
    const b = lay.boxes.get('b')!;
    const x = b.x + 20;
    expect(nestTargetAt(lay, { x, y: mid(b) }, new Set())?.id).toBe('b');
    expect(nestTargetAt(lay, { x, y: b.y + 2 }, new Set())).toBeNull();
    expect(nestTargetAt(lay, { x, y: b.y + b.h - 2 }, new Set())).toBeNull();
    // 被拖的自己（和后代）不算；指定日子时别的日子不算
    expect(nestTargetAt(lay, { x, y: mid(b) }, new Set(['b']))).toBeNull();
    expect(nestTargetAt(lay, { x, y: mid(b) }, new Set(), '2026-12-25')).toBeNull();
  });
});

describe('Alt / Ctrl 拖出', () => {
  it('Ctrl：成为源节点的子项，按指针位置插在子项之间', () => {
    const { nodes, lay } = setup();
    const a1 = lay.boxes.get('a1')!;
    const a2 = lay.boxes.get('a2')!;
    const t = computeDrop(nodes, lay, { mode: 'child', sourceId: 'a', pointer: { x: 0, y: (mid(a1) + mid(a2)) / 2 } })!;
    expect(t.parentId).toBe('a');
    expect(t.order).toBeGreaterThan(0);
    expect(t.order).toBeLessThan(1);
  });

  it('Ctrl：拖到子项最上面、最下面就排在最前、最后；指针拖到别处也还是这个节点的子项', () => {
    const { nodes, lay } = setup();
    const a1 = lay.boxes.get('a1')!;
    const first = computeDrop(nodes, lay, { mode: 'child', sourceId: 'a', pointer: { x: 0, y: a1.y } })!;
    expect(first.order).toBeLessThan(0);
    const far = computeDrop(nodes, lay, { mode: 'child', sourceId: 'a', pointer: { x: 900, y: 900 } })!;
    expect(far.parentId).toBe('a');
    expect(far.order).toBeGreaterThan(1);
  });

  it('Ctrl：从没有子项的节点拖出，插入线在它下面缩进一格', () => {
    const { nodes, lay } = setup();
    const b = lay.boxes.get('b')!;
    const t = computeDrop(nodes, lay, { mode: 'child', sourceId: 'b', pointer: { x: b.x, y: b.y + b.h + 30 } })!;
    expect(t.parentId).toBe('b');
    expect(t.depth).toBe(1);
    expect(t.line!.x).toBe(b.x + L.INDENT);
    expect(t.line!.y).toBeGreaterThan(b.y + b.h);
  });

  it('Alt 拖子项：成为同一父节点下的同级', () => {
    const { nodes, lay } = setup();
    const a2 = lay.boxes.get('a2')!;
    const t = computeDrop(nodes, lay, { mode: 'sibling', sourceId: 'a1', pointer: { x: 0, y: a2.y + a2.h + 20 } })!;
    expect(t.parentId).toBe('a');
    expect(t.order).toBeGreaterThan(1);
  });

  it('Alt 拖根节点：只放在根层级，不会插进别人的子项之间', () => {
    const { nodes, lay } = setup();
    const a1 = lay.boxes.get('a1')!;
    const col = lay.days[0].columns[0];
    const t = computeDrop(nodes, lay, { mode: 'sibling', sourceId: 'b', pointer: { x: col.x + 60, y: mid(a1) + 1 } })!;
    expect(t.parentId).toBeNull();
    expect(t.order).toBeGreaterThan(0);
    expect(t.order).toBeLessThan(1);
  });
});

describe('双击新建', () => {
  it('空的今天：放在第 0 列', () => {
    const lay = computeLayout(map(), opts);
    const t = computeDrop(map(), lay, { mode: 'create', sourceId: null, pointer: { x: 40, y: 40 } })!;
    expect(t).toMatchObject({ date: TODAY, col: 0, side: 'below', parentId: null });
  });

  it('选离双击位置最近的那一天', () => {
    const nodes = map(n('a'), n('f', { date: '2026-12-15' }));
    const lay = computeLayout(nodes, opts);
    const f = lay.dayByDate.get('2026-12-15')!;
    const t = computeDrop(nodes, lay, { mode: 'create', sourceId: null, pointer: { x: f.x + f.w + 5, y: 60 } })!;
    expect(t.date).toBe('2026-12-15');
  });
});
