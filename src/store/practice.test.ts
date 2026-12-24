import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Change, LNode } from '../model/types';
import { n } from '../test/helpers';

// 新手教程在示例上练手：自己的数据一条都不能动，也不能多存一条

const kept = new Map<string, string>();
vi.stubGlobal('localStorage', { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) });
vi.stubGlobal('document', { activeElement: null, body: {} });
vi.stubGlobal('requestAnimationFrame', () => 0);
vi.stubGlobal('cancelAnimationFrame', () => {});

const apply = vi.fn(async (_: Change[]) => {});
const rows: LNode[] = [];
vi.mock('../persist/repo', () => ({ repo: { load: async () => ({ nodes: structuredClone(rows), skipped: 0, migrated: [] }), status: async () => ({ testMode: false }), apply: (c: Change[]) => apply(c) } }));

const { flushSaves, ownNodes, unsaved, useStore } = await import('./store');
const { refs } = await import('./refs');
const { hasSeen } = await import('../lib/toured');

const st = () => useStore.getState();
const at = (title: string) => Object.values(st().nodes).find((x) => x.title === title) as LNode;
const settings = () => JSON.parse(kept.get('lifeline.settings') ?? '{}');
const TODAY = n('x').date as string;
const SAMPLE = [n('s1', { title: '示例一' }), n('s2', { title: '示例二', order: 1 }), n('s3', { title: '示例三', date: null })];
const edited = vi.fn();

beforeEach(async () => {
  st().endTour();
  kept.clear();
  rows.splice(0, rows.length, n('a', { title: '自己的甲' }), n('b', { title: '自己的乙', parentId: 'a' }), n('c', { title: '自己的丙', date: null }));
  await st().load();
  useStore.setState({ undoStack: [], redoStack: [], selection: [], toast: null, dock: 'tr', panelBig: true, panelCollapsed: false, panelSize: null, mode: 'timeline', view: { panX: 12, panY: 34, zoom: 0.8 } });
  await flushSaves();
  apply.mockClear();
  edited.mockClear();
  refs.edited = edited;
});
afterEach(() => {
  refs.edited = null;
});

/** 写一条、改属性、拖出子项、放进未定、勾完成、删掉、撤销、重做：能改的都改一遍 */
function play() {
  st().createAt({ date: TODAY, parentId: null, col: 0, side: 'below', order: 9 });
  st().setEditText('练手写的');
  st().commitEdit();
  const { id } = at('练手写的');
  st().openQuick(id);
  st().updateEach([id], () => ({ priority: 2, type: 'todo' }), '改属性', st().editGroup);
  st().changeDate(id, '2026-12-11', st().editGroup);
  st().closeQuick();
  st().createChild(id);
  st().setEditText('它的子项');
  st().commitEdit();
  st().undateMany(['s1']);
  st().toggleDone(['s2']);
  st().addUndated('又想到一件');
  st().deleteNodes(['s3']);
  st().undo();
  st().redo();
}

describe('在示例上练手', () => {
  it('怎么改都不写进数据库，也不送去同步；练完自己的原样回来', async () => {
    const before = st();
    st().startTour(SAMPLE);
    expect(Object.keys(st().nodes).sort()).toEqual(['s1', 's2', 's3']);
    play();
    expect(at('练手写的').date).toBe('2026-12-11');
    expect(at('它的子项').parentId).toBe(at('练手写的').id);
    expect(st().nodes.s1.date).toBeNull();
    expect(st().undoStack.length).toBeGreaterThan(4);
    await flushSaves();
    expect([apply.mock.calls.length, edited.mock.calls.length, unsaved().length]).toEqual([0, 0, 0]);
    expect(ownNodes()).toBe(before.nodes);
    st().putBack();
    expect([st().nodes, st().undoStack, st().redoStack, st().heights, st().view]).toEqual([before.nodes, [], [], before.heights, { panX: 12, panY: 34, zoom: 0.8 }]);
    expect(st().nodes).toBe(before.nodes);
    expect([st().selection, st().editingId, st().toast, st().mine]).toEqual([[], null, null, null]);
    await flushSaves();
    expect(apply).not.toHaveBeenCalled();
  });

  it('练到一半写着字就不练了：那几个字不会存成自己的', async () => {
    st().startTour(SAMPLE);
    st().startEdit('s1');
    st().setEditText('写了一半');
    st().saveDraft();
    st().endTour();
    st().commitEdit();
    await flushSaves();
    expect(Object.values(st().nodes).map((x) => x.title).sort()).toEqual(['自己的丙', '自己的乙', '自己的甲']);
    expect(apply).not.toHaveBeenCalled();
  });

  it('开始之前自己写了一半的，先存好', async () => {
    st().startEdit('a');
    st().setEditText('自己的甲，改过');
    st().startTour(SAMPLE);
    await flushSaves();
    expect(apply).toHaveBeenCalledTimes(1);
    expect(apply.mock.calls[0][0].map((c) => c.after?.title)).toEqual(['自己的甲，改过']);
    expect(ownNodes().a.title).toBe('自己的甲，改过');
    st().putBack();
    expect(st().nodes.a.title).toBe('自己的甲，改过');
    // 练完还能撤销这一步
    st().undo();
    expect(st().nodes.a.title).toBe('自己的甲');
  });

  it('练手时别的设备改过来的：进自己那份，眼前的示例不变', async () => {
    st().startTour(SAMPLE);
    const [a, b] = [ownNodes().a, ownNodes().b];
    st().takeRemote([{ id: 'a', before: a, after: { ...a, title: '手机上改的' } }, { id: 'd', before: null, after: n('d', { title: '手机上新加的' }) }]);
    expect(Object.keys(st().nodes).sort()).toEqual(['s1', 's2', 's3']);
    // 理顺父子：自己那份要存
    st().mend([{ id: 'b', before: b, after: { ...b, parentId: null } }]);
    await flushSaves();
    expect(apply.mock.calls.map(([c]) => c.map((x) => x.id))).toEqual([['b']]);
    st().putBack();
    expect([st().nodes.a.title, st().nodes.d.title, st().nodes.b.parentId]).toEqual(['手机上改的', '手机上新加的', null]);
  });

  it('只留下选好的位置；未定开着什么样、开过没有还是自己的', () => {
    st().startTour(SAMPLE);
    expect([st().panelBig, hasSeen()]).toEqual([false, false]);
    st().setPanelCollapsed(true);
    st().setDock('bl');
    expect(settings()).toMatchObject({ dock: 'bl', panelBig: true, panelCollapsed: false });
    st().putBack();
    expect([st().dock, st().panelBig, st().panelCollapsed, hasSeen()]).toEqual(['bl', true, false, true]);
  });

  it('练到一半又从头来：示例换新的，收着的还是自己的', () => {
    const before = st().nodes;
    st().startTour(SAMPLE);
    play();
    st().startTour(SAMPLE);
    expect([Object.keys(st().nodes).sort(), st().undoStack.length]).toEqual([['s1', 's2', 's3'], 0]);
    expect(ownNodes()).toBe(before);
    st().putBack();
    expect(st().nodes).toBe(before);
    expect(st().view).toEqual({ panX: 12, panY: 34, zoom: 0.8 });
  });

  it('没存上这种要紧的提示，练完再说；示例里的「已移到未定」不说', () => {
    st().startTour(SAMPLE);
    st().showToast('自动备份失败');
    st().undateMany(['s1']);
    expect(st().toast).toBeNull();
    st().putBack();
    expect(st().toast?.text).toBe('自动备份失败');
    st().startTour(SAMPLE);
    st().putBack();
    expect(st().toast?.text).toBe('自动备份失败');
  });
});

describe('未定靠在哪', () => {
  it('没选过就是右上', async () => {
    vi.resetModules();
    kept.clear();
    // 上一版自己存下来的默认（左上），不算选过
    kept.set('lifeline.settings', JSON.stringify({ panelAt: 'tl', panelBig: false }));
    expect((await import('./store')).useStore.getState().dock).toBe('tr');
    vi.resetModules();
    kept.set('lifeline.settings', JSON.stringify({ dock: 'b' }));
    expect((await import('./store')).useStore.getState().dock).toBe('b');
  });
});
