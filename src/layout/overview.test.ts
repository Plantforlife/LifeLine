import { describe, expect, it } from 'vitest';
import { barLength, computeOverview, zoomLevel } from './overview';
import { computeLayout } from './layout';
import { map, n, TODAY } from '../test/helpers';

describe('缩放三档', () => {
  it('档位：近看完整、中等只剩标题、拉远概览', () => {
    expect(zoomLevel(1)).toBe('full');
    expect(zoomLevel(0.6)).toBe('compact');
    expect(zoomLevel(0.3)).toBe('overview');
  });

  it('停在分界上时不来回跳：往外缩要多缩一点点才换', () => {
    expect(zoomLevel(0.69, 'full')).toBe('full');
    expect(zoomLevel(0.69, 'compact')).toBe('compact');
    expect(zoomLevel(0.67, 'full')).toBe('compact');
    expect(zoomLevel(0.44, 'compact')).toBe('compact');
    expect(zoomLevel(0.44, 'overview')).toBe('overview');
    expect(zoomLevel(0.43, 'compact')).toBe('overview');
    expect(zoomLevel(0.45, 'overview')).toBe('compact');
  });

  it('概览：每天数出主干上下各几件、完成几件，今天在 x=0', () => {
    const nodes = map(
      n('a', { status: 'done' }),
      n('ak', { parentId: 'a' }),
      n('b', { side: 'above' }),
      n('f', { date: '2026-12-12' }),
    );
    const days = computeOverview(nodes, TODAY);
    expect(days.map((d) => d.date)).toEqual([TODAY, '2026-12-12']);
    expect(days[0]).toMatchObject({ above: 1, below: 2, done: 1, total: 3, x: 0, isToday: true });
    expect(days[1].x).toBeGreaterThan(0);
    expect(barLength(0)).toBe(0);
    expect(barLength(100)).toBeLessThanOrEqual(220);
  });

  it('中等缩放：卡片一行高，宽度有上限', () => {
    const lay = computeLayout(map(n('a', { title: '一个非常非常非常非常非常非常非常非常长的标题' })), {
      today: TODAY,
      showProgress: true,
      compact: true,
    });
    const b = lay.boxes.get('a')!;
    expect(b.h).toBe(28);
    expect(b.w).toBeLessThanOrEqual(200);
  });
});
