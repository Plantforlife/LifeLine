// 画布怎么跟着手走：滚轮滚一下是缩放、上下还是左右，W A S D 推着走多快。

export type Roll = 'zoom' | 'y' | 'x';
export const ROLLS: { v: Roll; label: string }[] = [
  { v: 'zoom', label: '缩放画面' },
  { v: 'y', label: '上下移动' },
  { v: 'x', label: '左右移动' },
];

/** 直接滚、按住 Ctrl 滚、按住 Shift 滚，各做一样 */
export interface Wheel {
  plain: Roll;
  ctrl: Roll;
  shift: Roll;
}
export const WHEEL: Wheel = { plain: 'y', ctrl: 'zoom', shift: 'x' };

/** 换一样做：原来做这样的那个，换成它让出来的。三样总是都在 */
export function setRoll(w: Wheel, hold: keyof Wheel, to: Roll): Wheel {
  const other = (Object.keys(w) as (keyof Wheel)[]).find((k) => w[k] === to) ?? hold;
  return { ...w, [other]: w[hold], [hold]: to };
}

/** 怎么滚才是做这样：滚轮、Ctrl+滚轮、Shift+滚轮 */
export const rollKeys = (w: Wheel, as: Roll): string[] => (w.plain === as ? ['滚轮'] : [w.ctrl === as ? 'Ctrl' : 'Shift', '滚轮']);

export function readWheel(raw: unknown): Wheel {
  const w = raw as Wheel | null;
  const rolls = [w?.plain, w?.ctrl, w?.shift];
  return w && ROLLS.every(({ v }) => rolls.includes(v)) ? { plain: w.plain, ctrl: w.ctrl, shift: w.shift } : WHEEL;
}

export type Pace = 'slow' | 'mid' | 'fast';
/** 按住 W A S D 一秒走多少像素 */
export const PACE: Record<Pace, number> = { slow: 600, mid: 1100, fast: 1900 };
export const PACES: { v: Pace; label: string }[] = [
  { v: 'slow', label: '慢' },
  { v: 'mid', label: '中' },
  { v: 'fast', label: '快' },
];
export const readPace = (raw: unknown): Pace => (raw === 'slow' || raw === 'fast' ? raw : 'mid');

/** 画布该怎么动。smooth：一格一格的，平滑跟过去；不然直接跟手 */
export type Move = { zoom: number; smooth: boolean } | { dx: number; dy: number; smooth: boolean };

/** 滚了这一下。ctrlDown：键盘上真的按着 Ctrl */
export function moveOf(e: Pick<WheelEvent, 'deltaX' | 'deltaY' | 'deltaMode' | 'ctrlKey' | 'shiftKey'>, wheel: Wheel, ctrlDown: boolean): Move {
  const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
  let [dx, dy] = [e.deltaX * unit, e.deltaY * unit];
  // 小幅连续的是触控板
  const smooth = e.deltaMode !== 0 || Math.abs(dx) + Math.abs(dy) >= 50;
  // 触控板两指捏合，浏览器说成「按着 Ctrl 滚」，其实没按：不管怎么设都是缩放
  if (e.ctrlKey && !ctrlDown && !smooth) return { zoom: Math.exp(-dy * 0.01), smooth };
  // Windows 上按着 Shift 滚，会被换成横着的
  if (e.shiftKey && !dy) [dx, dy] = [0, dx];
  const as = wheel[e.ctrlKey ? 'ctrl' : e.shiftKey ? 'shift' : 'plain'];
  // 只有上下滚才缩放：往两边拨的滚轮、触控板横着滑，还是左右走
  if (as === 'zoom' && dy) return { zoom: Math.exp(-dy * 0.0015), smooth: true };
  if (as === 'x') return { dx: -(Math.abs(dx) > Math.abs(dy) ? dx : dy), dy: 0, smooth };
  return { dx: -dx || 0, dy: -dy || 0, smooth };
}

/** 起步、停下的快慢（毫秒） */
const SOFT = 80;
/** 按住 Shift 快多少倍 */
export const FAST = 2.5;

/** 推着走：按住就往那边走，松手滑一小段停下。每一帧告诉 step 这一帧挪多少像素；speed 是一秒走多少 */
export function pusher(speed: () => number, step: (dx: number, dy: number) => void) {
  const held = new Map<string, [number, number]>();
  let [vx, vy, raf, at] = [0, 0, 0, 0];
  const tick = (now: number) => {
    raf = 0;
    const dt = at ? Math.min(50, now - at) : 16;
    at = now;
    let [x, y] = [0, 0];
    for (const d of held.values()) [x, y] = [x + d[0], y + d[1]];
    // 斜着走一样快
    const v = speed() / (Math.hypot(x, y) || 1);
    const k = 1 - Math.exp(-dt / SOFT);
    vx += (x * v - vx) * k;
    vy += (y * v - vy) * k;
    if (!held.size && Math.hypot(vx, vy) < 15) return stop();
    step((vx * dt) / 1000, (vy * dt) / 1000);
    raf = requestAnimationFrame(tick);
  };
  const stop = () => {
    cancelAnimationFrame(raf);
    held.clear();
    [vx, vy, raf, at] = [0, 0, 0, 0];
  };
  return {
    /** key：按的是哪个键；dir：往哪边 */
    push(key: string, dir: [number, number]) {
      held.set(key, dir);
      if (!raf) raf = requestAnimationFrame(tick);
    },
    lift: (key: string) => void held.delete(key),
    /** 手都松开了：滑一小段停下 */
    drop: () => held.clear(),
    /** 马上停住 */
    stop,
    moving: () => raf !== 0,
  };
}
