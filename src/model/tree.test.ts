import { describe, expect, it } from 'vitest';
import { repairTree } from './tree';
import { n } from '../test/helpers';

describe('修复坏掉的父子关系', () => {
  it('正常的数据原样返回', () => {
    const list = [n('a'), n('b', { parentId: 'a' }), n('c', { parentId: 'b' })];
    const r = repairTree(list);
    expect(r.fixed).toEqual([]);
    expect(r.nodes).toBe(list);
  });

  it('成环时断开一处，其余不动', () => {
    const r = repairTree([n('a', { parentId: 'c' }), n('b', { parentId: 'a' }), n('c', { parentId: 'b' }), n('d', { parentId: 'a' })]);
    expect(r.fixed).toHaveLength(1);
    const byId = Object.fromEntries(r.nodes.map((x) => [x.id, x]));
    const roots = r.nodes.filter((x) => !x.parentId).map((x) => x.id);
    expect(roots).toHaveLength(1);
    expect(byId.d.parentId).toBe('a');
  });

  it('自己是自己的父节点时变成根节点', () => {
    const r = repairTree([n('a', { parentId: 'a' })]);
    expect(r.fixed.map((x) => x.id)).toEqual(['a']);
    expect(r.nodes[0].parentId).toBeNull();
  });

  it('父节点不存在的不算坏（当作根节点显示），不改', () => {
    const r = repairTree([n('a', { parentId: 'gone' })]);
    expect(r.fixed).toEqual([]);
  });
});
