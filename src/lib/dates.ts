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

/** b 比 a 晚几天（可以是负数） */
export function daysBetween(a: string, b: string): number {
  const u = (k: string) => {
    const [y, m, d] = k.split('-').map(Number);
    return Date.UTC(y, m - 1, d);
  };
  return Math.round((u(b) - u(a)) / 86_400_000);
}

/**
 * 没写年份的「几月几日」是哪一年：一般是今年；过去半年以上了就是明年的（12 月写 1/5），
 * 还有十个月以上就是去年的（1 月写 12/28）。没有这一天返回 null。
 */
export function guessYear(m: number, d: number, today: string): string | null {
  const y = Number(today.slice(0, 4));
  const on = (yy: number): string | null => {
    const dt = new Date(yy, m - 1, d);
    return m >= 1 && dt.getMonth() === m - 1 && dt.getDate() === d ? toKey(dt) : null;
  };
  const here = on(y);
  // 2/29 这种今年没有的：看前后两年里有没有
  if (!here) return on(y + 1) ?? on(y - 1);
  const diff = daysBetween(today, here);
  if (diff < -180) return on(y + 1) ?? here;
  if (diff > 300) return on(y - 1) ?? here;
  return here;
}

/** 短日期「12/15」；光写月日会认成别的年份时带上年份「2027/9/1」。和 guessYear 对得上：写出来的再认回去还是同一天 */
export function shortDate(key: string, today: string): string {
  const [y, m, d] = key.split('-').map(Number);
  return guessYear(m, d, today) === key ? `${m}/${d}` : `${y}/${m}/${d}`;
}

/** 主干上的日期标签：「12/10 周四」，不是今年的加上年份 */
export function dayLabel(key: string, today: string): string {
  const d = fromKey(key);
  const md = `${d.getMonth() + 1}/${d.getDate()}`;
  const sameYear = key.slice(0, 4) === today.slice(0, 4);
  return `${sameYear ? md : `${d.getFullYear()}/${md}`} ${WEEK[d.getDay()]}`;
}
