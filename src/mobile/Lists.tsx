// 从顶栏拉出来的逾期列表：过了日子还没做完的。

import { useLayoutEffect, useMemo, useRef } from 'react';
import { Check } from 'lucide-react';
import { useStore } from '../store/store';
import { useToday } from '../hooks/useToday';
import { hasCheck, titleText, type LNode, type NodeMap } from '../model/types';
import { byOrder, kids, rootOf } from '../model/tree';
import { overdueView } from '../model/overdue';
import { dayLabel, daysBetween } from '../lib/dates';
import { goNode } from './scroll';
import { fadeAway } from './flip';
import { Frame } from './Sheet';
import { EASE, reduced } from '../lib/motion';

const st = useStore.getState;

interface Item {
  node: LNode;
  depth: number;
}

function flatten(nodes: NodeMap, roots: LNode[]): Item[] {
  const out: Item[] = [];
  const walk = (node: LNode, depth: number) => {
    out.push({ node, depth });
    for (const k of kids(nodes, node.id)) walk(k, depth + 1);
  };
  for (const r of roots) walk(r, 0);
  return out;
}

/** 少了的淡掉，别的滑过去补上，多出来的淡进来 */
function useSlide(ref: React.RefObject<HTMLElement | null>, key: unknown) {
  const was = useRef(new Map<string, { el: HTMLElement; x: number; y: number; w: number }>());
  useLayoutEffect(() => {
    const home = ref.current;
    if (!home) return;
    const [old, now] = [was.current, new Map<string, { el: HTMLElement; x: number; y: number; w: number }>()];
    for (const el of home.querySelectorAll<HTMLElement>('[data-slide]')) {
      const id = el.dataset.slide as string;
      const at = { el, x: el.offsetLeft, y: el.offsetTop, w: el.offsetWidth };
      const o = old.get(id);
      now.set(id, at);
      if (!o && old.size) el.animate([{ opacity: 0 }, {}], { duration: 220, easing: EASE });
      else if (o && o.y !== at.y && !reduced()) el.animate([{ transform: `translateY(${o.y - at.y}px)` }, { transform: 'none' }], { duration: 280, easing: EASE });
    }
    for (const [id, o] of old) if (!now.has(id) && !o.el.isConnected) void fadeAway(o.el, home, o);
    was.current = now;
  }, [ref, key]);
}

function Line({ item, sub, onOpen, children }: { item: Item; sub?: string; onOpen: () => void; children?: React.ReactNode }) {
  const { node, depth } = item;
  const done = hasCheck(node) && node.status === 'done';
  return (
    <div className={`li${done ? ' done' : ''}`} style={{ '--d': depth } as React.CSSProperties} data-slide={node.id}>
      {hasCheck(node) ? (
        <label className="ck" htmlFor="tick" role="checkbox" aria-checked={done} aria-label={done ? '取消完成' : '完成'} onClick={() => st().toggleDone([node.id])}>
          {done && <Check size={12} strokeWidth={2.6} />}
        </label>
      ) : (
        <i className="dot" style={node.color ? { background: `var(--c-${node.color})` } : undefined} />
      )}
      <button className="li-main" onClick={onOpen}>
        <span className="li-t">{titleText(node) || '未命名'}</span>
        {sub && <span className="li-s">{sub}</span>}
      </button>
      {children}
    </div>
  );
}

const ago = (date: string, today: string) => {
  const n = daysBetween(date, today);
  return n === 1 ? '昨天' : n === 2 ? '前天' : `${n} 天前`;
};

export function Overdue() {
  const nodes = useStore((s) => s.nodes);
  const today = useToday();
  const { days, tops, count } = useMemo(() => {
    const view = overdueView(nodes, today);
    const roots = Object.values(view.nodes).filter((n) => !n.parentId);
    const by = new Map<string, LNode[]>();
    for (const r of roots) by.set(r.date as string, [...(by.get(r.date as string) ?? []), r]);
    // 近的在上面
    const days = [...by].sort((a, b) => (a[0] < b[0] ? 1 : -1)).map(([date, list]) => ({ date, items: flatten(view.nodes, list.sort(byOrder)) }));
    return { days, tops: roots.map((r) => r.id), count: Object.keys(view.nodes).length };
  }, [nodes, today]);
  const ref = useRef<HTMLDivElement>(null);
  useSlide(ref, days);
  return (
    <Frame
      title="逾期"
      count={count}
      side={
        tops.length > 1 && (
          <button className="plain" onClick={() => st().moveToDate(tops, today)}>
            全部改到今天
          </button>
        )
      }
    >
      <div className="lis" ref={ref}>
        {days.map(({ date, items }) => (
          <section key={date}>
            <h3 data-slide={date}>
              {dayLabel(date, today)}
              <span>{ago(date, today)}</span>
            </h3>
            {items.map((item) => (
              <Line key={item.node.id} item={item} sub={item.depth ? undefined : parents(nodes, item.node.id)} onOpen={() => goNode(item.node.id)}>
                {!item.depth && (
                  <button className="chip" onClick={() => st().moveToDate([item.node.id], today)}>
                    今天
                  </button>
                )}
              </Line>
            ))}
          </section>
        ))}
      </div>
      {!days.length && <p className="none">没有逾期的事了。</p>}
    </Frame>
  );
}

/** 单独逾期的子项：写上它在谁下面 */
function parents(nodes: NodeMap, id: string): string | undefined {
  const root = rootOf(nodes, id);
  if (root.id === id) return undefined;
  const p = nodes[nodes[id].parentId as string];
  return p.id === root.id ? titleText(root) || '未命名' : `${titleText(root) || '未命名'} › ${titleText(p) || '未命名'}`;
}
