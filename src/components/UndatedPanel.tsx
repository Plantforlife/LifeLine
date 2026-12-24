// 「未定」：还没定哪天的事。三种样子：收起来是一颗胶囊；一列清单；放大成小时间轴（UndatedBoard.tsx），
// 按大概什么时候分成几栏，点法、拖法、键盘都和大时间轴一样。靠在画布的哪个角、哪条边，设置里选，拖标题条也能换。

import { memo, useLayoutEffect, useRef, useState } from 'react';
import { Check, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Flag, Inbox, MapPin, Maximize2, Minimize2, NotebookPen } from 'lucide-react';
import { useStore } from '../store/store';
import type { LNode } from '../model/types';
import { hasCheck, titleText } from '../model/types';
import { undatedRoots } from '../model/actions';
import { kids } from '../model/tree';
import { WHENS, whenOf } from '../model/when';
import { EDIT_HINT } from '../layout/constants';
import { cardParts, deadlineText, prioMark, timeText } from '../layout/measure';
import { refs } from '../store/refs';
import { useDocking } from '../hooks/useDocking';
import { useTips } from '../hooks/useKey';
import { dockOrigin, dockX, dockY, type Dock } from '../lib/dock';
import { EASE, reduced } from '../lib/motion';
import { turn } from '../lib/turn';
import { Rows } from './Rows';
import { SelectionBar } from './SelectionBar';

interface Row {
  node: LNode;
  depth: number;
}

/** 清单里标题下面的一行小字：填过什么就露什么 */
function Extra({ node }: { node: LNode }) {
  const { place, price, tags } = cardParts(node);
  const [time, by] = [timeText(node), deadlineText(node)];
  if (!time && !by && !place && !price && !tags && !node.note) return null;
  return (
    <span className="u-extra">
      {node.note && <NotebookPen size={12} strokeWidth={1.5} aria-label="有备注" />}
      {time && <span>{time}</span>}
      {by && (
        <span>
          <Flag size={12} strokeWidth={1.5} />
          {by}
        </span>
      )}
      {place && (
        <span>
          <MapPin size={12} strokeWidth={1.5} />
          {place}
        </span>
      )}
      {price && <span>{price}</span>}
      {tags && <span>{tags}</span>}
    </span>
  );
}

/** 小时间轴没靠着的那几边、那几个角：像窗口一样拖着改大小，双击回到原来跟着窗口走的大小 */
function Grips({ at }: { at: Dock }) {
  const [ax, ay] = [dockX(at), dockY(at)];
  const xs = (['left', 'right'] as const).filter((_, i) => ax !== i);
  const ys = (['top', 'bottom'] as const).filter((_, i) => ay !== i);
  const grip = (x: (typeof xs)[number] | null, y: (typeof ys)[number] | null) => (
    <div
      key={`${x}${y}`}
      className="panel-grip"
      data-side={[x, y].filter(Boolean).join(' ')}
      data-no-canvas
      onPointerDown={(e) => {
        const panel = e.currentTarget.parentElement;
        if (e.button !== 0 || !panel) return;
        e.stopPropagation();
        const el = e.currentTarget;
        const st = useStore.getState();
        const [sx, sy, w, h, was] = [e.clientX, e.clientY, panel.offsetWidth, panel.offsetHeight, st.panelSize];
        // 居中的两边一起长，边才跟着鼠标走
        const [kx, ky] = [(x === 'left' ? -1 : 1) * (ax === 0.5 ? 2 : 1), (y === 'top' ? -1 : 1) * (ay === 0.5 ? 2 : 1)];
        // 没拖到的那一边照旧（高度平时跟着内容走）
        const move = (m: PointerEvent) =>
          useStore.setState({
            panelSize: {
              w: x ? Math.round(Math.max(360, w + kx * (m.clientX - sx))) : (was?.w ?? null),
              h: y ? Math.round(Math.max(200, h + ky * (m.clientY - sy))) : (was?.h ?? null),
            },
          });
        const up = () => {
          el.removeEventListener('pointermove', move);
          // 拖过头的按实际能有多大记
          const now = useStore.getState().panelSize;
          if (now) st.setPanelSize({ w: now.w && panel.offsetWidth, h: now.h && panel.offsetHeight });
        };
        el.setPointerCapture(e.pointerId);
        el.addEventListener('pointermove', move);
        el.addEventListener('lostpointercapture', up, { once: true });
      }}
      onDoubleClick={() => useStore.getState().setPanelSize(null)}
    />
  );
  return [...xs.map((x) => grip(x, null)), ...ys.map((y) => grip(null, y)), ...xs.flatMap((x) => ys.map((y) => grip(x, y)))];
}

/** 往哪边收：靠着哪边就指着哪边 */
const shutIcon = (at: Dock) => (dockY(at) === 0 ? ChevronUp : dockY(at) === 1 ? ChevronDown : dockX(at) === 0 ? ChevronLeft : ChevronRight);

/** 画布滚动、缩放时每一帧都会问一遍要不要重画，用 memo 挡住 */
export const UndatedPanel = memo(function UndatedPanel({
  origin,
  hits,
  dropping,
  liftedId,
  list,
  board,
  bar,
}: {
  origin: () => DOMRect | null;
  /** 搜索时匹配的节点：没匹配的变淡 */
  hits?: Set<string> | null;
  dropping?: boolean;
  liftedId?: string | null;
  /** 只能是清单（逾期画布里） */
  list: boolean;
  /** 放大了：里面画的小时间轴 */
  board: React.ReactNode;
  /** 多选条放在标题栏里 */
  bar: boolean;
}) {
  const nodes = useStore((s) => s.nodes);
  const collapsed = useStore((s) => s.panelCollapsed);
  const size = useStore((s) => s.panelSize);
  const at = useStore((s) => s.dock);
  const selection = useStore((s) => s.selection);
  const peek = useStore((s) => s.searchPeek);
  const flashId = useStore((s) => s.flashId);
  const [text, setText] = useState('');
  const tip = useTips();
  // 点按钮、按快捷键开合：turn.ts 管。别的时候自己打开的（在上面新建一条、定位过去）：从靠着的那头长出来
  const shape = collapsed ? 'pill' : board ? 'big' : 'list';
  const box = useRef<HTMLElement>(null);
  const { ghost, grab } = useDocking(box, at, shape);
  const last = useRef(shape);
  useLayoutEffect(() => {
    if (last.current === shape) return;
    last.current = shape;
    if (document.documentElement.dataset.turn || reduced()) return;
    const transformOrigin = dockOrigin(useStore.getState().dock);
    box.current?.animate([{ opacity: 0, scale: 0.96, transformOrigin }, { opacity: 1, scale: 1, transformOrigin }], { duration: 260, easing: EASE });
  }, [shape]);
  const st = useStore.getState();

  const roots = undatedRoots(nodes);
  const rows: Row[] = [];
  const walk = (n: LNode, depth: number) => {
    rows.push({ node: n, depth });
    if (!n.collapsed) for (const k of kids(nodes, n.id)) walk(k, depth + 1);
  };
  roots.forEach((n) => walk(n, 0));
  // 数量：没勾的待办、购物，加上所有文字、日程（它们没有完成这回事）
  const active = rows.filter((r) => !hasCheck(r.node) || r.node.status !== 'done').length;
  // 分过栏的才在清单里标出是哪一栏
  const sorted = roots.some((n) => whenOf(n) > 0);
  const heading = (i: number) => {
    const { node, depth } = rows[i];
    if (!sorted || depth) return null;
    const before = rows.slice(0, i).reverse().find((r) => !r.depth);
    return before && whenOf(before.node) === whenOf(node) ? null : WHENS[whenOf(node)].label;
  };

  const anchorOf = (el: HTMLElement) => {
    const o = origin();
    const r = el.getBoundingClientRect();
    return o ? { x: r.left - o.left, y: r.top - o.top, w: r.width, h: r.height } : null;
  };

  // 拖着的时候：松手会落在哪一块
  const spot = ghost && <div className="dock-spot" style={{ width: ghost.w, height: ghost.h, translate: `${ghost.x}px ${ghost.y}px` }} />;

  if (collapsed) {
    return (
      <>
        {spot}
        <button
          ref={box as React.RefObject<HTMLButtonElement>}
          className={`docked panel-pill${dropping ? ' dropping' : ''}`}
          data-dock={at}
          data-no-canvas
          onPointerDown={grab}
          onClick={() => turn('panel', () => st.setPanelCollapsed(false))}
          title={tip('loose', '展开未定')}
        >
          <Inbox size={16} strokeWidth={1.5} />
          未定
          {active > 0 && <span className="count">{active}</span>}
        </button>
      </>
    );
  }

  const Shut = shutIcon(at);
  const head = (
    <header className="panel-head" data-no-canvas onPointerDown={grab}>
      <Inbox size={16} strokeWidth={1.5} />
      <span className="panel-title">未定</span>
      {active > 0 && <span className="count">{active}</span>}
      <span className="gap" />
      {bar && <SelectionBar inHead />}
      {!list && (
        <button className="icon-btn" onClick={() => turn('panel', () => st.setPanelBig(!board))} title={board ? '缩小成清单' : tip('loose', '放大成小时间轴')} aria-label={board ? '缩小成清单' : '放大成小时间轴'}>
          {board ? <Minimize2 size={16} strokeWidth={1.5} /> : <Maximize2 size={16} strokeWidth={1.5} />}
        </button>
      )}
      <button className="icon-btn" onClick={() => turn('panel', () => st.setPanelCollapsed(true))} title={board ? tip('loose', '收起') : '收起'} aria-label="收起未定面板">
        <Shut size={16} strokeWidth={1.5} />
      </button>
    </header>
  );

  if (board) {
    return (
      <>
        {spot}
        <aside
          ref={box}
          className="docked panel big"
          data-dock={at}
          data-no-canvas
          aria-label="未定"
          style={size ? { ...(size.w && { width: size.w }), ...(size.h && { height: size.h, maxHeight: 'calc(100% - 32px)' }) } : undefined}
        >
          {head}
          {board}
          <Grips at={at} />
        </aside>
      </>
    );
  }

  return (
    <>
      {spot}
      <aside
        ref={box}
        className={`docked panel${dropping ? ' dropping' : ''}`}
        data-dock={at}
        data-no-canvas
        aria-label="未定"
        onPointerDown={(e) => e.stopPropagation()}
        onDoubleClick={(e) => e.stopPropagation()}
      >
        {head}
        <Rows className="panel-list">
          {rows.length === 0 && <div className="panel-empty">没定哪天的事放这里</div>}
          {rows.map(({ node, depth }, i) => (
            <div key={node.id}>
              {heading(i) && <div className="u-when">{heading(i)}</div>}
              <div
                data-id={node.id}
                className={[
                  'u-row',
                  `s-${hasCheck(node) ? node.status : 'todo'}`,
                  selection.includes(node.id) && 'selected',
                  liftedId === node.id && 'lifted',
                  hits && !hits.has(node.id) && 'dimmed',
                  peek === node.id && 'peek',
                  flashId === node.id && 'flash',
                ]
                  .filter(Boolean)
                  .join(' ')}
                style={{ paddingLeft: 8 + depth * 16 }}
                // 按住拖到时间轴上就是排到那一天（点一下还是打开属性）
                onPointerDown={(e) => {
                  if (e.button === 0 && !(e.target as HTMLElement).closest('.check, button')) refs.startPanelDrag?.(node.id, e.clientX, e.clientY);
                }}
                onClick={(e) => st.openPopover(node.id, anchorOf(e.currentTarget))}
                onContextMenu={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  const o = origin();
                  st.select([node.id]);
                  if (o) st.openMenu({ x: e.clientX - o.left, y: e.clientY - o.top, nodeId: node.id, world: { x: 0, y: 0 } });
                }}
              >
                {hasCheck(node) ? (
                  <span
                    className="check"
                    role="checkbox"
                    aria-checked={node.status === 'done'}
                    onClick={(e) => {
                      e.stopPropagation();
                      st.toggleDone([node.id]);
                    }}
                  >
                    {node.status === 'done' && <Check size={11} strokeWidth={3} />}
                  </span>
                ) : (
                  <span className="u-dot" style={node.color ? { background: `var(--c-${node.color})` } : undefined} />
                )}
                <span className="u-title">
                  {prioMark(node) && <span className={`prio p${node.priority}`}>{prioMark(node)}</span>}
                  {titleText(node) || '未命名'}
                  <Extra node={node} />
                </span>
                {kids(nodes, node.id).length > 0 && (
                  <button
                    className="icon-btn small"
                    aria-label={node.collapsed ? '展开子项' : '折叠子项'}
                    onClick={(e) => {
                      e.stopPropagation();
                      st.setCollapsed(node.id, !node.collapsed);
                    }}
                  >
                    {node.collapsed ? <ChevronDown size={14} strokeWidth={1.5} /> : <ChevronUp size={14} strokeWidth={1.5} />}
                  </button>
                )}
              </div>
            </div>
          ))}
        </Rows>
        <input
          className="panel-input"
          value={text}
          placeholder={EDIT_HINT}
          spellCheck={false}
          onChange={(e) => setText(e.target.value)}
          onBlur={() => {
            if (!text.trim()) return;
            st.addUndated(text);
            setText('');
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
              e.preventDefault();
              st.addUndated(text);
              setText('');
            } else if (e.key === 'Escape') {
              (e.target as HTMLInputElement).blur();
            }
          }}
        />
      </aside>
    </>
  );
});
