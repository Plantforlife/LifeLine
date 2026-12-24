/** 节点类型：文字（默认，多行 Markdown）、待办、日程、购物 */
export type NodeType = 'text' | 'todo' | 'event' | 'shopping';
/** 只有待办和购物有勾选框：没完成 / 完成 */
export type Status = 'todo' | 'done';
/** 节点在主干的哪一侧 */
export type Side = 'below' | 'above';

export type RepeatFreq = 'daily' | 'weekly' | 'monthly' | 'yearly';

export interface RepeatRule {
  freq: RepeatFreq;
  /** 每 N 天 / 周 / 月 / 年 */
  interval: number;
  /** 每周重复时是周几（0 = 周日）；不填就用锚点那天 */
  weekdays?: number[];
  /** 规则从哪天算起（YYYY-MM-DD） */
  anchor: string;
}

/** 重复事项完成后，子项要不要带到下一次 */
export type ChildrenChoice = 'ask' | 'carry' | 'skip';

export interface NodeLink {
  url: string;
  title: string;
}

/** 旧版（0.3）的附件：界面上不再显示，数据和文件都保留 */
export interface Attachment {
  id: string;
  name: string;
  /** 相对附件文件夹的路径 */
  path: string;
  size: number;
  kind: 'image' | 'file';
}

/** 0 = 没有优先级，1–3 对应 ! / !! / !!! */
export type Priority = 0 | 1 | 2 | 3;

/** 七彩色 */
export type ColorKey = 'red' | 'orange' | 'yellow' | 'green' | 'cyan' | 'blue' | 'purple';

/** 数据版本：读到旧版本的节点时迁移（见 persist/repo.ts 的 normalize） */
export const SCHEMA = 2;

export interface LNode {
  id: string;
  /**
   * 正文。文字：整段 Markdown；待办、日程、购物：一行（1.1.0 以前写的待办可以有好几行、日程有两行，
   * 第一行是标题，其余的小字显示）。
   */
  title: string;
  /** 备注，可以有好几行。所有类型都有：卡片上是正文下面的小字 */
  note: string;
  type: NodeType;
  status: Status;
  /** YYYY-MM-DD；null = 未定，放在未定里 */
  date: string | null;
  /** HH:mm（待办、日程） */
  time: string | null;
  parentId: string | null;
  /** 列的排序值，只对根节点有意义；子项跟着根节点走 */
  col: number;
  /** 只对根节点有意义 */
  side: Side;
  /** 同一叠（根节点）或同一父节点下（子项）的排序值，从主干往外递增 */
  order: number;
  collapsed: boolean;
  /** 重复（待办） */
  repeat: RepeatRule | null;
  /** 同一串重复事项共用 */
  seriesId: string | null;
  repeatChildren: ChildrenChoice;
  /** 优先级（待办） */
  priority: Priority;
  /** 截止日期（待办），和"打算哪天做"（date）分开 */
  deadline: string | null;
  /** 地点（日程） */
  location: string;
  /** 购物：单价（元）、数量 */
  price: number | null;
  qty: number | null;
  /** 所有类型都有：链接、标签、颜色 */
  links: NodeLink[];
  tags: string[];
  color: ColorKey | null;
  createdAt: number;
  updatedAt: number;
  completedAt: number | null;
  /** 数据版本 */
  v: number;
  // ── 0.3 留下来的字段：界面上不再用，读到时保留原样，不删用户的数据 ──
  /** 旧的提醒提前量（分钟）。现在改成「到时刻发通知」，这个字段不再起作用 */
  reminders: number[];
  attachments: Attachment[];
  store: string;
  estimate: number | null;
}

export type NodeMap = Record<string, LNode>;

/** 一次修改：before 为 null 表示新建，after 为 null 表示删除 */
export interface Change {
  id: string;
  before: LNode | null;
  after: LNode | null;
}

export const TYPE_LABEL: Record<NodeType, string> = {
  text: '文字',
  todo: '待办',
  event: '日程',
  shopping: '购物',
};

export const TYPES: NodeType[] = ['text', 'todo', 'event', 'shopping'];

export const COLOR_LABEL: Record<ColorKey, string> = {
  red: '红',
  orange: '橙',
  yellow: '黄',
  green: '绿',
  cyan: '青',
  blue: '蓝',
  purple: '紫',
};

export const COLORS: ColorKey[] = ['red', 'orange', 'yellow', 'green', 'cyan', 'blue', 'purple'];

/** 有勾选框（能完成）的类型 */
export const hasCheck = (n: Pick<LNode, 'type'>): boolean => n.type === 'todo' || n.type === 'shopping';

export const isDone = (n: LNode): boolean => n.status === 'done';

/** 还要去做的：有勾选框、还没勾。只有这种会逾期、会算进进度 */
export const isActive = (n: LNode): boolean => hasCheck(n) && n.status !== 'done';

/** 各类型支持的属性（备注、日期、颜色、标签、链接所有类型都有） */
export type AttrKey = 'time' | 'repeat' | 'priority' | 'deadline' | 'location' | 'price' | 'qty';

export const TYPE_ATTRS: Record<NodeType, AttrKey[]> = {
  text: [],
  todo: ['time', 'repeat', 'priority', 'deadline'],
  event: ['time', 'location'],
  shopping: ['price', 'qty'],
};

export const supports = (type: NodeType, attr: AttrKey): boolean => TYPE_ATTRS[type].includes(attr);

/** 正文的第一行（标题） */
export const firstLine = (title: string): string => {
  const i = title.indexOf('\n');
  return i < 0 ? title : title.slice(0, i);
};

/** 一行 Markdown 去掉记号只留字：「- [ ] 买菜」→「买菜」、「**重要**」→「重要」、「[标题](网址)」→「标题」 */
export function plain(line: string): string {
  return line
    .replace(/^\s*(?:#{1,6}\s+|>\s?|[-*+]\s+(?:\[[ xX]\]\s+)?|\d+[.)]\s+)/, '')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\*\*|__|~~|`/g, '')
    .trim();
}

/** 只写一行标题的地方用。文字节点的正文是 Markdown，记号去掉只留字；别的类型写什么显示什么 */
export function titleText(n: Pick<LNode, 'type' | 'title'>): string {
  const line = firstLine(n.title);
  return n.type === 'text' ? plain(line).replace(/\*(\S(?:[^*]*\S)?)\*/g, '$1') || line : line;
}

/** 正文第一行以后的部分 */
export const restLines = (title: string): string => {
  const i = title.indexOf('\n');
  return i < 0 ? '' : title.slice(i + 1);
};
