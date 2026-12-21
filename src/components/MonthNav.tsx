// 顶栏的按月跳转：「‹ 12 月 ›」，点月份名弹出小日历，有事的日子标个点。

import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useStore } from '../store/store';
import { refs } from '../store/refs';
import { dayAtX } from '../layout/layout';
import { todayKey } from '../lib/dates';

const noFocus = (e: React.MouseEvent) => e.preventDefault();
const pad = (n: number) => String(n).padStart(2, '0');
const monthKey = (y: number, m: number) => `${y}-${pad(m)}`;
const WEEK = ['一', '二', '三', '四', '五', '六', '日'];

function shift(ym: string, delta: number): string {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return monthKey(d.getFullYear(), d.getMonth() + 1);
}

/** 视口中间那一天所在的月份 */
function centerMonth(): string {
  const lay = refs.layout;
  const { panX, zoom } = useStore.getState().view;
  const day = lay ? dayAtX(lay, (refs.viewport.w / 2 - panX) / zoom) : null;
  return (day?.date ?? todayKey()).slice(0, 7);
}

/** 跳到某个月：那个月有事就跳到第一件；没有就往那个方向找最近的一天 */
function jumpMonth(ym: string, dir: 1 | -1) {
  const lay = refs.layout;
  if (!lay?.days.length) return;
  const inMonth = lay.days.filter((d) => d.date.startsWith(ym));
  if (inMonth.length) {
    useStore.getState().jumpTo(inMonth[0].date);
    return;
  }
  const start = `${ym}-01`;
  const pick = dir > 0 ? lay.days.find((d) => d.date > start) : [...lay.days].reverse().find((d) => d.date < start);
  if (pick) useStore.getState().jumpTo(pick.date);
  else useStore.getState().showToast(dir > 0 ? '后面没有事了' : '前面没有事了');
}

function Calendar({ initial, onClose }: { initial: string; onClose: () => void }) {
  const [ym, setYm] = useState(initial);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const close = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node) && !(e.target as HTMLElement).closest('.month-label')) onClose();
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('pointerdown', close);
    window.addEventListener('keydown', esc);
    return () => {
      window.removeEventListener('pointerdown', close);
      window.removeEventListener('keydown', esc);
    };
  }, [onClose]);

  const [y, m] = ym.split('-').map(Number);
  const first = new Date(y, m - 1, 1);
  const lead = (first.getDay() + 6) % 7;
  const daysIn = new Date(y, m, 0).getDate();
  const has = new Set(refs.layout?.days.filter((d) => !d.empty).map((d) => d.date) ?? []);
  const today = todayKey();
  const cells: (string | null)[] = [...Array(lead).fill(null), ...Array.from({ length: daysIn }, (_, i) => `${ym}-${pad(i + 1)}`)];

  return (
    <div className="calendar" ref={ref} role="dialog" aria-label="选日期跳转">
      <div className="cal-head">
        <button className="icon-btn" onClick={() => setYm(shift(ym, -1))} aria-label="上个月">
          <ChevronLeft size={16} strokeWidth={1.5} />
        </button>
        <span className="cal-title">
          {y} 年 {m} 月
        </span>
        <button className="icon-btn" onClick={() => setYm(shift(ym, 1))} aria-label="下个月">
          <ChevronRight size={16} strokeWidth={1.5} />
        </button>
      </div>
      <div className="cal-grid">
        {WEEK.map((w) => (
          <span key={w} className="cal-week">
            {w}
          </span>
        ))}
        {cells.map((key, i) =>
          key ? (
            <button
              key={key}
              className={`cal-day${key === today ? ' today' : ''}${has.has(key) ? ' has' : ''}`}
              onClick={() => {
                useStore.getState().jumpTo(key);
                onClose();
              }}
            >
              {Number(key.slice(8))}
            </button>
          ) : (
            <span key={'e' + i} />
          ),
        )}
      </div>
      <div className="cal-foot">
        <button
          className="link-btn"
          onClick={() => {
            useStore.getState().goToday();
            onClose();
          }}
        >
          回到今天
        </button>
      </div>
    </div>
  );
}

export function MonthNav() {
  // 视图一动就重新算月份
  useStore((s) => s.view.panX);
  useStore((s) => s.view.zoom);
  useStore((s) => s.nodes);
  const [open, setOpen] = useState(false);
  const ym = centerMonth();
  const [y, m] = ym.split('-').map(Number);
  const label = y === Number(todayKey().slice(0, 4)) ? `${m} 月` : `${y} 年 ${m} 月`;
  return (
    <div className="month-nav">
      <button className="tool" onMouseDown={noFocus} onClick={() => jumpMonth(shift(ym, -1), -1)} title="上个月" aria-label="上个月">
        <ChevronLeft size={16} strokeWidth={1.5} />
      </button>
      <button className={`tool month-label${open ? ' on' : ''}`} onMouseDown={noFocus} onClick={() => setOpen((v) => !v)} title="选日期跳转">
        {label}
      </button>
      <button className="tool" onMouseDown={noFocus} onClick={() => jumpMonth(shift(ym, 1), 1)} title="下个月" aria-label="下个月">
        <ChevronRight size={16} strokeWidth={1.5} />
      </button>
      {open && <Calendar initial={ym} onClose={() => setOpen(false)} />}
    </div>
  );
}
