import type { NodeType } from '../model/types';

/**
 * 编辑正文时按回车是不是结束编辑（0.4.7 起所有类型一样）：回车就是保存，Shift + 回车换行。
 * 购物只有一行，Shift + 回车也是保存；日程最多两行，已经有第二行时 Shift + 回车也是保存。
 */
export function enterFinishes(type: NodeType, shift: boolean, text: string): boolean {
  if (!shift) return true;
  if (type === 'shopping') return true;
  return type === 'event' && text.includes('\n');
}
