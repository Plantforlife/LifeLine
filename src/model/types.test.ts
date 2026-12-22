import { describe, expect, it } from 'vitest';
import { titleText } from './types';

describe('只写一行标题时显示什么', () => {
  const text = (title: string) => titleText({ type: 'text', title });

  it('文字节点去掉 Markdown 记号，只取第一行', () => {
    expect(text('**读书摘抄**\n> 日子是一天一天过的')).toBe('读书摘抄');
    expect(text('## 周末的计划')).toBe('周末的计划');
    expect(text('- [ ] 买菜')).toBe('买菜');
    expect(text('看 [这篇](https://example.com/a) 再说')).toBe('看 这篇 再说');
    expect(text('这是*重点*，那是`代码`')).toBe('这是重点，那是代码');
  });

  it('不是记号的照样留着', () => {
    expect(text('3 * 4 * 5')).toBe('3 * 4 * 5');
    expect(text('# ')).toBe('# ');
    expect(text('')).toBe('');
  });

  it('待办、日程、购物写什么显示什么', () => {
    for (const type of ['todo', 'event', 'shopping'] as const) expect(titleText({ type, title: '**加粗**\n第二行' })).toBe('**加粗**');
  });
});
