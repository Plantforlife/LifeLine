// 一个月的格子：顶栏跳日子、属性里选日期都用它。有事的日子标个点。
// 总是 6 行，空出来的地方列上个月末、下个月初的（灰的，也能点）：翻月的时候高低不变，只有里面那一页滑过去。

import { useState } from 'react';
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from 'lucide-react';
import { useStore } from '../store/store';
import { useToday } from '../hooks/useToday';
import { monthDays, shiftMonth } from '../lib/dates';
import { getIndex } from '../model/tree';
import { Pop } from './Pop';

const WEEK = ['一', '二', '三', '四', '五', '六', '日'];

export function MonthGrid({ start, value = null, onPick }: { start: string; value?: string | null; onPick: (key: string) => void }) {
  const [{ ym, dir }, setPage] = useState({ ym: start.slice(0, 7), dir: 0 });
  const { roots } = getIndex(useStore((s) => s.nodes));
  const today = useToday();
  const [y, m] = ym.split('-').map(Number);
  const turn = (months: number) => () => setPage({ ym: shiftMonth(ym, months), dir: Math.sign(months) });
  // 点这里别抢走正在写的那一格的焦点
  const stay = (e: React.MouseEvent) => e.preventDefault();
  return (
    <div className="month-grid" onMouseDown={stay}>
      <div className="cal-head">
        <button className="icon-btn" onClick={turn(-12)} title="上一年" aria-label="上一年">
          <ChevronsLeft size={16} strokeWidth={1.5} />
        </button>
        <button className="icon-btn" onClick={turn(-1)} title="上个月" aria-label="上个月">
          <ChevronLeft size={16} strokeWidth={1.5} />
        </button>
        <span className="cal-title">
          {y} 年 {m} 月
        </span>
        <button className="icon-btn" onClick={turn(1)} title="下个月" aria-label="下个月">
          <ChevronRight size={16} strokeWidth={1.5} />
        </button>
        <button className="icon-btn" onClick={turn(12)} title="下一年" aria-label="下一年">
          <ChevronsRight size={16} strokeWidth={1.5} />
        </button>
      </div>
      <div className="cal-grid">
        {WEEK.map((w) => (
          <span key={w} className="cal-week">
            {w}
          </span>
        ))}
      </div>
      <div className="cal-pages" style={{ '--dir': dir } as React.CSSProperties}>
        <Pop key={ym} className="cal-page cal-grid" ms={200} over>
          {monthDays(ym).map((key) => (
            <button
              key={key}
              className={['cal-day', !key.startsWith(ym) && 'other', key === today && 'today', key === value && 'on', roots.has(key) && 'has'].filter(Boolean).join(' ')}
              aria-label={key}
              aria-pressed={key === value}
              onClick={() => onPick(key)}
            >
              {Number(key.slice(8))}
            </button>
          ))}
        </Pop>
      </div>
    </div>
  );
}
