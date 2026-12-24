import { describe, expect, it } from 'vitest';
import { addDays } from '../../lib/dates';
import { applyChanges, deleteChanges, makeNode, updateChanges } from '../../model/actions';
import type { LNode, NodeMap } from '../../model/types';
import { DRAG, FAR, isSample, sampleNodes, SPARE, SPARE_TOMORROW } from './sample';
import { jobsFor, look, runOf, type Act, type Eyes, type Job } from './steps';

const T = '2026-12-24';
const start = (): NodeMap => Object.fromEntries(sampleNodes(T).map((n) => [n.id, n]));
const EYES: Eyes = { field: null, home: false };
const own = (p: Partial<LNode> = {}) => makeNode({ id: 'mine', title: '买花', date: T, ...p });
const put = (nodes: NodeMap, n: LNode): NodeMap => ({ ...nodes, [n.id]: n });
/** 从 before 开始做这件事，现在变成 nodes 这样：在哪一小步 */
const at = (job: Job, before: NodeMap, nodes: NodeMap, open: { editingId?: string; quickId?: string } = {}, eyes: Partial<Eyes> = {}, more = {}): Act | undefined => {
  const run = runOf(job, before);
  return run ? look({ ...run, ...more }, { nodes, editingId: null, quickId: null, ...open }, { ...EYES, ...eyes })?.act : undefined;
};

describe('示例', () => {
  it('今天线下面空着：第一件事是在那里双击', () => {
    const today = sampleNodes(T).filter((n) => n.date === T && !n.parentId);
    expect(today.length).toBeGreaterThan(1);
    expect(today.every((n) => n.side === 'above')).toBe(true);
  });

  it('id 不重复，都认得出是示例；要用的那几张都在，而且排在说好的日子', () => {
    const list = sampleNodes(T);
    expect(new Set(list.map((n) => n.id)).size).toBe(list.length);
    expect(list.every((n) => isSample(n.id))).toBe(true);
    const day = (id: string) => list.find((n) => n.id === id)?.date;
    expect([day(SPARE), day(DRAG), day(SPARE_TOMORROW)]).toEqual([T, T, addDays(T, 1)]);
    // 走过去要有一段路
    const far = day(FAR) as string;
    expect(new Set(list.flatMap((n) => (n.date && n.date > T && n.date < far ? [n.date] : []))).size).toBeGreaterThanOrEqual(6);
  });
});

describe('教哪几件', () => {
  it('默认五件都教', () => {
    expect(jobsFor({}, true)).toEqual(['write', 'attrs', 'child', 'walk', 'loose']);
  });

  it('没有键能做的、关掉了的不教', () => {
    expect(jobsFor({ attrs: [] }, true)).not.toContain('attrs');
    expect(jobsFor({ today: [] }, true)).not.toContain('walk');
    expect(jobsFor({ panRight: [] }, true)).not.toContain('walk');
    expect(jobsFor({}, false)).not.toContain('walk');
  });
});

describe('在哪一小步', () => {
  const s = start();

  it('写一件：双击、写、存好；没写字就不算', () => {
    expect(at('write', s, s)).toBe('blank');
    const empty = put(s, own({ title: '' }));
    expect(at('write', s, empty, { editingId: 'mine' })).toBe('write');
    expect(at('write', s, empty)).toBe('blank');
    expect(at('write', s, put(s, own()))).toBe('done');
  });

  it('填属性：打开、点日期、改好、关上；半路关了就退回去', () => {
    const had = put(s, own());
    expect(at('attrs', had, had)).toBe('open');
    expect(at('attrs', had, had, { editingId: 'mine', quickId: 'mine' }, { field: 'type' })).toBe('field');
    expect(at('attrs', had, had, { editingId: 'mine', quickId: 'mine' }, { field: 'date' })).toBe('date');
    expect(at('attrs', had, had)).toBe('open');
    const moved = put(s, own({ date: addDays(T, 1) }));
    expect(at('attrs', had, moved, { quickId: 'mine' }, { field: 'date' })).toBe('shut');
    expect(at('attrs', had, moved)).toBe('done');
  });

  it('子项：拖出来、写字；空着的会退回去', () => {
    const had = put(s, own());
    expect(at('child', had, had)).toBe('pull');
    const kid = put(had, makeNode({ id: 'kid', title: '', date: T, parentId: 'mine' }));
    expect(at('child', had, kid, { editingId: 'kid' })).toBe('name');
    expect(at('child', had, had)).toBe('pull');
    expect(at('child', had, kid)).toBe('done');
  });

  it('走动：先到远处，再回来', () => {
    expect(at('walk', s, s, {}, { home: true })).toBe('go');
    expect(at('walk', s, s, {}, {}, { been: true })).toBe('home');
    expect(at('walk', s, s, {}, { home: true }, { been: true })).toBe('done');
  });

  it('未定：放进去，再选放哪', () => {
    expect(at('loose', s, s)).toBe('drop');
    const gone = applyChanges(s, updateChanges(s, DRAG, { date: null }));
    expect(at('loose', s, gone)).toBe('place');
    expect(at('loose', s, gone, {}, {}, { placed: true })).toBe('done');
  });
});

describe('拿哪张练', () => {
  const s = start();

  it('自己写的那张优先；没写就用示例里的', () => {
    expect(runOf('attrs', put(s, own()))?.card).toBe('mine');
    expect(runOf('attrs', s)?.card).toBe(SPARE);
  });

  it('被放进了未定、删掉了：换一张有日子的', () => {
    expect(runOf('child', put(s, own({ date: null })))?.card).toBe(SPARE);
    const less = applyChanges(s, deleteChanges(s, [SPARE]));
    expect(runOf('child', less)?.card).toBe(SPARE_TOMORROW);
  });

  it('练到一半那张没了：说一声，好换一张', () => {
    const had = put(s, own());
    expect(at('attrs', had, s)).toBeUndefined();
  });
});
