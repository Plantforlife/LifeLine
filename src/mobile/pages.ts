// 两页：时间轴在左，未定在右。点右下角的按钮、左右划都能翻。
// 时间轴一直在底下，滚到哪、开着哪一档都不丢；未定那一页翻过来才画。

import { flushSync } from 'react-dom';
import { whenOfKey } from '../model/when';
import { forget } from './flip';
import { reduced, setUI, ui, type Page, type UI } from './ui';

/** 一页的滚动状态。Timeline、touch.ts 填 */
export interface Tl {
  /** 会滚动的那个框 */
  box: HTMLElement | null;
  /** 让这一天画出来（远的日子平时不画）；only：只留它附近的一段 */
  show: null | ((date: string, only?: boolean) => void);
  /** 刚开始滑：先别往上接更早的 */
  wait: null | ((ms?: number) => void);
  /** 正要滑到哪（每次现算）。手指一碰就不管了 */
  goal: null | ((box: HTMLElement) => number);
  /** 还在滑：手指甩出去的，或者自己滑过去的 */
  gliding: boolean;
  /** 上一次动是什么时候 */
  moved: number;
  /** 刚才那一下是把滑着的按停：不算点，也不算按住 */
  caught: boolean;
  /** 拦不拦得住滚动：甩出去以后先不拦，停住了再拦 */
  arm: null | ((on: boolean) => void);
  /** 看到哪了 */
  at: UI['at'];
}

const fresh = (): Tl => ({ box: null, show: null, wait: null, goal: null, gliding: false, moved: 0, caught: false, arm: null, at: { day: '', away: 0 } });

export const pages: Record<Page, Tl> = { time: fresh(), undated: fresh() };
/** 现在这一页的 */
export let tl: Tl = pages.time;

/** 这一天（这一栏）在哪一页 */
export const pageOf = (key: string): Page => (whenOfKey(key) === null ? 'time' : 'undated');

// ── 翻页的动作 ─────────────────────────────────────────

const MS = 340;
const EASE = 'cubic-bezier(0.22, 1, 0.36, 1)';
/** 未定盖上来时，底下的时间轴往左让这么多、淡到这么多 */
const SHIFT = 28;
const DIM = 0.35;
/** 拉过这么多（几分之几屏）、或者划得这么快（每毫秒几个像素）就翻过去 */
const FAR = 0.3;
const FAST = 0.35;

/** 未定那一页左边离屏幕左边几分之几屏：0 盖满了，1 全在外面 */
let x = 1;
let running: Animation[] = [];

const looks = (v: number): Record<Page, { transform: string; opacity: number }> => ({
  undated: { transform: `translateX(${v * 100}%)`, opacity: 1 },
  time: { transform: `translateX(${(v - 1) * SHIFT}%)`, opacity: DIM + (1 - DIM) * v },
});
const each = (fn: (el: HTMLElement, page: Page) => void) => {
  for (const p of ['time', 'undated'] as const) {
    const el = pages[p].box;
    if (el) fn(el, p);
  }
};
const shell = () => pages.time.box?.closest('.phone');

/** 翻完了：回到时间轴的，未定那一页就不用留着了。正拖着的卡片可能是从那一页来的，松手再收 */
export function tidy() {
  if (running.length || !ui().side || ui().page !== 'time' || ui().drag) return;
  flushSync(() => setUI({ side: false }));
}

function glide(to: 0 | 1, ms: number) {
  const quiet = reduced();
  const [from, end] = [looks(x), looks(to)];
  for (const a of running) a.cancel();
  shell()?.setAttribute('data-turning', '');
  running = [];
  each((el, p) => {
    el.style.transform = el.style.opacity = '';
    // 减少动画：不挪位置，盖上来的那一页淡入淡出
    const frames = !quiet ? [from[p], end[p]] : p === 'undated' ? [{ opacity: to }, { opacity: 1 - to }] : [];
    if (frames.length) running.push(el.animate(frames, { duration: quiet ? 160 : ms, easing: EASE, fill: 'forwards' }));
  });
  x = to;
  const mine = running;
  void Promise.all(mine.map((a) => a.finished)).then(
    () => {
      if (running !== mine) return;
      running = [];
      shell()?.removeAttribute('data-turning');
      tidy();
      // 还盖着的、已经收掉的都回到平时的样子；在外面等着收的先别动，不然会闪一下
      if (ui().page === 'undated' || !ui().side) for (const a of mine) a.cancel();
    },
    () => {},
  );
}

/** 退出登录：回到刚打开的样子 */
export function reset() {
  for (const a of running) a.cancel();
  running = [];
  x = 1;
  tl = pages.time;
  setUI({ page: 'time', side: false, sheet: null, calendar: false, menu: null, drag: null, spot: null, at: { day: '', away: 0 } });
}

/** 翻到这一页。正在写的由叫它的人先存好 */
export function turnTo(page: Page) {
  if (ui().page === page) return;
  forget();
  tl.goal = null;
  tl = pages[page];
  const from = x;
  flushSync(() => setUI({ page, side: true, sheet: null, calendar: false, menu: null, spot: null, at: tl.at }));
  const to = page === 'undated' ? 0 : 1;
  // 从手指松开的地方接着走：剩得少就快一点
  glide(to, Math.max(200, MS * Math.sqrt(Math.abs(to - from))));
}

/** 手指开始横着拉：从现在的位置接着来（上一次还没翻完也行） */
export function grab(): number {
  // 减少动画时手指拉着不动，松手再换
  if (!ui().side && !reduced()) flushSync(() => setUI({ side: true }));
  const el = pages.undated.box;
  if (running.length && el) x = Math.min(1, Math.max(0, new DOMMatrix(getComputedStyle(el).transform).m41 / el.offsetWidth));
  for (const a of running) a.cancel();
  running = [];
  shell()?.setAttribute('data-turning', '');
  return x;
}

/** 跟着手指 */
export function pull(v: number) {
  x = Math.min(1, Math.max(0, v));
  if (reduced()) return;
  const now = looks(x);
  each((el, p) => Object.assign(el.style, { transform: now[p].transform, opacity: String(now[p].opacity) }));
}

/** 松手：拉得够远、够快就翻过去，不然回原处。v 是往右每毫秒几个像素 */
export function letGo(v: number) {
  const { page } = ui();
  const open = Math.abs(v) > FAST ? v < 0 : page === 'time' ? x < 1 - FAR : x < FAR;
  const to: Page = open ? 'undated' : 'time';
  if (to !== page) turnTo(to);
  else glide(open ? 0 : 1, Math.max(200, MS * Math.sqrt(Math.abs((open ? 0 : 1) - x))));
}
