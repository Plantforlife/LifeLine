// 手机界面自己的状态：看到哪、远近几档、开着哪一层、正在拖什么。数据还是用电脑版那个 store。

import { create } from 'zustand';
import type { Spot } from './drop';

/** 两页：时间轴；还没定日子的（见 pages.ts） */
export type Page = 'time' | 'undated';

/** 两指捏合的三档：整张卡片、只剩标题、一天一条 */
export type Level = 'full' | 'titles' | 'days';
/** 从远到近 */
export const LEVELS: Level[] = ['days', 'titles', 'full'];

/** 设置里点进去的那几页 */
export type SettingsPage = 'sync' | 'password' | 'about';

/** 从下面拉上来的那一层 */
export type Sheet =
  | { kind: 'overdue' | 'find' }
  | { kind: 'settings'; at?: SettingsPage }
  | { kind: 'attrs'; id: string };

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Dragging {
  /** null：从「＋」拖出来的新的一条 */
  id: string | null;
  /** 拖起来那一刻卡片在屏幕上的位置 */
  box: Box;
  /** 手指按在卡片横着的哪里、影子要往上浮多少 */
  gx: number;
  lift: number;
  /** 跟着一起走的子项有几个 */
  extra: number;
}

export interface UI {
  page: Page;
  /** 未定那一页画出来了没有：正要拉过来、正在收回去的时候也算 */
  side: boolean;
  level: Level;
  sheet: Sheet | null;
  /** 顶上的日历开着吗 */
  calendar: boolean;
  /** 按住一张卡片出来的菜单 */
  menu: { id: string; box: Box } | null;
  drag: Dragging | null;
  spot: Spot | null;
  /** 拖到右下角那个按钮上面了：时间轴上是移到未定，未定里是放到今天 */
  overTray: boolean;
  /** 现在看到哪：顶栏的月份、「记在…」写哪天、今天（未定里是第一栏）在上面还是下面看不见的地方 */
  at: { day: string; away: -1 | 0 | 1 };
}

export const useUI = create<UI>()(() => ({
  page: 'time',
  side: false,
  level: 'full',
  sheet: null,
  calendar: false,
  menu: null,
  drag: null,
  spot: null,
  overTray: false,
  at: { day: '', away: 0 },
}));

export const ui = useUI.getState;
export const setUI = useUI.setState;

/** 远近三档只管时间轴；未定那一页总是整张卡片 */
export const levelOf = (s: UI): Level => (s.page === 'undated' ? 'full' : s.level);
export const levelNow = (): Level => levelOf(ui());

export { reduced } from '../lib/motion';
