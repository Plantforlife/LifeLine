// 月历：顶栏点月份跳日子、菜单和属性里选日期都用它。左右划换月。

import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from 'lucide-react';
import { useStore } from '../store/store';
import { useToday } from '../hooks/useToday';
import { monthDays, shiftMonth } from '../lib/dates';
import { getIndex } from '../model/tree';
import { useLinger } from '../hooks/useLinger';
import { goDay } from './scroll';
import { setUI, ui, useUI } from './ui';

const WEEK = ['一', '二', '三', '四', '五', '六', '日'];

/** 左右划换月：日子跟着手指走一截；松手时走得够远、或者甩得够快就换 */
function bindSwipe(el: HTMLElement, turn: (d: 1 | -1) => void): () => void {
  let from: { x: number; y: number } | null = null;
  let on = false;
  let dx = 0;
  let trail: { x: number; t: number }[] = [];
  const cells = () => el.querySelector<HTMLElement>('.cells');
  const put = (x: number, back = false) => {
    const c = cells();
    if (!c) return;
    c.style.transition = back ? 'transform 240ms cubic-bezier(0.22, 1, 0.36, 1), opacity 240ms' : 'none';
    c.style.transform = x ? `translateX(${x * 0.55}px)` : '';
    c.style.opacity = x ? `${Math.max(0.2, 1 - Math.abs(x) / 260)}` : '';
  };
  const start = (e: TouchEvent) => {
    const t = e.touches[0];
    from = e.touches.length === 1 ? { x: t.clientX, y: t.clientY } : null;
    on = false;
    trail = [];
  };
  const move = (e: TouchEvent) => {
    if (!from) return;
    const t = e.touches[0];
    dx = t.clientX - from.x;
    const dy = Math.abs(t.clientY - from.y);
    if (!on) {
      if (Math.max(Math.abs(dx), dy) < 8) return;
      if (Math.abs(dx) < dy * 1.4) return void (from = null);
      on = true;
    }
    trail = [...trail.filter((p) => e.timeStamp - p.t < 90), { x: t.clientX, t: e.timeStamp }];
    put(dx);
  };
  const end = (e: TouchEvent) => {
    from = null;
    if (!on) return;
    on = false;
    const near = trail.filter((p) => e.timeStamp - p.t < 90);
    const [a, b] = [near[0], near[near.length - 1]];
    const v = a && b.t > a.t ? (b.x - a.x) / (b.t - a.t) : 0;
    const far = Math.abs(dx) > 64 && v * dx >= 0;
    if (e.type === 'touchend' && (far || (Math.abs(v) > 0.35 && v * dx > 0))) turn(dx < 0 ? 1 : -1);
    else put(0, true);
  };
  el.addEventListener('touchstart', start, { passive: true });
  el.addEventListener('touchmove', move, { passive: true });
  el.addEventListener('touchend', end);
  el.addEventListener('touchcancel', end);
  return () => {
    el.removeEventListener('touchstart', start);
    el.removeEventListener('touchmove', move);
    el.removeEventListener('touchend', end);
    el.removeEventListener('touchcancel', end);
  };
}

/** near：还没选过时，先翻到哪天那个月 */
export function Month({ value, near = null, onPick }: { value: string | null; near?: string | null; onPick: (date: string) => void }) {
  const nodes = useStore((s) => s.nodes);
  const today = useToday();
  const [ym, setYm] = useState((value ?? near ?? today).slice(0, 7));
  const [dir, setDir] = useState(0);
  const ref = useRef<HTMLDivElement>(null);
  const [y, m] = ym.split('-').map(Number);
  const cells = useMemo(() => monthDays(ym), [ym]);
  const { roots } = getIndex(nodes);
  const turn = (months: number) => {
    setDir(Math.sign(months));
    setYm((was) => shiftMonth(was, months));
  };
  useEffect(() => bindSwipe(ref.current as HTMLDivElement, turn), []);
  return (
    <div className="month" ref={ref}>
      <div className="month-head">
        <button className="ib" aria-label="上一年" onClick={() => turn(-12)}>
          <ChevronsLeft size={18} strokeWidth={1.6} />
        </button>
        <button className="ib" aria-label="上个月" onClick={() => turn(-1)}>
          <ChevronLeft size={18} strokeWidth={1.6} />
        </button>
        <span>
          {y} 年 {m} 月
        </span>
        <button className="ib" aria-label="下个月" onClick={() => turn(1)}>
          <ChevronRight size={18} strokeWidth={1.6} />
        </button>
        <button className="ib" aria-label="下一年" onClick={() => turn(12)}>
          <ChevronsRight size={18} strokeWidth={1.6} />
        </button>
      </div>
      <div className="week">
        {WEEK.map((w) => (
          <span key={w}>{w}</span>
        ))}
      </div>
      <div className="cells" key={ym} data-dir={dir}>
        {cells.map((k) => (
          <button
            key={k}
            className={['cell', !k.startsWith(ym) && 'out', k === today && 'today', k === value && 'on', roots.has(k) && 'has'].filter(Boolean).join(' ')}
            aria-label={k}
            aria-pressed={k === value}
            onClick={() => onPick(k)}
          >
            {Number(k.slice(8))}
          </button>
        ))}
      </div>
    </div>
  );
}

/** 从顶栏的月份那里展开；选一天就过去（那天没有事也过去，可以直接记） */
export function CalendarPane() {
  const open = useUI((s) => s.calendar);
  const { shown, leaving } = useLinger(open || null, 200);
  if (!shown) return null;
  const close = () => setUI({ calendar: false });
  return (
    <div className={`layer${leaving ? ' out' : ''}`}>
      <div className="veil light" onClick={close} />
      <div className="drop" role="dialog" aria-label="选日期跳过去">
        <Month
          value={ui().at.day || null}
          onPick={(date) => {
            close();
            useStore.setState({ pinnedDay: date });
            requestAnimationFrame(() => goDay(date));
          }}
        />
      </div>
    </div>
  );
}
