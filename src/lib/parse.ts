// 填属性时输入的简写：日期（明天、周五、12/15、27/01/12、+3……）、时刻（9、9:30、930、8pm、下午3点……）、金额和数量。
// 属性面板、手机上、搜索里都用这一套。

import { addDays, dayOn, daysBetween, fromKey, sameYear } from './dates';

const WEEK: Record<string, number> = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 日: 0, 天: 0 };
const pad = (n: number) => String(n).padStart(2, '0');

/** 中文输入法开着时打出来的全角数字、标点换成普通的：２７。１。１２、12、25、９：３０ */
export const plainMarks = (s: string) =>
  s
    .normalize('NFKC')
    .replace(/。/g, '.')
    .replace(/、/g, '/')
    .replace(/[—–−]/g, '-')
    .trim();

/** 两位的年份是哪一年：离今年近的那个（27 是 2027，98 是 1998） */
function fullYear(yy: number, today: string): number {
  const now = Number(today.slice(0, 4));
  const y = Math.floor(now / 100) * 100 + yy;
  return y - now > 50 ? y - 100 : now - y > 50 ? y + 100 : y;
}

/** 三个数都写了，年份只写了两位：按 年/月/日 认；没有这一天，或者远在二十年外、反过来写才说得通的，按 月/日/年 */
function shortYear(a: number, b: number, c: number, today: string): string | null {
  const now = Number(today.slice(0, 4));
  const first = dayOn(fullYear(a, today), b, c);
  const last = dayOn(fullYear(c, today), a, b);
  const away = (key: string) => Math.abs(Number(key.slice(0, 4)) - now);
  return first && last ? (away(first) > 20 && away(last) <= 5 ? last : first) : (first ?? last);
}

/** 日期里写这几个词：放进未定 */
export const LOOSE = /^(未定|没定|不定)$/;

/**
 * 解析日期。空字符串返回 null（清空），认不出来返回 undefined。
 * 认得：今天 / 明天 / 后天 / 大后天 / 昨天 / 前天，+3 / -2 / 3天后 / 2天前，周五 / 星期五 / 下周一，
 * 12/15 / 12-15 / 12.15 / 12月15日 / 15号 / 15，2027-01-05 / 2027/1/5，27/01/12 / 27.1.12 / 27年1月12日，20270112 / 270112 / 1225，
 * 去年1/12 / 明年1月5日。
 * was 是这一条原来的日子：没写年份就是它那年，只写几号就是它那个月。没有原来的日子，按今天看。
 */
export function parseDate(input: string, today: string, was: string | null = null): string | null | undefined {
  // 数字之间用空格隔开也行：27 1 12
  const s = plainMarks(input).replace(/(\d)\s+(?=\d)/g, '$1/').replace(/\s+/g, '');
  if (!s) return null;
  const rel: Record<string, number> = { 今天: 0, 今: 0, 明天: 1, 明: 1, 后天: 2, 大后天: 3, 昨天: -1, 前天: -2 };
  if (s in rel) return addDays(today, rel[s]);
  let m = s.match(/^([+-])(\d{1,3})$/);
  if (m) return addDays(today, (m[1] === '-' ? -1 : 1) * Number(m[2]));
  m = s.match(/^(\d{1,3})天(后|以后|前|以前)$/);
  if (m) return addDays(today, (m[2].includes('前') ? -1 : 1) * Number(m[1]));
  m = s.match(/^(下下|下)?(?:周|星期|礼拜)([一二三四五六日天])$/);
  if (m) {
    const want = WEEK[m[2]];
    const t = fromKey(today);
    const dow = t.getDay();
    if (!m[1]) {
      // 周五：今天往后最近的周五（今天就是周五就是今天）
      return addDays(today, (want - dow + 7) % 7);
    }
    // 下周五：下一个周一开始的那一周里的周五
    const toMonday = ((8 - dow) % 7 || 7) + (m[1] === '下下' ? 7 : 0);
    const monday = addDays(today, toMonday);
    return addDays(monday, (want + 6) % 7);
  }
  m = s.match(/^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})[日号]?$/) ?? s.match(/^(\d{4})(\d\d)(\d\d)$/);
  if (m) return dayOn(Number(m[1]), Number(m[2]), Number(m[3])) ?? undefined;
  m = s.match(/^([前去今明后])年(\d{1,2})[-/.月](\d{1,2})[日号]?$/);
  if (m) return dayOn(Number(today.slice(0, 4)) + '前去今明后'.indexOf(m[1]) - 2, Number(m[2]), Number(m[3])) ?? undefined;
  m = s.match(/^(\d\d)年(\d{1,2})月(\d{1,2})[日号]?$/);
  if (m) return dayOn(fullYear(Number(m[1]), today), Number(m[2]), Number(m[3])) ?? undefined;
  m = s.match(/^(\d\d)[-/.](\d{1,2})[-/.](\d{1,2})$/) ?? s.match(/^(\d\d)(\d\d)(\d\d)$/);
  if (m) return shortYear(Number(m[1]), Number(m[2]), Number(m[3]), today) ?? undefined;
  // 年份写在最后：12/25/2026、1/12/27
  m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d\d)$/);
  if (m) return dayOn(m[3].length === 4 ? Number(m[3]) : fullYear(Number(m[3]), today), Number(m[1]), Number(m[2])) ?? undefined;
  m = s.match(/^(\d{1,2})[-/.月](\d{1,2})[日号]?$/) ?? s.match(/^(\d\d)(\d\d)$/);
  if (m) return sameYear(Number(m[1]), Number(m[2]), today, was) ?? undefined;
  m = s.match(/^(\d{1,2})[日号]?$/);
  const [y, month] = (was ?? today).split('-').map(Number);
  if (m) return dayOn(y, month, Number(m[1])) ?? undefined;
  return undefined;
}

const DIGIT = '零一二三四五六七八九';
/** 点、分前面的中文数字换成阿拉伯数字：八点二十五 → 8点25 */
const cnNumber = (s: string) =>
  s.replace(/[零〇一二两三四五六七八九十]+/g, (w) => {
    const at = (c: string) => (c === '〇' ? 0 : c === '两' ? 2 : DIGIT.indexOf(c));
    const [tens, ones] = w.split('十');
    if (ones === undefined) return [...w].map(at).join('');
    return String((tens ? at(tens[0]) : 1) * 10 + (ones ? at(ones[0]) : 0));
  });

type Half = 'am' | 'morning' | 'noon' | 'pm' | 'night';
const HALF_DAY: Record<string, Half> = {
  凌晨: 'am',
  上午: 'morning',
  早上: 'morning',
  早晨: 'morning',
  中午: 'noon',
  下午: 'pm',
  傍晚: 'pm',
  晚上: 'night',
  今晚: 'night',
  夜里: 'night',
  半夜: 'night',
};

/**
 * 解析时刻。空字符串返回 null，认不出来返回 undefined。
 * 认得：9 / 9:30 / 9：30 / 9.30 / 930 / 0930 / 9点 / 9点半 / 9点一刻 / 9点15 / 八点半 / 下午3点 / 晚上8点半 / 21:00，
 * 10am / 8pm / 8:30 PM / 830pm / 8 p.m. / pm8。12am 是 00:00，12pm 是 12:00。
 */
export function parseTime(input: string): string | null | undefined {
  let s = plainMarks(input).toLowerCase().replace(/\s+/g, '');
  if (!s) return null;
  let half: Half | null = null;
  const cn = Object.keys(HALF_DAY).find((k) => s.startsWith(k));
  const before = s.match(/^([ap])\.?m?\.?(\d.*)$/);
  const after = s.match(/^(.*[\d点半])([ap])\.?(?:m\.?)?$/);
  if (cn) {
    half = HALF_DAY[cn];
    s = cnNumber(s.slice(cn.length));
  } else if (before) {
    half = before[1] === 'p' ? 'pm' : 'am';
    s = before[2];
  } else if (after) {
    half = after[2] === 'p' ? 'pm' : 'am';
    s = after[1];
  } else if (/[点时]/.test(s)) s = cnNumber(s);
  let h: number;
  let min = 0;
  let m = s.match(/^(\d{1,2})(?:[:.](\d{1,2}))?$/);
  if (m) {
    h = Number(m[1]);
    if (m[2] !== undefined) min = Number(m[2]);
  } else if ((m = s.match(/^(\d{3,4})$/))) {
    h = Math.floor(Number(m[1]) / 100);
    min = Number(m[1]) % 100;
  } else if ((m = s.match(/^(\d{1,2})[点时](?:(半)|(一刻|1刻)|(三刻|3刻)|(\d{1,2})分?|整|钟)?$/))) {
    h = Number(m[1]);
    min = m[2] ? 30 : m[3] ? 15 : m[4] ? 45 : m[5] ? Number(m[5]) : 0;
  } else {
    return undefined;
  }
  // 「晚上 12 点」是这天结束的时候，写成 0 点就成了这天开始：不猜
  if (half === 'night' && (h === 12 || h === 0)) return undefined;
  if ((half === 'am' || half === 'morning') && h > 12) return undefined;
  if (half === 'am' && h === 12) h = 0;
  // 夜里 2 点就是 2 点；中午 1 点是 13 点
  if ((half === 'pm' && h < 12) || (half === 'night' && h > 4 && h < 12) || (half === 'noon' && h < 10)) h += 12;
  if (h > 23 || min > 59) return undefined;
  return `${pad(h)}:${pad(min)}`;
}

/** 金额、数量：空返回 null，认不出来返回 undefined；可以带 ¥、元，千分位的逗号 */
export function parseNumber(input: string): number | null | undefined {
  const s = plainMarks(input).replace(/^[¥￥]\s*/, '').replace(/\s*(?:元|块钱?)$/, '').replace(/(\d),(?=\d{3}(?!\d))/g, '$1');
  if (!s) return null;
  const v = Number(s);
  return Number.isFinite(v) && v >= 0 ? v : undefined;
}

/** 标签：空格、逗号分开，去掉开头的 # */
export function parseTags(input: string): string[] {
  return [
    ...new Set(
      input
        .split(/[,，\s]+/)
        .map((t) => t.replace(/^#/, '').trim())
        .filter(Boolean),
    ),
  ];
}

/** 每隔几天：2–365 的整数，别的是 undefined */
export function parseInterval(input: string): number | undefined {
  const m = input.trim().match(/^(?:每隔?)?\s*(\d{1,3})\s*天?$/);
  const v = m ? Number(m[1]) : NaN;
  return v >= 2 && v <= 365 ? v : undefined;
}

/**
 * 日期旁边的说明：认成了哪天、周几。哪一年不在这里说，旁边有年份（YearStep）。
 * typed 是框里填的字：已经写明白几月几日的只补星期；周五、+3、27/01/12 这些写出来是哪天。
 */
export function dateHint(key: string, today: string, typed: string): string {
  const d = fromKey(key);
  const w = '周' + '日一二三四五六'[d.getDay()];
  const rel = ['前天', '昨天', '今天', '明天', '后天'][daysBetween(today, key) + 2] ?? '';
  const md = `${d.getMonth() + 1}/${d.getDate()}`;
  const t = plainMarks(typed).replace(/[-.\s]+/g, '/').replace(/(^|\/)0+(?=\d)/g, '$1');
  const said = t === md || t === `${d.getFullYear()}/${md}`;
  return `${said ? '' : `${md} `}${w}${rel && t !== rel ? ` · ${rel}` : ''}`;
}
