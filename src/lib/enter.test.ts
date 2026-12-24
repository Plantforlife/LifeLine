import { describe, expect, it } from 'vitest';
import { enterDoes } from './enter';

describe('编辑正文时的回车', () => {
  it('回车就是保存，所有类型都一样（文字也是）', () => {
    for (const t of ['text', 'todo', 'event', 'shopping'] as const) expect(enterDoes(t, false)).toBe('save');
  });

  it('Shift + 回车：文字换行，别的写备注', () => {
    expect(enterDoes('text', true)).toBe('newline');
    for (const t of ['todo', 'event', 'shopping'] as const) expect(enterDoes(t, true)).toBe('note');
  });
});
