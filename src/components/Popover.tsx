import { useEffect, useRef, useState } from 'react';
import { useStore, type View } from '../store/store';
import type { Layout } from '../layout/layout';
import { COLORS, COLOR_LABEL, TYPES, TYPE_LABEL, hasCheck, supports, type LNode, type Priority } from '../model/types';
import { seriesOf } from '../model/recurrence';
import { PRESET_LABEL, presetOf, repeatLabel, ruleFromPreset, type RepeatPreset } from '../lib/recur';
import { shortDate, todayKey, toKey } from '../lib/dates';
import { enterFinishes } from '../lib/enter';
import { priceText } from '../layout/measure';
import { TYPE_ICON } from './icons';
import { CommitInput, HistoryField, LinksField, TagsField } from './fields';

const PRESETS = Object.keys(PRESET_LABEL) as RepeatPreset[];
const PRIORITIES: { v: Priority; label: string }[] = [
  { v: 0, label: '无' },
  { v: 1, label: '!' },
  { v: 2, label: '!!' },
  { v: 3, label: '!!!' },
];
const WIDTH = 360;

function fmt(ts: number | null): string {
  if (!ts) return '';
  const d = new Date(ts);
  return `${shortDate(toKey(d), todayKey())} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

const md = (key: string | null) => (key ? shortDate(key, todayKey()) : '未定');

const num = (s: string): number | null => {
  const v = Number(s.replace(/^[¥￥]/, ''));
  return s.trim() === '' || Number.isNaN(v) ? null : v;
};

/** 颜色：无 + 七彩色 */
export function Swatches({ node, onPick }: { node: LNode; onPick: (c: LNode['color']) => void }) {
  return (
    <div className="swatches" role="radiogroup" aria-label="颜色">
      <button className={`swatch none${node.color === null ? ' on' : ''}`} title="无颜色" aria-label="无颜色" onClick={() => onPick(null)} />
      {COLORS.map((c) => (
        <button
          key={c}
          className={`swatch${node.color === c ? ' on' : ''}`}
          style={{ '--c': `var(--c-${c})` } as React.CSSProperties}
          title={COLOR_LABEL[c]}
          aria-label={COLOR_LABEL[c]}
          onClick={() => onPick(c)}
        />
      ))}
    </div>
  );
}

/** 未定面板里那一行的位置（画布坐标）；面板收起着就是画布右上角 */
function panelRow(id: string): { x: number; y: number; w: number; h: number } | null {
  const root = document.querySelector('.canvas')?.getBoundingClientRect();
  const el = document.querySelector(`.u-row[data-id="${CSS.escape(id)}"]`) ?? document.querySelector('.panel-pill, .panel');
  const r = el?.getBoundingClientRect();
  return root && r ? { x: r.left - root.left, y: r.top - root.top, w: r.width, h: r.height } : null;
}

/** 属性浮层：字段跟着类型变（文字只有通用属性；待办有时刻、重复、优先级、截止；日程有时刻、地点；购物有单价、数量） */
export function Popover({ layout, view, size }: { layout: Layout; view: View; size: { w: number; h: number } }) {
  const id = useStore((s) => s.popoverId);
  const anchor = useStore((s) => s.popoverAnchor);
  const nodes = useStore((s) => s.nodes);
  const node = id ? nodes[id] : undefined;
  const [title, setTitle] = useState('');
  const [height, setHeight] = useState(320);
  const ref = useRef<HTMLDivElement>(null);

  // 换了节点、或者别处改了正文时，同步草稿
  useEffect(() => {
    setTitle(node?.title ?? '');
  }, [id, node?.title]);

  useEffect(() => {
    if (ref.current) setHeight(ref.current.offsetHeight);
  });

  if (!id || !node) return null;
  const box = layout.boxes.get(id);
  const rect =
    anchor ??
    (box
      ? { x: box.x * view.zoom + view.panX, y: box.y * view.zoom + view.panY, w: box.w * view.zoom, h: box.h * view.zoom }
      : node.date === null
        ? panelRow(id)
        : null);
  if (!rect) return null;
  const st = useStore.getState();
  const vw = size.w || 1200;
  const vh = size.h || 800;

  let left = rect.x + rect.w + 12;
  if (left + WIDTH > vw - 8) left = rect.x - WIDTH - 12;
  left = Math.max(8, Math.min(left, vw - WIDTH - 8));
  const top = Math.max(8, Math.min(rect.y - 8, vh - height - 8));

  const commitTitle = () => {
    const t = title.replace(/\s+$/, '');
    if (t !== node.title) st.updateNode(id, { title: t }, '改正文');
  };

  const preset = presetOf(node.repeat);
  const anchorDate = node.date ?? todayKey();
  const series = node.type === 'todo' && (node.repeat || node.seriesId) ? seriesOf(nodes, node) : [];
  const has = (a: Parameters<typeof supports>[1]) => supports(node.type, a);

  return (
    <div
      ref={ref}
      className="popover"
      data-no-canvas
      style={{ left, top, width: WIDTH, maxHeight: vh - 16 }}
      onPointerDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.stopPropagation()}
    >
      <textarea
        className="pop-title"
        rows={1}
        value={title}
        placeholder={node.type === 'text' ? '写点什么，支持 Markdown' : '输入内容'}
        spellCheck={false}
        onChange={(e) => {
          const v = e.target.value;
          setTitle(node.type === 'shopping' ? v.replace(/\n/g, ' ') : node.type === 'event' ? v.split('\n').slice(0, 2).join('\n') : v);
        }}
        onBlur={commitTitle}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
            // 和画布上编辑正文一样：回车保存，Shift + 回车换行
            if (enterFinishes(node.type, e.shiftKey, title)) {
              e.preventDefault();
              (e.target as HTMLTextAreaElement).blur();
            }
          } else if (e.key === 'Escape') {
            e.preventDefault();
            (e.target as HTMLTextAreaElement).blur();
            st.closePopover();
          }
        }}
        ref={(el) => {
          if (el) {
            el.style.height = '0px';
            el.style.height = el.scrollHeight + 'px';
          }
        }}
      />
      <div className="field">
        <label>类型</label>
        <div className="seg">
          {TYPES.map((t) => {
            const Icon = TYPE_ICON[t];
            return (
              <button key={t} className={node.type === t ? 'on' : undefined} onClick={() => st.updateNode(id, { type: t }, '改类型')} title={TYPE_LABEL[t]}>
                <Icon size={14} strokeWidth={1.5} />
                {TYPE_LABEL[t]}
              </button>
            );
          })}
        </div>
      </div>
      <div className="field">
        <label>颜色</label>
        <Swatches node={node} onPick={(c) => st.updateNode(id, { color: c }, '改颜色')} />
      </div>
      <div className="field">
        <label>日期</label>
        <div className="row">
          <input type="date" className={node.date ? undefined : 'blank'} value={node.date ?? ''} onChange={(e) => e.target.value && st.changeDate(id, e.target.value)} />
          {node.date ? (
            <button className="link-btn" onClick={() => st.undate(id)} title="没定哪天，放到右上角的未定面板">
              移到未定
            </button>
          ) : (
            <span className="muted">选了日期就会放到时间轴上</span>
          )}
        </div>
      </div>
      {has('time') && (
        <div className="field">
          <label>时刻</label>
          <div className="row">
            <input type="time" className={node.time ? undefined : 'blank'} value={node.time ?? ''} onChange={(e) => st.updateNode(id, { time: e.target.value || null }, '改时刻')} />
            {node.time ? (
              <button className="link-btn" onClick={() => st.updateNode(id, { time: null }, '清除时刻')}>
                清除
              </button>
            ) : (
              <span className="muted">有时刻会到点提醒</span>
            )}
          </div>
        </div>
      )}
      {has('repeat') && (
        <div className="field">
          <label>重复</label>
          <div className="row">
            <select
              value={preset}
              onChange={(e) => {
                const rule = ruleFromPreset(e.target.value as RepeatPreset, anchorDate, node.repeat?.interval ?? 2);
                st.updateNode(id, { repeat: rule }, rule ? '设置重复' : '取消重复');
              }}
            >
              {PRESETS.map((p) => (
                <option key={p} value={p}>
                  {PRESET_LABEL[p]}
                </option>
              ))}
            </select>
            {preset === 'everyN' && node.repeat && (
              <>
                <input
                  type="number"
                  min={2}
                  max={365}
                  value={node.repeat.interval}
                  onChange={(e) => {
                    const n = Math.max(2, Math.min(365, Number(e.target.value) || 2));
                    st.updateNode(id, { repeat: { ...node.repeat!, interval: n } }, '改重复');
                  }}
                  style={{ width: 64 }}
                />
                <span className="muted">天一次</span>
              </>
            )}
            {node.repeat && preset !== 'everyN' && repeatLabel(node.repeat) !== PRESET_LABEL[preset] && (
              <span className="muted">{repeatLabel(node.repeat)}</span>
            )}
          </div>
        </div>
      )}
      {series.length > 1 && (
        <div className="field top">
          <label>这一串</label>
          <div className="series">
            {series.slice(-8).map((x) => (
              <button
                key={x.id}
                className={`series-item s-${x.status}${x.id === id ? ' current' : ''}`}
                onClick={() => x.id !== id && st.locate(x.id)}
                title={x.status === 'done' ? '完成' : '没完成'}
              >
                <span className="dot" />
                {md(x.date)}
              </button>
            ))}
          </div>
        </div>
      )}
      {has('priority') && (
        <div className="field">
          <label>优先级</label>
          <div className="seg prio-seg">
            {PRIORITIES.map((p) => (
              <button key={p.v} className={node.priority === p.v ? 'on' : undefined} onClick={() => st.updateNode(id, { priority: p.v }, '改优先级')}>
                {p.label}
              </button>
            ))}
          </div>
        </div>
      )}
      {has('deadline') && (
        <div className="field">
          <label>截止</label>
          <div className="row">
            <input type="date" className={node.deadline ? undefined : 'blank'} value={node.deadline ?? ''} onChange={(e) => st.updateNode(id, { deadline: e.target.value || null }, '改截止日期')} />
            {node.deadline && (
              <button className="link-btn" onClick={() => st.updateNode(id, { deadline: null }, '清除截止日期')}>
                清除
              </button>
            )}
          </div>
        </div>
      )}
      {has('location') && (
        <div className="field">
          <label>地点</label>
          <CommitInput value={node.location} placeholder="在哪" onCommit={(v) => st.updateNode(id, { location: v.trim() }, '改地点')} />
        </div>
      )}
      {has('price') && (
        <div className="field top">
          <label>购物</label>
          <div className="grid-2">
            <span className="muted">单价</span>
            <CommitInput type="number" min={0} step={0.01} value={node.price === null ? '' : String(node.price)} onCommit={(v) => st.updateNode(id, { price: num(v) }, '改单价')} />
            <span className="muted">数量</span>
            <CommitInput type="number" min={0} value={node.qty === null ? '' : String(node.qty)} onCommit={(v) => st.updateNode(id, { qty: num(v) }, '改数量')} />
            {priceText(node) && (
              <>
                <span className="muted">合计</span>
                <span className="mono">{priceText(node)}</span>
              </>
            )}
          </div>
        </div>
      )}
      <div className="field">
        <label>标签</label>
        <TagsField node={node} />
      </div>
      <div className="field top">
        <label>链接</label>
        <LinksField node={node} />
      </div>
      <div className="field top">
        <label>历史</label>
        <HistoryField node={node} />
      </div>

      <div className="pop-foot">
        <span>
          创建于 {fmt(node.createdAt)}
          {hasCheck(node) && node.completedAt && node.status === 'done' ? ` · 完成于 ${fmt(node.completedAt)}` : ''}
        </span>
        <button className="link-btn danger" onClick={() => st.deleteNodes([id])}>
          删除
        </button>
      </div>
    </div>
  );
}
