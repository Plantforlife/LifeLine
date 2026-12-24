import { describe, expect, it } from 'vitest';
import { branchPath, computeLayout, PREVIEW_ID, stackKey } from './layout';
import { L } from './constants';
import { map, n, TODAY } from '../test/helpers';

const opts = { today: TODAY, showProgress: true };

describe('主干和日期框', () => {
  it('没事的日子不显示，今天即使没事也显示', () => {
    const lay = computeLayout(map(n('a', { date: '2026-12-12' })), opts);
    expect(lay.days.map((d) => d.date)).toEqual([TODAY, '2026-12-12']);
    expect(lay.dayByDate.get(TODAY)?.empty).toBe(true);
  });

  it('今天的框在 x=0，之后往右、之前往左，框和框不重叠', () => {
    const lay = computeLayout(
      map(n('p', { date: '2026-12-08' }), n('t', { date: TODAY }), n('f', { date: '2026-12-12' })),
      opts,
    );
    const [past, today, future] = lay.days;
    expect(today.x).toBe(0);
    expect(past.x + past.w + L.DAY_GAP).toBe(today.x);
    expect(today.x + today.w + L.DAY_GAP).toBe(future.x);
  });

  it('框分成上下两块，不横穿主干，各自包住那一侧的节点', () => {
    const lay = computeLayout(map(n('a'), n('b', { side: 'above' })), opts);
    const day = lay.days[0];
    expect(day.above!.bottom).toBeLessThan(-L.PILL_H / 2);
    expect(day.below!.top).toBeGreaterThan(L.PILL_H / 2);
    for (const b of lay.boxes.values()) {
      const f = b.side === 'below' ? day.below! : day.above!;
      expect(b.y).toBeGreaterThanOrEqual(f.top);
      expect(b.y + b.h).toBeLessThanOrEqual(f.bottom);
      expect(b.x + b.w).toBeLessThanOrEqual(day.x + day.w);
    }
  });

  it('只有下方有节点时，上方没有框', () => {
    const day = computeLayout(map(n('a')), opts).days[0];
    expect(day.above).toBeNull();
    expect(day.below).not.toBeNull();
  });

  it('每列有一根从主干长出的竖线，交点记在主干上', () => {
    const lay = computeLayout(map(n('a'), n('b', { col: 1 }), n('c', { col: 1, side: 'above' })), opts);
    const spines = lay.connectors.filter((c) => c.kind === 'spine');
    expect(spines).toHaveLength(3);
    expect(spines.every((s) => s.d.startsWith(`M`) && s.d.includes(' 0V'))).toBe(true);
    expect(lay.days[0].joints).toHaveLength(2);
  });

  it('折线记着每一根连到谁、连在哪：多一根少一根时才知道怎么长、怎么缩', () => {
    const lay = computeLayout(map(n('p'), n('k1', { parentId: 'p' }), n('k2', { parentId: 'p', order: 1 }), n('q', { order: 1 })), opts);
    const [child, spine] = ['child', 'spine'].map((k) => lay.connectors.find((c) => c.kind === k)!);
    expect(child.to.map((t) => t.id)).toEqual(['k1', 'k2']);
    expect(spine.to.map((t) => t.id)).toEqual(['p', 'q']);
    for (const c of [child, spine]) {
      for (const t of c.to) {
        const b = lay.boxes.get(t.id)!;
        expect(t.x).toBe(b.x);
        expect(t.y).toBeGreaterThan(b.y);
        expect(t.y).toBeLessThan(b.y + b.h);
      }
      expect(branchPath(c.x, c.y, c.to, c.dir)).toBe(c.d);
    }
  });
});

describe('紧凑的列', () => {
  it('下方从主干往外一个挨一个，上方镜像', () => {
    const lay = computeLayout(
      map(n('b1', { order: 0 }), n('b2', { order: 1 }), n('u1', { side: 'above', order: 0 })),
      opts,
    );
    const b1 = lay.boxes.get('b1')!;
    const b2 = lay.boxes.get('b2')!;
    const u1 = lay.boxes.get('u1')!;
    expect(b1.y).toBe(L.TRUNK_GAP);
    expect(b2.y).toBe(b1.y + b1.h + L.V_GAP);
    expect(u1.y + u1.h).toBe(-L.TRUNK_GAP);
  });

  it('列按排序值排，空着的值被压缩掉', () => {
    const lay = computeLayout(map(n('a', { col: 0 }), n('b', { col: 7 })), opts);
    const day = lay.days[0];
    expect(day.columns.map((c) => c.index)).toEqual([0, 1]);
    expect(day.columns[1].x).toBe(day.columns[0].x + day.columns[0].w + L.COL_GAP);
    expect(lay.boxes.get('b')!.colIndex).toBe(1);
  });

  it('子项紧跟父节点、缩进一格、有折线；折叠后隐藏', () => {
    const nodes = map(
      n('p', { order: 0 }),
      n('c1', { parentId: 'p', order: 0 }),
      n('c2', { parentId: 'p', order: 1 }),
      n('q', { order: 1 }),
    );
    const lay = computeLayout(nodes, opts);
    const order = lay.days[0].stacks.get(stackKey(0, 'below'))!.map((b) => b.id);
    expect(order).toEqual(['p', 'c1', 'c2', 'q']);
    expect(lay.boxes.get('c1')!.x).toBe(lay.boxes.get('p')!.x + L.INDENT);
    expect(lay.connectors.filter((c) => c.kind === 'child').map((c) => c.id)).toEqual(['child:p']);
    expect(lay.progress.get('p')).toBe('0/2');

    const folded = computeLayout({ ...nodes, p: { ...nodes.p, collapsed: true } }, opts);
    expect(folded.boxes.has('c1')).toBe(false);
    expect(folded.days[0].stacks.get(stackKey(0, 'below'))!.map((b) => b.id)).toEqual(['p', 'q']);
  });

  it('上方节点的子项往上长', () => {
    const lay = computeLayout(map(n('p', { side: 'above' }), n('c', { parentId: 'p' })), opts);
    expect(lay.boxes.get('c')!.y + lay.boxes.get('c')!.h).toBeLessThan(lay.boxes.get('p')!.y);
  });

  it('长标题换行变高，宽度不超过最大值；短标题不小于最小值', () => {
    const lay = computeLayout(
      map(
        n('long', { title: '这是一个特别特别长的标题，需要换行才能显示完整的内容，再长一点，还要再长一点才行' }),
        n('s', { title: '奶', order: 1 }),
      ),
      opts,
    );
    const long = lay.boxes.get('long')!;
    const s = lay.boxes.get('s')!;
    expect(long.w).toBe(L.NODE_MAX_W);
    expect(long.h).toBeGreaterThan(s.h);
    expect(s.w).toBe(L.NODE_MIN_W);
  });

  it('编辑中的卡片按编辑框的宽度排，只会变宽；列和后面的日子跟着让开', () => {
    const nodes = map(n('a', { title: '奶' }), n('f', { date: '2026-12-12' }));
    const before = computeLayout(nodes, opts);
    const wide = computeLayout(nodes, { ...opts, editing: { id: 'a', w: 300 } });
    expect(wide.boxes.get('a')!.w).toBe(300);
    expect(wide.days[0].columns[0].w).toBe(300);
    expect(wide.boxes.get('f')!.x - before.boxes.get('f')!.x).toBe(300 - before.boxes.get('a')!.w);
    // 比原来的宽度窄时不缩
    expect(computeLayout(nodes, { ...opts, editing: { id: 'a', w: 10 } }).boxes.get('a')!.w).toBe(before.boxes.get('a')!.w);
  });

  it('中等缩放时编辑中的卡片用量到的高度，别的卡片还是一行高', () => {
    const nodes = map(n('a'), n('b', { order: 1 }));
    const lay = computeLayout(nodes, { ...opts, compact: true, heights: { a: 64, b: 64 }, editing: { id: 'a', w: 200 } });
    expect(lay.boxes.get('a')!.h).toBe(64);
    expect(lay.boxes.get('b')!.h).toBeLessThan(64);
  });

  it('拖到节点上时预览的小节点排进它子项的最后，后面的节点让开，折线连过去', () => {
    const nodes = map(n('a', { order: 0 }), n('a1', { parentId: 'a', order: 0 }), n('b', { order: 1 }));
    const before = computeLayout(nodes, opts);
    const lay = computeLayout(nodes, { ...opts, preview: { parentId: 'a', w: 100 } });
    const pv = lay.preview!;
    const a = lay.boxes.get('a')!;
    const a1 = lay.boxes.get('a1')!;
    expect(pv.x).toBe(a.x + L.INDENT);
    expect(pv.y).toBe(a1.y + a1.h + L.V_GAP);
    expect(pv.h).toBe(L.MINI_H);
    expect(lay.boxes.get('b')!.y - before.boxes.get('b')!.y).toBe(L.MINI_H + L.V_GAP);
    // 它前面的节点不动；它不在 boxes、stacks 里
    expect(a.y).toBe(before.boxes.get('a')!.y);
    expect(lay.boxes.has(PREVIEW_ID)).toBe(false);
    expect(lay.days[0].stacks.get(stackKey(0, 'below'))!.some((b) => b.id === PREVIEW_ID)).toBe(false);
    // 父节点的折线连到它
    const line = lay.connectors.find((c) => c.id === 'child:a')!;
    expect(line.d).toContain(`H${pv.x}`);
    expect(line.d).toContain(`${pv.y + pv.h / 2}`);
    // 不比父节点的右边宽，列宽不变
    const wide = computeLayout(nodes, { ...opts, preview: { parentId: 'a', w: 999 } });
    expect(wide.days[0].columns[0].w).toBe(before.days[0].columns[0].w);
  });

  it('主干上方的节点：小节点往上长；没有子项的节点小节点就在它旁边', () => {
    const nodes = map(n('u', { side: 'above' }), n('v', { side: 'above', order: 1 }));
    const lay = computeLayout(nodes, { ...opts, preview: { parentId: 'u', w: 100 } });
    const u = lay.boxes.get('u')!;
    const pv = lay.preview!;
    expect(pv.y + pv.h).toBe(u.y - L.V_GAP);
    expect(lay.boxes.get('v')!.y + lay.boxes.get('v')!.h).toBe(pv.y - L.V_GAP);
  });

  it('量到的真实高度优先于估算', () => {
    const lay = computeLayout(map(n('a'), n('b', { order: 1 })), { ...opts, heights: { a: 100 } });
    expect(lay.boxes.get('b')!.y).toBe(L.TRUNK_GAP + 100 + L.V_GAP);
  });

  it('关掉进度显示后只有折叠的节点显示进度', () => {
    const nodes = map(n('p'), n('c', { parentId: 'p' }), n('q', { order: 1, collapsed: true }), n('qc', { parentId: 'q' }));
    const lay = computeLayout(nodes, { ...opts, showProgress: false });
    expect(lay.progress.has('p')).toBe(false);
    expect(lay.progress.get('q')).toBe('0/1');
  });

  it('收起时写着藏了几个（各层都算，文字子项也算）；展开着是 0，没有子项的没有', () => {
    const nodes = map(
      n('p', { type: 'text', collapsed: true }),
      n('c1', { type: 'text', parentId: 'p' }),
      n('c2', { type: 'text', parentId: 'c1' }),
      n('q', { type: 'text', order: 1 }),
      n('qc', { type: 'text', parentId: 'q' }),
    );
    const lay = computeLayout(nodes, opts);
    expect(lay.folds.get('p')).toBe(2);
    expect(lay.folds.get('q')).toBe(0);
    expect(lay.folds.has('qc')).toBe(false);
    // 逾期画布里不能折叠
    expect(computeLayout(nodes, { ...opts, crumbs: new Map() }).folds.size).toBe(0);
  });
});
