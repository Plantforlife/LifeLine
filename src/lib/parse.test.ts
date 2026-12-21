import { describe, expect, it } from 'vitest';
import { dateHint, parseDate, parseInterval, parseNumber, parseTags, parseTime } from './parse';
import { guessYear, shortDate } from './dates';

// 2026-12-10 是周四
const T = '2026-12-10';

describe('日期简写', () => {
  it('相对的说法', () => {
    expect(parseDate('今天', T)).toBe('2026-12-10');
    expect(parseDate('明天', T)).toBe('2026-12-11');
    expect(parseDate('后天', T)).toBe('2026-12-12');
    expect(parseDate('昨天', T)).toBe('2026-12-09');
    expect(parseDate('+3', T)).toBe('2026-12-13');
    expect(parseDate('-2', T)).toBe('2026-12-08');
    expect(parseDate('5天后', T)).toBe('2026-12-15');
  });

  it('星期几：周几是往后最近的那天，下周几是下一周里的', () => {
    expect(parseDate('周四', T)).toBe('2026-12-10');
    expect(parseDate('周五', T)).toBe('2026-12-11');
    expect(parseDate('周一', T)).toBe('2026-12-14');
    expect(parseDate('星期日', T)).toBe('2026-12-13');
    expect(parseDate('下周一', T)).toBe('2026-12-14');
    expect(parseDate('下周四', T)).toBe('2026-12-17');
    expect(parseDate('下周日', T)).toBe('2026-12-20');
  });

  it('月日、几号、完整日期', () => {
    expect(parseDate('12/15', T)).toBe('2026-12-15');
    // 12 月写 1-5 是明年的
    expect(parseDate('1-5', T)).toBe('2027-01-05');
    expect(parseDate('12月31日', T)).toBe('2026-12-31');
    expect(parseDate('20号', T)).toBe('2026-12-20');
    expect(parseDate('2027/1/5', T)).toBe('2027-01-05');
  });

  it('空的是清空，认不出来、不存在的日子是 undefined', () => {
    expect(parseDate('', T)).toBeNull();
    expect(parseDate('下个月', T)).toBeUndefined();
    expect(parseDate('2/30', T)).toBeUndefined();
  });
});

describe('没写年份的月日', () => {
  it('一般是今年；过去半年以上的是明年，还有十个月以上的是去年', () => {
    expect(guessYear(12, 1, T)).toBe('2026-12-01');
    expect(guessYear(9, 1, T)).toBe('2026-09-01');
    expect(guessYear(3, 8, T)).toBe('2027-03-08');
    expect(guessYear(12, 28, '2027-01-10')).toBe('2026-12-28');
    expect(guessYear(10, 1, '2027-01-10')).toBe('2027-10-01');
    expect(guessYear(12, 25, '2026-06-20')).toBe('2026-12-25');
    expect(guessYear(1, 5, '2026-06-20')).toBe('2026-01-05');
  });

  it('没有这一天：认不出来；2/29 落到有的那一年', () => {
    expect(guessYear(2, 30, T)).toBeNull();
    expect(guessYear(13, 1, T)).toBeNull();
    expect(guessYear(0, 1, T)).toBeNull();
    expect(guessYear(2, 29, '2027-12-01')).toBe('2028-02-29');
  });

  it('短日期写出来再认回去还是同一天', () => {
    for (const today of [T, '2027-01-03', '2026-06-20']) {
      for (const key of ['2026-01-05', '2026-12-28', '2027-01-05', '2027-09-01', '2025-12-31', '2028-02-29']) {
        expect(parseDate(shortDate(key, today), today)).toBe(key);
      }
    }
    expect(shortDate('2027-01-05', T)).toBe('1/5');
    expect(shortDate('2026-01-05', T)).toBe('2026/1/5');
  });

  it('快填里的说明：不重复填的字，认成别的年份时说清楚', () => {
    expect(dateHint('2026-12-15', T, '12/15')).toBe('周二');
    expect(dateHint('2026-12-15', T, '12-15')).toBe('周二');
    expect(dateHint('2026-12-11', T, '周五')).toBe('12/11 周五 · 明天');
    expect(dateHint('2026-12-11', T, '明天')).toBe('12/11 周五');
    expect(dateHint('2027-01-05', T, '1/5')).toBe('2027 年 周二');
    expect(dateHint('2027-01-05', T, '2027/1/5')).toBe('周二');
    expect(dateHint('2027-01-05', T, '+26')).toBe('2027/1/5 周二');
  });
});

describe('每隔几天', () => {
  it('2 到 365 的整数，带不带「天」都行', () => {
    expect(parseInterval('3')).toBe(3);
    expect(parseInterval('10 天')).toBe(10);
    expect(parseInterval('每隔 5 天')).toBe(5);
    expect(parseInterval('1')).toBeUndefined();
    expect(parseInterval('')).toBeUndefined();
    expect(parseInterval('366')).toBeUndefined();
    expect(parseInterval('两')).toBeUndefined();
  });
});

describe('时刻简写', () => {
  it('数字', () => {
    expect(parseTime('9')).toBe('09:00');
    expect(parseTime('9:30')).toBe('09:30');
    expect(parseTime('9：05')).toBe('09:05');
    expect(parseTime('930')).toBe('09:30');
    expect(parseTime('2115')).toBe('21:15');
  });

  it('中文', () => {
    expect(parseTime('9点')).toBe('09:00');
    expect(parseTime('9点半')).toBe('09:30');
    expect(parseTime('下午3点')).toBe('15:00');
    expect(parseTime('晚上8点半')).toBe('20:30');
    expect(parseTime('中午12点')).toBe('12:00');
  });

  it('空的是清空，认不出来是 undefined', () => {
    expect(parseTime('')).toBeNull();
    expect(parseTime('25:00')).toBeUndefined();
    expect(parseTime('早')).toBeUndefined();
  });
});

describe('金额、标签', () => {
  it('金额可以带 ¥', () => {
    expect(parseNumber('¥12.5')).toBe(12.5);
    expect(parseNumber('')).toBeNull();
    expect(parseNumber('很多')).toBeUndefined();
  });

  it('标签用空格或逗号分开，去掉 #，去重', () => {
    expect(parseTags('#家务 周末，家务')).toEqual(['家务', '周末']);
  });
});
