import { describe, expect, it } from 'vitest';
import { applyChanges, dateChanges, datesChanges, undateChanges, undatedNode, undatedRoots } from './actions';
import { isOverdue, overdueIds, overdueView } from './overdue';
import { dueBetween, fireTime } from '../lib/reminders';
import { computeLayout } from '../layout/layout';
import { map, n } from '../test/helpers';

const TODAY = '2026-12-10';

describe('提醒（到时刻发通知）', () => {
  const at = (d: string, hh: number, mm: number) => new Date(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8), hh, mm).getTime();

  it('待办和日程有日期和时刻就到点提醒一次', () => {
    expect(fireTime(n('a', { date: TODAY, time: '15:00' }))).toBe(at(TODAY, 15, 0));
    expect(fireTime(n('e', { type: 'event', date: TODAY, time: '09:30' }))).toBe(at(TODAY, 9, 30));
  });

  it('没有时刻、文字和购物、完成了的待办都不提醒；旧的提前量不再起作用', () => {
    expect(fireTime(n('a', { date: TODAY }))).toBeNull();
    expect(fireTime(n('t', { type: 'text', date: TODAY, time: '10:00' }))).toBeNull();
    expect(fireTime(n('s', { type: 'shopping', date: TODAY, time: '10:00' }))).toBeNull();
    expect(fireTime(n('d', { date: TODAY, time: '10:00', status: 'done' }))).toBeNull();
    expect(fireTime(n('r', { date: TODAY, time: '10:00', reminders: [30] }))).toBe(at(TODAY, 10, 0));
  });

  it('按时间段找出到点的', () => {
    const t = at(TODAY, 15, 0);
    const nodes = map(n('a', { date: TODAY, time: '15:00' }), n('b', { date: TODAY, time: '15:00', status: 'done' }));
    expect(dueBetween(nodes, t - 1000, t).map((f) => f.id)).toEqual(['a']);
    expect(dueBetween(nodes, t, t + 1000)).toEqual([]);
  });
});

describe('逾期', () => {
  it('过了当天还没做完才算逾期', () => {
    expect(isOverdue(n('a', { date: '2026-12-09' }), TODAY)).toBe(true);
    expect(isOverdue(n('b', { date: TODAY }), TODAY)).toBe(false);
    expect(isOverdue(n('c', { date: '2026-12-09', status: 'done' }), TODAY)).toBe(false);
    expect(isOverdue(n('d', { date: null }), TODAY)).toBe(false);
  });

  it('父节点没逾期的子项提到根层级，带上父节点路径', () => {
    const nodes = map(
      n('p', { date: '2026-12-08', status: 'done', col: 3, side: 'above' }),
      n('c', { date: '2026-12-08', parentId: 'p' }),
      n('q', { date: '2026-12-08' }),
      n('qc', { date: '2026-12-08', parentId: 'q' }),
    );
    expect(overdueIds(nodes, TODAY).sort()).toEqual(['c', 'q', 'qc']);
    const v = overdueView(nodes, TODAY);
    expect(v.nodes.c).toMatchObject({ parentId: null, col: 3, side: 'above' });
    expect(v.crumbs.get('c')).toBe('p › ');
    // 父节点有好几行时，路径里只写第一行
    const multi = { ...nodes, p: { ...nodes.p, title: '周会' + String.fromCharCode(10) + '带上周报' } };
    expect(overdueView(multi, TODAY).crumbs.get('c')).toBe('周会 › ');
    expect(v.nodes.qc.parentId).toBe('q');
    const lay = computeLayout(v.nodes, { today: TODAY, showProgress: true, includeToday: false, crumbs: v.crumbs });
    expect(lay.days.map((d) => d.date)).toEqual(['2026-12-08']);
  });

  it('批量改到今天：一起改的子项不重复处理', () => {
    const nodes = map(n('p', { date: '2026-12-08' }), n('c', { date: '2026-12-08', parentId: 'p' }), n('x', { date: '2026-12-07' }));
    const next = applyChanges(nodes, datesChanges(nodes, ['p', 'c', 'x'], TODAY));
    expect([next.p.date, next.c.date, next.x.date]).toEqual([TODAY, TODAY, TODAY]);
    expect(next.c.parentId).toBe('p');
  });
});

describe('未定', () => {
  it('移到未定：连同后代没了日期，排在面板最后', () => {
    const nodes = map(n('u', { date: null, order: 5 }), n('p', { date: TODAY }), n('c', { date: TODAY, parentId: 'p' }));
    const next = applyChanges(nodes, undateChanges(nodes, ['p']));
    expect(next.p).toMatchObject({ date: null, parentId: null, order: 6 });
    expect(next.c.date).toBeNull();
    expect(undatedRoots(next).map((x) => x.id)).toEqual(['u', 'p']);
  });

  it('未定的事定了日期就回到时间轴上', () => {
    const nodes = map(n('u', { date: null }));
    const next = applyChanges(nodes, dateChanges(nodes, 'u', TODAY));
    expect(next.u.date).toBe(TODAY);
    expect(computeLayout(next, { today: TODAY, showProgress: true }).boxes.has('u')).toBe(true);
  });

  it('时间轴不显示未定的事', () => {
    const lay = computeLayout(map(n('u', { date: null })), { today: TODAY, showProgress: true });
    expect(lay.boxes.size).toBe(0);
  });

  it('面板里新建的排在最后', () => {
    const nodes = map(n('u', { date: null, order: 2 }));
    expect(undatedNode(nodes, '修自行车')).toMatchObject({ date: null, order: 3, title: '修自行车' });
  });
});

describe('文字和日程不会逾期', () => {
  it('没有勾选框的类型过了日子也不算逾期', () => {
    expect(isOverdue(n('t', { type: 'text', date: '2026-12-09' }), TODAY)).toBe(false);
    expect(isOverdue(n('e', { type: 'event', date: '2026-12-09' }), TODAY)).toBe(false);
    expect(isOverdue(n('s', { type: 'shopping', date: '2026-12-09' }), TODAY)).toBe(true);
  });
});
