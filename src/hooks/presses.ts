// 不是「按下一个键」的触发：单按一下 Ctrl、Alt、Shift（按下又松开，中间没碰别的），鼠标的中键、侧键。
// 都变成一次按键再发出去，后面的（快捷键、改键、画布漫游）只认按键就行，不用各自再认一遍鼠标。

import { SOLO, usesKey } from '../lib/keys';
import { isTyping } from '../lib/typing';
import { refs } from '../store/refs';
import { useStore } from '../store/store';

/** 按住超过这么久（毫秒）不算单按：多半是想按着它拖东西，又不拖了 */
const SOLO_MS = 500;
/** 中键松开时离按下的地方超过这么远，就是在拖画布 */
const MOVED = 5;
/** 鼠标上的键叫什么（lib/keys.ts 里的名字） */
const BUTTONS: Record<number, string> = { 1: 'MouseMid', 3: 'MouseBack', 4: 'MouseFwd' };
const MODS: Record<string, 'ctrlKey' | 'altKey' | 'shiftKey'> = { Control: 'ctrlKey', Alt: 'altKey', Shift: 'shiftKey' };

type Hold = { [k in 'ctrlKey' | 'altKey' | 'shiftKey' | 'metaKey']?: boolean };

/** over：鼠标键按在哪张卡片上，就对着它做，不用先选中。不是鼠标按的、没按在卡片上是 null */
export const press = { over: null as string | null };

function send(type: 'keydown' | 'keyup', code: string, { ctrlKey, altKey, shiftKey, metaKey }: Hold) {
  const to = document.activeElement ?? document.body;
  to.dispatchEvent(new KeyboardEvent(type, { key: 'Unidentified', code, ctrlKey, altKey, shiftKey, metaKey, bubbles: true, cancelable: true }));
}

/** 这个鼠标键有人用，或者正在改键等着按：浏览器拿它做的事（后退、前进、滚动箭头）先拦下 */
const ours = (button: number) => button in BUTTONS && (refs.recording || usesKey(useStore.getState().keys, BUTTONS[button]));

function click(type: 'keydown' | 'keyup', e: MouseEvent) {
  // 不看 e.target：中键按下时画布抓住了指针，松开的那一下算在画布头上
  const card = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('[data-node-id], .u-row');
  press.over = card?.dataset.nodeId ?? card?.dataset.id ?? null;
  // 别的卡片正写到一半：先存好，和左键点到别处一样
  const at = document.activeElement as HTMLElement | null;
  if (type === 'keydown' && card && isTyping(at) && !card.contains(at)) at?.blur();
  send(type, BUTTONS[e.button], e);
  press.over = null;
}

/** 要最先收到，所以在 useKeyboard 的最前面开始听 */
export function listenPresses(): () => void {
  const on = new AbortController();
  const listen = <K extends keyof WindowEventMap>(type: K, f: (e: WindowEventMap[K]) => void) => window.addEventListener(type, f, { capture: true, passive: type === 'wheel', signal: on.signal });

  // ── 单按 Ctrl、Alt、Shift ──
  /** 从按下第一个到全部松开，按过哪几个 */
  let solo: { hold: Hold; at: number } | null = null;
  /** 还按着的别的键 */
  const down = new Set<string>();
  const drop = () => {
    solo = null;
  };
  listen('keydown', (e) => {
    if (!e.isTrusted) return;
    const mod = MODS[e.key];
    if (!mod) {
      if (e.key !== 'Meta') down.add(e.code);
      return drop();
    }
    if (e.repeat) return;
    const held = [e.ctrlKey, e.altKey, e.shiftKey, e.metaKey].filter(Boolean).length;
    if (solo) solo.hold[mod] = true;
    else if (held === 1 && !down.size) solo = { hold: { [mod]: true }, at: e.timeStamp };
  });
  listen('keyup', (e) => {
    if (!e.isTrusted) return;
    if (!MODS[e.key]) {
      // Mac 上按着 ⌘ 时别的键松开了不会说一声
      if (e.key === 'Meta') down.clear();
      else down.delete(e.code);
      return;
    }
    if (!solo || e.ctrlKey || e.altKey || e.shiftKey || e.metaKey) return;
    const { hold, at } = solo;
    drop();
    if (refs.recording || e.timeStamp - at < SOLO_MS) send('keydown', SOLO, hold);
  });
  listen('wheel', drop);
  listen('blur', (e) => {
    if (e.target !== window) return;
    drop();
    down.clear();
  });

  // ── 鼠标的中键、侧键 ──
  /** 中键按在哪 */
  let mid: { x: number; y: number } | null = null;
  /** 按着的侧键 */
  const sides = new Set<number>();
  /** 刚用掉的那个键：跟着来的 auxclick 也别让浏览器拿去（用新标签打开链接） */
  let used = 0;
  // 侧键不算点了别处：菜单、设置不用因为它关掉（中键平时还要拖画布，只有改键的时候拦）
  const hide = (e: PointerEvent) => {
    drop();
    if ((e.button > 2 || refs.recording) && ours(e.button)) e.stopImmediatePropagation();
  };
  listen('pointerdown', hide);
  listen('pointerup', hide);
  listen('mousedown', (e) => {
    used = 0;
    if (!ours(e.button)) return;
    e.preventDefault();
    if (e.button === 1) {
      mid = { x: e.clientX, y: e.clientY };
      return;
    }
    e.stopImmediatePropagation();
    sides.add(e.button);
    click('keydown', e);
  });
  listen('mouseup', (e) => {
    if (e.button === 1) {
      const from = mid;
      mid = null;
      if (!from || Math.hypot(e.clientX - from.x, e.clientY - from.y) > MOVED) return;
      click('keydown', e);
      click('keyup', e);
    } else {
      if (!sides.delete(e.button)) return;
      e.stopImmediatePropagation();
      click('keyup', e);
    }
    e.preventDefault();
    used = e.button;
  });
  listen('auxclick', (e) => {
    if (e.button !== used) return;
    e.preventDefault();
    e.stopImmediatePropagation();
  });
  return () => on.abort();
}
