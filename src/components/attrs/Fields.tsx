// 属性面板里的格子，一行一格：Tab / Shift+Tab 或 ↑ ↓ 换行，← → 换选项，直接打字填写
// （日期认「明天」「周五」「12-15」「27/01/12」「+3」「未定」，时刻认「8pm」「下午3点」）。
// 打的字在离开那一格时存（回车、Tab、点别处都算）；没动过的格子跟着节点走；认不出来的标红，不存。
// 选了好几个时，只改动过的那几格，只改填得了的那几个节点。

import { memo, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react';
import { CalendarDays, ChevronUp, Ellipsis, X } from 'lucide-react';
import { useStore } from '../../store/store';
import { COLORS, COLOR_LABEL, TYPES, TYPE_LABEL, type LNode, type Priority } from '../../model/types';
import { rootOf } from '../../model/tree';
import { WHENS, whenOf } from '../../model/when';
import { PRESET_LABEL, presetOf, repeatLabel, ruleFromPreset, type RepeatPreset } from '../../lib/recur';
import { dateHint, LOOSE, parseDate, parseInterval, parseNumber, parseTags, parseTime } from '../../lib/parse';
import { displayUrl, normalizeUrl } from '../../lib/markdown';
import { enterDoes } from '../../lib/enter';
import { comboOf, keysOf, types } from '../../lib/keys';
import { isTyping } from '../../lib/typing';
import { priceText } from '../../layout/measure';
import { repo } from '../../persist/repo';
import { press } from '../../hooks/presses';
import { useGlide } from '../../hooks/useGlide';
import { useToday } from '../../hooks/useToday';
import { TYPE_ICON } from '../icons';
import { MonthGrid } from '../MonthGrid';
import { caret, editorOf } from '../NodeCard';
import { Drawer } from '../parts';
import { Choice, TimePick, YearStep } from './controls';
import { More } from './More';
import { applies, common, fieldsOf, isEveryN, LABEL, ORDER, PLACEHOLDER, written, type FieldKey, type TextKey } from './values';

/** card：正在卡片上打字时按 ` 打开的（快填）；list：没有地方打字的（未定的清单、逾期）点开的；batch：选了好几个 */
export type Kind = 'card' | 'list' | 'batch';

const PRESETS = Object.keys(PRESET_LABEL) as RepeatPreset[];
const PRIORITIES: Priority[] = [0, 1, 2, 3];
const PRIORITY_LABEL = ['无', '!', '!!', '!!!'];
const PALETTE = [null, ...COLORS];

/** 走到打字的格子就全选，直接打就是换掉；正文、备注是接着写，光标放到最后 */
function pickAll(el: HTMLElement) {
  if (el instanceof HTMLInputElement) el.select();
  else if (el instanceof HTMLTextAreaElement) el.setSelectionRange(el.value.length, el.value.length);
}

/** 用过的标签，打字时浏览器自己列出来 */
function KnownTags({ except }: { except: string[] }) {
  const nodes = useStore((s) => s.nodes);
  const all = useMemo(() => [...new Set(Object.values(nodes).flatMap((n) => n.tags))].sort(), [nodes]);
  return (
    <datalist id="lifeline-tags">
      {all
        .filter((t) => !except.includes(t))
        .map((t) => (
          <option key={t} value={t} />
        ))}
    </datalist>
  );
}

export const Fields = memo(function Fields({ kind, ids, swap }: { kind: Kind; ids: string[]; swap: boolean }) {
  const all = useStore((s) => s.nodes);
  const editGroup = useStore((s) => s.editGroup);
  const batchGroup = useStore((s) => s.batchGroup);
  const today = useToday();
  const root = useRef<HTMLDivElement>(null);
  /** 打了、还没存的 */
  const typed = useRef<Partial<Record<TextKey, string>>>({});
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  /** 停在哪一格。从清单里点开的先不停在哪，删除、完成这些键照常能按 */
  const [at, setAt] = useState<FieldKey | null>(() => (useStore.getState().quickFocus as FieldKey | null) ?? (kind === 'list' ? null : 'type'));
  /** 哪一格下面展开着月历。菜单里点「选日期…」进来的，一打开就展开 */
  const [cal, setCal] = useState<FieldKey | null>(at);
  const [more, setMore] = useState(kind === 'list');

  const st = useStore.getState();
  const batch = kind === 'batch';
  const group = batch ? batchGroup : kind === 'card' ? editGroup : null;
  const nodes = ids.map((id) => all[id]).filter(Boolean);
  const type = common(nodes, (n) => n.type);
  const repeat = common(
    nodes.filter((n) => applies('repeat', n)),
    (n) => presetOf(n.repeat),
  );
  const fields = fieldsOf(nodes, repeat.value === 'everyN');

  /** 填得了这一格的（现在的样子，不是画的时候的） */
  const targets = (k: FieldKey) => {
    const now = useStore.getState().nodes;
    return ids.map((id) => now[id]).filter((n) => n && applies(k, n));
  };
  const each = (k: FieldKey, patch: (n: LNode) => Partial<LNode> | null, own = group) =>
    st.updateEach(
      targets(k).map((n) => n.id),
      patch,
      batch ? `批量编辑 ${ids.length} 项` : kind === 'card' ? '改属性' : `改${LABEL[k]}`,
      own,
    );
  const put = (k: FieldKey, p: Partial<LNode>) => each(k, () => p);
  const putDay = (k: 'date' | 'deadline', d: string | null) => {
    if (k === 'deadline') put(k, { deadline: d });
    else if (d && batch) st.setDates(ids, d, group);
    else if (d && d !== targets(k)[0]?.date) st.changeDate(ids[0], d, group);
  };
  /** 填的日期是哪天：没写年份的按原来那天算（截止空着就看日期） */
  const dayOf = (k: 'date' | 'deadline', v: string) => {
    const n = targets(k)[0];
    return parseDate(v, today, (k === 'deadline' ? n?.deadline : null) ?? n?.date ?? null);
  };

  const show = (k: TextKey) => typed.current[k] ?? written(k, nodes, today).text;
  const type_ = (k: TextKey, v: string) => {
    typed.current[k] = v;
    redraw();
  };

  /** 把打的字存进节点。没动过、和原来一样的不存，认不出来的留在框里 */
  const commit = (field: FieldKey | null) => {
    const k = field as TextKey;
    const v = typed.current[k];
    const list = targets(k);
    if (v === undefined || !list.length) return;
    /** 收下了：框里换回存着的样子 */
    const take = (save: () => void) => {
      delete typed.current[k];
      save();
      redraw();
    };
    const text = v.trim();
    if (v === written(k, list, today).text || (!text && (k === 'date' || k === 'link'))) return take(() => {});
    switch (k) {
      case 'title':
        return take(() => put(k, { title: v.replace(/\s+$/, '') }));
      case 'note':
        return take(() => {
          const note = v.replace(/\s+$/, '');
          put(k, { note });
          // 卡片上正开着的备注框跟着换
          if (kind === 'card' && useStore.getState().editingId === ids[0]) useStore.setState({ editNote: note || null });
        });
      case 'location':
        return take(() => put(k, { location: text }));
      case 'tags':
        return take(() => {
          const tags = parseTags(v);
          if (tags.length) each(k, (n) => ({ tags: [...new Set([...n.tags, ...tags])] }));
        });
      case 'link': {
        const url = normalizeUrl(v);
        if (url) take(() => each(k, (n) => (n.links.some((l) => l.url === url) ? null : { links: [...n.links, { url, title: '' }] })));
        return;
      }
      case 'date':
      case 'deadline': {
        if (k === 'date' && LOOSE.test(text)) return take(() => done(() => st.undateMany(ids)));
        const d = dayOf(k, v);
        if (d !== undefined) take(() => putDay(k, d));
        return;
      }
      case 'time': {
        const time = parseTime(v);
        if (time !== undefined) take(() => put(k, { time }));
        return;
      }
      case 'interval': {
        const x = parseInterval(v);
        if (x !== undefined) take(() => each('repeat', (n) => (n.repeat && isEveryN(n) ? { repeat: { ...n.repeat, interval: x } } : null)));
        return;
      }
      default: {
        const x = parseNumber(v);
        if (x !== undefined) take(() => put(k, { [k]: x }));
      }
    }
  };

  const close = () => (batch ? st.closeBatch() : kind === 'card' ? st.closeQuick() : st.closePopover());
  /** 都填好了：存好、关掉，快填连正文一起结束。then：关掉以后再做的 */
  const done = (then?: () => void) => {
    commit(at);
    close();
    if (kind === 'card') st.commitEdit();
    then?.();
  };
  /** Esc：快填回到正文接着写，别的就是关掉。tick：再按一次 `，打一个真的反引号 */
  const back = (tick = false) => {
    commit(at);
    close();
    if (kind !== 'card') return;
    // 回到按 ` 之前写着的那个框；备注清空了、那一行没了就回正文
    const el = (caret.note ? editorOf(ids[0], true) : null) ?? editorOf(ids[0]);
    if (!el) return;
    el.focus();
    if (tick) {
      const { editText, editNote } = useStore.getState();
      const inNote = !!el.dataset.note;
      const text = inNote ? (editNote ?? '') : editText;
      const pos = caret.pos >= 0 ? Math.min(caret.pos, text.length) : text.length;
      (inNote ? st.setEditNote : st.setEditText)(text.slice(0, pos) + '`' + text.slice(pos));
      requestAnimationFrame(() => el.setSelectionRange(pos + 1, pos + 1));
    } else if (caret.pos >= 0 && !!el.dataset.note === caret.note) {
      el.setSelectionRange(caret.pos, caret.pos);
    }
  };

  // 停在哪一格由按键直接记下，不靠焦点事件（窗口没有焦点时焦点事件不一定来）
  const focusOn = (k: FieldKey, options?: FocusOptions) => {
    setAt(k);
    const el = root.current?.querySelector<HTMLElement>(`[data-field="${k}"]`);
    if (!el) return;
    el.focus(options);
    pickAll(el);
  };

  /** 鼠标刚点进去的那一格。地点不算：那是自己写的一句话，点哪里就从哪里接着写 */
  const entered = useRef<HTMLInputElement | null>(null);
  const flush = useRef(() => {});
  flush.current = () => Object.keys(typed.current).forEach((k) => commit(k as TextKey));
  useLayoutEffect(() => {
    // 一出现就把焦点拿过来，放到下一帧的话，手快的 Tab 会先被正文框接走
    if (at) focusOn(at, { preventScroll: true });
    else root.current?.focus({ preventScroll: true });
    // 点了别处、直接关掉的：写了一半的也存好
    return () => flush.current();
  }, []);
  // 换了类型，停着的那一格没有了
  useLayoutEffect(() => {
    if (at && at !== 'title' && nodes.length && !fields.includes(at)) focusOn('type');
  });
  useGlide(root, '.q-line.active');

  if (!nodes.length) return null;

  const tags = nodes[0].tags.filter((t) => nodes.every((n) => n.tags.includes(t)));
  const links = nodes[0].links.filter((l) => nodes.every((n) => n.links.some((x) => x.url === l.url)));
  const untag = (t: string) => each('tags', (n) => ({ tags: n.tags.filter((x) => x !== t) }));

  const hint = (k: TextKey): { text: string; bad?: boolean } | null => {
    const v = show(k).trim();
    if (!v) return null;
    if (k === 'date' || k === 'deadline') {
      if (k === 'date' && LOOSE.test(v)) return { text: '不定哪天' };
      const d = dayOf(k, v);
      return d ? { text: dateHint(d, today, v) } : { text: '认不出来', bad: true };
    }
    if (k === 'time') {
      // 填的就是 14:00 这种写法：不再重复一遍
      const t = parseTime(v);
      return !t ? { text: '认不出来', bad: true } : t === v ? null : { text: t };
    }
    if (k === 'interval') return parseInterval(v) === undefined ? { text: '2 到 365', bad: true } : { text: '天一次' };
    if (k === 'price' || k === 'qty') {
      if (parseNumber(v) === undefined) return { text: '要填数字', bad: true };
      const sum = k === 'qty' && !batch && priceText(nodes[0])?.split(' = ')[1];
      return sum ? { text: `合计 ${sum}` } : null;
    }
    if (k === 'link') return normalizeUrl(v) ? { text: displayUrl(normalizeUrl(v) as string) } : { text: '不像网址', bad: true };
    return null;
  };

  const text = (k: TextKey) => ({
    'data-field': k,
    'aria-label': LABEL[k],
    value: show(k),
    placeholder:
      typed.current[k] === undefined && written(k, nodes, today).mixed
        ? '多个值，不改就保持原样'
        : k === 'tags' && tags.length
          ? '再加一个'
          : k === 'link' && batch
            ? '给每一个都加上这个链接'
            : PLACEHOLDER[k],
    spellCheck: false,
    onBlur: () => commit(k),
  });

  /** 可以写好几行的：框跟着字长高（后面垫一份一样的字撑着） */
  const area = (k: 'title' | 'note') => (
    <div className={`${k === 'title' ? 'q-title' : 'q-input'} grow-box`} data-text={show(k) + ' '}>
      <textarea
        rows={1}
        {...text(k)}
        onChange={(e) => {
          const v = e.target.value;
          // 购物的正文只有一行，日程最多两行
          type_(k, k === 'note' ? v : type.value === 'shopping' ? v.replace(/\n/g, ' ') : type.value === 'event' ? v.split('\n').slice(0, 2).join('\n') : v);
        }}
      />
    </div>
  );

  const control = (k: FieldKey) => {
    switch (k) {
      case 'type':
        return (
          <Choice
            field={k}
            options={TYPES}
            at={TYPES.findIndex((t) => t === type.value)}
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
            onPick={(t) => put(k, { type: t })}
          />
        );
      case 'repeat': {
        const rule = batch ? null : nodes[0].repeat;
        const says = rule && repeat.value !== 'everyN' ? repeatLabel(rule) : '';
        return (
          <Choice
            field={k}
            options={PRESETS}
            at={PRESETS.findIndex((p) => p === repeat.value)}
            label={(p) => PRESET_LABEL[p]}
            onPick={(p) => each(k, (n) => ({ repeat: ruleFromPreset(p, n.date ?? today, isEveryN(n) ? n.repeat?.interval : 2) }))}
          >
            {repeat.value && says !== PRESET_LABEL[repeat.value] && says && <span className="q-hint">{says}</span>}
          </Choice>
        );
      }
      case 'when': {
        const now = common(targets(k), (n) => whenOf(rootOf(all, n.id))).value;
        return (
          <Choice
            field={k}
            options={WHENS}
            at={WHENS.findIndex((w) => w.col === now)}
            label={(w) => w.label}
            onPick={(w) =>
              st.setWhen(
                targets(k).map((n) => n.id),
                w.col,
                group,
              )
            }
          />
        );
      }
      case 'priority': {
        const now = common(targets(k), (n) => n.priority).value;
        return <Choice field={k} options={PRIORITIES} at={PRIORITIES.findIndex((p) => p === now)} label={(p) => PRIORITY_LABEL[p]} onPick={(p) => put(k, { priority: p })} />;
      }
      case 'color': {
        const now = common(nodes, (n) => n.color).value;
        return (
          <Choice
            field={k}
            options={PALETTE}
            at={PALETTE.findIndex((c) => c === now)}
            label={(c) => (c ? COLOR_LABEL[c] : '无颜色')}
            render={(c, on) => <span className={`swatch${c ? '' : ' none'}${on ? ' on' : ''}`} style={c ? ({ '--c': `var(--c-${c})` } as React.CSSProperties) : undefined} />}
            onPick={(c) => put(k, { color: c })}
          />
        );
      }
      case 'title':
      case 'note':
        return area(k);
      default: {
        const h = hint(k);
        const day = k === 'date' || k === 'deadline' ? dayOf(k, show(k)) : null;
        return (
          <>
            {k === 'tags' &&
              tags.map((t) => (
                <span key={t} className="chip q-chip">
                  #{t}
                  <button type="button" tabIndex={-1} aria-label={`去掉标签 ${t}`} onClick={() => untag(t)}>
                    <X size={11} strokeWidth={1.5} />
                  </button>
                </span>
              ))}
            {k === 'link' &&
              links.map((l) => (
                <span key={l.url} className="chip q-chip q-link">
                  <button type="button" tabIndex={-1} className="q-link-open" title={`打开 ${l.url}`} onClick={() => repo.openLink(l.url).catch((e) => st.showToast(String(e)))}>
                    {l.title || displayUrl(l.url)}
                  </button>
                  <button
                    type="button"
                    tabIndex={-1}
                    title="去掉这个链接"
                    aria-label={`去掉链接 ${displayUrl(l.url)}`}
                    onClick={() => each(k, (n) => ({ links: n.links.filter((x) => x.url !== l.url) }))}
                  >
                    <X size={11} strokeWidth={1.5} />
                  </button>
                </span>
              ))}
            <input
              className="q-input"
              {...text(k)}
              list={k === 'tags' ? 'lifeline-tags' : undefined}
              onChange={(e) => type_(k, e.target.value)}
              onKeyDown={(e) => {
                if (k !== 'tags' || e.nativeEvent.isComposing) return;
                if (/^[ ,，]$/.test(e.key) && show(k).trim()) {
                  e.preventDefault();
                  commit(k);
                } else if (e.key === 'Backspace' && !e.repeat && !show(k) && tags.length) {
                  // 框里空着再按退格：去掉最后一个
                  e.preventDefault();
                  untag(tags[tags.length - 1]);
                }
              }}
            />
            {k === 'tags' && at === k && <KnownTags except={tags} />}
            {day && (
              <YearStep
                day={day}
                onPick={(v) => {
                  type_(k, v);
                  focusOn(k);
                }}
              />
            )}
            {h && <span className={`q-hint${h.bad ? ' bad' : ''}`}>{h.text}</span>}
            {(k === 'date' || k === 'deadline') && (
              <button
                type="button"
                tabIndex={-1}
                className={`icon-btn small q-pick${cal === k ? ' on' : ''}`}
                title="从月历里选"
                aria-label={`从月历里选${LABEL[k]}`}
                aria-expanded={cal === k}
                onClick={() => setCal(cal === k ? null : k)}
              >
                <CalendarDays size={14} strokeWidth={1.5} />
              </button>
            )}
            {k === 'time' && <TimePick value={parseTime(show(k)) ?? ''} onPick={(time, own) => each(k, () => ({ time }), group ?? own)} />}
          </>
        );
      }
    }
  };

  const month = (k: 'date' | 'deadline') => {
    const day = dayOf(k, show(k)) || null;
    return (
      <div className="q-cal">
        <MonthGrid
          key={day ?? ''}
          start={day ?? nodes[0].date ?? today}
          value={day}
          onPick={(d) => {
            delete typed.current[k];
            setCal(null);
            putDay(k, d);
          }}
        />
      </div>
    );
  };

  /** 选了好几个时，属性名下面标出几个能填；挑一个的，大家不一样就标「多个值」 */
  const countOf = (k: FieldKey) => {
    if (!batch) return null;
    const mixed = { type: () => type.mixed, repeat: () => repeat.mixed, when: () => common(targets(k), (n) => whenOf(rootOf(all, n.id))).mixed, priority: () => common(targets(k), (n) => n.priority).mixed, color: () => common(nodes, (n) => n.color).mixed }[k as 'type']?.();
    const n = targets(k).length;
    return [n < nodes.length && `${n}/${nodes.length}`, mixed && '多个值'].filter(Boolean).join(' · ') || null;
  };

  /** 这一格、编辑着的那张卡片上的框：焦点在它们之间走，都还算在填 */
  const mine = (el: Element | null) => !!el && (!!el.closest('.attrs') || (kind === 'card' && [(el as HTMLElement).dataset.editor, (el as HTMLElement).dataset.note].includes(ids[0])));

  return (
    <div
      ref={root}
      className={`attrs-in${batch ? ' batch' : ''}${swap ? ' swap' : ''}`}
      tabIndex={-1}
      onMouseDown={(e) => {
        const el = e.target as HTMLElement;
        entered.current = el instanceof HTMLInputElement && el.dataset.field !== 'location' && el !== document.activeElement ? el : null;
        if (el.closest('input, textarea, .history')) return;
        // 点格子外面的地方，焦点不走；点了哪一行就停在哪一行
        e.preventDefault();
        const k = el.closest<HTMLElement>('[data-line]')?.dataset.line as FieldKey | undefined;
        if (k && !document.activeElement?.closest(`[data-line="${k}"]`)) focusOn(k);
      }}
      onClick={() => {
        // 刚点进这一格：和 Tab 走进来一样，原来的字先选中，直接打就是换掉。再点一下才是把光标放到中间
        const el = entered.current;
        entered.current = null;
        if (el && el.selectionStart === el.selectionEnd) el.select();
      }}
      onFocus={(e) => {
        const k = (e.target as HTMLElement).dataset.field as FieldKey | undefined;
        if (k) setAt(k);
      }}
      onBlur={(e) => {
        if (kind === 'list' || mine(e.relatedTarget)) return;
        // 点到别处：存好、关掉。只是切到别的窗口（去复制一个网址）的话，焦点还在这里，不关
        const el = root.current;
        requestAnimationFrame(() => el?.isConnected && !mine(document.activeElement) && done());
      }}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return;
        const el = e.target as HTMLElement;
        const walk: FieldKey[] = kind === 'list' ? ['title', ...fields] : fields;
        // 按焦点实际所在的那一格算（手快时状态可能还没更新）
        const cur = (el.closest<HTMLElement>('[data-field]')?.dataset.field as FieldKey | undefined) ?? (kind === 'list' ? null : at);
        if (!cur) {
          // 从清单里点开，还没停在哪一格：Tab、回车走进来，别的键照常
          if (e.key !== 'Tab' && e.key !== 'Enter') return;
          e.preventDefault();
          e.stopPropagation();
          return focusOn(e.key === 'Tab' && e.shiftKey ? walk[walk.length - 1] : walk[0]);
        }
        const box = el instanceof HTMLTextAreaElement ? el : null;
        // 写了好几行：上下键先在里面走，到头了才换格子
        const inside = box && !(e.key === 'ArrowUp' ? !box.value.slice(0, box.selectionStart).includes('\n') : !box.value.slice(box.selectionEnd).includes('\n'));
        const combo = comboOf(e.nativeEvent);
        // 打开面板的那个键再按一次：关掉。会打出字来的，正在打字时就是打字；` 除外，关掉再打一个真的反引号。
        // 鼠标的键按在别的卡片上：是去开那一张的，交给外面
        const elsewhere = !!press.over && !ids.includes(press.over);
        const again = !!combo && !elsewhere && keysOf(useStore.getState().keys, 'attrs').includes(combo) && !(isTyping(el) && types(combo) && (combo !== '`' || (box && kind === 'list')));
        if (e.key === 'Tab' || (!inside && (e.key === 'ArrowDown' || e.key === 'ArrowUp'))) {
          e.preventDefault();
          commit(cur);
          const d = e.key === 'ArrowUp' || (e.key === 'Tab' && e.shiftKey) ? -1 : 1;
          focusOn(walk[(walk.indexOf(cur) + d + walk.length) % walk.length]);
        } else if (e.key === 'Enter') {
          const does = cur === 'title' && type.value ? enterDoes(type.value, e.shiftKey) : box && e.shiftKey ? 'newline' : 'save';
          if (does !== 'newline') {
            e.preventDefault();
            if (does === 'note') focusOn('note');
            else done();
          }
        } else if (e.key === 'Escape') {
          e.preventDefault();
          back();
        } else if (again) {
          e.preventDefault();
          back(kind === 'card' && combo === '`');
        } else if (combo && !isTyping(el) && !types(combo)) {
          // 停在挑一个的格子上：撤销、复制这些照常
          return;
        }
        e.stopPropagation();
      }}
    >
      <div className="q-head">
        {kind === 'list' ? (
          area('title')
        ) : (
          <>
            <span>{batch ? `批量编辑 ${nodes.length} 项` : '属性'}</span>
            <span className="q-keys" title="Tab / ↑↓：换属性　←→：换选项　Enter：完成　Esc：关掉">
              <kbd>Tab</kbd> 下一个 <kbd>←→</kbd> 换 <kbd>Enter</kbd> 完成
            </span>
          </>
        )}
        {!batch && (
          <button type="button" tabIndex={-1} className="icon-btn small q-dots" title={more ? '收起' : '更多'} aria-label={more ? '收起' : '更多'} aria-expanded={more} onClick={() => setMore(!more)}>
            <Ellipsis size={14} strokeWidth={1.5} />
            <ChevronUp size={14} strokeWidth={1.5} />
          </button>
        )}
      </div>
      {batch && <div className="q-note">只改你动过的属性；只有部分节点能填的属性只改到那几个上。</div>}
      {ORDER.map((k) => (
        <Drawer key={k} className={`q-line${at === k ? ' active' : ''}`} data-line={k}>
          {fields.includes(k) && (
            <>
              <div className="q-row">
                <label>
                  {LABEL[k]}
                  {countOf(k) && <span className="q-count">{countOf(k)}</span>}
                </label>
                <div className="q-ctl">{control(k)}</div>
              </div>
              {(k === 'date' || k === 'deadline') && <Drawer>{cal === k && month(k)}</Drawer>}
            </>
          )}
        </Drawer>
      ))}
      {!batch && <Drawer>{more && <More node={nodes[0]} done={done} />}</Drawer>}
    </div>
  );
});
