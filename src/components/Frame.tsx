// 时间轴上每一天的框、主干上的交点：大时间轴和未定的小时间轴都用它。

import { memo } from 'react';
import type { Connector, DayBox } from '../layout/layout';

interface FrameProps {
  date: string;
  x: number;
  w: number;
  /** 上方一块的上下边（没有就是 null） */
  aTop: number | null;
  aBottom: number | null;
  bTop: number | null;
  bBottom: number | null;
  isToday: boolean;
  /** 空着时写在框里的话 */
  hint: string | null;
}

/** 每天的框：主干上方、下方各一块，不横穿主干。属性拆成数字传，排版重算时没变的框不用重新渲染 */
export const DayFrame = memo(function DayFrame({ date, x, w, aTop, aBottom, bTop, bBottom, isToday, hint }: FrameProps) {
  const cls = `frame${isToday ? ' today' : ''}`;
  return (
    <>
      {aTop !== null && aBottom !== null && <div className={cls} data-on={date} style={{ left: x, top: aTop, width: w, height: aBottom - aTop }} />}
      {bTop !== null && bBottom !== null && (
        <div className={cls} data-on={date} style={{ left: x, top: bTop, width: w, height: bBottom - bTop }}>
          {hint && <div className="frame-empty">{hint}</div>}
        </div>
      )}
    </>
  );
});

export const frameProps = (d: DayBox, hint = '双击添加'): FrameProps => ({
  date: d.date,
  x: d.x,
  w: d.w,
  aTop: d.above?.top ?? null,
  aBottom: d.above?.bottom ?? null,
  bTop: d.below?.top ?? null,
  bBottom: d.below?.bottom ?? null,
  isToday: d.isToday,
  hint: d.empty ? hint : null,
});

/** 各列竖线在主干上的交点（连成一串「列:x」，方便 memo 比较） */
export const jointsOf = (d: DayBox): string => d.joints.map((j) => `${j.col}:${j.x}`).join(' ');

export const DayJoints = memo(function DayJoints({ date, joints, isToday }: { date: string; joints: string; isToday: boolean }) {
  if (!joints) return null;
  return joints.split(' ').map((j) => {
    const [col, x] = j.split(':');
    return <span key={col} className={`joint${isToday ? ' today' : ''}`} data-on={date} style={{ left: Number(x) }} />;
  });
});

/**
 * 画的次序和排在哪无关：按 id 排。次序跟着排版走的话，换一次先后就有一批元素被拿出来重放，正在走的过渡会断掉，一下子跳到位
 */
export const steady = <T extends { id: string }>(list: T[]): T[] => [...list].sort((a, b) => (a.id < b.id ? -1 : 1));

/** 折线。lifted：正被拖走的那些节点，它们下面的折线跟着变淡 */
export function Links({ list, lifted }: { list: Connector[]; lifted: Set<string> | null }) {
  return (
    <svg className="links" data-flow>
      {steady(list).map((c) => (
        <path key={c.id} data-link={c.id} d={c.d} className={`${c.kind}${c.kind === 'child' && lifted?.has(c.id.slice(6)) ? ' lifted' : ''}`} />
      ))}
    </svg>
  );
}
