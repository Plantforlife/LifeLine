import { useImperativeHandle, useRef } from 'react';
import { useExit } from '../hooks/useExit';

/** 弹出来的那一层：和普通的 div 一样用，关掉的时候有退场（ms 和样式里的 [data-out] 对上）。over：换成另一个时旧的也要退场，两个叠着走 */
export function Pop({ ref, ms = 140, over, ...rest }: React.ComponentProps<'div'> & { ms?: number; over?: boolean }) {
  const own = useRef<HTMLDivElement>(null);
  useImperativeHandle(ref, () => own.current as HTMLDivElement, []);
  useExit(own, ms, over);
  return <div ref={own} {...rest} />;
}
