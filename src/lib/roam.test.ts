import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { moveOf, pusher, readPace, readWheel, rollKeys, setRoll, WHEEL } from './roam';

const wheel = (deltaY: number, o: Partial<WheelEvent> = {}) => ({ deltaX: 0, deltaY, deltaMode: 0, ctrlKey: false, shiftKey: false, ...o });

describe('滚轮', () => {
  it('默认：直接滚上下，Shift 左右，Ctrl 缩放', () => {
    expect(moveOf(wheel(100), WHEEL, false)).toEqual({ dx: 0, dy: -100, smooth: true });
    // Windows 上按着 Shift 滚，浏览器给的是横着的；别的系统还是竖着的
    expect(moveOf(wheel(0, { deltaX: 100, shiftKey: true }), WHEEL, false)).toEqual({ dx: -100, dy: 0, smooth: true });
    expect(moveOf(wheel(100, { shiftKey: true }), WHEEL, false)).toEqual({ dx: -100, dy: 0, smooth: true });
    expect(moveOf(wheel(-100, { ctrlKey: true }), WHEEL, true)).toEqual({ zoom: Math.exp(0.15), smooth: true });
  });
  it('直接滚是缩放：往上滚放大；往两边拨还是左右走', () => {
    const w = setRoll(WHEEL, 'plain', 'zoom');
    expect(moveOf(wheel(-100), w, false)).toEqual({ zoom: Math.exp(0.15), smooth: true });
    expect(moveOf(wheel(0, { deltaX: 80 }), w, false)).toEqual({ dx: -80, dy: 0, smooth: true });
    // 一格分成好几小份的滚轮，加起来和一整格一样
    const part = moveOf(wheel(-12.5), w, false) as { zoom: number };
    expect(part.zoom ** 8).toBeCloseTo(Math.exp(0.15));
  });
  it('触控板捏合：不管怎么设都是缩放；键盘上真按着 Ctrl 的才按设的来', () => {
    const w = setRoll(WHEEL, 'ctrl', 'x');
    expect(moveOf(wheel(-4, { ctrlKey: true }), w, false)).toEqual({ zoom: Math.exp(0.04), smooth: false });
    expect(moveOf(wheel(-4, { ctrlKey: true }), w, true)).toEqual({ dx: 4, dy: 0, smooth: false });
    expect(moveOf(wheel(-100, { ctrlKey: true }), w, false)).toEqual({ dx: 100, dy: 0, smooth: true });
  });
  it('触控板两指斜着滑：跟着手走', () => {
    expect(moveOf(wheel(6, { deltaX: 3 }), WHEEL, false)).toEqual({ dx: -3, dy: -6, smooth: false });
  });
});

describe('换用法', () => {
  it('抢了谁的，谁换成让出来的那样', () => {
    expect(setRoll(WHEEL, 'plain', 'zoom')).toEqual({ plain: 'zoom', ctrl: 'y', shift: 'x' });
    expect(setRoll(WHEEL, 'plain', 'x')).toEqual({ plain: 'x', ctrl: 'zoom', shift: 'y' });
    expect(setRoll(WHEEL, 'plain', 'y')).toEqual(WHEEL);
  });
  it('速查、菜单里写的滚法跟着变', () => {
    expect(rollKeys(WHEEL, 'zoom')).toEqual(['Ctrl', '滚轮']);
    expect(rollKeys(WHEEL, 'x')).toEqual(['Shift', '滚轮']);
    expect(rollKeys(setRoll(WHEEL, 'plain', 'zoom'), 'zoom')).toEqual(['滚轮']);
    expect(rollKeys(setRoll(WHEEL, 'plain', 'zoom'), 'y')).toEqual(['Ctrl', '滚轮']);
  });
  it('存坏了的用默认的', () => {
    expect(readWheel({ plain: 'x', ctrl: 'y', shift: 'zoom' })).toEqual({ plain: 'x', ctrl: 'y', shift: 'zoom' });
    expect(readWheel({ plain: 'x', ctrl: 'x', shift: 'zoom' })).toEqual(WHEEL);
    expect(readWheel(undefined)).toEqual(WHEEL);
  });
});

describe('推着画布走', () => {
  let frames: Map<number, (now: number) => void>;
  let now: number;
  let at: [number, number];
  const step = (dx: number, dy: number) => {
    at = [at[0] + dx, at[1] + dy];
  };
  /** 走这么多毫秒，每帧隔 gap 毫秒 */
  const run = (ms: number, gap: number) => {
    for (const end = now + ms; now < end; ) {
      now += gap;
      const due = [...frames.values()];
      frames.clear();
      for (const f of due) f(now);
    }
  };
  beforeEach(() => {
    frames = new Map();
    [now, at] = [1000, [0, 0]];
    let n = 0;
    vi.stubGlobal('requestAnimationFrame', (f: (now: number) => void) => (frames.set(++n, f), n));
    vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id));
  });
  afterEach(() => vi.unstubAllGlobals());

  it('按住就一直走，松手滑一小段自己停', () => {
    const p = pusher(() => 1000, step);
    p.push('KeyD', [-1, 0]);
    run(500, 5);
    expect(at[0]).toBeLessThan(-380);
    expect(at[0]).toBeGreaterThan(-500);
    expect(at[1]).toBe(0);
    p.lift('KeyD');
    const was = at[0];
    run(1000, 5);
    expect(was - at[0]).toBeGreaterThan(30);
    expect(was - at[0]).toBeLessThan(120);
    expect(p.moving()).toBe(false);
    expect(frames.size).toBe(0);
  });
  it('屏幕一秒刷 60 次还是 240 次，走得一样远', () => {
    const far = [1000 / 60, 1000 / 240].map((gap) => {
      at = [0, 0];
      const p = pusher(() => 1000, step);
      p.push('KeyS', [0, -1]);
      run(600, gap);
      p.stop();
      return at[1];
    });
    expect(Math.abs(far[0] / far[1] - 1)).toBeLessThan(0.05);
  });
  it('斜着走不会更快；两边一起按就不动', () => {
    const p = pusher(() => 1000, step);
    p.push('KeyD', [-1, 0]);
    p.push('KeyS', [0, -1]);
    run(1000, 5);
    const slant = Math.hypot(...at);
    p.stop();
    at = [0, 0];
    p.push('KeyD', [-1, 0]);
    run(1000, 5);
    expect(slant).toBeCloseTo(-at[0], 3);
    p.stop();
    at = [0, 0];
    p.push('KeyD', [-1, 0]);
    p.push('KeyA', [1, 0]);
    run(300, 5);
    expect(at).toEqual([0, 0]);
  });
  it('说停就停，不再滑', () => {
    const p = pusher(() => 1000, step);
    p.push('KeyD', [-1, 0]);
    run(300, 5);
    p.stop();
    const was = at[0];
    run(300, 5);
    expect(at[0]).toBe(was);
  });
  it('快慢：不认识的当「中」', () => {
    expect([readPace('slow'), readPace('fast'), readPace('mid'), readPace('乱写'), readPace(undefined)]).toEqual(['slow', 'fast', 'mid', 'mid', 'mid']);
  });
});
