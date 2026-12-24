// 从下面拉上来的那一层：属性、逾期、设置。往下一拉就关。

import { useEffect, useLayoutEffect, useRef } from 'react';
import { flushSync } from 'react-dom';
import { ChevronLeft } from 'lucide-react';
import { Pop } from '../components/Pop';
import { EASE } from '../lib/motion';
import { closeSheet } from './edit';
import { rootOf } from '../model/tree';
import { whenOf } from '../model/when';
import { useStore } from '../store/store';
import { useLinger } from '../hooks/useLinger';
import { keepFocus } from '../web/hooks';
import { edges, liftAbove, rowEl } from './scroll';
import { reduced, useUI } from './ui';
import { Attrs } from './Attrs';
import { Find } from './Find';
import { Overdue } from './Lists';
import { Settings } from './Settings';

/** 往下拉：标题那一条随时能拉，里面的内容要滚到顶了才行 */
function bindPull(el: HTMLElement, close: () => void): () => void {
  let from: { x: number; y: number } | null = null;
  let on = false;
  let decided = false;
  let dy = 0;
  /** 最近几下手指在哪：松手那一刻有多快看它，不看整段路平均 */
  let trail: { y: number; t: number }[] = [];
  const start = (e: TouchEvent) => {
    const t = e.touches[0];
    from = e.touches.length === 1 ? { x: t.clientX, y: t.clientY } : null;
    on = decided = false;
    dy = 0;
    trail = [];
  };
  const move = (e: TouchEvent) => {
    if (!from) return;
    const dx = e.touches[0].clientX - from.x;
    const d = e.touches[0].clientY - from.y;
    if (!decided) {
      if (Math.max(Math.abs(dx), Math.abs(d)) < 6) return;
      decided = true;
      const body = el.querySelector('.sheet-body');
      const t = e.target as HTMLElement;
      on = d > Math.abs(dx) && !(body?.contains(t) && body.scrollTop > 0) && t !== document.activeElement;
      if (on) el.style.transition = 'none';
    }
    if (!on) return;
    if (e.cancelable) e.preventDefault();
    trail = [...trail.filter((p) => e.timeStamp - p.t < 90), { y: d, t: e.timeStamp }];
    // 往上推：只跟一点点，知道到头了
    dy = d > 6 ? d - 6 : (d - 6) * 0.14;
    el.style.transform = `translateY(${dy}px)`;
  };
  const end = (e: TouchEvent) => {
    if (!on || !from) return;
    const near = trail.filter((p) => e.timeStamp - p.t < 90);
    const a = near[0];
    const b = near[near.length - 1];
    // 每毫秒几个像素，往下是正的；停住再松手就是 0
    const v = a && b.t > a.t ? (b.y - a.y) / (b.t - a.t) : 0;
    on = false;
    el.style.transition = '';
    // 从手松开的地方接着往下走：先让它换到「关」的样子，再去掉手拖出来的位移
    if (e.type === 'touchend' && v > -0.25 && (dy > 110 || (v > 0.45 && dy > 14))) flushSync(close);
    el.style.transform = '';
  };
  el.addEventListener('touchstart', start, { passive: true });
  el.addEventListener('touchmove', move, { passive: false });
  el.addEventListener('touchend', end);
  el.addEventListener('touchcancel', end);
  return () => {
    el.removeEventListener('touchstart', start);
    el.removeEventListener('touchmove', move);
    el.removeEventListener('touchend', end);
    el.removeEventListener('touchcancel', end);
  };
}

/** 键盘弹出来以后，正在填的那一行（连同下面的建议）要露在外面 */
function keepField(body: HTMLElement): () => void {
  const show = () => {
    const at = document.activeElement;
    if (!at || !body.contains(at)) return;
    const b = body.getBoundingClientRect();
    const r = (at.closest('.f') ?? at).getBoundingClientRect();
    if (r.bottom > b.bottom - 8) body.scrollTop += r.bottom - b.bottom + 16;
    else if (r.top < b.top) body.scrollTop -= b.top - r.top + 8;
  };
  const size = new ResizeObserver(show);
  size.observe(body);
  // 等这一下点完再挪，不然点到一半就挪走了
  const soon = () => setTimeout(show);
  body.addEventListener('focusin', soon);
  return () => {
    size.disconnect();
    body.removeEventListener('focusin', soon);
  };
}

/** 高矮变了（换了一页、展开一格、少了一条）：上沿滑过去，不是跳一下。键盘弹出、收起时外壳自己在动，不凑热闹 */
function smoothTall(el: HTMLElement, changed: () => void): () => void {
  const shell = el.closest('.phone');
  const typing = () => !!shell?.hasAttribute('data-keyboard');
  let was = { h: 0, keys: typing() };
  const size = new ResizeObserver(() => {
    const { h, keys } = was;
    was = { h: el.offsetHeight, keys: typing() };
    if (!h || h === was.h || keys !== was.keys) return;
    changed();
    if (reduced()) return;
    // 上一次还没走完：从走到的地方接着来
    const on = el.getAnimations().find((a) => a.id === 'tall');
    const off = on ? Number.parseFloat(getComputedStyle(el).translate.split(' ')[1]) || 0 : 0;
    on?.cancel();
    el.animate([{ translate: `0 ${was.h - h + off}px` }, { translate: '0 0' }], { duration: 280, easing: EASE, id: 'tall' });
  });
  size.observe(el);
  return () => size.disconnect();
}

const isField = (e: React.MouseEvent) => !!(e.target as HTMLElement).closest('input, textarea, select, label');

/**
 * 正在填一格时点了别的按钮：先让按钮收到这一下，再收键盘。
 * 反过来的话，键盘一收、建议一没，面板高矮变了，这一下就点到别处去了。
 */
const tapFirst = {
  onMouseDown: (e: React.MouseEvent) => !isField(e) && e.preventDefault(),
  onClick: (e: React.MouseEvent) => {
    if (!isField(e) && !(e.target as HTMLElement).closest('.chips.scroll, .nl')) (document.activeElement as HTMLElement | null)?.blur?.();
  },
};

/** back：点进来的一页，左上角能退回去 */
export function Frame({ title, count, side, back, children }: { title: string; count?: number; side?: React.ReactNode; back?: () => void; children: React.ReactNode }) {
  return (
    <>
      <header className="sheet-head">
        {back && (
          <button className="ib back" aria-label="返回" onClick={back}>
            <ChevronLeft size={22} strokeWidth={1.6} />
          </button>
        )}
        <h2>
          {title}
          {count ? <em>{count}</em> : null}
        </h2>
        {side}
      </header>
      <div className="sheet-body">{children}</div>
    </>
  );
}

export function Sheets() {
  const sheet = useUI((s) => s.sheet);
  const { shown, leaving } = useLinger(sheet);
  const ref = useRef<HTMLElement>(null);
  const paned = !!shown && shown.kind !== 'find';
  useEffect(() => (paned && ref.current ? bindPull(ref.current, closeSheet) : undefined), [paned]);
  /** 现在是哪一层、哪一页 */
  const name = shown ? shown.kind + ((shown.kind === 'settings' && shown.at) || '') : '';
  useEffect(() => {
    const body = paned ? ref.current?.querySelector<HTMLElement>('.sheet-body') : null;
    return body ? keepField(body) : undefined;
  }, [paned, name]);

  // 设置里点进去、退回来：往哪边推
  const deep = shown?.kind !== 'settings' ? 0 : !shown.at ? 1 : shown.at === 'password' ? 3 : 2;
  const last = useRef({ name, deep, dir: 0 });
  if (last.current.name !== name) last.current = { name, deep, dir: deep && last.current.deep ? Math.sign(deep - last.current.deep) : 0 };

  // 改属性的时候，那张卡片要看得见
  const about = sheet?.kind === 'attrs' ? sheet.id : null;
  // 没定日子的换了一栏：跟过去
  const when = useStore((s) => (about && s.nodes[about]?.date === null ? whenOf(rootOf(s.nodes, about)) : null));
  const lift = useRef(() => {});
  lift.current = () => {
    const shell = ref.current?.closest('.phone');
    if (about && ref.current && shell) liftAbove(about, shell.getBoundingClientRect().bottom - ref.current.offsetHeight);
  };
  useEffect(() => (paned && ref.current ? smoothTall(ref.current, () => lift.current()) : undefined), [paned]);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!about || !el) return;
    // 面板别太高，上面给它留出地方（太高的卡片露出开头就行）
    const card = rowEl(about)?.querySelector<HTMLElement>('.card');
    el.style.setProperty('--room', card ? `${edges().top + Math.min(card.offsetHeight, 110) + 26}px` : null);
    // 键盘正在收，等外壳撑回整屏再挪
    const t = setTimeout(() => lift.current(), 40);
    return () => clearTimeout(t);
  }, [about, when]);

  if (!shown) return null;
  if (shown.kind === 'find') return <Find leaving={leaving} />;
  return (
    <div className={`layer${leaving ? ' out' : ''}`}>
      <div className={`veil${shown.kind === 'attrs' ? ' thin' : ''}`} onClick={closeSheet} {...keepFocus} />
      <section className="sheet" ref={ref} role="dialog" aria-modal {...tapFirst} style={{ '--dir': last.current.dir } as React.CSSProperties}>
        <Pop className="sheet-in" key={name} ms={200} over>
          {shown.kind === 'attrs' && <Attrs key={shown.id} id={shown.id} />}
          {shown.kind === 'overdue' && <Overdue />}
          {shown.kind === 'settings' && <Settings at={shown.at} />}
        </Pop>
      </section>
    </div>
  );
}
