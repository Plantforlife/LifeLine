import { describe, expect, it } from 'vitest';
import { computeLayout } from './layout';
import { navigate } from './nav';
import { map, n, TODAY } from '../test/helpers';

describe('方向键', () => {
  const nodes = map(
    n('p', { title: '买菜', order: 0 }),
    n('c1', { title: '奶', parentId: 'p', order: 0 }),
    n('c2', { title: '一个比较长的子项标题', parentId: 'p', order: 1 }),
    n('r', { title: '右边一列', col: 1 }),
    n('u', { title: '上面', side: 'above' }),
  );
  const lay = computeLayout(nodes, { today: TODAY, showProgress: true });

  it('上下在同一叠里走', () => {
    expect(navigate(lay, 'p', 'down')).toBe('c1');
    expect(navigate(lay, 'c1', 'down')).toBe('c2');
    expect(navigate(lay, 'p', 'up')).toBe('u');
  });

  it('左右跨到相邻的列，不会停在同一叠里更宽的节点上', () => {
    expect(navigate(lay, 'c1', 'right')).toBe('r');
    expect(navigate(lay, 'r', 'left')).not.toBe('r');
  });
});
