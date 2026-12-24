import { CalendarClock, Clock, Flag, Link2, ListTodo, MapPin, NotebookPen, Repeat, ShoppingCart, Tag, Text, type LucideIcon } from 'lucide-react';
import type { DetailKind } from '../lib/search';
import type { NodeType } from '../model/types';

/** 类型图标：选类型时用；卡片上只有日程和购物显示图标（待办有勾选框，文字什么都不加） */
export const TYPE_ICON: Record<NodeType, LucideIcon> = {
  text: Text,
  todo: ListTodo,
  event: CalendarClock,
  shopping: ShoppingCart,
};

/** 搜索结果里，字是在哪一项里找到的。价格自己带着 ¥，优先级就是感叹号，不用图标 */
export const DETAIL_ICON: Partial<Record<DetailKind, LucideIcon>> = {
  note: NotebookPen,
  tags: Tag,
  location: MapPin,
  link: Link2,
  repeat: Repeat,
  time: Clock,
  deadline: Flag,
};
