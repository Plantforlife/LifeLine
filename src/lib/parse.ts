// 快填属性时输入的简写：日期（明天、周五、12/15、+3……）、时刻（9、9:30、930、下午3点……）、金额和数量。

import { addDays, fromKey, guessYear, shortDate, toKey } from './dates';

const WEEK: Record<string, number> = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 日: 0, 天: 0 };
const pad = (n: number) => String(n).padStart(2, '0');

function validDate(y: number, m: number, d: number): string | null {
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  const dt = new Date(y, m - 1, d);
  if (dt.getMonth() !== m - 1 || dt.getDate() !== d) return null;
  return `${y}-${pad(m)}-${pad(d)}`;
}

/**
 * 解析日期。空字符串返回 null（清空），认不出来返回 undefined。
 * 认得：今天 / 明天 / 后天 / 大后天 / 昨天 / 前天，+3 / -2 / 3天后 / 2天前，周五 / 星期五 / 下周一，
 * 12/15 / 12-15 / 12.15 / 12月15日 / 15号 / 15，2027-01-05 / 2027/1/5。
 * 没写年份的月日看离今天远近定哪一年（12 月写 1/5 是明年的），只写几号就是这个月的。
 */
export function parseDate(input: string, today: string): string | null | undefined {
  const s = input.trim().replace(/\s+/g, '');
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
  const year = Number(today.slice(0, 4));
  m = s.match(/^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})[日号]?$/);
  if (m) return validDate(Number(m[1]), Number(m[2]), Number(m[3])) ?? undefined;
  m = s.match(/^(\d{1,2})[-/.月](\d{1,2})[日号]?$/);
  if (m) return guessYear(Number(m[1]), Number(m[2]), today) ?? undefined;
  m = s.match(/^(\d{1,2})[日号]?$/);
  if (m) return validDate(year, Number(today.slice(5, 7)), Number(m[1])) ?? undefined;
  return undefined;
}

/**
 * 解析时刻。空字符串返回 null，认不出来返回 undefined。
 * 认得：9 / 9:30 / 9：30 / 930 / 0930 / 9点 / 9点半 / 9点15 / 下午3点 / 晚上8点半 / 21:00。
 */
export function parseTime(input: string): string | null | undefined {
  let s = input.trim().replace(/\s+/g, '').replace('：', ':');
  if (!s) return null;
  let pm = false;
  let am = false;
  const pre = s.match(/^(上午|早上|凌晨|中午|下午|傍晚|晚上|夜里)/);
  if (pre) {
    pm = ['下午', '傍晚', '晚上', '夜里'].includes(pre[1]);
    am = !pm && pre[1] !== '中午';
    s = s.slice(pre[1].length);
  }
  let h: number;
  let min = 0;
  let m = s.match(/^(\d{1,2})(?::(\d{1,2}))?$/);
  if (m) {
    h = Number(m[1]);
    if (m[2] !== undefined) min = Number(m[2]);
  } else if ((m = s.match(/^(\d{3,4})$/))) {
    h = Math.floor(Number(m[1]) / 100);
    min = Number(m[1]) % 100;
  } else if ((m = s.match(/^(\d{1,2})[点时](半|(\d{1,2})分?)?$/))) {
    h = Number(m[1]);
    if (m[2] === '半') min = 30;
    else if (m[3]) min = Number(m[3]);
  } else {
    return undefined;
  }
  if (pm && h < 12) h += 12;
  if (am && h === 12) h = 0;
  if (h > 23 || min > 59) return undefined;
  return `${pad(h)}:${pad(min)}`;
}

/** 金额、数量：空返回 null，认不出来返回 undefined；允许前面带 ¥ */
export function parseNumber(input: string): number | null | undefined {
  const s = input.trim().replace(/^[¥￥]/, '');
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
 * 快填里日期旁边的说明：认成了哪天、周几。
 * typed 是框里填的字：填的就是「12/15」这种写法时不把日期再说一遍，只补星期；认成别的年份时说清楚是哪年。
 */
export function dateHint(key: string | null, today: string, typed = ''): string {
  if (!key) return '未定';
  const d = fromKey(key);
  const w = '周' + '日一二三四五六'[d.getDay()];
  const diff = Math.round((d.getTime() - fromKey(today).getTime()) / 86_400_000);
  const rel = diff === 0 ? '今天' : diff === 1 ? '明天' : diff === -1 ? '昨天' : diff === 2 ? '后天' : '';
  const md = `${d.getMonth() + 1}/${d.getDate()}`;
  const year = d.getFullYear();
  const other = String(year) !== today.slice(0, 4);
  const t = typed.trim().replace(/[-.]/g, '/').replace(/(^|\/)0+(?=\d)/g, '$1');
  const what = t === `${year}/${md}` ? '' : t === md ? (other ? `${year} 年` : '') : other ? `${year}/${md}` : md;
  return [what, w].filter(Boolean).join(' ') + (rel && t !== rel ? ` · ${rel}` : '');
}

export { shortDate, toKey };
