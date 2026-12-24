import type { Anchor, View } from '../store/store';
import type { Layout } from '../layout/layout';

/**
 * 节点现在在画布上的哪一块（画布坐标）：属性面板贴着它放。
 * 大时间轴上的按排版算（滚出去了也算得出来）；未定的看它画在哪：小时间轴上的卡片、清单里的一行。
 */
export function placeOnCanvas(id: string, layout: Layout, view: View): Anchor | null {
  const b = layout.boxes.get(id);
  if (b) return { x: b.x * view.zoom + view.panX, y: b.y * view.zoom + view.panY, w: b.w * view.zoom, h: b.h * view.zoom };
  const key = CSS.escape(id);
  const el = document.querySelector(`.board [data-node-id="${key}"], .u-row[data-id="${key}"]`);
  const root = document.querySelector('.canvas')?.getBoundingClientRect();
  if (!el || !root) return null;
  const r = el.getBoundingClientRect();
  // 滚到面板外面去了：贴着面板的边
  const p = el.closest('.board, .panel-list')?.getBoundingClientRect() ?? r;
  const x = Math.min(Math.max(r.left, p.left), p.right);
  const y = Math.min(Math.max(r.top, p.top), p.bottom);
  const right = Math.max(x, Math.min(r.right, p.right));
  const bottom = Math.max(y, Math.min(r.bottom, p.bottom));
  return { x: x - root.left, y: y - root.top, w: right - x, h: bottom - y };
}
