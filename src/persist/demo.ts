// 浏览器预览用的示例数据（地址里带 ?demo 才会用到），桌面版不会写入。

import { makeNode } from '../model/actions';
import { addDays, todayKey } from '../lib/dates';
import { ruleFromPreset } from '../lib/recur';
import type { LNode } from '../model/types';

export function demoNodes(): LNode[] {
  const t = todayKey();
  const out: LNode[] = [];
  const base = Date.now() - 3 * 86_400_000;
  let seq = 0;
  const add = (p: Partial<LNode> & { date: string | null; title: string }) => {
    seq += 1;
    const node = makeNode({ createdAt: base + seq * 60_000, updatedAt: base + seq * 60_000, order: seq, ...p });
    out.push(node);
    return node;
  };

  const d2 = addDays(t, -2);
  add({ date: d2, title: '交房租', type: 'todo', status: 'done', completedAt: base, side: 'above' });
  add({ date: d2, title: '体检预约', note: '记得空腹', type: 'todo', time: '09:30', deadline: addDays(t, -1), priority: 3, color: 'red' });
  const d1 = addDays(t, -1);
  const gift = add({ date: d1, title: '准备生日礼物', type: 'todo', status: 'done', completedAt: base, color: 'purple' });
  add({ date: d1, title: '订蛋糕', type: 'todo', parentId: gift.id });
  add({ date: d1, title: '今天读到一句话：\n\n> 慢慢来，比较快。', side: 'above' });

  add({ date: t, title: '周会', note: '带上周报', type: 'event', time: '10:00', side: 'above', location: '3 楼会议室', color: 'blue' });
  add({
    date: t,
    title: ['## 周会要说的', '- [x] 上周进度', '- [ ] 下周排期', '- [ ] **预算**确认', '', '参考：[会议纪要](https://example.com/notes)'].join('\n'),
    side: 'above',
    col: 1,
  });
  const buy = add({ date: t, title: '买菜', type: 'shopping', tags: ['家里'], color: 'green' });
  add({ date: t, title: '牛奶', parentId: buy.id, type: 'shopping', status: 'done', completedAt: base, price: 6.5 });
  add({ date: t, title: '电池 5 号', parentId: buy.id, type: 'shopping', qty: 4, price: 2.5 });
  add({ date: t, title: '鸡蛋', parentId: buy.id, type: 'shopping', qty: 1, price: 12 });
  add({ date: t, title: '倒垃圾', type: 'todo', time: '20:00', repeat: ruleFromPreset('daily', t) });
  add({ date: t, title: '取快递', note: '菜鸟驿站，取件码 3-2-1108', type: 'todo', time: '15:00', col: 1, priority: 2, links: [{ url: 'https://example.com/track', title: '物流详情' }], color: 'orange' });
  add({ date: t, title: '想到：冰箱灯好像坏了，周末看看是灯泡还是开关的问题', col: 1, color: 'yellow' });

  const d3 = addDays(t, 3);
  const clean = add({ date: d3, title: '周末大扫除', type: 'todo', repeat: ruleFromPreset('weekly', d3), color: 'cyan' });
  add({ date: d3, title: '厨房', type: 'todo', parentId: clean.id });
  add({ date: d3, title: '卫生间', type: 'todo', parentId: clean.id });
  add({ date: d3, title: '寄包裹', type: 'todo', col: 1, priority: 1, deadline: addDays(t, 4), tags: ['快递'] });

  add({ date: addDays(t, 6), title: '看展', note: '记得提前约票', type: 'event', time: '14:00', side: 'above', location: '美术馆' });

  add({ date: null, title: '修自行车', type: 'todo' });
  const screen = add({ date: null, title: '看看新的显示器', type: 'shopping' });
  add({ date: null, title: '量一下桌子宽度', type: 'todo', parentId: screen.id });
  return out;
}
