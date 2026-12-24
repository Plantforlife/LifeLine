// 还没定日子的：没想好、最近、过阵子、以后。换栏、排先后、放进子项、复制粘贴、小时间轴的排版和落点。

import { describe, expect, it } from 'vitest';
import { applyChanges, makeNode, moveManyChanges, nestChanges, shiftChanges, undateChanges, undatedNode, whenChanges, whenPlacement } from './actions';
import { makeClip, pasteChanges } from './clipboard';
import { kids, undatedIn } from './tree';
import { WHENS, whenKey, whenOf } from './when';
import { computeDrop } from '../layout/drop';
import { computeLayout } from '../layout/layout';
import { L } from '../layout/constants';
import { describeChange } from '../lib/history';
import { describeHit, hitWhen, searchNodes } from '../lib/search';
import { map, n, TODAY } from '../test/helpers';

const loose = (id: string, col = 0, extra: Parameters<typeof n>[1] = {}) => n(id, { date: null, col, ...extra });
const names = (nodes: ReturnType<typeof map>, col: number) => undatedIn(nodes, col).map((x) => x.id);

describe('在哪一栏', () => {
  it('从「没想好」到「以后」一共四栏，认不出来的算没想好', () => {
    expect(WHENS.map((w) => w.label)).toEqual(['没想好', '最近', '过阵子', '以后']);
    expect(WHENS.map((w) => w.col)).toEqual([0, 1, 2, 3]);
    expect([0, 3, 7, -1, 1.5].map((col) => whenOf({ col }))).toEqual([0, 3, 0, 0, 0]);
  });

  it('新记的排在那一栏最后，默认是没想好', () => {
    const nodes = map(loose('a', 0, { order: 4 }), loose('b', 1, { order: 9 }));
    expect(whenPlacement(nodes)).toMatchObject({ date: null, parentId: null, col: 0, order: 5 });
    expect(whenPlacement(nodes, 1)).toMatchObject({ col: 1, order: 10 });
    expect(whenPlacement(nodes, 3)).toMatchObject({ col: 3, order: 0 });
    expect(undatedNode(nodes, '学游泳', 3)).toMatchObject({ title: '学游泳', date: null, col: 3 });
  });

  it('换一栏：排到那边最后，子项跟着走；已经在那一栏的不动', () => {
    const nodes = map(loose('a'), loose('a1', 0, { parentId: 'a' }), loose('b', 1), loose('c', 1, { order: 1 }));
    const after = applyChanges(nodes, whenChanges(nodes, ['a', 'c'], 1));
    expect(names(after, 1)).toEqual(['b', 'c', 'a']);
    expect(kids(after, 'a').map((x) => x.id)).toEqual(['a1']);
    expect(whenChanges(nodes, ['b', 'c'], 1)).toEqual([]);
  });

  it('选着子项换栏：从父节点里拿出来', () => {
    const nodes = map(loose('a'), loose('a1', 0, { parentId: 'a' }));
    const after = applyChanges(nodes, whenChanges(nodes, ['a1'], 2));
    expect(after.a1).toMatchObject({ parentId: null, col: 2, date: null });
    expect(names(after, 0)).toEqual(['a']);
  });

  it('从某一天移到未定：进没想好，子项的日子也没了', () => {
    const nodes = map(n('d', { col: 2, side: 'above' }), n('d1', { parentId: 'd' }), loose('a'));
    const after = applyChanges(nodes, undateChanges(nodes, ['d']));
    expect(names(after, 0)).toEqual(['a', 'd']);
    expect(after.d1).toMatchObject({ date: null, parentId: 'd' });
  });

  it('往前、往后挪：有日子的挪一天，未定的换一栏，到头就不动', () => {
    const nodes = map(n('d'), loose('a'), loose('z', 3), loose('b', 1));
    const later = applyChanges(nodes, shiftChanges(nodes, ['d', 'a', 'z'], 1));
    expect(later.d.date).toBe('2026-12-11');
    expect(later.a.col).toBe(1);
    expect(later.z.col).toBe(3);
    expect(names(later, 1)).toEqual(['b', 'a']);
    expect(shiftChanges(nodes, ['a'], -1)).toEqual([]);
    expect(applyChanges(nodes, shiftChanges(nodes, ['b'], -1)).b.col).toBe(0);
  });
});

describe('和时间轴来回', () => {
  it('好几个一起从某天拖到未定的两条之间：挨着放，先后不变', () => {
    const nodes = map(loose('a', 1), loose('b', 1, { order: 1 }), n('x'), n('x1', { parentId: 'x' }), n('y', { order: 1 }));
    const after = applyChanges(nodes, moveManyChanges(nodes, ['x', 'y'], { date: null, parentId: null, col: 1, side: 'below', order: 0.5 }));
    expect(names(after, 1)).toEqual(['a', 'x', 'y', 'b']);
    expect(after.x1.date).toBeNull();
  });

  it('放进未定的一条里：变成它的子项，日子跟着它没了', () => {
    const nodes = map(loose('a', 2), n('x'), n('x1', { parentId: 'x' }));
    const after = applyChanges(nodes, nestChanges(nodes, ['x'], 'a'));
    expect(kids(after, 'a').map((k) => k.id)).toEqual(['x']);
    expect([after.x.date, after.x1.date]).toEqual([null, null]);
  });

  it('复制一条有日子的，粘到未定：连子项一起是未定的，原来的不动', () => {
    const nodes = map(n('x'), n('x1', { parentId: 'x' }), loose('a', 1));
    const changes = pasteChanges(nodes, makeClip(nodes, ['x'])!, { date: null, parentId: null, col: 1, side: 'below', order: 1 });
    const after = applyChanges(nodes, changes);
    expect(changes).toHaveLength(2);
    expect(changes.every((c) => c.after?.date === null)).toBe(true);
    expect(undatedIn(after, 1)).toHaveLength(2);
    expect(after.x.date).toBe(TODAY);
  });
});

describe('小时间轴', () => {
  const opts = { today: TODAY, showProgress: true, undated: true };
  const nodes = map(n('day'), loose('a'), loose('a1', 0, { parentId: 'a', status: 'done' }), loose('b', 1), loose('c', 1, { order: 1 }));
  const lay = computeLayout(nodes, opts);
  const box = (id: string) => lay.boxes.get(id)!;

  it('四栏都在，从左到右不重叠，都在主干下面；有日子的不算', () => {
    expect(lay.days.map((d) => d.date)).toEqual([0, 1, 2, 3].map(whenKey));
    expect(lay.days.map((d) => d.empty)).toEqual([false, false, true, true]);
    lay.days.slice(1).forEach((d, i) => expect(d.x).toBe(lay.days[i].x + lay.days[i].w + L.WHEN_GAP));
    expect(lay.days[0].x).toBe(0);
    expect(lay.days.every((d) => d.above === null && !d.isToday)).toBe(true);
    expect([...lay.boxes.keys()].sort()).toEqual(['a', 'a1', 'b', 'c']);
    expect([...lay.boxes.values()].every((b) => b.y > 0)).toBe(true);
    expect(lay.progress.get('a')).toBe('1/1');
  });

  it('大时间轴里没有它们', () => {
    const main = computeLayout(nodes, { today: TODAY, showProgress: true });
    expect([...main.boxes.keys()]).toEqual(['day']);
  });

  it('同一栏里、换一栏、从某天拖进来，都落在指着的地方', () => {
    const b = box('b');
    const c = box('c');
    const between = { x: b.x + 20, y: (b.y + b.h + c.y) / 2 };
    for (const id of ['a', 'day']) {
      const t = computeDrop(nodes, lay, { mode: 'move', crossDate: true, sourceId: id, pointer: between, leftX: b.x, exclude: new Set([id]) })!;
      expect(t).toMatchObject({ date: null, parentId: null, col: 1, side: 'below' });
      expect(t.order).toBeGreaterThan(0);
      expect(t.order).toBeLessThan(1);
    }
  });

  it('空着的栏、栏与栏中间、最右边外面、主干上面：都有地方放，不会新开一天', () => {
    const [, , later, someday] = lay.days;
    const at = (x: number, y: number) => computeDrop(nodes, lay, { mode: 'move', crossDate: true, sourceId: 'b', pointer: { x, y }, leftX: x - 20, exclude: new Set(['b']) })!;
    expect(at(later.x + later.w / 2, later.below!.top + 20)).toMatchObject({ date: null, col: 2, order: 0 });
    expect(at(someday.x + someday.w + 400, 60)).toMatchObject({ date: null, col: 3 });
    expect(at(-300, 60)).toMatchObject({ date: null, col: 0 });
    expect(at(later.x + 20, -60)).toMatchObject({ date: null, col: 2, side: 'below' });
  });

  it('双击空着的栏：在那一栏新建', () => {
    const d = lay.days[3];
    const t = computeDrop(nodes, lay, { mode: 'create', sourceId: null, pointer: { x: d.x + d.w / 2, y: d.below!.top + 24 } })!;
    expect(t).toMatchObject({ date: null, parentId: null, col: 3 });
  });
});

describe('搜得到、说得清', () => {
  const nodes = map(loose('a', 1, { title: '修自行车' }), loose('a1', 0, { parentId: 'a', title: '买刹车片' }), loose('b', 0, { title: '学做寿司' }), n('d', { title: '最近的地铁站' }));

  it('按栏名搜：只列最外层的；正文里有这两个字的也在', () => {
    expect(searchNodes(nodes, '最近', TODAY).ids.sort()).toEqual(['a', 'd']);
    expect(searchNodes(nodes, '未定', TODAY).ids.sort()).toEqual(['a', 'b']);
    expect(describeHit(nodes.a, nodes, '最近', false, TODAY)).toMatchObject({ dateHit: true, detail: null });
    expect(describeHit(nodes.d, nodes, '最近', false, TODAY)).toMatchObject({ dateHit: false, titleMarks: [[0, 2]] });
  });

  it('结果右边写在哪一栏，子项跟着最外层的', () => {
    expect(hitWhen(nodes.a, nodes, TODAY)).toBe('未定 · 最近');
    expect(hitWhen(nodes.a1, nodes, TODAY)).toBe('未定 · 最近');
    expect(hitWhen(nodes.b, nodes, TODAY)).toBe('未定');
    expect(hitWhen(nodes.d, nodes, TODAY)).toBe('今天');
  });

  it('改动记录写从哪栏到哪栏；同一栏里换先后还是「移动」', () => {
    const a = makeNode({ date: null, col: 1 });
    const change = (after: Partial<typeof a>) => describeChange({ ts: 0, kind: 'update', before: a, after: { ...a, ...after } });
    expect(change({ col: 3, order: 5 })).toBe('最近 → 以后');
    expect(change({ order: 5 })).toBe('移动');
  });
});
