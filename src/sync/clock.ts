// 每次改动记的时间：一直往前走，而且比见过的任何一次改动都晚。
// 看过别处的改动以后再改，就一定算「后改的」，哪怕那台设备的钟快了几秒、或者这台的钟往回拨过。

export function createClock(now: () => number = Date.now) {
  let last = 0;
  return {
    tick: (): number => (last = Math.max(now(), last + 1)),
    /** 见过这个时间的改动 */
    hear: (ts: number): void => {
      if (ts > last) last = ts;
    },
  };
}

export const { tick, hear } = createClock();
