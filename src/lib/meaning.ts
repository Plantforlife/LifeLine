// 搜索里按意思找的那部分：日期、时刻、价格不是拿字去比，是认出来再比。
// 填属性时怎么写，搜的时候就怎么写：12/25、27/01/12、明天、8pm、晚上8点、12.9、¥12.9……

import { supports, type LNode } from '../model/types';
import { parseDate, parseNumber, parseTime, plainMarks } from './parse';

type Test<T> = (v: T) => boolean;

/** 一个词可能是什么意思；哪样都不是就是空的，只拿字去找 */
export interface Meaning {
  day?: Test<string>;
  time?: Test<string>;
  /** 一条都没找到才算的：8 点也可能是晚上 8 点；12.5 先当价格，再当 12 月 5 日 */
  loose?: { day?: Test<string>; time?: Test<string> };
  /** 单价、小计 */
  money?: Test<number>;
  count?: number;
  priority?: number;
}

const pad = (s: string | number) => String(s).padStart(2, '0');

/** 日期：具体哪天；没写年份的月日是每一年的这一天；也可以只写到月、到年（12月、2026年12月、2026/12、2026年） */
function dayTest(s: string, today: string): Test<string> | undefined {
  // 「今」「明」一个字的多半是正文里的字
  if (s.length < 2) return;
  const year = (y: string) => (y.length === 4 ? y : parseDate(`${y}/1/1`, today)?.slice(0, 4));
  let m = s.match(/^(\d{4}|\d\d)年$/);
  if (m) {
    const y = year(m[1]);
    return (k) => k.slice(0, 4) === y;
  }
  m = s.match(/^(?:(\d{4}|\d\d)年)?(\d{1,2})(?:月份?|\/)$/) ?? s.match(/^(\d{4})[-/.年](\d{1,2})$/);
  if (m) {
    const y = m[1] && year(m[1]);
    const month = pad(m[2]);
    return (k) => k.slice(5, 7) === month && (!y || k.slice(0, 4) === y);
  }
  m = s.match(/^(\d{1,2})[-/.月](\d{1,2})[日号]?$/);
  if (m) {
    const md = `${pad(m[1])}-${pad(m[2])}`;
    return (k) => k.slice(5) === md;
  }
  const key = parseDate(s, today);
  return key ? (k) => k === key : undefined;
}

/** 时刻：只说到几点的（8pm、晚上8点），那一个小时里的都算；没打完的（8:、20:3）先按开头找 */
function timeTest(s: string): Pick<Meaning, 'time' | 'loose'> {
  const half = s.match(/^(\d{1,2}):(\d?)$/);
  if (half) {
    const head = `${pad(half[1])}:${half[2]}`;
    return { time: (t) => t.startsWith(head) };
  }
  // 写明了是时刻才算：光一个 9、930 不算
  if (!/[:点时]|\d[ap]\.?m|^[ap]\.?m|[午上晨晚夜里]\d/.test(s)) return {};
  const t = parseTime(s);
  if (!t) return {};
  const about = t.endsWith(':00') && !/[:整钟]|\d{3}|00/.test(s);
  const same = (want: string): Test<string> => (about ? (x) => x.slice(0, 2) === want.slice(0, 2) : (x) => x === want);
  // 没说上午还是下午
  const either = /^[\d一二两三四五六七八九十]/.test(s) && !/[ap]/.test(s) && t < '12:00' && t >= '01:00';
  return { time: same(t), ...(either && { loose: { time: same(Number(t.slice(0, 2)) + 12 + t.slice(2)) } }) };
}

/** 金额：只写了整数的，零头不管（12 也找得到 12.9）；写了小数的按开头找 */
function moneyTest(s: string): Test<number> | undefined {
  if (!/^¥?\d[\d,]*(?:\.\d*)?(?:元|块钱?)?$/.test(s)) return;
  const v = parseNumber(s.replace(/\.(?=\D*$)/, ''));
  if (typeof v !== 'number') return;
  const cents = s.match(/\.(\d*)/)?.[1];
  const head = `${Math.floor(v)}${cents === undefined ? '' : '.' + cents.slice(0, 2)}`;
  return (x) => (cents === undefined ? x.toFixed(2).split('.')[0] === head : x.toFixed(2).startsWith(head));
}

export function meaningOf(word: string, today: string): Meaning {
  const s = plainMarks(word);
  if (/^!{1,3}$/.test(s)) return { priority: s.length };
  const count = s.match(/^[x×*]?(\d{1,6})$/);
  const m: Meaning = { ...timeTest(s), money: moneyTest(s), ...(count && { count: Number(count[1]) }) };
  // 光是数字的多半是价格、数量、取件码；六位、八位的才当日期
  if (/^\d+$/.test(s) && !/^(?:\d{6}|\d{8})$/.test(s)) return m;
  const day = dayTest(s, today);
  if (day) {
    if (/^\d+\.\d+$/.test(s)) m.loose = { ...m.loose, day };
    else m.day = day;
  }
  return m;
}

export type MeaningHit = 'date' | 'time' | 'deadline' | 'price' | 'sum' | 'count' | 'priority';

/** 这一条的哪个属性对得上。只看卡片上有的：换过类型的，藏起来的旧属性不算 */
export function meets(n: LNode, m: Meaning, loose: boolean): MeaningHit | null {
  const day = m.day ?? (loose ? m.loose?.day : undefined);
  const time = (t: string) => !!m.time?.(t) || (loose && !!m.loose?.time?.(t));
  const { type, date, deadline, price, qty } = n;
  if (day && date && day(date)) return 'date';
  if (n.time && supports(type, 'time') && time(n.time)) return 'time';
  if (day && deadline && supports(type, 'deadline') && day(deadline)) return 'deadline';
  if (supports(type, 'price')) {
    if (price !== null && m.money?.(price)) return 'price';
    if (price !== null && qty !== null && qty >= 2 && m.money?.(price * qty)) return 'sum';
    if (m.count !== undefined && qty === m.count && qty >= 2) return 'count';
  }
  if (m.priority && supports(type, 'priority') && n.priority === m.priority) return 'priority';
  return null;
}
