import { describe, expect, it } from 'vitest';
import { addDays, dayLabel } from './dates';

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
});
