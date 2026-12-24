// 一行：左边的横线、折线，加上卡片。卡片里点一下就在原地改。

import { memo, useLayoutEffect, useMemo, useRef } from 'react';
import { Check, ChevronDown, Flag, Link2, MapPin, Repeat } from 'lucide-react';
import type { LNode } from '../model/types';
import { hasCheck, isActive, titleText } from '../model/types';
import { EDIT_HINT, NOTE_HINT } from '../layout/constants';
import { cardParts, deadlineText, prioMark, timeText } from '../layout/measure';
import { displayUrl, renderMarkdown } from '../lib/markdown';
import { repeatLabel } from '../lib/recur';
import { progressOf } from '../model/actions';
import { kids, subtree } from '../model/tree';
import { useStore } from '../store/store';
import { useToday } from '../hooks/useToday';
import { TYPE_ICON } from '../components/icons';
import { onEnter } from './edit';
import { makeRoom } from './scroll';
import { fitTitle } from './Attrs';
import { depthOf, NARROW, type Row } from './rows';
import { levelOf, useUI, type Level } from './ui';

/** 从主干、从父节点引过来的线 */
export function Lines({ lines }: { lines: boolean[] }) {
  if (!lines.length) return <i className="tick" />;
  const own = lines.length - 1;
  return (
    <>
      {lines.map((on, k) => on && <i key={k} className="vert" style={{ '--k': k } as React.CSSProperties} />)}
      <i className="elbow" style={{ '--k': own } as React.CSSProperties} />
    </>
  );
}

// 大多数文字就是一句话，没有任何 Markdown 记号：直接写出来，不用过一遍解析
const MARKED = /[*_`~#<>[\]()|\\&@]|^\s*(?:[-+=]|\d+[.)])|https?:|www\.|\n\s*\n/m;

function Body({ src }: { src: string }) {
  const html = useMemo(() => (MARKED.test(src) ? renderMarkdown(src) : null), [src]);
  if (html === null) return <div className="md raw">{src}</div>;
  return <div className="md" dangerouslySetInnerHTML={{ __html: html }} />;
}

/** 改正文、备注的输入框。大小跟着字走：后面垫一份一样的字撑着 */
function Editor({ node, note = false }: { node: LNode; note?: boolean }) {
  const text = useStore((s) => (note ? (s.editNote ?? '') : s.editText));
  const ref = useRef<HTMLTextAreaElement>(null);
  const { id, type } = node;
  const hint = note ? NOTE_HINT : EDIT_HINT;

  // 要在点下去的同一个瞬间聚焦，iOS 才肯弹键盘；聚焦之前先挪到上半屏，不然 iOS 会自己乱挪
  useLayoutEffect(() => {
    const el = ref.current;
    const { quickId, noteFirst } = useStore.getState();
    if (!el || quickId === id || noteFirst !== note) return;
    makeRoom(id);
    el.focus({ preventScroll: true });
    el.setSelectionRange(el.value.length, el.value.length);
    if (note) useStore.setState({ noteFirst: false });
  }, [id, note]);

  // 换了一行：别写到键盘底下去
  const h = useRef(0);
  useLayoutEffect(() => {
    const now = ref.current?.offsetHeight ?? 0;
    if (h.current && now > h.current && document.activeElement === ref.current) makeRoom(id);
    h.current = now;
  }, [id, text]);

  return (
    <div className={note ? 'grow s' : 'grow'} data-text={(text || hint) + ' '}>
      <textarea
        ref={ref}
        {...(note ? { 'data-note': id } : { 'data-editor': id })}
        value={text}
        rows={1}
        placeholder={hint}
        spellCheck={false}
        enterKeyHint="done"
        onChange={(e) => {
          const st = useStore.getState();
          if (note) st.setEditNote(e.target.value);
          else st.setEditText(fitTitle(type, e.target.value));
        }}
        onKeyDown={(e) => onEnter(e, note ? 'text' : type)}
        onBlur={(e) => {
          const st = useStore.getState();
          const to = e.relatedTarget as HTMLElement | null;
          // 去填属性了、在正文和备注之间换：还在改；接着写下一条了：这时在改的已经是新的那个
          if (to?.dataset.editor === id || to?.dataset.note === id) return;
          if (st.quickId !== id && st.editingId === id) st.commitEdit();
        }}
      />
    </div>
  );
}

function NoteEditor({ node }: { node: LNode }) {
  const open = useStore((s) => s.editingId === node.id && s.editNote !== null);
  return open ? <Editor node={node} note /> : null;
}

/** 卡片下面那行小字：重复、截止、链接、标签 */
function Foot({ node, today }: { node: LNode; today: string }) {
  const dl = deadlineText(node);
  const rep = node.type === 'todo' && node.repeat;
  if (!dl && !rep && !node.links.length && !node.tags.length) return null;
  const late = !!node.deadline && node.deadline < today && isActive(node);
  return (
    <div className="s foot">
      {rep && (
        <span>
          <Repeat size={12} strokeWidth={1.6} />
          {repeatLabel(rep)}
        </span>
      )}
      {dl && (
        <span className={late ? 'late' : undefined}>
          <Flag size={12} strokeWidth={1.6} />
          {dl}
        </span>
      )}
      {node.links.map((l) => (
        <a key={l.url} href={l.url}>
          <Link2 size={13} strokeWidth={1.6} />
          {l.title || displayUrl(l.url).split('/')[0]}
        </a>
      ))}
      {node.tags.map((t) => (
        <span key={t}>#{t}</span>
      ))}
    </div>
  );
}

/** 卡片里面的东西；拖着的影子、长按浮起来的那张也用它 */
export function CardFace({ row, today, editing = false }: { row: Row; today: string; editing?: boolean }) {
  const { node, progress, fold } = row;
  const p = cardParts(node);
  const done = hasCheck(node) && node.status === 'done';
  // 勾弹一下只在刚打上的时候：滚动时露出来的不弹
  const was = useRef(done).current;
  const Icon = TYPE_ICON[node.type];
  const time = timeText(node);
  const narrow = row.depth >= NARROW;
  return (
    <>
      {p.check && (
        <label className={`ck${done && !was ? ' fresh' : ''}`} htmlFor="tick" role="checkbox" aria-checked={done} aria-label={done ? '取消完成' : '完成'}>
          {done && <Check size={12} strokeWidth={2.6} />}
        </label>
      )}
      {p.icon && (
        <i className="ty">
          <Icon size={17} strokeWidth={1.5} />
        </i>
      )}
      <div className="tx">
        {editing ? (
          <Editor node={node} />
        ) : p.markdown !== null ? (
          <Body src={p.markdown || '未命名'} />
        ) : (
          <div className={`t${p.head ? '' : ' empty'}`}>
            {prioMark(node) && <b className={`prio p${node.priority}`}>{prioMark(node)}</b>}
            {p.head || '未命名'}
          </div>
        )}
        {!editing &&
          p.small.map((line, i) => (
            <div key={i} className="s">
              {line || ' '}
            </div>
          ))}
        {editing ? <NoteEditor node={node} /> : p.note && <div className="s note">{p.note}</div>}
        {p.place && (
          <div className="s place">
            <MapPin size={12} strokeWidth={1.6} />
            {p.place}
          </div>
        )}
        {p.price && <div className="s num">{p.price}</div>}
        {narrow && (time || progress) && <div className="s num">{[time, progress].filter(Boolean).join('  ')}</div>}
        <Foot node={node} today={today} />
      </div>
      {!narrow && time && <span className="m">{time}</span>}
      {!narrow && progress && <span className="m">{progress}</span>}
      {fold !== null && !editing && (
        <button className={`fold${fold ? ' on' : ''}`} aria-label={fold ? `展开 ${fold} 个子项` : '收起子项'}>
          {fold ? `+${fold}` : <ChevronDown size={15} strokeWidth={1.6} />}
        </button>
      )}
    </>
  );
}

export const cardClass = (n: LNode): string => ['card', `t-${n.type}`, hasCheck(n) && n.status === 'done' && 'done', n.color && 'colored'].filter(Boolean).join(' ');
export const cardColor = (n: LNode): React.CSSProperties | undefined => (n.color ? ({ '--c': `var(--c-${n.color})` } as React.CSSProperties) : undefined);

/** 只剩标题那一档的卡片 */
function TitleFace({ node, fold }: { node: LNode; fold: number | null }) {
  return (
    <>
      <span className="one">
        {prioMark(node) && <b className={`prio p${node.priority}`}>{prioMark(node)}</b>}
        {titleText(node) || '未命名'}
      </span>
      {fold ? <span className="m">+{fold}</span> : null}
    </>
  );
}

/** 离开时间轴单独画的一张：按住浮起来的、拖着走的 */
export function CardShape({ id }: { id: string }) {
  const node = useStore((s) => s.nodes[id]);
  const showProgress = useStore((s) => s.showProgress);
  const nodes = useStore((s) => s.nodes);
  const level = useUI(levelOf);
  const today = useToday();
  if (!node) return null;
  const hidden = node.collapsed ? subtree(nodes, id).length - 1 : 0;
  const p = showProgress ? progressOf(nodes, id) : null;
  const row: Row = { id, node, depth: depthOf(nodes, id), parentId: null, progress: p && `${p.done}/${p.total}`, fold: kids(nodes, id).length ? hidden : null, lines: [] };
  return (
    <div className={cardClass(node)} style={cardColor(node)} data-level={level}>
      {level === 'full' ? <CardFace row={row} today={today} /> : <TitleFace node={node} fold={hidden} />}
    </div>
  );
}

export const RowView = memo(function RowView({ row, level, today, lifted, lines = row.lines }: { row: Row; level: Level; today: string; lifted: boolean; lines?: boolean[] }) {
  const { id, node } = row;
  const editing = useStore((s) => s.editingId === id);
  const flash = useStore((s) => s.flashId === id);
  // 菜单开着时这一张正浮在上面，原处空着
  const away = useUI((s) => s.menu?.id === id);
  const cls = [cardClass(node), editing && 'edit', flash && 'flash', away && 'away'].filter(Boolean).join(' ');
  return (
    <div className={`row${lifted ? ' lifted' : ''}`} style={{ '--d': row.depth } as React.CSSProperties} data-id={id} data-flip={`n:${id}`}>
      <Lines lines={lines} />
      <div className={cls} style={cardColor(node)}>
        {level === 'titles' && !editing ? <TitleFace node={node} fold={row.fold} /> : <CardFace row={row} today={today} editing={editing} />}
      </div>
    </div>
  );
});
