// 换一页、未定面板变大变小：浏览器给旧的拍一张照，新的直接换好，两张一起动（View Transitions），怎么动写在 app.css。
// 拍照要等下一帧，所以换的事不是马上做的；还没轮到又来了一次，就先把前面那次做完，次序不会乱。

import { flushSync } from 'react-dom';

let waiting: (() => void) | null = null;
let turns = 0;

/** next、prev：换到右边、左边的那一页；panel：未定面板。steps 一步一步来，每一步画完了才走下一步（后面的要用前面排好的版） */
export function turn(kind: 'next' | 'prev' | 'panel', ...steps: (() => void)[]): void {
  waiting?.();
  const all = () => {
    waiting = null;
    for (const step of steps) flushSync(step);
  };
  // 窗口最小化着，或者浏览器没有这个本事：直接换好
  if (typeof document === 'undefined' || !document.startViewTransition || document.hidden) return all();
  const run = () => waiting === run && all();
  waiting = run;
  const mine = ++turns;
  const html = document.documentElement;
  html.dataset.turn = kind;
  const t = document.startViewTransition(run);
  t.ready.catch(() => {});
  t.finished.finally(() => {
    if (mine === turns) delete html.dataset.turn;
  });
}
