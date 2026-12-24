import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react';
import { useStore, type View } from '../store/store';
import { layoutWith, refs } from '../store/refs';
import { computeLayout, type Connector, type DayBox, type Layout, type NodeBox } from '../layout/layout';
import { barLength, computeOverview, OV, overviewAsLayout, type OverviewDay, type ZoomLevel } from '../layout/overview';
import { rasterScale, rebase, samePlace, seen, stayPut, type Point } from '../layout/camera';
import { computeDayMove, computeDrop, nestTargetAt, type DropTarget } from '../layout/drop';
import { childPlacement, type Placement } from '../model/actions';
import { L, PLACEHOLDER_TITLE } from '../layout/constants';
import { editorWidth, textWidth } from '../layout/measure';
import { isAncestor, rootOf, subtree } from '../model/tree';
import { titleText } from '../model/types';
import { WHENS, whenOf } from '../model/when';
import { overdueView } from '../model/overdue';
import { dayLabel } from '../lib/dates';
import { dockY } from '../lib/dock';
import { held } from '../lib/held';
import { normalizeUrl } from '../lib/markdown';
import { EASE, reduced } from '../lib/motion';
import { moveOf } from '../lib/roam';
import { searchNodes } from '../lib/search';
import { repo } from '../persist/repo';
import { useFlow, type Hand } from '../hooks/useFlow';
import { useToday } from '../hooks/useToday';
import { DayFrame, DayJoints, frameProps, jointsOf, Links, steady } from './Frame';
import { NodeCard } from './NodeCard';
import { Attrs } from './attrs/Attrs';
import { ContextMenu } from './ContextMenu';
import { placeOnCanvas } from './where';
import { BOARD, UndatedBoard } from './UndatedBoard';
import { UndatedPanel } from './UndatedPanel';
import { Dialog } from './Dialog';
import { SelectionBar } from './SelectionBar';

// 鼠标约定（0.4.1 起左右键对调；0.4.4 起修饰键只管左键拖的拖法；0.4.8 框选回到 Shift + 左键拖空白）：
// 左键点节点 = 选中，Shift + 点 = 菜单；双击节点 = 改正文，双击空白 = 在那里新建；
// 左键拖节点 = 在同一天里移动（拖到另一个节点中间 = 放进它的子项）；Shift + 左键拖节点 = 换到别的日子（默认上一天 / 下一天）；
// Alt + 左键拖 = 复制到松手的地方；Ctrl + 左键拖 = 从这个节点拖出一个新的子项，松手处就是它在子项里的位置；
// 左键拖空白 = 平移；Shift + 左键拖空白 = 框选（再按住 Ctrl 是加选）；
// 右键拖（空白处或节点上，按不按 Shift 都是）= 平移画布；右键点 = 菜单（空白处的菜单里有「在这里新建」），Shift + 右键点节点 = 加选或取消；
// 中键拖 = 平移；滚轮、Shift + 滚轮、Ctrl + 滚轮 = 上下滚、左右滚、缩放（哪个做哪样能在设置里换）。
// 未定的小时间轴（board）一样归这里管：同样的点法、拖法，只是换一份排版、换一个视图；
// 上面的节点不分日子，左键直接拖就能换一栏，拖出来就是排到那一天。
type DragMode = 'move' | 'child' | 'day' | 'copy';
/** 从哪拖出来的：大时间轴、未定的小时间轴、未定的清单 */
type From = 'main' | 'board' | 'list';

type Gesture =
  /**
   * 拖动平移：右键、中键在哪拖都是，左键在空白处拖也是。没拖动就松手：
   * 右键是菜单；左键点空白是取消选择（blank，Shift 点是菜单）；概览里左键点柱子放大到那天（day）
   */
  | {
      kind: 'pan';
      button: number;
      sx: number;
      sy: number;
      /** 上一次指针在哪：按挪了多少平移，边拖边滚轮缩放也不打架 */
      lx: number;
      ly: number;
      moved: boolean;
      nodeId: string | null;
      day: string | null;
      blank: boolean;
      shift: boolean;
      /** 在小时间轴上：拖的是它，不是整张画布 */
      board: boolean;
    }
  /** 左键按在节点上、还没拖开：松手是点（选中 / Shift 菜单），拖开就是拖动（拖法看修饰键） */
  | {
      kind: 'press';
      id: string;
      sx: number;
      sy: number;
      grabX: number;
      grabY: number;
      shift: boolean;
      from: From;
      /** 按在链接上：正文里的是网址，卡片上的链接图标是 '*'（打开节点的链接） */
      link?: string | null;
    }
  /** 从未定的清单里拖出来的只能换日子：落到哪天就排到哪天 */
  | { kind: 'drag'; id: string; ids: string[]; grabX: number; grabY: number; exclude: Set<string>; mode: DragMode; from: From }
  /** Shift + 左键按在空白处：拖动是框选（base 是按住 Ctrl 时原来选中的），没拖动是菜单（和 Shift + 点一样） */
  | { kind: 'box'; sx: number; sy: number; wx: number; wy: number; base: string[]; moved: boolean; nodeId: string | null; board: boolean };

interface Overlay {
  /** 落点在未定的小时间轴上（下面这些都画在它上面） */
  board: boolean;
  target: DropTarget | null;
  /** 跟着指针走的卡片（屏幕坐标，zoom 是画多大）；plus = 复制、拖出新子项时带一个 + 号；fresh = 还没写字的新子项 */
  ghost: { x: number; y: number; zoom: number; w: number; title: string; count: number; plus: boolean; fresh: boolean } | null;
  /** 指针旁的提示（屏幕坐标） */
  chip: { x: number; y: number; text: string } | null;
  /** 框选（屏幕坐标） */
  box: { x: number; y: number; w: number; h: number } | null;
  /** 要挂到哪个节点下面（描边标出来）：Ctrl + 拖出新子项，或者拖到另一个节点上放进它的子项 */
  parentId: string | null;
  /** 拖到另一个节点上时，它子项最后面预览的小节点：写什么、多宽（位置由排版给出：layout.preview） */
  mini: { title: string; w: number } | null;
  /** 拖到没显示的日子：主干上临时标出来（世界坐标） */
  dayGhost: { x: number; label: string } | null;
  /** 拖到了收着的未定（胶囊、清单）上：松手就移到未定 */
  toPanel: boolean;
}

const NO_OVERLAY: Overlay = { board: false, target: null, ghost: null, chip: null, box: null, parentId: null, mini: null, dayGhost: null, toPanel: false };
/** 拖动时指针离画布边缘多近开始自动滚动（屏幕像素） */
const EDGE = 48;
/** 小时间轴自己小，边上窄一点 */
const BOARD_EDGE = 28;
const BOARD_EDGE_WAIT = 350;
/** 贴边自动滚动最快每秒滚多少（屏幕像素）。按时间算，不按帧：高刷新率的屏幕上不会快好几倍 */
const EDGE_SPEED = 1000;
/** 点链接以后等多久才打开：等一等有没有第二下（双击是改正文，不该弹出浏览器） */
const LINK_DELAY = 300;
/** 拖到另一个节点上，停稳多久才排进预览的小节点（毫秒） */
const NEST_DELAY = 180;
type Mod = 'ctrl' | 'shift' | 'alt' | null;
const MOD_HINT: Record<'ctrl' | 'shift' | 'alt', string> = {
  ctrl: '左键拖：拖出新的子项',
  shift: '左键拖节点：换日期 · 左键拖空白：框选 · 右键点：加选',
  alt: '左键拖：复制',
};
/** 指针旁的提示放在右下方；快到窗口边上就往回让，字不会被切掉（translate 里的 100% 是它自己的宽、高） */
const beside = (p: { x: number; y: number }, size: { w: number; h: number }): React.CSSProperties => ({
  left: p.x,
  top: p.y,
  transform: `translate(min(16px, calc(${size.w - p.x - 8}px - 100%)), min(16px, calc(${size.h - p.y - 8}px - 100%)))`,
});
const modeOf = (e: { altKey: boolean; ctrlKey: boolean; shiftKey: boolean }): DragMode =>
  e.altKey ? 'copy' : e.ctrlKey ? 'child' : e.shiftKey ? 'day' : 'move';
/** 不动原来的节点（复制、拖出新子项）：原节点不淡化，落点计算也不排除它们 */
const keepsSource = (mode: DragMode) => mode === 'copy' || mode === 'child';

/** 画布不管的地方：面板、菜单、输入框。小时间轴在面板里，但它归画布管（它里面的按钮除外） */
const notCanvas = (el: HTMLElement) => {
  const hit = el.closest('[data-no-canvas], .board, textarea, input, select');
  return !!hit && !hit.matches('.board');
};

const noObserve = () => () => {};

/** 概览里的一天：主干上下各一根细柱，长度跟件数走；点一下放大到这一天。坐标相对这一天在主干上的位置 */
const OverviewColumn = memo(function OverviewColumn({ day }: { day: OverviewDay }) {
  const up = barLength(day.above);
  const down = barLength(day.below);
  const allDone = day.total > 0 && day.done === day.total;
  const cls = `ov${day.isToday ? ' today' : ''}${allDone ? ' done' : ''}`;
  return (
    <>
      <div
        className="ov-hit"
        data-day={day.date}
        title={`${day.label}：${day.total} 件，点一下放大`}
        style={{ left: -26, top: -OV.START - up - 28, width: 52, height: up + down + OV.START * 2 + 56 }}
      />
      {up > 0 && <div className={`${cls} ov-bar`} style={{ left: -3, top: -OV.START - up, height: up }} />}
      {down > 0 && <div className={`${cls} ov-bar`} style={{ left: -3, top: OV.START, height: down }} />}
      {day.above > 0 && (
        <div className="ov-count" style={{ left: 0, top: -OV.START - up - 20 }}>
          {day.above}
        </div>
      )}
      {day.below > 0 && (
        <div className="ov-count" style={{ left: 0, top: OV.START + down + 4 }}>
          {day.below}
        </div>
      )}
      <div className={`pill small${day.isToday ? ' today' : ''}`} style={{ left: 0, top: 0 }}>
        {day.label}
      </div>
    </>
  );
});

/** 画布上正画着的东西（只有看得见的日子） */
interface Shown {
  layout: Layout;
  days: DayBox[];
  boxes: NodeBox[];
  links: Connector[];
  /** 概览里的日子 */
  ov: OverviewDay[];
}

/** 卡片和概览互换时，旧画面留着淡出一会儿。d：它的坐标换到新排版里要挪多少 */
interface Trail {
  level: ZoomLevel;
  shown: Shown;
  d: Point;
}

/** 换档时卡片滑到新位置、旧画面淡出多久（毫秒） */
const SWAP_MS = 260;
/** 连着缩放时最少隔多久才按新比例重画一遍（毫秒） */
const REDRAW_MS = 80;

/** 排版换了、视图也跟着挪了 d：卡片和日期从原来看到的地方滑过去，不是一下子跳过去；框和连线直接到位，淡入。都没挪就什么也不动 */
function slideCards(world: HTMLElement, from: Layout, to: Layout, d: Point, unfinished: boolean, [x0, y0, x1, y1]: [number, number, number, number]) {
  let any = false;
  const go = (el: HTMLElement, dx: number, dy: number) => {
    if (Math.abs(dx) + Math.abs(dy) < 0.5) return;
    any = true;
    if (unfinished) {
      // 上一次还没滑完：从现在看到的地方接着走
      const [x, y] = getComputedStyle(el).translate.split(' ').map(parseFloat);
      dx += x || 0;
      dy += y || 0;
    }
    el.animate([{ translate: `${dx}px ${dy}px` }, { translate: '0px 0px' }], { duration: SWAP_MS, easing: EASE });
  };
  for (const el of world.querySelectorAll<HTMLElement>('.node[data-node-id]')) {
    const a = from.boxes.get(el.dataset.nodeId as string);
    const b = to.boxes.get(el.dataset.nodeId as string);
    if (!a || !b) continue;
    const dx = a.x + d.x - b.x;
    const dy = a.y + d.y - b.y;
    // 从头到尾都在视口外面的不用滑
    const out = (p: number, w: number, move: number, lo: number, hi: number) => Math.max(p, p + move) + w < lo || Math.min(p, p + move) > hi;
    if (!out(b.x, b.w, dx, x0, x1) && !out(b.y, b.h, dy, y0, y1)) go(el, dx, dy);
  }
  for (const el of world.querySelectorAll<HTMLElement>('.pill[data-date]')) {
    const a = from.dayByDate.get(el.dataset.date as string);
    const b = to.dayByDate.get(el.dataset.date as string);
    if (a && b) go(el, a.x + a.w / 2 + d.x - b.x - b.w / 2, d.y);
  }
  if (any) world.querySelector('.backdrop')?.animate([{ opacity: 0 }, { opacity: 0, offset: 0.2 }, { opacity: 1 }], { duration: SWAP_MS });
}

/** 拖动的是多选里的一个：整批一起走（只取最上层的，按阅读顺序） */
function dragIds(nodes: ReturnType<typeof useStore.getState>['nodes'], layout: { boxes: Map<string, NodeBox> }, selection: string[], id: string): string[] {
  const sel = selection.length > 1 && selection.includes(id) ? selection.filter((x) => layout.boxes.has(x)) : [id];
  return sel
    .filter((x) => !sel.some((o) => o !== x && isAncestor(nodes, o, x)))
    .sort((a, b) => {
      const ba = layout.boxes.get(a);
      const bb = layout.boxes.get(b);
      return ba && bb ? ba.x - bb.x || ba.y - bb.y : 0;
    });
}

/** 按缩放档位各记一份算好的结果，deps 没变就直接用 */
type Kept<T> = Partial<Record<ZoomLevel, { deps: unknown[]; value: T }>>;
function keep<T>(kept: Kept<T>, level: ZoomLevel, deps: unknown[], make: () => T): T {
  const hit = kept[level];
  if (hit && hit.deps.every((d, i) => Object.is(d, deps[i]))) return hit.value;
  const value = make();
  kept[level] = { deps, value };
  return value;
}

export function Canvas() {
  const allNodes = useStore((s) => s.nodes);
  const heights = useStore((s) => s.heights);
  const stored = useStore((s) => s.view);
  const showProgress = useStore((s) => s.showProgress);
  const selection = useStore((s) => s.selection);
  const editingId = useStore((s) => s.editingId);
  const pinnedDay = useStore((s) => s.pinnedDay);
  const searchOpen = useStore((s) => s.searchOpen);
  const searchText = useStore((s) => s.searchText);
  const searchPeek = useStore((s) => s.searchPeek);
  const flashId = useStore((s) => s.flashId);
  const mode = useStore((s) => s.mode);
  const today = useToday();
  const overdue = mode === 'overdue';
  // 逾期画布里要专心收拾过了的，未定只留清单
  const big = useStore((s) => s.mode === 'timeline' && s.panelBig && !s.panelCollapsed);
  /** 放大的未定占了画布顶上：多选条放进它的标题栏里 */
  const barInBoard = useStore((s) => big && dockY(s.dock) === 0);

  // 缩放三档：近看完整卡片，中等距离只剩标题，拉远是概览
  const level = useStore((s) => s.level);
  const compact = level === 'compact';
  const zoomedOut = level === 'overview';

  // 逾期画布：同一份数据的过滤视图
  const od = useMemo(() => (overdue ? overdueView(allNodes, today) : null), [overdue, allNodes, today]);
  const nodes = od ? od.nodes : allNodes;
  const ovKept = useRef<Kept<OverviewDay[]>>({});
  const ovDays = zoomedOut ? keep(ovKept.current, 'overview', [nodes, today, od], () => computeOverview(nodes, today, !od)) : null;

  // 编辑中的卡片跟着输入变宽；这一次编辑里只变宽不变窄，删字时右边的日子不会来回跳，结束编辑再收回去
  const editW = useStore((s) => {
    const n = s.editingId ? s.nodes[s.editingId] : undefined;
    return n ? editorWidth(n, s.editText, layoutWith(n.id)?.progress.get(n.id) ?? null, s.editNote) : 0;
  });
  const editMax = useRef({ id: '', w: 0 });
  if (editMax.current.id !== (editingId ?? '')) editMax.current = { id: editingId ?? '', w: 0 };
  if (editW > editMax.current.w) editMax.current.w = editW;
  const editMaxW = editMax.current.w;
  const editAny = useMemo(() => (editingId && editMaxW ? { id: editingId, w: editMaxW } : undefined), [editingId, editMaxW]);

  // 拖到另一个节点上时预览的小节点：真的排进它子项的最后，后面的节点让开（由 setOverlay 跟着拖动状态更新）
  const [previewAny, setPreview] = useState<{ parentId: string; w: number } | null>(null);
  // 正在写的、预览的在哪条时间轴上，就只重排那一条
  const loose = (id: string | null | undefined) => !!id && allNodes[id]?.date === null;
  const editBox = loose(editAny?.id) ? undefined : editAny;
  const preview = loose(previewAny?.parentId) ? null : previewAny;
  const editLoose = loose(editAny?.id) ? editAny : undefined;
  const previewLoose = loose(previewAny?.parentId) ? previewAny : null;

  // 三档各记住上一次排的：数据没变，来回缩放就不用重新排（几千个节点排一次要好几毫秒，正好卡在换档那一下）
  const layoutKept = useRef<Kept<Layout>>({});
  const layout = ovDays
    ? keep(layoutKept.current, level, [ovDays], () => overviewAsLayout(ovDays))
    : // 只剩标题时卡片都是一行高，量到的高度用不上（正在编辑的除外）
      keep(layoutKept.current, level, [nodes, today, compact && !editBox ? null : heights, showProgress, od, editBox, preview, pinnedDay], () =>
        computeLayout(nodes, {
          today,
          heights,
          showProgress,
          includeToday: !od,
          crumbs: od?.crumbs,
          compact,
          editing: editBox,
          preview: preview ?? undefined,
          extraDays: !od && pinnedDay ? [pinnedDay] : undefined,
        }),
      );
  refs.layout = layout;

  // 未定的小时间轴：同一套排版，「日子」换成没想好、最近、过阵子、以后
  const board = useMemo(
    () => (big ? computeLayout(allNodes, { today, heights, showProgress, undated: true, editing: editLoose, preview: previewLoose ?? undefined }) : null),
    [big, allNodes, today, heights, showProgress, editLoose, previewLoose],
  );
  const boardRef = useRef<HTMLDivElement>(null);
  refs.cover = () => {
    const el = rootRef.current?.querySelector<HTMLElement>('.panel');
    return el ? boardRect(el) : null;
  };
  refs.board = board && {
    layout: board,
    show: (id, center) => {
      const el = boardRef.current;
      const b = board.boxes.get(id);
      if (!el || !b) return;
      // 上面一条留给日子牌，它一直贴在顶上
      const [x0, y0, x1, y1] = [b.x + BOARD.x - 12, b.y - 8, b.x + b.w + BOARD.x + 12, b.y + b.h + BOARD.y + 12];
      const go = (from: number, size: number, a: number, z: number) =>
        a >= from && z <= from + size ? from : center ? (a + z - size) / 2 : a < from || z - a > size ? a : z - size;
      const [left, top] = [go(el.scrollLeft, el.clientWidth, x0, x1), go(el.scrollTop, el.clientHeight, y0, y1)];
      if (left !== el.scrollLeft || top !== el.scrollTop) el.scrollTo({ left, top, behavior: reduced() ? 'auto' : 'smooth' });
    },
  };
  // 垫在最底下的一块透明底板，比所有日子都大：整张画布就是一整张图，左上角固定。
  // 没有它，滚动时最左边换一天，图的左上角跟着变，整屏都要重画
  const ground = useMemo(() => {
    const d = layout.days;
    if (!d.length) return null;
    const out = (v: number, up: boolean) => (up ? Math.ceil((v + 1500) / 1024) : Math.floor((v - 1500) / 1024)) * 1024;
    const left = out(d[0].x, false);
    const top = out(d.reduce((m, x) => Math.min(m, x.top), 0), false);
    return { left, top, width: out(d[d.length - 1].x + d[d.length - 1].w, true) - left, height: out(d.reduce((m, x) => Math.max(m, x.bottom), 0), true) - top };
  }, [layout]);

  const rootRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });

  // 换档时排版会变：指针下的卡片留在指针下，别的从原来的地方滑过去；卡片和概览互换时旧画面淡出、新画面淡入
  const drawn = useRef<{ level: ZoomLevel; mode: typeof mode; view: typeof stored; shown: Shown; nodes: typeof allNodes; preview: typeof previewAny } | null>(null);
  // 别处改的换上来，排版也会变：眼前的东西一样要留在原处
  const remote = useRef(false);
  useEffect(
    () =>
      useStore.subscribe((s, p) => {
        if (refs.remote && s.nodes !== p.nodes) remote.current = true;
      }),
    [],
  );
  const [fading, setFading] = useState<Trail | null>(null);
  const was = drawn.current;
  let swap: Trail | null = null;
  // 视图本来就是按新排版给的（切回时间轴时恢复原来停的地方）：直接换，不滑也不换算
  if (was && was.level !== level && size.w && refs.zoomPoint !== false) {
    const p = refs.zoomPoint ?? { x: size.w / 2, y: size.h / 2 };
    const w0 = { x: (p.x - was.view.panX) / was.view.zoom, y: (p.y - was.view.panY) / was.view.zoom };
    const w1 = samePlace(was.shown.layout, layout, w0);
    swap = { level: was.level, shown: was.shown, d: { x: w1.x - w0.x, y: w1.y - w0.y } };
  } else if (was && was.level === level && size.w && remote.current && was.shown.layout !== layout) {
    const { quickId, popoverId } = useStore.getState();
    const d = stayPut(was.shown.layout, layout, was.view, size.w, size.h, editingId ?? quickId ?? popoverId);
    if (Math.hypot(d.x, d.y) > 0.5) swap = { level, shown: was.shown, d };
  }
  // 完整卡片和只剩标题互换没有要淡出的。一口气放大好几格时，概览的柱子可能还没淡完：接着淡，坐标跟着换算
  const keeps = swap && (swap.level === level || (level !== 'overview' && swap.level !== 'overview'));
  const trail: Trail | null = !keeps ? (swap ?? fading) : fading && { ...fading, d: { x: fading.d.x + swap!.d.x, y: fading.d.y + swap!.d.y } };
  // 换档的这一次先按换算好的位置画，画完再记回去
  const view = swap ? rebase(stored, swap.d) : stored;

  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const now = performance.now();
  // 改了数据（新建、移动、删除、撤销……，预览的小节点出现、消失也是）之后的一小会儿里，留在画面上的卡片、框、连线滑到新位置；
  // 平时（量高度、平移）直接到位。和改动同一次画出来，不能晚一步：晚了，新位置已经生效，就不滑了
  const moveUntil = useRef(0);
  const another = !was || was.mode !== mode || was.level !== level;
  if (another || swap) moveUntil.current = 0;
  else if (was.nodes !== allNodes || was.preview !== previewAny) moveUntil.current = now + 450;
  const anim = now < moveUntil.current;
  useEffect(() => {
    if (!anim) return;
    const t = setTimeout(redraw, moveUntil.current - performance.now() + 1);
    return () => clearTimeout(t);
  }, [anim, allNodes, previewAny]);

  const slidAt = useRef(0);
  const worldRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!swap) return;
    useStore.getState().rebaseView(swap.d.x, swap.d.y);
    setFading(trail);
    if (level !== 'overview' && swap.level !== 'overview' && worldRef.current && !reduced()) {
      // 缩小时看要停在哪（那时看得见的更多），放大时看现在
      const here = useStore.getState();
      const wide = here.view.zoom < here.viewTarget().zoom ? here.view : here.viewTarget();
      slideCards(worldRef.current, swap.shown.layout, layout, swap.d, now - slidAt.current < SWAP_MS, seen(wide, size.w, size.h));
      slidAt.current = now;
    }
  });
  useEffect(() => {
    if (!fading) return;
    const t = setTimeout(() => setFading(null), SWAP_MS);
    return () => clearTimeout(t);
  }, [fading]);

  // 画布按哪个比例画：滚一格换一张图，别的帧只是拿这张图放大缩小。滚得很快时隔一会儿才换一张
  const raster = useRef({ scale: view.zoom, at: 0 });
  const goal = useStore.getState().viewTarget();
  const want = rasterScale(raster.current.scale, view.zoom, goal.zoom);
  if (want !== raster.current.scale && (swap || now - raster.current.at > REDRAW_MS)) raster.current = { scale: want, at: now };
  const R = raster.current.scale;
  const late = want !== R;
  useEffect(() => {
    if (!late) return;
    const t = setTimeout(redraw, REDRAW_MS);
    return () => clearTimeout(t);
  });

  // 看过教程换回来的：还停在原来看的地方，不用再停到今天
  const centered = useRef(useStore.getState().view.panY !== 0);
  const gesture = useRef<Gesture | null>(null);
  /** 拖到一个节点上、还在等停稳（到时候按最后的指针位置再算一次） */
  const nestWait = useRef<{ id: string; at: number; timer: number } | null>(null);
  const clearNestWait = () => {
    if (nestWait.current) clearTimeout(nestWait.current.timer);
    nestWait.current = null;
  };
  /** 拖动中指针最后的位置（画布坐标）：滚轮或贴边自动滚动后用它重新算落点 */
  const lastPointer = useRef<{ x: number; y: number } | null>(null);
  /** 每次渲染都换成最新的（里面用到当前的排版），给只注册一次的滚轮监听和自动滚动用 */
  const refreshDrag = useRef<() => void>(() => {});
  const autoPanTick = useRef<() => void>(() => {});
  const autoPanRaf = useRef(0);
  /** 上一次自动滚动的时间（算这一帧该滚多少） */
  const autoPanAt = useRef(0);
  /** 什么时候拖到小时间轴边上的：拖进拖出都要经过它的边，停一小会儿才滚 */
  const boardEdgeAt = useRef(0);
  /** 刚松手：手里拿着的从这里落到位置上（useFlow.ts） */
  const hand = useRef<Hand | null>(null);
  /** 刚点了一个链接、还没打开（等一等是不是双击） */
  const linkTimer = useRef(0);
  /** 上次松开右键的时间：紧跟着来的 contextmenu 事件不弹菜单 */
  const lastRightUp = useRef(0);
  const [overlay, setOverlayState] = useState<Overlay>(NO_OVERLAY);
  const overlayRef = useRef<Overlay>(NO_OVERLAY);
  const setOverlay = useCallback((o: Overlay) => {
    // 贴着边自动滚时，同一帧里会再算一遍：算出来一样就不用重画
    if (JSON.stringify(o) === JSON.stringify(overlayRef.current)) return;
    overlayRef.current = o;
    setOverlayState(o);
    const next = o.mini && o.parentId ? { parentId: o.parentId, w: o.mini.w } : null;
    setPreview((p) => (p?.parentId === next?.parentId && p?.w === next?.w ? p : next));
  }, []);
  const [panning, setPanning] = useState(false);
  const [mod, setMod] = useState<Mod>(null);
  const [hoverId, setHoverId] = useState<string | null>(null);
  const [chipAt, setChipAt] = useState<{ x: number; y: number } | null>(null);

  // 视口大小
  useLayoutEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect();
      // 最小化时可能量到 0：不算
      if (r.width < 1 || r.height < 1) return;
      const old = refs.viewport;
      refs.viewport = { w: r.width, h: r.height };
      // 窗口变大变小（最大化、拖边框）：原来在中间的还在中间，今天不会跑到一边去
      if (centered.current && old.w && (old.w !== r.width || old.h !== r.height)) {
        useStore.getState().shiftView((r.width - old.w) / 2, (r.height - old.h) / 2);
      }
      setSize({ w: r.width, h: r.height });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // 第一次有尺寸时停到今天（直接到位，不要动画）
  useEffect(() => {
    if (!centered.current && size.w > 0) {
      centered.current = true;
      const day = layout.days.find((d) => d.isToday) ?? layout.days[layout.days.length - 1];
      const z = useStore.getState().view.zoom;
      useStore.getState().setView({ panX: size.w / 2 - (day ? (day.x + day.w / 2) * z : 0), panY: size.h / 2 });
    }
  }, [size.w, size.h, layout]);

  // 卡片真实高度
  const observer = useMemo(() => {
    const pending = new Map<string, number>();
    let raf = 0;
    return new ResizeObserver((entries) => {
      for (const en of entries) {
        const el = en.target as HTMLElement;
        const id = el.dataset.nodeId;
        if (id) pending.set(id, el.offsetHeight);
      }
      if (!raf) {
        raf = requestAnimationFrame(() => {
          raf = 0;
          useStore.getState().setHeights(new Map(pending));
          pending.clear();
        });
      }
    });
  }, []);
  useEffect(() => () => observer.disconnect(), [observer]);
  const observe = useCallback(
    (el: HTMLElement) => {
      observer.observe(el);
      return () => observer.unobserve(el);
    },
    [observer],
  );

  // 按住 Ctrl / Shift 时的提示（正在打字时不提示）
  useEffect(() => {
    const typing = (e: KeyboardEvent) => !!(e.target as HTMLElement).closest?.('textarea, input, select');
    const down = (e: KeyboardEvent) => {
      if (e.key === 'Alt') e.preventDefault();
      if (typing(e) || e.repeat) return;
      if (e.key === 'Control') setMod('ctrl');
      else if (e.key === 'Shift') setMod('shift');
      else if (e.key === 'Alt') setMod('alt');
    };
    const up = (e: KeyboardEvent) => {
      if (e.key === 'Alt') e.preventDefault();
      if (e.key === 'Control') setMod((m) => (m === 'ctrl' ? null : m));
      else if (e.key === 'Shift') setMod((m) => (m === 'shift' ? null : m));
      else if (e.key === 'Alt') setMod((m) => (m === 'alt' ? null : m));
    };
    const blur = () => setMod(null);
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', blur);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', blur);
    };
  }, []);

  const toLocal = (e: { clientX: number; clientY: number }) => {
    const r = rootRef.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  /** 小时间轴也当成一个视图，只是不缩放 */
  const boardView = (): View => {
    const el = boardRef.current as HTMLDivElement;
    const [a, o] = [el.getBoundingClientRect(), rootRef.current!.getBoundingClientRect()];
    return { panX: a.left - o.left - el.scrollLeft + BOARD.x, panY: a.top - o.top - el.scrollTop + BOARD.y, zoom: 1 };
  };
  const placeOnBoard = useCallback((p: Point): Point => {
    const v = boardView();
    return { x: p.x - v.panX, y: p.y - v.panY };
  }, []);
  /** 在哪条时间轴上，用哪份排版，是它上面的什么位置 */
  const spot = (p: Point, onBoard: boolean): { onBoard: boolean; lay: Layout; w: Point; zoom: number } => {
    const at = onBoard && board && boardRef.current ? board : null;
    const v = at ? boardView() : useStore.getState().view;
    return { onBoard: !!at, lay: at ?? layout, w: { x: (p.x - v.panX) / v.zoom, y: (p.y - v.panY) / v.zoom }, zoom: v.zoom };
  };
  const isBoard = (el: Element | null) => !!board && !!el?.closest('.board');

  /** 松开手：手里拿着的从现在看到的地方落到它该在的位置（没放成的回到原处） */
  const letGo = () => {
    const g = gesture.current;
    const { ghost, mini, board: onBoard } = overlayRef.current;
    if (g?.kind !== 'drag') return;
    const it = { ids: g.ids, fresh: keepsSource(g.mode), at: performance.now() };
    // 已经变成小节点排进去了：从小节点那里接着来
    const pv = mini && (onBoard ? refs.board?.layout : refs.layout)?.preview;
    if (pv) hand.current = { ...it, x: pv.x, y: pv.y, world: onBoard ? 'board' : 'main' };
    else if (ghost) hand.current = { ...it, x: ghost.x, y: ghost.y };
    // 落在未定的清单、胶囊里：手里那张缩小了飞进去（放大的小时间轴和大时间轴一样，归 useFlow）
    const root = rootRef.current;
    const card = root?.querySelector<HTMLElement>('.node.ghost')?.cloneNode(true) as HTMLElement | undefined;
    if (!root || !card || !ghost || pv) return;
    requestAnimationFrame(() => {
      const s = useStore.getState();
      const id = it.fresh ? s.selection[0] : g.id;
      if (refs.board || !s.nodes[id] || rootOf(s.nodes, id).date !== null) return;
      const row = root.querySelector(`.u-row[data-id="${CSS.escape(id)}"]`);
      const to = (row ?? root.querySelector('.panel-pill'))?.getBoundingClientRect();
      if (!to) return;
      const o = root.getBoundingClientRect();
      const [x, y] = row ? [to.left - o.left, to.top - o.top] : [to.left - o.left + to.width / 4, to.top - o.top + to.height / 4];
      const end = reduced() ? {} : { transform: `translate(${x}px, ${y}px) scale(${row ? ghost.zoom : 0.3})` };
      card.dataset.out = '';
      root.append(card);
      card.animate([{}, { opacity: 0, ...end }], { duration: 260, easing: EASE, fill: 'forwards' }).finished.finally(() => card.remove());
    });
  };

  // Esc 取消正在进行的拖动
  useEffect(() => {
    refs.cancelGesture = () => {
      if (!gesture.current) return false;
      letGo();
      if (nestWait.current) clearTimeout(nestWait.current.timer);
      nestWait.current = null;
      gesture.current = null;
      setPanning(false);
      setOverlay(NO_OVERLAY);
      return true;
    };
    return () => {
      refs.cancelGesture = null;
    };
  }, [setOverlay]);

  // 正拖着的在别处被删了：放下
  useEffect(() => {
    const g = gesture.current;
    if ((g?.kind === 'drag' || g?.kind === 'press') && !allNodes[g.id]) refs.cancelGesture?.();
  }, [allNodes]);

  // 滚轮：直接滚、按着 Ctrl 滚、按着 Shift 滚各做一样（缩放、上下、左右，设置里选，见 lib/roam.ts）
  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if ((e.target as HTMLElement).closest('[data-no-canvas], .board') && !e.ctrlKey) return;
      e.preventDefault();
      const st = useStore.getState();
      // 画布要动了：菜单是对着原来那个地方开的，收掉
      st.closeMenu();
      const m = moveOf(e, st.wheel, held.ctrl);
      if ('zoom' in m) {
        const p = toLocal(e);
        (m.smooth ? st.zoomBy : st.zoomAt)(p.x, p.y, m.zoom);
      } else st.scrollBy(m.dx, m.dy, m.smooth);
      refreshDrag.current();
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  const updateDrag = (p: Point, g: Extract<Gesture, { kind: 'drag' }>) => {
    const st = useStore.getState();
    const node = st.nodes[g.id];
    const over = overPanel(p);
    // 拖出新子项只在它自己那条时间轴上；别的看指针在哪
    const { onBoard, lay, w, zoom } = spot(p, g.mode === 'child' ? g.from === 'board' : over);
    const box = (g.from === 'board' ? board : layout)?.boxes.get(g.id);
    const title = (node && titleText(node)) || PLACEHOLDER_TITLE;
    const ghost =
      box || g.from === 'list'
        ? { x: p.x - g.grabX * zoom, y: p.y - g.grabY * zoom, zoom, w: box?.w ?? L.NODE_MIN_W, title, count: g.ids.length, plus: g.mode === 'copy', fresh: false }
        : null;
    // 拖到收着的未定（胶囊、清单）上：时间轴上的节点松手就移到未定；清单里拖出来的又拖回去，就是不动
    if (over && !onBoard && g.mode !== 'child' && g.mode !== 'copy') {
      const back = g.from === 'list';
      setOverlay({ ...NO_OVERLAY, ghost, toPanel: !back, chip: back ? null : { x: p.x, y: p.y, text: '放到未定' } });
      return;
    }
    if (g.mode === 'child') {
      // 拖出新子项：插入线只在这个节点的子项之间走，上下位置决定排第几
      const target = computeDrop(st.nodes, lay, { mode: 'child', sourceId: g.id, pointer: w });
      setOverlay({
        ...NO_OVERLAY,
        board: onBoard,
        ghost: ghost && { ...ghost, w: L.NODE_MIN_W, title: '新的子项', count: 1, plus: true, fresh: true },
        target,
        parentId: g.id,
        chip: { x: p.x, y: p.y, text: `新建「${title.slice(0, 16)}」的子项` },
      });
      return;
    }
    // 拖到另一个节点卡片的中间 = 放进（Alt：复制进）它的子项：那个节点描边，它子项的最后面排进一个小节点，后面的节点让开。
    // 大时间轴上普通拖只认同一天的节点；换日子、复制可以是任何一天（复制还可以复制进自己下面）；和未定来回拖的也不管日子。
    const near = !onBoard && g.from === 'main' && g.mode === 'move';
    const nestEx = keepsSource(g.mode) ? new Set<string>() : g.exclude;
    const allowed = (id: string) => !nestEx.has(id) && (!near || st.nodes[id]?.date === node?.date);
    // 1. 指针在某个节点卡片的中间：放进它
    let nestId = nestTargetAt(lay, w, nestEx, near ? (node?.date ?? undefined) : undefined)?.id ?? null;
    if (nestId && !allowed(nestId)) nestId = null;
    // 2. 已经在放进 T：指针在 T 朝小节点的那一半（T 的半张卡片、缝隙、它子项之间的空当、小节点上）还算 T。
    //    往小节点那边挪必然经过 T 的边缘，不这样小节点一闪就没了，让开的节点跳回来，又会认到别的节点上；
    //    T 另一边的边缘照旧是插入线（排到 T 前面）
    const cur = overlayRef.current;
    const pv = lay.preview;
    const tb = cur.mini && cur.parentId ? lay.boxes.get(cur.parentId) : undefined;
    if (!nestId && tb && pv && allowed(tb.id)) {
      const half = tb.y + tb.h / 2;
      const [y0, y1] = pv.y > tb.y ? [half, pv.y + pv.h + L.V_GAP] : [pv.y - L.V_GAP, half];
      if (w.y >= y0 && w.y <= y1 && w.x >= tb.x - L.INDENT && w.x <= Math.max(tb.x + tb.w, pv.x + pv.w)) nestId = tb.id;
    }
    if (nestId) {
      const into = st.nodes[nestId];
      const name = (into && titleText(into)) || PLACEHOLDER_TITLE;
      const chip = { x: p.x, y: p.y, text: `${g.mode === 'copy' ? '复制进' : '放进'}「${name.slice(0, 16)}」` };
      // 换了一个节点：先只描边，停稳一小会儿才排进小节点、让别的节点让开。
      // 拖着经过中间的节点时别的节点就不会跟着跳，要放的那个也不会被推走；没等到就松手也照样放进去
      if (!(cur.mini && cur.parentId === nestId)) {
        const wait = nestWait.current;
        if (wait?.id !== nestId) {
          if (wait) clearTimeout(wait.timer);
          nestWait.current = { id: nestId, at: Date.now(), timer: window.setTimeout(() => refreshDrag.current(), NEST_DELAY + 10) };
        }
        if (Date.now() - (nestWait.current?.at ?? 0) < NEST_DELAY) {
          // 还没停稳：已经排进小节点的先保持原样（往小节点挪会经过它的子项，经过时不能闪、不能让节点跳回去），
          // 这时松手也是放进看得见小节点的那个；还没有小节点的，只描边新的这个
          if (cur.mini && cur.parentId && lay.boxes.has(cur.parentId) && allowed(cur.parentId)) {
            setOverlay({ ...cur, chip: cur.chip ? { ...cur.chip, x: p.x, y: p.y } : chip });
          } else {
            setOverlay({ ...NO_OVERLAY, board: onBoard, ghost, parentId: nestId, chip });
          }
          return;
        }
      }
      clearNestWait();
      const label = g.ids.length > 1 ? `${title} 等 ${g.ids.length} 项` : title;
      setOverlay({ ...NO_OVERLAY, board: onBoard, parentId: nestId, mini: { title: label, w: Math.ceil(textWidth(label, 12)) + 22 }, chip });
      return;
    }
    clearNestWait();
    if (onBoard) {
      // 小时间轴上：落在指针那一栏、那个位置
      const target = computeDrop(st.nodes, lay, { mode: 'move', crossDate: true, sourceId: g.id, pointer: w, leftX: w.x - g.grabX, exclude: nestEx });
      const to = target && whenAt(target);
      const stay = g.mode !== 'copy' && node?.date === null && to === whenOf(rootOf(st.nodes, g.id));
      const chip = to === null || stay ? null : `${g.mode === 'copy' ? '复制' : '放'}到「${WHENS[to].label}」`;
      setOverlay({ ...NO_OVERLAY, board: true, ghost, target, chip: chip ? { x: p.x, y: p.y, text: chip } : null });
      return;
    }
    if (!near) {
      // 换日子、复制：落点可以是任何一天（复制时不排除原来的节点，它们还在原处）
      const r = computeDayMove(st.nodes, layout, w, w.x - g.grabX, nestEx);
      const date = r?.target.date ?? null;
      const moved = date !== null && date !== node?.date;
      const where = date === null ? '' : moved ? dayLabel(date, today) : '这一天';
      setOverlay({
        ...NO_OVERLAY,
        ghost,
        target: r && !r.dayGhost ? r.target : null,
        dayGhost: r?.dayGhost ? { x: r.dayGhost.x, label: dayLabel(r.dayGhost.date, today) } : null,
        chip: r
          ? {
              x: p.x,
              y: p.y,
              text: g.mode === 'copy' ? (moved ? `复制到 ${where}` : '复制到这里') : moved ? `${node?.date === null ? '排到' : '改到'} ${where}` : '还在这一天',
            }
          : null,
      });
      return;
    }
    const target = computeDrop(st.nodes, layout, { mode: 'move', sourceId: g.id, pointer: w, leftX: w.x - g.grabX, exclude: g.exclude });
    setOverlay({ ...NO_OVERLAY, ghost, target, chip: target?.newColumn ? { x: p.x, y: p.y, text: '新开一列' } : null });
  };

  /** 落点在未定的哪一栏 */
  const whenAt = (t: Placement) => (t.parentId ? whenOf(rootOf(useStore.getState().nodes, t.parentId)) : t.col);

  /** 指针在不在未定面板（或收起来的那颗胶囊）上 */
  const overPanel = (p: { x: number; y: number }) => {
    const el = rootRef.current?.querySelector('.panel, .panel-pill');
    const o = rootRef.current?.getBoundingClientRect();
    const r = el?.getBoundingClientRect();
    if (!r || !o) return false;
    const cx = p.x + o.left;
    const cy = p.y + o.top;
    return cx >= r.left && cx <= r.right && cy >= r.top && cy <= r.bottom;
  };

  // 未定的清单里按下一条：先记着，拖开了才算拖动（这时才抓住指针，单纯点一下还是打开它的属性）
  refs.startPanelDrag = (id, x, y) => {
    if (overdue || gesture.current) return;
    const o = rootRef.current?.getBoundingClientRect();
    if (!o) return;
    gesture.current = { kind: 'press', id, sx: x - o.left, sy: y - o.top, grabX: 20, grabY: 14, shift: false, from: 'list' };
  };

  /** 框选：起点（世界坐标）换算到现在的视图里，和指针围成选框，碰到的节点都选上 */
  const updateBox = (p: { x: number; y: number }, g: Extract<Gesture, { kind: 'box' }>) => {
    const st = useStore.getState();
    const v = g.board ? boardView() : st.view;
    const ox = g.wx * v.zoom + v.panX;
    const oy = g.wy * v.zoom + v.panY;
    const x = Math.min(ox, p.x);
    const y = Math.min(oy, p.y);
    const w = Math.abs(p.x - ox);
    const h = Math.abs(p.y - oy);
    const hits: string[] = [];
    for (const b of (g.board && board ? board : layout).boxes.values()) {
      const bx = b.x * v.zoom + v.panX;
      const by = b.y * v.zoom + v.panY;
      if (bx < x + w && bx + b.w * v.zoom > x && by < y + h && by + b.h * v.zoom > y) hits.push(b.id);
    }
    st.select([...new Set([...g.base, ...hits])]);
    setOverlay({ ...NO_OVERLAY, box: { x, y, w, h } });
  };

  const boardRect = (el: HTMLElement) => {
    const [a, o] = [el.getBoundingClientRect(), rootRef.current!.getBoundingClientRect()];
    return { x: a.left - o.left, y: a.top - o.top, w: a.width, h: a.height };
  };

  /** 正在拖时按最后的指针位置重新算落点（滚轮、自动滚动、平滑动画之后） */
  refreshDrag.current = () => {
    const g = gesture.current;
    const p = lastPointer.current;
    if (g?.kind === 'drag' && p) updateDrag(p, g);
    else if (g?.kind === 'box' && g.moved && p) updateBox(p, g);
  };
  useEffect(() => {
    refreshDrag.current();
    // 排版变了（预览的小节点出现、消失，后面的节点让开、回来）也按新位置重算
  }, [stored, layout, board]);

  // 拖到画布边缘时自动滚动，才能拖到屏幕外的日子
  autoPanTick.current = () => {
    autoPanRaf.current = 0;
    const g = gesture.current;
    const p = lastPointer.current;
    const { w, h } = refs.viewport;
    // 拖节点、框选都会自动滚
    if (!g || !p || !w || !(g.kind === 'drag' || (g.kind === 'box' && g.moved))) return;
    // 在小时间轴上：到它的边上滚它自己，大时间轴不动
    const over = g.kind === 'box' ? g.board : overPanel(p);
    const el = over && board ? boardRef.current : null;
    const r = el ? { ...boardRect(el), m: BOARD_EDGE } : { x: 0, y: 0, w, h, m: EDGE };
    const edge = (v: number, s: number) => (over && !el ? 0 : v < r.m ? Math.min(1, (r.m - v) / r.m) : v > s - r.m ? -Math.min(1, (v - (s - r.m)) / r.m) : 0);
    const vx = edge(p.x - r.x, r.w);
    const vy = edge(p.y - r.y, r.h);
    const now = performance.now();
    // 这一帧离上一帧多久：最多按 50ms 算，窗口卡了一下也不会一下滚出去很远
    const dt = autoPanAt.current ? Math.min(50, now - autoPanAt.current) : 0;
    autoPanAt.current = now;
    if (!el || !(vx || vy)) boardEdgeAt.current = 0;
    else if (!boardEdgeAt.current) boardEdgeAt.current = now;
    if ((vx || vy) && dt && !(el && now - boardEdgeAt.current < BOARD_EDGE_WAIT)) {
      const step = (EDGE_SPEED * dt) / 1000;
      if (el) el.scrollBy((-vx * step) / 2, (-vy * step) / 2);
      else useStore.getState().shiftView(vx * step, vy * step);
      refreshDrag.current();
    }
    autoPanRaf.current = requestAnimationFrame(() => autoPanTick.current());
  };

  const stopAutoPan = () => {
    cancelAnimationFrame(autoPanRaf.current);
    autoPanRaf.current = 0;
    autoPanAt.current = 0;
    lastPointer.current = null;
  };

  const onPointerDown = (e: React.PointerEvent) => {
    const el = e.target as HTMLElement;
    if (notCanvas(el)) return;
    const onBoard = isBoard(el);
    const ctrl = e.ctrlKey || e.metaKey;
    const st = useStore.getState();
    const p = toLocal(e);
    st.closeMenu();
    st.closeBatch();
    const capture = () => {
      try {
        rootRef.current?.setPointerCapture(e.pointerId);
      } catch {
        /* 没有真实指针（比如脚本模拟的事件）时拿不到捕获，不影响 */
      }
    };
    const nodeEl = el.closest<HTMLElement>('[data-node-id]');
    const nodeId = nodeEl?.dataset.nodeId ?? null;
    const link = el.closest('.card-md a[href]')?.getAttribute('href') ?? (el.closest('[data-links]') ? '*' : null);
    const day = zoomedOut && !onBoard && e.button === 0 ? (el.closest<HTMLElement>('[data-day]')?.dataset.day ?? null) : null;
    const pan = (blank: boolean) => {
      gesture.current = {
        kind: 'pan',
        button: e.button,
        sx: p.x,
        sy: p.y,
        lx: p.x,
        ly: p.y,
        moved: false,
        nodeId,
        day,
        blank,
        shift: e.shiftKey,
        board: onBoard,
      };
      capture();
    };

    // 右键、中键：拖动平移（按不按 Shift 都是），右键没拖动就是菜单（松手时弹；Shift + 右键点节点是加选）
    if (e.button === 1 || e.button === 2) {
      if (st.editingId) st.commitEdit();
      if (st.quickId) st.closeQuick();
      pan(false);
      return;
    }
    if (e.button !== 0) return;
    if (nodeId && st.editingId === nodeId) return;
    if (st.editingId) st.commitEdit();
    if (st.quickId) st.closeQuick();
    if (st.popoverId && st.popoverId !== nodeId) st.closePopover();

    // 概览里：左键点柱子放大到那天，拖动平移
    if (zoomedOut && !onBoard) {
      pan(false);
      return;
    }

    if (nodeId) {
      const { lay, w } = spot(p, onBoard);
      const box = lay.boxes.get(nodeId);
      // 没选中的节点一按下就选中（拖动时拖的就是它）；已经在多选里的先不动，拖动时整批一起走
      if (!ctrl && !e.shiftKey && !st.selection.includes(nodeId)) st.select([nodeId]);
      gesture.current = {
        kind: 'press',
        id: nodeId,
        sx: p.x,
        sy: p.y,
        grabX: box ? w.x - box.x : 0,
        grabY: box ? w.y - box.y : 0,
        shift: e.shiftKey,
        from: onBoard ? 'board' : 'main',
        link,
      };
      capture();
      return;
    }

    // Shift + 左键按在空白处：拖动是框选（再按住 Ctrl 是加选），没拖动是菜单
    if (e.shiftKey) {
      // 起点记世界坐标：拖到边缘画布自动滚动时，起点跟着内容走，框住的范围一起变大
      const { w } = spot(p, onBoard);
      gesture.current = { kind: 'box', sx: p.x, sy: p.y, wx: w.x, wy: w.y, base: ctrl ? st.selection : [], moved: false, nodeId: null, board: onBoard };
      capture();
      return;
    }
    // 左键按在空白处：拖动平移，没拖动是取消选择
    pan(true);
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const p = toLocal(e);
    const g = gesture.current;
    if (!g) {
      const m: Mod = e.altKey ? 'alt' : e.ctrlKey ? 'ctrl' : e.shiftKey ? 'shift' : null;
      if (m !== mod) setMod(m);
      if (m) {
        setChipAt(p);
        const nodeEl = (e.target as HTMLElement).closest<HTMLElement>('[data-node-id]');
        const id = nodeEl?.dataset.nodeId ?? null;
        if (id !== hoverId) setHoverId(id);
      } else if (chipAt) {
        setChipAt(null);
      }
      return;
    }
    const st = useStore.getState();
    switch (g.kind) {
      case 'pan': {
        if (!g.moved && Math.hypot(p.x - g.sx, p.y - g.sy) > 3) {
          g.moved = true;
          setPanning(true);
          // 抓住画布：还在滑就停下
          if (!g.board) st.setView({});
        }
        if (g.moved) {
          if (g.board) boardRef.current?.scrollBy(g.lx - p.x, g.ly - p.y);
          else st.shiftView(p.x - g.lx, p.y - g.ly);
          g.lx = p.x;
          g.ly = p.y;
        }
        break;
      }
      case 'box': {
        if (!g.moved && Math.hypot(p.x - g.sx, p.y - g.sy) <= 4) break;
        g.moved = true;
        updateBox(p, g);
        break;
      }
      case 'press': {
        // 逾期画布里节点拖不动
        if (overdue || Math.hypot(p.x - g.sx, p.y - g.sy) < 4) break;
        const own = g.from === 'board' ? board : layout;
        const ids = g.from === 'list' || !own ? [g.id] : dragIds(st.nodes, own, st.selection, g.id);
        const mode: DragMode = g.from === 'list' ? 'day' : modeOf(e);
        if (g.from === 'list') {
          try {
            rootRef.current?.setPointerCapture(e.pointerId);
          } catch {
            /* 拿不到捕获也能拖，只是指针出了窗口就收不到 */
          }
        }
        const next: Gesture = {
          kind: 'drag',
          id: g.id,
          ids,
          grabX: g.grabX,
          grabY: g.grabY,
          exclude: new Set(ids.flatMap((id) => subtree(st.nodes, id).map((x) => x.id))),
          mode,
          from: g.from,
        };
        gesture.current = next;
        setPanning(false);
        updateDrag(p, next);
        break;
      }
      case 'drag':
        // 拖动中也可以按下、松开 Ctrl / Shift / Alt 换拖法（从未定的清单里拖出来的只能换日子）
        g.mode = g.from === 'list' ? 'day' : modeOf(e);
        updateDrag(p, g);
        break;
    }
    lastPointer.current = p;
    const gk = gesture.current;
    if ((gk?.kind === 'drag' || (gk?.kind === 'box' && gk.moved)) && !autoPanRaf.current) autoPanRaf.current = requestAnimationFrame(() => autoPanTick.current());
  };

  /** 点了链接：等一小会儿没有第二下就打开；一个节点有好几个链接时先列出来选 */
  const openLink = (id: string, link: string, p: { x: number; y: number }) => {
    const st = useStore.getState();
    const open = (url: string) => {
      clearTimeout(linkTimer.current);
      linkTimer.current = window.setTimeout(() => repo.openLink(normalizeUrl(url) ?? url).catch((err) => useStore.getState().showToast(String(err))), LINK_DELAY);
    };
    if (link !== '*') return open(link);
    const links = st.nodes[id]?.links ?? [];
    if (links.length === 1) open(links[0].url);
    else if (links.length) st.openMenu({ x: p.x, y: p.y, nodeId: id, world: p, links: true });
  };

  /** 撤销记录的最上面换了一条：刚才那一下真的改了东西 */
  const movedSince = (top0: unknown) => {
    const u = useStore.getState().undoStack;
    return u[u.length - 1] !== top0;
  };

  const onPointerUp = (e: React.PointerEvent) => {
    clearNestWait();
    letGo();
    const g = gesture.current;
    gesture.current = null;
    stopAutoPan();
    setPanning(false);
    try {
      rootRef.current?.releasePointerCapture(e.pointerId);
    } catch {
      /* 已经释放 */
    }
    const ov = overlayRef.current;
    if (ov !== NO_OVERLAY) setOverlay(NO_OVERLAY);
    if (e.button === 2) lastRightUp.current = Date.now();
    if (!g) return;
    const st = useStore.getState();
    const p = toLocal(e);
    const menuAt = (nodeId: string | null, onBoard: boolean) => {
      if (zoomedOut && !onBoard) return;
      if (nodeId && !st.selection.includes(nodeId)) st.select([nodeId]);
      st.openMenu({ x: p.x, y: p.y, nodeId, world: spot(p, onBoard).w, board: onBoard });
    };
    switch (g.kind) {
      case 'pan':
        if (g.moved) break;
        // 右键点：菜单；Shift + 右键点节点：加选或取消
        if (g.button === 2) {
          if (g.shift && g.nodeId && (g.board || !zoomedOut)) st.toggleSelect(g.nodeId);
          else menuAt(g.nodeId, g.board);
        } else if (g.day) st.focusDay(g.day, { x: g.sx, y: g.sy });
        else if (g.blank) {
          if (g.shift) menuAt(null, g.board);
          else st.select([]);
        }
        break;
      case 'press':
        // 未定的清单里只是点了一下：交给它自己（打开属性）
        if (g.from === 'list') break;
        // 没拖动：点（Ctrl、Alt 只管拖法，点的时候和普通点一样）
        if (g.shift) menuAt(g.id, g.from === 'board');
        else {
          st.select([g.id]);
          if (g.link) openLink(g.id, g.link, p);
        }
        break;
      case 'box':
        if (g.moved) break;
        // Shift + 左键点空白：菜单（和 Shift + 点节点一样）
        if (g.nodeId) st.toggleSelect(g.nodeId);
        else menuAt(null, g.board);
        break;
      case 'drag': {
        const before = st.nodes[g.id]?.date;
        if (g.mode === 'child') {
          // 拖出新子项：在插入线的位置新建，沿用父节点的类型和颜色（和 Ctrl + Enter 一样），直接打字
          const parent = st.nodes[g.id];
          if (ov.target && parent) st.createAt(ov.target, [], { type: parent.type, color: parent.color });
          break;
        }
        // 拖进收着的未定（胶囊、清单）：移到未定
        if (ov.toPanel) {
          st.undateMany(g.ids);
          break;
        }
        // 从清单里拖出来、又拖回去：不动
        if (g.from === 'list' && !ov.target && !ov.parentId && !ov.dayGhost) break;
        // 拖到另一个节点上：放进（Alt：复制进）它的子项，排在最后；折叠着的会展开
        if (ov.parentId) {
          if (g.mode === 'copy') {
            if (st.nodes[ov.parentId]) st.copyTo(g.ids, childPlacement(st.nodes, ov.parentId).placement);
          } else {
            // 大时间轴上普通拖：多选时只动和被拖节点同一天的那些
            st.nestInto(!ov.board && g.mode === 'move' ? g.ids.filter((id) => st.nodes[id]?.date === before) : g.ids, ov.parentId);
          }
          break;
        }
        // 换日子、换一栏、复制：落点可以在任何一天，也可以在未定的小时间轴上
        if (ov.board || g.mode !== 'move' || g.from !== 'main') {
          const { w } = spot(p, false);
          const to = ov.board ? ov.target : computeDayMove(st.nodes, layout, w, w.x - g.grabX, g.mode === 'copy' ? new Set() : g.exclude)?.target;
          if (!to) break;
          if (g.mode === 'copy') {
            st.copyTo(g.ids, to);
            break;
          }
          const top0 = st.undoStack[st.undoStack.length - 1];
          if (g.ids.length > 1) st.moveManyTo(g.ids, to);
          else st.moveTo(g.id, to);
          if (!movedSince(top0)) break;
          const many = g.ids.length > 1 ? ` ${g.ids.length} 项` : '';
          if (!to.date && before === null && whenAt(to) !== whenOf(rootOf(st.nodes, g.id))) st.showToast(`已${many && `把${many}`}放到「${WHENS[whenAt(to)].label}」`, 'undo');
          else if (to.date === before) st.showToast(`已移动${many}`, 'undo');
          else if (!to.date) st.showToast(many ? `已把${many}移到未定` : '已移到未定', 'undo');
          else st.showToast(`${before ? '已改到' : '已排到'} ${dayLabel(to.date, today)}`, 'undo');
          break;
        }
        const target = ov.target;
        if (!target) break;
        // 同一天里移动：多选时只移动和被拖节点同一天的那些
        const ids = g.ids.filter((id) => st.nodes[id]?.date === before);
        const top0 = st.undoStack[st.undoStack.length - 1];
        if (ids.length > 1) st.moveManyTo(ids, target);
        else st.moveTo(g.id, target);
        // 真的挪了才提示（拖回原处不算），带「撤销」
        if (movedSince(top0)) st.showToast(ids.length > 1 ? `已移动 ${ids.length} 项` : '已移动', 'undo');
        break;
      }
    }
  };

  const onPointerCancel = () => {
    clearNestWait();
    letGo();
    gesture.current = null;
    stopAutoPan();
    setPanning(false);
    setOverlay(NO_OVERLAY);
  };

  const elementAt = (e: React.MouseEvent) => document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null;

  const onDoubleClick = (e: React.MouseEvent) => {
    clearTimeout(linkTimer.current);
    const el = elementAt(e);
    if (!el || notCanvas(el) || el.closest('.check, .fold')) return;
    const st = useStore.getState();
    const onBoard = isBoard(el);
    const nodeEl = el.closest<HTMLElement>('[data-node-id]');
    if (nodeEl) {
      const id = nodeEl.dataset.nodeId as string;
      // 双击节点：改正文，双击的是备注就改备注（逾期画布里打开属性）
      if (overdue) st.openPopover(id);
      else st.startEdit(id, !!el.closest('.note'));
      return;
    }
    if (zoomedOut && !onBoard) {
      const day = el.closest<HTMLElement>('[data-day]')?.dataset.day;
      if (day) st.focusDay(day, toLocal(e));
      return;
    }
    if (overdue || e.shiftKey) return;
    const { lay, w } = spot(toLocal(e), onBoard);
    const target = computeDrop(st.nodes, lay, { mode: 'create', sourceId: null, pointer: w });
    if (target) st.createAt(target);
  };

  const onContextMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    // 鼠标右键的菜单在松手时已经弹过了；这里只处理键盘上的菜单键
    if (gesture.current || Date.now() - lastRightUp.current < 800 || e.button === 2) return;
    const st = useStore.getState();
    const sel = st.selection[st.selection.length - 1];
    const r = sel ? placeOnCanvas(sel, layout, st.view) : null;
    const p = r ? { x: r.x + r.w, y: r.y } : toLocal(e);
    const onBoard = !!r && !!board?.boxes.has(sel);
    st.openMenu({ x: p.x, y: p.y, nodeId: r ? sel : null, world: spot(p, onBoard).w, board: onBoard });
  };

  // 只渲染看得见的日子
  let x0 = -view.panX / view.zoom - 300;
  let x1 = (size.w - view.panX) / view.zoom + 300;
  if (trail?.level === 'overview' && !zoomedOut) {
    // 从概览放大回来：先只画要停的地方左右各一屏，别的马上就要移出去，不用几百张卡片一起建
    const [g0, , g1] = seen(swap ? rebase(goal, swap.d) : goal, size.w, size.h);
    if (g0 < x1 && g1 > x0) {
      x0 = Math.max(x0, g0 * 2 - g1);
      x1 = Math.min(x1, g1 * 2 - g0);
    }
  }
  const visibleDays = layout.days.filter((d) => d.x + d.w >= x0 && d.x <= x1);
  const visibleBoxes: NodeBox[] = [];
  for (const d of visibleDays) for (const list of d.stacks.values()) visibleBoxes.push(...list);
  const visibleDates = new Set(visibleDays.map((d) => d.date));
  const shown: Shown = {
    layout,
    days: visibleDays,
    boxes: visibleBoxes,
    links: layout.connectors.filter((c) => visibleDates.has(c.date)),
    ov: ovDays ? ovDays.filter((d) => visibleDates.has(d.date)) : [],
  };
  const place = useCallback((p: Point): Point => {
    const v = useStore.getState().view;
    return { x: (p.x - v.panX) / v.zoom, y: (p.y - v.panY) / v.zoom };
  }, []);
  useFlow(worldRef, { layout, nodes: allNodes, off: another, by: swap?.d, hand, place, name: 'main' });
  useLayoutEffect(() => {
    if (drawn.current && drawn.current.level !== level) refs.zoomPoint = null;
    drawn.current = { level, mode, view, shown, nodes: allNodes, preview: previewAny };
    remote.current = false;
    hand.current = null;
  });
  // 卡片那一层、概览那一层各画什么：刚换档的这一会儿，退场的那一层还画着原来的
  const cards = !zoomedOut ? shown : trail && trail.level !== 'overview' ? trail.shown : null;
  const cardsCompact = zoomedOut ? trail?.level === 'compact' : compact;
  const bars = zoomedOut ? shown.ov : trail?.level === 'overview' ? trail.shown.ov : [];
  const off = (leaving: boolean): Point => (leaving && trail ? trail.d : { x: 0, y: 0 });
  // 停着的时候对准屏幕像素，文字和细线才清楚；缩放途中不对准，不然会一抖一抖
  const still = R === view.zoom;
  const dpr = window.devicePixelRatio || 1;
  const px = (v: number) => (still ? Math.round(v * dpr) / dpr : v);
  const camAt = off(zoomedOut);
  const barsAt = off(!zoomedOut);
  const dragging = !!(overlay.ghost || overlay.dayGhost || overlay.target);
  const selected = new Set(selection);
  // 搜索时没匹配的变淡（一条都没找到就不淡：全淡了什么也看不出来）
  const found = searchOpen ? searchNodes(allNodes, searchText, today) : null;
  const hits = found && found.ids.length ? found.set : null;
  const liftedIds = gesture.current?.kind === 'drag' && !keepsSource(gesture.current.mode) ? gesture.current.exclude : null;
  const showModHint = !zoomedOut && mod && chipAt && !gesture.current && !editingId;
  const t = overlay.board ? null : overlay.target;
  // 竖向滚远、主干出了视口时，日期标签贴在画布顶边或底边
  const stick = view.panY < 16 ? 'top' : view.panY > size.h - 16 ? 'bottom' : null;
  const origin = useCallback(() => rootRef.current?.getBoundingClientRect() ?? null, []);
  /** 小时间轴滚了：正拖着的按新位置重算落点；菜单收掉；贴着卡片的属性面板跟着走 */
  const onBoardScroll = useCallback(() => {
    refreshDrag.current();
    const st = useStore.getState();
    st.closeMenu();
    if (st.quickId || st.popoverId) useStore.setState({ boardMoved: st.boardMoved + 1 });
  }, []);

  // 平移、缩放大时间轴时每一帧都要走到这里：小时间轴用到的东西没变就还是上一份，不跟着重画
  const boardHover = mod && !gesture.current ? hoverId : null;
  const onBoard = overlay.board;
  const [boardTarget, boardParent, boardMini] = [onBoard ? overlay.target : null, onBoard ? overlay.parentId : null, (onBoard && overlay.mini?.title) || null];
  const boardEl = useMemo(
    () =>
      board && (
        <UndatedBoard
          layout={board}
          nodes={allNodes}
          today={today}
          selection={selection}
          editingId={editingId}
          hits={hits}
          peek={searchPeek}
          flashId={flashId}
          lifted={liftedIds}
          hoverId={boardHover}
          target={boardTarget}
          parentId={boardParent}
          mini={boardMini}
          anim={anim}
          hand={hand}
          place={placeOnBoard}
          observe={observe}
          scroller={boardRef}
          onScroll={onBoardScroll}
        />
      ),
    [board, allNodes, today, selection, editingId, hits, searchPeek, flashId, liftedIds, boardHover, boardTarget, boardParent, boardMini, anim, observe, onBoardScroll],
  );

  return (
    <div
      ref={rootRef}
      className={`canvas${panning ? ' panning' : ''}`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      onPointerLeave={() => chipAt && setChipAt(null)}
      onDoubleClick={onDoubleClick}
      onContextMenu={onContextMenu}
      // 正文里的链接默认能被浏览器拖走，那样卡片就拖不动了
      onDragStart={(e) => e.preventDefault()}
    >
      {/* 逾期画布空着时不画主干：线会从「没有逾期的事」中间穿过去 */}
      {layout.days.length > 0 && <div className="trunk" style={{ transform: `translate3d(0, ${px(view.panY)}px, 0)` }} />}
      <div
        className={`cam${zoomedOut && !dragging ? ' off' : ''}`}
        style={{
          transform: `translate3d(${px(view.panX + camAt.x * view.zoom)}px, ${px(view.panY + camAt.y * view.zoom)}px, 0) scale(${view.zoom / R})`,
        }}
      >
        {ground && <div className="ground" style={{ left: ground.left * R, top: ground.top * R, width: ground.width * R, height: ground.height * R }} />}
        <div ref={worldRef} className="world" data-flow data-anim={anim ? 'on' : 'off'} style={{ transform: `scale(${R})` }}>
          <div className="backdrop" data-flow>
            {cards?.days.map((d) => <DayFrame key={d.date} {...frameProps(d)} />)}
            <Links list={cards?.links ?? []} lifted={liftedIds} />
            {cards?.days.map((d) => <DayJoints key={'joints-' + d.date} date={d.date} joints={jointsOf(d)} isToday={d.isToday} />)}
          </div>
          {cards && steady(cards.boxes).map((b) => {
            const n = nodes[b.id];
            if (!n) return null;
            return (
              <NodeCard
                key={b.id}
                node={n}
                x={b.x}
                y={b.y}
                w={b.w}
                selected={selected.has(b.id)}
                editing={editingId === b.id}
                today={today}
                progress={cards.layout.progress.get(b.id) ?? null}
                crumb={od?.crumbs.get(b.id) ?? null}
                modTarget={!!mod && hoverId === b.id && !gesture.current}
                lifted={!!liftedIds?.has(b.id)}
                fold={cards.layout.folds.get(b.id) ?? null}
                up={b.side === 'above'}
                dropParent={overlay.parentId === b.id}
                dimmed={!!hits && !hits.has(b.id)}
                peek={searchPeek === b.id}
                flash={flashId === b.id}
                compact={cardsCompact}
                observe={cardsCompact ? noObserve : observe}
              />
            );
          })}
          {cards?.days.map((d) => (
            <div key={'pill-' + d.date} className={`pill${d.isToday ? ' today' : ''}`} data-date={d.date} style={{ left: d.x + d.w / 2, minWidth: d.pillW }}>
              {d.label}
            </div>
          ))}
          {overlay.dayGhost && (
            <div className="pill ghost-day" style={{ left: overlay.dayGhost.x }}>
              {overlay.dayGhost.label}
            </div>
          )}
          {t?.line && <div className="drop-line" style={{ left: t.line.x, top: t.line.y, width: t.line.w }} />}
          {t?.colLine && <div className="drop-col" style={{ left: t.colLine.x, top: t.colLine.top, height: t.colLine.bottom - t.colLine.top }} />}
          {overlay.mini && !overlay.board && layout.preview && (
            <div
              key={layout.preview.parentId ?? ''}
              className="mini-node"
              style={{ left: layout.preview.x, top: layout.preview.y, width: layout.preview.w, height: layout.preview.h }}
            >
              {overlay.mini.title}
            </div>
          )}
        </div>
      </div>
      <div className={`ov-layer${zoomedOut ? '' : ' off'}`}>
        {bars.length > 0 && (
          <div className="ov-pan" style={{ transform: `translate3d(${px(view.panX + barsAt.x * view.zoom)}px, ${px(view.panY + barsAt.y * view.zoom)}px, 0)` }}>
            {bars.map((d) => (
              <div key={d.date} className="ov-col" style={{ transform: `translate(${px((d.x + d.w / 2) * view.zoom)}px, 0)` }}>
                <OverviewColumn day={d} />
              </div>
            ))}
          </div>
        )}
      </div>
      {stick && !zoomedOut && (
        <div className={`sticky-dates ${stick}`} aria-hidden="true">
          {visibleDays.map((d) => (
            <span key={d.date} className={`pill${d.isToday ? ' today' : ''}`} style={{ left: (d.x + d.w / 2) * view.zoom + view.panX }}>
              {d.label}
            </span>
          ))}
        </div>
      )}
      {overlay.ghost && (
        <div
          className={`node ghost${overlay.ghost.plus ? ' copy' : ''}${overlay.ghost.fresh ? ' fresh' : ''}`}
          style={{ width: overlay.ghost.w, transform: `translate(${overlay.ghost.x}px, ${overlay.ghost.y}px) scale(${overlay.ghost.zoom})` }}
        >
          {overlay.ghost.plus && <span className="ghost-plus">+</span>}
          <span className="title">{overlay.ghost.title}</span>
          {overlay.ghost.count > 1 ? <span className="ghost-count">+{overlay.ghost.count - 1}</span> : null}
        </div>
      )}
      {overlay.box && <div className="box-select" style={{ left: overlay.box.x, top: overlay.box.y, width: overlay.box.w, height: overlay.box.h }} />}
      {overlay.chip && (
        <div className="hint-chip" style={beside(overlay.chip, size)}>
          {overlay.chip.text}
        </div>
      )}
      {showModHint && (
        <div className="hint-chip" style={beside(chipAt, size)}>
          <kbd>{{ ctrl: 'Ctrl', shift: 'Shift', alt: 'Alt' }[mod]}</kbd>
          {MOD_HINT[mod]}
        </div>
      )}
      {overdue && layout.days.length === 0 && (
        <div className="canvas-empty">
          <div className="canvas-empty-title">没有逾期的事</div>
          <div className="canvas-empty-text">过了当天还没做完的待办和购物会出现在这里</div>
        </div>
      )}
      {!barInBoard && <SelectionBar />}
      <UndatedPanel
        origin={origin}
        hits={hits}
        dropping={overlay.toPanel}
        liftedId={gesture.current?.kind === 'drag' && gesture.current.from === 'list' ? gesture.current.id : null}
        list={overdue}
        board={boardEl}
        bar={barInBoard}
      />
      <Attrs layout={layout} view={view} size={size} />
      <ContextMenu layout={layout} board={board} size={size} />
      <Dialog />
    </div>
  );
}
