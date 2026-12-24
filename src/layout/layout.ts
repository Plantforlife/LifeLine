// 排版：把节点算成世界坐标里的盒子。
// 主干是 y = 0 的横线；今天的框左边是 x = 0，之后的日子往右排，之前的往左排。
// 这样改动过去某天的内容只会推动更早的日子，今天附近的视图不会跳。
// 每天的框分成主干上方、下方两块，不横穿主干；每列有一根竖线从主干长出来连到各个节点。
// 还没定日子的（undated）也用它排：「日子」换成没想好、最近、过阵子、以后这几栏，都在主干下方。

import type { LNode, NodeMap, Side } from '../model/types';
import { byOrder, getIndex, subtree, type TreeIndex } from '../model/tree';
import { WHENS, whenKey, whenOf } from '../model/when';
import { progressOf } from '../model/actions';
import { dayLabel } from '../lib/dates';
import { FIRST_LINE, L } from './constants';
import { COMPACT_H, compactSize, nodeSize, textWidth } from './measure';

export interface NodeBox {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  depth: number;
  date: string;
  colIndex: number;
  colValue: number;
  side: Side;
  parentId: string | null;
}

export interface ColumnBox {
  value: number;
  index: number;
  x: number;
  w: number;
}

export interface FrameBox {
  top: number;
  bottom: number;
}

export interface DayBox {
  date: string;
  /** 未定的小时间轴：这是大概什么时候的哪一栏（真的日子没有这一项） */
  when?: number;
  label: string;
  isToday: boolean;
  x: number;
  w: number;
  /** 整天占的上下范围（落点计算用） */
  top: number;
  bottom: number;
  /** 主干上方、下方的框；那一侧没有节点就是 null */
  above: FrameBox | null;
  below: FrameBox | null;
  pillW: number;
  columns: ColumnBox[];
  /** key = stackKey(列序号, 侧)，盒子按从主干往外的顺序 */
  stacks: Map<string, NodeBox[]>;
  /** 竖线和主干的交点。col：哪一列的（列挪了，它跟着滑过去） */
  joints: { col: number; x: number }[];
  empty: boolean;
}

export interface Connector {
  id: string;
  d: string;
  date: string;
  kind: 'spine' | 'child';
  /** 从哪长出来、往下还是往上、连到哪几个节点：多一根少一根时，折线照着它从原来的样子变过去（useFlow.ts） */
  x: number;
  y: number;
  dir: 1 | -1;
  to: { id: string; x: number; y: number }[];
}

export interface Layout {
  days: DayBox[];
  dayByDate: Map<string, DayBox>;
  boxes: Map<string, NodeBox>;
  connectors: Connector[];
  /** 节点 id -> 「2/3」 */
  progress: Map<string, string>;
  /** 有子项的节点 -> 收起时藏了几个（连同下面各层）；展开着是 0。逾期画布里不能收起，没有这一项 */
  folds: Map<string, number>;
  /** 预览小节点的位置；不在 boxes、stacks 里，落点计算碰不到它 */
  preview: NodeBox | null;
}

export interface LayoutOptions {
  today: string;
  /** 实际量到的卡片高度 */
  heights?: Record<string, number>;
  showProgress: boolean;
  /** 今天没事也显示（逾期画布里不显示今天） */
  includeToday?: boolean;
  /** 标题前的父节点路径（逾期画布用） */
  crumbs?: Map<string, string>;
  /** 中等缩放：卡片只剩一行标题 */
  compact?: boolean;
  /** 正在编辑的卡片：宽度跟着编辑框里的文字走（不比原来窄） */
  editing?: { id: string; w: number };
  /** 拖到另一个节点上时预览的小节点：真的排进它子项的最后，后面的节点让开 */
  preview?: { parentId: string; w: number };
  /** 没事也显示的日子（跳到一个还没有事的日子时） */
  extraDays?: string[];
  /** 排还没定日子的那些：固定这几栏，空着的也在 */
  undated?: boolean;
}

/** 预览小节点的 id（不是真的节点） */
export const PREVIEW_ID = '__preview__';

export const stackKey = (colIndex: number, side: Side): string => `${colIndex}:${side}`;

interface Item {
  node: LNode;
  depth: number;
  w: number;
  h: number;
}

interface ColPlan {
  value: number;
  below: Item[];
  above: Item[];
  w: number;
}

interface DayPlan {
  date: string;
  when?: number;
  label: string;
  cols: ColPlan[];
  w: number;
  pillW: number;
}

/** 一根竖线加若干横向短线；最后一个拐角是圆角。targets 按离起点由近到远排 */
export function branchPath(x: number, y0: number, targets: { x: number; y: number }[], dir: 1 | -1): string {
  const last = targets[targets.length - 1];
  const r = Math.max(0, Math.min(L.ELBOW_R, Math.abs(last.y - y0), last.x - x));
  let d = `M${x} ${y0}V${last.y - dir * r}Q${x} ${last.y} ${x + r} ${last.y}H${last.x}`;
  for (let i = 0; i < targets.length - 1; i++) d += `M${x} ${targets[i].y}H${targets[i].x}`;
  return d;
}

/**
 * 卡片估算尺寸按节点对象缓存：状态是不可变更新，没改过的节点还是同一个对象，
 * 每次排版就不用把几千张卡片的文字重新量一遍。进度、路径变了才重算。
 * 完整的和只剩标题的各存一份，缩放时来回切不用重新量。
 */
type Size = { key: string; w: number; h: number };
const fullSizes = new WeakMap<LNode, Size>();
const compactSizes = new WeakMap<LNode, Size>();

function estimateSize(n: LNode, progress: string | null, crumb: string | undefined, compact: boolean): { w: number; h: number } {
  const cache = compact ? compactSizes : fullSizes;
  // 只剩标题时不显示进度
  const key = `${compact ? '' : (progress ?? '')}|${crumb ?? ''}`;
  const hit = cache.get(n);
  if (hit && hit.key === key) return hit;
  const s = compact ? compactSize(n, crumb) : nodeSize(n, progress, crumb);
  const v = { key, w: s.w, h: s.h };
  cache.set(n, v);
  return v;
}

function planDay(idx: TreeIndex, date: string, opts: LayoutOptions, progress: Map<string, string>, when?: number): DayPlan {
  const undated = when !== undefined;
  const roots = undated ? idx.undated.filter((r) => whenOf(r) === when) : (idx.roots.get(date) ?? []);
  // 还没定日子的一栏就是一列，都在主干下方
  const at = (r: LNode): { col: number; side: Side } => (undated ? { col: when, side: 'below' } : r);
  const values = [...new Set(roots.map((r) => at(r).col))].sort((a, b) => a - b);
  const sizeOf = (n: LNode) => {
    const est = estimateSize(n, progress.get(n.id) ?? null, opts.crumbs?.get(n.id), !!opts.compact);
    const ed = opts.editing?.id === n.id ? opts.editing : null;
    // 中等缩放时编辑中的卡片显示完整内容，高度用量到的
    const h = opts.compact && !ed ? est.h : (opts.heights?.[n.id] ?? est.h);
    return { w: ed ? Math.max(est.w, ed.w) : est.w, h };
  };
  const cols: ColPlan[] = values.map((value) => {
    const stack = (side: Side): Item[] => {
      const items: Item[] = [];
      const walk = (n: LNode, depth: number) => {
        const s = sizeOf(n);
        items.push({ node: n, depth, w: s.w, h: s.h });
        if (!n.collapsed) for (const k of idx.children.get(n.id) ?? []) walk(k, depth + 1);
        // 预览的小节点排在子项最后；不比父节点的右边宽，列宽就不会跟着变
        const pv = opts.preview;
        if (pv && pv.parentId === n.id) {
          const w = Math.max(72, Math.min(pv.w, s.w - L.INDENT));
          items.push({ node: { ...n, id: PREVIEW_ID, parentId: n.id, collapsed: true }, depth: depth + 1, w, h: L.MINI_H });
        }
      };
      roots
        .filter((r) => at(r).col === value && at(r).side === side)
        .sort(byOrder)
        .forEach((r) => walk(r, 0));
      return items;
    };
    const below = stack('below');
    const above = stack('above');
    const w = Math.max(0, ...below.map((it) => it.depth * L.INDENT + it.w), ...above.map((it) => it.depth * L.INDENT + it.w));
    return { value, below, above, w };
  });
  const label = undated ? WHENS[when].label : dayLabel(date, opts.today);
  const pillW = Math.ceil(textWidth(label, 12)) + L.PILL_PAD_X * 2;
  const content = cols.reduce((s, c) => s + c.w, 0) + Math.max(0, cols.length - 1) * L.COL_GAP;
  let w = Math.max(content + L.FRAME_PAD_X * 2, pillW + L.FRAME_PAD_X * 2);
  if (!cols.length) w = Math.max(w, undated ? L.WHEN_EMPTY_W : L.EMPTY_W);
  return { date, when, label, cols, w, pillW };
}

export function computeLayout(nodes: NodeMap, opts: LayoutOptions): Layout {
  const idx = getIndex(nodes);

  const progress = new Map<string, string>();
  const folds = new Map<string, number>();
  for (const pid of idx.children.keys()) {
    const n = nodes[pid];
    if (!n || (n.date === null) !== !!opts.undated) continue;
    if (!opts.crumbs) folds.set(pid, n.collapsed ? subtree(nodes, pid).length - 1 : 0);
    if (!opts.showProgress && !n.collapsed) continue;
    const p = progressOf(nodes, pid);
    if (p) progress.set(pid, `${p.done}/${p.total}`);
  }

  const dates = new Set<string>(opts.undated ? WHENS.map((x) => whenKey(x.col)) : idx.roots.keys());
  if (!opts.undated && opts.includeToday !== false) dates.add(opts.today);
  for (const d of opts.extraDays ?? []) dates.add(d);
  const sorted = [...dates].sort();
  const plans = opts.undated ? WHENS.map((x) => planDay(idx, whenKey(x.col), opts, progress, x.col)) : sorted.map((d) => planDay(idx, d, opts, progress));
  const gap = opts.undated ? L.WHEN_GAP : L.DAY_GAP;

  // 锚点：今天；不显示今天时用今天之后最近的一天，都在今天之前就用最后一天。未定的从第一栏开始往右排
  let ai = opts.undated ? 0 : sorted.indexOf(opts.today);
  if (ai < 0) {
    ai = sorted.findIndex((d) => d > opts.today);
    if (ai < 0) ai = sorted.length - 1;
  }
  const xs: number[] = new Array(sorted.length).fill(0);
  for (let i = ai + 1; i < sorted.length; i++) xs[i] = xs[i - 1] + plans[i - 1].w + gap;
  for (let i = ai - 1; i >= 0; i--) xs[i] = xs[i + 1] - gap - plans[i].w;

  const boxes = new Map<string, NodeBox>();
  const connectors: Connector[] = [];
  const link = (id: string, date: string, kind: Connector['kind'], x: number, y: number, dir: 1 | -1, to: Connector['to']) =>
    connectors.push({ id, date, kind, d: branchPath(x, y, to, dir), x, y, dir, to });
  let preview: NodeBox | null = null;
  const days: DayBox[] = [];
  const dayByDate = new Map<string, DayBox>();
  const firstLine = opts.compact ? COMPACT_H / 2 : FIRST_LINE;

  plans.forEach((plan, di) => {
    const dx = xs[di];
    const stacks = new Map<string, NodeBox[]>();
    const columns: ColumnBox[] = [];
    const joints: DayBox['joints'] = [];
    let aboveTop = 0;
    let belowBottom = 0;
    let cx = dx + L.FRAME_PAD_X;

    plan.cols.forEach((c, ci) => {
      columns.push({ value: c.value, index: ci, x: cx, w: c.w });
      const spineX = cx - L.SPINE_GAP;
      let hasRoots = false;
      for (const side of ['below', 'above'] as Side[]) {
        const dir = side === 'below' ? 1 : -1;
        const list = side === 'below' ? c.below : c.above;
        const out: NodeBox[] = [];
        let pv: NodeBox | null = null;
        let cursor = dir * L.TRUNK_GAP;
        for (const it of list) {
          const y = side === 'below' ? cursor : cursor - it.h;
          const b: NodeBox = {
            id: it.node.id,
            x: cx + it.depth * L.INDENT,
            y,
            w: it.w,
            h: it.h,
            depth: it.depth,
            date: plan.date,
            colIndex: ci,
            colValue: c.value,
            side,
            parentId: it.depth > 0 ? it.node.parentId : null,
          };
          // 预览的小节点占位置、画折线，但不进 boxes、stacks（落点计算、框选都碰不到它）
          if (b.id === PREVIEW_ID) pv = preview = b;
          else {
            out.push(b);
            boxes.set(b.id, b);
          }
          cursor = side === 'below' ? y + it.h + L.V_GAP : y - L.V_GAP;
          aboveTop = Math.min(aboveTop, y);
          belowBottom = Math.max(belowBottom, y + it.h);
        }
        stacks.set(stackKey(ci, side), out);

        // 从主干长出的竖线，连到这一叠的每个根节点
        const roots = out.filter((b) => b.depth === 0);
        if (roots.length) {
          hasRoots = true;
          link(`spine:${plan.date}:${c.value}:${side}`, plan.date, 'spine', spineX, 0, dir, roots.map((b) => ({ id: b.id, x: b.x, y: b.y + firstLine })));
        }

        // 父节点到子项的折线，每个父节点一条
        const childrenOf = new Map<string, NodeBox[]>();
        for (const b of pv ? [...out, pv] : out) {
          if (!b.parentId) continue;
          const list2 = childrenOf.get(b.parentId);
          if (list2) list2.push(b);
          else childrenOf.set(b.parentId, [b]);
        }
        for (const [pid, kidsBoxes] of childrenOf) {
          const p = boxes.get(pid);
          if (!p) continue;
          // 预览的小节点只有一行小字，连到它的中间
          const to = kidsBoxes.map((b) => ({ id: b.id, x: b.x, y: b.y + (b.id === PREVIEW_ID ? b.h / 2 : firstLine) }));
          link(`child:${pid}`, plan.date, 'child', p.x + L.ELBOW_X, side === 'below' ? p.y + p.h : p.y, dir, to);
        }
      }
      if (hasRoots) joints.push({ col: c.value, x: spineX });
      cx += c.w + L.COL_GAP;
    });

    const empty = plan.cols.length === 0;
    const hasAbove = plan.cols.some((c) => c.above.length > 0);
    const hasBelow = plan.cols.some((c) => c.below.length > 0);
    const above: FrameBox | null = hasAbove ? { top: aboveTop - L.FRAME_PAD_Y, bottom: -L.FRAME_EDGE } : null;
    const below: FrameBox | null = hasBelow
      ? { top: L.FRAME_EDGE, bottom: belowBottom + L.FRAME_PAD_Y }
      : empty
        ? { top: L.FRAME_EDGE, bottom: L.EMPTY_BELOW }
        : null;

    const day: DayBox = {
      date: plan.date,
      when: plan.when,
      label: plan.label,
      isToday: plan.date === opts.today,
      x: dx,
      w: plan.w,
      top: above ? above.top : -L.PILL_H / 2,
      bottom: below ? below.bottom : L.PILL_H / 2,
      above,
      below,
      pillW: plan.pillW,
      columns,
      stacks,
      joints,
      empty,
    };
    days.push(day);
    dayByDate.set(day.date, day);
  });

  return { days, dayByDate, boxes, connectors, progress, folds, preview };
}

/** 世界坐标 x 处（或离它最近）的那一天 */
export function dayAtX(layout: Layout, x: number): DayBox | null {
  let best: DayBox | null = null;
  let bd = Infinity;
  for (const d of layout.days) {
    const dist = x < d.x ? d.x - x : x > d.x + d.w ? x - (d.x + d.w) : 0;
    if (dist < bd) {
      bd = dist;
      best = d;
    }
  }
  return best;
}
