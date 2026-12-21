import { describe, expect, it } from 'vitest';
import { enterFinishes } from './enter';

describe('编辑正文时的回车', () => {
  it('回车就是保存，所有类型都一样（文字也是）', () => {
    for (const t of ['text', 'todo', 'event', 'shopping'] as const) expect(enterFinishes(t, false, '买菜')).toBe(true);
  });

  it('Shift + 回车换行', () => {
    expect(enterFinishes('text', true, '第一行')).toBe(false);
    expect(enterFinishes('todo', true, '买菜')).toBe(false);
    expect(enterFinishes('event', true, '周会')).toBe(false);
  });

  it('购物只有一行、日程最多两行：到头了 Shift + 回车也是保存', () => {
    expect(enterFinishes('shopping', true, '牛奶')).toBe(true);
    expect(enterFinishes('event', true, '周会\n带周报')).toBe(true);
    expect(enterFinishes('text', true, '一\n二\n三')).toBe(false);
  });
});
