import { describe, expect, it } from 'vitest';
import { resolveStatus, seriesOf } from './recurrence';
import { applyChanges } from './actions';
import { ruleFromPreset } from '../lib/recur';
import { kids } from './tree';
import type { NodeMap } from './types';
import { map, n } from '../test/helpers';

const TODAY = '2026-12-10';
const daily = (anchor: string) => ruleFromPreset('daily', anchor);

function apply(nodes: NodeMap, r: ReturnType<typeof resolveStatus>): NodeMap {
  if ('question' in r) throw new Error('意外的询问：' + r.question.kind);
  return applyChanges(nodes, r.changes);
}

const others = (nodes: NodeMap, ids: string[]) => Object.values(nodes).filter((x) => !ids.includes(x.id));

describe('完成重复事项', () => {
  it('当天完成：在下一天的同一列同一侧生成下一次', () => {
    const nodes = map(n('a', { date: TODAY, col: 2, side: 'above', repeat: daily(TODAY), reminders: [10] }));
    const next = apply(nodes, resolveStatus(nodes, ['a'], 'done', {}, TODAY));
    expect(next.a.status).toBe('done');
    const [clone] = others(next, ['a']);
    expect(clone).toMatchObject({ date: '2026-12-11', col: 2, side: 'above', status: 'todo', reminders: [10] });
    expect(clone.seriesId).toBe('a');
    expect(next.a.seriesId).toBe('a');
  });

  it('截止日期跟着平移', () => {
    const nodes = map(n('a', { date: TODAY, deadline: '2026-12-12', repeat: ruleFromPreset('weekly', TODAY) }));
    const next = apply(nodes, resolveStatus(nodes, ['a'], 'done', {}, TODAY));
    expect(others(next, ['a'])[0]).toMatchObject({ date: '2026-12-17', deadline: '2026-12-19' });
  });

  it('晚完成：从完成那天往后找，错过的日子跳过', () => {
    const nodes = map(n('a', { date: '2026-12-01', repeat: daily('2026-12-01') }));
    const next = apply(nodes, resolveStatus(nodes, ['a'], 'done', {}, '2026-12-03'));
    expect(others(next, ['a'])[0].date).toBe('2026-12-04');
  });

  it('这一串已经有没做的实例就不再生成（取消完成再完成不会重复）', () => {
    const nodes = map(
      n('a', { date: TODAY, repeat: daily(TODAY), seriesId: 'a' }),
      n('b', { date: '2026-12-11', repeat: daily(TODAY), seriesId: 'a' }),
    );
    const next = apply(nodes, resolveStatus(nodes, ['a'], 'done', {}, TODAY));
    expect(Object.keys(next)).toHaveLength(2);
  });

  it('有子项：先问要不要带过去', () => {
    const nodes = map(n('a', { date: TODAY, repeat: daily(TODAY) }), n('k', { parentId: 'a' }));
    const r = resolveStatus(nodes, ['a'], 'done', {}, TODAY);
    expect('question' in r && r.question.kind).toBe('children');
    expect('question' in r && r.question.nextDate).toBe('2026-12-11');
  });

  it('带上子项：子项复制过去并重置为未做', () => {
    const nodes = map(
      n('a', { date: TODAY, repeat: daily(TODAY) }),
      n('k', { parentId: 'a', status: 'done', completedAt: 1 }),
      n('g', { parentId: 'k' }),
    );
    const next = apply(nodes, resolveStatus(nodes, ['a'], 'done', { children: 'carry' }, TODAY));
    const clone = others(next, ['a', 'k', 'g']).find((x) => !x.parentId)!;
    const [k2] = kids(next, clone.id);
    expect(k2).toMatchObject({ title: 'k', status: 'todo', date: '2026-12-11' });
    expect(kids(next, k2.id).map((x) => x.title)).toEqual(['g']);
  });

  it('只要它自己并记住：下一次不带子项，以后也不再问', () => {
    const nodes = map(n('a', { date: TODAY, repeat: daily(TODAY) }), n('k', { parentId: 'a' }));
    const next = apply(nodes, resolveStatus(nodes, ['a'], 'done', { children: 'skip', remember: true }, TODAY));
    const clone = others(next, ['a', 'k'])[0];
    expect(kids(next, clone.id)).toHaveLength(0);
    expect(clone.repeatChildren).toBe('skip');
  });
});

describe('只有待办能重复', () => {
  it('文字类型即使带着重复规则，完成也不生成下一次（文字本来就不能勾）', () => {
    const nodes = map(n('a', { type: 'text', date: TODAY, repeat: daily(TODAY) }));
    const r = resolveStatus(nodes, ['a'], 'done', {}, TODAY);
    expect('changes' in r && r.changes).toEqual([]);
  });
});

describe('这一串的历史', () => {
  it('按日期列出同一串的实例', () => {
    const nodes = map(
      n('b', { date: '2026-12-11', repeat: daily(TODAY), seriesId: 'a' }),
      n('a', { date: TODAY, repeat: daily(TODAY), seriesId: 'a', status: 'done' }),
      n('x', { date: TODAY }),
    );
    expect(seriesOf(nodes, nodes.b).map((x) => x.id)).toEqual(['a', 'b']);
  });
});
