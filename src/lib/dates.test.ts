import { describe, expect, it } from 'vitest';
import { addDays, dayLabel, monthDays, shiftMonth } from './dates';

describe('日期', () => {
  it('标签是「月/日 周几」', () => {
    expect(dayLabel('2026-12-10', '2026-12-10')).toBe('12/10 周四');
    expect(dayLabel('2026-12-13', '2026-12-10')).toBe('12/13 周日');
  });
  it('不是今年的带上年份', () => {
    expect(dayLabel('2025-12-31', '2026-12-10')).toBe('2025/12/31 周三');
  });
  it('跨月跨年加减天数', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
  });
  it('往前、往后几个月', () => {
    expect(shiftMonth('2026-12', 1)).toBe('2027-01');
    expect(shiftMonth('2026-01', -1)).toBe('2025-12');
    expect(shiftMonth('2026-12', -14)).toBe('2025-10');
  });
  it('月历一页总是 42 天，从周一开始，装得下整个月', () => {
    for (let i = 0; i < 36; i++) {
      const ym = shiftMonth('2026-01', i);
      const days = monthDays(ym);
      expect(days).toHaveLength(42);
      expect(new Set(days).size).toBe(42);
      expect(dayLabel(days[0], '2026-01-01')).toMatch(/周一$/);
      expect(days.indexOf(`${ym}-01`)).toBeLessThan(7);
      expect(days).toContain(addDays(`${shiftMonth(ym, 1)}-01`, -1));
    }
    // 1 号就是周一的：第一格就是它
    expect(monthDays('2026-06')[0]).toBe('2026-06-01');
  });
});
