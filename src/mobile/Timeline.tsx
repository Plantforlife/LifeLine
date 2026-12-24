// 竖着的时间轴。一打开只画今天前后的一段，闲下来再往两头接；往上接的时候把滚动位置补回来，画面不动。
// 未定那一页也是它：四栏当成四天，全画出来。

import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Plus } from 'lucide-react';
import { useStore } from '../store/store';
import { refs } from '../store/refs';
import { useToday } from '../hooks/useToday';
import { todayKey } from '../lib/dates';
import { titleText } from '../model/types';
import { dayKeyOf, subtree } from '../model/tree';
import { whenKey, whenOfKey, WHENS } from '../model/when';
import { buildDays, linesOf, rangeAround, sizeIn, type Day, type Range } from './rows';
import { capture, daysBetweenTops, play } from './flip';
import { bindTouch, touching } from './touch';
import { onTap } from './edit';
import { pages, tl } from './pages';
import { edges, goDay, holdStill, settle, STILL, stopLine, under } from './scroll';
import { setUI, ui, useUI, type Level, type Page } from './ui';
import type { Spot } from './drop';
import { Lines, RowView } from './Card';

/** 一打开画今天前后各多少行 */
const FIRST = { before: 30, after: 50 };
/** 换远近时留下前后各多少行：最密的那一档也够铺满两屏 */
const NEAR = 60;
/** 停下来以后每次往外接多少行，一直接到上下各留够多少屏：甩得再快也不容易碰到头。一天一条是用来跑远路的，留得多 */
const MORE: Record<Level, { chunk: number; spare: number }> = {
  full: { chunk: 60, spare: 7 },
  titles: { chunk: 60, spare: 7 },
  days: { chunk: 180, spare: 30 },
};

/** 拖动时预览的小节点：松手就落在这里 */
function Slot({ text, depth, lines }: { text: string; depth: number; lines: boolean[] }) {
  return (
    <div className="row slot" style={{ '--d': depth } as React.CSSProperties} data-slot>
      <Lines lines={lines} />
      <div className="mini">{text}</div>
    </div>
  );
}

/** month：总览里这个月的第一天，上面写着哪个月 */
type DayProps = { day: Day; level: Level; today: string; month: string | null; spot: Spot | null; slotText: string; lifted: ReadonlySet<string> | null };

const DayView = memo(function DayView({ day, level, today, month, spot, slotText, lifted }: DayProps) {
  const when = whenOfKey(day.date);
  const pill =
    when === null ? (
      <span className={`pill${day.isToday ? ' today' : ''}`} data-flip={`d:${day.date}`}>
        {day.label}
      </span>
    ) : (
      // 一栏的名字，点一下在这一栏记一条
      <button className="pill when" data-flip={`d:${day.date}`} aria-label={`记在「${day.label}」`}>
        {day.label}
        <Plus size={13} strokeWidth={1.8} />
      </button>
    );
  if (level === 'days') {
    return (
      <section className={`day line${day.date < today ? ' past' : ''}`} data-date={day.date}>
        {month && <h2 className="month-name">{month}</h2>}
        <div className="line-in">
          <i className={`bead${day.isToday ? ' today' : ''}`} style={{ '--s': `${Math.min(18, day.total ? 6 + Math.sqrt(day.total) * 2.6 : 5)}px` } as React.CSSProperties} />
          {pill}
          <span className="sum">
            {day.rows
              .filter((r) => !r.depth)
              .slice(0, 5)
              .map((r) => titleText(r.node) || '未命名')
              .join(' · ')}
          </span>
          {day.total > 0 && <span className="num">{day.total}</span>}
        </div>
      </section>
    );
  }
  let rows = day.rows.map((r) => <RowView key={r.id} row={r} level={level} today={today} lifted={!!lifted?.has(r.id)} />);
  if (spot) {
    // 小节点排进来以后，左边的竖线要跟着重新接
    const at = spot.afterId ? day.rows.findIndex((r) => r.id === spot.afterId) + 1 : 0;
    const depths = day.rows.map((r) => r.depth);
    depths.splice(at, 0, spot.depth);
    const lines = linesOf(depths);
    rows = day.rows.map((r, i) => <RowView key={r.id} row={r} level={level} today={today} lifted={!!lifted?.has(r.id)} lines={lines[i < at ? i : i + 1]} />);
    rows.splice(at, 0, <Slot key="slot" text={slotText} depth={spot.depth} lines={lines[at]} />);
  }
  return (
    <section className="day" data-date={day.date}>
      {pill}
      {rows}
      {!rows.length && <div className="none">{when !== null ? WHENS[when].hint : day.isToday ? '今天还没有事' : '这天还没有事'}</div>}
    </section>
  );
});

/** 未定的四栏一次全画出来 */
const ALL: Range = { from: whenKey(0), to: whenKey(WHENS.length) };

export function Timeline({ page }: { page: Page }) {
  const own = pages[page];
  const undated = page === 'undated';
  /** 翻到这一页了：在底下的那一页只跟着数据变，不滚、不做动画 */
  const here = useUI((s) => s.page === page);
  const nodes = useStore((s) => s.nodes);
  const showProgress = useStore((s) => s.showProgress);
  const pinned = useStore((s) => s.pinnedDay);
  const editing = useStore((s) => s.editingId);
  const today = useToday();
  const level = useUI((s) => (undated ? 'full' : s.level));
  const spot = useUI((s) => s.spot);
  const drag = useUI((s) => s.drag);
  const prev = useRef<Day[]>([]);
  const days = useMemo(() => (prev.current = buildDays(nodes, { today, showProgress, extra: pinned, undated }, prev.current)), [nodes, today, showProgress, pinned, undated]);
  const [range, setRange] = useState<Range>(() => (undated ? ALL : rangeAround(days, today, FIRST.before, FIRST.after)));
  const boxRef = useRef<HTMLDivElement>(null);
  /** 往上接之前最上面那一天在哪：接完把滚动位置补回来 */
  const keep = useRef<{ el: HTMLElement; top: number } | null>(null);
  const live = useRef({ days, range, level });
  live.current = { days, range, level };

  const lifted = useMemo(() => (drag?.id ? new Set(subtree(nodes, drag.id).map((n) => n.id)) : null), [drag, nodes]);
  const slotText = drag ? (drag.id && nodes[drag.id] ? titleText(nodes[drag.id]) || '未命名' : '新的一条') : '';

  useLayoutEffect(() => {
    const k = keep.current;
    keep.current = null;
    if (k && boxRef.current) boxRef.current.scrollTop += k.el.offsetTop - k.top;
  }, [range]);

  // 数据变了：改之前记下位置，画好以后从原处滑过来。别的设备改的，眼前的不动
  const still = useRef<(() => void) | null>(null);
  useEffect(
    () =>
      useStore.subscribe((s, p) => {
        if (s.nodes === p.nodes || tl !== own) return;
        capture(boxRef.current, p.nodes);
        if (refs.remote) still.current ??= holdStill();
      }),
    [own],
  );
  useLayoutEffect(() => {
    still.current?.();
    still.current = null;
    if (tl === own) play(boxRef.current);
  }, [days, spot, own]);

  /** 哪一头快到头了就接一段；返回还要不要接着来 */
  const grow = useCallback((up: boolean): boolean => {
    const box = boxRef.current;
    const { days: all, range: r, level: lv } = live.current;
    if (!box || !all.length) return false;
    const size = sizeIn(lv);
    const { chunk } = MORE[lv];
    const a = all.findIndex((d) => d.date >= r.from);
    let b = all.length - 1;
    while (b > 0 && all[b].date > r.to) b--;
    const spare = MORE[lv].spare * box.clientHeight;
    const next = { ...r };
    if (up && a > 0 && box.scrollTop < spare) {
      let i = a;
      for (let n = 0; i > 0 && n < chunk; ) n += size(all[--i]);
      const first = box.firstElementChild?.firstElementChild as HTMLElement | null;
      if (first) keep.current = { el: first, top: first.offsetTop };
      next.from = all[i].date;
    }
    if (b < all.length - 1 && box.scrollHeight - box.clientHeight - box.scrollTop < spare) {
      let i = b;
      for (let n = 0; i < all.length - 1 && n < chunk; ) n += size(all[++i]);
      next.to = all[i].date;
    }
    if (next.from === r.from && next.to === r.to) return false;
    setRange(next);
    return true;
  }, []);

  /** 现在看到哪一天、今天在不在屏幕上。看到的是停在线上的那天：跳到哪天，认的就是哪天；写字时认正在写的那天 */
  const locate = useCallback(() => {
    const box = boxRef.current;
    if (!box || tl !== own) return;
    const list = box.firstElementChild as HTMLElement;
    const { top, bottom } = edges();
    const y0 = box.scrollTop + top;
    const y1 = box.scrollTop + box.clientHeight - bottom;
    const seen = daysBetweenTops(list, y0 + 12, y1 - 40);
    if (!seen.length) return;
    const { nodes: all, editingId } = useStore.getState();
    const mine = editingId && all[editingId] ? dayKeyOf(all, editingId) : null;
    const line = box.scrollTop + stopLine() + 8;
    const now = (live.current.days.find((d) => d.isToday) ?? live.current.days[0]).date;
    const day = seen.find((d) => d.dataset.date === mine) ?? [...seen].reverse().find((d) => d.offsetTop <= line) ?? seen[0];
    const first = seen[0].dataset.date as string;
    const last = seen[seen.length - 1].dataset.date as string;
    const at = { day: day.dataset.date as string, away: now < first ? (-1 as const) : now > last ? (1 as const) : (0 as const) };
    const cur = ui().at;
    own.at = at;
    if (cur.day !== at.day || cur.away !== at.away) setUI({ at });
  }, [own]);

  // 一打开就停在今天；未定那一页从头看起
  useLayoutEffect(() => {
    own.box = boxRef.current;
    own.show = (date, only) => {
      const { days: all, range: r } = live.current;
      const size = sizeIn(own === pages.time ? ui().level : 'full');
      if (only) setRange(rangeAround(all, date, NEAR, NEAR, size));
      else if (date < r.from || date > r.to) setRange(rangeAround(all, date, FIRST.before, FIRST.after, size));
    };
    if (own === pages.time) goDay(todayKey(), true);
    return () => {
      own.box = null;
      own.show = null;
    };
  }, [own]);

  useEffect(() => {
    const box = boxRef.current as HTMLDivElement;
    let idle = 0;
    let still = 0;
    let raf = 0;
    // 停下来、手指离开了才往上接：滚动中改位置，iOS 会一下子停住
    const rest = (ms = 160) => {
      idle = window.setTimeout(() => {
        if (touching() || ui().drag) return rest();
        own.gliding = false;
        if ((tl === own && settle()) || grow(true)) rest();
      }, ms);
    };
    const wait = (ms?: number) => {
      clearTimeout(idle);
      rest(ms);
    };
    own.wait = wait;
    const onScroll = () => {
      own.moved = performance.now();
      // 手指按着的时候动了，才是人在滑；自己挪位置（给键盘让位、往上接）不算
      if (touching() && !ui().drag) own.gliding = true;
      clearTimeout(still);
      still = window.setTimeout(() => own.arm?.(true), STILL);
      wait();
      if (box.scrollHeight - box.clientHeight * 3 - box.scrollTop < 0) grow(false);
      if (!raf)
        raf = requestAnimationFrame(() => {
          raf = 0;
          locate();
        });
    };
    box.addEventListener('scroll', onScroll, { passive: true });
    const off = bindTouch(box, own);
    // 键盘弹出、收起，看得见的地方变了，线也跟着挪
    const size = new ResizeObserver(locate);
    size.observe(box);
    rest();
    return () => {
      own.wait = null;
      size.disconnect();
      box.removeEventListener('scroll', onScroll);
      clearTimeout(idle);
      clearTimeout(still);
      cancelAnimationFrame(raf);
      off();
    };
  }, [grow, locate, own]);
  useLayoutEffect(locate, [locate, days, range, level, here, editing]);

  const first = days.findIndex((d) => d.date >= range.from);
  const shown = days.filter((d) => d.date >= range.from && d.date <= range.to);
  const monthOf = (i: number): string | null => {
    const ym = days[i].date.slice(0, 7);
    if (level !== 'days' || days[i - 1]?.date.startsWith(ym)) return null;
    const [y, m] = ym.split('-').map(Number);
    return y === Number(today.slice(0, 4)) ? `${m} 月` : `${y} 年 ${m} 月`;
  };
  return (
    <div className="tl" ref={boxRef} data-page={page} data-level={level} onClick={onTap} onMouseDown={keepTyping}>
      <div className="tl-list">
        {shown.map((d, i) => (
          <DayView key={d.date} day={d} level={level} today={today} month={monthOf(first + i)} spot={spot?.date === d.date ? spot : null} slotText={spot?.date === d.date ? slotText : ''} lifted={lifted && d.rows.some((r) => lifted.has(r.id)) ? lifted : null} />
        ))}
      </div>
    </div>
  );
}

/** 正在打字时点另一张卡片：先别让输入框失去焦点，不然键盘会收一下再弹出来（点空白处照样收） */
function keepTyping(e: React.MouseEvent) {
  const t = under(e);
  if (useStore.getState().editingId && t.closest('.card') && !t.closest('textarea')) e.preventDefault();
}
