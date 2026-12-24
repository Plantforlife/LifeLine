// 舞台上的灯：每一帧把盖着的那层、光圈、说明、演示的手摆到位。换了一步就从现在的样子走过去，走到了就一直贴着。
// 一帧一帧地动，不经过 React。

import { uncover, type Box } from '../../lib/dock';
import { EASE, reduced } from '../../lib/motion';
import type { Aim, Hand } from './aim';
import { between, grow, seat, seed, veil, type Point } from './place';

/** 换一步走多久 */
const MOVE = 480;
/** 演示：换了一步等多久才出来；人动过手以后再等多久；做错了马上演一遍 */
const FIRST = 900;
const AGAIN = 4000;
const NOW = 260;

const clamp = (v: number) => Math.min(1, Math.max(0, v));
/** 和 EASE 是同一条曲线 */
const soft = (k: number) => 1 - (1 - clamp(k)) ** 5;
const swing = (k: number) => ((v) => v * v * (3 - 2 * v))(clamp(k));
const mix = (a: Point, b: Point, k: number): Point => ({ x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k });

interface Pose {
  p: Point;
  /** 露出几成 */
  on: number;
  down: boolean;
  /** 点下去的那一圈扩到几成；没有是 null */
  rip: number | null;
  /** 手里拿着的那张 */
  lift: number;
}

/** 演到第 t 毫秒时手在哪、按着没有 */
function pose({ does, from, to }: Hand, t: number): Pose {
  if (does === 'drag') {
    const at = t % 3900;
    const p = at < 1000 ? mix({ x: from.x + 40, y: from.y + 44 }, from, soft(at / 650)) : mix(from, to, swing((at - 1000) / 1000));
    return { p, on: Math.min(at / 160, (2800 - at) / 260), down: at > 780 && at < 2200, rip: at > 780 && at < 1200 ? (at - 780) / 420 : null, lift: at < 860 ? 0 : clamp((at - 860) / 140) * clamp((2500 - at) / 300) };
  }
  const at = t % 3400;
  const taps = does === 'twice' ? [980, 1220] : [980];
  const last = taps.filter((x) => at >= x).pop();
  return { p: mix(from, to, soft(at / 900)), on: Math.min(at / 160, (2400 - at) / 260), down: taps.some((x) => at >= x && at < x + 110), rip: last && at < last + 420 ? (at - last) / 420 : null, lift: 0 };
}

export interface Scene {
  /** 换了就是换了一步 */
  key: string;
  aim: Aim;
  /** 光圈的圆角 */
  round: number;
  /** 说明能放在这里面 */
  room: Box;
  /** 手正拖着 */
  held: boolean;
}

export type Light = ReturnType<typeof makeLight>;

export function makeLight(root: HTMLElement) {
  const part = <T extends Element = HTMLElement>(sel: string) => root.querySelector(sel) as unknown as T;
  const path = part<SVGPathElement>('.tour-veil path');
  const [ring, tip, hand, rip, lift] = ['.tour-ring', '.tour-tip', '.tour-hand', '.tour-rip', '.tour-lift'].map((s) => part(s));

  let key: string | null = null;
  let [t0, tip0, handAt, way] = [0, 0, 0, -1];
  let was: { holes: Box[]; ring: Box | null; round: number; tip: Point | null } = { holes: [], ring: null, round: 14, tip: null };
  let is = was;
  let d = '';
  let dragging = false;
  /** 说明该去哪；没到的时候在路上 */
  let goal: Point | null = null;

  const put = (el: HTMLElement, p: Point) => {
    el.style.translate = `${p.x.toFixed(1)}px ${p.y.toFixed(1)}px`;
  };

  return {
    frame(now: number, { key: next, aim, round, room, held }: Scene) {
      if (next !== key) {
        [was, t0, tip0, handAt, way] = [is, now, now, now + (key === null ? FIRST * 2 : FIRST), -1];
        key = next;
        goal = null;
      } else if (held !== dragging) [was, t0] = [is, now];
      // 拿起来、放下：光圈从这一块走到那一块
      dragging = held;
      const flat = reduced();
      const k = flat ? 1 : soft((now - t0) / MOVE);

      const n = k < 1 ? Math.max(was.holes.length, aim.holes.length) : aim.holes.length;
      const holes = Array.from({ length: n }, (_, i) => between(was.holes[i] ?? seed(aim.holes[i]), aim.holes[i] ?? seed(was.holes[i]), k));
      const path_ = veil(innerWidth, innerHeight, holes, 14);
      if (path_ !== d) path.setAttribute('d', (d = path_));

      // 光圈：原来没有的，从外面收拢过来
      const box = aim.ring && between(was.ring ?? grow(aim.ring, 26), aim.ring, k);
      const r = was.ring || !box || !aim.ring ? was.round + (round - was.round) * k : (round * box.w) / aim.ring.w;
      ring.toggleAttribute('data-off', !box);
      if (box) {
        put(ring, box);
        Object.assign(ring.style, { width: `${box.w.toFixed(1)}px`, height: `${box.h.toFixed(1)}px`, borderRadius: `${r.toFixed(1)}px` });
      }

      const size = { w: tip.offsetWidth, h: tip.offsetHeight };
      let at: Point | null;
      if (aim.by === 'stay') at = is.tip;
      else if (aim.by === 'mid') {
        const mid = { x: room.x + (room.w - size.w) / 2, y: room.y + (room.h - size.h) / 2 };
        const off = aim.avoid?.[0] ? uncover({ ...mid, ...size }, aim.avoid[0], { w: innerWidth, h: innerHeight }) : { dx: 0, dy: 0 };
        at = { x: mid.x + off.dx, y: mid.y + off.dy };
        // 要让开的换了地方：走过去
        if (goal && Math.hypot(goal.x - at.x, goal.y - at.y) > 1) [was, tip0] = [{ ...was, tip: is.tip }, now];
        goal = at;
      } else {
        const s = seat(aim.by, size, room, { focus: aim.focus ?? aim.by, avoid: aim.avoid, beside: aim.beside, stay: way });
        // 这一步走到一半，原来那边放不下了：换一边，也是走过去
        if (way >= 0 && s.way !== way) [was, tip0] = [{ ...was, tip: is.tip }, now];
        way = s.way;
        at = s;
      }
      const tipAt = at && was.tip && !flat ? mix(was.tip, at, soft((now - tip0) / MOVE)) : at;
      if (tipAt) put(tip, tipAt);

      is = { holes, ring: box ?? null, round: r, tip: tipAt };

      const show = aim.hand && !held && !flat && now > handAt ? pose(aim.hand, now - handAt) : null;
      hand.style.opacity = String(clamp(show?.on ?? 0));
      lift.style.opacity = String(show ? show.lift * clamp(show.on) : 0);
      rip.style.opacity = String(show?.rip != null ? 1 - show.rip : 0);
      if (!show) return;
      put(hand, show.p);
      hand.toggleAttribute('data-down', show.down);
      put(rip, show.p);
      if (show.rip !== null) rip.style.scale = String(0.4 + show.rip);
      put(lift, { x: show.p.x - 26, y: show.p.y - 18 });
      if (aim.hand?.label && lift.textContent !== aim.hand.label) lift.textContent = aim.hand.label;
    },
    /** 人动手了：别演了 */
    rest() {
      handAt = performance.now() + AGAIN;
    },
    /** 不是这么做：光圈、说明晃一下，再演一遍 */
    nudge() {
      handAt = performance.now() + NOW;
      if (reduced()) return;
      ring.animate({ scale: [1, 1.05, 1] }, { duration: 340, easing: 'ease-out' });
      tip.animate({ scale: [1, 1.025, 1] }, { duration: 340, easing: 'ease-out' });
    },
    /** 做对了：光圈往外散开一圈 */
    cheer() {
      if (reduced() || ring.hasAttribute('data-off')) return;
      const wave = ring.cloneNode() as HTMLElement;
      ring.after(wave);
      const { offsetWidth: w, offsetHeight: h } = ring;
      wave.animate([{ opacity: 1 }, { opacity: 0, scale: `${1 + 36 / w} ${1 + 36 / h}` }], { duration: 560, easing: EASE, fill: 'forwards' }).finished.finally(() => wave.remove());
    },
  };
}
