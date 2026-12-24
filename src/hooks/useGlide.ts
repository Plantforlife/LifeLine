// 选中的那块底色：平时就在选中的那一个里面（样式里的 ::before），换了一个，新的从旧的那里滑过来。
// 所以大小、位置都不用记，排版怎么变都跟得上。

import { useLayoutEffect, useRef, type RefObject } from 'react';
import { EASE, reduced } from '../lib/motion';

export function useGlide(root: RefObject<HTMLElement | null>, selected: string, ms = 240) {
  const was = useRef<Element | null>(null);
  useLayoutEffect(() => {
    const now = root.current?.querySelector(selected) ?? null;
    const old = was.current;
    was.current = now;
    if (!now || !old || now === old || !old.isConnected || reduced()) return;
    const [a, b] = [old.getBoundingClientRect(), now.getBoundingClientRect()];
    now.animate(
      [
        { transform: `translate(${a.left - b.left}px, ${a.top - b.top}px)`, width: `${a.width}px`, height: `${a.height}px` },
        { transform: 'none', width: `${b.width}px`, height: `${b.height}px` },
      ],
      { duration: ms, easing: EASE, pseudoElement: '::before' },
    );
  });
}
