// 画布漫游：按住 W A S D 推着画布走，松手滑一小段停下；按住 Shift 走得快。拖着节点的时候也能用，落点跟着变。
// 用哪几个键、走多快、要不要，都在设置里改。

import { useEffect } from 'react';
import { keyOf, panAt, PANS } from '../lib/keys';
import { FAST, PACE, pusher } from '../lib/roam';
import { useStore } from '../store/store';
import { refs } from '../store/refs';
import type { Layout } from '../layout/layout';
import { isTyping } from '../lib/typing';
import { actOf } from './useKeyboard';

/** 所有日子占的范围（排版没变就不用再算） */
let known: { layout: Layout; x0: number; x1: number; y0: number; y1: number } | null = null;
function extent(layout: Layout) {
  if (known?.layout === layout) return known;
  const e = { layout, x0: 0, x1: 0, y0: 0, y1: 0 };
  layout.days.forEach((d, i) => {
    e.x0 = i ? Math.min(e.x0, d.x) : d.x;
    e.x1 = Math.max(e.x1, d.x + d.w);
    e.y0 = Math.min(e.y0, d.top);
    e.y1 = Math.max(e.y1, d.bottom);
  });
  return (known = e);
}

/** 走到头就停：最边上的一天到了窗口中间，不再往外走 */
function stay(d: number, pan: number, from: number, to: number, size: number, zoom: number): number {
  const max = size / 2 - from * zoom;
  const min = size / 2 - to * zoom;
  return d > 0 ? Math.max(0, Math.min(d, max - pan)) : Math.min(0, Math.max(d, min - pan));
}

export function usePanKeys() {
  useEffect(() => {
    const now = useStore.getState;
    let fast = false;
    const push = pusher(
      () => PACE[now().pace] * (fast ? FAST : 1),
      (x, y) => {
        const lay = refs.layout;
        if (!lay) return push.stop();
        if (isTyping(document.activeElement)) push.drop();
        const { panX, panY, zoom } = now().view;
        const { w, h } = refs.viewport;
        const e = extent(lay);
        const dx = stay(x, panX, e.x0, e.x1, w, zoom);
        const dy = stay(y, panY, e.y0, e.y1, h, zoom);
        if (dx || dy) now().shiftView(dx, dy);
      },
    );

    const onDown = (e: KeyboardEvent) => {
      fast = e.shiftKey;
      const st = now();
      // 回到今天：别再推着走
      if (actOf(e) === 'today') push.stop();
      const key = keyOf(e);
      const id = st.roam && key ? panAt(st.keys, key) : null;
      if (!id || refs.recording || e.repeat || e.ctrlKey || e.metaKey || e.altKey || isTyping(e.target)) return;
      if (st.dialog || st.help || st.settings || st.quickId || st.batchIds) return;
      // 菜单钉在原地，画布一动就对不上了；还在滑就停下
      st.closeMenu();
      if (!push.moving()) st.setView({});
      push.push(e.code, PANS[id]);
    };
    const onUp = (e: KeyboardEvent) => {
      fast = e.shiftKey;
      push.lift(e.code);
    };
    window.addEventListener('keydown', onDown);
    window.addEventListener('keyup', onUp);
    window.addEventListener('blur', push.drop);
    return () => {
      push.stop();
      window.removeEventListener('keydown', onDown);
      window.removeEventListener('keyup', onUp);
      window.removeEventListener('blur', push.drop);
    };
  }, []);
}
