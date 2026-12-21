import type { Layout } from './layout';

export type Dir = 'up' | 'down' | 'left' | 'right';

/**
 * 方向键：在该方向上找最近的节点。
 * 用边缘而不是中心比较，这样同一叠里宽窄不一的节点不会被当成"在右边"。
 */
export function navigate(layout: Layout, fromId: string, dir: Dir): string | null {
  const f = layout.boxes.get(fromId);
  if (!f) return null;
  let best: string | null = null;
  let bestScore = Infinity;
  for (const b of layout.boxes.values()) {
    if (b.id === fromId) continue;
    let primary: number;
    let secondary: number;
    switch (dir) {
      case 'down':
        primary = b.y - (f.y + f.h);
        secondary = Math.abs(b.x - f.x);
        break;
      case 'up':
        primary = f.y - (b.y + b.h);
        secondary = Math.abs(b.x - f.x);
        break;
      case 'right':
        primary = b.x - (f.x + f.w);
        secondary = Math.abs(b.y + b.h / 2 - (f.y + f.h / 2));
        break;
      default:
        primary = f.x - (b.x + b.w);
        secondary = Math.abs(b.y + b.h / 2 - (f.y + f.h / 2));
    }
    if (primary < -2) continue;
    const score = Math.max(0, primary) + secondary * 2;
    if (score < bestScore) {
      bestScore = score;
      best = b.id;
    }
  }
  return best;
}
