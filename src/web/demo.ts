// 试用版的示例数据：编出来的一个人的日子，前后各几十天。只存在这个浏览器里。

import { DEMO_KEY } from '../persist/env';
import { fromKey, todayKey } from '../lib/dates';

/** 没有就编一份；again：丢掉改过的，重新来一份 */
export async function seedDemo(again = false) {
  if (!again && localStorage.getItem(DEMO_KEY)) return;
  const { sample } = await import('../../scripts/sample.mjs');
  const today = todayKey();
  const map = Object.fromEntries(
    sample({ today }).map((n, i) => {
      // 记下的时间也编一个：当天白天里的某一刻，还没到的日子就是刚才记的
      const at = Math.min(Date.now() - 60_000 * (i % 50), fromKey(n.date ?? today).getTime() + (480 + ((i * 37) % 720)) * 60_000);
      return [n.id, { ...n, createdAt: at, updatedAt: at }];
    }),
  );
  localStorage.setItem(DEMO_KEY, JSON.stringify(map));
}
