// 搜索：顶栏的放大镜或 Ctrl + F 打开。打字、打拼音、打首字母都行。结果按日期从新到旧列出来，一开始停在离今天最近的一条；
// ↑ ↓ 选（画布上描一圈，不在视口里就滑过去看一眼），回车跳过去并选中，Esc 关掉并回到原来的位置。

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Check, Link2, MapPin, Search as SearchIcon, Tag, X } from 'lucide-react';
import { useStore } from '../store/store';
import { refs } from '../store/refs';
import { describeHit, hitDate, searchNodes, startIndex, type DetailKind, type Range } from '../lib/search';
import { hasCheck, type LNode, type NodeMap } from '../model/types';
import { useToday } from '../hooks/useToday';
import type { View } from '../store/store';

const noFocus = (e: React.MouseEvent) => e.preventDefault();

/** 最多列出多少条：再多就只列停着的那条附近的，提示多打几个字 */
const MAX_ROWS = 100;
/** 结果太多时，停着的那条上面（更晚的）留几条 */
const ABOVE = 20;

const DETAIL_ICON: Record<Exclude<DetailKind, 'body'>, typeof Tag> = { tags: Tag, location: MapPin, link: Link2 };

/**
 * 输入法还在拼的那一段，拼音中间的隔音符号、空格是输入法自己加的（有的写成 niu'nai，有的写成 niu nai）：
 * 去掉再找。不去的话，空格会把它拆成两个词。前面已经选好的字不动。
 */
function unsplit(value: string, composing: string): string {
  const at = composing ? value.lastIndexOf(composing) : -1;
  return at < 0 ? value : value.slice(0, at) + composing.replace(/[\s'’]+/g, '') + value.slice(at + composing.length);
}

function Marked({ text, marks }: { text: string; marks: Range[] }) {
  if (!marks.length) return <>{text}</>;
  const out: React.ReactNode[] = [];
  let at = 0;
  for (const [a, b] of marks) {
    if (a > at) out.push(text.slice(at, a));
    out.push(<mark key={a}>{text.slice(a, b)}</mark>);
    at = b;
  }
  if (at < text.length) out.push(text.slice(at));
  return <>{out}</>;
}

function Hit({
  node,
  nodes,
  query,
  loose,
  today,
  active,
  rowRef,
  onPick,
  onHover,
}: {
  node: LNode;
  nodes: NodeMap;
  query: string;
  /** 拼音是放松了才找到的：标出找到的字时也要一样放松 */
  loose: boolean;
  today: string;
  active: boolean;
  rowRef: (el: HTMLDivElement | null) => void;
  onPick: () => void;
  onHover: (e: React.MouseEvent) => void;
}) {
  const v = describeHit(node, nodes, query, loose);
  const checkable = hasCheck(node);
  const done = checkable && node.status === 'done';
  const Icon = v.detailKind && v.detailKind !== 'body' ? DETAIL_ICON[v.detailKind] : null;
  return (
    <div
      ref={rowRef}
      id={'hit-' + node.id}
      role="option"
      aria-selected={active}
      className={`s-row${active ? ' active' : ''}${done ? ' s-done' : ''}`}
      onMouseMove={onHover}
      onClick={onPick}
    >
      {checkable ? (
        <span className="check">{done && <Check size={11} strokeWidth={3} />}</span>
      ) : (
        <span className="u-dot" style={node.color ? { background: `var(--c-${node.color})` } : undefined} />
      )}
      <span className="s-main">
        <span className="s-title">
          {v.crumb && <span className="crumb">{v.crumb} › </span>}
          {v.title ? <Marked text={v.title} marks={v.titleMarks} /> : <span className="s-untitled">未命名</span>}
        </span>
        {v.detail && (
          <span className="s-detail">
            {Icon && <Icon size={12} strokeWidth={1.5} />}
            <span className="s-detail-text">
              <Marked text={v.detail} marks={v.detailMarks} />
            </span>
          </span>
        )}
      </span>
      <span className="s-date">{hitDate(node.date, today)}</span>
    </div>
  );
}

function SearchPanel() {
  const nodes = useStore((s) => s.nodes);
  const query = useStore((s) => s.searchText);
  const seq = useStore((s) => s.searchSeq);
  const today = useToday();
  const st = useStore.getState();
  const [text, setText] = useState(query);
  const { ids, loose } = searchNodes(nodes, query);
  // 再打开时停在上次跳过去的那一条（按 ↓ 就是下一条）；换了词就停在离今天最近的一条
  const resume = useRef(st.searchLast);
  const start = useMemo(() => {
    const i = resume.current ? ids.indexOf(resume.current) : -1;
    return i >= 0 ? i : startIndex(ids, nodes, today);
  }, [ids, nodes, today]);
  const from = Math.max(0, Math.min(start - ABOVE, ids.length - MAX_ROWS));
  const shown = useMemo(() => ids.slice(from, from + MAX_ROWS), [ids, from]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const picked = activeId ? shown.indexOf(activeId) : -1;
  const act = picked >= 0 ? picked : Math.min(start - from, shown.length - 1);
  const current: string | undefined = shown[act];
  const panelRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const sliderRef = useRef<HTMLSpanElement>(null);
  const rows = useRef<(HTMLDivElement | null)[]>([]);
  /** 看一眼别处之前的视图：Esc 回到这里 */
  const restore = useRef<View | null>(null);
  const lastQuery = useRef(query);
  const mouse = useRef({ x: -1, y: -1 });

  // 打开、再按 Ctrl + F：聚焦并全选，直接打字就是换一个词
  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [seq]);

  // 太靠窗口边上就挪进来
  useLayoutEffect(() => {
    const el = panelRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const vw = window.innerWidth;
    const dx = r.left < 8 ? 8 - r.left : r.right > vw - 8 ? vw - 8 - r.right : 0;
    if (dx) el.style.marginLeft = `${dx}px`;
  }, []);

  // 选中的底色从上一条滑到这一条；换了词就直接到位
  useLayoutEffect(() => {
    const s = sliderRef.current;
    if (!s) return;
    const el = act >= 0 ? rows.current[act] : null;
    if (!el) {
      s.style.opacity = '0';
      return;
    }
    const jump = lastQuery.current !== query || s.style.opacity !== '1';
    lastQuery.current = query;
    s.style.transition = jump ? 'none' : '';
    s.style.opacity = '1';
    s.style.transform = `translateY(${el.offsetTop}px)`;
    s.style.height = `${el.offsetHeight}px`;
    // 换了一批结果：从头看起；停着的那条在下面看不见的地方，就滚到它在中间
    const list = listRef.current;
    if (jump && list) list.scrollTop = el.offsetTop + el.offsetHeight <= list.clientHeight ? 0 : el.offsetTop - (list.clientHeight - el.offsetHeight) / 2;
  });

  // 停在哪一条，画布上就描哪一条（换词、方向键、鼠标移过去都一样）
  useEffect(() => {
    useStore.getState().setSearchPeek(current ?? null);
  }, [current, query]);

  // 点到搜索框外面就关（不回到原来的位置：点的地方就是想看的地方）
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      const t = e.target as HTMLElement;
      if (panelRef.current?.contains(t) || t.closest?.('.search-btn')) return;
      useStore.getState().closeSearch();
    };
    window.addEventListener('pointerdown', onDown, true);
    return () => window.removeEventListener('pointerdown', onDown, true);
  }, []);

  /** 看一眼某一条：不在视口里（或被搜索框挡住）就滑过去，停在搜索框下面剩下那块的中间 */
  const look = (id: string) => {
    const s = useStore.getState();
    const shownId = s.setSearchPeek(id);
    const n = s.nodes[id];
    if (!shownId || !n || n.date === null || s.mode !== 'timeline' || s.level === 'overview') return;
    const canvas = document.querySelector('.canvas')?.getBoundingClientRect();
    if (!canvas || !refs.layout?.boxes.get(shownId)) return;
    const cover = panelRef.current?.getBoundingClientRect();
    const el = document.querySelector(`.node[data-node-id="${CSS.escape(shownId)}"]`);
    if (el) {
      const r = el.getBoundingClientRect();
      const m = 24;
      const inside = r.left >= canvas.left + m && r.right <= canvas.right - m && r.top >= canvas.top + m && r.bottom <= canvas.bottom - m;
      const hidden = !!cover && r.right > cover.left && r.left < cover.right && r.top < cover.bottom && r.bottom > cover.top;
      if (inside && !hidden) return;
    }
    if (!restore.current) restore.current = { ...s.view };
    s.centerOn(shownId, 280, cover ? Math.max(0, cover.bottom - canvas.top) : 0);
  };

  const move = (d: number) => {
    if (!shown.length) return;
    const i = (act + d + shown.length) % shown.length;
    setActiveId(shown[i]);
    const list = listRef.current;
    const el = rows.current[i];
    if (list && el) {
      // 只滚列表自己；到头了连上下的提示和边距一起露出来
      if (i === 0) list.scrollTop = 0;
      else if (i === shown.length - 1) list.scrollTop = list.scrollHeight;
      else if (el.offsetTop < list.scrollTop + 4) list.scrollTop = el.offsetTop - 4;
      else if (el.offsetTop + el.offsetHeight > list.scrollTop + list.clientHeight - 4) list.scrollTop = el.offsetTop + el.offsetHeight - list.clientHeight + 4;
    }
    look(shown[i]);
  };

  const choose = (id: string | undefined) => {
    if (!id) return;
    useStore.setState({ searchLast: id });
    st.closeSearch();
    st.locate(id);
  };

  const cancel = () => {
    const v = restore.current;
    st.closeSearch();
    if (v) st.animateTo(v, 280);
  };

  /** composing：输入法还在拼的那一段；不在拼就是 null */
  const change = (v: string, composing: string | null) => {
    setText(v);
    // 还在拼的时候也搜：直接当拼音找，不用先选字。注音符号不是拼音，选好字再搜
    if (composing && /[\u3100-\u312f]/.test(composing)) return;
    const next = composing ? unsplit(v, composing) : v;
    // 换了词就重新停在离今天最近的一条
    if (next === query) return;
    resume.current = null;
    setActiveId(null);
    st.setSearchText(next);
  };

  const q = query.trim();
  return (
    <div className="search-pop" ref={panelRef} role="dialog" aria-label="搜索" onMouseDown={(e) => e.target !== inputRef.current && e.preventDefault()}>
      <div className="search-field">
        <SearchIcon size={16} strokeWidth={1.5} />
        <input
          ref={inputRef}
          value={text}
          placeholder="搜正文、标签、地点、链接，可以打拼音"
          spellCheck={false}
          aria-label="搜索"
          role="combobox"
          aria-expanded={shown.length > 0}
          aria-controls="search-hits"
          aria-activedescendant={current ? 'hit-' + current : undefined}
          onChange={(e) => {
            const ev = e.nativeEvent as InputEvent;
            change(e.target.value, ev.isComposing ? (ev.data ?? '') : null);
          }}
          onCompositionEnd={(e) => change(e.currentTarget.value, null)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || e.keyCode === 229) return;
            if (e.key === 'ArrowDown' || (e.key === 'Tab' && !e.shiftKey)) {
              e.preventDefault();
              move(1);
            } else if (e.key === 'ArrowUp' || (e.key === 'Tab' && e.shiftKey)) {
              e.preventDefault();
              move(-1);
            } else if (e.key === 'Enter') {
              e.preventDefault();
              choose(current);
            } else if (e.key === 'Escape') {
              e.preventDefault();
              e.stopPropagation();
              cancel();
            }
          }}
        />
        {ids.length > 0 && <span className="search-count">{ids.length} 条</span>}
        {text && (
          <button
            className="icon-btn small"
            aria-label="清空"
            title="清空"
            onClick={() => {
              change('', null);
              inputRef.current?.focus();
            }}
          >
            <X size={14} strokeWidth={1.5} />
          </button>
        )}
      </div>
      {!q ? (
        <div className="search-tips">
          <span>
            <kbd>↑</kbd> <kbd>↓</kbd> 选
          </span>
          <span>
            <kbd>Enter</kbd> 跳过去
          </span>
          <span>
            <kbd>#</kbd> 只找标签
          </span>
          <span>
            <kbd>mc</kbd> 首字母也行
          </span>
          <span>空格隔开几个词都要有</span>
        </div>
      ) : !shown.length ? (
        <div className="search-empty">没有找到「{q}」</div>
      ) : (
        <div className="search-list" id="search-hits" ref={listRef} role="listbox" aria-label="搜索结果">
          <span className="search-slider" ref={sliderRef} />
          {from > 0 && <div className="search-more">更晚的还有 {from} 条</div>}
          {shown.map((id, i) => (
            <Hit
              key={id}
              node={nodes[id]}
              nodes={nodes}
              query={query}
              loose={loose}
              today={today}
              active={i === act}
              rowRef={(el) => {
                rows.current[i] = el;
              }}
              onPick={() => choose(id)}
              onHover={(e) => {
                // 只认真的移动鼠标：列表跟着方向键滚动时，鼠标底下换了一条不算
                if (e.clientX === mouse.current.x && e.clientY === mouse.current.y) return;
                mouse.current = { x: e.clientX, y: e.clientY };
                if (i !== act) setActiveId(id);
              }}
            />
          ))}
          {ids.length > from + shown.length && <div className="search-more">更早的还有 {ids.length - from - shown.length} 条，多打几个字缩小范围</div>}
        </div>
      )}
    </div>
  );
}

/** 顶栏的放大镜，搜索框从它下面长出来 */
export function SearchButton() {
  const open = useStore((s) => s.searchOpen);
  return (
    <div className="search-wrap">
      <button
        className={`tool search-btn${open ? ' on' : ''}`}
        onMouseDown={noFocus}
        onClick={() => (open ? useStore.getState().closeSearch() : useStore.getState().openSearch())}
        title="搜索（Ctrl+F）"
        aria-label="搜索"
      >
        <SearchIcon size={16} strokeWidth={1.5} />
      </button>
      {open && <SearchPanel />}
    </div>
  );
}
