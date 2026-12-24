import { useEffect, useRef, useState } from 'react';

/** 关掉以后再留一会儿，好让它退场的动画走完 */
export function useLinger<T>(value: T | null, ms = 240): { shown: T | null; leaving: boolean } {
  const on = !!value;
  const last = useRef(value);
  if (on) last.current = value;
  const [gone, setGone] = useState(!on);
  useEffect(() => {
    if (on) return setGone(false);
    const t = setTimeout(() => setGone(true), ms);
    return () => clearTimeout(t);
  }, [on, ms]);
  const shown = on || !gone ? last.current : null;
  return { shown, leaving: !on && !!shown };
}
