// 到处都用的小控件：分段选择、开关、键帽、展开收起。

import { useRef } from 'react';
import { useLinger } from '../hooks/useLinger';
import { capsOf, type Combo } from '../lib/keys';

/** 分段选择里选中的那块底色：换了一个就滑过去。n 个一样宽，at 是第几个（都没选是 -1） */
export function Thumb({ n, at }: { n: number; at: number }) {
  const last = useRef(0);
  if (at >= 0) last.current = at;
  return <i className="seg-thumb" aria-hidden="true" style={{ '--n': n, '--at': last.current, opacity: at < 0 ? 0 : undefined } as React.CSSProperties} />;
}

export function Seg<T extends string>({ label, value, options, onPick }: { label: string; value: T; options: { v: T; label: string }[]; onPick: (v: T) => void }) {
  const at = options.findIndex((o) => o.v === value);
  return (
    <div
      className="seg"
      role="radiogroup"
      aria-label={label}
      onKeyDown={(e) => {
        const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
        const to = options[at + d];
        if (!d || !to) return;
        e.preventDefault();
        onPick(to.v);
        (e.currentTarget.querySelectorAll('button')[at + d] as HTMLElement).focus();
      }}
    >
      <Thumb n={options.length} at={at} />
      {options.map((o) => (
        <button key={o.v} type="button" role="radio" aria-checked={o.v === value} tabIndex={o.v === value ? 0 : -1} className={o.v === value ? 'on' : undefined} onClick={() => onPick(o.v)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Switch({ label, on, onChange }: { label: string; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <button type="button" className="switch" role="switch" aria-checked={on} aria-label={label} onClick={() => onChange(!on)}>
      <i />
    </button>
  );
}

/** 展开、收起：高度慢慢变，收的时候里面的先留着。里面给空的就是收着；跟着外面一起出来的，不用再展开一遍 */
export function Drawer({ children, className = '', ...rest }: React.ComponentProps<'div'>) {
  const { shown, leaving } = useLinger(children || null, 220);
  const still = useRef(!!children);
  if (!shown) still.current = false;
  return (
    shown && (
      <div className={`drawer ${leaving ? 'shut' : still.current ? 'still' : ''} ${className}`} inert={leaving} {...rest}>
        <div>{shown}</div>
      </div>
    )
  );
}

/** 一个键帽。反引号本身又小又高，照别的字那样写就看不见 */
export const Kbd = ({ children }: { children: string }) => <kbd>{children === '`' ? <span className="tick">`</span> : children}</kbd>;

/** 一个键：要一起按的拆成几个键帽 */
export const Caps = ({ combo }: { combo: Combo }) => capsOf(combo).map((k) => <Kbd key={k}>{k}</Kbd>);
