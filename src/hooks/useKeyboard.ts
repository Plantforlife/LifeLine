// 快捷键：按下的键是哪件事（lib/keys.ts，能在设置里改），这件事怎么做（下面的 ACTS）。
// 鼠标的键、单按一下 Ctrl 这些先在 presses.ts 里变成按键。编辑框、快填、菜单里的键归它们自己管；画布漫游在 usePanKeys.ts。

import { useEffect } from 'react';
import { useStore, type State } from '../store/store';
import { layoutWith, refs } from '../store/refs';
import { navigate, type Dir } from '../layout/nav';
import { cmdOf, comboOf, commandAt, keysOf, types, type ActId, type Combo } from '../lib/keys';
import { turn } from '../lib/turn';
import { isTyping } from '../lib/typing';
import { kids } from '../model/tree';
import { isTauri } from '../persist/env';
import { fromSystem, pasteIn, toSystem } from '../store/clipboard';
import { listenPresses, press } from './presses';

/** 离视口中心最近的节点（没选中任何节点时按方向键用） */
function nearestToCenter(): string | null {
  const lay = refs.layout;
  if (!lay) return null;
  const { panX, panY, zoom } = useStore.getState().view;
  const cx = (refs.viewport.w / 2 - panX) / zoom;
  const cy = (refs.viewport.h / 2 - panY) / zoom;
  let best: string | null = null;
  let bd = Infinity;
  for (const b of lay.boxes.values()) {
    const d = Math.hypot(b.x + b.w / 2 - cx, b.y + b.h / 2 - cy);
    if (d < bd) {
      bd = d;
      best = b.id;
    }
  }
  return best;
}

/** 视口里看得见的节点 */
function visibleIds(): string[] {
  const lay = refs.layout;
  if (!lay) return [];
  const { panX, panY, zoom } = useStore.getState().view;
  const { w, h } = refs.viewport;
  const out: string[] = [];
  for (const b of lay.boxes.values()) {
    const x = b.x * zoom + panX;
    const y = b.y * zoom + panY;
    if (x + b.w * zoom > 0 && x < w && y + b.h * zoom > 0 && y < h) out.push(b.id);
  }
  return out;
}

interface On {
  st: State;
  sel: string[];
  /** 正好选中一个 */
  one: string | null;
  /** 逾期画布里不能新建、缩进，只能勾完成、删除、改日期 */
  timeline: boolean;
}

interface Act {
  /** 现在做不了的话，这个键就当没按 */
  can?: (on: On) => unknown;
  /** 按住不放就接着来 */
  again?: boolean;
  run: (on: On) => void;
}

/** 方向键：走到那边的下一个 */
const walk = (dir: Dir): Act => ({
  again: true,
  run({ st, sel }) {
    const from = sel[sel.length - 1];
    // 刚删掉一个：从它旁边那个接着走
    const near = refs.navFrom && layoutWith(refs.navFrom) ? refs.navFrom : null;
    const lay = from ? (layoutWith(from) ?? refs.layout) : null;
    const next = from && lay ? navigate(lay, from, dir) : (near ?? nearestToCenter());
    if (!next) return;
    st.select([next]);
    st.ensureVisible(next);
  },
});

/** 提前、推后一天（按住多按几下就多挪几天）；未定的是往前、往后换一栏 */
const shift = (days: number): Act => ({ can: (on) => on.timeline, again: true, run: ({ st, sel }) => st.shiftDays(sel, days) });

/** 折叠、展开子项。折叠时自己没有子项（或者已经收起）：收起它的父节点，停在父节点上 */
const fold = (shut: boolean): Act => ({
  can: (on) => on.timeline,
  again: true,
  run({ st, sel, one }) {
    const can = sel.filter((id) => kids(st.nodes, id).length && st.nodes[id].collapsed !== shut);
    if (can.length) return st.foldMany(can, shut);
    const parent = one ? st.nodes[one]?.parentId : null;
    if (!shut || !parent || !st.nodes[parent]) return;
    st.foldMany([parent], true);
    st.select([parent]);
    st.ensureVisible(parent);
  },
});

/** 对着选中的那一个做，只在时间轴里 */
const single = (run: (st: State, id: string) => void, again = false): Act => ({ can: (on) => on.one && on.timeline, again, run: ({ st, one }) => one && run(st, one) });

/** 当成按了一下 Esc。「取消」换了别的键，各处认的还是 Esc，不用每个地方都来问现在是哪个键 */
const escape = () => (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }));

const ACTS: Record<ActId, Act> = {
  today: { run: ({ st }) => st.goToday() },
  find: {
    run({ st }) {
      // 设置开着：在设置里搜
      if (!st.settings) return st.openSearch();
      st.setHelp(false);
      document.querySelector<HTMLInputElement>('.settings .set-find input')?.select();
    },
  },
  loose: { can: (on) => on.timeline, run: ({ st }) => turn('panel', () => (refs.board ? st.setPanelCollapsed(true) : st.showBoard())) },
  actual: { run: ({ st }) => st.resetZoom() },
  settings: { run: ({ st }) => (st.settings && !st.help ? st.closeSettings() : st.openSettings()) },
  help: { run: ({ st }) => st.setHelp(!st.help) },
  cancel: { run: escape },

  up: walk('up'),
  down: walk('down'),
  left: walk('left'),
  right: walk('right'),
  all: {
    // 时间轴里选看得见的；逾期画布里全选（好一次改到今天）；正选着未定小时间轴上的，就选它上面的全部
    run({ st, sel, timeline }) {
      const on = sel.length ? layoutWith(sel[sel.length - 1]) : null;
      const all = on && on === refs.board?.layout ? on : timeline ? null : refs.layout;
      st.select(all ? [...all.boxes.keys()] : visibleIds());
    },
  },

  // 什么都没选：在视口中间那天新建（打开程序就是今天），直接打字
  here: { can: (on) => on.timeline, run: ({ st }) => st.createHere() },
  next: single((st, id) => st.createSibling(id)),
  child: single((st, id) => st.createChild(id)),
  edit: { can: (on) => on.one, run: ({ st, one, timeline }) => one && (timeline ? st.startEdit(one) : st.openPopover(one)) },
  note: single((st, id) => st.startEdit(id, true)),
  attrs: { can: (on) => on.timeline, run: ({ st, sel, one }) => (one ? st.openQuick(one) : st.openBatch(sel)) },

  done: { run: ({ st, sel }) => st.toggleDone(sel) },
  earlier: shift(-1),
  later: shift(1),
  indent: single((st, id) => st.indent(id), true),
  outdent: single((st, id) => st.outdent(id), true),
  fold: fold(true),
  unfold: fold(false),
  copy: {
    run({ st }) {
      const clip = st.copySelection();
      if (clip) toSystem(clip.text);
    },
  },
  cut: {
    can: (on) => on.timeline,
    run({ st }) {
      const clip = st.cutSelection();
      if (clip) toSystem(clip.text);
    },
  },
  paste: { can: (on) => on.timeline, run: () => void pasteIn() },
  remove: { again: true, run: ({ st, sel }) => st.deleteNodes(sel) },
  undo: { again: true, run: ({ st }) => st.undo() },
  redo: { again: true, run: ({ st }) => st.redo() },
};

/** 哪儿都能按的：正在打字、别的面板开着也行（用的是会打出字的键，打字时就不算） */
const ANYWHERE: ReadonlySet<ActId> = new Set<ActId>(['find', 'settings', 'help', 'cancel']);

/** 浏览器自己会做的：按下去它会发来复制、剪切、粘贴的事件（下面的 onCopy），不用权限，没加密的地址也行 */
const NATIVE: Record<Combo, ActId> = { 'Ctrl+C': 'copy', 'Ctrl+X': 'cut', 'Ctrl+V': 'paste' };

const edit = (command: string, text?: string) => void document.execCommand(command, false, text);
/** 正在打字时按下的，对着正在打的字做 */
const IN_TEXT: Partial<Record<ActId, () => void>> = {
  copy: () => edit('copy'),
  cut: () => edit('cut'),
  paste: () => void fromSystem().then((t) => t && edit('insertText', t)),
  undo: () => edit('undo'),
  redo: () => edit('redo'),
  all: () => edit('selectAll'),
};
/** 打字时这几个浏览器自己会做，不用管 */
const OWN: ReadonlySet<Combo> = new Set([...Object.keys(NATIVE), 'Ctrl+Z', 'Ctrl+Y', 'Ctrl+Shift+Z', 'Ctrl+A']);

/** 按的是哪件事 */
export function actOf(e: KeyboardEvent): ActId | null {
  const combo = comboOf(e);
  const { keys, selection } = useStore.getState();
  return combo ? commandAt(keys, combo, selection.length > 0 || !!press.over) : null;
}

function onNow(): On {
  const st = useStore.getState();
  const sel = st.selection;
  return { st, sel, one: sel.length === 1 ? sel[0] : null, timeline: st.mode === 'timeline' };
}

/** 设置、速查、询问框开着：画布上的先别动 */
const covered = ({ dialog, help, settings }: State) => !!(dialog || help || settings);

export function useKeyboard() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (refs.recording) return;
      // 浏览器自带的快捷键（刷新、查找、打印、另存为）：桌面版里没有用，还会丢掉正在编辑的字。
      // tauri.conf.json 里已经关了（browserAcceleratorKeys），这里再拦一道。
      // 网页里刷新、打印照常；另存为拦掉：顺手按一下 Ctrl + S，不该弹出存网页的窗口。
      // 后退、前进也拦掉：Alt + ← → 在这里是挪日子，没选中的时候按了不该离开这一页
      const withCtrl = e.ctrlKey || e.metaKey;
      if ((withCtrl && /^s$/i.test(e.key)) || (isTauri && (e.key === 'F5' || (withCtrl && /^[rfp]$/i.test(e.key)))) || (e.altKey && /^Arrow(Left|Right)$/.test(e.key))) e.preventDefault();

      let on = onNow();
      const { st } = on;
      const typing = isTyping(e.target);
      if (e.key === 'Escape') {
        if (refs.cancelGesture?.()) return;
        if (st.help) return st.setHelp(false);
        if (st.searchOpen) return st.closeSearch();
        if (st.batchIds) return st.closeBatch();
        if (typing) return;
        if (st.menu) return st.closeMenu();
        if (st.popoverId) return st.closePopover();
        if (st.selection.length) return st.select([]);
        return;
      }
      if (typing) return;

      const id = actOf(e);
      if (covered(st) && !(id && ANYWHERE.has(id))) return;
      const combo = comboOf(e);
      const native = combo && NATIVE[combo];
      if (native) {
        if (keysOf(st.keys, native).includes(combo)) return;
        // 不拿它复制了：浏览器也别做
        e.preventDefault();
      }
      // 鼠标键按在没选中的卡片上：和右键菜单一样，对着点的那张做
      if (id && press.over && !on.sel.includes(press.over) && (cmdOf(id).scope === 'some' || id === 'paste')) {
        st.select([press.over]);
        on = onNow();
      }
      // 属性面板、菜单里正停在一个按钮上：空格是按那个按钮
      if (e.code === 'Space' && (e.target as HTMLElement | null)?.closest?.('.attrs button, .ctxmenu')) return;
      const act = id && ACTS[id];
      if (act && (!act.can || act.can(on))) {
        e.preventDefault();
        if (!e.repeat || act.again) act.run(on);
      } else if (e.key === 'Tab') e.preventDefault();
    };

    // 最外层先接到：编辑框、快填会拦下按键，不然正在编辑时按 Ctrl + F 没反应
    const onFirst = (e: KeyboardEvent) => {
      if (e.isComposing || refs.recording || refs.gate?.(e)) return;
      const id = actOf(e);
      if (e.key === 'Escape') {
        // 「取消」换了别的键，真的 Esc 就不算了；上面 escape 发出来的照走
        if (e.isTrusted && id !== 'cancel') e.stopImmediatePropagation();
        return;
      }
      const combo = comboOf(e);
      if (!id || !combo) return;
      const typing = isTyping(e.target);
      if (types(combo) && (typing || id !== 'cancel')) return;
      const run = ANYWHERE.has(id) ? () => ACTS[id].run(onNow()) : typing && !OWN.has(combo) ? IN_TEXT[id] : null;
      if (!run) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (!e.repeat) run();
    };

    // Ctrl + C / X / V 走系统的剪贴板事件，正在输入文字时不管
    const onCopy = (e: ClipboardEvent) => {
      if (isTyping(e.target) || isTyping(document.activeElement)) return;
      const st = useStore.getState();
      if (!st.selection.length || covered(st)) return;
      const clip = st.copySelection();
      if (!clip) return;
      e.clipboardData?.setData('text/plain', clip.text);
      e.preventDefault();
    };
    const onCut = (e: ClipboardEvent) => {
      if (isTyping(e.target) || isTyping(document.activeElement)) return;
      const st = useStore.getState();
      if (!st.selection.length || st.mode !== 'timeline' || covered(st)) return;
      const clip = st.cutSelection();
      if (!clip) return;
      e.clipboardData?.setData('text/plain', clip.text);
      e.preventDefault();
    };
    const onPaste = (e: ClipboardEvent) => {
      if (isTyping(e.target) || isTyping(document.activeElement)) return;
      const st = useStore.getState();
      if (covered(st) || st.mode !== 'timeline') return;
      e.preventDefault();
      st.paste(e.clipboardData?.getData('text/plain') ?? null);
    };

    const quiet = listenPresses();
    window.addEventListener('keydown', onFirst, true);
    window.addEventListener('keydown', onKey);
    document.addEventListener('copy', onCopy);
    document.addEventListener('cut', onCut);
    document.addEventListener('paste', onPaste);
    return () => {
      quiet();
      window.removeEventListener('keydown', onFirst, true);
      window.removeEventListener('keydown', onKey);
      document.removeEventListener('copy', onCopy);
      document.removeEventListener('cut', onCut);
      document.removeEventListener('paste', onPaste);
    };
  }, []);
}
