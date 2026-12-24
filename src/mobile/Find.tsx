// 搜索：顶栏变成输入框，下面就是结果。打字、拼音、首字母都行，规则和电脑上一样。

import { useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Check, Search, X } from 'lucide-react';
import { useStore } from '../store/store';
import { useToday } from '../hooks/useToday';
import { hasCheck } from '../model/types';
import { describeHit, hitWhen, searchNodes, startIndex, unsplit } from '../lib/search';
import { DETAIL_ICON } from '../components/icons';
import { Marked } from '../components/Marked';
import { closeSheet } from './edit';
import { goNode } from './scroll';
import { keepFocus } from '../web/hooks';

/** 一次最多列这么多：停着的那条上面（更晚的）留几条，剩下的往下排 */
const MAX = 80;
const ABOVE = 20;

export function Find({ leaving }: { leaving: boolean }) {
  const nodes = useStore((s) => s.nodes);
  const query = useStore((s) => s.searchText);
  const slow = useDeferredValue(query);
  const today = useToday();
  const [text, setText] = useState(query);
  const input = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const { ids, loose } = searchNodes(nodes, slow, today);
  // 新的在上面，一开始停在离今天最近的那条
  const start = useMemo(() => startIndex(ids, nodes, today), [ids, nodes, today]);
  const from = Math.max(0, Math.min(start - ABOVE, ids.length - MAX));
  const shown = ids.slice(from, from + MAX);

  useLayoutEffect(() => {
    input.current?.focus({ preventScroll: true });
    input.current?.select();
  }, []);
  useEffect(() => {
    const el = box.current?.querySelector<HTMLElement>(`[data-i="${start}"]`);
    if (box.current) box.current.scrollTop = el && start > 0 ? el.offsetTop - 8 : 0;
  }, [ids, start]);

  const change = (v: string, composing: string | null) => {
    setText(v);
    // 注音符号不是拼音，选好字再搜
    if (composing && /[\u3100-\u312f]/.test(composing)) return;
    useStore.getState().setSearchText(composing ? unsplit(v, composing) : v);
  };
  const q = slow.trim();
  return (
    <div className={`find${leaving ? ' out' : ''}`} role="dialog" aria-label="搜索">
      <div className="find-bar">
        <label className="find-in">
          <Search size={17} strokeWidth={1.6} />
          <input
            ref={input}
            value={text}
            placeholder="正文、备注、时间、地点、价格"
            spellCheck={false}
            autoCorrect="off"
            autoCapitalize="none"
            enterKeyHint="search"
            aria-label="搜索"
            onChange={(e) => {
              const ev = e.nativeEvent as InputEvent;
              change(e.target.value, ev.isComposing ? (ev.data ?? '') : null);
            }}
            onCompositionEnd={(e) => change(e.currentTarget.value, null)}
            onKeyDown={(e) => {
              // 键盘上的「搜索」：结果早就出来了，收起键盘好看下面的
              if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.keyCode !== 229) e.currentTarget.blur();
            }}
          />
          {text && (
            <button
              className="ib"
              aria-label="清空"
              {...keepFocus}
              onClick={() => {
                change('', null);
                input.current?.focus();
              }}
            >
              <X size={17} strokeWidth={1.6} />
            </button>
          )}
        </label>
        <button className="plain" onClick={closeSheet}>
          取消
        </button>
      </div>
      <div className="find-list" ref={box}>
        {from > 0 && <p className="none">更晚的还有 {from} 条</p>}
        {shown.map((id, i) => {
          const n = nodes[id];
          if (!n) return null;
          const v = describeHit(n, nodes, slow, loose, today);
          const done = hasCheck(n) && n.status === 'done';
          const Icon = v.detailKind && DETAIL_ICON[v.detailKind];
          const date = hitWhen(n, nodes, today);
          return (
            <button key={id} className={`hit${done ? ' done' : ''}`} data-i={from + i} onClick={() => goNode(id)}>
              {hasCheck(n) ? <i className="ck">{done && <Check size={11} strokeWidth={2.6} />}</i> : <i className="dot" style={n.color ? { background: `var(--c-${n.color})` } : undefined} />}
              <span className="hit-main">
                <span className="hit-t">
                  {v.crumb && <span className="crumb">{v.crumb} › </span>}
                  {v.title ? <Marked text={v.title} marks={v.titleMarks} /> : '未命名'}
                </span>
                {v.detail && (
                  <span className="hit-s">
                    {Icon && <Icon size={12} strokeWidth={1.6} />}
                    <span>
                      <Marked text={v.detail} marks={v.detailMarks} />
                    </span>
                  </span>
                )}
              </span>
              <span className="hit-d">{v.dateHit ? <mark>{date}</mark> : date}</span>
            </button>
          );
        })}
        {ids.length > from + MAX && <p className="none">更早的还有 {ids.length - from - MAX} 条，多打几个字</p>}
        {q && !ids.length && <p className="none">没有找到「{q}」</p>}
      </div>
    </div>
  );
}
