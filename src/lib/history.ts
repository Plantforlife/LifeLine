// 把修改历史（改前、改后两份节点）说成一句话。

import type { LNode } from '../model/types';
import { TYPE_LABEL } from '../model/types';
import { shortDate, todayKey, toKey } from './dates';

export interface HistoryEntry {
  ts: number;
  kind: 'create' | 'update' | 'delete';
  before: LNode | null;
  after: LNode | null;
}

const md = (key: string | null) => (key ? shortDate(key, todayKey()) : '未定');

const OTHER: [keyof LNode, string][] = [
  ['time', '时刻'],
  ['repeat', '重复'],
  ['priority', '优先级'],
  ['deadline', '截止日期'],
  ['location', '地点'],
  ['qty', '数量'],
  ['price', '单价'],
  ['links', '链接'],
  ['tags', '标签'],
  ['color', '颜色'],
  ['collapsed', '折叠'],
];

const head = (t: string | undefined) => (t ?? '').split('\n')[0];
/** 旧版（0.3）的状态名，读修改历史时用 */
const STATUS_NAME: Record<string, string> = { todo: '没完成', doing: '进行中', done: '完成', dropped: '放弃' };
const TYPE_NAME: Record<string, string> = { ...TYPE_LABEL, memo: '备忘', idea: '想法' };

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export function describeChange(h: HistoryEntry): string {
  if (h.kind === 'create') return h.after?.title ? `新建「${head(h.after.title)}」` : '新建';
  if (h.kind === 'delete') return '删除';
  const b = h.before;
  const a = h.after;
  if (!a || !b) return '修改';
  const parts: string[] = [];
  if ((a.v ?? 1) > (b.v ?? 1)) parts.push('数据格式升级');
  if (a.title !== b.title) parts.push(`正文改成「${head(a.title)}${a.title.includes('\n') ? '…' : ''}」`);
  if (a.status !== b.status) parts.push(`${STATUS_NAME[b.status] ?? b.status} → ${STATUS_NAME[a.status] ?? a.status}`);
  if (a.type !== b.type) parts.push(`类型改成${TYPE_NAME[a.type] ?? a.type}`);
  if (a.date !== b.date) parts.push(`日期 ${md(b.date)} → ${md(a.date)}`);
  if (a.parentId !== b.parentId || a.col !== b.col || a.side !== b.side || a.order !== b.order) parts.push('移动');
  const changed = OTHER.filter(([k]) => !same(a[k], b[k])).map(([, label]) => label);
  if (changed.length) parts.push(`改了${changed.join('、')}`);
  return parts.join('；') || '修改';
}

export function fmtTime(ts: number): string {
  const d = new Date(ts);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${shortDate(toKey(d), todayKey())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}
