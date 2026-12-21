import { describe, expect, it } from 'vitest';
import { matches, nextOccurrence, presetOf, repeatLabel, ruleFromPreset } from './recur';

describe('重复规则', () => {
  it('每天：下一天', () => {
    const r = ruleFromPreset('daily', '2026-12-01')!;
    expect(nextOccurrence(r, '2026-12-01')).toBe('2026-12-02');
  });

  it('晚完成就跳过错过的日子：1 号的每日提醒 3 号才做完，生成 4 号', () => {
    const r = ruleFromPreset('daily', '2026-12-01')!;
    expect(nextOccurrence(r, '2026-12-03')).toBe('2026-12-04');
  });

  it('每隔几天按锚点对齐', () => {
    const r = ruleFromPreset('everyN', '2026-12-01', 3)!;
    expect(nextOccurrence(r, '2026-12-01')).toBe('2026-12-04');
    expect(nextOccurrence(r, '2026-12-05')).toBe('2026-12-07');
  });

  it('工作日跳过周末', () => {
    const r = ruleFromPreset('weekdays', '2026-12-11')!; // 周五
    expect(nextOccurrence(r, '2026-12-11')).toBe('2026-12-14'); // 周一
  });

  it('每周和每两周', () => {
    const w = ruleFromPreset('weekly', '2026-12-10')!; // 周四
    expect(nextOccurrence(w, '2026-12-10')).toBe('2026-12-17');
    const b = ruleFromPreset('biweekly', '2026-12-10')!;
    expect(nextOccurrence(b, '2026-12-10')).toBe('2026-12-24');
    expect(matches(b, '2026-12-17')).toBe(false);
  });

  it('每月 31 日在小月取月底，大月回到 31 日', () => {
    const r = ruleFromPreset('monthly', '2026-01-31')!;
    expect(nextOccurrence(r, '2026-01-31')).toBe('2026-02-28');
    expect(nextOccurrence(r, '2026-02-28')).toBe('2026-03-31');
  });

  it('每年 2/29 在平年取 2/28', () => {
    const r = ruleFromPreset('yearly', '2028-02-29')!;
    expect(nextOccurrence(r, '2028-02-29')).toBe('2029-02-28');
  });

  it('预设和说明能互相对应', () => {
    expect(presetOf(ruleFromPreset('weekdays', '2026-12-10'))).toBe('weekdays');
    expect(presetOf(ruleFromPreset('biweekly', '2026-12-10'))).toBe('biweekly');
    expect(presetOf(null)).toBe('none');
    expect(repeatLabel(ruleFromPreset('weekly', '2026-12-10')!)).toBe('每周四');
    expect(repeatLabel(ruleFromPreset('monthly', '2026-12-10')!)).toBe('每月 10 日');
  });
});
