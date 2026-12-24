import { create } from 'zustand';
import type { Change, LNode, NodeMap, Status } from '../model/types';
import { hasCheck, titleText } from '../model/types';
import * as A from '../model/actions';
import { resolveStatus, type StatusAnswers, type StatusQuestion } from '../model/recurrence';
import { isAncestor as isAncestorOf, kids, repairTree, rootOf, shownId, siblings } from '../model/tree';
import { WHENS, whenOf } from '../model/when';
import { makeClip, outlineClip, parseOutline, pasteChanges, textNode, type Clip } from '../model/clipboard';
import { dayLabel, daysBetween, shortDate, todayKey } from '../lib/dates';
import { DOCK, dockX, readDock, uncover, type Box, type Dock } from '../lib/dock';
import { claim, readKeys, type KeyMap } from '../lib/keys';
import { reduced } from '../lib/motion';
import { markSeen } from '../lib/toured';
import { turn } from '../lib/turn';
import { readPace, readWheel, WHEEL, type Pace, type Wheel } from '../lib/roam';
import { dayAtX } from '../layout/layout';
import { lerpView, rebase, viewGap, zoomAround, type Point, type View } from '../layout/camera';
import { zoomLevel, type ZoomLevel } from '../layout/overview';
import { repo } from '../persist/repo';
import { hear, tick } from '../sync/clock';
import { layoutWith, refs } from './refs';

export type { View } from '../layout/camera';
export type ThemePref = 'system' | 'light' | 'dark';
export type Mode = 'timeline' | 'overdue';
/** 设置有哪几页 */
export type SettingsPage = 'general' | 'roam' | 'keys' | 'sync' | 'data' | 'about';

interface Entry {
  label: string;
  changes: Change[];
  /** 同一次编辑（新建 + 输入 + 快填属性）里的修改合并成一条，撤销一次就全回去 */
  group?: string;
}

export interface MenuState {
  x: number;
  y: number;
  nodeId: string | null;
  world: { x: number; y: number };
  /** 只列这个节点的链接（卡片上的链接图标，有好几个链接时） */
  links?: boolean;
  /** 点在未定的小时间轴上（world 是在它上面的坐标） */
  board?: boolean;
}

/** 浮层的锚点（画布坐标）；从未定面板打开时用，不给就贴着画布上的节点 */
export interface Anchor {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface DialogState extends StatusQuestion {
  status: Status;
  ids: string[];
  answers: StatusAnswers;
}

/** 练手的时候收起来的那些：自己的节点、撤销记录、看到哪了、未定开着的样子 */
const MINE = ['nodes', 'heights', 'undoStack', 'redoStack', 'clipboard', 'pinnedDay', 'mode', 'view', 'level', 'panelCollapsed', 'panelBig', 'panelSize'] as const;
type Mine = Pick<State, (typeof MINE)[number]>;

interface Settings {
  themePref: ThemePref;
  showProgress: boolean;
  /** 未定靠在画布的哪里 */
  dock: Dock;
  /** 未定收成一颗胶囊 */
  panelCollapsed: boolean;
  /** 没收起的时候：放大成小时间轴，还是一列清单 */
  panelBig: boolean;
  /** 小时间轴拖成了多大；没拖过的那一边是 null：宽跟着窗口走，高跟着内容走 */
  panelSize: { w: number | null; h: number | null } | null;
  /** 待办、日程到了时刻发系统通知 */
  notifyAtTime: boolean;
  /** 改过的快捷键（见 lib/keys.ts） */
  keys: KeyMap;
  /** 画布漫游：按住 W A S D 推着画布走，走多快 */
  roam: boolean;
  pace: Pace;
  /** 滚轮滚一下做什么 */
  wheel: Wheel;
}

const DEFAULTS: Settings = {
  themePref: 'dark',
  showProgress: true,
  dock: DOCK,
  panelCollapsed: false,
  panelBig: false,
  panelSize: null,
  notifyAtTime: true,
  keys: {},
  roam: true,
  pace: 'mid',
  wheel: WHEEL,
};

export interface State extends Settings {
  nodes: NodeMap;
  loaded: boolean;
  /** 数据没读出来的原因：显示在整个画布上，不让编辑 */
  loadError: string | null;
  /** 测试模式（临时数据目录） */
  testMode: boolean;
  /** 实际量到的卡片高度 */
  heights: Record<string, number>;
  /** 小时间轴滚动了几次：属性面板贴着的那张卡片挪了地方 */
  boardMoved: number;
  selection: string[];
  editingId: string | null;
  editText: string;
  /** 正在写的备注；null：这张卡片上没有备注那一行 */
  editNote: string | null;
  /** 光标先放进备注（选中按 N、双击备注、正文里按 Shift + 回车） */
  noteFirst: boolean;
  /** 正在进行的编辑会话（撤销时合并成一条） */
  editGroup: string | null;
  /** 刚新建、正在第一次编辑的节点：结束编辑时正文还是空的就不留 */
  freshId: string | null;
  /** 属性快填面板（按 ` 打开）对着哪个节点 */
  quickId: string | null;
  /** 属性面板一打开先停在哪一格（「选日期…」就停在日期）；null 是照平常 */
  quickFocus: string | null;
  /** 跳到一个还没有事的日子时，先把那一天（空的框）显示出来，双击就能加 */
  pinnedDay: string | null;
  /** 批量编辑属性的节点（选中好几个按 `）；同一次批量编辑撤销时合成一条 */
  batchIds: string[] | null;
  batchGroup: string | null;
  /** 从没有地方打字的地方（未定的清单、逾期）打开了哪个的属性；popoverAnchor：点的那一行在画布上的哪里 */
  popoverId: string | null;
  popoverAnchor: Anchor | null;
  menu: MenuState | null;
  dialog: DialogState | null;
  /** 鼠标和键盘操作速查 */
  help: boolean;
  /** 新手教程正开着 */
  touring: boolean;
  /** 教程里练手：眼前的是示例，自己的收在这里。这期间改的不存、不同步，别处改过来的直接进这里 */
  mine: Mine | null;
  /** 设置开着哪一页；null：没开 */
  settings: SettingsPage | null;
  /** 搜索框开着吗；searchText 是正在搜的字（关掉也留着，下次打开接着搜） */
  searchOpen: boolean;
  searchText: string;
  /** 每按一次 Ctrl + F 加一：搜索框已经开着时重新聚焦、全选 */
  searchSeq: number;
  /** 搜索结果里停在哪一条：画布上描一圈（在收起的父节点里就描那个父节点） */
  searchPeek: string | null;
  /** 上次从搜索跳过去的那一条：再打开搜索时停在它上面，按 ↓ 就是下一条 */
  searchLast: string | null;
  /** 刚定位到的节点：闪一下 */
  flashId: string | null;
  /** 自己的剪贴板：复制的节点连同子项 */
  clipboard: Clip | null;
  mode: Mode;
  view: View;
  /** 缩放档位。看的是缩放要停在哪，不是现在走到哪：排版在起步时就换好，不在半路上换 */
  level: ZoomLevel;
  /** 底部的提示条；action：右边带「撤销」或「重做」按钮（刚做完的那一步） */
  toast: { text: string; key: number; action?: 'undo' | 'redo' } | null;
  undoStack: Entry[];
  redoStack: Entry[];

  load(): Promise<void>;
  setLoadError(e: string | null): void;
  dispatch(label: string, changes: Change[], group?: string | null): void;
  /** 别的设备改的：直接换上，不进撤销栈，也不用再存（同步那边已经排好队存了） */
  takeRemote(changes: Change[]): void;
  /** 理顺父子、日期这类小修补：存下来、送出去，不进撤销栈 */
  mend(changes: Change[]): void;
  undo(): void;
  redo(): void;

  select(ids: string[]): void;
  toggleSelect(id: string): void;

  /** note：光标放进备注 */
  startEdit(id: string, note?: boolean): void;
  setEditText(text: string): void;
  setEditNote(text: string): void;
  /** 正在改的这张卡片上露出备注那一行，光标放进去 */
  openNote(): void;
  /** 空着的备注那一行收掉 */
  closeNote(): void;
  /** 结束编辑并保存（回车、Esc、点别处都一样，不会丢） */
  commitEdit(): void;
  /** 先把写了一半的存下来，接着还能写（手机切到后台时） */
  saveDraft(): void;
  openQuick(id: string, field?: string): void;
  closeQuick(): void;
  openBatch(ids: string[], field?: string): void;
  closeBatch(): void;

  createAt(p: A.Placement, pre?: Change[], extra?: Partial<LNode>): void;
  /** 没选中节点时按回车：在视口中间那一天新建 */
  createHere(): void;
  createSibling(id: string): void;
  createChild(id: string): void;
  addUndated(title: string): void;
  moveTo(id: string, p: A.Placement): void;
  moveManyTo(ids: string[], p: A.Placement): void;
  nestInto(ids: string[], targetId: string): void;
  /** 复制到某处（Alt + 拖）：连同子项，换新的 id */
  copyTo(ids: string[], p: A.Placement): void;
  deleteNodes(ids: string[], label?: string): void;
  toggleDone(ids: string[]): void;
  setStatus(ids: string[], status: Status, answers?: StatusAnswers): void;
  answerDialog(answers: StatusAnswers): void;
  cancelDialog(): void;
  setHelp(v: boolean): void;
  /** 打开设置、换到这一页；不说哪一页就是上次那页 */
  openSettings(page?: SettingsPage): void;
  closeSettings(): void;
  /** 换成示例，开始练手 */
  startTour(sample: LNode[]): void;
  /** 练完了、不练了：换回自己的，示例丢掉。以后打开不再出来 */
  putBack(): void;
  /** 教程那一层收掉 */
  endTour(): void;
  openSearch(): void;
  closeSearch(): void;
  setSearchText(t: string): void;
  /** 搜索结果停在哪一条；返回画布上看得见的那个节点（收起的就是父节点） */
  setSearchPeek(id: string | null): string | null;
  indent(id: string): void;
  outdent(id: string): void;
  setCollapsed(id: string, collapsed: boolean): void;
  /** 一起折叠、展开好几个（没有子项的跳过），合成一次 */
  foldMany(ids: string[], collapsed: boolean): void;
  updateNode(id: string, patch: Partial<LNode>, label: string, group?: string | null): void;
  updateMany(ids: string[], patch: Partial<LNode>, label: string): void;
  /** 每个节点各算各的修改（返回 null 就不改），合成一次 */
  updateEach(ids: string[], patch: (n: LNode) => Partial<LNode> | null, label: string, group?: string | null): void;
  /** 一起改日期（批量编辑用）：不清空选中 */
  setDates(ids: string[], date: string, group?: string | null): void;
  changeDate(id: string, date: string, group?: string | null): void;
  moveToDate(ids: string[], date: string): void;
  /** 把选中的各自提前 / 推后几天（Alt + ← →） */
  shiftDays(ids: string[], delta: number): void;
  /** 移到未定（拖进未定面板） */
  undateMany(ids: string[]): void;
  /** 放进没定日子的某一栏（没想好、最近……） */
  setWhen(ids: string[], when: number, group?: string | null): void;
  importNodes(list: LNode[]): number;

  copySelection(): Clip | null;
  cutSelection(): Clip | null;
  /** 粘贴：text 是系统剪贴板里的文字；和自己复制的一样就粘贴节点，否则把文字变成一个文字节点 */
  paste(text: string | null, at?: A.Placement): void;

  openPopover(id: string, anchor?: Anchor | null, field?: string): void;
  closePopover(): void;
  openMenu(m: MenuState): void;
  closeMenu(): void;
  setMode(m: Mode): void;

  /** 直接设视图（拖动平移用），会停掉正在进行的平滑动画 */
  setView(v: Partial<View>): void;
  /** 平移视图又不打断动画（窗口大小变了、拖动时自动滚动） */
  shiftView(dx: number, dy: number): void;
  /** 换了一种排版，世界坐标整体挪了这么多：视图和正在走的动画一起换算过去，屏幕上看不出来 */
  rebaseView(dx: number, dy: number): void;
  /** 视图动画要停在哪（没在动就是现在） */
  viewTarget(): View;
  /** 滚轮平移：平滑跟过去 */
  scrollBy(dx: number, dy: number, smooth?: boolean): void;
  /** 滚轮缩放：平滑跟过去 */
  zoomBy(sx: number, sy: number, factor: number): void;
  /** 视图动画过去（回到今天、定位等） */
  animateTo(v: View, ms?: number): void;
  zoomAt(sx: number, sy: number, factor: number): void;
  resetZoom(): void;
  goToday(): void;
  ensureVisible(id: string): void;
  /** 把节点放到视口中间（top：视口上面被挡住的高度，放到下面剩下那块的中间；ms 为 0 直接过去） */
  centerOn(id: string, ms?: number, top?: number): void;
  /** 定位到节点：收起的父节点先展开，概览里先放大，切回时间轴，选中它，滑过去闪一下 */
  locate(id: string): void;
  /** 放大到 100% 并把这一天放到视口中间（概览里点柱子用，at 是点的地方） */
  focusDay(date: string, at?: Point | null): void;
  /** 跳到某天：那天没有事就跳到最近有事的一天 */
  jumpTo(date: string): void;

  setHeights(m: Map<string, number>): void;
  setThemePref(p: ThemePref): void;
  setShowProgress(v: boolean): void;
  setPanelCollapsed(v: boolean): void;
  setPanelBig(v: boolean): void;
  setPanelSize(size: Settings['panelSize']): void;
  setDock(at: Dock): void;
  /** 打开未定的小时间轴（要在上面改东西） */
  showBoard(): void;
  setNotifyAtTime(v: boolean): void;
  setKeys(keys: KeyMap): void;
  setRoam(on: boolean): void;
  setPace(pace: Pace): void;
  setWheel(wheel: Wheel): void;
  showToast(text: string, action?: 'undo' | 'redo'): void;
}

const SETTINGS_KEY = 'lifeline.settings';
const MIN_ZOOM = 0.3;
const MAX_ZOOM = 2;
/** 滚轮平滑跟随的快慢（毫秒）：两级各这么久，滚一格大约 0.2 秒走完九成 */
const FOLLOW_MS = 36;

function loadSettings(): Settings {
  try {
    const s = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}');
    return {
      themePref: s.themePref === 'light' || s.themePref === 'system' ? s.themePref : 'dark',
      showProgress: s.showProgress !== false,
      dock: readDock(s.dock),
      panelCollapsed: s.panelCollapsed === true,
      // 从还没有小时间轴的版本升上来、面板一直开着的：直接给他看放大的样子
      panelBig: typeof s.panelBig === 'boolean' ? s.panelBig : s.panelCollapsed === false,
      panelSize: s.panelSize ? { w: s.panelSize.w > 0 ? s.panelSize.w : null, h: s.panelSize.h > 0 ? s.panelSize.h : null } : null,
      notifyAtTime: s.notifyAtTime !== false,
      keys: readKeys(s.keys),
      roam: s.roam !== false,
      pace: readPace(s.pace),
      wheel: readWheel(s.wheel),
    };
  } catch {
    return DEFAULTS;
  }
}

function saveSettings(s: Settings) {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(s));
  } catch {
    /* 存不下就算了，设置不重要 */
  }
}

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));
const md = (k: string) => shortDate(k, todayKey());
/** 正文、备注末尾多出来的空白不存 */
const tidy = (s: string) => s.replace(/\s+$/, '');
const clampZoom = (z: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z));

/** 把后来的修改合进同一条撤销记录：同一个节点只留最早的 before 和最新的 after；先建后删的直接抵消 */
export function composeChanges(a: Change[], b: Change[]): Change[] {
  const out = a.map((c) => ({ ...c }));
  for (const c of b) {
    const i = out.findIndex((x) => x.id === c.id);
    if (i < 0) out.push({ ...c });
    else out[i] = { ...out[i], after: c.after };
  }
  return out.filter((c) => c.before !== null || c.after !== null);
}

// 读写按顺序排队，避免后一次修改先落盘
let chain: Promise<unknown> = Promise.resolve();

/** 等排队中的保存都写完（关窗口前用） */
export const flushSaves = async (): Promise<void> => void (await chain);

/** 排在前面的保存后面做一件事（同步读写数据库用）。做砸了只告诉叫它的人，不挡住后面的 */
export function queued<T>(job: () => Promise<T>): Promise<T> {
  const done = chain.then(job);
  chain = done.catch(() => {});
  return done;
}

/** 还没写完的保存。网页说关就关时，先记到别处（web/live.ts） */
const saving = new Set<{ changes: Change[]; ts: number }>();
export const unsaved = (): { changes: Change[]; ts: number }[] => [...saving];

/** 自己的节点：教程里练手的时候，眼前的是示例，不算 */
export const ownNodes = (s: State = useStore.getState()): NodeMap => (s.mine ?? s).nodes;

const afterLayout = (fn: () => void) => requestAnimationFrame(() => requestAnimationFrame(fn));

const ELSEWHERE = '这一步改的东西，后来在别的设备上又改过了';

let groupSeq = 0;
const newGroup = (id: string) => `edit:${id}:${++groupSeq}`;

export const useStore = create<State>()((set, get) => {
  const persist = (changes: Change[]) => {
    const ts = tick();
    const job = { changes, ts };
    saving.add(job);
    queued(() => repo.apply(changes, ts).finally(() => saving.delete(job))).catch((e) => get().showToast('保存失败：' + msg(e)));
    refs.edited?.(changes);
  };
  /** 自己动手改的。练手时改的是示例：不存，也不送出去 */
  const record = (changes: Change[]) => {
    if (!get().mine) persist(changes);
  };
  /** 不是在眼前改的（同步来的、理顺父子）：练手时改收起来的那一份。改了返回 true */
  const aside = (changes: Change[]): boolean => {
    const { mine } = get();
    if (mine) set({ mine: { ...mine, nodes: A.applyChanges(mine.nodes, changes) } });
    return !!mine;
  };

  /** 正文、备注变了才存；两样一起改的算一次 */
  const saveText = (n: LNode, title: string, note: string, group: string | null) => {
    const patch: Partial<LNode> = { ...(title !== n.title && { title }), ...(note !== n.note && { note }) };
    get().dispatch('title' in patch ? '改正文' : '改备注', A.updateChanges(get().nodes, n.id, patch), group);
  };

  const withExpand = (parentId: string | null): Change[] => {
    if (!parentId) return [];
    const p = get().nodes[parentId];
    return p?.collapsed ? A.updateChanges(get().nodes, parentId, { collapsed: false }) : [];
  };

  const save = () => {
    // 练手时未定开着的样子是教程摆的，不记
    const s = { ...get(), ...get().mine };
    saveSettings(Object.fromEntries((Object.keys(DEFAULTS) as (keyof Settings)[]).map((k) => [k, s[k]])) as unknown as Settings);
  };
  /** 什么都没打开、没选中，停在时间轴 */
  const clean = (): Partial<State> => ({
    mode: 'timeline',
    selection: [],
    editingId: null,
    editText: '',
    editNote: null,
    noteFirst: false,
    editGroup: null,
    freshId: null,
    quickId: null,
    quickFocus: null,
    batchIds: null,
    batchGroup: null,
    popoverId: null,
    popoverAnchor: null,
    menu: null,
    dialog: null,
    help: false,
    settings: null,
    searchOpen: false,
    searchPeek: null,
    flashId: null,
    toast: null,
  });
  /** 练手时来的正经提示（没存上、没备份成）：示例盖着看不见，换回自己的以后再说 */
  let later: string | null = null;
  /** 开始练手的时候画布多宽 */
  let room = 0;
  /** 上次看的是设置的哪一页 */
  let page: SettingsPage = 'general';

  /** 要去别处了：正在打字的地方先失去焦点，等于点了别处，写了一半的先保存好。except：在这里面打字的不用管 */
  const putDown = (except: string) => {
    const el = document.activeElement as HTMLElement | null;
    if (el && el !== document.body && !el.closest(except)) el.blur();
    const s = get();
    if (s.editingId) s.commitEdit();
    if (s.quickId) s.closeQuick();
    if (s.batchIds) s.closeBatch();
  };

  // ── 视图动画：滚轮平滑跟随（follow），跳转用缓动（ease） ──
  let follow: { raf: number; target: View; mid: View; last: number } | null = null;
  let ease: { raf: number; from: View; to: View; t0: number; ms: number } | null = null;
  /** 马上要放大到多少、从哪里放大（null 是视口中间）：等排版换好才知道到底停在哪（概览里点一天） */
  let pending: { zoom: number; at: Point | null } | null = null;
  const stopAnims = () => {
    pending = null;
    if (follow) cancelAnimationFrame(follow.raf);
    if (ease) cancelAnimationFrame(ease.raf);
    follow = null;
    ease = null;
  };
  const stepFollow = (now: number) => {
    const f = follow;
    if (!f) return;
    const dt = Math.min(64, Math.max(1, now - f.last));
    f.last = now;
    // 中间的点追终点，画面再追中间的点：速度是慢慢加上去的，滚轮一格接一格也不会一顿一顿
    const k = 1 - Math.exp(-dt / FOLLOW_MS);
    f.mid = lerpView(f.mid, f.target, k);
    const v = lerpView(get().view, f.mid, k);
    const done = viewGap(v, f.target, refs.viewport.w, refs.viewport.h) < 0.3;
    set({ view: done ? { ...f.target } : v });
    if (done) {
      follow = null;
      return;
    }
    f.raf = requestAnimationFrame(stepFollow);
  };
  const startFollow = () => {
    if (ease) {
      cancelAnimationFrame(ease.raf);
      ease = null;
    }
    pending = null;
    if (!follow) follow = { raf: 0, target: { ...get().view }, mid: { ...get().view }, last: performance.now() };
    if (!follow.raf) {
      follow.last = performance.now();
      follow.raf = requestAnimationFrame(stepFollow);
    }
    return follow;
  };
  const stepEase = (now: number) => {
    const e = ease;
    if (!e) return;
    const p = Math.min(1, (now - e.t0) / e.ms);
    set({ view: p >= 1 ? { ...e.to } : lerpView(e.from, e.to, 1 - Math.pow(1 - p, 3)) });
    if (p >= 1) {
      ease = null;
      return;
    }
    e.raf = requestAnimationFrame(stepEase);
  };
  /** 视图动画要停在哪（没在动就是现在） */
  const aim = (): View => {
    const v = ease?.to ?? follow?.target ?? get().view;
    return pending ? zoomAround(v, pending.at ?? { x: refs.viewport.w / 2, y: refs.viewport.h / 2 }, pending.zoom) : v;
  };
  /** 打开的未定会盖住这一块（画布坐标）的话，挪多少才露出来 */
  const clear = (box: Box) => {
    const cover = refs.cover?.();
    return cover ? uncover(box, cover, refs.viewport) : { dx: 0, dy: 0 };
  };
  /** 要停的比例变了：看看要不要换档。at 是换档时屏幕上不动的那一点 */
  const syncLevel = (at: typeof refs.zoomPoint) => {
    const level = zoomLevel(aim().zoom, get().level);
    if (level === get().level) return;
    refs.zoomPoint = at;
    set({ level });
  };

  /** 视口中间那一天（中间是两天之间的空隙就取近的那天）；画布上一天都没有就是今天 */
  const centerDate = (): string => {
    const { w } = refs.viewport;
    const { panX, zoom } = get().view;
    const d = refs.layout && w ? dayAtX(refs.layout, (w / 2 - panX) / zoom) : null;
    return d?.date ?? todayKey();
  };

  /** 定位到以后闪一下 */
  const flash = (id: string, delay = 0) =>
    setTimeout(() => {
      set({ flashId: id });
      setTimeout(() => get().flashId === id && set({ flashId: null }), 900);
    }, delay);

  /** 撤销、重做以后：改到的地方都在视口外面，就滑过去闪一下，不然不知道改了什么；有一处看得见就不动 */
  const reveal = (changes: Change[]) =>
    afterLayout(() => {
      const lay = refs.layout;
      const { w, h } = refs.viewport;
      if (!lay || !w) return;
      const { panX, panY, zoom } = get().view;
      let first: string | null = null;
      for (const c of changes) {
        const id = shownId(get().nodes, c.id);
        // 改到的在未定的小时间轴上：滚到那里就行，大时间轴不动
        if (c.after && refs.board?.layout.boxes.has(id)) {
          refs.board.show(id);
          flash(id);
          return;
        }
        const b = c.after ? lay.boxes.get(id) : undefined;
        if (!b) continue;
        const x = b.x * zoom + panX;
        const y = b.y * zoom + panY;
        if (x + b.w * zoom > 0 && x < w && y + b.h * zoom > 0 && y < h) return;
        first ??= b.id;
      }
      if (!first) return;
      get().centerOn(first);
      flash(first, reduced() ? 0 : 240);
    });

  /** 撤销、重做把删掉的节点带回来时，选中它们（最上层的） */
  const broughtBack = (changes: Change[]): string[] | null => {
    const back = changes.filter((c) => !c.before && c.after);
    if (!back.length) return null;
    const ids = new Set(back.map((c) => c.id));
    return back.filter((c) => !c.after!.parentId || !ids.has(c.after!.parentId)).map((c) => c.id);
  };

  /** 逾期画布停在哪：放得下就整个居中，放不下就靠右（最近的几天）。未定靠着左边、右边的话，那一边少一截 */
  const overdueHome = (): View | null => {
    const days = refs.layout?.days ?? [];
    const { w, h } = refs.viewport;
    if (!days.length || !w) return null;
    const { zoom } = aim();
    const a = days[0].x * zoom;
    const b = (days[days.length - 1].x + days[days.length - 1].w) * zoom;
    const m = 48;
    const [c, side] = [refs.cover?.(), dockX(get().dock)];
    const left = c && side === 0 ? c.x + c.w + 16 : m;
    const right = w - (c && side === 1 ? w - c.x + 16 : m);
    const middle = b - a <= right - left ? Math.max(left - a, Math.min(w / 2 - (a + b) / 2, right - b)) : right - b;
    return { zoom, panX: middle, panY: h / 2 };
  };
  /** 去逾期画布之前时间轴停在哪（看一眼再回来还在原处） */
  let timelineView: { view: View; today: string; w: number; h: number } | null = null;
  /** 点了页签，正等着换过去 */
  let turning = false;

  /** 「今天」是停在哪：今天在正中间；逾期画布里是最近的几天 */
  const home = (): View | null => {
    const lay = refs.layout;
    const { w, h } = refs.viewport;
    if (!lay || !w) return null;
    const late = get().mode === 'overdue' ? overdueHome() : null;
    if (late) return late;
    const day = lay.days.find((d) => d.isToday) ?? lay.days[lay.days.length - 1];
    const { zoom } = aim();
    return { zoom, panX: w / 2 - (day ? (day.x + day.w / 2) * zoom : 0), panY: h / 2 };
  };

  /** 粘贴到哪：选中了节点就排在它后面（同级）；没选就放在视口中间那一天的最前面 */
  const pasteTarget = (): { placement: A.Placement; pre: Change[] } | null => {
    const s = get();
    if (s.mode !== 'timeline') return null;
    const anchor = [...s.selection].reverse().find((id) => s.nodes[id]);
    if (anchor) return A.siblingPlacement(s.nodes, anchor);
    return { placement: A.frontPlacement(s.nodes, centerDate()), pre: [] };
  };

  return {
    nodes: {},
    loaded: false,
    loadError: null,
    testMode: false,
    heights: {},
    boardMoved: 0,
    selection: [],
    editingId: null,
    editText: '',
    editNote: null,
    noteFirst: false,
    editGroup: null,
    freshId: null,
    quickId: null,
    quickFocus: null,
    pinnedDay: null,
    batchIds: null,
    batchGroup: null,
    popoverId: null,
    popoverAnchor: null,
    menu: null,
    dialog: null,
    help: false,
    touring: false,
    mine: null,
    settings: null,
    searchOpen: false,
    searchText: '',
    searchSeq: 0,
    searchPeek: null,
    searchLast: null,
    flashId: null,
    clipboard: null,
    mode: 'timeline',
    view: { panX: 0, panY: 0, zoom: 1 },
    level: 'full',
    ...loadSettings(),
    toast: null,
    undoStack: [],
    redoStack: [],

    async load() {
      try {
        const { nodes: raw, skipped, migrated } = await repo.load();
        // 接着上次的往后记时间：电脑的钟往回拨过，新改的也还是算后改的
        if (repo.sync) hear((await repo.sync.pos()).clock);
        const { nodes: list, fixed } = repairTree(raw);
        set({ nodes: Object.fromEntries(list.map((x) => [x.id, x])), loaded: true, loadError: null });
        repo
          .status()
          .then((st) => set({ testMode: st.testMode }))
          .catch(() => {});
        const notes: string[] = [];
        if (migrated.length) {
          // 换数据格式：先单独备份一份（这一版只备份一次），再把迁移后的样子存回去
          try {
            const path = await repo.backupBefore('0.4');
            if (path) notes.push(`数据格式升级了，升级前的数据另存在 ${path}`);
          } catch (e) {
            notes.push('升级前备份失败：' + msg(e));
          }
          persist(migrated);
        }
        if (fixed.length) {
          // 修好的直接存回去，不进撤销栈
          const before = new Map(raw.map((x) => [x.id, x]));
          persist(fixed.map((x) => ({ id: x.id, before: before.get(x.id) ?? null, after: x })));
        }
        if (skipped) notes.push(`${skipped} 条数据读不出来，已跳过`);
        if (fixed.length) notes.push(`${fixed.length} 个节点的父子关系乱了，已改成独立的节点`);
        if (notes.length) get().showToast(notes.join('；'));
      } catch (e) {
        set({ loaded: false, loadError: msg(e) });
      }
    },

    setLoadError(e) {
      set({ loadError: e });
    },

    dispatch(label, changes, group) {
      if (!changes.length) return;
      // 又有了新的改动：提示条上的「撤销」「重做」已经不是对着它了，收掉
      if (get().toast?.action) set({ toast: null });
      set((s) => {
        const last = s.undoStack[s.undoStack.length - 1];
        // 同一次编辑里的修改合成一条：新建的还叫「新建」，否则叫「编辑」；合到最后什么都没变（建了又删）就整条去掉
        let undoStack: Entry[];
        if (group && last && last.group === group) {
          const merged = composeChanges(last.changes, changes);
          undoStack = merged.length
            ? [...s.undoStack.slice(0, -1), { ...last, label: last.label === '新建' || last.label === label ? last.label : '编辑', changes: merged }]
            : s.undoStack.slice(0, -1);
        } else {
          undoStack = [...s.undoStack, { label, changes, group: group ?? undefined }].slice(-300);
        }
        return { nodes: A.applyChanges(s.nodes, changes), undoStack, redoStack: [] };
      });
      record(changes);
    },

    takeRemote(changes) {
      if (!changes.length || aside(changes)) return;
      const s = get();
      let nodes = A.applyChanges(s.nodes, changes);
      const id = s.editingId ?? s.quickId;
      const was = id ? s.nodes[id] : undefined;
      /** 正在改正文、备注，写过字了，还没存 */
      const typed = !!was && s.editingId === id && s.editText !== was.title;
      const noted = !!was && s.editingId === id && s.editNote !== null && s.editNote !== was.note;
      // 正在写的这一条在别处被删了：写了一半的字不能跟着没，留下它
      const keep: Change[] = was && (typed || noted) && !nodes[was.id] ? [{ id: was.id, before: null, after: { ...was, updatedAt: Date.now() } }] : [];
      nodes = A.applyChanges(nodes, keep);
      const has = (id: string | null) => (id && nodes[id] ? id : null);
      const next: Partial<State> = {
        nodes,
        selection: s.selection.every((id) => nodes[id]) ? s.selection : s.selection.filter((id) => nodes[id]),
        popoverId: has(s.popoverId),
        searchPeek: has(s.searchPeek),
        menu: s.menu?.nodeId && !nodes[s.menu.nodeId] ? null : s.menu,
        dialog: s.dialog?.ids.every((id) => nodes[id]) ? s.dialog : null,
      };
      if (s.batchIds && !s.batchIds.every((id) => nodes[id])) Object.assign(next, { batchIds: null, batchGroup: null });
      const now = was && nodes[was.id];
      // 自己还没动过的：换成新的
      if (now && s.editingId === id && !typed) next.editText = now.title;
      if (now && s.editingId === id && !noted) next.editNote = s.editNote === null ? now.note || null : now.note;
      if (was && !now) Object.assign(next, { editingId: null, quickId: null, editGroup: null, freshId: null });
      refs.remote = true;
      set(next);
      refs.remote = false;
      if (keep.length) persist(keep);
    },

    mend(changes) {
      if (!changes.length) return;
      if (!aside(changes)) {
        refs.remote = true;
        set((s) => ({ nodes: A.applyChanges(s.nodes, changes) }));
        refs.remote = false;
      }
      persist(changes);
    },

    undo() {
      if (get().editingId) get().commitEdit();
      if (get().quickId) get().closeQuick();
      const s = get();
      const e = s.undoStack[s.undoStack.length - 1];
      if (!e) return;
      const inv = A.rebase(s.nodes, A.invert(e.changes));
      if (!inv.length) {
        set({ undoStack: s.undoStack.slice(0, -1) });
        get().showToast(ELSEWHERE);
        return;
      }
      const nodes = A.applyChanges(s.nodes, inv);
      set({
        nodes,
        undoStack: s.undoStack.slice(0, -1),
        redoStack: [...s.redoStack, e],
        selection: broughtBack(inv) ?? s.selection.filter((id) => nodes[id]),
        popoverId: s.popoverId && nodes[s.popoverId] ? s.popoverId : null,
        editingId: null,
        editGroup: null,
      });
      record(inv);
      reveal(inv);
      get().showToast(`已撤销：${e.label}`, 'redo');
    },

    redo() {
      if (get().editingId) get().commitEdit();
      const s = get();
      const e = s.redoStack[s.redoStack.length - 1];
      if (!e) return;
      const again = A.rebase(s.nodes, e.changes);
      if (!again.length) {
        set({ redoStack: s.redoStack.slice(0, -1) });
        get().showToast(ELSEWHERE);
        return;
      }
      const nodes = A.applyChanges(s.nodes, again);
      set({
        nodes,
        redoStack: s.redoStack.slice(0, -1),
        undoStack: [...s.undoStack, { ...e, group: undefined }],
        selection: broughtBack(again) ?? s.selection.filter((id) => nodes[id]),
        popoverId: s.popoverId && nodes[s.popoverId] ? s.popoverId : null,
        editingId: null,
        editGroup: null,
      });
      record(again);
      reveal(again);
      get().showToast(`已重做：${e.label}`, 'undo');
    },

    select(ids) {
      refs.navFrom = null;
      set({ selection: ids });
    },

    toggleSelect(id) {
      set((s) => ({
        selection: s.selection.includes(id) ? s.selection.filter((x) => x !== id) : [...s.selection, id],
      }));
    },

    startEdit(id, note = false) {
      get().closeBatch();
      const s = get();
      const n = s.nodes[id];
      if (!n || s.mode !== 'timeline') return;
      if (n.date === null) get().showBoard();
      if (s.editingId === id) return void (note && get().openNote());
      if (s.editingId) get().commitEdit();
      const group = get().editGroup && get().quickId === id ? get().editGroup : newGroup(id);
      set({ editingId: id, editText: n.title, editNote: n.note || note ? n.note : null, noteFirst: note, editGroup: group, selection: [id], popoverId: null, menu: null });
      afterLayout(() => get().ensureVisible(id));
    },

    setEditText(text) {
      set({ editText: text });
    },

    setEditNote(text) {
      set({ editNote: text });
    },

    openNote() {
      const { editingId, editNote, nodes } = get();
      if (editingId && nodes[editingId]) set({ editNote: editNote ?? nodes[editingId].note, noteFirst: true });
    },

    closeNote() {
      if (get().editNote?.trim() === '') set({ editNote: null, noteFirst: false });
    },

    commitEdit() {
      const s = get();
      const id = s.editingId;
      if (!id) return;
      const n = s.nodes[id];
      // 回车、Esc、点别处都保存；刚新建的节点正文、备注还是空的就不留（连同这次新建一起撤掉，不进撤销栈）
      const title = tidy(s.editText);
      const blankNew = s.freshId === id && !title.trim() && !(s.editNote ?? '').trim();
      set({ editingId: null, editNote: null, noteFirst: false, freshId: null, editGroup: s.quickId === id && !blankNew ? s.editGroup : null });
      if (!n) return;
      if (blankNew) {
        if (s.quickId === id) set({ quickId: null });
        get().dispatch('新建', A.deleteChanges(get().nodes, [id]), s.editGroup);
        set((x) => ({ selection: x.selection.filter((sid) => sid !== id) }));
        return;
      }
      saveText(n, title, s.editNote === null ? n.note : tidy(s.editNote), s.editGroup);
    },

    saveDraft() {
      const { editingId: id, editText, editNote, editGroup, nodes } = get();
      const n = id ? nodes[id] : undefined;
      if (n) saveText(n, tidy(editText).trim() ? tidy(editText) : n.title, editNote === null ? n.note : tidy(editNote), editGroup);
    },

    openQuick(id, field) {
      get().closeBatch();
      const s = get();
      if (!s.nodes[id] || s.mode !== 'timeline') return;
      if (s.editingId !== id) get().startEdit(id);
      // 快填里也有备注：写了一半的先存好，两边对得上
      else if (s.editNote !== null) saveText(s.nodes[id], s.nodes[id].title, tidy(s.editNote), s.editGroup);
      set({ quickId: id, quickFocus: field ?? null });
    },

    openBatch(ids, field) {
      const s = get();
      const list = ids.filter((id) => s.nodes[id]);
      if (list.length < 2) {
        if (list[0]) get().openQuick(list[0], field);
        return;
      }
      if (s.editingId) get().commitEdit();
      if (s.quickId) get().closeQuick();
      set({ batchIds: list, batchGroup: `batch:${++groupSeq}`, selection: list, popoverId: null, menu: null, quickFocus: field ?? null });
    },

    closeBatch() {
      if (get().batchIds) set({ batchIds: null, batchGroup: null });
    },

    closeQuick() {
      const s = get();
      if (!s.quickId) return;
      set({ quickId: null, editGroup: s.editingId ? s.editGroup : null });
    },

    createAt(p, pre = [], extra = {}) {
      if (get().mode !== 'timeline') return;
      get().closeBatch();
      if (get().editingId) get().commitEdit();
      if (get().quickId) get().closeQuick();
      if (p.date === null) get().showBoard();
      const node = A.nodeAt(p, extra);
      const group = newGroup(node.id);
      // 新建的节点马上就存下来：只要不删除就一直在（不用按回车）
      get().dispatch('新建', [...pre, ...withExpand(p.parentId), ...A.createChanges(node)], group);
      set({ editingId: node.id, editText: node.title, editNote: null, noteFirst: false, editGroup: group, freshId: node.id, selection: [node.id], popoverId: null, menu: null });
      afterLayout(() => get().ensureVisible(node.id));
    },

    createHere() {
      // 概览里没有卡片，没法打字
      if (get().mode !== 'timeline' || get().level === 'overview') return;
      get().createAt(A.frontPlacement(get().nodes, centerDate()));
    },

    createSibling(id) {
      // 先保存正在编辑的正文：刚新建、还空着的节点这时会被去掉，就不能再给它建同级、子项了
      if (get().editingId) get().commitEdit();
      const n = get().nodes[id];
      if (!n) return;
      const { placement, pre } = A.siblingPlacement(get().nodes, id);
      // 新同级、新子项沿用原节点的类型和颜色
      get().createAt(placement, pre, { type: n.type, color: n.color });
    },

    createChild(id) {
      if (get().editingId) get().commitEdit();
      const n = get().nodes[id];
      if (!n) return;
      const { placement, pre } = A.childPlacement(get().nodes, id);
      get().createAt(placement, pre, { type: n.type, color: n.color });
    },

    addUndated(title) {
      const t = title.trim();
      if (!t) return;
      const node = A.undatedNode(get().nodes, t);
      get().dispatch('新建未定事项', A.createChanges(node));
    },

    moveTo(id, p) {
      const changes = A.moveChanges(get().nodes, id, p);
      if (!changes.length) return;
      get().dispatch('移动', [...withExpand(p.parentId), ...changes]);
    },

    moveManyTo(ids, p) {
      const changes = A.moveManyChanges(get().nodes, ids, p);
      if (!changes.length) return;
      get().dispatch(ids.length > 1 ? `移动 ${ids.length} 项` : '移动', [...withExpand(p.parentId), ...changes]);
    },

    copyTo(ids, p) {
      const s = get();
      const clip = makeClip(s.nodes, ids);
      if (!clip) return;
      const pre = withExpand(p.parentId);
      const changes = pasteChanges(A.applyChanges(s.nodes, pre), clip, p);
      if (!changes.length) return;
      get().dispatch(`复制 ${changes.length} 项`, [...pre, ...changes]);
      const tops = changes.filter((c) => c.after && c.after.parentId === p.parentId).map((c) => c.id);
      set({ selection: tops });
      get().showToast(`已复制 ${changes.length} 项到${p.date ? ` ${md(p.date)}` : '未定'}`, 'undo');
    },

    // 拖到另一个节点卡片上松手：放进它的子项（排在最后，折叠着的会展开）
    nestInto(ids, targetId) {
      const changes = A.nestChanges(get().nodes, ids, targetId);
      if (!changes.length) {
        get().showToast('不能放进自己或自己的子项里');
        return;
      }
      const t = get().nodes[targetId];
      get().dispatch(ids.length > 1 ? `放进子项 ${ids.length} 项` : '放进子项', changes);
      get().showToast(`已放进「${((t && titleText(t)) || '未命名').slice(0, 20)}」`, 'undo');
    },

    deleteNodes(ids, label = '删除') {
      const s = get();
      if (s.editingId && ids.includes(s.editingId)) set({ editingId: null, editGroup: null });
      if (s.quickId && ids.includes(s.quickId)) set({ quickId: null });
      const changes = A.deleteChanges(get().nodes, ids);
      if (!changes.length) return;
      // 接着按方向键从哪开始：后一个同级，没有就前一个，再没有就父节点
      const gone = new Set(changes.map((c) => c.id));
      const n = get().nodes[ids[ids.length - 1]];
      const sibs = n ? siblings(get().nodes, n) : [];
      const at = sibs.findIndex((x) => x.id === n?.id);
      const near = [...sibs.slice(at + 1), ...sibs.slice(0, Math.max(0, at)).reverse()].find((x) => !gone.has(x.id));
      get().dispatch(label, changes);
      set({ selection: [], popoverId: null, menu: null });
      refs.navFrom = near?.id ?? (n?.parentId && !gone.has(n.parentId) ? n.parentId : null);
      get().showToast(`已${label} ${changes.length} 项`, 'undo');
    },

    toggleDone(ids) {
      const checkable = ids.filter((id) => {
        const n = get().nodes[id];
        return n && hasCheck(n);
      });
      const target = A.toggleTarget(get().nodes, checkable);
      if (target) get().setStatus(checkable, target);
    },

    setStatus(ids, status, answers = {}) {
      const r = resolveStatus(get().nodes, ids, status, answers, todayKey());
      if ('question' in r) {
        set({ dialog: { ...r.question, status, ids, answers }, menu: null });
        return;
      }
      const spawned = r.changes.filter((c) => !c.before && c.after);
      get().dispatch(status === 'done' ? '完成' : '取消完成', r.changes);
      const first = spawned.find((c) => c.after && !c.after.parentId);
      if (first?.after?.date) get().showToast(`已生成下一次：${md(first.after.date)}`, 'undo');
    },

    answerDialog(answers) {
      const d = get().dialog;
      if (!d) return;
      set({ dialog: null });
      get().setStatus(d.ids, d.status, { ...d.answers, ...answers });
    },

    cancelDialog() {
      set({ dialog: null });
    },

    openSearch() {
      if (get().dialog) return;
      putDown('.search-pop');
      set({ searchOpen: true, searchSeq: get().searchSeq + 1, help: false, settings: null, menu: null, popoverId: null, popoverAnchor: null });
    },

    closeSearch() {
      if (get().searchOpen || get().searchPeek) set({ searchOpen: false, searchPeek: null });
    },

    setSearchText(t) {
      if (t !== get().searchText) set({ searchText: t, searchPeek: null });
    },

    setSearchPeek(id) {
      const nodes = get().nodes;
      const n = id ? nodes[id] : undefined;
      if (!n) {
        if (get().searchPeek) set({ searchPeek: null });
        return null;
      }
      const shown = shownId(nodes, n.id);
      if (get().searchPeek !== shown) set({ searchPeek: shown });
      return shown;
    },

    setHelp(v) {
      if (v) putDown('.settings');
      set({ help: v, menu: null });
    },

    openSettings(to = page) {
      if (get().dialog) return;
      putDown('.settings');
      page = to;
      set({ settings: to, help: false, menu: null, popoverId: null, popoverAnchor: null });
      get().closeSearch();
    },

    closeSettings() {
      if (get().settings) set({ settings: null });
    },

    startTour(sample) {
      // 已经在练手（网页上练到一半要重新登录）：示例从头来，收着的那份不动
      const again = !!get().mine;
      // 写了一半的先存好：换过去以后就不是自己的了
      if (!again) putDown('.none');
      stopAnims();
      const s = get();
      if (!again && s.toast && !s.toast.action) later = s.toast.text;
      set({
        ...clean(),
        touring: true,
        mine: s.mine ?? (Object.fromEntries(MINE.map((k) => [k, s[k]])) as unknown as Mine),
        nodes: Object.fromEntries(sample.map((n) => [n.id, n])),
        heights: {},
        undoStack: [],
        redoStack: [],
        clipboard: null,
        pinnedDay: null,
        view: { panX: 0, panY: 0, zoom: 1 },
        level: 'full',
        // 教到它的时候再打开
        panelCollapsed: true,
        panelBig: false,
        panelSize: null,
      });
      if (!again) room = refs.viewport.w;
    },

    putBack() {
      const { mine } = get();
      if (!mine) return;
      stopAnims();
      // 练手的时候窗口变过大小：原来在中间的还在中间
      const { view } = mine;
      set({ ...clean(), ...mine, mine: null, view: view.panY ? { ...view, panX: view.panX + (refs.viewport.w - room) / 2 } : view });
      markSeen();
      if (later) get().showToast(later);
      later = null;
    },

    endTour() {
      get().putBack();
      set({ touring: false });
    },

    // 编辑正文时也能缩进、升级：算在同一次编辑里，撤销一次就全回去
    indent(id) {
      const s = get();
      s.dispatch('缩进', A.indentChanges(s.nodes, id), s.editingId === id ? s.editGroup : null);
    },

    outdent(id) {
      const s = get();
      s.dispatch('升级', A.outdentChanges(s.nodes, id), s.editingId === id ? s.editGroup : null);
    },

    setCollapsed(id, collapsed) {
      get().foldMany([id], collapsed);
    },

    foldMany(ids, collapsed) {
      const s = get();
      const list = ids.filter((id) => s.nodes[id] && s.nodes[id].collapsed !== collapsed && kids(s.nodes, id).length);
      if (!list.length) return;
      s.dispatch(collapsed ? '折叠' : '展开', list.flatMap((id) => A.updateChanges(s.nodes, id, { collapsed })));
      // 选中的子项被收进去了：改成选中收起的那个，不然按 Delete 会删掉看不见的
      if (collapsed) set((x) => ({ selection: [...new Set(x.selection.map((id) => shownId(x.nodes, id)))] }));
    },

    updateNode(id, patch, label, group) {
      get().dispatch(label, A.updateChanges(get().nodes, id, patch), group);
    },

    updateEach(ids, patch, label, group) {
      const nodes = get().nodes;
      get().dispatch(
        label,
        ids.flatMap((id) => {
          const n = nodes[id];
          const p = n ? patch(n) : null;
          return p ? A.updateChanges(nodes, id, p) : [];
        }),
        group,
      );
    },

    setDates(ids, date, group) {
      get().dispatch(ids.length > 1 ? `批量编辑 ${ids.length} 项` : '改日期', A.datesChanges(get().nodes, ids, date), group);
    },

    updateMany(ids, patch, label) {
      const nodes = get().nodes;
      get().dispatch(
        label,
        ids.flatMap((id) => A.updateChanges(nodes, id, patch)),
      );
    },

    changeDate(id, date, group) {
      const wasUndated = get().nodes[id]?.date === null;
      get().dispatch('改日期', A.dateChanges(get().nodes, id, date), group);
      if (wasUndated) set({ popoverAnchor: null });
      if (get().mode === 'timeline') afterLayout(() => get().ensureVisible(id));
    },

    moveToDate(ids, date) {
      const loose = get().nodes[ids[0]]?.date === null;
      const changes = A.datesChanges(get().nodes, ids, date);
      if (!changes.length) return;
      get().dispatch('改日期', changes);
      set({ selection: [], popoverId: null });
      get().showToast(ids.length > 1 ? `已把 ${ids.length} 项改到 ${md(date)}` : `${loose ? '已排到' : '已改到'} ${dayLabel(date, todayKey())}`, 'undo');
    },

    shiftDays(ids, delta) {
      const base = get().nodes;
      // 只挪最上面的那些（子项跟着父节点走）；各自按自己的日子算，没定日子的是换一栏
      const tops = ids.filter((id) => base[id] && !ids.some((o) => o !== id && isAncestorOf(base, o, id)));
      const changes = A.shiftChanges(base, tops, delta);
      if (!changes.length) return;
      get().dispatch(delta > 0 ? '推后一天' : '提前一天', changes);
      set({ selection: tops.filter((id) => get().nodes[id]) });
      const first = get().nodes[tops[0]];
      const label = first.date ? dayLabel(first.date, todayKey()) : `「${WHENS[whenOf(rootOf(get().nodes, first.id))].label}」`;
      get().showToast(tops.length > 1 ? `已把 ${tops.length} 项${delta > 0 ? '推后' : '提前'}${first.date ? '一天' : ''}` : `已改到${first.date ? ' ' : ''}${label}`, 'undo');
      afterLayout(() => get().ensureVisible(tops[0]));
    },

    undateMany(ids) {
      const base = get().nodes;
      const tops = ids.filter((id) => base[id]?.date && !ids.some((o) => o !== id && isAncestorOf(base, o, id)));
      const changes = A.undateChanges(base, tops);
      if (!changes.length) return;
      get().dispatch('移到未定', changes);
      set({ selection: refs.board ? tops : [], popoverId: null });
      get().showToast(tops.length > 1 ? `已把 ${tops.length} 项移到未定` : '已移到未定', 'undo');
      if (refs.board) afterLayout(() => get().ensureVisible(tops[0]));
    },

    setWhen(ids, when, group) {
      const changes = A.whenChanges(get().nodes, ids, when);
      if (!changes.length) return;
      get().dispatch(`移到「${WHENS[when].label}」`, changes, group);
      afterLayout(() => get().ensureVisible(ids[0]));
    },

    importNodes(list) {
      const nodes = get().nodes;
      const merged: NodeMap = { ...nodes };
      for (const n of list) merged[n.id] = n;
      // 导入的文件可能和已有的数据凑成父子成环：断开
      const { fixed } = repairTree(Object.values(merged));
      for (const x of fixed) merged[x.id] = x;
      const ids = new Set([...list.map((x) => x.id), ...fixed.map((x) => x.id)]);
      const changes: Change[] = [...ids].map((id) => ({ id, before: nodes[id] ?? null, after: merged[id] }));
      get().dispatch('导入', changes);
      return list.length;
    },

    copySelection() {
      const s = get();
      const clip = makeClip(s.nodes, s.selection);
      if (!clip) return null;
      set({ clipboard: clip });
      get().showToast(`已复制 ${clip.nodes.length} 项`);
      return clip;
    },

    cutSelection() {
      const s = get();
      const clip = makeClip(s.nodes, s.selection);
      if (!clip) return null;
      set({ clipboard: clip });
      get().deleteNodes(clip.roots, '剪切');
      return clip;
    },

    paste(text, at) {
      const s = get();
      if (s.editingId) get().commitEdit();
      const t = at ? { placement: at, pre: [] } : pasteTarget();
      if (!t) return;
      const clip = s.clipboard;
      const ours = clip && (text === null || text.replace(/\r\n?/g, '\n').trim() === clip.text.trim());
      let changes: Change[];
      if (ours && clip) {
        changes = pasteChanges(A.applyChanges(s.nodes, t.pre), clip, t.placement);
      } else if (text && text.trim()) {
        // 一整段列表按缩进拆成一棵树；别的就是一个文字节点
        const outline = parseOutline(text);
        changes = outline
          ? pasteChanges(A.applyChanges(s.nodes, t.pre), outlineClip(outline, A.makeNode), t.placement)
          : A.createChanges(textNode(text, t.placement, A.makeNode));
      } else {
        get().showToast('剪贴板里没有能粘贴的东西');
        return;
      }
      if (!changes.length) return;
      get().dispatch(`粘贴 ${changes.length} 项`, [...t.pre, ...changes]);
      const tops = changes.filter((c) => c.after && c.after.parentId === t.placement.parentId).map((c) => c.id);
      set({ selection: tops });
      get().showToast(`已粘贴 ${changes.length} 项`, 'undo');
      if (tops[0]) afterLayout(() => get().ensureVisible(tops[0]));
    },

    openPopover(id, anchor = null, field) {
      get().closeBatch();
      if (get().editingId) get().commitEdit();
      if (get().quickId) get().closeQuick();
      set({ popoverId: id, popoverAnchor: anchor, quickFocus: field ?? null, selection: [id], menu: null });
    },

    closePopover() {
      set({ popoverId: null, popoverAnchor: null });
    },

    openMenu(m) {
      if (get().editingId) get().commitEdit();
      if (get().quickId) get().closeQuick();
      set({ menu: m, popoverId: null, popoverAnchor: null });
    },

    closeMenu() {
      if (get().menu) set({ menu: null });
    },

    setMode(m) {
      get().closeBatch();
      if (get().editingId) get().commitEdit();
      if (get().quickId) get().closeQuick();
      const shut = { selection: [], popoverId: null, popoverAnchor: null, menu: null };
      // 点的就是现在这个页签：回到今天
      if (!turning && get().mode === m) {
        set(shut);
        get().goToday();
        return;
      }
      turning = true;
      turn(
        m === 'overdue' ? 'next' : 'prev',
        () => {
          turning = false;
          // 正在滑过去的路上就记终点
          if (get().mode === 'timeline' && m === 'overdue') timelineView = { view: { ...aim() }, today: todayKey(), ...refs.viewport };
          set({ mode: m, ...shut });
        },
        () => {
          if (m === 'timeline' && timelineView?.today === todayKey()) {
            // 窗口大小这期间变过：中间的还在中间
            const { view: v, w, h } = timelineView;
            get().setView({ ...v, panX: v.panX + (refs.viewport.w - w) / 2, panY: v.panY + (refs.viewport.h - h) / 2 });
            return;
          }
          const v = home();
          if (v) get().setView(v);
        },
      );
    },

    setView(v) {
      stopAnims();
      set((s) => ({ view: { ...s.view, ...v } }));
      if (v.zoom !== undefined) syncLevel(false);
    },

    shiftView(dx, dy) {
      set((s) => ({ view: { ...s.view, panX: s.view.panX + dx, panY: s.view.panY + dy } }));
      if (follow) {
        follow.target.panX += dx;
        follow.target.panY += dy;
        follow.mid.panX += dx;
        follow.mid.panY += dy;
      }
      if (ease) {
        ease.from.panX += dx;
        ease.from.panY += dy;
        ease.to.panX += dx;
        ease.to.panY += dy;
      }
    },

    rebaseView(dx, dy) {
      const d = { x: dx, y: dy };
      set((s) => ({ view: rebase(s.view, d) }));
      if (follow) follow = { ...follow, target: rebase(follow.target, d), mid: rebase(follow.mid, d) };
      if (ease) ease = { ...ease, from: rebase(ease.from, d), to: rebase(ease.to, d) };
    },

    viewTarget: aim,

    scrollBy(dx, dy, smooth = true) {
      if (!smooth || reduced()) {
        get().shiftView(dx, dy);
        return;
      }
      const f = startFollow();
      f.target.panX += dx;
      f.target.panY += dy;
    },

    zoomBy(sx, sy, factor) {
      if (reduced()) {
        get().zoomAt(sx, sy, factor);
        return;
      }
      const f = startFollow();
      const at = { x: sx, y: sy };
      f.target = zoomAround(f.target, at, clampZoom(f.target.zoom * factor));
      syncLevel(at);
    },

    animateTo(v, ms = 360) {
      stopAnims();
      const to = { ...v, zoom: clampZoom(v.zoom) };
      if (reduced()) {
        set({ view: to });
        syncLevel(null);
        return;
      }
      ease = { raf: 0, from: { ...get().view }, to, t0: performance.now(), ms };
      ease.raf = requestAnimationFrame(stepEase);
      syncLevel(null);
    },

    zoomAt(sx, sy, factor) {
      stopAnims();
      const v = get().view;
      const at = { x: sx, y: sy };
      set({ view: zoomAround(v, at, clampZoom(v.zoom * factor)) });
      syncLevel(at);
    },

    resetZoom() {
      const { w, h } = refs.viewport;
      get().animateTo(zoomAround(get().view, { x: w / 2, y: h / 2 }, 1));
    },

    goToday() {
      const v = home();
      if (v) get().animateTo(v);
    },

    ensureVisible(id) {
      if (refs.board?.layout.boxes.has(id)) return refs.board.show(id);
      const b = refs.layout?.boxes.get(id);
      const { w, h } = refs.viewport;
      if (!b || !w) return;
      // 还在缩放、还在滑：按要停的地方算，不把它停在半路上
      const { panX, panY, zoom } = aim();
      const m = 48;
      const x0 = b.x * zoom + panX;
      const x1 = (b.x + b.w) * zoom + panX;
      const y0 = b.y * zoom + panY;
      const y1 = (b.y + b.h) * zoom + panY;
      let dx = 0;
      let dy = 0;
      if (x0 < m) dx = m - x0;
      else if (x1 > w - m) dx = w - m - x1;
      if (y0 < m) dy = m - y0;
      else if (y1 > h - m) dy = h - m - y1;
      const out = clear({ x: x0 + dx, y: y0 + dy, w: x1 - x0, h: y1 - y0 });
      dx += out.dx;
      dy += out.dy;
      if (dx || dy) get().animateTo({ zoom, panX: panX + dx, panY: panY + dy }, 240);
    },

    centerOn(id, ms = 360, top = 0) {
      if (refs.board?.layout.boxes.has(id)) return refs.board.show(id, true);
      const b = refs.layout?.boxes.get(id);
      const { w, h } = refs.viewport;
      if (!b || !w) return;
      const { zoom } = aim();
      const [cx, cy, hw, hh] = [w / 2, top + (h - top) / 2, (b.w / 2) * zoom, (b.h / 2) * zoom];
      const out = clear({ x: cx - hw, y: cy - hh, w: hw * 2, h: hh * 2 });
      const to = { zoom, panX: cx + out.dx - (b.x + b.w / 2) * zoom, panY: cy + out.dy - (b.y + b.h / 2) * zoom };
      if (ms > 0) get().animateTo(to, ms);
      else {
        stopAnims();
        set({ view: to });
      }
    },

    locate(id) {
      const s = get();
      const n = s.nodes[id];
      if (!n) return;
      if (s.editingId) s.commitEdit();
      if (s.quickId) s.closeQuick();
      if (s.batchIds) s.closeBatch();
      // 收起的父节点先展开（像在文件夹里找到一个文件）；撤销一次就收回去
      const folded: string[] = [];
      for (let p = n.parentId ? s.nodes[n.parentId] : undefined; p; p = p.parentId ? s.nodes[p.parentId] : undefined) if (p.collapsed) folded.push(p.id);
      if (folded.length) get().dispatch('展开', folded.flatMap((pid) => A.updateChanges(get().nodes, pid, { collapsed: false })));
      if (n.date === null) {
        set({ selection: [id], popoverId: null, popoverAnchor: null, menu: null });
        if (get().panelCollapsed) get().setPanelCollapsed(false);
        afterLayout(() => {
          if (refs.board) refs.board.show(id, true);
          else document.querySelector(`.u-row[data-id="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'nearest' });
          flash(id);
        });
        return;
      }
      // 概览里没有卡片：先放大到 100%，排好版直接停到它那里
      const overview = get().level === 'overview';
      const pick = () => {
        if (overview) get().zoomAt(refs.viewport.w / 2, refs.viewport.h / 2, 1 / get().view.zoom);
        set({ mode: 'timeline', selection: [id], popoverId: null, popoverAnchor: null, menu: null });
      };
      if (get().mode !== 'timeline') {
        // 换回时间轴，一换过来它就在中间
        turn('prev', pick, () => get().centerOn(id, 0));
        flash(id, 240);
        return;
      }
      pick();
      afterLayout(() => {
        get().centerOn(id, overview ? 0 : 360);
        flash(id, overview || reduced() ? 0 : 240);
      });
    },

    focusDay(date, at = null) {
      // 先换成 100% 的排版（比例还不动），排好了再从这里一路放大到那一天
      stopAnims();
      pending = { zoom: 1, at };
      syncLevel(at);
      afterLayout(() => {
        const d = refs.layout?.dayByDate.get(date);
        const { w, h } = refs.viewport;
        if (!d || !w) {
          // 那一天刚好没了：不放大了，换回原来的档位
          pending = null;
          syncLevel(at);
          return;
        }
        get().animateTo({ zoom: 1, panX: w / 2 - (d.x + d.w / 2), panY: h / 2 }, 320);
      });
    },

    jumpTo(date) {
      const lay = refs.layout;
      const { w } = refs.viewport;
      if (!lay || !w) return;
      // 那天还没有事：先把那一天显示出来（空的框，双击就能加），排好版再滑过去。概览里还是跳到最近有事的一天
      if (!lay.dayByDate.has(date) && get().mode === 'timeline' && get().level !== 'overview') {
        set({ pinnedDay: date });
        afterLayout(() => {
          const d = refs.layout?.dayByDate.get(date);
          if (!d) return;
          const v = aim();
          get().animateTo({ ...v, panX: refs.viewport.w / 2 - (d.x + d.w / 2) * v.zoom, panY: refs.viewport.h / 2 });
        });
        get().showToast(`${md(date)} 还没有事，双击框里就能加`);
        return;
      }
      if (!lay.days.length) return;
      let best = lay.days[0];
      let bd = Infinity;
      for (const d of lay.days) {
        const dist = Math.abs(daysBetween(date, d.date));
        if (dist < bd || (dist === bd && d.date > best.date)) {
          bd = dist;
          best = d;
        }
      }
      const v = aim();
      get().animateTo({ ...v, panX: w / 2 - (best.x + best.w / 2) * v.zoom });
      if (best.date !== date) get().showToast(`${md(date)} 没有事，跳到最近的 ${md(best.date)}`);
    },

    setHeights(m) {
      const cur = get().heights;
      let next: Record<string, number> | null = null;
      for (const [id, hgt] of m) {
        if (Math.abs((cur[id] ?? -1) - hgt) <= 0.5) continue;
        // 第一次量到、和排版时估的一样（大多数卡片都是）：直接记在原来的对象里，下次排版会用到，
        // 现在位置不会变，不用为它把整条时间轴重新排一遍（滚动时每进来一批新卡片都会走到这里）
        const used = cur[id] === undefined ? layoutWith(id)?.boxes.get(id)?.h : undefined;
        if (used !== undefined && Math.abs(used - hgt) <= 0.5 && !next) {
          cur[id] = hgt;
          continue;
        }
        next = next ?? { ...cur };
        next[id] = hgt;
      }
      if (next) set({ heights: next });
    },

    setThemePref(p) {
      set({ themePref: p });
      save();
    },

    setShowProgress(v) {
      set({ showProgress: v });
      save();
    },

    setPanelCollapsed(v) {
      set({ panelCollapsed: v });
      save();
    },

    setPanelBig(v) {
      set({ panelBig: v, panelCollapsed: false });
      save();
    },

    setPanelSize(size) {
      set({ panelSize: size });
      save();
    },

    setDock(at) {
      if (at === get().dock) return;
      set({ dock: at });
      save();
    },

    showBoard() {
      if (get().panelCollapsed || !get().panelBig) get().setPanelBig(true);
    },

    setNotifyAtTime(v) {
      set({ notifyAtTime: v });
      save();
    },

    setKeys(keys) {
      set({ keys });
      save();
    },

    setRoam(on) {
      // 关着的时候它的键可能给了别的事：打开就要回来
      set(on ? { roam: true, keys: claim(get().keys) } : { roam: false });
      save();
    },

    setPace(pace) {
      set({ pace });
      save();
    },

    setWheel(wheel) {
      set({ wheel });
      save();
    },

    showToast(text, action) {
      if (get().mine) {
        // 带「撤销」的是示例里的事，教程自己会说
        if (!action) later = text;
        return;
      }
      set({ toast: { text, key: Date.now() + Math.random(), action } });
    },
  };
});
