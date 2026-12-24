// 换远近的动画。近处一天是一叠卡片，总览里一天是一行：卡片收进那一行，或者从那一行里铺开，
// 日子跟着往中间聚拢、往两头散开。两档里卡片都在的（只剩标题那一档）就各自滑到新位置。
// 用法：换之前 zoomFrom()，换完、滚到位以后叫返回的那个。

import { daysBetweenTops } from './flip';
import { reduced, type Level } from './ui';

export const MS = 440;
const EASE = 'cubic-bezier(0.22, 1, 0.36, 1)';
/** 从屏幕外面来的、到外面去的，最多走这么多屏：不然一闪就过去了 */
const FAR = 1.1;

/** 换掉的那些（卡片、总览里的一行）留一份影子，好让它们收进去、淡掉 */
let layer: HTMLElement | null = null;

const pillOf = (day: Element) => day.querySelector<HTMLElement>('.pill') as HTMLElement;
const middle = (r: DOMRect) => r.top + r.height / 2;
const clamp = (v: number, max: number) => Math.max(-max, Math.min(max, v));

export function zoomFrom(box: HTMLElement, from: Level, to: Level): () => void {
  const list = box.firstElementChild as HTMLElement;
  layer?.remove();
  layer = null;
  if (reduced()) return () => void list.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 160, easing: 'ease-out' });

  const view = box.getBoundingClientRect();
  const seen = (y: number) => y > view.top - 40 && y < view.bottom + 40;
  const old = new Map<string, { x: number; y: number }>();
  for (const el of list.querySelectorAll<HTMLElement>('[data-flip]')) {
    const r = el.getBoundingClientRect();
    old.set(el.dataset.flip as string, { x: r.left, y: el.dataset.flip?.[0] === 'd' ? middle(r) : r.top });
  }

  const ghosts: { el: HTMLElement; date: string; x: number; y: number }[] = [];
  if (from === 'days' || to === 'days') {
    const next = document.createElement('div');
    next.className = 'zoom';
    next.setAttribute('aria-hidden', 'true');
    for (const day of daysBetweenTops(list, box.scrollTop, box.scrollTop + box.clientHeight)) {
      for (const el of day.querySelectorAll<HTMLElement>(from === 'days' ? '.line-in' : '.row > .card')) {
        const r = el.getBoundingClientRect();
        if (r.bottom < view.top || r.top > view.bottom) continue;
        const copy = el.cloneNode(true) as HTMLElement;
        copy.dataset.level = from;
        Object.assign(copy.style, { position: 'absolute', left: `${r.left - view.left}px`, top: `${r.top - view.top}px`, width: `${el.offsetWidth}px`, height: `${el.offsetHeight}px`, margin: '0' });
        next.append(copy);
        ghosts.push({ el: copy, date: day.dataset.date as string, x: r.left, y: middle(r) });
      }
    }
    layer = next;
  }
  // 上一次还没走完：位置量好了，停掉它
  for (const a of list.getAnimations({ subtree: true })) if (a.id === 'zoom') a.cancel();

  return () => {
    const go = (el: Element, frames: Keyframe[], more: KeyframeAnimationOptions = {}) => el.animate(frames, { duration: MS, easing: EASE, id: 'zoom', ...more });
    const fade = (el: Element, delay = 90) => go(el, [{ opacity: 0 }, { opacity: 1 }], { duration: 260, delay, easing: 'ease-out', fill: 'backwards' });
    const far = view.height * FAR;
    const at = new Map<string, { x: number; y: number; day: HTMLElement }>();
    // 先量完，再一起动
    for (const day of list.children as HTMLCollectionOf<HTMLElement>) {
      const r = pillOf(day).getBoundingClientRect();
      at.set(day.dataset.date as string, { x: r.left, y: middle(r), day });
    }
    const rows = new Map<HTMLElement, { x: number; y: number }>();
    if (to !== 'days')
      for (const { y, day } of at.values()) {
        if (y > view.bottom + 40) break;
        for (const row of day.querySelectorAll<HTMLElement>('.row, .none')) {
          const r = row.getBoundingClientRect();
          if (seen(r.top) || seen(r.bottom)) rows.set(row, { x: r.left, y: r.top });
        }
      }

    for (const [date, { x, y, day }] of at) {
      const was = old.get(`d:${date}`);
      const here = seen(y) || [...day.children].some((el) => rows.has(el as HTMLElement));
      if (!here && !(was && seen(was.y))) continue;
      if (!was) {
        fade(day);
        continue;
      }
      // 从新位置看，原来在哪；去屏幕外面的走开一屏就行
      const d = was.y - y;
      const start = seen(was.y) ? d : clamp(d, far);
      const end = here ? 0 : d - clamp(d, far);
      if (start || end) go(day, [{ transform: `translateY(${start}px)` }, { transform: end ? `translateY(${end}px)` : 'none' }]);
      if (was.x !== x) go(pillOf(day), [{ transform: `translateX(${was.x - x}px)` }, { transform: 'none' }]);
      if (to === 'days') for (const el of day.querySelectorAll('.bead, .sum, .num, .month-name')) fade(el);
      else if (from === 'days') {
        let i = 0;
        for (const row of day.querySelectorAll<HTMLElement>('.row, .none')) {
          const p = rows.get(row);
          if (!p) go(row, [{ opacity: 0 }, { opacity: 0 }]);
          else go(row, [{ transform: `translateY(${y - p.y - 14}px) scale(0.94)`, opacity: 0 }, { transform: 'none', opacity: 1 }], { delay: Math.min(i++, 8) * 14, fill: 'backwards' });
        }
      } else {
        // 只剩标题 ↔ 整张卡片：日子已经带着它走了一段，剩下的自己走
        for (const row of day.querySelectorAll<HTMLElement>('.row')) {
          const p = rows.get(row);
          const o = old.get(row.dataset.flip ?? '');
          if (p && o) go(row, [{ transform: `translate(${o.x - p.x}px, ${o.y - was.y - (p.y - y)}px)` }, { transform: 'none' }]);
        }
      }
    }

    if (!layer) return;
    const mine = layer;
    box.after(mine);
    const done = ghosts.map(({ el, date, x, y }) => {
      const p = at.get(date);
      const into = p && (to === 'days' ? { x: (p.day.querySelector('.sum') ?? p.day).getBoundingClientRect().left - x, y: p.y - y } : { x: 0, y: clamp(p.y - y, far) });
      const end = into ? `translate(${into.x}px, ${into.y}px) scale(${to === 'days' ? 0.55 : 1})` : 'none';
      return to === 'days'
        ? go(el, [{ transform: 'none', opacity: 1 }, { opacity: 0, offset: 0.9 }, { transform: end, opacity: 0 }], { fill: 'forwards' })
        : go(el, [{ transform: 'none', opacity: 1 }, { opacity: 0, offset: 0.6 }, { transform: end, opacity: 0 }], { fill: 'forwards' });
    });
    void Promise.all(done.map((a) => a.finished)).then(
      () => {
        mine.remove();
        if (layer === mine) layer = null;
      },
      () => {},
    );
  };
}
