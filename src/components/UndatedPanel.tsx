import { memo, useState } from 'react';
import { Check, ChevronDown, ChevronUp, Inbox } from 'lucide-react';
import { useStore } from '../store/store';
import type { LNode } from '../model/types';
import { firstLine, hasCheck } from '../model/types';
import { undatedRoots } from '../model/actions';
import { kids } from '../model/tree';
import { refs } from '../store/refs';

interface Row {
  node: LNode;
  depth: number;
}

/** 右上角常驻的「未定」面板：没定哪天的事，大纲列表。画布滚动、缩放时每一帧都会问一遍要不要重画，用 memo 挡住 */
export const UndatedPanel = memo(function UndatedPanel({
  origin,
  hits,
  dropping,
  liftedId,
}: {
  origin: () => DOMRect | null;
  /** 搜索时匹配的节点：没匹配的变淡 */
  hits?: Set<string> | null;
  dropping?: boolean;
  liftedId?: string | null;
}) {
  const nodes = useStore((s) => s.nodes);
  const collapsed = useStore((s) => s.panelCollapsed);
  const selection = useStore((s) => s.selection);
  const peek = useStore((s) => s.searchPeek);
  const flashId = useStore((s) => s.flashId);
  const [text, setText] = useState('');
  const st = useStore.getState();

  const rows: Row[] = [];
  const walk = (n: LNode, depth: number) => {
    rows.push({ node: n, depth });
    if (!n.collapsed) for (const k of kids(nodes, n.id)) walk(k, depth + 1);
  };
  undatedRoots(nodes).forEach((n) => walk(n, 0));
  // 数量：没勾的待办、购物，加上所有文字、日程（它们没有完成这回事）
  const active = rows.filter((r) => !hasCheck(r.node) || r.node.status !== 'done').length;

  const anchorOf = (el: HTMLElement) => {
    const o = origin();
    const r = el.getBoundingClientRect();
    return o ? { x: r.left - o.left, y: r.top - o.top, w: r.width, h: r.height } : null;
  };

  if (collapsed) {
    return (
      <button className={`panel-pill${dropping ? ' dropping' : ''}`} data-no-canvas onClick={() => st.setPanelCollapsed(false)} title="展开未定面板">
        <Inbox size={16} strokeWidth={1.5} />
        未定
        {active > 0 && <span className="count">{active}</span>}
      </button>
    );
  }

  return (
    <aside
      className={`panel${dropping ? ' dropping' : ''}`}
      data-no-canvas
      aria-label="未定"
      onPointerDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
    >
      <header className="panel-head">
        <Inbox size={16} strokeWidth={1.5} />
        <span className="panel-title">未定</span>
        {active > 0 && <span className="count">{active}</span>}
        <button className="icon-btn" onClick={() => st.setPanelCollapsed(true)} title="收起" aria-label="收起未定面板">
          <ChevronUp size={16} strokeWidth={1.5} />
        </button>
      </header>
      <div className="panel-list">
        {rows.length === 0 && <div className="panel-empty">没定哪天的事放这里</div>}
        {rows.map(({ node, depth }) => (
          <div
            key={node.id}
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
            <span className="u-title">{firstLine(node.title) || '未命名'}</span>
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
        ))}
      </div>
      <input
        className="panel-input"
        value={text}
        placeholder="添加未定事项"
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
  );
});
