// 视图（平移 + 缩放）的计算：动画每一步走到哪、到没到，以及换了排版以后怎么让指针下的东西留在原处。
// 屏幕坐标 = 世界坐标 × zoom + pan。

import { dayAtX, type DayBox, type Layout, type NodeBox } from './layout';

export interface View {
  panX: number;
  panY: number;
  zoom: number;
}

export interface Point {
  x: number;
  y: number;
}

/**
 * 从 a 走到 b 的第 t 份（0–1）。比例按倍数走，平移跟着比例走：
 * 缩放时指针下的那一点从头到尾不动。两个各走各的，离今天越远的地方晃得越厉害
 */
export function lerpView(a: View, b: View, t: number): View {
  const r = Math.log(b.zoom / a.zoom);
  const f = Math.abs(r) < 1e-9 ? t : Math.expm1(r * t) / Math.expm1(r);
  return { zoom: a.zoom * Math.exp(r * t), panX: a.panX + (b.panX - a.panX) * f, panY: a.panY + (b.panY - a.panY) * f };
}

/** 从 a 到 b，视口里的东西最多还要挪多少屏幕像素（看四个角）：离今天多远都一样准 */
export function viewGap(a: View, b: View, w: number, h: number): number {
  const k = b.zoom / a.zoom;
  const off = (p: number, from: number, to: number) => Math.abs((p - from) * k + to - p);
  return Math.max(off(0, a.panX, b.panX), off(w, a.panX, b.panX), off(0, a.panY, b.panY), off(h, a.panY, b.panY));
}

/** 以屏幕上的 p 为中心，缩放到 zoom：p 对着的那一点不动 */
export function zoomAround(v: View, p: Point, zoom: number): View {
  const k = zoom / v.zoom;
  return { zoom, panX: p.x - (p.x - v.panX) * k, panY: p.y - (p.y - v.panY) * k };
}

/** 视口现在对着画布上的哪一块（世界坐标：左、上、右、下） */
export const seen = (v: View, w: number, h: number): [number, number, number, number] => [-v.panX / v.zoom, -v.panY / v.zoom, (w - v.panX) / v.zoom, (h - v.panY) / v.zoom];

/** 世界坐标整体挪了 d（换了一种排版）：平移跟着补上，屏幕上看不出来 */
export const rebase = (v: View, d: Point): View => ({ zoom: v.zoom, panX: v.panX - d.x * v.zoom, panY: v.panY - d.y * v.zoom });

/** 一段 [a, a + n] 里的点换到 [b, b + m] 里：里面按比例，外面离边多远还是多远 */
const along = (v: number, a: number, n: number, b: number, m: number) =>
  v <= a ? b + v - a : v >= a + n ? b + m + v - a - n : b + ((v - a) / n) * m;

/**
 * 换了一种排版（缩放换档）：画布上的一点在新排版里对应哪里。
 * 指针下（或者同一天里离它最近）的卡片还在指针下；离主干更近就按主干算，左右按这一天里的比例
 */
export function samePlace(from: Layout, to: Layout, p: Point): Point {
  const a = dayAtX(from, p.x);
  const b = a && to.dayByDate.get(a.date);
  if (!a || !b) return p;
  let near: NodeBox | null = null;
  let best = Math.abs(p.y);
  for (const list of a.stacks.values())
    for (const c of list) {
      if (!to.boxes.has(c.id)) continue;
      const d = Math.hypot(Math.max(c.x - p.x, 0, p.x - c.x - c.w), Math.max(c.y - p.y, 0, p.y - c.y - c.h));
      if (d < best) {
        best = d;
        near = c;
      }
    }
  if (!near) return { x: along(p.x, a.x, a.w, b.x, b.w), y: p.y };
  const n = to.boxes.get(near.id) as NodeBox;
  return { x: along(p.x, near.x, near.w, n.x, n.w), y: along(p.y, near.y, near.h, n.y, n.h) };
}

/**
 * 别处改的换上来，排版变了：整张画布挪多少（世界坐标），眼前的东西才留在原处。
 * 正在写的（hold）看得见就认它；不然认今天，再不然认离中间最近的那一天。
 * 上下一般不挪，主干是大家的准绳；滚远了看不见主干时，才认离中间最近的那张卡片
 */
export function stayPut(from: Layout, to: Layout, v: View, w: number, h: number, hold: string | null): Point {
  const [x0, y0, x1, y1] = seen(v, w, h);
  const inside = (b: { x: number; w: number }) => b.x + b.w > x0 && b.x < x1;
  const held = hold ? from.boxes.get(hold) : undefined;
  const then = held && to.boxes.get(held.id);
  if (held && then && inside(held) && held.y + held.h > y0 && held.y < y1) return { x: then.x - held.x, y: then.y - held.y };

  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  let day: DayBox | null = null;
  let best = Infinity;
  for (const d of from.days) {
    if (!inside(d) || !to.dayByDate.has(d.date)) continue;
    const off = d.isToday ? -1 : Math.abs(d.x + d.w / 2 - cx);
    if (off < best) {
      best = off;
      day = d;
    }
  }
  if (!day) return { x: 0, y: 0 };
  const x = (to.dayByDate.get(day.date) as DayBox).x - day.x;
  if (y0 <= 0 && y1 >= 0) return { x, y: 0 };

  let y = 0;
  best = Infinity;
  for (const d of from.days) {
    if (!inside(d)) continue;
    for (const list of d.stacks.values())
      for (const b of list) {
        const n = to.boxes.get(b.id);
        if (n?.date !== b.date) continue;
        const off = Math.hypot(b.x + b.w / 2 - cx, b.y + b.h / 2 - cy);
        if (off < best) {
          best = off;
          y = n.y - b.y;
        }
      }
  }
  return { x, y };
}

/**
 * 画布按哪个比例画（now 是现在这张图的）。缩放时不是每帧重画，而是拿一张画好的图放大缩小（显卡做，很快）。
 * 一起步就按要停的比例 aim 画：图在动的时候虚一点看不出来，停下来正好是清楚的，不会先虚后实跳一下。
 * 要停的地方离得太远（一口气滚好多格）时先画个近的，不然会糊成一片
 */
export function rasterScale(now: number, zoom: number, aim: number): number {
  const best = Math.min(zoom * 1.5, Math.max(zoom / 1.35, aim));
  if (best === aim) return aim;
  return now > zoom * 1.7 || now < zoom / 1.5 ? best : now;
}
