// 练手时只有这一步要做的才管用：别的点了、按了都拦下，提醒一下该怎么做。
// 底下是真的画布，放过去的就和平时一模一样；浏览器自己的键（刷新、开发者工具）不拦。

import { todayKey } from '../../lib/dates';
import { stepDock } from '../../lib/dock';
import { held } from '../../lib/held';
import { comboOf, keyOf, panAt, types } from '../../lib/keys';
import { LOOSE, parseDate } from '../../lib/parse';
import { moveOf } from '../../lib/roam';
import { isTyping } from '../../lib/typing';
import { actOf } from '../../hooks/useKeyboard';
import { refs } from '../../store/refs';
import { useStore } from '../../store/store';
import { inside } from './place';
import type { Act, Job } from './steps';

export interface Desk {
  root: HTMLElement;
  /** 正在做哪一小步；开场、收尾、换步的时候是 null */
  now(): { act: Act; job: Job; card: string } | null;
  /** 不是这么做 */
  nudge(): void;
  /** 动手了 */
  busy(): void;
  hold(on: boolean): void;
  /** 回车、空格：按这一屏的主按钮。没有主按钮返回 false */
  enter(): boolean;
}

/** 等第二下最多等这么久：只点了一下，提醒他要双击 */
const TWICE = 480;

const ARROWS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
const MODS: Record<string, string> = { Control: 'Ctrl', Alt: 'Alt', Shift: 'Shift' };
/** 打字时浏览器自己会做的，不用拦 */
const EDITING = new Set(['Ctrl+C', 'Ctrl+X', 'Ctrl+V', 'Ctrl+Z', 'Ctrl+Y', 'Ctrl+Shift+Z', 'Ctrl+A']);

/** 日期那一格里写的，是不是换到了别的日子。没改、认不出来的都不是：这时候按回车只会白白关掉面板 */
function moved(card: string): boolean {
  const text = document.querySelector<HTMLInputElement>('.attrs [data-field="date"]')?.value.trim() ?? '';
  const was = useStore.getState().nodes[card]?.date ?? null;
  const day = parseDate(text, todayKey(), was);
  return LOOSE.test(text) || (!!day && day !== was);
}

export function guard(desk: Desk): () => void {
  const { root } = desk;
  const on = new AbortController();
  const listen = <K extends keyof WindowEventMap>(type: K, f: (e: WindowEventMap[K]) => void) => window.addEventListener(type, f, { capture: true, passive: false, signal: on.signal });
  const near = (e: Event, sel: string) => (e.target instanceof Element ? e.target.closest<HTMLElement>(sel) : null);
  /** 教程自己的按钮、说明 */
  const ours = (e: Event) => near(e, '.tour-ui');

  // ── 鼠标 ──
  let once = 0;
  /** 放过去的那一下正按着 */
  let down = false;

  const lets = (e: MouseEvent): boolean => {
    const now = desk.now();
    if (!now) return false;
    const plain = !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey;
    const press = e.type === 'pointerdown' || e.type === 'mousedown';
    const card = near(e, '[data-node-id]');
    switch (now.act) {
      case 'blank':
        return e.type === 'dblclick' && plain && !card && !!near(e, '.canvas');
      case 'write':
      case 'name':
        return isTyping(e.target);
      case 'field':
      case 'date':
      case 'shut':
        return !!near(e, '.attrs') || isTyping(e.target);
      case 'pull':
        return press && e.button === 0 && e.ctrlKey && !e.altKey && card?.dataset.nodeId === now.card && !near(e, '.check, .fold');
      case 'drop':
        return press && e.button === 0 && plain && card?.dataset.nodeId === now.card && !near(e, '.check, .fold');
      case 'go':
      case 'home':
        return press && e.button < 2 && !e.shiftKey && !card && !near(e, '[data-no-canvas]');
      case 'place':
        // 拖它的标题条也能换地方
        return press && e.button === 0 && !!near(e, '.panel-head') && !near(e, '.icon-btn');
      default:
        return false;
    }
  };

  const mouse = (e: MouseEvent) => {
    if (ours(e) || lets(e)) {
      if (e.type === 'pointerdown' && !ours(e)) {
        desk.busy();
        down = true;
      }
      return;
    }
    e.stopPropagation();
    // 点了没用的地方：正写着的别丢了焦点
    if (e.type !== 'pointerdown') e.preventDefault();
    if (e.type !== 'pointerdown') return;
    clearTimeout(once);
    if (desk.now()?.act === 'blank' && e.button === 0 && near(e, '.canvas') && !near(e, '[data-node-id]')) once = window.setTimeout(() => desk.now()?.act === 'blank' && desk.nudge(), TWICE);
    else desk.nudge();
  };
  for (const type of ['pointerdown', 'mousedown', 'click', 'auxclick', 'dblclick'] as const) listen(type, mouse);
  listen('contextmenu', (e) => {
    if (isTyping(e.target)) return;
    e.preventDefault();
    e.stopPropagation();
  });

  listen('pointermove', (e) => {
    const act = down && e.buttons ? desk.now()?.act : null;
    if (act === 'pull' || act === 'drop' || act === 'place') desk.hold(true);
  });
  const up = (e: PointerEvent) => {
    if (!down) return;
    down = false;
    desk.hold(false);
    const act = desk.now()?.act;
    const box = act === 'drop' && document.querySelector('.docked')?.getBoundingClientRect();
    // 半路松了 Ctrl、没拖到未定上：放回原处，再来一次
    const missed = (act === 'pull' && (!e.ctrlKey || e.altKey)) || (box && (e.ctrlKey || e.altKey || !inside({ x: box.x, y: box.y, w: box.width, h: box.height }, { x: e.clientX, y: e.clientY })));
    if (missed && refs.cancelGesture?.()) desk.nudge();
  };
  listen('pointerup', up);
  listen('pointercancel', up);

  listen('wheel', (e) => {
    const act = desk.now()?.act;
    if (near(e, '.attrs, .panel-list')) return;
    if ((act === 'go' || act === 'home') && !('zoom' in moveOf(e, useStore.getState().wheel, held.ctrl))) return desk.busy();
    e.preventDefault();
    e.stopPropagation();
  });

  // ── 键盘 ──
  /** 说明里的键帽跟着真的键一起亮 */
  const light = (e: KeyboardEvent, lit: boolean) => {
    const name = MODS[e.key] ?? keyOf(e);
    if (name) for (const cap of root.querySelectorAll(`[data-key="${CSS.escape(name)}"]`)) cap.toggleAttribute('data-down', lit);
  };
  listen('keyup', (e) => light(e, false));
  listen('blur', (e) => {
    if (e.target === window) for (const cap of root.querySelectorAll('[data-down]')) cap.removeAttribute('data-down');
  });

  /** Tab 只在教程的按钮之间走 */
  const walk = (back: boolean) => {
    const list = [...root.querySelectorAll<HTMLElement>('button:not([disabled])')].filter((b) => b.checkVisibility({ visibilityProperty: true }) && !b.closest('[inert]'));
    const at = list.indexOf(document.activeElement as HTMLElement);
    list[(at + (back ? -1 : 1) + list.length + (at < 0 && back ? 1 : 0)) % list.length]?.focus();
  };

  refs.gate = (e) => {
    light(e, true);
    const stop = () => {
      e.preventDefault();
      e.stopImmediatePropagation();
      return true;
    };
    const no = () => {
      if (!e.repeat) desk.nudge();
      return stop();
    };
    const now = desk.now();
    const sheet = !!near(e, '.attrs');
    if (e.key === 'Tab' && !sheet) {
      walk(e.shiftKey);
      return stop();
    }
    const go = now?.act === 'place' && ARROWS[e.key];
    if (go) {
      const st = useStore.getState();
      st.setDock(stepDock(st.dock, ...go));
      return stop();
    }
    // 停在教程自己的按钮上：回车、空格按的是那个按钮，别的键照常
    if (near(e, '.tour') && (e.key === 'Enter' || e.key === ' ')) return true;
    // 开场、收尾、挑位置：没有要打字的，焦点在哪都算
    if ((e.key === 'Enter' || e.key === ' ') && (!now || now.act === 'place') && !e.repeat && desk.enter()) return stop();

    if (e.key === 'Enter' && (now?.act === 'field' || (now?.act === 'date' && !moved(now.card)))) return no();

    const id = actOf(e);
    const { keys } = useStore.getState();
    if (isTyping(e.target) || sheet) {
      desk.busy();
      const combo = comboOf(e);
      if (!id || !combo || EDITING.has(combo)) return false;
      // 写着的时候按「`」是打开面板：教到那一步才管用
      if (id === 'attrs') return now?.job === 'attrs' ? false : stop();
      return types(combo) ? false : no();
    }
    if (e.key === 'Escape') {
      refs.cancelGesture?.();
      return stop();
    }
    const key = keyOf(e);
    const pan = key && !e.ctrlKey && !e.metaKey && !e.altKey ? panAt(keys, key) : null;
    const walking = now?.act === 'go' || now?.act === 'home';
    if (walking ? id === 'today' || pan : now?.act === 'open' && id === 'attrs') {
      desk.busy();
      return false;
    }
    return id || pan ? no() : false;
  };

  return () => {
    on.abort();
    clearTimeout(once);
    refs.gate = null;
  };
}
