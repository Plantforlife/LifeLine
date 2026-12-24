// 时间轴滚到哪：回到今天、跳到某一天、找到某一条、给键盘让位。

import { flushSync } from 'react-dom';
import { todayKey } from '../lib/dates';
import { dayKeyOf } from '../model/tree';
import { useStore } from '../store/store';
import { capture, comeFrom, daysBetweenTops, forget, play } from './flip';
import { pageOf, tl, turnTo } from './pages';
import { levelNow, reduced, setUI, ui, type Level } from './ui';
import { MS, zoomFrom } from './zoom';

/** 这么久没动才算停住了 */
export const STILL = 90;
/** 正滑着呢 */
export const sliding = (): boolean => tl.gliding && performance.now() - tl.moved < STILL;

/** 点在两张卡片之间的缝里，算离得最近的那张：卡片画得小，点得到的地方不能跟着小 */
export function under(e: { target: EventTarget | null; clientX: number; clientY: number }): HTMLElement {
  const own = e.target as HTMLElement;
  if (own.closest('.card') || levelNow() !== 'full') return own;
  for (const dy of [-4, 4]) {
    const el = document.elementFromPoint(e.clientX, e.clientY + dy) as HTMLElement | null;
    if (el?.closest('.tl .card')) return el;
  }
  return own;
}

const find = (sel: string) => tl.box?.querySelector<HTMLElement>(sel) ?? null;
export const dayEl = (date: string) => find(`[data-date="${date}"]`);
export const rowEl = (id: string) => find(`[data-id="${CSS.escape(id)}"]`);

/** 顶栏、底栏挡住多少 */
export function edges(): { top: number; bottom: number } {
  const box = tl.box?.getBoundingClientRect();
  if (!box) return { top: 0, bottom: 0 };
  const head = document.querySelector('.head')?.getBoundingClientRect();
  const foot = (document.querySelector('.keybar') ?? document.querySelector('.dock .add'))?.getBoundingClientRect();
  return { top: (head?.bottom ?? box.top) - box.top, bottom: foot ? box.bottom - foot.top : 0 };
}

/** 停在某一天时，它离最上面多远：顶栏下面留一点前一天的。顶上写哪个月、底下写记在哪天，也认停在这条线上的 */
export const stopLine = () => {
  const { top } = edges();
  return top + Math.round(((tl.box?.clientHeight ?? 0) - top) * 0.16);
};

export const capt = () => capture(tl.box);
export const run = () => play(tl.box);

const within = (box: HTMLElement, y: number) => Math.min(box.scrollHeight - box.clientHeight, Math.max(0, y));

/** 滑到某个位置。远的先跳到附近再滑一小段：看得出是往哪边去的，又不用滑很久。now：直接到（刚翻过来的那一页，别一边翻一边滑） */
function slideTo(goal: (box: HTMLElement) => number, from: -1 | 1 | 0 = 0, now = false) {
  const box = tl.box;
  if (!box) return;
  const h = box.clientHeight;
  const to = within(box, goal(box));
  if (now) return void (box.scrollTop = to);
  const dir = from || Math.sign(to - box.scrollTop);
  if (from || Math.abs(to - box.scrollTop) > h * 2.5) box.scrollTop = to - dir * h * 0.8;
  tl.goal = goal;
  tl.gliding = true;
  tl.wait?.();
  box.scrollTo({ top: to, behavior: reduced() ? 'auto' : 'smooth' });
}

/** 停下来了：没停在该停的地方（惯性没停干净、半路接上了一段）就放过去。返回动了没有 */
export function settle(): boolean {
  const { box, goal } = tl;
  tl.goal = null;
  if (!box || !goal) return false;
  const to = within(box, goal(box));
  if (Math.abs(to - box.scrollTop) < 2) return false;
  box.scrollTop = to;
  return true;
}

/** 停到某一天（某一栏）；now：直接到，不滑。在另一页就先翻过去 */
export function goDay(date: string, now = false) {
  const turned = ui().page !== pageOf(date);
  turnTo(pageOf(date));
  const box = tl.box;
  if (!box) return;
  const had = dayEl(date);
  const later = date > ui().at.day;
  if (!had) flushSync(() => tl.show?.(date));
  forget();
  const goal = () => {
    const el = dayEl(date);
    return el ? el.offsetTop - stopLine() : box.scrollTop;
  };
  slideTo(goal, had ? 0 : later ? 1 : -1, now || turned);
}

/** 找到某一条：收起的父节点先展开，滑到它那里闪一下（搜索、逾期里点一条用）。在另一页就先翻过去 */
export function goNode(id: string) {
  const st = useStore.getState();
  if (!st.nodes[id]) return;
  const date = dayKeyOf(st.nodes, id);
  const turned = ui().page !== pageOf(date);
  turnTo(pageOf(date));
  const far = levelNow() !== 'full';
  const had = !!dayEl(date);
  const later = date > ui().at.day;
  flushSync(() => {
    // 未定那一页不分远近，时间轴开着哪一档不用动
    setUI({ sheet: null, calendar: false, ...(far && { level: 'full' as const }) });
    st.locate(id);
    if (!had || far) tl.show?.(date, far);
  });
  forget();
  if (!rowEl(id)) return goDay(date);
  slideTo((box) => {
    const el = rowEl(id);
    if (!el) return box.scrollTop;
    const { top } = edges();
    return (el.offsetParent as HTMLElement).offsetTop + el.offsetTop - top - (box.clientHeight - top) * 0.3;
  }, had ? 0 : later ? 1 : -1, turned);
}

/**
 * 开始打字：键盘会盖住下半屏，先把这一条挪到上半屏。
 * 键盘已经开着（接着写下一条）时，只要它完整露在键盘上面就行。
 */
export function makeRoom(id: string) {
  const box = tl.box;
  const el = rowEl(id)?.querySelector<HTMLElement>('.card');
  if (!box || !el) return;
  const b = box.getBoundingClientRect();
  const r = el.getBoundingClientRect();
  const { top } = edges();
  const open = !!el.closest('[data-keyboard]');
  const ceil = b.top + top + 8;
  const floor = open ? b.bottom - 44 - 12 : b.top + b.height * 0.46;
  let d = r.bottom > floor ? r.bottom - floor : 0;
  if (r.top - d < ceil) d = r.top - ceil;
  tl.goal = null;
  if (Math.abs(d) > 1) box.scrollTop += d;
}

/** 下面拉上来一层（属性）：正在改的那一条挪到它上面，边改边看得见。top 是那一层的上边。按排版的位置算：它可能正往新地方滑 */
export function liftAbove(id: string, top: number) {
  slideTo((box) => {
    const card = rowEl(id)?.querySelector<HTMLElement>('.card');
    if (!card) return box.scrollTop;
    const at = topIn(box.firstElementChild as HTMLElement, card) - box.scrollTop;
    const ceil = edges().top + 10;
    const d = Math.max(0, at + card.offsetHeight - (top - box.getBoundingClientRect().top - 14));
    return box.scrollTop + (at - d < ceil ? at - ceil : d);
  });
}

interface Anchor {
  keys: string[];
  date: string;
  top: number;
}

/** 屏幕上这个高度附近的是哪一条（没有就是哪一天），记下它现在在哪：换档以后还放回这里 */
function anchorAt(y: number): Anchor | null {
  const box = tl.box;
  if (!box) return null;
  const at = box.scrollTop + y - box.getBoundingClientRect().top;
  const day = daysBetweenTops(box.firstElementChild as HTMLElement, at, at)[0];
  if (!day) return null;
  const list = [...day.querySelectorAll<HTMLElement>('[data-flip]')];
  let best = list[0];
  for (const el of list) if (el.getBoundingClientRect().top <= y) best = el;
  const date = day.dataset.date as string;
  return { keys: [best.dataset.flip as string, `d:${date}`], date, top: best.getBoundingClientRect().top };
}

/** 在列表里离顶上多远。用排版的位置，不用屏幕上的：可能还在滑，量到的是半路上的 */
function topIn(list: HTMLElement, el: HTMLElement): number {
  let y = 0;
  for (let e: HTMLElement | null = el; e && e !== list; e = e.offsetParent as HTMLElement | null) y += e.offsetTop;
  return y;
}

/**
 * 别的设备上的改动换上来之前叫一下，画好以后叫返回的那个：眼前的还在原处，多出来、少掉的都在两头。
 * 正在写的就认它；停在今天、停在刚跳到的那天，认那天的日期牌：那天多一条，是底下的往下让。
 * 不然认眼前最靠中间的那条。认的那个刚好被删了、挪走了，就认旁边的
 */
export function holdStill(): () => void {
  const box = tl.box;
  const list = box?.firstElementChild as HTMLElement | null | undefined;
  if (!box || !list) return () => {};
  const was = box.scrollTop;
  const at = (el: HTMLElement) => ({ top: topIn(list, el), date: el.closest<HTMLElement>('[data-date]')?.dataset.date });
  const { editingId } = useStore.getState();
  const own = editingId ? rowEl(editingId) : null;
  const ceil = was + edges().top;
  const mid = ceil + (box.clientHeight - edges().top) * 0.36;
  const seen = daysBetweenTops(list, was, was + box.clientHeight)
    .flatMap((d) => [...d.querySelectorAll<HTMLElement>('[data-flip]')])
    .map((el) => ({ key: el.dataset.flip as string, ...at(el) }));
  const stop = was + stopLine();
  const today = todayKey();
  const sign = seen.find(({ key, top, date }) => key[0] === 'd' && (date === today ? top >= ceil && top <= mid : Math.abs(top - stop) < 8));
  const aim = own ? at(own).top : (sign?.top ?? mid);
  seen.sort((a, b) => Math.abs(a.top - aim) - Math.abs(b.top - aim));
  return () => {
    for (const { key, top, date } of seen) {
      const el = list.querySelector<HTMLElement>(`[data-flip="${CSS.escape(key)}"]`);
      const now = el && at(el);
      if (!now || now.date !== date) continue;
      if (now.top !== top || box.scrollTop !== was) box.scrollTop = was + now.top - top;
      return;
    }
  };
}

/** 点开总览之前看着的地方，和认的那一天在总览里的位置：没动过的话，再点一下原样回去 */
let came: { level: Level; hit: Anchor; top: number } | null = null;

/** 换远近：屏幕上这个高度的那一条不动，别的往它收拢、散开。home：换完停到这一天；quiet：直接换，不要动画；back：回到原来看着的地方 */
export function setLevel(level: Level, y: number, home?: string, quiet = false, back?: Anchor) {
  const box = tl.box;
  if (!box || levelNow() === level) return;
  tl.goal = null;
  forget();
  const play = quiet ? null : zoomFrom(box, levelNow(), level);
  // 捏着的时候整页缩了一点点：位置量好了就放回去
  box.style.transform = '';
  const hit = back ?? anchorAt(y);
  came = null;
  flushSync(() => {
    setUI({ level });
    const date = home ?? hit?.date;
    // 只画手指附近的：每一行都要重画，画得少才跟得上手。别的停下来以后再补
    if (date) tl.show?.(date, true);
  });
  if (home && dayEl(home)) box.scrollTop = (dayEl(home) as HTMLElement).offsetTop - stopLine();
  else if (hit) {
    const el = hit.keys.map((k) => find(`[data-flip="${CSS.escape(k)}"]`)).find(Boolean);
    if (el) box.scrollTop += el.getBoundingClientRect().top - hit.top;
  }
  // 走完了再往两头接，别抢着画
  tl.wait?.(play ? MS + 60 : undefined);
  play?.();
}

const pillTop = (date: string) => find(`[data-flip="d:${date}"]`)?.getBoundingClientRect().top;

/** 顶栏的按钮：近看 ↔ 总览。今天看得见就认今天，不然认正看着的那天 */
export function toggleOverview() {
  const box = tl.box;
  if (!box) return;
  const r = box.getBoundingClientRect();
  const { top, bottom } = edges();
  const now = pillTop(todayKey());
  const today = now !== undefined && now > r.top + top - 4 && now < r.bottom - bottom - 24 ? now + 1 : null;
  const y = today ?? r.top + top + (r.height - top - bottom) * 0.36;
  const { level, at } = ui();
  if (level !== 'days') {
    const hit = anchorAt(y);
    setLevel('days', y);
    // 动画才开始，日期牌还在半路上：位置按排版的算
    const day = hit && dayEl(hit.date);
    if (day) came = { level, hit, top: day.offsetTop - box.scrollTop };
  } else if (came && Math.abs((dayEl(came.hit.date)?.offsetTop ?? NaN) - box.scrollTop - came.top) < 3) setLevel(came.level, y, undefined, false, came.hit);
  else setLevel('full', y, today === null ? at.day : todayKey());
}

export { comeFrom, forget, tl };
