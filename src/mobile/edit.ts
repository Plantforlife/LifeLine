// 点一下、键盘上那排按钮、菜单做的事。
// 「下一条」「缩进」这些按手机上看到的顺序算：电脑上不在同一列、不在主干同一侧的，手机上看着是挨着的。

import type { KeyboardEvent, MouseEvent } from 'react';
import { flushSync } from 'react-dom';
import * as A from '../model/actions';
import { dayKeyOf, isRoot, shownId } from '../model/tree';
import { dayLabel, todayKey } from '../lib/dates';
import { enterDoes } from '../lib/enter';
import { normalizeUrl } from '../lib/markdown';
import type { NodeType } from '../model/types';
import { WHENS } from '../model/when';
import { repo } from '../persist/repo';
import { useStore } from '../store/store';
import { pageOf, tl } from './pages';
import { childPlace, endPlace, nextPlace, prevSibling, type Place } from './rows';
import { capt, dayEl, goDay, goNode, run, setLevel, under } from './scroll';
import { levelNow, setUI, ui, type UI } from './ui';

const st = useStore.getState;

/** 打字之前的那一下要同步做完：iOS 只在点下去的那一瞬间允许弹键盘 */
function typing(fn: () => void) {
  capt();
  flushSync(fn);
  run();
}

export function openLink(url: string) {
  repo.openLink(normalizeUrl(url) ?? url).catch((e) => st().showToast(String(e)));
}

export const edit = (id: string, note = false) => typing(() => st().startEdit(id, note));

/** 正在写的这张卡片上露出备注那一行，光标放进去（已经露着就只挪光标） */
export function writeNote() {
  const el = tl.box?.querySelector<HTMLTextAreaElement>('textarea[data-note]');
  if (!el) return typing(() => st().openNote());
  el.focus({ preventScroll: true });
  el.setSelectionRange(el.value.length, el.value.length);
}

/** 结束打字：保存，收起键盘 */
export function finish() {
  st().commitEdit();
  (document.activeElement as HTMLElement | null)?.blur?.();
}

const start = ({ placement, pre }: Place, like?: string) =>
  typing(() => {
    const n = like ? st().nodes[like] : undefined;
    // 接着写的沿用原来那条的类型和颜色
    st().createAt(placement, pre, n ? { type: n.type, color: n.color } : {});
  });

/** 「记在…」：排在那天（那一栏）最后。那天离得远、还没画出来就先过去 */
export function addOn(date: string) {
  if (levelNow() !== 'full') setLevel('full', innerHeight / 2, date, true);
  if (!dayEl(date)) goDay(date, true);
  start(endPlace(st().nodes, date));
}

export const addAt = (place: Place) => start(place);

/** 下一条：先存好正在写的，在它（连同子项）下面接着写一条同级的 */
export function addNext(id: string) {
  if (st().editingId) st().commitEdit();
  if (st().nodes[id]) start(nextPlace(st().nodes, id), id);
}

export function addChild(id: string) {
  if (st().editingId) st().commitEdit();
  if (st().nodes[id]) start(childPlace(st().nodes, id, null, null), id);
}

export const canIndent = (id: string) => !!prevSibling(st().nodes, id);
export const canOutdent = (id: string) => !!st().nodes[id] && !isRoot(st().nodes, st().nodes[id]);

/** 缩进：变成上面那条同级的最后一个子项。算在同一次编辑里 */
export function indent(id: string) {
  const { nodes, editingId, editGroup, dispatch } = st();
  const prev = prevSibling(nodes, id);
  if (prev) flushSync(() => dispatch('缩进', A.nestChanges(nodes, [id], prev.id), editingId === id ? editGroup : null));
}

/** 升一级：排在原来的父节点（连同它的子项）下面 */
export function outdent(id: string) {
  const { nodes, editingId, editGroup, dispatch } = st();
  if (!canOutdent(id)) return;
  const { placement, pre } = nextPlace(nodes, nodes[id].parentId as string);
  const moved = A.moveChanges(A.applyChanges(nodes, pre), id, placement);
  flushSync(() => dispatch('升级', A.mergeChanges(nodes, [...pre, ...moved]), editingId === id ? editGroup : null));
}

/**
 * 正文、备注里按回车：保存，和电脑上一样。Shift + 回车（外接键盘）：正文里是去写备注，文字和备注里是换行。
 * 输入法正在选字时按的不算。type 不给就是备注
 */
export function onEnter(e: KeyboardEvent<HTMLTextAreaElement>, type: NodeType = 'text', toNote = writeNote) {
  if (e.nativeEvent.isComposing || e.keyCode === 229) return;
  const does = e.key === 'Escape' ? 'save' : e.key === 'Enter' ? enterDoes(type, e.shiftKey) : 'newline';
  if (does === 'newline') return;
  e.preventDefault();
  if (does === 'note') toNote();
  else e.currentTarget.blur();
}

/** 换行：iPhone 键盘上的回车是保存，要换行就点这个。save 把新的字存回去；不给就是时间轴上正在写的正文或备注 */
export function newline(save?: (text: string) => void) {
  const el = document.activeElement;
  if (!(el instanceof HTMLTextAreaElement)) return;
  const { selectionStart: a, selectionEnd: b, value } = el;
  const put = save ?? (el.dataset.note ? st().setEditNote : st().setEditText);
  flushSync(() => put(value.slice(0, a) + '\n' + value.slice(b)));
  el.setSelectionRange(a + 1, a + 1);
}

/** 打开盖在上面的一层：正在写的先存好。搜索要在点下去的同时聚焦，所以马上画出来 */
export function openLayer(next: Partial<Pick<UI, 'sheet' | 'calendar'>>) {
  if (st().editingId) finish();
  flushSync(() => setUI({ calendar: false, ...next }));
}

/** 边写边填属性：键盘先收起来，这一条还算在改 */
export function attrsWhileTyping(id: string) {
  st().openQuick(id);
  (document.activeElement as HTMLElement | null)?.blur?.();
  setUI({ sheet: { kind: 'attrs', id } });
}

/** 从菜单里打开属性（不进编辑） */
export function openAttrs(id: string) {
  st().openPopover(id);
  setUI({ menu: null, sheet: { kind: 'attrs', id } });
}

/** 没定日子的换一栏。换去的那一栏可能不在屏幕上，说一声 */
export function putWhen(id: string, col: number) {
  const { nodes, setWhen, showToast } = st();
  setWhen([id], col);
  if (st().nodes !== nodes) showToast(`已放到「${WHENS[col].label}」`, 'undo');
}

/** 关掉下面拉上来的那一层 */
export function closeSheet() {
  // 还在填的那一格先存好
  (document.activeElement as HTMLElement | null)?.blur?.();
  const { quickId, popoverId, editText, closeQuick, closePopover, commitEdit, nodes, showToast } = st();
  const { sheet, page } = ui();
  setUI({ sheet: null });
  // 在未定那一页里给它定了日子：关掉以后这一页上就没有它了，说一声去了哪
  const date = sheet?.kind === 'attrs' && page === 'undated' ? nodes[sheet.id]?.date : null;
  if (date) showToast(`已排到 ${dayLabel(date, todayKey())}`);
  if (popoverId) closePopover();
  if (!quickId) return;
  // 边写边填的：正文还空着就接着写，写过了就存好
  closeQuick();
  if (editText.trim()) return commitEdit();
  const el = tl.box?.querySelector<HTMLTextAreaElement>('textarea[data-editor]');
  if (el) el.focus({ preventScroll: true });
  else commitEdit();
}

/** 撤销、重做：改到的地方都看不见的话，过去看一眼（在另一页就翻过去） */
function step(back: boolean) {
  const { undoStack, redoStack, undo, redo } = st();
  const stack = back ? undoStack : redoStack;
  const e = stack[stack.length - 1];
  if (!e) return;
  (back ? undo : redo)();
  const ids = e.changes.filter((c) => st().nodes[c.id]).map((c) => shownId(st().nodes, c.id));
  requestAnimationFrame(() => {
    const seen = ids.some((id) => {
      if (pageOf(dayKeyOf(st().nodes, id)) !== ui().page) return false;
      const r = tl.box?.querySelector(`[data-id="${CSS.escape(id)}"]`)?.getBoundingClientRect();
      return r && r.bottom > 90 && r.top < innerHeight - 90;
    });
    if (!seen && ids[0] && !ui().sheet) goNode(ids[0]);
  });
}
export const undo = () => step(true);
export const redo = () => step(false);

/** 时间轴上点了一下 */
export function onTap(e: MouseEvent) {
  // 滑着的时候按一下，只是让它停住
  if (tl.caught) return void (tl.caught = false);
  const t = under(e);
  if (t.closest('textarea')) return;
  const column = t.closest('.pill.when')?.closest<HTMLElement>('[data-date]')?.dataset.date;
  if (column) {
    if (st().editingId) st().commitEdit();
    return addOn(column);
  }
  const link = t.closest('a');
  if (link) e.preventDefault();
  if (levelNow() !== 'full') {
    // 远看时点一下：回到近处看它
    const day = t.closest<HTMLElement>('[data-date]')?.dataset.date;
    const id = t.closest<HTMLElement>('[data-id]')?.dataset.id;
    if (levelNow() === 'titles' && !id) return;
    if (day) setLevel('full', e.clientY, id ? undefined : day);
    return;
  }
  const card = t.closest('.card');
  const id = t.closest<HTMLElement>('[data-id]')?.dataset.id;
  if (!card || !id) {
    if (st().editingId) finish();
    return;
  }
  if (t.closest('.ck')) st().toggleDone([id]);
  else if (t.closest('.fold')) st().setCollapsed(id, !st().nodes[id].collapsed);
  else if (link) openLink(link.getAttribute('href') ?? '');
  else edit(id, !!t.closest('.note'));
}

