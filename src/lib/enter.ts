import type { NodeType } from '../model/types';

/**
 * 编辑正文时按回车做什么。回车就是保存（所有类型一样）；
 * Shift + 回车：文字是一整段，换行；待办、日程、购物的正文就一行，往下是写备注。
 */
export const enterDoes = (type: NodeType, shift: boolean): 'save' | 'newline' | 'note' => (!shift ? 'save' : type === 'text' ? 'newline' : 'note');
