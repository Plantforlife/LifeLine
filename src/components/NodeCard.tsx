import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { Check, Flag, Link2, MapPin, Minus, Repeat } from 'lucide-react';
import type { LNode, NodeType } from '../model/types';
import { hasCheck, isActive, titleText } from '../model/types';
import { EDIT_HINT, NOTE_HINT, PLACEHOLDER_TITLE } from '../layout/constants';
import { META_ICON, cardParts, deadlineText, metaBelow, metaIcons, prioMark, timeText } from '../layout/measure';
import { displayUrl, renderMarkdown } from '../lib/markdown';
import { enterDoes } from '../lib/enter';
import { comboOf, commandAt, keysOf, midWord } from '../lib/keys';
import { useTips } from '../hooks/useKey';
import { useStore } from '../store/store';
import { TYPE_ICON } from './icons';

interface Props {
  node: LNode;
  /** 位置和宽度（世界坐标）；拆成数字传，排版重算时位置没变的卡片就不用重新渲染 */
  x: number;
  y: number;
  w: number;
  today: string;
  selected: boolean;
  editing: boolean;
  progress: string | null;
  /** 标题前的父节点路径（逾期画布用） */
  crumb: string | null;
  /** 按住 Ctrl / Shift 时鼠标下的节点 */
  modTarget: boolean;
  /** 正在被拖走 */
  lifted: boolean;
  /** 有子项时：收起着藏了几个，展开着是 0；没有子项（或者不能折叠）是 null */
  fold?: number | null;
  /** 在主干上方：子项往上长，折叠钮在卡片顶边 */
  up?: boolean;
  /** Ctrl + 左键拖出新子项时，新子项要挂在它下面（描边标出来） */
  dropParent?: boolean;
  /** 搜索时：没匹配的变淡；方向键停在的那一条描一圈；刚定位到的闪一下 */
  dimmed?: boolean;
  peek?: boolean;
  flash?: boolean;
  /** 中等缩放：只剩一行标题 */
  compact?: boolean;
  observe: (el: HTMLElement) => () => void;
}

/** 左键按在勾选圈、折叠钮上：不当成按住卡片（右键照样是菜单） */
const stop = (e: React.PointerEvent) => e.button === 0 && e.stopPropagation();

/** 折叠钮：在折线从父节点长出来的地方。展开着时鼠标移到卡片上才出现；收起时一直在，写着藏了几个 */
function Fold({ id, n, up }: { id: string; n: number; up: boolean }) {
  const folded = n > 0;
  const label = folded ? `展开 ${n} 个子项` : '折叠子项';
  const tip = useTips();
  return (
    <span
      className={`fold${folded ? ' on' : ''}${up ? ' up' : ''}`}
      role="button"
      aria-label={label}
      title={tip(folded ? 'unfold' : 'fold', label)}
      onPointerDown={stop}
      onDoubleClick={(e) => e.stopPropagation()}
      onClick={() => useStore.getState().setCollapsed(id, !folded)}
    >
      {folded ? `+${n}` : <Minus size={10} strokeWidth={2} />}
    </span>
  );
}

/** 编辑框里按 ` 时记下光标在哪个框、什么位置：快填面板里再按一次 ` 就在这里插入一个真正的反引号 */
export const caret: { pos: number; note: boolean } = { pos: -1, note: false };

/** 正在改的这张卡片上的两个输入框：正文、备注 */
export const editorOf = (id: string, note = false) => document.querySelector<HTMLTextAreaElement>(`textarea[data-${note ? 'note' : 'editor'}="${CSS.escape(id)}"]`);

function putCaret(el: HTMLTextAreaElement | null) {
  el?.focus();
  el?.setSelectionRange(el.value.length, el.value.length);
}

/** 这几件事边写边按也行，认的是现在的键 */
const WHILE_WRITING = ['next', 'child', 'indent', 'outdent', 'note', 'attrs'] as const;
function ownKey(e: KeyboardEvent): (typeof WHILE_WRITING)[number] | null {
  const combo = comboOf(e);
  const id = combo && midWord(combo) ? commandAt(useStore.getState().keys, combo, true) : null;
  return WHILE_WRITING.find((k) => k === id) ?? null;
}

/** 正文、备注都用它：键是一样的，只有 Shift + 回车、上下键、退格不同 */
function CardInput({ id, type, note = false }: { id: string; type: NodeType; note?: boolean }) {
  const text = useStore((s) => (note ? (s.editNote ?? '') : s.editText));
  /** 填属性用的还是 `：写字时按它就打开快填。换成别的键了，` 就是打一个 ` */
  const tick = useStore((s) => keysOf(s.keys, 'attrs').includes('`'));
  const ref = useRef<HTMLTextAreaElement>(null);
  const lastCode = useRef('');

  useEffect(() => {
    const st = useStore.getState();
    // 快填面板开着（比如改了日期，卡片换到别的日子又出现）时不抢面板的焦点
    if (st.quickId === id && document.activeElement?.closest('.attrs')) return;
    // 改已有的内容时光标放到最后
    if (st.noteFirst === note) putCaret(ref.current);
    if (st.noteFirst && note) useStore.setState({ noteFirst: false });
  }, [id, note]);

  // 高度跟着内容走；卡片变宽变窄时折行会变，也要重新量
  const fit = () => {
    const el = ref.current;
    if (!el) return;
    el.style.height = '0px';
    el.style.height = el.scrollHeight + 'px';
  };
  useLayoutEffect(fit, [text]);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let w = el.clientWidth;
    const ro = new ResizeObserver(() => {
      if (el.clientWidth === w) return;
      w = el.clientWidth;
      fit();
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const openQuick = () => {
    caret.pos = ref.current?.selectionStart ?? -1;
    caret.note = note;
    useStore.getState().openQuick(id);
  };
  const toNote = () => {
    if (useStore.getState().editNote === null) useStore.getState().openNote();
    else putCaret(editorOf(id, true));
  };

  return (
    <textarea
      ref={ref}
      className={note ? 'note-edit' : 'title-input'}
      {...(note ? { 'data-note': id } : { 'data-editor': id })}
      value={text}
      rows={1}
      placeholder={note ? NOTE_HINT : EDIT_HINT}
      spellCheck={false}
      onChange={(e) => {
        let v = e.target.value;
        // 中文输入法下按 ` 会直接打出「·」：认出来就当成打开快填
        if (tick && lastCode.current === 'Backquote' && v.length === text.length + 1) {
          const at = e.target.selectionStart - 1;
          if (v[at] === '`' || v[at] === '·') {
            lastCode.current = '';
            openQuick();
            return;
          }
        }
        const st = useStore.getState();
        if (note) return st.setEditNote(v);
        if (type === 'shopping') v = v.replace(/\n/g, ' ');
        if (type === 'event') v = v.split('\n').slice(0, 2).join('\n');
        st.setEditText(v);
      }}
      onKeyDown={(e) => {
        e.stopPropagation();
        lastCode.current = e.code;
        if (e.nativeEvent.isComposing) return;
        const st = useStore.getState();
        const el = e.currentTarget;
        // 只有一行（没折行、没换行）时，上下键在正文、备注之间走
        const single = el.scrollHeight < parseFloat(getComputedStyle(el).lineHeight) * 1.6;
        const at = el.selectionStart === el.selectionEnd ? el.selectionStart : -1;
        const inQuick = e.key === 'Tab' && st.quickId === id;
        const own = inQuick ? null : ownKey(e.nativeEvent);
        if (own) {
          e.preventDefault();
          if (e.repeat) return;
          // 先存好这一条，再接着新建：手不用离开键盘
          if (own === 'next') st.createSibling(id);
          else if (own === 'child') st.createChild(id);
          else if (own === 'indent') st.indent(id);
          else if (own === 'outdent') st.outdent(id);
          else if (own === 'attrs') openQuick();
          else toNote();
        } else if (tick && e.code === 'Backquote' && !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey) {
          e.preventDefault();
          openQuick();
        } else if (e.key === 'Enter') {
          const does = note && e.shiftKey ? 'newline' : enterDoes(type, e.shiftKey);
          if (e.repeat && !e.shiftKey) {
            // 按住不放：别反复保存又打开
            e.preventDefault();
          } else if (does === 'note') {
            e.preventDefault();
            toNote();
          } else if (does === 'save') {
            e.preventDefault();
            st.closeQuick();
            st.commitEdit();
          }
        } else if (e.key === 'Escape') {
          // 不按回车也保存：Esc 一样是结束编辑
          e.preventDefault();
          st.closeQuick();
          st.commitEdit();
        } else if (e.key === 'Tab') {
          // 快填开着：进快填面板。没开、缩进也换成了别的键：别让它跳到顶栏的按钮上
          e.preventDefault();
          if (inQuick) document.querySelector<HTMLElement>('.attrs:not([data-out]) [data-field]')?.focus();
        } else if (!note && e.key === 'ArrowDown' && st.editNote !== null && at >= 0 && (single || at === text.length)) {
          e.preventDefault();
          toNote();
        } else if (note && ((e.key === 'ArrowUp' && at >= 0 && (single || at === 0)) || (e.key === 'Backspace' && !text))) {
          // 空着的备注再按退格：收掉这一行
          e.preventDefault();
          putCaret(editorOf(id));
          st.closeNote();
        }
      }}
      onBlur={(e) => {
        // 焦点去了快填面板、这张卡片上的另一个框：还在编辑
        const to = e.relatedTarget as HTMLElement | null;
        if (to?.closest('.attrs') || to?.dataset.editor === id || to?.dataset.note === id) return;
        // 只收自己的：接着新建下一条时，这时在编辑的已经是新的那个了
        const st = useStore.getState();
        if (st.quickId === id) st.closeQuick();
        if (st.editingId === id) st.commitEdit();
      }}
    />
  );
}

function NoteEditor({ id, type }: { id: string; type: NodeType }) {
  const open = useStore((s) => s.editingId === id && s.editNote !== null);
  return open ? <CardInput id={id} type={type} note /> : null;
}

function Meta({ node, today, progress, className }: { node: LNode; today: string; progress: string | null; className: string }) {
  const icons = metaIcons(node);
  const dl = deadlineText(node);
  const late = !!node.deadline && node.deadline < today && isActive(node);
  const time = timeText(node);
  if (!icons.link && !icons.repeat && !dl && !time && !progress) return null;
  return (
    <span className={className}>
      {icons.link && (
        // 点一下打开（由画布处理：一个链接直接打开，好几个先列出来）
        <span className="card-link" data-links role="button" title={node.links.length > 1 ? `${node.links.length} 个链接` : `打开 ${displayUrl(node.links[0].url)}`}>
          <Link2 size={META_ICON} strokeWidth={1.5} />
        </span>
      )}
      {icons.repeat && <Repeat size={META_ICON} strokeWidth={1.5} aria-label="重复" />}
      {dl && (
        <span className={`deadline${late ? ' late' : ''}`} title={late ? '已经过了截止日期' : '截止日期'}>
          <Flag size={12} strokeWidth={1.5} />
          {dl}
        </span>
      )}
      {time && <span>{time}</span>}
      {progress && <span>{progress}</span>}
    </span>
  );
}

/** 文字类型的正文：Markdown；点里面的链接用浏览器打开（由画布处理：按下时指针被画布抓住，这里收不到鼠标的点击） */
function MarkdownBody({ src, crumb }: { src: string; crumb: string | null }) {
  const html = useMemo(() => renderMarkdown(src || PLACEHOLDER_TITLE), [src]);
  return (
    <>
      {crumb && <div className="crumb small">{crumb}</div>}
      <div
        className={`card-md${src ? '' : ' empty'}`}
        onClick={(e) => (e.target as HTMLElement).closest('a') && e.preventDefault()}
        dangerouslySetInnerHTML={{ __html: html }}
      />
    </>
  );
}

/** 卡片里的完整内容。只有内容变了才重新画：位置、宽度、选中、缩放档位变了都不用 */
const CardBody = memo(function CardBody({ node, today, progress, crumb, editing }: { node: LNode; today: string; progress: string | null; crumb: string | null; editing: boolean }) {
  const done = hasCheck(node) && node.status === 'done';
  // 勾弹一下只在刚打上的时候：一画出来就是完成的不弹（滚动、缩放时满屏的勾一起弹很乱）
  const wasDone = useRef(done).current;
  const p = cardParts(node);
  const below = metaBelow(node, progress, crumb ?? undefined);
  const TypeIcon = TYPE_ICON[node.type];
  // 标题右边的小图标和小字、下面的地点、价格：编辑正文时也留着，卡片不会一缩一涨，填属性时看得见变化
  const meta = !below && <Meta node={node} today={today} progress={progress} className="meta" />;
  const attrs = (
    <>
      {p.place && (
        <div className="small place">
          <MapPin size={12} strokeWidth={1.5} />
          {p.place}
        </div>
      )}
      {p.price && <div className="small price">{p.price}</div>}
      {below && <Meta node={node} today={today} progress={progress} className="meta below" />}
    </>
  );
  const note = p.note && <div className="small note">{p.note}</div>;
  return (
    <div className="whole">
      {hasCheck(node) && (
        <span
          className={`check${done && !wasDone ? ' pop' : ''}`}
          role="checkbox"
          aria-checked={done}
          title={done ? '取消完成' : '完成'}
          onPointerDown={stop}
          onDoubleClick={(e) => e.stopPropagation()}
          onClick={() => useStore.getState().toggleDone([node.id])}
        >
          {done && <Check size={11} strokeWidth={3} />}
        </span>
      )}
      {p.icon && <TypeIcon className="type" size={16} strokeWidth={1.5} />}
      <div className="body">
        {editing ? (
          <>
            <div className="head-row">
              {prioMark(node) && <span className={`prio p${node.priority}`}>{prioMark(node)}</span>}
              <CardInput id={node.id} type={node.type} />
              {p.markdown === null && meta}
            </div>
            <NoteEditor id={node.id} type={node.type} />
            {p.markdown === null && attrs}
          </>
        ) : p.markdown !== null ? (
          <>
            <MarkdownBody src={p.markdown} crumb={crumb} />
            {note}
          </>
        ) : (
          <>
            <div className="head-row">
              <span className={`title${p.head ? '' : ' empty'}`}>
                {prioMark(node) && <span className={`prio p${node.priority}`}>{prioMark(node)}</span>}
                {crumb && <span className="crumb">{crumb}</span>}
                {p.head || PLACEHOLDER_TITLE}
              </span>
              {meta}
            </div>
            {p.small.map((line, i) => (
              <div key={i} className="small">
                {line || ' '}
              </div>
            ))}
            {note}
            {attrs}
          </>
        )}
        {(p.tags || (p.markdown !== null && (progress || node.links.length > 0))) && (
          <div className="small foot">
            {p.tags && <span className="tags">{p.tags}</span>}
            {p.markdown !== null && <Meta node={node} today={today} progress={progress} className="meta" />}
          </div>
        )}
      </div>
    </div>
  );
});

export const NodeCard = memo(function NodeCard({
  node,
  x,
  y,
  w,
  today,
  selected,
  editing,
  progress,
  crumb,
  modTarget,
  lifted,
  fold = null,
  up = false,
  dropParent,
  dimmed,
  peek,
  flash,
  compact,
  observe,
}: Props) {
  const refCb = useCallback((el: HTMLDivElement | null) => (el ? observe(el) : undefined), [observe]);
  const done = hasCheck(node) && node.status === 'done';
  // 缩小到只剩标题：完整内容不拆掉，只是藏起来，放大回来时不用重新建（几十张卡片一起重建会顿一下）。
  // 一上来就只剩标题的（从概览放大回来）先不建，等真要用了再建
  const brief = !!compact && !editing;
  const opened = useRef(!brief);
  if (!brief) opened.current = true;
  const color = node.color ? ({ '--c': `var(--c-${node.color})` } as React.CSSProperties) : null;
  // 位置写进 CSS 变量：移动时 transform 能平滑过渡，淡入淡出的缩放也能在原位做
  const pos = { '--x': `${x}px`, '--y': `${y}px`, width: w, ...color } as React.CSSProperties;
  const cls = [
    'node',
    `t-${node.type}`,
    brief && 'compact',
    done && 's-done',
    node.color && 'colored',
    selected && 'selected',
    lifted && 'lifted',
    dropParent && 'drop-parent',
    dimmed && 'dimmed',
    peek && 'peek',
    flash && 'flash',
    editing && 'editing',
    modTarget && !brief && 'mod-target',
  ]
    .filter(Boolean)
    .join(' ');
  return (
    <div className={cls} data-node-id={node.id} style={pos} ref={refCb} title={brief ? node.title : undefined}>
      {brief && (
        <span className="title">
          {node.type === 'todo' && node.priority > 0 && <span className={`prio p${node.priority}`}>{'!'.repeat(node.priority)} </span>}
          {crumb && <span className="crumb">{crumb}</span>}
          {titleText(node) || PLACEHOLDER_TITLE}
        </span>
      )}
      {opened.current && <CardBody node={node} today={today} progress={progress} crumb={crumb} editing={editing} />}
      {fold !== null && <Fold id={node.id} n={fold} up={up} />}
    </div>
  );
});
