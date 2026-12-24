import { describe, expect, it } from 'vitest';
import { dateHint, parseDate, parseInterval, parseNumber, parseTags, parseTime } from './parse';
import { addYears, guessYear, sameYear, shortDate } from './dates';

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

  it('年份只写两位：年/月/日；说不通的按 月/日/年', () => {
    for (const s of ['27/01/12', '27/1/12', '27-01-12', '27.1.12', '27年1月12日', '27 01 12', '２７／０１／１２', '27、01、12', '27。1。12', '270112', '20270112']) {
      expect(parseDate(s, T), s).toBe('2027-01-12');
    }
    expect(parseDate('26/12/25', T)).toBe('2026-12-25');
    expect(parseDate('98/5/3', T)).toBe('1998-05-03');
    // 26 年没有 25 月、2001 年太远：写的是 月/日/年
    expect(parseDate('12/25/26', T)).toBe('2026-12-25');
    expect(parseDate('01/12/27', T)).toBe('2027-01-12');
    expect(parseDate('1/12/27', T)).toBe('2027-01-12');
    expect(parseDate('12/25/2026', T)).toBe('2026-12-25');
    expect(parseDate('27/13/40', T)).toBeUndefined();
    expect(parseDate('27/2/30', T)).toBeUndefined();
  });

  it('月日连着写', () => {
    expect(parseDate('1225', T)).toBe('2026-12-25');
    expect(parseDate('0105', T)).toBe('2027-01-05');
    expect(parseDate('2027', T)).toBeUndefined();
  });

  it('去年、今年、明年的几月几日', () => {
    expect(parseDate('今年1/12', T)).toBe('2026-01-12');
    expect(parseDate('去年 12/25', T)).toBe('2025-12-25');
    expect(parseDate('明年1月5日', T)).toBe('2027-01-05');
    expect(parseDate('前年3-8', T)).toBe('2024-03-08');
    expect(parseDate('后年2/29', T)).toBe('2028-02-29');
    expect(parseDate('去年', T)).toBeUndefined();
  });

  it('改已经有日子的：没写年份、没写月份的，按它原来的', () => {
    expect(parseDate('1/13', T, '2026-01-12')).toBe('2026-01-13');
    expect(parseDate('13', T, '2026-01-12')).toBe('2026-01-13');
    expect(parseDate('13号', T, '2026-01-12')).toBe('2026-01-13');
    expect(parseDate('0113', T, '2026-01-12')).toBe('2026-01-13');
    // 写了年份的、说的是相对今天的，和原来是哪天没关系
    expect(parseDate('27/1/13', T, '2026-01-12')).toBe('2027-01-13');
    expect(parseDate('明天', T, '2026-01-12')).toBe('2026-12-11');
    expect(parseDate('31', T, '2026-02-10')).toBeUndefined();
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

  it('改已经有日子的：还是它那年；挪到隔壁那年离它更近、按今天看也说得通，才换年', () => {
    const at = (m: number, d: number, was: string | null, today = '2026-12-24') => sameYear(m, d, today, was);
    // 年初的旧事
    expect(at(1, 13, '2026-01-12')).toBe('2026-01-13');
    expect(at(1, 2, '2026-02-20')).toBe('2026-01-02');
    expect(at(12, 24, '2026-01-12')).toBe('2026-12-24');
    expect(at(6, 12, '2025-06-10')).toBe('2025-06-12');
    expect(at(12, 20, '2025-03-10')).toBe('2025-12-20');
    // 跨年
    expect(at(1, 5, '2026-12-30')).toBe('2027-01-05');
    expect(at(12, 20, '2027-01-12')).toBe('2026-12-20');
    // 新写的、没定日子的：按今天看
    expect(at(1, 12, '2026-12-24')).toBe('2027-01-12');
    expect(at(1, 12, null)).toBe('2027-01-12');
    // 那年没有 2/29
    expect(at(2, 29, '2027-02-10', '2027-12-01')).toBe('2028-02-29');
    expect(at(2, 30, '2026-02-10')).toBeNull();
  });

  it('短日期：今年的只写月日，别的年份写全；填回原来那一格，认回去还是同一天', () => {
    expect(shortDate('2026-01-05', T)).toBe('1/5');
    expect(shortDate('2027-01-05', T)).toBe('2027/1/5');
    for (const today of [T, '2027-01-03', '2026-06-20']) {
      for (const key of ['2026-01-05', '2026-12-28', '2027-01-05', '2027-09-01', '2025-12-31', '2028-02-29']) {
        expect(parseDate(shortDate(key, today), today, key)).toBe(key);
      }
    }
  });

  it('换一年：2/29 落到 2/28', () => {
    expect(addYears('2027-01-12', -1)).toBe('2026-01-12');
    expect(addYears('2028-02-29', -1)).toBe('2027-02-28');
    expect(addYears('2028-02-29', 4)).toBe('2032-02-29');
  });

  it('格子旁边的说明：写明白了几月几日的只补星期，别的写出是哪天', () => {
    expect(dateHint('2026-12-15', T, '12/15')).toBe('周二');
    expect(dateHint('2026-12-15', T, '12-15')).toBe('周二');
    expect(dateHint('2026-12-11', T, '周五')).toBe('12/11 周五 · 明天');
    expect(dateHint('2026-12-11', T, '明天')).toBe('12/11 周五');
    expect(dateHint('2027-01-05', T, '1/5')).toBe('周二');
    expect(dateHint('2027-01-05', T, '2027/1/5')).toBe('周二');
    expect(dateHint('2027-01-05', T, '+26')).toBe('1/5 周二');
    // 年份只写了两位：哪个是月、哪个是日，写出来好核对
    expect(dateHint('2027-01-12', T, '27/01/12')).toBe('1/12 周二');
    expect(dateHint('2027-01-12', T, '270112')).toBe('1/12 周二');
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

  it('上午、下午', () => {
    expect(parseTime('中午1点')).toBe('13:00');
    expect(parseTime('夜里2点')).toBe('02:00');
    expect(parseTime('凌晨12点')).toBe('00:00');
    expect(parseTime('上午12点')).toBe('12:00');
    // 是这天结束还是开始，说不清
    expect(parseTime('晚上12点')).toBeUndefined();
  });

  it('中文数字', () => {
    expect(parseTime('八点')).toBe('08:00');
    expect(parseTime('十点半')).toBe('10:30');
    expect(parseTime('十二点二十五')).toBe('12:25');
    expect(parseTime('下午两点一刻')).toBe('14:15');
    expect(parseTime('晚上九点零五分')).toBe('21:05');
  });

  it('am、pm', () => {
    const list: Record<string, string> = {
      '10am': '10:00',
      '8pm': '20:00',
      '8PM': '20:00',
      '8 pm': '20:00',
      '8:30pm': '20:30',
      '8：30 PM': '20:30',
      '830pm': '20:30',
      '8.30pm': '20:30',
      '8 p.m.': '20:00',
      '10 a.m.': '10:00',
      pm8: '20:00',
      'PM 8:15': '20:15',
      '12am': '00:00',
      '12pm': '12:00',
      '8p': '20:00',
      '20pm': '20:00',
      '８ＰＭ': '20:00',
    };
    for (const [s, t] of Object.entries(list)) expect(parseTime(s), s).toBe(t);
    expect(parseTime('13am')).toBeUndefined();
    expect(parseTime('pm')).toBeUndefined();
    expect(parseTime('25pm')).toBeUndefined();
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
    expect(parseNumber('12元')).toBe(12);
    expect(parseNumber('1,200')).toBe(1200);
    expect(parseNumber('')).toBeNull();
    expect(parseNumber('很多')).toBeUndefined();
  });

  it('标签用空格或逗号分开，去掉 #，去重', () => {
    expect(parseTags('#家务 周末，家务')).toEqual(['家务', '周末']);
  });
});
