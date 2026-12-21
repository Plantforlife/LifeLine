// 拉远时的概览：每天缩成一根细柱，主干上方、下方各一段，长度跟件数走，标出件数。

import type { LNode, NodeMap } from '../model/types';
import { getIndex } from '../model/tree';
import type { DayBox, Layout } from './layout';

export type ZoomLevel = 'full' | 'compact' | 'overview';

/**
 * 缩放档位：近看完整卡片，中等距离只剩标题，拉远是概览。
 * prev 是现在的档位：往外缩要多缩一点点才换，触控板停在分界上时不会来回跳
 */
export function zoomLevel(zoom: number, prev?: ZoomLevel): ZoomLevel {
  if (zoom >= (prev === 'full' ? 0.68 : 0.7)) return 'full';
  if (zoom >= (prev === 'full' || prev === 'compact' ? 0.435 : 0.45)) return 'compact';
  return 'overview';
}

export const OV = {
  /** 每天占多宽（世界坐标；概览档位的缩放在 0.3–0.45 之间，屏幕上大约 50–70px） */
  W: 120,
  GAP: 40,
  /** 以下是屏幕像素：概览画在不缩放的一层上，文字和柱子大小固定 */
  UNIT: 10,
  MAX: 200,
  START: 20,
};

export interface OverviewDay {
  date: string;
  label: string;
  isToday: boolean;
  x: number;
  w: number;
  above: number;
  below: number;
  done: number;
  total: number;
}

const short = (key: string, today: string) => {
  const md = `${Number(key.slice(5, 7))}/${Number(key.slice(8, 10))}`;
  return key.slice(0, 4) === today.slice(0, 4) ? md : `${key.slice(2, 4)}/${md}`;
};

export function computeOverview(nodes: NodeMap, today: string, includeToday = true): OverviewDay[] {
  const idx = getIndex(nodes);
  const dates = new Set<string>(idx.roots.keys());
  if (includeToday) dates.add(today);
  const sorted = [...dates].sort();
  let ai = sorted.indexOf(today);
  if (ai < 0) {
    ai = sorted.findIndex((d) => d > today);
    if (ai < 0) ai = sorted.length - 1;
  }
  return sorted.map((date, i) => {
    let above = 0;
    let below = 0;
    let done = 0;
    let total = 0;
    const walk = (n: LNode, side: 'above' | 'below') => {
      total += 1;
      if (side === 'above') above += 1;
      else below += 1;
      if (n.status === 'done') done += 1;
      for (const k of idx.children.get(n.id) ?? []) walk(k, side);
    };
    for (const r of idx.roots.get(date) ?? []) walk(r, r.side);
    return { date, label: short(date, today), isToday: date === today, x: (i - ai) * (OV.W + OV.GAP), w: OV.W, above, below, done, total };
  });
}

/** 柱子长度：件数越多越长，有上限 */
export const barLength = (count: number) => (count ? Math.min(OV.MAX, 8 + count * OV.UNIT) : 0);

/** 把概览包装成排版结构，让「回到今天」「方向键」等只读排版的功能照常工作 */
export function overviewAsLayout(days: OverviewDay[]): Layout {
  const dayBoxes: DayBox[] = days.map((d) => ({
    date: d.date,
    label: d.label,
    isToday: d.isToday,
    x: d.x,
    w: d.w,
    top: -OV.START - barLength(d.above),
    bottom: OV.START + barLength(d.below),
    above: null,
    below: null,
    pillW: d.w,
    columns: [],
    stacks: new Map(),
    joints: [],
    empty: d.total === 0,
  }));
  return {
    days: dayBoxes,
    dayByDate: new Map(dayBoxes.map((d) => [d.date, d])),
    boxes: new Map(),
    connectors: [],
    progress: new Map(),
    folds: new Map(),
    preview: null,
  };
}

