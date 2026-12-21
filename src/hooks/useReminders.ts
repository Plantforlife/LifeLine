// 提醒：程序开着时每 15 秒检查一次到了时刻的待办和日程，弹系统通知（设置里可以关掉）。
// 程序关着时不提醒；重新打开时把关着期间错过的提醒汇总成一条通知。
// 点通知能不能直接定位到节点取决于系统，所以另外在窗口重新获得焦点时定位到最近提醒的那个节点。

import { useEffect } from 'react';
import { useStore } from '../store/store';
import { dueBetween, fireKey, type Fire } from '../lib/reminders';
import { isTauri } from '../persist/env';

const FIRED_KEY = 'lifeline.fired';
const SEEN_KEY = 'lifeline.lastSeen';
const TICK = 15_000;
/** 通知发出后多久内回到窗口会自动定位 */
const LOCATE_WINDOW = 10 * 60_000;
/** 两次检查隔了这么久，说明电脑睡眠过 */
const SLEEP_GAP = 5 * 60_000;

function loadFired(): Map<string, number> {
  try {
    return new Map(Object.entries(JSON.parse(localStorage.getItem(FIRED_KEY) ?? '{}') as Record<string, number>));
  } catch {
    return new Map();
  }
}

function saveFired(m: Map<string, number>) {
  const cutoff = Date.now() - 3 * 86_400_000;
  for (const [k, at] of m) if (at < cutoff) m.delete(k);
  try {
    localStorage.setItem(FIRED_KEY, JSON.stringify(Object.fromEntries(m)));
  } catch {
    /* 存不下最多重复提醒一次 */
  }
}

async function notify(title: string, body: string) {
  try {
    if (isTauri) {
      const n = await import('@tauri-apps/plugin-notification');
      let ok = await n.isPermissionGranted();
      if (!ok) ok = (await n.requestPermission()) === 'granted';
      if (ok) n.sendNotification({ title, body });
    } else if ('Notification' in window && Notification.permission === 'granted') {
      new Notification(title, { body });
    }
  } catch {
    /* 通知失败不影响别的 */
  }
}

const hm = (at: number) => {
  const d = new Date(at);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

export function useReminders() {
  const loaded = useStore((s) => s.loaded);

  useEffect(() => {
    if (!loaded) return;
    const fired = loadFired();
    const seen = Number(localStorage.getItem(SEEN_KEY)) || 0;
    let last = Date.now();
    let locate: { id: string; at: number } | null = null;

    const mark = (list: Fire[]) => {
      for (const f of list) fired.set(fireKey(f), f.at);
      saveFired(fired);
    };

    /** 一次攒了好几个提醒：汇总成一条通知 */
    const summarize = (list: Fire[], when: string) => {
      const nodes = useStore.getState().nodes;
      const names = list
        .slice(0, 3)
        .map((f) => nodes[f.id]?.title.split('\n')[0] || '未命名')
        .join('、');
      notify(`${when}错过了 ${list.length} 个提醒`, list.length > 3 ? `${names} 等` : names);
      useStore.getState().showToast(`${when}错过了 ${list.length} 个提醒`);
      locate = { id: list[0].id, at: Date.now() };
      mark(list);
    };

    // 关着的时候错过的提醒
    if (seen && useStore.getState().notifyAtTime) {
      const missed = dueBetween(useStore.getState().nodes, seen, last).filter((f) => !fired.has(fireKey(f)));
      if (missed.length) summarize(missed, '关着的时候');
    }

    const tick = () => {
      const now = Date.now();
      const gap = now - last;
      const due = dueBetween(useStore.getState().nodes, last, now).filter((f) => !fired.has(fireKey(f)));
      last = now;
      localStorage.setItem(SEEN_KEY, String(now));
      if (!due.length || !useStore.getState().notifyAtTime) return;
      // 电脑睡眠过（两次检查隔了很久）：攒下的提醒汇总成一条，免得醒来一下子弹一串
      if (gap > SLEEP_GAP && due.length > 1) {
        summarize(due, '电脑睡眠时');
        return;
      }
      const nodes = useStore.getState().nodes;
      for (const f of due) {
        const n = nodes[f.id];
        if (!n) continue;
        const [head, ...rest] = n.title.split('\n');
        const place = n.type === 'event' && n.location ? ` · ${n.location}` : '';
        notify(head || '未命名', `${n.time ?? hm(f.at)}${place}${rest.length ? ' · ' + rest.join(' ').slice(0, 60) : ''}`);
      }
      const first = nodes[due[0].id];
      useStore.getState().showToast(`提醒：${first?.title.split('\n')[0] || '未命名'}`);
      // 正在用程序时不定位，免得之后切回来视图乱跳
      locate = document.hasFocus() ? null : { id: due[0].id, at: now };
      mark(due);
    };

    localStorage.setItem(SEEN_KEY, String(last));
    const timer = setInterval(tick, TICK);

    const onFocus = () => {
      if (locate && Date.now() - locate.at < LOCATE_WINDOW) useStore.getState().locate(locate.id);
      locate = null;
    };
    window.addEventListener('focus', onFocus);

    const onUnload = () => localStorage.setItem(SEEN_KEY, String(Date.now()));
    window.addEventListener('beforeunload', onUnload);

    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('beforeunload', onUnload);
    };
  }, [loaded]);
}
