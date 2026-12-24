// 现在这一小步，灯打在哪：露出哪几块、光圈套着谁、说明贴着谁、演示什么。
// 都是窗口坐标，每一帧问一次：画布在走，卡片在长高，面板在滑。

import type { Box } from '../../lib/dock';
import { titleText } from '../../model/types';
import { refs } from '../../store/refs';
import { useStore } from '../../store/store';
import { around, grow, middle, type Point } from './place';
import { FAR } from './sample';
import type { Act, Run } from './steps';

/** 演示：双击、点一下、按住拖过去。label：手里拿着的那张写什么 */
export interface Hand {
  does: 'twice' | 'tap' | 'drag';
  from: Point;
  to: Point;
  label?: string;
}

export interface Aim {
  /** 露出来的几块。互相不能叠着，叠着的地方会盖回去 */
  holes: Box[];
  /** 光圈套着谁。null：不套 */
  ring: Box | null;
  /** 说明贴着谁。null：底下中间；mid：画布正中；stay：留在原处（它正在淡掉） */
  by: Box | null | 'mid' | 'stay';
  /** 对准其中的哪一块 */
  focus?: Box;
  /** 说明别挡住 */
  avoid?: Box[];
  /** 说明先放两边，不先放下面 */
  beside?: boolean;
  hand?: Hand;
}

/** 卡片和光圈之间留多少 */
const PAD = 10;

const rect = (sel: string): Box | null => {
  const r = document.querySelector(sel)?.getBoundingClientRect();
  return r?.width ? { x: r.left, y: r.top, w: r.width, h: r.height } : null;
};
export const canvasBox = (): Box => rect('.stage') ?? { x: 0, y: 0, w: innerWidth, h: innerHeight };
/** 未定停稳以后在哪：滑过去的那一会儿不算 */
function docked(): Box | null {
  const [el, c] = [document.querySelector<HTMLElement>('.docked'), canvasBox()];
  return el && { x: c.x + el.offsetLeft, y: c.y + el.offsetTop, w: el.offsetWidth, h: el.offsetHeight };
}

/** 画布上的一块，现在在窗口的哪里 */
function onScreen(b: Box): Box {
  const { panX, panY, zoom } = useStore.getState().view;
  const c = canvasBox();
  return { x: c.x + b.x * zoom + panX, y: c.y + b.y * zoom + panY, w: b.w * zoom, h: b.h * zoom };
}
export function cardAt(id: string): Box | null {
  const b = refs.layout?.boxes.get(id);
  return b ? onScreen(b) : null;
}

const today = () => refs.layout?.days.find((x) => x.isToday);

/** 今天那一栏，线下面空着的那块 */
function blank(): Box | null {
  const d = today();
  return d ? onScreen({ x: d.x, y: 24, w: d.w, h: Math.max(d.bottom - 24, 128) }) : null;
}
/** 今天的日期 */
function pill(): Box | null {
  const d = today();
  return d ? onScreen({ x: d.x, y: -14, w: d.w, h: 28 }) : null;
}
/** 主干在窗口的哪个高度 */
export const lineY = () => canvasBox().y + useStore.getState().view.panY;

/** 今天离画布正中多远（占画布宽的几成） */
export function awayFromToday(): number {
  const d = today();
  const { panX, zoom } = useStore.getState().view;
  return d ? Math.abs((d.x + d.w / 2) * zoom + panX - refs.viewport.w / 2) / refs.viewport.w : 0;
}

/** 要找的那张在画布的哪一边外头；看得见是 null */
export function sideOf(id: string): 'left' | 'right' | null {
  const [b, c] = [cardAt(id), canvasBox()];
  return !b ? null : b.x + b.w < c.x + 24 ? 'left' : b.x > c.x + c.w - 24 ? 'right' : null;
}

/** 从斜下方过来 */
const come = (to: Point): Point => ({ x: to.x + 90, y: to.y + 70 });

/** held：正拖着 */
export function aimAt({ act, id }: { act: Act; id: string }, run: Run, held: boolean): Aim {
  const card = cardAt(run.card);
  const round = (b: Box | null): Aim => ({ holes: b ? [b] : [], ring: b, by: b });
  switch (act) {
    case 'blank': {
      const [b, day] = [blank(), pill()];
      return { ...round(b), avoid: day ? [day] : [], hand: b ? { does: 'twice', from: come(middle(b)), to: middle(b) } : undefined };
    }
    case 'write':
    case 'open': {
      const b = cardAt(id);
      // 面板多半从下面长出来：说明先站到旁边去
      return { ...round(b && grow(b, PAD)), beside: act === 'open' };
    }
    case 'field':
    case 'date':
    case 'shut': {
      const [sheet, row, ctl] = [rect('.attrs'), rect('.attrs [data-line="date"]'), rect('.attrs [data-line="date"] .q-ctl')];
      if (!card || !sheet) return round(card && grow(card, 4));
      const to = ctl && { x: ctl.x + 36, y: ctl.y + ctl.h / 2 + 2 };
      return {
        holes: [grow(card, 4), grow(sheet, 2)],
        ring: row && grow(row, 1),
        by: around([card, grow(sheet, 2)]),
        focus: row ?? sheet,
        beside: true,
        hand: act === 'field' && to ? { does: 'tap', from: come(to), to } : undefined,
      };
    }
    case 'pull': {
      if (!card) return round(null);
      // 往外：线下面的往下，线上面的往上
      const up = refs.layout?.boxes.get(run.card)?.side === 'above';
      const b = grow(card, PAD);
      const room = { x: b.x, y: up ? b.y - 92 : b.y, w: b.w + 84, h: b.h + 92 };
      const from = { x: card.x + Math.min(card.w / 2, 60), y: middle(card).y };
      return { holes: [room], ring: b, by: room, hand: { does: 'drag', from, to: { x: from.x + 56, y: up ? card.y - 48 : card.y + card.h + 48 }, label: '新的子项' } };
    }
    case 'name': {
      const kid = cardAt(id);
      if (!card || !kid) return round(card && grow(card, PAD));
      const b = grow(around([card, kid]), PAD);
      return { holes: [b], ring: grow(kid, 5), by: b, focus: kid };
    }
    case 'go': {
      const far = sideOf(FAR) ? null : cardAt(FAR);
      return { holes: [], ring: far && grow(far, PAD), by: null };
    }
    case 'home':
      return { holes: [], ring: null, by: null };
    case 'drop': {
      const box = rect('.docked');
      if (!card || !box) return round(card && grow(card, PAD));
      const [a, b, day] = [grow(card, PAD), grow(box, 5), pill()];
      const n = useStore.getState().nodes[run.card];
      // 说明放到日期的下面去，底下是空着的
      return { holes: [a, b], ring: held ? b : a, by: day ? around([a, day]) : a, focus: a, avoid: [b], hand: { does: 'drag', from: { x: card.x + Math.min(card.w / 2, 70), y: middle(card).y }, to: middle(box), label: n && titleText(n) } };
    }
    case 'place': {
      const [box, home] = [rect('.docked'), docked()];
      const b = box && grow(box, 5);
      return { holes: b ? [b] : [], ring: b, by: 'mid', avoid: home ? [grow(home, 5)] : [] };
    }
    case 'done': {
      if (run.job === 'walk') return { holes: [], ring: null, by: null };
      if (run.job === 'loose') return aimAt({ act: 'place', id }, run, held);
      const [it, own] = [cardAt(id), run.job === 'child' ? card : null];
      return round(it && grow(own ? around([own, it]) : it, PAD));
    }
  }
}
