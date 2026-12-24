// 改了数据以后，一条时间轴上的东西怎么进、怎么出：
// 新来的淡入，删掉的在原处淡出，收起来的进到父节点里、展开从父节点里出来，拖过来的从手里落下去，折线多一根少一根是长出来、缩回去。
// 一直都在、只是换了地方的卡片和框，是样式里的过渡（app.css 的 data-anim），不归这里管。
//
// React 拿掉的元素，它自己已经不管了：原样放回去、点不到、淡完就扔，不用为了淡出再画一遍。
// 平移、缩放时每一帧都会走到这里，数据没变就什么也不做。

import { useLayoutEffect, useRef, type RefObject } from 'react';
import type { Point } from '../layout/camera';
import { L } from '../layout/constants';
import { branchPath, type Connector, type Layout, type NodeBox } from '../layout/layout';
import { EASE, reduced } from '../lib/motion';
import { subtree } from '../model/tree';
import type { NodeMap } from '../model/types';

/** 松手时手里拿着什么 */
export interface Hand {
  ids: string[];
  /** 拿的是还没有的（复制、拖出来的新子项）：落下去的是这一次多出来的那些 */
  fresh: boolean;
  /** 手里那张卡片的左上角。onBoard 给了就是那条时间轴上的坐标，没给就是画布上的 */
  x: number;
  y: number;
  world?: 'main' | 'board';
  at: number;
}

interface Flow {
  layout: Layout;
  nodes: NodeMap;
  /** 换了页签、换了缩放档：整个换了一幅，不是改了数据 */
  off: boolean;
  /** 这一次整幅的坐标换算了多少（同步换上来时，眼前的东西留在原处） */
  by?: Point;
  hand: RefObject<Hand | null>;
  /** 画布上的一点，在这条时间轴上是哪里 */
  place: (p: Point) => Point;
  name: 'main' | 'board';
}

/** 和样式里 data-anim 的过渡一样长：一起走、一起停 */
const MOVE = 260;
/** 删掉的先走，别的晚一点点再靠过来 */
const LAG = '40ms';
/** 一起删掉的一张接一张地走，最多错开这么多张 */
const STEP = 22;
const STEPS = 8;
/** 一次走掉的比这多：不一张一张来了，整批一起淡掉 */
const MANY = 32;

const ZERO: Point = { x: 0, y: 0 };
const ITEM = '.node[data-node-id], .frame, .pill[data-date], .joint, path';
const FROM_SMALL = 'translate(var(--x), var(--y)) scale(0.95)';
const TO_SMALL = 'translate(var(--x), var(--y)) scale(0.92)';

type El = HTMLElement | SVGElement;

/** 这一次哪些拿掉了、哪些是新来的（只是换了先后的不算） */
function changes(records: MutationRecord[]) {
  const gone = new Map<El, Node>();
  const come = new Set<El>();
  const item = (n: Node): n is El => n instanceof Element && !(n as El).dataset.out && n.matches(ITEM);
  for (const r of records) {
    for (const n of r.addedNodes) if (item(n) && n.isConnected) come.add(n);
    for (const n of r.removedNodes) if (item(n) && !n.isConnected) gone.set(n, r.target);
  }
  for (const r of records) for (const n of r.removedNodes) if (n.isConnected) come.delete(n as El);
  return { gone, come };
}

/** 收在谁里面：最近的、收起来了的、看得见的那个长辈 */
function holder(nodes: NodeMap, id: string, boxes: Map<string, NodeBox>): NodeBox | null {
  for (let p = nodes[id]?.parentId; p; p = nodes[p]?.parentId) if (nodes[p]?.collapsed && boxes.has(p)) return boxes.get(p)!;
  return null;
}

/** 在哪一天。框、交点写着 data-on，日期牌写着 data-date，折线看它自己的编号 */
const dayOf = (x: El, lay: Layout): string | undefined =>
  x.dataset.on ?? x.dataset.date ?? (x.dataset.link && lay.connectors.find((c) => c.id === x.dataset.link)?.date);

/** 折线缩成一点，藏在父节点边上 */
const shut = (c: Connector, p: NodeBox): string => {
  const [x, y] = [p.x + L.ELBOW_X, c.dir > 0 ? p.y + p.h : p.y];
  return branchPath(x, y, c.to.map(() => ({ x, y })), c.dir);
};

/** 折线原来的样子，画成现在这么多根：原来就有的在原来的地方，新来的先和旁边那根叠着 */
function before(a: Connector, b: Connector): string {
  const at = new Map(a.to.map((t) => [t.id, t]));
  let near = a.to.find((t) => b.to.some((u) => u.id === t.id)) ?? a.to[0];
  return branchPath(
    a.x,
    a.y,
    b.to.map((t) => (near = at.get(t.id) ?? near)),
    b.dir,
  );
}

const path = (d: string) => `path("${d}")`;
const timing = (duration: number, delay = 0): KeyframeAnimationOptions => ({ duration, delay, easing: EASE, fill: 'both' });
/** 从这个样子变成现在的样子 */
const from = (el: Element, frame: Keyframe, duration: number, delay = 0) => el.animate([{ offset: 0, ...frame }], { duration, delay, easing: EASE, fill: 'backwards' });

export function useFlow(root: RefObject<HTMLElement | null>, { layout, nodes, off, by = ZERO, hand, place, name }: Flow) {
  const watch = useRef<MutationObserver | null>(null);
  const was = useRef<{ layout: Layout; nodes: NodeMap } | null>(null);

  useLayoutEffect(() => {
    const mo = new MutationObserver(() => {});
    for (const el of root.current?.parentElement?.querySelectorAll('[data-flow]') ?? []) mo.observe(el, { childList: true });
    watch.current = mo;
    return () => mo.disconnect();
  }, [root]);

  useLayoutEffect(() => {
    const records = watch.current?.takeRecords() ?? [];
    const a = was.current;
    was.current = { layout, nodes };
    const el = root.current;
    if (!el || !a) return;
    if (off) return el.parentElement?.querySelectorAll('[data-flow] > [data-out]').forEach((x) => x.remove());
    const held = hand.current && performance.now() - hand.current.at < 200 ? hand.current : null;
    if (a.nodes === nodes && !held) return;

    const quiet = reduced();
    const { gone, come } = changes(records);
    /** 旧的那一幅里的东西，在现在的坐标里要加上这么多，才还在屏幕上原来的地方 */
    const shift = `${by.x}px ${by.y}px`;
    /** 整天整天地滑进来、滑出去的（旁边少了一天、多了一天）：牌子也一起进出。那一天往右挪了多少 */
    const days = (moved: Iterable<El>) => {
      const by = new Map<string, number>();
      for (const x of moved) {
        const [o, d] = [a.layout, layout].map((l) => l.dayByDate.get(x.dataset.date ?? ''));
        if (o && d) by.set(d.date, d.x + d.w / 2 - o.x - o.w / 2);
      }
      return by;
    };

    /** 放回去，动完就扔 */
    const back = (x: El, home: Node, first: boolean) => {
      x.dataset.out = '';
      delete x.dataset.nodeId;
      delete x.dataset.date;
      x.style.transition = 'none';
      home.insertBefore(x, first ? (home === el ? (el.firstElementChild?.nextSibling ?? null) : home.firstChild) : null);
    };
    const leave = (x: El, frames: [Keyframe, number, number?][]) => {
      const all = frames.map(([to, ms, delay]) => x.animate([to], timing(ms, delay)).finished);
      Promise.allSettled(all).then(() => x.remove());
    };

    // ── 走掉的 ──
    const out = quiet ? new Map<string, number>() : days(gone.keys());
    const cards: { x: El; home: Node; id: string; b: NodeBox | undefined }[] = [];
    const rest = new Map<Node, El[]>();
    let deleted = false;
    for (const [x, home] of gone) {
      const { nodeId: id, link } = x.dataset;
      if (id) {
        cards.push({ x, home, id, b: a.layout.boxes.get(id) });
        if (!nodes[id]) deleted = true;
        continue;
      }
      const slide = out.get(dayOf(x, a.layout) ?? '');
      if (slide !== undefined) {
        back(x, home, home !== el);
        x.style.translate = shift;
        leave(x, [
          [{ translate: `${slide}px 0px` }, MOVE],
          [{ opacity: 0 }, MOVE],
        ]);
        continue;
      }
      const pid = link?.startsWith('child:') ? link.slice(6) : '';
      const p = pid && nodes[pid]?.collapsed ? layout.boxes.get(pid) : undefined;
      const c = p && a.layout.connectors.find((k) => k.id === link);
      if (p && c && !quiet) {
        back(x, home, true);
        x.style.translate = shift;
        leave(x, [
          [{ d: path(shut(c, p)), translate: '0px 0px' } as Keyframe, MOVE],
          [{ opacity: 0 }, 200],
        ]);
      } else rest.set(home, [...(rest.get(home) ?? []), x]);
    }
    /** 一批一起淡掉：只多一层，不是一个一层 */
    const fade = (list: El[], home: Node, first: boolean, ms: number) => {
      const svg = home instanceof SVGElement;
      const box = svg ? document.createElementNS('http://www.w3.org/2000/svg', 'g') : document.createElement('div');
      box.setAttribute('class', 'shades');
      for (const x of list) {
        delete x.dataset.nodeId;
        delete x.dataset.date;
        x.style.transition = 'none';
      }
      box.append(...list);
      back(box, home, first);
      box.style.translate = shift;
      leave(box, [[{ opacity: 0 }, ms]]);
    };
    for (const [home, list] of rest) fade(list, home, home !== el, 170);

    if (quiet || cards.length > MANY) {
      if (cards.length) fade(cards.map((c) => c.x), cards[0].home, true, 200);
    } else {
      cards.sort((p, q) => (p.b?.x ?? 0) - (q.b?.x ?? 0) || (p.b?.y ?? 0) - (q.b?.y ?? 0));
      let i = 0;
      for (const { x, home, id, b } of cards) {
        // 手里拿走的：它在手里，原处不用再演一遍
        if (held && !held.fresh && held.ids.some((h) => h === id || subtree(nodes, h).some((n) => n.id === id))) continue;
        back(x, home, true);
        x.style.translate = shift;
        const to = nodes[id] ? (layout.boxes.get(id) ?? holder(nodes, id, layout.boxes)) : null;
        if (to && b)
          leave(x, [
            [{ translate: `${to.x - b.x}px ${to.y - b.y}px` }, MOVE],
            [{ opacity: 0 }, 200],
          ]);
        else leave(x, [[{ opacity: 0, transform: TO_SMALL }, 220, Math.min(i++, STEPS) * STEP]]);
      }
    }
    el.style.setProperty('--lag', deleted && !held ? LAG : '0ms');

    // ── 从手里落下去的 ──
    const landed = new Set<string>();
    if (held && !quiet) {
      const p = held.world ? (held.world === name ? held : null) : place(held);
      const own = new Map<string, El>();
      for (const x of el.querySelectorAll<HTMLElement>('.node[data-node-id]')) own.set(x.dataset.nodeId!, x);
      const ids = held.fresh ? [...own.keys()].filter((id) => !a.nodes[id] && nodes[id] && (!nodes[id].parentId || a.nodes[nodes[id].parentId])) : held.ids;
      ids.forEach((id, i) => {
        const b = layout.boxes.get(id);
        if (!b || !p) return;
        // 好几张叠在手里，差一点点
        const [dx, dy] = [p.x + i * 6 - b.x, p.y + i * 6 - b.y];
        for (const n of subtree(nodes, id)) {
          const x = own.get(n.id);
          if (!x) continue;
          landed.add(n.id);
          // 样式里那段从旧地方滑过来的过渡不要了：它是从手里来的
          for (const t of x.getAnimations()) if (t instanceof CSSTransition && t.transitionProperty === 'transform') t.cancel();
          x.animate(
            [
              { translate: `${dx}px ${dy}px`, opacity: 1, zIndex: 7 },
              { translate: '0px 0px', opacity: 1, zIndex: 7 },
            ],
            { duration: MOVE, easing: EASE },
          );
        }
      });
    }

    // ── 新来的 ──
    const into = quiet ? out : days(come);
    for (const x of come) {
      const { nodeId: id, link } = x.dataset;
      const slide = id ? undefined : into.get(dayOf(x, layout) ?? '');
      if (slide !== undefined) {
        from(x, { translate: `${by.x - slide}px ${by.y}px`, opacity: 0 }, MOVE);
        continue;
      }
      if (id) {
        if (landed.has(id)) continue;
        const b = layout.boxes.get(id);
        const old = a.nodes[id] ? (a.layout.boxes.get(id) ?? holder(a.nodes, id, a.layout.boxes)) : null;
        if (quiet) from(x, { opacity: 0 }, 160);
        else if (old && b) {
          from(x, { translate: `${old.x + by.x - b.x}px ${old.y + by.y - b.y}px` }, MOVE);
          from(x, { opacity: 0 }, 220);
        } else from(x, { opacity: 0, transform: FROM_SMALL }, 240, 50);
        continue;
      }
      const pid = link?.startsWith('child:') ? link.slice(6) : '';
      const p = pid && a.nodes[pid]?.collapsed ? a.layout.boxes.get(pid) : undefined;
      const c = p && layout.connectors.find((k) => k.id === link);
      if (p && c && !quiet) from(x, { d: path(shut(c, p)), translate: shift, opacity: 0 } as Keyframe, MOVE);
      else from(x, { opacity: 0 }, 260, quiet ? 0 : 60);
    }

    // ── 折线多了几根、少了几根：跟着卡片一起长、一起缩 ──
    if (quiet || by.x || by.y) return;
    const [then, now] = [a.layout, layout].map((l) => new Map(l.connectors.map((c) => [c.id, c])));
    for (const x of el.querySelectorAll<SVGPathElement>('path[data-link]')) {
      const [o, c] = [then.get(x.dataset.link!), now.get(x.dataset.link!)];
      if (!o || !c || come.has(x) || o.to.length === c.to.length) continue;
      if (o.to.length > c.to.length) {
        // 少掉的那几根自己淡掉
        const g = x.cloneNode() as SVGPathElement;
        delete g.dataset.link;
        g.setAttribute('d', o.d);
        back(g, x.parentNode!, true);
        leave(g, [[{ opacity: 0 }, 160]]);
      }
      x.animate([{ d: path(before(o, c)) }, { d: path(c.d) }] as Keyframe[], { duration: MOVE, easing: EASE });
    }
  });
}
