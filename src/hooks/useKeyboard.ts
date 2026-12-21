import { useEffect } from 'react';
import { useStore } from '../store/store';
import { refs } from '../store/refs';
import { navigate, type Dir } from '../layout/nav';
import { kids } from '../model/tree';

const ARROW: Record<string, Dir> = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' };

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

const isTyping = (t: EventTarget | null) => !!(t as HTMLElement | null)?.closest?.('textarea, input, select, [contenteditable="true"]');

export function useKeyboard() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // 浏览器自带的快捷键（刷新、查找、打印、另存为）：桌面版里没有用，还会丢掉正在编辑的字。
      // tauri.conf.json 里已经关了（browserAcceleratorKeys），这里再拦一道；开发预览里留着方便刷新
      if (!import.meta.env.DEV && (e.key === 'F5' || ((e.ctrlKey || e.metaKey) && /^[rfps]$/i.test(e.key)))) {
        e.preventDefault();
        return;
      }
      const st = useStore.getState();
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
      if (e.key === 'F1' || (e.key === '?' && !typing)) {
        e.preventDefault();
        st.setHelp(!st.help);
        return;
      }
      if (typing || st.dialog || st.help) return;

      const ctrl = e.ctrlKey || e.metaKey;
      const key = e.key;
      const lower = key.toLowerCase();
      const sel = st.selection;
      const one = sel.length === 1 ? sel[0] : null;
      // 逾期画布里不能新建、缩进（只能勾完成、删除、改日期）
      const timeline = st.mode === 'timeline';

      if (ctrl && !e.shiftKey && lower === 'z') {
        e.preventDefault();
        st.undo();
      } else if (ctrl && (lower === 'y' || (e.shiftKey && lower === 'z'))) {
        // 重做：Ctrl+Y 和 Ctrl+Shift+Z 都行
        e.preventDefault();
        st.redo();
      } else if (ctrl && lower === 'a') {
        // 时间轴里选看得见的；逾期画布里全选（好一次改到今天）
        e.preventDefault();
        st.select(timeline ? visibleIds() : [...(refs.layout?.boxes.keys() ?? [])]);
      } else if (key === 'Home') {
        e.preventDefault();
        st.goToday();
      } else if (ctrl && key === '0') {
        e.preventDefault();
        st.resetZoom();
      } else if (key === 'Enter' && e.altKey && one && timeline) {
        e.preventDefault();
        st.createSibling(one);
      } else if (key === 'Enter' && ctrl && one && timeline) {
        e.preventDefault();
        st.createChild(one);
      } else if (key === 'Enter' && !ctrl && !sel.length && timeline) {
        // 什么都没选时按回车：在视口中间那天新建（打开程序就是今天），直接打字
        e.preventDefault();
        if (!e.repeat) st.createHere();
      } else if ((key === 'F2' || key === 'Enter') && one) {
        e.preventDefault();
        if (e.repeat) return;
        if (timeline) st.startEdit(one);
        else st.openPopover(one);
      } else if (e.code === 'Backquote' && !ctrl && !e.altKey && !e.shiftKey && sel.length && timeline) {
        // 选中一个按 `：属性快填；选中好几个：批量编辑属性
        e.preventDefault();
        if (one) st.openQuick(one);
        else st.openBatch(sel);
      } else if (key === 'Tab' && one && timeline) {
        e.preventDefault();
        if (e.shiftKey) st.outdent(one);
        else st.indent(one);
      } else if (key === ' ' && sel.length) {
        e.preventDefault();
        st.toggleDone(sel);
      } else if (key === 'Delete' && sel.length) {
        e.preventDefault();
        st.deleteNodes(sel);
      } else if (e.altKey && !ctrl && (key === 'ArrowLeft' || key === 'ArrowRight') && sel.length && timeline) {
        // Alt + ← →：把选中的各自提前 / 推后一天（按住多按几下就多挪几天）
        e.preventDefault();
        st.shiftDays(sel, key === 'ArrowRight' ? 1 : -1);
      } else if (ctrl && !e.altKey && (key === 'ArrowUp' || key === 'ArrowDown') && sel.length && timeline) {
        // Ctrl + ↑ 折叠子项，Ctrl + ↓ 展开；自己没有子项（或已经收起）时再按 ↑，收起它的父节点并停在父节点上
        e.preventDefault();
        const up = key === 'ArrowUp';
        const can = sel.filter((id) => kids(st.nodes, id).length && st.nodes[id].collapsed !== up);
        const parent = one ? st.nodes[one]?.parentId : null;
        if (can.length) st.foldMany(can, up);
        else if (up && parent && st.nodes[parent]) {
          st.foldMany([parent], true);
          st.select([parent]);
          st.ensureVisible(parent);
        }
      } else if (ARROW[key] && !ctrl && !e.altKey) {
        e.preventDefault();
        const from = sel[sel.length - 1];
        // 刚删掉一个：从它旁边那个接着走
        const near = refs.navFrom && refs.layout?.boxes.has(refs.navFrom) ? refs.navFrom : null;
        const next = from && refs.layout ? navigate(refs.layout, from, ARROW[key]) : (near ?? nearestToCenter());
        if (next) {
          st.select([next]);
          st.ensureVisible(next);
        }
      } else if (key === 'Tab') {
        e.preventDefault();
      }
    };

    // 复制、剪切、粘贴走系统的剪贴板事件（Ctrl+C / X / V），正在输入文字时不管
    const onCopy = (e: ClipboardEvent) => {
      if (isTyping(e.target) || isTyping(document.activeElement)) return;
      const st = useStore.getState();
      if (!st.selection.length || st.dialog || st.help) return;
      const clip = st.copySelection();
      if (!clip) return;
      e.clipboardData?.setData('text/plain', clip.text);
      e.preventDefault();
    };
    const onCut = (e: ClipboardEvent) => {
      if (isTyping(e.target) || isTyping(document.activeElement)) return;
      const st = useStore.getState();
      if (!st.selection.length || st.mode !== 'timeline' || st.dialog || st.help) return;
      const clip = st.cutSelection();
      if (!clip) return;
      e.clipboardData?.setData('text/plain', clip.text);
      e.preventDefault();
    };
    const onPaste = (e: ClipboardEvent) => {
      if (isTyping(e.target) || isTyping(document.activeElement)) return;
      const st = useStore.getState();
      if (st.dialog || st.help || st.mode !== 'timeline') return;
      e.preventDefault();
      st.paste(e.clipboardData?.getData('text/plain') ?? null);
    };

    // Ctrl + F：搜索。在最外层先接到：编辑框、快填会拦下按键，不然正在编辑时按了没反应
    const onFind = (e: KeyboardEvent) => {
      if (e.isComposing || !(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== 'f') return;
      e.preventDefault();
      e.stopPropagation();
      useStore.getState().openSearch();
    };
    window.addEventListener('keydown', onFind, true);
    window.addEventListener('keydown', onKey);
    document.addEventListener('copy', onCopy);
    document.addEventListener('cut', onCut);
    document.addEventListener('paste', onPaste);
    return () => {
      window.removeEventListener('keydown', onFind, true);
      window.removeEventListener('keydown', onKey);
      document.removeEventListener('copy', onCopy);
      document.removeEventListener('cut', onCut);
      document.removeEventListener('paste', onPaste);
    };
  }, []);
}
