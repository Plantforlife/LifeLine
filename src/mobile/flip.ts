// 位置变了以后，让看得见的那些从原来的地方滑到新地方（换顺序、改日期、收起、捏合换档、给键盘让位都用它）；
// 删掉的、收起来的在原处淡掉，新来的淡进来。
// 用法：改之前 capture()，改完、画好以后 play()。

import type { NodeMap } from '../model/types';
import { useStore } from '../store/store';
import { EASE, reduced } from '../lib/motion';

interface At {
  x: number;
  y: number;
}

interface Was extends At {
  w: number;
  h: number;
  el: HTMLElement;
}

let before: { at: Map<string, At | Was>; nodes: NodeMap; level?: string } | null = null;
/** 从手指下面落回去的那一张：滑的时候盖在别的上面，从影子的大小长回原样 */
let landing: { key: string; gx: number } | null = null;

/** 列表里和 [top, bottom]（列表坐标）有重叠的那些天。天是从上往下排好的，用二分找 */
export function daysBetweenTops(list: HTMLElement, top: number, bottom: number): HTMLElement[] {
  const all = list.children as HTMLCollectionOf<HTMLElement>;
  let lo = 0;
  let hi = all.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (all[mid].offsetTop + all[mid].offsetHeight < top) lo = mid + 1;
    else hi = mid;
  }
  const out: HTMLElement[] = [];
  for (let i = lo; i < all.length && all[i].offsetTop <= bottom; i++) out.push(all[i]);
  return out;
}

/** 看得见的（上下各多算一屏，滑进来的也有来处） */
function near(box: HTMLElement): HTMLElement[] {
  const list = box.firstElementChild as HTMLElement;
  const h = box.clientHeight;
  return daysBetweenTops(list, box.scrollTop - h, box.scrollTop + h * 2).flatMap((d) => [...d.querySelectorAll<HTMLElement>('[data-flip]')]);
}

/** nodes：改之前的数据，已经改了才来记位置的要给 */
export function capture(box: HTMLElement | null, nodes = useStore.getState().nodes) {
  if (!box || before) return;
  before = { at: new Map(), nodes, level: box.dataset.level };
  for (const el of near(box)) {
    const r = el.getBoundingClientRect();
    before.at.set(el.dataset.flip as string, { x: r.left, y: r.top, w: r.width, h: r.height, el });
  }
}

/** 这一个从别的地方来：松手的那张卡片从手指下面落回去。gx 是手指按在它横着的哪里 */
export function comeFrom(key: string, at: At, gx: number) {
  before?.at.set(key, at);
  landing = { key, gx };
}

/** 收起来的在谁里面：最近的、收着的那个长辈 */
const holder = (nodes: NodeMap, id: string): string | null => {
  for (let p = nodes[id]?.parentId; p; p = nodes[p]?.parentId) if (nodes[p]?.collapsed) return `n:${p}`;
  return null;
};

/**
 * 已经拿掉的那一个：放回原处淡掉，点不到（React 不再管它，淡完就扔）。
 * home 是定了位的那一层，at 是在它里面的位置；dy 给了就一边往那边收进去
 */
export function fadeAway(el: HTMLElement, home: HTMLElement, at: At & { w: number }, dy = 0): Promise<void> {
  for (const x of [el, ...el.querySelectorAll<HTMLElement>('[data-id], [data-flip], [data-slide]')]) for (const k of ['id', 'flip', 'slide']) delete x.dataset[k];
  el.dataset.out = '';
  el.inert = true;
  Object.assign(el.style, { position: 'absolute', left: `${at.x}px`, top: `${at.y}px`, width: `${at.w}px`, maxWidth: 'none', margin: '0' });
  home.append(el);
  const end = reduced() ? {} : dy ? { translate: `0 ${dy}px` } : { scale: '0.96' };
  const a = el.animate([{}, { opacity: 0, ...end }], { duration: 200, easing: EASE, fill: 'forwards' });
  return a.finished.then(
    () => el.remove(),
    () => el.remove(),
  );
}

export function play(box: HTMLElement | null) {
  const was = before;
  const land = landing;
  before = landing = null;
  if (!box || !was?.at.size) return;
  const { at: from } = was;
  const quiet = reduced();
  const els = near(box);
  // 上一次还没滑完的先停下来，量到的才是真正的新位置
  for (const el of els) for (const a of el.getAnimations()) if (a.id === 'flip') a.cancel();
  const now = new Map(els.map((el) => [el.dataset.flip as string, el.getBoundingClientRect()]));
  for (const el of els) {
    const key = el.dataset.flip as string;
    const r = now.get(key)!;
    const f = from.get(key);
    if (!f) {
      // 展开的：从父节点里出来
      const p = key.startsWith('n:') && !quiet ? from.get(holder(was.nodes, key.slice(2)) ?? '') : undefined;
      el.animate([{ opacity: 0, ...(p && { translate: `0 ${p.y - r.top}px` }) }, {}], p ? { duration: 300, easing: EASE, id: 'flip' } : { duration: 200, easing: 'ease-out', id: 'flip' });
      continue;
    }
    const [dx, dy] = [f.x - r.left, f.y - r.top];
    if (quiet || (Math.abs(dx) <= 0.5 && Math.abs(dy) <= 0.5)) continue;
    const a = el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], { duration: 300, easing: EASE, id: 'flip' });
    if (land && key === land.key) {
      el.classList.add('landing');
      el.style.setProperty('--gx', `${land.gx}px`);
      a.onfinish = a.oncancel = () => el.classList.remove('landing');
    }
  }

  // 换了一档：卡片整个换了样子，不是没了
  if (was.level !== box.dataset.level) return;
  const b = box.getBoundingClientRect();
  const gone = [...from].filter((x): x is [string, Was] => {
    const [key, f] = x;
    return !now.has(key) && 'el' in f && !f.el.isConnected && f.y + f.h > b.top && f.y < b.bottom;
  });
  if (!gone.length) return;
  const layer = document.createElement('div');
  layer.className = 'tl-list ghosts';
  layer.setAttribute('aria-hidden', 'true');
  box.append(layer);
  const { nodes } = useStore.getState();
  const all = gone.map(([key, f]) => {
    const p = key.startsWith('n:') ? now.get(holder(nodes, key.slice(2)) ?? '') : undefined;
    return fadeAway(f.el, layer, { x: f.x - b.left, y: f.y - b.top + box.scrollTop, w: f.w }, p ? p.top - f.y : 0);
  });
  void Promise.all(all).then(() => layer.remove());
}

/** 不要动画了（换了一大段内容） */
export function forget() {
  before = landing = null;
}
