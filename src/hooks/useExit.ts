// 关掉的东西要退场：React 一拿掉它就没了，来不及做动画。
// 所以照着它最后的样子复制一份留在原处，点不到，也不再跟着数据变，动画走完就收掉（怎么退场写在样式里的 [data-out]）。

import { useLayoutEffect, type RefObject } from 'react';

/** 打进去的字、滚到哪了，复制的时候不会带上 */
function copy(el: HTMLElement): HTMLElement {
  const to = el.cloneNode(true) as HTMLElement;
  const all = (x: HTMLElement) => [x, ...x.querySelectorAll<HTMLElement>('*')];
  const [a, b] = [all(el), all(to)];
  const scrolled: (() => void)[] = [];
  a.forEach((from, i) => {
    const it = b[i];
    it.removeAttribute('id');
    if (from instanceof HTMLInputElement || from instanceof HTMLTextAreaElement || from instanceof HTMLSelectElement) (it as typeof from).value = from.value;
    const { scrollTop, scrollLeft } = from;
    if (scrollTop || scrollLeft) scrolled.push(() => it.scrollTo(scrollLeft, scrollTop));
  });
  to.inert = true;
  to.setAttribute('aria-hidden', 'true');
  to.dataset.out = '';
  // 放进页面里以后才滚得动
  queueMicrotask(() => queueMicrotask(() => scrolled.forEach((f) => f())));
  return to;
}

/** 同一处、同一种的别的那些：影子，还有换上来的新的 */
const others = (home: ParentNode, el: HTMLElement) => ([...home.children] as HTMLElement[]).filter((x) => x !== el && x.classList[0] === el.classList[0]);
/** 影子还在退场，又打开了一个：旧的马上收走 */
const clear = (home: ParentNode | null, el: HTMLElement) => home && others(home, el).forEach((x) => x.dataset.out === '' && x.remove());

/** 用在一打开就挂上、一关就拿掉的组件里。over：换成了同一种的另一个，旧的也退场 */
export function useExit(ref: RefObject<HTMLElement | null>, ms: number, over = false) {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    clear(el.parentNode, el);
    return () => {
      const home = el.parentNode;
      if (!home) return;
      const shade = copy(el);
      queueMicrotask(() => {
        // 其实没拿掉（开发时严格模式会装两遍），或者连外面那层都没了：不用退场
        if (el.isConnected || !home.isConnected) return;
        clear(home, el);
        // 换成了另一个（又右键了别处、来了下一条提示）：直接换，不叠在一起
        if (!over && others(home, el).length) return;
        home.appendChild(shade);
        setTimeout(() => shade.remove(), ms);
      });
    };
  }, []);
}
