import { describe, expect, it } from 'vitest';
import { makeClip, outlineClip, parseOutline, pasteChanges } from './clipboard';
import { applyChanges, makeNode, nestChanges } from './actions';
import { composeChanges } from '../store/store';
import { kids } from './tree';
import { map, n, TODAY } from '../test/helpers';

const NL = String.fromCharCode(10);

describe('复制、粘贴、Alt 拖复制', () => {
  const base = () => map(n('a', { title: '买菜', order: 1 }), n('k1', { parentId: 'a', title: '牛奶', order: 0 }), n('k2', { parentId: 'a', title: '鸡蛋', order: 1 }), n('b', { title: '倒垃圾', order: 2 }));

  it('一个节点复制成它的正文；多个是 Markdown 列表，子项缩进', () => {
    const nodes = base();
    expect(makeClip(nodes, ['b'])?.text).toBe('倒垃圾');
    expect(makeClip(nodes, ['a', 'b'])?.text).toBe(['- 买菜', '  - 牛奶', '  - 鸡蛋', '- 倒垃圾'].join(NL));
  });

  it('备注跟着正文一起复制，粘贴出来还是备注', () => {
    const nodes = map(n('a', { title: '取快递', note: '菜鸟驿站\n取件码 1108', order: 1 }), n('b', { title: '倒垃圾', order: 2 }));
    expect(makeClip(nodes, ['a'])?.text).toBe(['取快递', '菜鸟驿站', '取件码 1108'].join(NL));
    expect(makeClip(nodes, ['a', 'b'])?.text).toBe(['- 取快递', '  菜鸟驿站', '  取件码 1108', '- 倒垃圾'].join(NL));
    const [c] = pasteChanges(nodes, makeClip(nodes, ['a'])!, { date: TODAY, parentId: null, col: 0, side: 'below', order: 3 });
    expect(c.after).toMatchObject({ title: '取快递', note: '菜鸟驿站\n取件码 1108' });
  });

  it('选了父节点又选了它的子项：只算父节点（子项跟着走）', () => {
    const clip = makeClip(base(), ['a', 'k1']);
    expect(clip?.roots).toEqual(['a']);
    expect(clip?.nodes.map((x) => x.id)).toEqual(['a', 'k1', 'k2']);
  });

  it('粘贴：换新的 id，连子项一起，日期跟着落点，排在落点上', () => {
    const nodes = base();
    const clip = makeClip(nodes, ['a'])!;
    const p = { date: '2026-12-12', parentId: null, col: 0, side: 'below' as const, order: 5 };
    const changes = pasteChanges(nodes, clip, p, 100);
    expect(changes).toHaveLength(3);
    const next = applyChanges(nodes, changes);
    const top = changes.map((c) => c.after!).find((x) => x.parentId === null)!;
    expect(top.id).not.toBe('a');
    expect(top).toMatchObject({ title: '买菜', date: '2026-12-12', order: 5, createdAt: 100 });
    expect(kids(next, top.id).map((x) => x.title)).toEqual(['牛奶', '鸡蛋']);
    expect(kids(next, top.id).every((x) => x.date === '2026-12-12')).toBe(true);
    // 原来的还在
    expect(next.a.date).toBe(TODAY);
  });

  it('复制出来的重复事项是新的一串', () => {
    const nodes = map(n('r', { seriesId: 's1', repeat: { freq: 'daily', interval: 1, anchor: TODAY } }));
    const changes = pasteChanges(nodes, makeClip(nodes, ['r'])!, { date: TODAY, parentId: null, col: 0, side: 'below', order: 3 });
    expect(changes[0].after?.seriesId).toBeNull();
  });

  it('多个一起粘贴时依次排在落点和下一个同级之间', () => {
    const nodes = base();
    const clip = makeClip(nodes, ['a', 'b'])!;
    // 落在 a(1) 和 b(2) 之间
    const changes = pasteChanges(nodes, clip, { date: TODAY, parentId: null, col: 0, side: 'below', order: 1.5 });
    const tops = changes.map((c) => c.after!).filter((x) => x.parentId === null).map((x) => x.order);
    expect(tops[0]).toBe(1.5);
    expect(tops[1]).toBeGreaterThan(1.5);
    expect(tops[1]).toBeLessThan(2);
  });
});

describe('从别处复制来的列表拆成一棵树', () => {
  const tree = (...lines: string[]) => parseOutline(lines.join(NL))?.map((x) => '  '.repeat(x.depth) + (x.type === 'todo' ? (x.status === 'done' ? '[x]' : '[ ]') : '') + x.title) ?? null;

  it('按缩进分层：空格、制表符、数字编号都认', () => {
    expect(tree('- 搬家', '  - 纸箱', '    - 大号十个', '  - 胶带', '- 打电话')).toEqual(['搬家', '  纸箱', '    大号十个', '  胶带', '打电话']);
    expect(tree('* 一', '\t* 二', '\t\t* 三')).toEqual(['一', '  二', '    三']);
    expect(tree('1. 先洗', '2. 再切', '   1) 切丝')).toEqual(['先洗', '再切', '  切丝']);
    expect(tree('1、买菜', '2、倒垃圾')).toEqual(['买菜', '倒垃圾']);
  });

  it('[ ] / [x] 是待办，带着勾没勾', () => {
    expect(tree('- [ ] 牛奶', '- [x] 鸡蛋', '- 说明')).toEqual(['[ ]牛奶', '[x]鸡蛋', '说明']);
  });

  it('缩进更深的普通行是上一条的正文；列表项之间的空行不算', () => {
    expect(tree('- 取快递', '  取件码 3-2', '', '- 回家')).toEqual(['取快递' + NL + '取件码 3-2', '回家']);
  });

  it('从中间开始复制、第一行就带缩进也行', () => {
    expect(tree('    - 大号', '  - 胶带')).toEqual(['大号', '胶带']);
  });

  it('夹着普通段落、只有一条、不是列表的：不拆', () => {
    expect(tree('买菜清单：', '- 牛奶', '- 鸡蛋')).toBeNull();
    expect(tree('- 牛奶', '记得带袋子')).toBeNull();
    expect(tree('- 牛奶')).toBeNull();
    expect(tree('今天天气不错', '去散步')).toBeNull();
    expect(tree('3.5 元', '2.5 元')).toBeNull();
    expect(tree('---', '---')).toBeNull();
    expect(tree('-5 度', '-3 度')).toBeNull();
  });

  it('自己复制的文字拿到别处再贴回来，层级和多行正文都在', () => {
    const nodes = map(n('a', { title: '搬家', type: 'text', order: 0 }), n('b', { title: '纸箱' + NL + '大号', type: 'text', parentId: 'a', order: 0 }), n('c', { title: '胶带', type: 'text', parentId: 'b', order: 0 }));
    const items = parseOutline(makeClip(nodes, ['a'])!.text)!;
    const changes = pasteChanges({}, outlineClip(items, makeNode, 5), { date: TODAY, parentId: null, col: 2, side: 'above', order: 7 }, 9);
    const next = applyChanges({}, changes);
    const root = Object.values(next).find((x) => !x.parentId)!;
    expect(root).toMatchObject({ title: '搬家', col: 2, side: 'above', order: 7, date: TODAY });
    const [k] = kids(next, root.id);
    expect(k.title).toBe('纸箱' + NL + '大号');
    expect(kids(next, k.id).map((x) => x.title)).toEqual(['胶带']);
  });

  it('勾过的带完成时间', () => {
    const clip = outlineClip(parseOutline('- [x] 一' + NL + '- [ ] 二')!, makeNode, 5);
    expect(clip.nodes.map((x) => x.completedAt)).toEqual([5, null]);
    expect(clip.roots).toHaveLength(2);
  });
});

describe('放进子项（Ctrl 拖到节点上）', () => {
  it('排在目标的子项最后，日期跟着目标', () => {
    const nodes = map(n('t', { date: '2026-12-12' }), n('t1', { parentId: 't', date: '2026-12-12', order: 0 }), n('x'), n('y'));
    const next = applyChanges(nodes, nestChanges(nodes, ['x', 'y'], 't'));
    expect(kids(next, 't').map((k) => k.id)).toEqual(['t1', 'x', 'y']);
    expect(next.x.date).toBe('2026-12-12');
  });

  it('不能放进自己或自己的子项里', () => {
    const nodes = map(n('a'), n('c', { parentId: 'a' }));
    expect(nestChanges(nodes, ['a'], 'a')).toEqual([]);
    expect(nestChanges(nodes, ['a'], 'c')).toEqual([]);
  });
});

describe('同一次编辑合成一条撤销记录', () => {
  it('同一个节点只留最早的 before 和最新的 after', () => {
    const v1 = n('a', { title: '1' });
    const v2 = { ...v1, title: '2' };
    const v3 = { ...v1, title: '3' };
    const merged = composeChanges([{ id: 'a', before: v1, after: v2 }], [{ id: 'a', before: v2, after: v3 }]);
    expect(merged).toEqual([{ id: 'a', before: v1, after: v3 }]);
  });

  it('新建后又删掉（空白的新节点）：抵消成什么都没有', () => {
    const v = n('a', { title: '' });
    expect(composeChanges([{ id: 'a', before: null, after: v }], [{ id: 'a', before: v, after: null }])).toEqual([]);
  });
});
