// 一列行（未定的清单）：少了的在原处淡掉，剩下的滑过来补上，新来的淡进去，外面那个盒子的高低跟着走。
// 和时间轴一样（hooks/useFlow.ts），React 拿掉的那一行直接放回去淡完再扔，不用再画一遍。

import { useLayoutEffect, useRef } from 'react';
import { EASE, reduced } from '../lib/motion';

const MOVE = 260;
/** 看得见的上下多算一点，滑进来的也有来处 */
const MORE = 80;

export function Rows({ children, ...rest }: React.ComponentProps<'div'>) {
  const ref = useRef<HTMLDivElement>(null);
  const watch = useRef<MutationObserver | null>(null);
  const was = useRef<{ tops: Map<Element, number>; h: number } | null>(null);

  useLayoutEffect(() => {
    const mo = new MutationObserver(() => {});
    mo.observe(ref.current as HTMLElement, { childList: true });
    watch.current = mo;
    return () => {
      mo.disconnect();
      was.current = null;
    };
  }, []);

  useLayoutEffect(() => {
    const list = ref.current;
    const box = list?.parentElement;
    if (!list || !box) return;
    const records = watch.current?.takeRecords() ?? [];
    const a = was.current;
    // 上一次还没长完又变了：从现在的高度接着来
    const grow = box.getAnimations().find((x) => x.id === 'rows');
    const h0 = grow ? box.offsetHeight : a?.h;
    grow?.cancel();
    const h = box.offsetHeight;
    const rows = ([...list.children] as HTMLElement[]).filter((x) => x.dataset.out === undefined);
    const tops = new Map(rows.map((x) => [x as Element, x.offsetTop]));
    was.current = { tops, h };
    if (!a) return;

    const still = reduced();
    const seen = (top: number) => top > list.scrollTop - MORE && top < list.scrollTop + list.clientHeight + MORE;
    for (const [x, top] of tops) {
      const old = a.tops.get(x);
      if (old === undefined) {
        if (seen(top)) x.animate([{ opacity: 0, ...(!still && { translate: '0 -6px' }) }, {}], { duration: 220, delay: still ? 0 : 60, easing: EASE, fill: 'backwards' });
        continue;
      }
      if (still || (!seen(top) && !seen(old))) continue;
      const on = x.getAnimations().find((y) => y.id === 'rows');
      const dy = old - top + (on ? Number.parseFloat(getComputedStyle(x).translate.split(' ')[1]) || 0 : 0);
      on?.cancel();
      if (Math.abs(dy) > 0.5) x.animate([{ translate: `0 ${dy}px` }, { translate: '0 0' }], { duration: MOVE, easing: EASE, id: 'rows' });
    }

    for (const r of records)
      for (const n of r.removedNodes) {
        const x = n as HTMLElement;
        const top = a.tops.get(x);
        if (x.isConnected || x.dataset?.out !== undefined || top === undefined || !seen(top)) continue;
        x.dataset.out = '';
        x.inert = true;
        for (const y of x.querySelectorAll('[data-id]')) y.removeAttribute('data-id');
        x.style.top = `${top}px`;
        list.append(x);
        x.animate([{}, { opacity: 0, ...(!still && { translate: '0 -6px' }) }], { duration: 160, easing: EASE, fill: 'forwards' }).finished.finally(() => x.remove());
      }

    // 长满了、在里面滚的时候高低不变，用不着。滑着的行会把能滚的高度撑大，所以看最后一行停在哪
    const last = rows[rows.length - 1];
    const full = !!last && last.offsetTop + last.offsetHeight > list.clientHeight;
    if (still || full || h0 === undefined || Math.abs(h0 - h) < 1) return;
    box.animate([{ height: `${h0}px` }, { height: `${h}px` }], { duration: MOVE, easing: EASE, id: 'rows' });
    // 还没长够高的时候别闪出滚动条
    list.animate([{ overflowY: 'hidden' }, { overflowY: 'hidden' }], { duration: MOVE });
  });

  return (
    <div ref={ref} {...rest}>
      {children}
    </div>
  );
}
