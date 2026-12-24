// 手指的事：按住浮起来，再按着不动菜单就出来，一动就是拖；两指捏合换远近；左右划翻到另一页。
// 用触摸事件，不用指针事件：长按以后要拦住页面滚动，只有触摸事件拦得住。

import { flushSync } from 'react-dom';
import { useStore } from '../store/store';
import { dayKeyOf, kids, subtree } from '../model/tree';
import { titleText } from '../model/types';
import { whenOfKey, WHENS } from '../model/when';
import { dayLabel, todayKey } from '../lib/dates';
import { betweenAt, cardAt, dropChanges, nestAt, placeOf, sameSpot, type Band, type Slab, type Spot } from './drop';
import { addAt } from './edit';
import { grab, letGo, pageOf, pull, tidy, tl, turnTo, type Tl } from './pages';
import { capt, comeFrom, edges, run, setLevel, sliding, under } from './scroll';
import { levelNow, LEVELS, reduced, setUI, ui, type Box } from './ui';

/** 按住多久算抓住了（卡片浮起来）。再短，手指搁上去准备滑的也会被当成按住 */
const HOLD = 440;
/** 浮起来以后还是不动，多久菜单自己出来 */
const MENU = 200;
/** 按住「＋」多久才能拖。一按下去就往上滑的是想滚动，不是想拖出一条来 */
const PLUS = 220;
/** 手指抖这么一点不算动 */
const SLOP = 9;
/** 拖着停在一张卡片中间多久，才算要放进它的子项：只是路过的不算 */
const DWELL = 260;
/** 停在两行之间多久才让出位置：一路划过去的不跟着跳，想放的那张也不会被推走 */
const SETTLE = 130;
/** 拖着停在右下角的按钮上多久，就翻到另一页接着挑地方 */
const TURN = 520;
/** 拖着的卡片缩小一点，浮在手指上面这么高：落点就在手指这一行，不会被它盖住 */
const LIFT = 22;
const SHRINK = 0.9;
/** 很高的卡片拖的时候只看得见上面这么多 */
const PEEK = 84;
/** 手指往右挪这么多是深一级，往左是浅一级；第一级挪过大半就算。竖着拖时手指总会偏一点，偏一点不算 */
const LEVEL = 38;
const FIRST = 0.65;
/** 离上下边多近开始自动滚 */
const ZONE = 78;
/** 主干在哪、「＋」拖出来时手指按在新卡片的哪里：和 mobile.css 里的 --stem、--left 一致 */
const STEM = 26;
const LEFT = 42;
const GRIP = { x: 24, y: 18 };

const st = useStore.getState;
/** 卡片没放大时在屏幕上的哪里（按住时它是放大了一点的） */
const boxOf = (el: HTMLElement): Box => {
  const r = el.getBoundingClientRect();
  const css = getComputedStyle(el);
  const [w, h] = [parseFloat(css.width), parseFloat(css.height)];
  return { x: r.left + (r.width - w) / 2, y: r.top + (r.height - h) / 2, w, h };
};

/** 轻轻震一下（安卓；iPhone 的网页不让震）。还没点过屏幕时浏览器不许震，叫了会报错 */
const buzz = (ms: number) => navigator.userActivation?.hasBeenActive && navigator.vibrate?.(ms);

let fingers = 0;
export const touching = (): boolean => fingers > 0;

// ── 拖 ────────────────────────────────────────────────

interface Drag {
  id: string | null;
  dragged: Set<string>;
  /** 手指按在卡片的哪里 */
  gx: number;
  gy: number;
  /** 影子比原来的位置高多少 */
  lift: number;
  x: number;
  y: number;
  /** 从哪开始拖的、原来缩进几级 */
  x0: number;
  y0: number;
  depth0: number;
  slabs: Slab[];
  bands: Band[];
  gap: number;
  /** 正停在哪张卡片中间，停够了没有 */
  over: Slab | null;
  sure: boolean;
  dwell: number;
  /** 现在松手落在哪；next：刚换到的，还没停够 */
  spot: Spot | null;
  next: Spot | null;
  settle: number;
  /** 可以自动滚了：刚从底下的「＋」拖出来、刚翻过页时手指本来就在边上，先离开一次才算 */
  free: boolean;
  /** 停在右下角的按钮上：等着翻页 */
  turn: number;
  /** 刚翻过来，手指还停在那个按钮上：先离开一次才算 */
  stuck: boolean;
  /** 翻过页了：手指是从角上过来的，左右不再算缩进几级，只排在最外层 */
  flat: boolean;
  raf: number;
  last: number;
}

let drag: Drag | null = null;
export const ghostRef: { current: HTMLDivElement | null } = { current: null };

/** 量一遍每一行在哪。预览的小节点占掉的地方扣掉，算落点时当它不在 */
function measure(d: Drag) {
  const list = tl.box?.firstElementChild as HTMLElement | undefined;
  if (!list) return;
  const { nodes } = st();
  d.slabs = [];
  d.bands = [];
  let off = 0;
  for (const day of list.children as HTMLCollectionOf<HTMLElement>) {
    const date = day.dataset.date as string;
    const top = day.offsetTop;
    d.bands.push({ date, top: top - off });
    for (const el of day.children as HTMLCollectionOf<HTMLElement>) {
      if (el.hasAttribute('data-slot')) off += el.offsetHeight + d.gap;
      const { id } = el.dataset;
      if (!id) continue;
      d.slabs.push({ id, date, depth: Number(el.style.getPropertyValue('--d')), folded: !!nodes[id]?.collapsed && kids(nodes, id).length > 0, top: top + el.offsetTop - off, h: el.offsetHeight });
    }
  }
}

function begin(id: string | null, box: Box, x: number, y: number, gx: number, gy: number) {
  const list = tl.box?.firstElementChild as HTMLElement | undefined;
  if (!list) return;
  const css = getComputedStyle(list);
  drag = {
    id,
    dragged: new Set(id ? subtree(st().nodes, id).map((n) => n.id) : []),
    gx,
    gy,
    x,
    y,
    x0: box.x + gx,
    y0: box.y + gy,
    depth0: 0,
    lift: gy - Math.min(box.h, PEEK) * SHRINK - LIFT,
    slabs: [],
    bands: [],
    gap: parseFloat(css.getPropertyValue('--gap')),
    over: null,
    sure: false,
    dwell: 0,
    spot: null,
    next: null,
    settle: 0,
    free: false,
    turn: 0,
    stuck: false,
    flat: false,
    raf: 0,
    last: 0,
  };
  measure(drag);
  drag.depth0 = drag.slabs.find((s) => s.id === id)?.depth ?? 0;
  const { lift, dragged } = drag;
  flushSync(() => setUI({ menu: null, drag: { id, box, gx, lift, extra: Math.max(0, dragged.size - 1) }, spot: null, overTray: false }));
  drag.raf = requestAnimationFrame(tick);
  follow();
  // 先在原处画出来，再缩小、浮到手指上面
  ghostRef.current?.getBoundingClientRect();
  ghostRef.current?.classList.add('up');
}

/** 影子跟着手指走，再看手指在哪一行 */
function follow() {
  const d = drag;
  if (!d) return;
  if (ghostRef.current) ghostRef.current.style.transform = `translate(${d.x - d.gx}px, ${d.y - d.gy}px)`;
  aim();
}

function aim() {
  const d = drag;
  const box = tl.box;
  if (!d || !box) return;
  // 拖到右下角的按钮上：松手就移到未定（在未定那一页是放到今天）；再停一会儿就翻过去，接着挑放在哪
  const tray = document.querySelector('.dock .tray')?.getBoundingClientRect();
  const on = !!d.id && !!tray && d.x > tray.left - 8 && d.y > tray.top - 12;
  if (!on) d.stuck = false;
  const overTray = on && !d.stuck;
  if (overTray !== ui().overTray) {
    setUI({ overTray });
    clearTimeout(d.turn);
    if (overTray) d.turn = window.setTimeout(() => flip(d), TURN);
  }
  if (on) return point(null);

  const r = box.getBoundingClientRect();
  let y = d.y - r.top + box.scrollTop;
  const slot = box.querySelector<HTMLElement>('[data-slot]');
  if (slot) {
    const top = (slot.offsetParent as HTMLElement).offsetTop + slot.offsetTop;
    if (y > top) y = Math.max(top, y - slot.offsetHeight - d.gap);
  }
  const hit = cardAt(d.slabs, y, d.dragged);
  if (hit?.id !== d.over?.id) {
    clearTimeout(d.dwell);
    d.over = hit;
    d.sure = false;
    if (hit) {
      d.dwell = window.setTimeout(() => {
        if (drag !== d) return;
        d.sure = true;
        point(nestAt(d.slabs, hit, d.dragged));
      }, DWELL);
    }
  }
  // 在一张卡片中间：先不动，停够了才放进去
  if (hit) return d.sure ? point(nestAt(d.slabs, hit, d.dragged)) : want(null);
  const depth = d.flat ? 0 : d.id ? d.depth0 + levels(d.x - d.x0) : Math.round((d.x - r.left - LEFT - GRIP.x) / LEVEL);
  want(betweenAt(d.slabs, d.bands, { y, depth: Math.max(0, depth), deeper: d.id && !d.flat ? 1 : 0 }, d.dragged));
}

/** 拖着的时候翻到另一页，在那边接着挑地方 */
function flip(d: Drag) {
  if (drag !== d) return;
  clearTimeout(d.dwell);
  clearTimeout(d.settle);
  Object.assign(d, { stuck: true, flat: true, free: false, over: null, sure: false, spot: null, next: null });
  turnTo(ui().page === 'time' ? 'undated' : 'time');
  setUI({ overTray: false });
  measure(d);
  buzz(8);
}

/** 横着挪了这么多，算深了（浅了）几级 */
const levels = (dx: number): number => Math.sign(dx) * Math.floor(Math.abs(dx) / LEVEL + 1 - FIRST);

/** 换到了两行之间：停一下再让出位置 */
function want(spot: Spot | null) {
  const d = drag;
  if (!d || sameSpot(spot, d.next)) return;
  clearTimeout(d.settle);
  d.next = spot && !sameSpot(spot, d.spot) ? spot : null;
  if (d.next) d.settle = window.setTimeout(() => drag === d && d.next && point(d.next), SETTLE);
}

/** 落点定下来了：小节点排到新的地方，挨着的让开 */
function point(spot: Spot | null) {
  const d = drag;
  if (!d) return;
  clearTimeout(d.settle);
  d.next = null;
  if (sameSpot(spot, d.spot)) return;
  d.spot = spot;
  // 还在原处：不用排小节点
  const show = spot && d.id && !dropChanges(st().nodes, d.id, spot, d.dragged).length ? null : spot;
  if (sameSpot(show, ui().spot)) return;
  capt();
  flushSync(() => setUI({ spot: show }));
  run();
}

/** 拖到上下边：自动滚，越靠边越快。按时间算，屏幕刷新多快都一样 */
function tick(now: number) {
  const d = drag;
  const box = tl.box;
  if (!d || !box) return;
  const dt = d.last ? Math.min(40, now - d.last) : 0;
  d.last = now;
  const r = box.getBoundingClientRect();
  const { top, bottom } = edges();
  const up = r.top + top + ZONE - d.y;
  const down = d.y - (r.bottom - bottom - ZONE);
  if (up <= 0 && down <= 0) d.free = true;
  else if (d.id && !d.flat && (up > 0 ? d.y0 - d.y : d.y - d.y0) > 14) d.free = true;
  const k = Math.min(1, Math.max(up, down, 0) / ZONE);
  if (k > 0 && d.free && !ui().overTray) {
    const v = (90 + 1000 * k * k) * (up > 0 ? -1 : 1);
    const was = box.scrollTop;
    box.scrollTop += (v * dt) / 1000;
    if (box.scrollTop !== was) aim();
  }
  d.raf = requestAnimationFrame(tick);
}

function release(cancel: boolean) {
  const d = drag;
  if (!d) return;
  cancelAnimationFrame(d.raf);
  clearTimeout(d.dwell);
  clearTimeout(d.settle);
  clearTimeout(d.turn);
  const { overTray, page } = ui();
  const { id } = d;
  // 松手很快、还没来得及让位：按手指现在的地方算（在一张卡片上就是放进去）
  const spot = d.next ?? (d.over && !ui().spot ? nestAt(d.slabs, d.over, d.dragged) : d.spot);
  drag = null;
  const done = () => setUI({ drag: null, spot: null, overTray: false });
  if (!id) {
    // 「＋」拖出来的：落在哪就在哪写
    if (cancel || !spot) return flushSync(done);
    const place = placeOf(st().nodes, spot);
    done();
    return addAt(place);
  }
  const from = { x: d.x - d.gx, y: d.y - d.gy + d.lift };
  const { nodes } = st();
  // 拖着的时候在别的设备上被删了
  if (!nodes[id]) {
    flushSync(done);
    return tidy();
  }
  const was = dayKeyOf(nodes, id);
  // 在按钮上松手：还没翻页的，放到它说的那边；刚翻过来的，就放在这一页。翻过去又翻回来的，等于没拖
  const to = overTray ? (page === 'time' ? 'undated' : 'time') : d.stuck ? page : null;
  if (to && !cancel) {
    flushSync(() => {
      done();
      if (to === pageOf(was)) return;
      if (to === 'undated') st().undateMany([id]);
      else st().moveToDate([id], todayKey());
    });
    return tidy();
  }
  const changes = cancel || !spot ? [] : dropChanges(nodes, id, spot, d.dragged);
  capt();
  comeFrom(`n:${id}`, from, d.gx);
  flushSync(() => {
    if (changes.length && spot) {
      const target = spot.kind === 'nest' ? nodes[spot.targetId] : null;
      const when = whenOfKey(spot.date);
      const where = when === null ? dayLabel(spot.date, todayKey()) : `「${WHENS[when].label}」`;
      const loose = whenOfKey(was) !== null;
      const label = target ? '放进子项' : spot.date === was ? '移动' : when === null ? '改日期' : loose ? `移到${where}` : '移到未定';
      const said = target ? `已放进「${(titleText(target) || '未命名').slice(0, 14)}」` : spot.date === was ? '已移动' : when !== null ? `已放到${where}` : `${loose ? '已排到' : '已改到'} ${where}`;
      st().dispatch(label, changes);
      st().showToast(said, 'undo');
    }
    done();
  });
  run();
  tidy();
}

// ── 按住、捏合 ─────────────────────────────────────────

type Press = { id: string; x: number; y: number; timer: number; card: HTMLElement; held: boolean; menu: boolean };

/** 按下去以后横着走得比竖着多这么多，才算左右划 */
const SIDEWAYS = 1.5;

/** own：这个框自己那一页的滚动状态 */
export function bindTouch(box: HTMLElement, own: Tl): () => void {
  let press: Press | null = null;
  /** 可能是左右划：从哪开始的。on：已经是了；at：开始时未定那一页在哪；trail：最近几下手指在哪，看松手时有多快 */
  let side: { x: number; y: number; on: boolean; at: number; trail: { x: number; t: number }[] } | null = null;
  let pinch: { d: number; y: number } | null = null;
  /** 捏合时两个手指按着的元素。换档时它们可能被换掉，换掉以后事件传不到时间轴，只能在它们自己身上接着听 */
  let targets: EventTarget[] = [];
  /** 现在拦不拦得住滚动 */
  let armed = true;
  const stop = (e: TouchEvent) => armed && e.cancelable && e.preventDefault();

  const drop = () => {
    if (!press) return;
    clearTimeout(press.timer);
    press.card.classList.remove('held');
    press = null;
  };

  const hold = () => {
    if (!press) return;
    press.held = true;
    press.card.classList.add('held');
    buzz(8);
    press.timer = window.setTimeout(open, MENU);
  };

  /** 手指还按着，菜单就出来；接着往外拖的话，菜单收起来，变成拖 */
  const open = () => {
    if (!press) return;
    press.menu = true;
    setUI({ menu: { id: press.id, box: boxOf(press.card) } });
  };

  const spread = (e: TouchEvent) => Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);

  const start = (e: TouchEvent) => {
    fingers = e.touches.length;
    own.goal = null;
    if (fingers === 1) own.caught = sliding();
    if (drag || side?.on || st().editingId) return;
    side = null;
    // 未定那一页不分远近
    if (fingers === 2 && ui().page === 'undated') return drop();
    if (fingers === 2) {
      if (press?.held) return;
      drop();
      hook([...e.touches].map((t) => t.target));
      pinch = { d: spread(e), y: (e.touches[0].clientY + e.touches[1].clientY) / 2 };
      // 有一根手指已经开始滚了的话，先让它停住
      box.style.overflowY = 'hidden';
      return;
    }
    if (fingers !== 1 || own.caught || !armed) return;
    const t = e.touches[0];
    // 能横着滑的代码块里，左右划归它
    if (!(t.target as HTMLElement).closest?.('pre')) side = { x: t.clientX, y: t.clientY, on: false, at: 1, trail: [] };
    const card = under(t).closest<HTMLElement>('.card');
    const id = card?.closest<HTMLElement>('[data-id]')?.dataset.id;
    if (card && id) press = { id, card, x: t.clientX, y: t.clientY, held: false, menu: false, timer: window.setTimeout(hold, HOLD) };
  };

  const move = (e: TouchEvent) => {
    if (pinch) {
      stop(e);
      if (e.touches.length < 2) return;
      const d = spread(e);
      let k = d / pinch.d;
      const i = LEVELS.indexOf(ui().level);
      const to = k < 0.8 ? LEVELS[i - 1] : k > 1.25 ? LEVELS[i + 1] : undefined;
      if (to) {
        setLevel(to, pinch.y);
        buzz(6);
        pinch.d = d;
        k = 1;
      }
      // 还没到换档的时候：跟着手指缩一点点，知道它听见了
      if (!reduced()) {
        const r = box.getBoundingClientRect();
        box.style.transformOrigin = `${STEM}px ${pinch.y - r.top}px`;
        box.style.transform = `scale(${Math.min(1.07, Math.max(0.93, 1 + (k - 1) * 0.24))})`;
      }
      return;
    }
    const t = e.touches[0];
    if (drag) {
      stop(e);
      drag.x = t.clientX;
      drag.y = t.clientY;
      follow();
      return;
    }
    if (side && !press?.held && sideways(t.clientX - side.x, t.clientY - side.y)) {
      stop(e);
      side.trail = [...side.trail.filter((p) => e.timeStamp - p.t < 90), { x: t.clientX, t: e.timeStamp }];
      return pull(side.at + (t.clientX - side.x) / box.clientWidth);
    }
    if (!press?.held) {
      if (press && Math.hypot(t.clientX - press.x, t.clientY - press.y) > SLOP) drop();
      return;
    }
    stop(e);
    // 手指按着难免动一动：挪够了才是要拖
    if (Math.hypot(t.clientX - press.x, t.clientY - press.y) < (press.menu ? SLOP * 1.6 : SLOP)) return;
    const { id, card, x, y } = press;
    const b = boxOf(card);
    drop();
    begin(id, b, t.clientX, t.clientY, x - b.x, y - b.y);
  };

  /** 是不是在左右划：时间轴上往左、未定里往右。先竖着走了的就不是 */
  const sideways = (dx: number, dy: number): boolean => {
    if (!side || side.on) return !!side;
    if (Math.max(Math.abs(dx), Math.abs(dy)) < SLOP) return false;
    if (Math.abs(dx) < Math.abs(dy) * SIDEWAYS || dx < 0 !== (ui().page === 'time')) {
      side = null;
      return false;
    }
    drop();
    side.on = true;
    // 从手指现在的地方开始算，不会一下子跳过来
    side.x += dx;
    side.at = grab();
    return true;
  };
  const slid = (e: TouchEvent) => {
    const near = side?.trail.filter((p) => e.timeStamp - p.t < 90) ?? [];
    const [a, b] = [near[0], near[near.length - 1]];
    letGo(e.type === 'touchend' && a && b.t > a.t ? (b.x - a.x) / (b.t - a.t) : 0);
    side = null;
  };

  const end = (e: TouchEvent) => {
    fingers = e.touches.length;
    if (side?.on) {
      if (e.cancelable) e.preventDefault();
      if (!fingers) slid(e);
      return;
    }
    side = null;
    if (!fingers) {
      unhook();
      // 甩出去了
      if (sliding()) own.arm?.(false);
    }
    if (pinch) {
      if (fingers >= 2) return;
      pinch = null;
      box.style.overflowY = '';
      box.style.transition = 'transform 240ms cubic-bezier(0.22, 1, 0.36, 1)';
      box.style.transform = '';
      setTimeout(() => (box.style.transition = ''), 260);
      return;
    }
    if (drag) {
      if (e.cancelable) e.preventDefault();
      if (!fingers) release(false);
      return;
    }
    if (press?.held) {
      // 拦住接下来的那次点击：不然菜单刚开就又点进去改了
      if (e.cancelable) e.preventDefault();
      if (!press.menu) open();
      return drop();
    }
    drop();
  };

  const cancel = (e: TouchEvent) => {
    fingers = e.touches.length;
    unhook();
    if (side?.on) return slid(e);
    side = null;
    if (drag) release(true);
    // 安卓上一开始滚动，手指就归系统管了，后面不再告诉网页
    else if (!pinch && !press?.held) own.gliding = true;
    if (pinch) {
      pinch = null;
      box.style.overflowY = '';
      box.style.transform = '';
    }
    drop();
  };

  const orphan = (e: Event) => {
    if (box.contains(e.currentTarget as Node)) return;
    if (e.type === 'touchmove') move(e as TouchEvent);
    else if (e.type === 'touchend') end(e as TouchEvent);
    else cancel(e as TouchEvent);
  };
  const hook = (list: EventTarget[]) => {
    unhook();
    targets = list;
    for (const t of list) for (const type of ['touchmove', 'touchend', 'touchcancel']) t.addEventListener(type, orphan, { passive: false });
  };
  const unhook = () => {
    for (const t of targets) for (const type of ['touchmove', 'touchend', 'touchcancel']) t.removeEventListener(type, orphan);
    targets = [];
  };

  // 在电脑上看的时候：右键就是长按
  const menu = (e: MouseEvent) => {
    if (e.cancelable) e.preventDefault();
    if (fingers || press) return;
    const card = (e.target as HTMLElement).closest<HTMLElement>('.card');
    const id = card?.closest<HTMLElement>('[data-id]')?.dataset.id;
    if (card && id && !st().editingId && matchMedia('(hover: hover)').matches) setUI({ menu: { id, box: boxOf(card) } });
  };

  box.addEventListener('touchstart', start, { passive: true });
  box.addEventListener('touchmove', move, { passive: false });
  box.addEventListener('touchend', end, { passive: false });
  box.addEventListener('touchcancel', cancel);
  box.addEventListener('contextmenu', menu);
  // 甩出去以后换成拦不住的那种：能拦的话，手指每碰一下系统都要先等网页点头，接着甩就不跟手
  own.arm = (on) => {
    if (on === armed || (!on && (pinch || drag || press?.held))) return;
    armed = on;
    box.removeEventListener('touchmove', move);
    box.addEventListener('touchmove', move, { passive: !on });
  };
  return () => {
    own.arm = null;
    drop();
    unhook();
    box.removeEventListener('touchstart', start);
    box.removeEventListener('touchmove', move);
    box.removeEventListener('touchend', end);
    box.removeEventListener('touchcancel', cancel);
    box.removeEventListener('contextmenu', menu);
  };
}

/** 底下的「＋」：点一下是记在那天最后；按住（亮起来）再往上拖，拖到哪就写在哪 */
export function bindPlus(el: HTMLElement): () => void {
  let from: { x: number; y: number } | null = null;
  let timer = 0;
  let ready = false;
  const off = () => {
    clearTimeout(timer);
    from = null;
    ready = false;
    el.classList.remove('held');
  };
  const start = (e: TouchEvent) => {
    off();
    if (e.touches.length !== 1 || levelNow() === 'days') return;
    from = { x: e.touches[0].clientX, y: e.touches[0].clientY };
    timer = window.setTimeout(() => {
      ready = true;
      el.classList.add('held');
      buzz(8);
    }, PLUS);
  };
  const move = (e: TouchEvent) => {
    const t = e.touches[0];
    if (drag) {
      if (e.cancelable) e.preventDefault();
      drag.x = t.clientX;
      drag.y = t.clientY;
      return follow();
    }
    if (!from) return;
    const far = Math.hypot(t.clientX - from.x, t.clientY - from.y) > SLOP;
    if (!ready) return far ? off() : undefined;
    if (e.cancelable) e.preventDefault();
    if (!far) return;
    off();
    begin(null, { x: t.clientX - GRIP.x, y: t.clientY - GRIP.y, w: 116, h: 36 }, t.clientX, t.clientY, GRIP.x, GRIP.y);
  };
  const end = (e: TouchEvent) => {
    const tap = ready && !drag && e.type === 'touchend';
    off();
    if (!drag && !tap) return;
    if (e.cancelable) e.preventDefault();
    if (drag) release(e.type === 'touchcancel');
    // 按得久了，iOS 就不当成点一下了：自己补上
    else el.click();
  };
  el.addEventListener('touchstart', start, { passive: true });
  el.addEventListener('touchmove', move, { passive: false });
  el.addEventListener('touchend', end, { passive: false });
  el.addEventListener('touchcancel', end, { passive: false });
  return () => {
    off();
    el.removeEventListener('touchstart', start);
    el.removeEventListener('touchmove', move);
    el.removeEventListener('touchend', end);
    el.removeEventListener('touchcancel', end);
  };
}
