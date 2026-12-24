// 日期一律用本地日期的 YYYY-MM-DD 字符串，避免时区换算。

const WEEK = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

const pad = (n: number) => (n < 10 ? '0' + n : String(n));

export function toKey(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function fromKey(key: string): Date {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function todayKey(now: Date = new Date()): string {
  return toKey(now);
}

export function addDays(key: string, n: number): string {
  const d = fromKey(key);
  d.setDate(d.getDate() + n);
  return toKey(d);
}

/** 往前、往后几个月（YYYY-MM） */
export function shiftMonth(ym: string, delta: number): string {
  const [y, m] = ym.split('-').map(Number);
  return toKey(new Date(y, m - 1 + delta, 1)).slice(0, 7);
}

/** 月历一页上的 42 天：从 1 号那一周的周一开始 */
export function monthDays(ym: string): string[] {
  const first = `${ym}-01`;
  const lead = (fromKey(first).getDay() + 6) % 7;
  return Array.from({ length: 42 }, (_, i) => addDays(first, i - lead));
}

/** b 比 a 晚几天（可以是负数） */
export function daysBetween(a: string, b: string): number {
  const u = (k: string) => {
    const [y, m, d] = k.split('-').map(Number);
    return Date.UTC(y, m - 1, d);
  };
  return Math.round((u(b) - u(a)) / 86_400_000);
}

/** 有没有这一天；没有（2/30、不是闰年的 2/29）返回 null */
export function dayOn(y: number, m: number, d: number): string | null {
  const dt = new Date(y, m - 1, d);
  return m >= 1 && d >= 1 && dt.getMonth() === m - 1 && dt.getDate() === d ? toKey(dt) : null;
}

/** 前后几年的同一天；那年没有 2/29 就是 2/28 */
export function addYears(key: string, n: number): string {
  const [y, m, d] = key.split('-').map(Number);
  return dayOn(y + n, m, d) ?? toKey(new Date(y + n, m, 0));
}

/**
 * 没写年份的「几月几日」按今天看是哪一年：一般是今年；过去半年以上了就是明年的（12 月写 1/5），
 * 还有十个月以上就是去年的（1 月写 12/28）。没有这一天返回 null。
 */
export function guessYear(m: number, d: number, today: string): string | null {
  const y = Number(today.slice(0, 4));
  const here = dayOn(y, m, d);
  // 2/29 这种今年没有的：看前后两年里有没有
  if (!here) return dayOn(y + 1, m, d) ?? dayOn(y - 1, m, d);
  const diff = daysBetween(today, here);
  if (diff < -180) return dayOn(y + 1, m, d) ?? here;
  if (diff > 300) return dayOn(y - 1, m, d) ?? here;
  return here;
}

/**
 * 改一条已经有日子的（was），没写年份就还是它那年：年初的事从 1/10 改成 1/12，不会跑到明年去。
 * 按今天看的那年离它更近才换过去：12 月 30 日的改成 1/5，是明年的。
 */
export function sameYear(m: number, d: number, today: string, was: string | null = null): string | null {
  const near = guessYear(m, d, today);
  const own = was && dayOn(Number(was.slice(0, 4)), m, d);
  if (!was || !own || !near) return own || near;
  const away = (key: string) => Math.abs(daysBetween(was, key));
  return away(near) < away(own) ? near : own;
}

/** 短日期：今年的「12/15」，别的年份写全「2027/1/5」 */
export function shortDate(key: string, today: string): string {
  const [y, m, d] = key.split('-').map(Number);
  return key.slice(0, 4) === today.slice(0, 4) ? `${m}/${d}` : `${y}/${m}/${d}`;
}

/** 主干上的日期标签：「12/10 周四」，不是今年的加上年份 */
export function dayLabel(key: string, today: string): string {
  return `${shortDate(key, today)} ${WEEK[fromKey(key).getDay()]}`;
}
