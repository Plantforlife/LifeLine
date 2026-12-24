// 属性面板有哪些格，每一格现在是什么。选了好几个节点时，大家一样就是那个值，不一样就是「多个值」。

import { supports, type AttrKey, type LNode } from '../../model/types';
import { presetOf } from '../../lib/recur';
import { shortDate } from '../../lib/dates';
import { EDIT_HINT } from '../../layout/constants';

/** 打字填的 */
export type TextKey = 'title' | 'note' | 'date' | 'time' | 'interval' | 'deadline' | 'location' | 'price' | 'qty' | 'tags' | 'link';
/** 挑一个的 */
export type PickKey = 'type' | 'when' | 'repeat' | 'priority' | 'color';
export type FieldKey = TextKey | PickKey;

export const LABEL: Record<FieldKey, string> = {
  title: '正文',
  type: '类型',
  note: '备注',
  date: '日期',
  when: '大概',
  time: '时刻',
  repeat: '重复',
  interval: '每隔',
  priority: '优先级',
  deadline: '截止',
  location: '地点',
  price: '单价',
  qty: '数量',
  color: '颜色',
  tags: '标签',
  link: '链接',
};

export const PLACEHOLDER: Record<TextKey, string> = {
  title: EDIT_HINT,
  note: 'Shift + Enter 换行',
  date: '周五、12/25、27/01/12、+3',
  time: '9:30、8pm、下午3点',
  interval: '几天，2 到 365',
  deadline: '同日期的写法，空着就是没有',
  location: '在哪',
  price: '元',
  qty: '个数',
  tags: '空格分开',
  link: '粘贴网址',
};

/** 从上到下的次序。正文不在这里：它写在最上面，只有没地方打字的（未定的清单、逾期）才有 */
export const ORDER: FieldKey[] = ['type', 'note', 'date', 'when', 'time', 'repeat', 'interval', 'priority', 'deadline', 'location', 'price', 'qty', 'color', 'tags', 'link'];

/** 只有部分类型有的 */
const ATTR: Partial<Record<FieldKey, AttrKey>> = {
  time: 'time',
  repeat: 'repeat',
  interval: 'repeat',
  priority: 'priority',
  deadline: 'deadline',
  location: 'location',
  price: 'price',
  qty: 'qty',
};

export const isEveryN = (n: LNode) => presetOf(n.repeat) === 'everyN';

export function applies(k: FieldKey, n: LNode): boolean {
  // 大概什么时候：还没定日子的才有；重复要从某一天算起，反过来
  if (k === 'when') return n.date === null;
  const a = ATTR[k];
  if (a === 'repeat' && n.date === null) return false;
  return !a || supports(n.type, a);
}

/** 至少有一个能填的。「每隔」几天只在重复选了「每隔几天」时有 */
export const fieldsOf = (nodes: LNode[], everyN: boolean): FieldKey[] => ORDER.filter((k) => (k !== 'interval' || everyN) && nodes.some((n) => applies(k, n)));

export function common<T>(list: LNode[], get: (n: LNode) => T): { value: T | undefined; mixed: boolean } {
  if (!list.length) return { value: undefined, mixed: false };
  const first = JSON.stringify(get(list[0]));
  const mixed = list.some((n) => JSON.stringify(get(n)) !== first);
  return { value: mixed ? undefined : get(list[0]), mixed };
}

/** 存着的样子写成框里的字。标签、链接的框只用来加，一直是空的 */
const WRITE: Record<TextKey, (n: LNode, today: string) => string | number | null> = {
  title: (n) => n.title,
  note: (n) => n.note,
  date: (n, today) => n.date && shortDate(n.date, today),
  time: (n) => n.time,
  interval: (n) => (isEveryN(n) ? (n.repeat?.interval ?? 2) : null),
  deadline: (n, today) => n.deadline && shortDate(n.deadline, today),
  location: (n) => n.location,
  price: (n) => n.price,
  qty: (n) => n.qty,
  tags: () => '',
  link: () => '',
};

export function written(k: TextKey, nodes: LNode[], today: string): { text: string; mixed: boolean } {
  const { value, mixed } = common(
    nodes.filter((n) => applies(k, n) && (k !== 'interval' || isEveryN(n))),
    (n) => WRITE[k](n, today),
  );
  return { text: String(value ?? ''), mixed };
}
