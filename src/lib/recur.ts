// 重复规则：判断某天是否符合规则、找下一次的日期、预设和文字说明。

import type { RepeatRule } from '../model/types';
import { addDays } from './dates';

const DAY = 86_400_000;
const WEEK = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

function parts(key: string): [number, number, number] {
  const [y, m, d] = key.split('-').map(Number);
  return [y, m, d];
}

function utc(key: string): number {
  const [y, m, d] = parts(key);
  return Date.UTC(y, m - 1, d);
}

function weekday(key: string): number {
  return new Date(utc(key)).getUTCDay();
}

/** 周一开始的那一周的周一（UTC 毫秒） */
function weekStart(key: string): number {
  return utc(key) - ((weekday(key) + 6) % 7) * DAY;
}

function lastDayOfMonth(y: number, m: number): number {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

export function matches(rule: RepeatRule, key: string): boolean {
  const k = Math.round((utc(key) - utc(rule.anchor)) / DAY);
  if (k < 0) return false;
  const n = Math.max(1, Math.floor(rule.interval || 1));
  const [y, m, d] = parts(key);
  const [ay, am, ad] = parts(rule.anchor);
  switch (rule.freq) {
    case 'daily':
      return k % n === 0;
    case 'weekly': {
      const days = rule.weekdays?.length ? rule.weekdays : [weekday(rule.anchor)];
      if (!days.includes(weekday(key))) return false;
      const w = Math.round((weekStart(key) - weekStart(rule.anchor)) / (7 * DAY));
      return w % n === 0;
    }
    case 'monthly': {
      const months = (y - ay) * 12 + (m - am);
      return months % n === 0 && d === Math.min(ad, lastDayOfMonth(y, m));
    }
    case 'yearly':
      return (y - ay) % n === 0 && m === am && d === Math.min(ad, lastDayOfMonth(y, m));
  }
}

/** after 之后（不含）第一个符合规则的日子；找不到（规则有问题）返回 null */
export function nextOccurrence(rule: RepeatRule, after: string): string | null {
  for (let i = 1; i <= 4000; i++) {
    const key = addDays(after, i);
    if (matches(rule, key)) return key;
  }
  return null;
}

export type RepeatPreset = 'none' | 'daily' | 'weekdays' | 'weekly' | 'biweekly' | 'monthly' | 'yearly' | 'everyN';

export const PRESET_LABEL: Record<RepeatPreset, string> = {
  none: '不重复',
  daily: '每天',
  weekdays: '工作日',
  weekly: '每周',
  biweekly: '每两周',
  monthly: '每月',
  yearly: '每年',
  everyN: '每隔几天',
};

export function presetOf(rule: RepeatRule | null): RepeatPreset {
  if (!rule) return 'none';
  if (rule.freq === 'daily') return rule.interval === 1 ? 'daily' : 'everyN';
  if (rule.freq === 'weekly') {
    const w = rule.weekdays ?? [];
    if (rule.interval === 1 && w.length === 5 && [1, 2, 3, 4, 5].every((x) => w.includes(x))) return 'weekdays';
    return rule.interval === 2 ? 'biweekly' : 'weekly';
  }
  return rule.freq === 'monthly' ? 'monthly' : 'yearly';
}

export function ruleFromPreset(preset: RepeatPreset, anchor: string, n = 2): RepeatRule | null {
  switch (preset) {
    case 'none':
      return null;
    case 'daily':
      return { freq: 'daily', interval: 1, anchor };
    case 'everyN':
      return { freq: 'daily', interval: Math.max(2, Math.floor(n)), anchor };
    case 'weekdays':
      return { freq: 'weekly', interval: 1, weekdays: [1, 2, 3, 4, 5], anchor };
    case 'weekly':
      return { freq: 'weekly', interval: 1, anchor };
    case 'biweekly':
      return { freq: 'weekly', interval: 2, anchor };
    case 'monthly':
      return { freq: 'monthly', interval: 1, anchor };
    case 'yearly':
      return { freq: 'yearly', interval: 1, anchor };
  }
}

/** 「每周四」「每月 10 日」这样的说明 */
export function repeatLabel(rule: RepeatRule): string {
  const [, am, ad] = parts(rule.anchor);
  switch (presetOf(rule)) {
    case 'daily':
      return '每天';
    case 'everyN':
      return `每 ${rule.interval} 天`;
    case 'weekdays':
      return '工作日';
    case 'weekly':
      return `每${WEEK[weekday(rule.anchor)]}`;
    case 'biweekly':
      return `每两周的${WEEK[weekday(rule.anchor)]}`;
    case 'monthly':
      return `每月 ${ad} 日`;
    case 'yearly':
      return `每年 ${am}/${ad}`;
    default:
      return '';
  }
}
