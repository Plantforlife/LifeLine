// 换一个地方靠：按住「未定」的标题条（收着的时候就是那颗胶囊）拖，松手滑到最近的那个位置，Esc 放回原处。
// 设置里点一下换了位置，也从原来那里滑过去。

import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { DOCKS, dockOrigin, nearest, type Box, type Dock } from '../lib/dock';
import { slideFrom } from '../lib/motion';
import { refs } from '../store/refs';
import { useStore } from '../store/store';

/** 拖开这么远才算拖，不然就是点一下 */
const LOOSE = 5;

/** ghost：松手会放到哪一块（没在拖是 null）；grab：接到标题条的 onPointerDown 上 */
export function useDocking(box: RefObject<HTMLElement | null>, at: Dock, shape: string): { ghost: Box | null; grab: (e: React.PointerEvent) => void } {
  const [ghost, setGhost] = useState<Box | null>(null);

  // 提示条、开合的动画也要知道它在哪（app.css）
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.dataset.dock = at;
    root.dataset.panel = shape;
    root.style.setProperty('--dock', dockOrigin(at));
  }, [at, shape]);
  useEffect(
    () => () => {
      delete document.documentElement.dataset.dock;
      delete document.documentElement.dataset.panel;
    },
    [],
  );

  // 换位置之前在哪：store 一改就记下，这时画面还是旧的
  const from = useRef<DOMRect | null>(null);
  useEffect(
    () =>
      useStore.subscribe((s, p) => {
        if (s.dock !== p.dock) from.current = box.current?.getBoundingClientRect() ?? null;
      }),
    [box],
  );
  useLayoutEffect(() => {
    const [a, el] = [from.current, box.current];
    from.current = null;
    if (!a || !el) return;
    const b = el.getBoundingClientRect();
    slideFrom(el, a.x - b.x, a.y - b.y, 360);
  }, [at, box]);

  const grab = (e: React.PointerEvent) => {
    const el = box.current;
    const held = e.currentTarget as HTMLElement;
    if (e.button !== 0 || !el || (e.target as HTMLElement).closest('.icon-btn, .selbar')) return;
    const [x, y] = [e.clientX, e.clientY];
    const spotOf = (d: Dock) => {
      el.dataset.dock = d;
      return { d, x: el.offsetLeft, y: el.offsetTop, w: el.offsetWidth, h: el.offsetHeight };
    };
    let spots: (Box & { d: Dock })[] = [];
    let here: Box = spotOf(at);
    let to: Dock | null = null;
    let [dx, dy] = [0, 0];

    const move = (m: PointerEvent) => {
      [dx, dy] = [m.clientX - x, m.clientY - y];
      if (!to) {
        if (Math.hypot(dx, dy) < LOOSE) return;
        // 每个位置各量一遍：靠左右两边时窄一点、高一点
        spots = DOCKS.map(spotOf);
        here = spotOf(at);
        el.dataset.held = '';
      }
      el.style.translate = `${dx}px ${dy}px`;
      const near = nearest({ ...here, x: here.x + dx, y: here.y + dy }, spots);
      if (near.d === to) return;
      to = near.d;
      setGhost(near);
    };
    const stop = new AbortController();
    const esc = refs.cancelGesture;
    const end = (put: boolean) => {
      if (stop.signal.aborted) return;
      stop.abort();
      refs.cancelGesture = esc;
      if (!to) return;
      setGhost(null);
      if (put) useStore.getState().setDock(to);
      delete el.dataset.held;
      el.style.translate = '';
      if (!put || to === at) slideFrom(el, dx, dy, 360);
      // 拖完松手不算点了一下胶囊
      const click = (c: Event) => c.stopPropagation();
      held.addEventListener('click', click, { capture: true, once: true });
      setTimeout(() => held.removeEventListener('click', click, { capture: true }));
    };
    refs.cancelGesture = () => {
      if (!to) return esc?.() ?? false;
      end(false);
      return true;
    };
    held.setPointerCapture(e.pointerId);
    held.addEventListener('pointermove', move, { signal: stop.signal });
    held.addEventListener('pointercancel', () => end(false), { signal: stop.signal });
    held.addEventListener('lostpointercapture', () => end(true), { signal: stop.signal });
  };

  return { ghost, grab };
}
