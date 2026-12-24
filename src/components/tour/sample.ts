// 新手教程拿来练手的示例时间轴：只在内存里，练完就没了，不进数据库。
// 今天的几张都在线的上面，线下面空着：第一件事就是在那里双击。

import { addDays } from '../../lib/dates';
import { makeNode } from '../../model/actions';
import type { LNode } from '../../model/types';

/** 示例里的 id 都这样开头；不是的就是自己刚写的 */
const MARK = 'tour-';
export const isSample = (id: string) => id.startsWith(MARK);

/** 没自己写一张（跳过了那步）就拿它练 */
export const SPARE = 'tour-call';
/** 改到了「未定」，拖不出子项了，换它 */
export const SPARE_TOMORROW = 'tour-report';
/** 走过去要找的那张 */
export const FAR = 'tour-sea';
/** 要拖进未定的那张 */
export const DRAG = 'tour-photo';

export function sampleNodes(today: string): LNode[] {
  const out: LNode[] = [];
  const add = (id: string, off: number | null, title: string, p: Partial<LNode> = {}) =>
    void out.push(makeNode({ id: MARK + id, title, date: off === null ? null : addDays(today, off), order: out.length, createdAt: out.length + 1, updatedAt: out.length + 1, ...p }));

  add('shelf', -4, '装书架', { type: 'todo', status: 'done' });
  add('rain', -2, '下雨，没去跑步');
  add('bill', -1, '交电费', { type: 'todo', status: 'done', side: 'above' });
  add('book', -1, '看完《小王子》', { color: 'yellow' });

  add('call', 0, '给房东回电话', { type: 'todo', side: 'above' });
  add('photo', 0, '整理旧照片', { type: 'todo', side: 'above' });
  add('tooth', 0, '看牙', { type: 'event', time: '14:30', side: 'above', color: 'cyan' });

  add('report', 1, '交周报', { type: 'todo' });
  add('mum', 1, '给妈妈打电话', { side: 'above', type: 'todo', time: '20:00' });

  add('shop', 3, '买菜', { type: 'shopping', color: 'green' });
  add('tomato', 3, '番茄', { type: 'shopping', parentId: 'tour-shop', price: 6 });
  add('egg', 3, '鸡蛋', { type: 'shopping', parentId: 'tour-shop', price: 12 });

  add('hike', 5, '爬山', { type: 'event', time: '08:00', location: '东门集合', side: 'above', color: 'green' });
  add('water', 5, '带水和充电宝', { type: 'todo', parentId: 'tour-hike', side: 'above' });

  add('hair', 7, '剪头发', { type: 'todo' });
  add('dinner', 9, '朋友来吃饭', { type: 'event', time: '18:30', side: 'above', color: 'orange' });
  add('clean', 9, '收拾客厅', { type: 'todo' });
  add('check', 12, '体检', { type: 'event', time: '09:00', side: 'above' });
  add('fast', 12, '早上别吃东西');

  add('sea', 16, '去海边', { type: 'event', time: '07:40', side: 'above', color: 'blue' });
  add('sun', 16, '带防晒', { type: 'todo' });
  add('rent', 20, '交房租', { type: 'todo' });
  add('ticket', 25, '订回家的票', { type: 'todo' });

  add('swim', null, '学游泳', { type: 'todo' });
  add('lamp', null, '换个台灯', { type: 'shopping' });
  return out;
}
