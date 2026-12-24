/** 全程序的动画只用这一条曲线，和 tokens.css 的 --ease 一样 */
export const EASE = 'cubic-bezier(0.22, 1, 0.36, 1)';

/** 系统里开了「减少动画」：位移都不要，只留淡入淡出 */
export const reduced = (): boolean => typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/** 换了地方：从原来那里滑过来（dx、dy 是原来的比现在的偏了多少）。上一次还没滑完就从半路接着走 */
export function slideFrom(el: HTMLElement, dx: number, dy: number, ms = 260) {
  if (reduced()) return;
  const [x, y] = getComputedStyle(el).translate.split(' ').map((s) => parseFloat(s) || 0);
  el.animate([{ translate: `${x + dx}px ${(y || 0) + dy}px` }, { translate: '0 0' }], { id: 'slide', duration: ms, easing: EASE });
}
