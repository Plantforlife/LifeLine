// 属性面板里的小控件：挑一个、换一年、用系统的时间框挑时刻。

import { useRef } from 'react';
import { ChevronLeft, ChevronRight, Clock3 } from 'lucide-react';
import { useGlide } from '../../hooks/useGlide';
import { addYears } from '../../lib/dates';
import { LABEL, type PickKey } from './values';

/** 挑一个：← → 换，数字键直接选。at 是第几个，大家不一样时是 -1，哪个都不亮。children 跟在最后（「每周四」这样的说明） */
export function Choice<T>({
  field,
  options,
  at,
  label,
  render,
  onPick,
  children,
}: {
  field: PickKey;
  options: readonly T[];
  at: number;
  label: (v: T) => string;
  render?: (v: T, on: boolean) => React.ReactNode;
  onPick: (v: T) => void;
  children?: React.ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useGlide(ref, 'button.on');
  /** 优先级、颜色的 0 是「无」，别的从 1 数起 */
  const from = field === 'priority' || field === 'color' ? 0 : 1;
  return (
    <div
      ref={ref}
      className="q-choice"
      tabIndex={0}
      data-field={field}
      role="radiogroup"
      aria-label={LABEL[field]}
      onKeyDown={(e) => {
        if (e.ctrlKey || e.altKey || e.metaKey) return;
        const n = options.length;
        const d = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0;
        const to = d ? ((at < 0 && d < 0 ? n : at) + d + n) % n : /^[0-9]$/.test(e.key) ? Number(e.key) - from : -1;
        if (to < 0 || to >= n) return;
        e.preventDefault();
        e.stopPropagation();
        onPick(options[to]);
      }}
    >
      {options.map((o, i) => (
        <button key={i} type="button" role="radio" aria-checked={i === at} tabIndex={-1} className={i === at ? 'on' : undefined} title={label(o)} onClick={() => onPick(o)}>
          {render ? render(o, i === at) : label(o)}
        </button>
      ))}
      {children}
    </div>
  );
}

/** 认成的是哪一年，点两边的箭头换一年。onPick 拿到的是写全了的日期：填回框里，不会又认成别的年份 */
export function YearStep({ day, onPick }: { day: string; onPick: (text: string) => void }) {
  const step = (n: 1 | -1, name: string) => (
    <button type="button" tabIndex={-1} title={name} aria-label={name} onClick={() => onPick(addYears(day, n).split('-').map(Number).join('/'))}>
      {n < 0 ? <ChevronLeft size={12} strokeWidth={1.5} /> : <ChevronRight size={12} strokeWidth={1.5} />}
    </button>
  );
  return (
    <span className="year-step">
      {step(-1, '上一年')}
      {day.slice(0, 4)}
      {step(1, '下一年')}
    </span>
  );
}

/** 用系统的时间框挑：只借它弹出来的那个列表。点来点去每点一下就改一次，group 把从点开到关上的合成一次撤销 */
export function TimePick({ value, onPick }: { value: string; onPick: (v: string | null, group: string) => void }) {
  const native = useRef<HTMLInputElement>(null);
  const group = useRef('');
  return (
    <>
      <button
        type="button"
        tabIndex={-1}
        className="icon-btn small q-pick"
        title="从列表里选"
        aria-label="从列表里选时刻"
        onClick={() => {
          group.current = `time:${Date.now()}`;
          try {
            native.current?.showPicker();
          } catch {
            /* 不支持就打字 */
          }
        }}
      >
        <Clock3 size={14} strokeWidth={1.5} />
      </button>
      <input ref={native} className="behind" type="time" tabIndex={-1} aria-hidden value={value} onChange={(e) => onPick(e.target.value || null, group.current)} />
    </>
  );
}
