// 属性面板，两种用法：
// - 快填：编辑正文时按 `，在卡片下面弹出这个节点能填的属性；回车完成整个编辑，Esc 回到正文，再按一次 ` 打一个真正的反引号。
// - 批量编辑：选中好几个节点按 `（或菜单「批量编辑属性…」），一次改所有选中的；只改你动过的属性，别的保持各自原样。
// 两种用法的按键一样：Tab / Shift+Tab 或 ↑ ↓ 在属性之间走，← → 换选项，直接打字填写（日期认「明天」「周五」「12-15」「+3」这类简写）。

import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Ellipsis, X } from 'lucide-react';
import { useStore, type View } from '../store/store';
import type { Layout } from '../layout/layout';
import {
  COLORS,
  COLOR_LABEL,
  TYPES,
  TYPE_LABEL,
  supports,
  type AttrKey,
  type ColorKey,
  type LNode,
  type NodeType,
  type Priority,
} from '../model/types';
import { PRESET_LABEL, presetOf, ruleFromPreset, type RepeatPreset } from '../lib/recur';
import { dateHint, parseDate, parseInterval, parseNumber, parseTags, parseTime } from '../lib/parse';
import { displayUrl, normalizeUrl } from '../lib/markdown';
import { shortDate, todayKey } from '../lib/dates';
import { repo } from '../persist/repo';
import { TYPE_ICON } from './icons';
import { caret } from './NodeCard';

type FieldKey = 'type' | 'date' | 'time' | 'repeat' | 'interval' | 'priority' | 'deadline' | 'location' | 'price' | 'qty' | 'color' | 'tags' | 'link';
type TextKey = 'date' | 'time' | 'interval' | 'deadline' | 'location' | 'price' | 'qty' | 'tags' | 'link';

const LABEL: Record<FieldKey, string> = {
  type: '类型',
  date: '日期',
  time: '时刻',
  repeat: '重复',
  interval: '每隔',
  priority: '优先级',
  deadline: '截止',
  location: '地点',
  price: '单价',
  qty: '数量',
  color: '颜色',
  tags: '标签',
  link: '链接',
};

const PLACEHOLDER: Record<TextKey, string> = {
  date: '明天、周五、12-15、+3',
  time: '9:30、下午3点',
  interval: '几天，2 到 365',
  deadline: '同日期的写法，空着就是没有',
  location: '在哪',
  price: '元',
  qty: '个数',
  tags: '空格分开',
  link: '粘贴网址',
};

/** 哪些属性只有部分类型有 */
const ATTR_OF: Partial<Record<FieldKey, AttrKey>> = {
  time: 'time',
  repeat: 'repeat',
  interval: 'repeat',
  priority: 'priority',
  deadline: 'deadline',
  location: 'location',
  price: 'price',
  qty: 'qty',
};

const PRESETS = Object.keys(PRESET_LABEL) as RepeatPreset[];
const PRIORITY_LABEL = ['无', '!', '!!', '!!!'];
const WIDTH = 320;
const ORDER: FieldKey[] = ['type', 'date', 'time', 'repeat', 'interval', 'priority', 'deadline', 'location', 'price', 'qty', 'color', 'tags', 'link'];

/** 选中的节点里至少有一个能填的属性；「每隔」几天只在重复选了「每隔几天」时有 */
function fieldsFor(types: NodeType[], everyN: boolean): FieldKey[] {
  return ORDER.filter((k) => {
    if (k === 'interval' && !everyN) return false;
    const a = ATTR_OF[k];
    return !a || types.some((t) => supports(t, a));
  });
}

const md = (k: string) => shortDate(k, todayKey());
const isEveryN = (n: LNode) => presetOf(n.repeat) === 'everyN';

/** 大家都一样就是那个值，不一样就是「多个值」 */
function common<T>(list: LNode[], get: (n: LNode) => T): { value: T | undefined; mixed: boolean } {
  if (!list.length) return { value: undefined, mixed: false };
  const first = JSON.stringify(get(list[0]));
  const mixed = list.some((n) => JSON.stringify(get(n)) !== first);
  return { value: mixed ? undefined : get(list[0]), mixed };
}

const applies = (k: FieldKey, n: LNode) => {
  const a = ATTR_OF[k];
  return !a || supports(n.type, a);
};

function draftsOf(list: LNode[], batch: boolean): { drafts: Record<TextKey, string>; mixed: Partial<Record<TextKey, boolean>> } {
  const of = (k: FieldKey) => list.filter((n) => applies(k, n));
  const date = common(list, (n) => n.date);
  const time = common(of('time'), (n) => n.time);
  const interval = common(of('repeat').filter(isEveryN), (n) => n.repeat?.interval ?? 2);
  const deadline = common(of('deadline'), (n) => n.deadline);
  const location = common(of('location'), (n) => n.location);
  const price = common(of('price'), (n) => n.price);
  const qty = common(of('qty'), (n) => n.qty);
  return {
    drafts: {
      date: date.value ? md(date.value) : '',
      time: time.value ?? '',
      interval: interval.value === undefined ? '' : String(interval.value),
      deadline: deadline.value ? md(deadline.value) : '',
      location: location.value ?? '',
      price: price.value === null || price.value === undefined ? '' : String(price.value),
      qty: qty.value === null || qty.value === undefined ? '' : String(qty.value),
      // 批量编辑时标签框只用来加；已有的共同标签显示成小标签，可以去掉
      tags: batch ? '' : list[0].tags.join(' '),
      link: '',
    },
    mixed: { date: date.mixed, time: time.mixed, interval: interval.mixed, deadline: deadline.mixed, location: location.mixed, price: price.mixed, qty: qty.mixed },
  };
}

/** 选项型的属性（类型、重复、优先级、颜色）：← → 换，数字键直接选；多个值不一样时哪个都不亮 */
function Choice<T>({
  field,
  options,
  value,
  mixed,
  label,
  render,
  onPick,
}: {
  field: FieldKey;
  options: T[];
  value: T | undefined;
  mixed: boolean;
  label: (v: T) => string;
  render?: (v: T, on: boolean) => React.ReactNode;
  onPick: (v: T) => void;
}) {
  const i = mixed ? -1 : options.indexOf(value as T);
  return (
    <div
      className="q-choice"
      tabIndex={0}
      data-field={field}
      role="radiogroup"
      aria-label={LABEL[field]}
      onKeyDown={(e) => {
        if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
          e.preventDefault();
          e.stopPropagation();
          const d = e.key === 'ArrowLeft' ? -1 : 1;
          const from = i < 0 ? (d > 0 ? -1 : options.length) : i;
          onPick(options[(from + d + options.length) % options.length]);
        } else if (/^[0-9]$/.test(e.key)) {
          const k = Number(e.key);
          // 类型、重复从 1 开始数；优先级、颜色 0 是「无」
          const idx = field === 'type' || field === 'repeat' ? k - 1 : k;
          if (idx >= 0 && idx < options.length) {
            e.preventDefault();
            onPick(options[idx]);
          }
        }
      }}
    >
      {options.map((o, j) => (
        <button key={j} type="button" tabIndex={-1} className={j === i ? 'on' : undefined} title={label(o)} onMouseDown={(e) => e.preventDefault()} onClick={() => onPick(o)}>
          {render ? render(o, j === i) : label(o)}
        </button>
      ))}
    </div>
  );
}

export function QuickAttrs({ layout, view, size }: { layout: Layout; view: View; size: { w: number; h: number } }) {
  const quickId = useStore((s) => s.quickId);
  const batchIds = useStore((s) => s.batchIds);
  const nodeMap = useStore((s) => s.nodes);
  const editGroup = useStore((s) => s.editGroup);
  const batchGroup = useStore((s) => s.batchGroup);
  const batch = !quickId && !!batchIds && batchIds.length > 0;
  const ids = useMemo(
    () => (quickId ? [quickId] : batch ? (batchIds as string[]) : []).filter((id) => nodeMap[id]),
    [quickId, batch, batchIds, nodeMap],
  );
  const key = quickId ? 'q:' + quickId : batch ? 'b:' + (batchIds as string[]).join(',') : '';
  const [drafts, setDrafts] = useState<Record<TextKey, string> | null>(null);
  const [mixedText, setMixedText] = useState<Partial<Record<TextKey, boolean>>>({});
  const initial = useRef<Record<TextKey, string> | null>(null);
  const [focused, setFocused] = useState<FieldKey>('type');
  const ref = useRef<HTMLDivElement>(null);
  const today = todayKey();

  // 打开时：草稿取现在的值；面板一出现就同步把焦点放到第一个属性
  // （放到下一帧做的话，手快的 Tab 会先被正文框接走）
  const focusPending = useRef(false);
  /** 打开时先停在哪一格（「选日期…」是日期，平时是类型） */
  const focusFirst = useRef<FieldKey>('type');
  useLayoutEffect(() => {
    if (!key) {
      setDrafts(null);
      return;
    }
    const s = useStore.getState();
    const list = (s.quickId ? [s.quickId] : (s.batchIds ?? [])).map((id) => s.nodes[id]).filter(Boolean);
    if (!list.length) return;
    const d = draftsOf(list, !s.quickId);
    setDrafts(d.drafts);
    setMixedText(d.mixed);
    initial.current = { ...d.drafts };
    focusFirst.current = (s.quickFocus as FieldKey | null) ?? 'type';
    setFocused(focusFirst.current);
    focusPending.current = true;
  }, [key]);
  useLayoutEffect(() => {
    if (!focusPending.current || !drafts) return;
    const el =
      ref.current?.querySelector<HTMLElement>(`[data-field="${focusFirst.current}"]`) ?? ref.current?.querySelector<HTMLElement>('[data-field="type"]');
    if (!el) return;
    focusPending.current = false;
    el.focus();
    // 停在文字框上时全选，直接打就是改
    if (el instanceof HTMLInputElement) el.select();
  });

  // 面板的实际高度（链接、标签多了会变高）：放上面还是下面按它算；关掉以后清零，下次从估算开始
  const [height, setHeight] = useState(0);
  useLayoutEffect(() => {
    const h = ref.current?.offsetHeight ?? 0;
    if (Math.abs(h - height) > 1) setHeight(h);
  });

  const nodes = ids.map((id) => nodeMap[id]);
  if (!key || !nodes.length || !drafts) return null;
  const st = useStore.getState();
  const group = batch ? batchGroup : editGroup;
  const label = batch ? `批量编辑 ${nodes.length} 项` : '改属性';
  const targets = (k: FieldKey) => nodes.filter((n) => applies(k, n));
  const type = common(nodes, (n) => n.type);
  const repeat = common(targets('repeat'), (n) => presetOf(n.repeat));
  const priority = common(targets('priority'), (n) => n.priority);
  const color = common(nodes, (n) => n.color);
  const fields = fieldsFor([...new Set(nodes.map((n) => n.type))], repeat.value === 'everyN');
  /** 改到每个能改的节点上 */
  const setEach = (k: FieldKey, patch: (n: LNode) => Partial<LNode> | null) =>
    st.updateEach(
      targets(k).map((n) => n.id),
      patch,
      label,
      group,
    );
  const setAll = (k: FieldKey, p: Partial<LNode>) => setEach(k, () => p);
  const setDraft = (k: TextKey, v: string) => setDrafts((d) => (d ? { ...d, [k]: v } : d));

  /** 把文字属性的草稿写进节点：只写动过的，认不出来的不写 */
  const commit = (k: FieldKey) => {
    if (!(k in drafts) || !initial.current) return;
    const tk = k as TextKey;
    const v = drafts[tk];
    if (v === initial.current[tk] && k !== 'link') return;
    let ok = true;
    switch (k) {
      case 'date': {
        const d = parseDate(v, today);
        if (!d) ok = false;
        else if (batch) st.setDates(ids, d, group);
        else if (d !== nodes[0].date) st.changeDate(ids[0], d, group);
        break;
      }
      case 'time': {
        const t = parseTime(v);
        if (t === undefined) ok = false;
        else setAll('time', { time: t });
        break;
      }
      case 'interval': {
        const x = parseInterval(v);
        if (x === undefined) ok = false;
        else setEach('repeat', (n) => (n.repeat && isEveryN(n) ? { repeat: { ...n.repeat, interval: x } } : null));
        break;
      }
      case 'deadline': {
        const d = parseDate(v, today);
        if (d === undefined) ok = false;
        else setAll('deadline', { deadline: d });
        break;
      }
      case 'location':
        setAll('location', { location: v.trim() });
        break;
      case 'price':
      case 'qty': {
        const x = parseNumber(v);
        if (x === undefined) ok = false;
        else setAll(k, { [k]: x });
        break;
      }
      case 'tags': {
        const tags = parseTags(v);
        if (batch) {
          if (tags.length) setEach('tags', (n) => ({ tags: [...new Set([...n.tags, ...tags])] }));
          setDraft('tags', '');
          initial.current.tags = '';
          return;
        }
        setAll('tags', { tags });
        break;
      }
      case 'link': {
        const url = normalizeUrl(v);
        if (!url) {
          ok = !v.trim();
          break;
        }
        setEach('link', (n) => (n.links.some((l) => l.url === url) ? null : { links: [...n.links, { url, title: '' }] }));
        setDraft('link', '');
        initial.current.link = '';
        return;
      }
    }
    if (ok) initial.current[tk] = v;
  };

  const editor = () => (batch ? null : document.querySelector<HTMLTextAreaElement>(`textarea[data-editor="${ids[0]}"]`));
  // 当前在哪个属性由按键直接记下，不靠焦点事件（窗口没有焦点时焦点事件不一定来）
  const focusField = (k: FieldKey) => {
    setFocused(k);
    const el = ref.current?.querySelector<HTMLElement>(`[data-field="${k}"]`);
    el?.focus();
    // 走到文字框时全选：直接打字就是替换原来的值（比如日期框里原来的 12/10）
    if (el instanceof HTMLInputElement) el.select();
  };

  const close = () => {
    if (batch) st.closeBatch();
    else st.closeQuick();
  };

  /** 回车：结束（快填是结束整个编辑） */
  const finish = (cur: FieldKey) => {
    commit(cur);
    close();
    if (!batch) st.commitEdit();
  };

  /** Esc：快填回到正文继续写；批量编辑就是关掉 */
  const back = (cur: FieldKey, insertTick = false) => {
    commit(cur);
    close();
    const el = editor();
    if (!el) return;
    el.focus();
    if (insertTick) {
      const text = useStore.getState().editText;
      const at = caret.pos >= 0 ? Math.min(caret.pos, text.length) : text.length;
      st.setEditText(text.slice(0, at) + '`' + text.slice(at));
      requestAnimationFrame(() => el.setSelectionRange(at + 1, at + 1));
    } else if (caret.pos >= 0) {
      el.setSelectionRange(caret.pos, caret.pos);
    }
  };

  // 位置：快填在卡片正下方；批量编辑贴着最后选中的那个看得见的节点，都看不见就放在中间。放不下就放上方
  const anchorId = [...ids].reverse().find((id) => layout.boxes.has(id));
  const box = anchorId ? layout.boxes.get(anchorId) : undefined;
  const estH = height || 44 + fields.length * 34 + (batch ? 24 : 0);
  // 批量编辑的属性名下面多一行小字，宽一点免得选项挤成两行
  const width = batch ? 352 : WIDTH;
  let left: number;
  let top: number;
  if (box) {
    const sx = box.x * view.zoom + view.panX;
    const sy = box.y * view.zoom + view.panY;
    const below = sy + box.h * view.zoom + 8;
    top = below + estH > size.h - 8 && sy - estH - 8 > 8 ? sy - estH - 8 : Math.min(below, Math.max(8, size.h - estH - 8));
    left = Math.max(8, Math.min(sx, size.w - width - 8));
  } else if (batch) {
    top = Math.max(8, (size.h - estH) / 2);
    left = Math.max(8, (size.w - width) / 2);
  } else {
    return null;
  }

  const hint = (k: TextKey): { text: string; bad: boolean } | null => {
    const v = drafts[k].trim();
    if (!v) return null;
    if (k === 'date' || k === 'deadline') {
      const d = parseDate(v, today);
      return d ? { text: dateHint(d, today, v), bad: false } : { text: '认不出来', bad: true };
    }
    if (k === 'time') {
      // 填的就是 14:00 这种写法：不再重复一遍
      const t = parseTime(v);
      return !t ? { text: '认不出来', bad: true } : t === v ? null : { text: t, bad: false };
    }
    if (k === 'interval') return parseInterval(v) === undefined ? { text: '2 到 365', bad: true } : { text: '天一次', bad: false };
    if (k === 'price' || k === 'qty') return parseNumber(v) === undefined ? { text: '要填数字', bad: true } : null;
    if (k === 'link') return normalizeUrl(v) ? { text: displayUrl(normalizeUrl(v) as string), bad: false } : { text: '不像网址', bad: true };
    return null;
  };

  // 批量编辑：所有选中的都有的标签，显示成小标签，点 × 从每一个上去掉
  const sharedTags = batch ? nodes[0].tags.filter((t) => nodes.every((n) => n.tags.includes(t))) : [];

  const control = (k: FieldKey) => {
    switch (k) {
      case 'type':
        return (
          <Choice<NodeType>
            field="type"
            options={TYPES}
            value={type.value}
            mixed={type.mixed}
            label={(t) => TYPE_LABEL[t]}
            render={(t) => {
              const Icon = TYPE_ICON[t];
              return (
                <>
                  <Icon size={13} strokeWidth={1.5} />
                  {TYPE_LABEL[t]}
                </>
              );
            }}
            onPick={(t) => setAll('type', { type: t })}
          />
        );
      case 'repeat':
        return (
          <Choice<RepeatPreset>
            field="repeat"
            options={PRESETS}
            value={repeat.value}
            mixed={repeat.mixed}
            label={(p) => PRESET_LABEL[p]}
            onPick={(p) => {
              setEach('repeat', (n) => ({ repeat: ruleFromPreset(p, n.date ?? today, isEveryN(n) ? n.repeat?.interval : 2) }));
              // 刚选了「每隔几天」：下面多出一行填几天，先填上 2
              if (p === 'everyN' && repeat.value !== 'everyN') {
                setDraft('interval', '2');
                if (initial.current) initial.current.interval = '2';
              }
            }}
          />
        );
      case 'priority':
        return (
          <Choice<Priority>
            field="priority"
            options={[0, 1, 2, 3]}
            value={priority.value}
            mixed={priority.mixed}
            label={(p) => PRIORITY_LABEL[p]}
            onPick={(p) => setAll('priority', { priority: p })}
          />
        );
      case 'color':
        return (
          <Choice<ColorKey | null>
            field="color"
            options={[null, ...COLORS]}
            value={color.value}
            mixed={color.mixed}
            label={(c) => (c ? COLOR_LABEL[c] : '无')}
            render={(c, on) => (
              <span className={`swatch${c ? '' : ' none'}${on ? ' on' : ''}`} style={c ? ({ '--c': `var(--c-${c})` } as React.CSSProperties) : undefined} />
            )}
            onPick={(c) => setAll('color', { color: c })}
          />
        );
      default: {
        const tk = k as TextKey;
        const h = hint(tk);
        const mixed = !!mixedText[tk] && drafts[tk] === initial.current?.[tk];
        return (
          <>
            {tk === 'tags' &&
              sharedTags.map((t) => (
                <span key={t} className="chip q-chip">
                  #{t}
                  <button
                    type="button"
                    tabIndex={-1}
                    aria-label={`从选中的节点上去掉标签 ${t}`}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => setEach('tags', (n) => ({ tags: n.tags.filter((x) => x !== t) }))}
                  >
                    <X size={11} strokeWidth={1.5} />
                  </button>
                </span>
              ))}
            {tk === 'link' &&
              !batch &&
              nodes[0].links.map((l) => (
                <span key={l.url} className="chip q-chip q-link">
                  <button
                    type="button"
                    tabIndex={-1}
                    className="q-link-open"
                    title={`打开 ${l.url}`}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => repo.openLink(l.url).catch((e) => st.showToast(String(e)))}
                  >
                    {l.title || displayUrl(l.url)}
                  </button>
                  <button
                    type="button"
                    tabIndex={-1}
                    aria-label={`去掉链接 ${displayUrl(l.url)}`}
                    title="去掉这个链接"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => setEach('link', (n) => ({ links: n.links.filter((x) => x.url !== l.url) }))}
                  >
                    <X size={11} strokeWidth={1.5} />
                  </button>
                </span>
              ))}
            <input
              className="q-input"
              data-field={tk}
              value={drafts[tk]}
              placeholder={mixed ? '多个值，不改就保持原样' : batch && tk === 'tags' ? '加标签，空格分开' : batch && tk === 'link' ? '给每一个都加上这个链接' : PLACEHOLDER[tk]}
              spellCheck={false}
              onChange={(e) => setDraft(tk, e.target.value)}
              onBlur={() => commit(tk)}
            />
            {h && <span className={`q-hint${h.bad ? ' bad' : ''}`}>{h.text}</span>}
          </>
        );
      }
    }
  };

  /** 只有部分选中的节点能填的属性：标出几项适用；选项型的属性大家不一样时标「多个值」 */
  const countOf = (k: FieldKey) => {
    if (!batch) return null;
    const mixed = { type: type.mixed, repeat: repeat.mixed, priority: priority.mixed, color: color.mixed }[k as 'type'];
    const n = ATTR_OF[k] ? targets(k).length : nodes.length;
    const part = n < nodes.length ? `${n}/${nodes.length}` : '';
    return [part, mixed ? '多个值' : ''].filter(Boolean).join(' · ') || null;
  };

  return (
    <div
      ref={ref}
      className={`quick${batch ? ' batch' : ''}`}
      data-no-canvas
      style={{ left, top, width }}
      onPointerDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onFocus={(e) => {
        const k = (e.target as HTMLElement).dataset.field as FieldKey | undefined;
        if (k) setFocused(k);
      }}
      onBlur={(e) => {
        const to = e.relatedTarget as HTMLElement | null;
        if (to && (to.closest('.quick') || (!batch && to.dataset.editor === ids[0]))) return;
        // 点到别处：保存，关掉（快填还结束编辑）
        const k0 = key;
        requestAnimationFrame(() => {
          const s = useStore.getState();
          const still = batch ? s.batchIds && 'b:' + s.batchIds.join(',') === k0 : s.quickId && 'q:' + s.quickId === k0;
          if (!still) return;
          close();
          if (!batch) st.commitEdit();
        });
      }}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return;
        // 按焦点实际所在的那一格算（不靠状态，手快时状态可能还没更新）
        const at = (e.target as HTMLElement).closest<HTMLElement>('[data-field]')?.dataset.field as FieldKey | undefined;
        const cur = at && fields.includes(at) ? at : focused;
        const i = fields.indexOf(cur);
        if (e.key === 'Tab' || e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault();
          commit(cur);
          const d = e.key === 'ArrowUp' || (e.key === 'Tab' && e.shiftKey) ? -1 : 1;
          focusField(fields[(i + d + fields.length) % fields.length]);
        } else if (e.key === 'Enter') {
          e.preventDefault();
          finish(cur);
        } else if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          back(cur);
        } else if (e.code === 'Backquote' && !e.ctrlKey && !e.altKey) {
          e.preventDefault();
          back(cur, !batch);
        }
        e.stopPropagation();
      }}
    >
      <div className="q-head">
        <span>{batch ? `批量编辑 ${nodes.length} 项` : '属性'}</span>
        <span className="q-keys" title="Tab / ↑↓：换属性　←→：换选项　Enter：完成　Esc：关掉">
          <kbd>Tab</kbd> 下一个 <kbd>←→</kbd> 换 <kbd>Enter</kbd> 完成
        </span>
        {!batch && (
          <button
            type="button"
            className="icon-btn small"
            tabIndex={-1}
            title="全部属性、修改历史"
            aria-label="全部属性、修改历史"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              commit(focused);
              st.openPopover(ids[0]);
            }}
          >
            <Ellipsis size={14} strokeWidth={1.5} />
          </button>
        )}
      </div>
      {batch && <div className="q-note">只改你动过的属性；只有部分节点能填的属性只改到那几个上。</div>}
      {fields.map((k) => (
        <div key={k} className={`q-row${focused === k ? ' active' : ''}`} onMouseDown={() => setFocused(k)}>
          <label>
            {LABEL[k]}
            {countOf(k) && <span className="q-count">{countOf(k)}</span>}
          </label>
          <div className="q-ctl">{control(k)}</div>
        </div>
      ))}
    </div>
  );
}
