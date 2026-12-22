import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react';
import { useStore } from '../store/store';
import { refs } from '../store/refs';
import { computeLayout, type Connector, type DayBox, type Layout, type NodeBox } from '../layout/layout';
import { barLength, computeOverview, OV, overviewAsLayout, type OverviewDay, type ZoomLevel } from '../layout/overview';
import { rasterScale, rebase, samePlace, seen, type Point } from '../layout/camera';
import { computeDayMove, computeDrop, nestTargetAt, type DropTarget } from '../layout/drop';
import { childPlacement } from '../model/actions';
import { L, PLACEHOLDER_TITLE } from '../layout/constants';
import { editorWidth, textWidth } from '../layout/measure';
import { isAncestor, subtree } from '../model/tree';
import { titleText, type LNode } from '../model/types';
import { overdueView } from '../model/overdue';
import { dayLabel } from '../lib/dates';
import { normalizeUrl } from '../lib/markdown';
import { searchNodes } from '../lib/search';
import { repo } from '../persist/repo';
import { useToday } from '../hooks/useToday';
import { NodeCard } from './NodeCard';
import { Popover } from './Popover';
import { QuickAttrs } from './QuickAttrs';
import { ContextMenu } from './ContextMenu';
import { UndatedPanel } from './UndatedPanel';
import { Dialog } from './Dialog';
import { SelectionBar } from './SelectionBar';

// 鼠标约定（0.4.1 起左右键对调；0.4.4 起修饰键只管左键拖的拖法；0.4.8 框选回到 Shift + 左键拖空白）：
// 左键点节点 = 选中，Shift + 点 = 菜单；双击节点 = 改正文，双击空白 = 在那里新建；
// 左键拖节点 = 在同一天里移动（拖到另一个节点中间 = 放进它的子项）；Shift + 左键拖节点 = 换到别的日子（默认上一天 / 下一天）；
// Alt + 左键拖 = 复制到松手的地方；Ctrl + 左键拖 = 从这个节点拖出一个新的子项，松手处就是它在子项里的位置；
// 左键拖空白 = 平移；Shift + 左键拖空白 = 框选（再按住 Ctrl 是加选）；
// 右键拖（空白处或节点上，按不按 Shift 都是）= 平移画布；右键点 = 菜单（空白处的菜单里有「在这里新建」），Shift + 右键点节点 = 加选或取消；
// 中键拖 = 平移；滚轮 = 上下滚，Shift + 滚轮 = 左右滚，Ctrl + 滚轮 = 缩放。
type DragMode = 'move' | 'child' | 'day' | 'copy';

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
      fromPanel?: boolean;
      /** 按在链接上：正文里的是网址，卡片上的链接图标是 '*'（打开节点的链接） */
      link?: string | null;
    }
  /** fromPanel：从未定面板里拖出来的（只能换日子：落到哪天就排到哪天） */
  | { kind: 'drag'; id: string; ids: string[]; grabX: number; grabY: number; exclude: Set<string>; mode: DragMode; fromPanel?: boolean }
  /** Shift + 左键按在空白处：拖动是框选（base 是按住 Ctrl 时原来选中的），没拖动是菜单（和 Shift + 点一样） */
  | { kind: 'box'; sx: number; sy: number; wx: number; wy: number; base: string[]; moved: boolean; nodeId: string | null };

interface Overlay {
  target: DropTarget | null;
  /** 跟着指针走的卡片（世界坐标）；plus = 复制、拖出新子项时带一个 + 号；fresh = 还没写字的新子项 */
  ghost: { x: number; y: number; w: number; title: string; count: number; plus: boolean; fresh: boolean } | null;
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
  /** 拖到了未定面板上：松手就移到未定 */
  toPanel: boolean;
}

const NO_OVERLAY: Overlay = { target: null, ghost: null, chip: null, box: null, parentId: null, mini: null, dayGhost: null, toPanel: false };
/** 拖动时指针离画布边缘多近开始自动滚动（屏幕像素） */
const EDGE = 48;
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
const modeOf = (e: { altKey: boolean; ctrlKey: boolean; shiftKey: boolean }): DragMode =>
  e.altKey ? 'copy' : e.ctrlKey ? 'child' : e.shiftKey ? 'day' : 'move';
/** 不动原来的节点（复制、拖出新子项）：原节点不淡化，落点计算也不排除它们 */
const keepsSource = (mode: DragMode) => mode === 'copy' || mode === 'child';

interface FrameProps {
  x: number;
  w: number;
  /** 上方一块的上下边（没有就是 null） */
  aTop: number | null;
  aBottom: number | null;
  bTop: number | null;
  bBottom: number | null;
  isToday: boolean;
  empty: boolean;
}

/** 每天的框：主干上方、下方各一块，不横穿主干。属性拆成数字传，排版重算时没变的框不用重新渲染 */
const DayFrame = memo(function DayFrame({ x, w, aTop, aBottom, bTop, bBottom, isToday, empty }: FrameProps) {
  const cls = `frame${isToday ? ' today' : ''}`;
  return (
    <>
      {aTop !== null && aBottom !== null && <div className={cls} style={{ left: x, top: aTop, width: w, height: aBottom - aTop }} />}
      {bTop !== null && bBottom !== null && (
        <div className={cls} style={{ left: x, top: bTop, width: w, height: bBottom - bTop }}>
          {empty && <div className="frame-empty">双击添加</div>}
        </div>
      )}
    </>
  );
});

const frameProps = (d: DayBox): FrameProps => ({
  x: d.x,
  w: d.w,
  aTop: d.above?.top ?? null,
  aBottom: d.above?.bottom ?? null,
  bTop: d.below?.top ?? null,
  bBottom: d.below?.bottom ?? null,
  isToday: d.isToday,
  empty: d.empty,
});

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

/** 各列竖线在主干上的交点（joints 是逗号连起来的 x，方便 memo 比较） */
const DayJoints = memo(function DayJoints({ joints, isToday }: { joints: string; isToday: boolean }) {
  return <>{joints && joints.split(',').map((x) => <span key={x} className={`joint${isToday ? ' today' : ''}`} style={{ left: Number(x) }} />)}</>;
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

const EASE = 'cubic-bezier(0.22, 1, 0.36, 1)';
/** 换档时卡片滑到新位置、旧画面淡出多久（毫秒） */
const SWAP_MS = 260;
/** 连着缩放时最少隔多久才按新比例重画一遍（毫秒） */
const REDRAW_MS = 80;

/** 完整卡片和只剩标题互换：排版变紧、变松，卡片和日期从原来的地方滑过去，不是一下子跳过去；框和连线直接到位，淡入 */
function slideCards(world: HTMLElement, from: Layout, to: Layout, d: Point, unfinished: boolean, [x0, y0, x1, y1]: [number, number, number, number]) {
  const go = (el: HTMLElement, dx: number, dy: number) => {
    if (unfinished) {
      // 上一次还没滑完：从现在看到的地方接着走
      const [x, y] = getComputedStyle(el).translate.split(' ').map(parseFloat);
      dx += x || 0;
      dy += y || 0;
    }
    el.animate([{ translate: `${dx}px ${dy}px` }, { translate: '0px 0px' }], { duration: SWAP_MS, easing: EASE });
  };
  world.querySelector('.backdrop')?.animate([{ opacity: 0 }, { opacity: 0, offset: 0.2 }, { opacity: 1 }], { duration: SWAP_MS });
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
}

/** 拖动的是多选里的一个：整批一起走（只取最上层的，按阅读顺序） */
function dragIds(nodes: ReturnType<typeof useStore.getState>['nodes'], layout: { boxes: Map<string, NodeBox> }, selection: string[], id: string): string[] {
  const sel = selection.length > 1 && selection.includes(id) ? selection : [id];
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
    return n ? editorWidth(n, s.editText, refs.layout?.progress.get(n.id) ?? null) : 0;
  });
  const editMax = useRef({ id: '', w: 0 });
  if (editMax.current.id !== (editingId ?? '')) editMax.current = { id: editingId ?? '', w: 0 };
  if (editW > editMax.current.w) editMax.current.w = editW;
  const editMaxW = editMax.current.w;
  const editBox = useMemo(() => (editingId && editMaxW ? { id: editingId, w: editMaxW } : undefined), [editingId, editMaxW]);

  // 拖到另一个节点上时预览的小节点：真的排进它子项的最后，后面的节点让开（由 setOverlay 跟着拖动状态更新）
  const [preview, setPreview] = useState<{ parentId: string; w: number } | null>(null);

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

  // 改了数据（新建、移动、删除、撤销……）之后的一小会儿里，卡片、框、连线滑到新位置；平时（量高度、平移）直接到位
  const [anim, setAnim] = useState(false);
  const firstNodes = useRef(true);
  useEffect(() => {
    if (firstNodes.current) {
      firstNodes.current = false;
      return;
    }
    setAnim(true);
    const t = setTimeout(() => setAnim(false), 450);
    return () => clearTimeout(t);
    // 预览的小节点出现、消失时，后面的节点也是滑过去让开
  }, [allNodes, preview]);

  // 换档时排版会变：指针下的卡片留在指针下，别的从原来的地方滑过去；卡片和概览互换时旧画面淡出、新画面淡入
  const drawn = useRef<{ level: ZoomLevel; view: typeof stored; shown: Shown } | null>(null);
  const [fading, setFading] = useState<Trail | null>(null);
  const was = drawn.current;
  let swap: Trail | null = null;
  // 视图本来就是按新排版给的（切回时间轴时恢复原来停的地方）：直接换，不滑也不换算
  if (was && was.level !== level && size.w && refs.zoomPoint !== false) {
    const p = refs.zoomPoint ?? { x: size.w / 2, y: size.h / 2 };
    const w0 = { x: (p.x - was.view.panX) / was.view.zoom, y: (p.y - was.view.panY) / was.view.zoom };
    const w1 = samePlace(was.shown.layout, layout, w0);
    swap = { level: was.level, shown: was.shown, d: { x: w1.x - w0.x, y: w1.y - w0.y } };
  }
  // 完整卡片和只剩标题互换没有要淡出的。一口气放大好几格时，概览的柱子可能还没淡完：接着淡，坐标跟着换算
  const keeps = swap && level !== 'overview' && swap.level !== 'overview';
  const trail: Trail | null = !keeps ? (swap ?? fading) : fading && { ...fading, d: { x: fading.d.x + swap!.d.x, y: fading.d.y + swap!.d.y } };
  // 换档的这一次先按换算好的位置画，画完再记回去
  const view = swap ? rebase(stored, swap.d) : stored;
  const slidAt = useRef(0);
  const worldRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!swap) return;
    useStore.getState().rebaseView(swap.d.x, swap.d.y);
    setAnim(false);
    setFading(trail);
    const now = performance.now();
    if (level !== 'overview' && swap.level !== 'overview' && worldRef.current && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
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
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const goal = useStore.getState().viewTarget();
  const want = rasterScale(raster.current.scale, view.zoom, goal.zoom);
  const now = performance.now();
  if (want !== raster.current.scale && (swap || now - raster.current.at > REDRAW_MS)) raster.current = { scale: want, at: now };
  const R = raster.current.scale;
  const late = want !== R;
  useEffect(() => {
    if (!late) return;
    const t = setTimeout(redraw, REDRAW_MS);
    return () => clearTimeout(t);
  });

  const [levelIn, setLevelIn] = useState(false);
  useEffect(() => {
    if (!levelIn) return;
    const t = setTimeout(() => setLevelIn(false), 220);
    return () => clearTimeout(t);
  }, [levelIn]);

  // 时间轴和逾期来回切：内容整个换了，直接到位、淡入一下，卡片不满屏乱飞
  const shownMode = useRef(mode);
  useLayoutEffect(() => {
    if (shownMode.current === mode) return;
    shownMode.current = mode;
    setAnim(false);
    setLevelIn(true);
  }, [mode]);

  const centered = useRef(false);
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
  /** 刚点了一个链接、还没打开（等一等是不是双击） */
  const linkTimer = useRef(0);
  /** 上次松开右键的时间：紧跟着来的 contextmenu 事件不弹菜单 */
  const lastRightUp = useRef(0);
  const [overlay, setOverlayState] = useState<Overlay>(NO_OVERLAY);
  const overlayRef = useRef<Overlay>(NO_OVERLAY);
  const setOverlay = useCallback((o: Overlay) => {
    overlayRef.current = o;
    setOverlayState(o);
    const next = o.mini && o.parentId ? { parentId: o.parentId, w: o.mini.w } : null;
    setPreview((p) => (p?.parentId === next?.parentId && p?.w === next?.w ? p : next));
  }, []);
  const [panning, setPanning] = useState(false);
  const [mod, setMod] = useState<Mod>(null);
  const [hoverId, setHoverId] = useState<string | null>(null);
  const [chipAt, setChipAt] = useState<{ x: number; y: number } | null>(null);
  // 刚删掉的卡片在原处淡出一下
  type Ghost = { node: LNode; x: number; y: number; w: number };
  const [leaving, setLeaving] = useState<Ghost[]>([]);
  const rendered = useRef(new Map<string, Ghost>());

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
  const toWorld = (p: { x: number; y: number }) => {
    const v = useStore.getState().view;
    return { x: (p.x - v.panX) / v.zoom, y: (p.y - v.panY) / v.zoom };
  };

  // Esc 取消正在进行的拖动
  useEffect(() => {
    refs.cancelGesture = () => {
      if (!gesture.current) return false;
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

  // 滚轮：上下滚；Shift 左右滚；Ctrl 缩放。鼠标滚轮一格一格的，平滑跟过去；触控板的连续小幅滚动直接跟手
  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if ((e.target as HTMLElement).closest('[data-no-canvas]') && !e.ctrlKey) return;
      e.preventDefault();
      const st = useStore.getState();
      // 画布要动了：菜单是对着原来那个地方开的，收掉
      st.closeMenu();
      const r = el.getBoundingClientRect();
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
      const dx = e.deltaX * unit;
      const dy = e.deltaY * unit;
      const smooth = e.deltaMode !== 0 || Math.abs(dx) + Math.abs(dy) >= 50;
      if (e.ctrlKey) {
        const fx = e.clientX - r.left;
        const fy = e.clientY - r.top;
        if (smooth) st.zoomBy(fx, fy, Math.exp(-dy * 0.0015));
        else st.zoomAt(fx, fy, Math.exp(-dy * 0.01));
      } else if (e.shiftKey) {
        // Windows 上 Shift + 滚轮会被换成横向的 deltaX
        st.scrollBy(-(dx || dy), 0, smooth);
      } else {
        st.scrollBy(-dx, -dy, smooth);
      }
      refreshDrag.current();
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  const updateDrag = (p: { x: number; y: number }, g: Extract<Gesture, { kind: 'drag' }>) => {
    const st = useStore.getState();
    const w = toWorld(p);
    const box = layout.boxes.get(g.id);
    const node = st.nodes[g.id];
    const title = (node && titleText(node)) || PLACEHOLDER_TITLE;
    const ghost = box
      ? { x: w.x - g.grabX, y: w.y - g.grabY, w: box.w, title, count: g.ids.length, plus: g.mode === 'copy', fresh: false }
      : g.fromPanel
        ? { x: w.x - g.grabX, y: w.y - g.grabY, w: L.NODE_MIN_W, title, count: 1, plus: false, fresh: false }
        : null;
    // 拖到未定面板上：时间轴上的节点松手就移到未定；面板里拖出来的又拖回面板，就是不动
    if (g.mode !== 'child' && g.mode !== 'copy' && overPanel(p)) {
      setOverlay({ ...NO_OVERLAY, ghost, toPanel: !g.fromPanel, chip: g.fromPanel ? null : { x: p.x, y: p.y, text: '放到未定' } });
      return;
    }
    if (g.mode === 'child') {
      // 拖出新子项：插入线只在这个节点的子项之间走，上下位置决定排第几
      const target = computeDrop(st.nodes, layout, { mode: 'child', sourceId: g.id, pointer: w });
      setOverlay({
        ...NO_OVERLAY,
        ghost: ghost && { ...ghost, w: L.NODE_MIN_W, title: '新的子项', count: 1, plus: true, fresh: true },
        target,
        parentId: g.id,
        chip: { x: p.x, y: p.y, text: `新建「${title.slice(0, 16)}」的子项` },
      });
      return;
    }
    // 拖到另一个节点卡片的中间 = 放进（Alt：复制进）它的子项：那个节点描边，它子项的最后面排进一个小节点，后面的节点让开。
    // 普通拖只认同一天的节点；换日子、复制可以是任何一天（复制还可以复制进自己下面）。
    const nestEx = keepsSource(g.mode) ? new Set<string>() : g.exclude;
    const allowed = (id: string) => !nestEx.has(id) && (g.mode !== 'move' || st.nodes[id]?.date === st.nodes[g.id]?.date);
    // 1. 指针在某个节点卡片的中间：放进它
    let nestId = nestTargetAt(layout, w, nestEx, g.mode === 'move' ? (st.nodes[g.id]?.date ?? undefined) : undefined)?.id ?? null;
    if (nestId && !allowed(nestId)) nestId = null;
    // 2. 已经在放进 T：指针在 T 朝小节点的那一半（T 的半张卡片、缝隙、它子项之间的空当、小节点上）还算 T。
    //    往小节点那边挪必然经过 T 的边缘，不这样小节点一闪就没了，让开的节点跳回来，又会认到别的节点上；
    //    T 另一边的边缘照旧是插入线（排到 T 前面）
    const cur = overlayRef.current;
    const pv = layout.preview;
    const tb = cur.mini && cur.parentId ? layout.boxes.get(cur.parentId) : undefined;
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
          if (cur.mini && cur.parentId && layout.boxes.has(cur.parentId) && allowed(cur.parentId)) {
            setOverlay({ ...cur, chip: cur.chip ? { ...cur.chip, x: p.x, y: p.y } : chip });
          } else {
            setOverlay({ ...NO_OVERLAY, ghost, parentId: nestId, chip });
          }
          return;
        }
      }
      clearNestWait();
      const label = g.ids.length > 1 ? `${title} 等 ${g.ids.length} 项` : title;
      setOverlay({ ...NO_OVERLAY, parentId: nestId, mini: { title: label, w: Math.ceil(textWidth(label, 12)) + 22 }, chip });
      return;
    }
    clearNestWait();
    if (g.mode === 'day' || g.mode === 'copy') {
      // 换日子、复制：落点可以是任何一天（复制时不排除原来的节点，它们还在原处）
      const r = computeDayMove(st.nodes, layout, w, w.x - g.grabX, g.mode === 'copy' ? new Set() : g.exclude);
      const moved = !!r && r.target.date !== st.nodes[g.id]?.date;
      const where = r ? (moved ? dayLabel(r.target.date, today) : '这一天') : '';
      setOverlay({
        ...NO_OVERLAY,
        ghost,
        target: r && !r.dayGhost ? r.target : null,
        dayGhost: r?.dayGhost ? { x: r.dayGhost.x, label: dayLabel(r.dayGhost.date, today) } : null,
        chip: r ? { x: p.x, y: p.y, text: g.mode === 'copy' ? (moved ? `复制到 ${where}` : '复制到这里') : moved ? `改到 ${where}` : '还在这一天' } : null,
      });
      return;
    }
    const target = computeDrop(st.nodes, layout, { mode: 'move', sourceId: g.id, pointer: w, leftX: w.x - g.grabX, exclude: g.exclude });
    setOverlay({ ...NO_OVERLAY, ghost, target, chip: target?.newColumn ? { x: p.x, y: p.y, text: '新开一列' } : null });
  };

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

  // 未定面板里按下一条：先记着，拖开了才算拖动（这时才抓住指针，单纯点一下还是打开它的属性）
  refs.startPanelDrag = (id, x, y) => {
    if (overdue || zoomedOut || gesture.current) return;
    const o = rootRef.current?.getBoundingClientRect();
    if (!o) return;
    gesture.current = { kind: 'press', id, sx: x - o.left, sy: y - o.top, grabX: 20, grabY: 14, shift: false, fromPanel: true };
  };

  /** 框选：起点（世界坐标）换算到现在的视图里，和指针围成选框，碰到的节点都选上 */
  const updateBox = (p: { x: number; y: number }, g: Extract<Gesture, { kind: 'box' }>) => {
    const st = useStore.getState();
    const v = st.view;
    const ox = g.wx * v.zoom + v.panX;
    const oy = g.wy * v.zoom + v.panY;
    const x = Math.min(ox, p.x);
    const y = Math.min(oy, p.y);
    const w = Math.abs(p.x - ox);
    const h = Math.abs(p.y - oy);
    const hits: string[] = [];
    for (const b of layout.boxes.values()) {
      const bx = b.x * v.zoom + v.panX;
      const by = b.y * v.zoom + v.panY;
      if (bx < x + w && bx + b.w * v.zoom > x && by < y + h && by + b.h * v.zoom > y) hits.push(b.id);
    }
    st.select([...new Set([...g.base, ...hits])]);
    setOverlay({ ...NO_OVERLAY, box: { x, y, w, h } });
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
  }, [stored, layout]);

  // 拖到画布边缘时自动滚动，才能拖到屏幕外的日子
  autoPanTick.current = () => {
    autoPanRaf.current = 0;
    const g = gesture.current;
    const p = lastPointer.current;
    const { w, h } = refs.viewport;
    // 拖节点、框选都会自动滚
    if (!g || !p || !w || !(g.kind === 'drag' || (g.kind === 'box' && g.moved))) return;
    const edge = (v: number, s: number) => (v < EDGE ? Math.min(1, (EDGE - v) / EDGE) : v > s - EDGE ? -Math.min(1, (v - (s - EDGE)) / EDGE) : 0);
    const vx = edge(p.x, w);
    const vy = edge(p.y, h);
    const now = performance.now();
    // 这一帧离上一帧多久：最多按 50ms 算，窗口卡了一下也不会一下滚出去很远
    const dt = autoPanAt.current ? Math.min(50, now - autoPanAt.current) : 0;
    autoPanAt.current = now;
    if ((vx || vy) && dt) {
      const step = (EDGE_SPEED * dt) / 1000;
      useStore.getState().shiftView(vx * step, vy * step);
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
    if (el.closest('[data-no-canvas], textarea, input, select')) return;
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
    const day = zoomedOut && e.button === 0 ? (el.closest<HTMLElement>('[data-day]')?.dataset.day ?? null) : null;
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
    if (zoomedOut) {
      pan(false);
      return;
    }

    if (nodeId) {
      const box = layout.boxes.get(nodeId);
      // 没选中的节点一按下就选中（拖动时拖的就是它）；已经在多选里的先不动，拖动时整批一起走
      if (!ctrl && !e.shiftKey && !st.selection.includes(nodeId)) st.select([nodeId]);
      const w = toWorld(p);
      gesture.current = {
        kind: 'press',
        id: nodeId,
        sx: p.x,
        sy: p.y,
        grabX: box ? w.x - box.x : 0,
        grabY: box ? w.y - box.y : 0,
        shift: e.shiftKey,
        link,
      };
      capture();
      return;
    }

    // Shift + 左键按在空白处：拖动是框选（再按住 Ctrl 是加选），没拖动是菜单
    if (e.shiftKey) {
      // 起点记世界坐标：拖到边缘画布自动滚动时，起点跟着内容走，框住的范围一起变大
      const w0 = toWorld(p);
      gesture.current = { kind: 'box', sx: p.x, sy: p.y, wx: w0.x, wy: w0.y, base: ctrl ? st.selection : [], moved: false, nodeId: null };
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
          st.setView({});
        }
        if (g.moved) {
          st.shiftView(p.x - g.lx, p.y - g.ly);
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
        const ids = g.fromPanel ? [g.id] : dragIds(st.nodes, layout, st.selection, g.id);
        const mode: DragMode = g.fromPanel ? 'day' : modeOf(e);
        if (g.fromPanel) {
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
          fromPanel: g.fromPanel,
        };
        gesture.current = next;
        setPanning(false);
        updateDrag(p, next);
        break;
      }
      case 'drag':
        // 拖动中也可以按下、松开 Ctrl / Shift / Alt 换拖法（从未定面板拖出来的只能换日子）
        g.mode = g.fromPanel ? 'day' : modeOf(e);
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
    else if (links.length) st.openMenu({ x: p.x, y: p.y, nodeId: id, world: toWorld(p), links: true });
  };

  /** 撤销记录的最上面换了一条：刚才那一下真的改了东西 */
  const movedSince = (top0: unknown) => {
    const u = useStore.getState().undoStack;
    return u[u.length - 1] !== top0;
  };

  const onPointerUp = (e: React.PointerEvent) => {
    clearNestWait();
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
    const menuAt = (nodeId: string | null) => {
      if (zoomedOut) return;
      if (nodeId && !st.selection.includes(nodeId)) st.select([nodeId]);
      st.openMenu({ x: p.x, y: p.y, nodeId, world: toWorld(p) });
    };
    switch (g.kind) {
      case 'pan':
        if (g.moved) break;
        // 右键点：菜单；Shift + 右键点节点：加选或取消
        if (g.button === 2) {
          if (g.shift && g.nodeId && !zoomedOut) st.toggleSelect(g.nodeId);
          else menuAt(g.nodeId);
        } else if (g.day) st.focusDay(g.day, { x: g.sx, y: g.sy });
        else if (g.blank) {
          if (g.shift) menuAt(null);
          else st.select([]);
        }
        break;
      case 'press':
        // 未定面板里只是点了一下：交给面板自己（打开属性）
        if (g.fromPanel) break;
        // 没拖动：点（Ctrl、Alt 只管拖法，点的时候和普通点一样）
        if (g.shift) menuAt(g.id);
        else {
          st.select([g.id]);
          if (g.link) openLink(g.id, g.link, p);
        }
        break;
      case 'box':
        if (g.moved) break;
        // Shift + 左键点空白：菜单（和 Shift + 点节点一样）
        if (g.nodeId) st.toggleSelect(g.nodeId);
        else menuAt(null);
        break;
      case 'drag': {
        const before = st.nodes[g.id]?.date;
        if (g.mode === 'child') {
          // 拖出新子项：在插入线的位置新建，沿用父节点的类型和颜色（和 Ctrl + Enter 一样），直接打字
          const parent = st.nodes[g.id];
          if (ov.target && parent) st.createAt(ov.target, [], { type: parent.type, color: parent.color });
          break;
        }
        // 拖进未定面板：移到未定
        if (ov.toPanel) {
          st.undateMany(g.ids);
          break;
        }
        // 从未定面板拖出来、又拖回面板：不动
        if (g.fromPanel && !ov.target && !ov.parentId && !ov.dayGhost) break;
        // 拖到另一个节点上：放进（Alt：复制进）它的子项，排在最后；折叠着的会展开
        if (ov.parentId) {
          if (g.mode === 'copy') {
            if (st.nodes[ov.parentId]) st.copyTo(g.ids, childPlacement(st.nodes, ov.parentId).placement);
          } else {
            // 普通拖：多选时只动和被拖节点同一天的那些
            st.nestInto(g.mode === 'move' ? g.ids.filter((id) => st.nodes[id]?.date === before) : g.ids, ov.parentId);
          }
          break;
        }
        if (g.mode === 'day' || g.mode === 'copy') {
          const w = toWorld(p);
          const r = computeDayMove(st.nodes, layout, w, w.x - g.grabX, g.mode === 'copy' ? new Set() : g.exclude);
          if (!r) break;
          if (g.mode === 'copy') {
            st.copyTo(g.ids, r.target);
            break;
          }
          const top0 = st.undoStack[st.undoStack.length - 1];
          if (g.ids.length > 1) st.moveManyTo(g.ids, r.target);
          else st.moveTo(g.id, r.target);
          if (r.target.date !== before) st.showToast(`已改到 ${dayLabel(r.target.date, today)}`, 'undo');
          else if (movedSince(top0)) st.showToast(g.ids.length > 1 ? `已移动 ${g.ids.length} 项` : '已移动', 'undo');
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
    gesture.current = null;
    stopAutoPan();
    setPanning(false);
    setOverlay(NO_OVERLAY);
  };

  const elementAt = (e: React.MouseEvent) => document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null;

  const onDoubleClick = (e: React.MouseEvent) => {
    clearTimeout(linkTimer.current);
    const el = elementAt(e);
    if (!el || el.closest('[data-no-canvas], textarea, input, .check, .fold')) return;
    const st = useStore.getState();
    const nodeEl = el.closest<HTMLElement>('[data-node-id]');
    if (nodeEl) {
      const id = nodeEl.dataset.nodeId as string;
      // 双击节点：改正文（逾期画布里打开属性）
      if (overdue) st.openPopover(id);
      else st.startEdit(id);
      return;
    }
    if (zoomedOut) {
      const day = el.closest<HTMLElement>('[data-day]')?.dataset.day;
      if (day) st.focusDay(day, toLocal(e));
      return;
    }
    if (overdue || e.shiftKey) return;
    const target = computeDrop(st.nodes, layout, { mode: 'create', sourceId: null, pointer: toWorld(toLocal(e)) });
    if (target) st.createAt(target);
  };

  const onContextMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    // 鼠标右键的菜单在松手时已经弹过了；这里只处理键盘上的菜单键
    if (gesture.current || Date.now() - lastRightUp.current < 800 || e.button === 2) return;
    const st = useStore.getState();
    const sel = st.selection[st.selection.length - 1];
    const b = sel ? layout.boxes.get(sel) : undefined;
    const v = st.view;
    const p = b ? { x: (b.x + b.w) * v.zoom + v.panX, y: b.y * v.zoom + v.panY } : toLocal(e);
    st.openMenu({ x: p.x, y: p.y, nodeId: b ? sel : null, world: toWorld(p) });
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
  useLayoutEffect(() => {
    if (drawn.current && drawn.current.level !== level) refs.zoomPoint = null;
    drawn.current = { level, view, shown };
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
  const found = searchOpen ? searchNodes(allNodes, searchText) : null;
  const hits = found && found.ids.length ? found.set : null;
  const liftedIds = gesture.current?.kind === 'drag' && !keepsSource(gesture.current.mode) ? gesture.current.exclude : null;
  const showModHint = !zoomedOut && mod && chipAt && !gesture.current && !editingId;
  const t = overlay.target;
  // 竖向滚远、主干出了视口时，日期标签贴在画布顶边或底边
  const stick = view.panY < 16 ? 'top' : view.panY > size.h - 16 ? 'bottom' : null;
  const origin = useCallback(() => rootRef.current?.getBoundingClientRect() ?? null, []);

  useLayoutEffect(() => {
    const now = new Map<string, Ghost>();
    for (const b of visibleBoxes) if (nodes[b.id]) now.set(b.id, { node: nodes[b.id], x: b.x, y: b.y, w: b.w });
    const gone = [...rendered.current.entries()].filter(([id]) => !now.has(id) && !allNodes[id]).map(([, g]) => g);
    rendered.current = now;
    if (!gone.length || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    setLeaving((l) => [...l, ...gone]);
    setTimeout(() => setLeaving((l) => l.filter((g) => !gone.includes(g))), 240);
  });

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
        <div ref={worldRef} className={`world${levelIn ? ' level-in' : ''}`} data-anim={anim ? 'on' : 'off'} style={{ transform: `scale(${R})` }}>
          <div className="backdrop">
            {cards?.days.map((d) => <DayFrame key={d.date} {...frameProps(d)} />)}
            <svg className="links">
              {cards?.links.map((c) => (
                <path key={c.id} d={c.d} className={`${c.kind}${c.kind === 'child' && liftedIds?.has(c.id.slice(6)) ? ' lifted' : ''}`} />
              ))}
            </svg>
            {cards?.days.map((d) => <DayJoints key={'joints-' + d.date} joints={d.joints.join(',')} isToday={d.isToday} />)}
          </div>
          {cards?.boxes.map((b) => {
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
          {!zoomedOut &&
            leaving.map((g) => (
              <NodeCard
                key={'leaving:' + g.node.id}
                node={g.node}
                x={g.x}
                y={g.y}
                w={g.w}
                selected={false}
                editing={false}
                today={today}
                progress={null}
                crumb={null}
                modTarget={false}
                lifted={false}
                compact={compact}
                leaving
                observe={noObserve}
              />
            ))}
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
          {overlay.mini && layout.preview && (
            <div
              key={layout.preview.parentId ?? ''}
              className="mini-node"
              style={{ left: layout.preview.x, top: layout.preview.y, width: layout.preview.w, height: layout.preview.h }}
            >
              {overlay.mini.title}
            </div>
          )}
          {overlay.ghost && (
            <div
              className={`node ghost${overlay.ghost.plus ? ' copy' : ''}${overlay.ghost.fresh ? ' fresh' : ''}`}
              style={{ left: overlay.ghost.x, top: overlay.ghost.y, width: overlay.ghost.w }}
            >
              {overlay.ghost.plus && <span className="ghost-plus">+</span>}
              <span className="title">{overlay.ghost.title}</span>
              {overlay.ghost.count > 1 ? <span className="ghost-count">+{overlay.ghost.count - 1}</span> : null}
            </div>
          )}
        </div>
      </div>
      <div className={`ov-layer${zoomedOut ? '' : ' off'}${levelIn ? ' level-in' : ''}`}>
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
      {overlay.box && <div className="box-select" style={{ left: overlay.box.x, top: overlay.box.y, width: overlay.box.w, height: overlay.box.h }} />}
      {overlay.chip && (
        <div className="hint-chip" style={{ left: overlay.chip.x, top: overlay.chip.y }}>
          {overlay.chip.text}
        </div>
      )}
      {showModHint && (
        <div className="hint-chip" style={{ left: chipAt.x, top: chipAt.y }}>
          <kbd>{mod === 'ctrl' ? 'Ctrl' : 'Shift'}</kbd>
          {MOD_HINT[mod]}
        </div>
      )}
      {overdue && layout.days.length === 0 && (
        <div className="canvas-empty">
          <div className="canvas-empty-title">没有逾期的事</div>
          <div className="canvas-empty-text">过了当天还没做完的待办和购物会出现在这里</div>
        </div>
      )}
      <SelectionBar />
      <UndatedPanel
        origin={origin}
        hits={hits}
        dropping={overlay.toPanel}
        liftedId={gesture.current?.kind === 'drag' && gesture.current.fromPanel ? gesture.current.id : null}
      />
      <Popover layout={layout} view={view} size={size} />
      <QuickAttrs layout={layout} view={view} size={size} />
      <ContextMenu layout={layout} size={size} />
      <Dialog />
    </div>
  );
}
