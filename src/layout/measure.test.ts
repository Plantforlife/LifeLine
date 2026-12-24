import { describe, expect, it } from 'vitest';
import { compactSize, editorWidth, metaBelow, nodeSize, priceText, textWidth } from './measure';
import { EDIT_HINT, L } from './constants';
import { n } from '../test/helpers';
import type { LNode } from '../model/types';

const busy = {
  type: 'todo' as const,
  links: [{ url: 'https://example.com', title: '' }],
  time: '10:00',
  repeat: { freq: 'weekly' as const, interval: 1, anchor: '2026-12-10' },
  deadline: '2026-12-01',
  priority: 2 as const,
};

describe('卡片尺寸', () => {
  it('只剩标题时按去掉记号的字算宽，两头不多留空', () => {
    const w = (type: 'text' | 'todo', title: string) => compactSize(n('x', { type, title })).w;
    expect(w('text', '**读书时抄下来的一段话**')).toBe(w('text', '读书时抄下来的一段话'));
    expect(w('text', '## 读书时抄下来的一段话\n第二行')).toBe(w('text', '读书时抄下来的一段话'));
    // 待办不按 Markdown 显示，写了什么就占多宽
    expect(w('todo', '**读书时抄下来的一段话**')).toBeGreaterThan(w('todo', '读书时抄下来的一段话'));
  });

  it('小图标少时留在标题右边，一行放得下就是一行高', () => {
    const x = n('周会', { reminders: [0], time: '10:00' });
    expect(metaBelow(x, null)).toBe(false);
    expect(nodeSize(x, null).h).toBe(L.PAD_Y * 2 + L.LINE_H);
  });

  it('小图标多、和标题挤不下时另起一行，标题不会被挤成一个字一行', () => {
    const x = n('买一箱牛奶回家，顺便看看有没有打折的鸡蛋和面包', busy);
    expect(metaBelow(x, '0/1')).toBe(true);
    const s = nodeSize(x, '0/1');
    // 标题一行 + 小图标一行
    expect(s.h).toBe(L.PAD_Y * 2 + L.LINE_H * 2);
    expect(s.w).toBeLessThanOrEqual(L.NODE_MAX_W);
  });

  it('十几个字的标题带着小图标也是一行', () => {
    const x = n('买一箱牛奶回家', busy);
    expect(metaBelow(x, '0/1')).toBe(false);
    expect(nodeSize(x, '0/1').h).toBe(L.PAD_Y * 2 + L.LINE_H);
    const ev = n('社区读书会 聊这个月的 三本新书', { type: 'event', time: '20:00' });
    expect(nodeSize(ev, null).h).toBe(L.PAD_Y * 2 + L.LINE_H);
  });

  it('标题短到和小图标一行放得下时，不另起一行', () => {
    const x = n('短', { ...busy, priority: 0, links: [], repeat: null, time: null });
    expect(metaBelow(x, null)).toBe(false);
  });

  it('长标题超过最大宽度就换行', () => {
    const x = n('想到：冰箱灯好像坏了，周末看看是灯泡还是开关的问题，顺便把冷冻室的霜除一下');
    const s = nodeSize(x, null);
    expect(s.w).toBe(L.NODE_MAX_W);
    expect(s.h).toBeGreaterThan(L.PAD_Y * 2 + L.LINE_H);
  });
});

describe('各类型的卡片', () => {
  it('待办第一行是标题，其余几行是小字', () => {
    const x = n('买菜\n记得带袋子\n要新鲜的', { type: 'todo' });
    expect(nodeSize(x, null).h).toBe(L.PAD_Y * 2 + L.LINE_H + 2 * L.SMALL_H);
  });

  it('购物数量两个以上才显示数量和小计', () => {
    expect(priceText(n('a', { type: 'shopping', price: 2.5, qty: 4 }))).toBe('¥2.50 × 4 = ¥10');
    expect(priceText(n('b', { type: 'shopping', price: 6, qty: 1 }))).toBe('¥6');
    expect(priceText(n('c', { type: 'shopping', price: null, qty: null }))).toBeNull();
  });

  it('文字类型可以比别的类型宽', () => {
    const long = '这是一段很长的记录，写了一些今天想到的事情，还有一些别的想法，一行放不下就会换行';
    expect(nodeSize(n('t', { type: 'text', title: long }), null).w).toBe(L.TEXT_MAX_W);
    expect(nodeSize(n('d', { type: 'todo', title: long }), null).w).toBe(L.NODE_MAX_W);
  });
});

describe('备注', () => {
  const tall = (p: Partial<LNode>) => nodeSize(n('a', { title: '买菜', ...p }), null);
  const lines = (k: number) => Array.from({ length: k }, (_, i) => `第 ${i + 1} 行`).join('\n');

  it('所有类型都有：正文下面，一行小字一行高', () => {
    for (const type of ['text', 'todo', 'event', 'shopping'] as const) {
      const { h } = tall({ type });
      expect(tall({ type, note: '带袋子' }).h).toBe(h + L.SMALL_H);
      expect(tall({ type, note: lines(3) }).h).toBe(h + 3 * L.SMALL_H);
    }
  });

  it('太长的只露几行', () => {
    expect(tall({ note: lines(20) }).h).toBe(tall({}).h + L.NOTE_LINES * L.SMALL_H);
    expect(tall({ note: '一句写得特别长的备注'.repeat(40) }).h).toBe(tall({}).h + L.NOTE_LINES * L.SMALL_H);
  });

  it('比正文长时卡片跟着变宽，不超过最大宽度', () => {
    const note = '地址在菜鸟驿站，取件码写在短信里';
    expect(tall({ note }).w).toBeGreaterThan(tall({}).w);
    expect(tall({ note: note.repeat(5) }).w).toBe(L.NODE_MAX_W);
  });

  it('正在写备注：按备注的字定宽', () => {
    const x = n('', { type: 'todo' });
    const long = '地址在菜鸟驿站，取件码写在短信里，记得带身份证';
    expect(editorWidth(x, '取快递', null, long)).toBeGreaterThan(editorWidth(x, '取快递'));
    expect(editorWidth(x, '取快递', null, '')).toBe(editorWidth(x, '取快递'));
  });
});

describe('Markdown 卡片的宽度', () => {
  const width = (title: string) => nodeSize(n('t', { type: 'text', title }), null).w;
  const line = '日子是一天一天过的，事情是一件一件做的';

  it('引用的竖线、列表的缩进也算进去：一行放得下就不折行', () => {
    const plain = width(line);
    for (const [mark, left] of [['> ', 12], ['- ', 18], ['1. ', 18], ['- [ ] ', 23], ['  - ', 36]] as const) {
      const s = nodeSize(n('t', { type: 'text', title: mark + line }), null);
      expect(s.w).toBe(plain + left);
      expect(s.h).toBe(L.PAD_Y * 2 + L.LINE_H);
    }
  });

  it('标题的字大一点，占得也宽一点', () => {
    expect(width('# ' + line)).toBeGreaterThan(width('## ' + line));
    expect(width('## ' + line)).toBeGreaterThan(width('### ' + line));
    expect(width('### ' + line)).toBe(width(line));
  });
});

describe('编辑中的卡片宽度', () => {
  it('空的时候按提示文字定宽，提示一行放得下', () => {
    const t = n('', { type: 'text' });
    const w = editorWidth(t, '');
    expect(w).toBeGreaterThanOrEqual(L.NODE_MIN_W);
    expect(w).toBeGreaterThanOrEqual(L.PAD_X * 2 + textWidth(EDIT_HINT));
  });

  it('跟着输入变宽，按最长的一行算，不超过最大宽度', () => {
    const t = n('', { type: 'text' });
    expect(editorWidth(t, '买奶')).toBe(L.NODE_MIN_W);
    const line = '拿快递，去超市买点水果，再去楼下取一下干洗的衣服';
    expect(editorWidth(t, line)).toBeGreaterThan(L.NODE_MIN_W);
    expect(editorWidth(t, '短\n' + line)).toBe(editorWidth(t, line));
    expect(editorWidth(t, line.repeat(3))).toBe(L.TEXT_MAX_W);
    expect(editorWidth(n('', { type: 'todo' }), line.repeat(3))).toBe(L.NODE_MAX_W);
  });

  it('Markdown 符号也算宽度（编辑框里显示的是原文）', () => {
    const t = n('', { type: 'text' });
    const plainW = editorWidth(t, '一二三四五六七八九十一二三');
    expect(editorWidth(t, '## **一二三四五六七八九十一二三**')).toBeGreaterThan(plainW);
  });

  it('有勾选圈、类型图标的卡片留出它们的位置', () => {
    const line = '一二三四五六七八九十一二三四五';
    expect(editorWidth(n('', { type: 'todo' }), line)).toBe(editorWidth(n('', { type: 'text' }), line) + L.CHECK_W + L.GAP);
  });
});
