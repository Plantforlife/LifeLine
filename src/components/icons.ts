import { CalendarClock, ShoppingCart, Text, ListTodo, type LucideIcon } from 'lucide-react';
import type { NodeType } from '../model/types';

/** 类型图标：选类型时用；卡片上只有日程和购物显示图标（待办有勾选框，文字什么都不加） */
export const TYPE_ICON: Record<NodeType, LucideIcon> = {
  text: Text,
  todo: ListTodo,
  event: CalendarClock,
  shopping: ShoppingCart,
};
