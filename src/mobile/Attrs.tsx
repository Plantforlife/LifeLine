// 一条的属性。只列这个类型有的；改了马上就存。边写边填的，和正文算同一次修改（撤销一次就全回去）。

import { useEffect, useMemo, useRef, useState } from 'react';
import { CalendarDays, CornerDownLeft, Flag, Link2, Minus, Plus, Trash2, X } from 'lucide-react';
import { Thumb } from '../components/parts';
import { useStore } from '../store/store';
import { useDraft } from '../hooks/useDraft';
import { useToday } from '../hooks/useToday';
import { COLORS, COLOR_LABEL, TYPES, TYPE_LABEL, supports, type LNode, type NodeType, type Priority } from '../model/types';
import { addDays, dayLabel, shortDate, toKey } from '../lib/dates';
import { rootOf } from '../model/tree';
import { whenOf, WHENS } from '../model/when';
import { PRESET_LABEL, presetOf, repeatLabel, ruleFromPreset, type RepeatPreset } from '../lib/recur';
import { parseDate, parseNumber, parseTags, parseTime } from '../lib/parse';
import { displayUrl, normalizeUrl } from '../lib/markdown';
import { TYPE_ICON } from '../components/icons';
import { EDIT_HINT } from '../layout/constants';
import { Month } from './Calendar';
import { closeSheet, newline, onEnter, openLink } from './edit';
import { Frame } from './Sheet';
import { keepFocus } from '../web/hooks';

const st = useStore.getState;
const PRESETS = Object.keys(PRESET_LABEL) as RepeatPreset[];
const NEAR = ['今天', '明天', '后天'];
const NOTE_MORE = '补充几句';

/** 每种类型的正文能写几行，和电脑上一样 */
export function fitTitle(type: NodeType, v: string): string {
  if (type === 'shopping') return v.replace(/\n/g, ' ');
  return type === 'event' ? v.split('\n').slice(0, 2).join('\n') : v;
}

function Row({ label, children, stack }: { label: string; children: React.ReactNode; stack?: boolean }) {
  return (
    <div className={`f${stack ? ' stack' : ''}`}>
      <span className="f-label">{label}</span>
      <div className="f-main">{children}</div>
    </div>
  );
}

/** 失去焦点或按回车就存 */
function Field({ value, onSave, ...rest }: { value: string; onSave: (v: string) => void } & Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'>) {
  const ref = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useDraft(value, ref);
  return (
    <input
      ref={ref}
      className="in"
      spellCheck={false}
      enterKeyHint="done"
      {...rest}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => draft !== value && onSave(draft)}
      onKeyDown={(e) => e.key === 'Enter' && !e.nativeEvent.isComposing && e.currentTarget.blur()}
    />
  );
}

/** 选一天：近的三天直接点，别的打开日历 */
function DatePick({ value, open, setOpen, onPick }: { value: string | null; open: boolean; setOpen: (v: boolean) => void; onPick: (k: string) => void }) {
  const today = useToday();
  const near = NEAR.map((_, i) => addDays(today, i));
  const far = value && !near.includes(value) ? value : null;
  // 写上了年份就不写周几：四个要摆在一行里
  const text = far && (far.slice(0, 4) === today.slice(0, 4) ? dayLabel : shortDate)(far, today);
  return (
    <div className="chips days">
      {near.map((k, i) => (
        <button key={k} className={`chip${value === k ? ' on' : ''}`} aria-pressed={value === k} onClick={() => onPick(k)}>
          {NEAR[i]}
        </button>
      ))}
      <button className={`chip${far ? ' on' : ''}${open ? ' open' : ''}`} aria-expanded={open} aria-label="选日期" onClick={() => setOpen(!open)}>
        <CalendarDays size={16} strokeWidth={1.6} />
        {text}
      </button>
    </div>
  );
}

function TagsRow({ node, set }: { node: LNode; set: (p: Partial<LNode>, label: string) => void }) {
  const nodes = useStore((s) => s.nodes);
  const [text, setText] = useState('');
  const [typing, setTyping] = useState(false);
  // 用过的标签，用得多的在前：点一下就加上，不用打字
  const used = useMemo(() => {
    const n = new Map<string, number>();
    for (const x of Object.values(nodes)) for (const t of x.tags) n.set(t, (n.get(t) ?? 0) + 1);
    return [...n].sort((a, b) => b[1] - a[1]).map(([t]) => t);
  }, [nodes]);
  const rest = used.filter((t) => !node.tags.includes(t) && t.includes(text.trim().replace(/^#/, ''))).slice(0, 8);
  const add = (list: string[]) => {
    const tags = [...new Set([...node.tags, ...list])];
    if (tags.length !== node.tags.length) set({ tags }, '改标签');
    setText('');
  };
  return (
    <Row label="标签" stack>
      <div className="chips wrap">
        {node.tags.map((t) => (
          <button key={t} className="chip on" aria-label={`去掉标签 ${t}`} onClick={() => set({ tags: node.tags.filter((x) => x !== t) }, '改标签')}>
            #{t}
            <X size={13} strokeWidth={1.8} />
          </button>
        ))}
        <input
          className="in"
          value={text}
          placeholder={node.tags.length ? '再加一个' : '加标签'}
          spellCheck={false}
          enterKeyHint="done"
          onChange={(e) => setText(e.target.value)}
          // 等这一下点完再冒出建议：点着的时候面板变高，手指就点到别处去了
          onFocus={(e) => {
            const el = e.currentTarget;
            setTimeout(() => setTyping(document.activeElement === el));
          }}
          onBlur={() => {
            setTyping(false);
            if (text.trim()) add(parseTags(text));
          }}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
            e.preventDefault();
            if (text.trim()) add(parseTags(text));
            else e.currentTarget.blur();
          }}
        />
      </div>
      {typing && rest.length > 0 && (
        <div className="chips scroll" {...keepFocus}>
          {rest.map((t) => (
            <button key={t} className="chip" onClick={() => add([t])}>
              #{t}
            </button>
          ))}
        </div>
      )}
    </Row>
  );
}

function LinksRow({ node, set }: { node: LNode; set: (p: Partial<LNode>, label: string) => void }) {
  const add = (raw: string) => {
    const url = normalizeUrl(raw);
    if (!url) return raw.trim() ? st().showToast('这不像一个链接') : undefined;
    if (!node.links.some((l) => l.url === url)) set({ links: [...node.links, { url, title: '' }] }, '加链接');
  };
  return (
    <Row label="链接" stack>
      {node.links.map((l) => (
        <div key={l.url} className="link">
          <button className="link-open" onClick={() => openLink(l.url)}>
            <Link2 size={15} strokeWidth={1.6} />
            <span>{l.title || displayUrl(l.url)}</span>
          </button>
          <button className="ib" aria-label="去掉这个链接" onClick={() => set({ links: node.links.filter((x) => x.url !== l.url) }, '去掉链接')}>
            <X size={16} strokeWidth={1.6} />
          </button>
        </div>
      ))}
      <Field key={node.links.length} value="" onSave={add} type="url" inputMode="url" autoCapitalize="none" placeholder="粘贴链接" />
    </Row>
  );
}

export function Attrs({ id }: { id: string }) {
  const node = useStore((s) => s.nodes[id]);
  /** 没定日子的：大概什么时候 */
  const when = useStore((s) => (s.nodes[id]?.date === null ? whenOf(rootOf(s.nodes, id)) : null));
  /** 边写边填的：算在正在写的这一次里 */
  const quick = useStore((s) => s.quickId === id);
  const group = useStore((s) => (s.quickId === id ? s.editGroup : null));
  const today = useToday();
  const [open, setOpen] = useState<'date' | 'deadline' | null>(null);
  const titleRef = useRef<HTMLTextAreaElement>(null);
  const [title, setTitle] = useDraft(node?.title ?? '', titleRef);
  const noteRef = useRef<HTMLTextAreaElement>(null);
  const [note, setNote] = useDraft(node?.note ?? '', noteRef);
  /** 转滚轮选时刻，每停一下就改一次：从第一下到收起合成一次，撤销一下就回去 */
  const wheel = useRef('');
  // 被撤销掉了、删掉了：没有东西可改了
  const gone = !node;
  useEffect(() => {
    if (gone) closeSheet();
  }, [gone]);
  if (!node) return null;

  const set = (patch: Partial<LNode>, label: string, g = group) => st().updateNode(id, patch, label, g);
  const has = (a: Parameters<typeof supports>[1]) => supports(node.type, a);
  const pickDate = (k: string) => {
    if (k !== node.date) st().changeDate(id, k, group);
    setOpen(null);
  };
  const pickDeadline = (deadline: string) => {
    set({ deadline }, '改截止日期');
    setOpen(null);
  };
  const preset = presetOf(node.repeat);
  const at = new Date(node.createdAt);

  return (
    <Frame
      title="属性"
      side={
        <button className="ok" onClick={closeSheet}>
          完成
        </button>
      }
    >
      {!quick && (
        <div className="grow title-in" data-text={(title || EDIT_HINT) + ' '}>
          <textarea
            ref={titleRef}
            value={title}
            rows={1}
            placeholder={EDIT_HINT}
            spellCheck={false}
            enterKeyHint="done"
            onChange={(e) => setTitle(fitTitle(node.type, e.target.value))}
            onKeyDown={(e) => onEnter(e, node.type, () => noteRef.current?.focus())}
            onBlur={() => {
              const t = title.replace(/\s+$/, '');
              if (t !== node.title) set({ title: t }, '改正文');
            }}
          />
          {node.type === 'text' && (
            <button className="ib nl" aria-label="换行" {...keepFocus} onClick={() => newline((v) => setTitle(fitTitle(node.type, v)))}>
              <CornerDownLeft size={17} strokeWidth={1.6} />
            </button>
          )}
        </div>
      )}
      <div className="seg" role="radiogroup" aria-label="类型">
        <Thumb n={TYPES.length} at={TYPES.indexOf(node.type)} />
        {TYPES.map((t) => {
          const Icon = TYPE_ICON[t];
          return (
            <button key={t} role="radio" aria-checked={node.type === t} className={node.type === t ? 'on' : undefined} onClick={() => set({ type: t }, '改类型')}>
              <Icon size={16} strokeWidth={1.6} />
              {TYPE_LABEL[t]}
            </button>
          );
        })}
      </div>

      <Row label="备注" stack>
        <div className="grow note-in" data-text={(note || NOTE_MORE) + ' '}>
          <textarea
            ref={noteRef}
            value={note}
            rows={1}
            aria-label="备注"
            placeholder={NOTE_MORE}
            spellCheck={false}
            enterKeyHint="done"
            onChange={(e) => setNote(e.target.value)}
            onKeyDown={(e) => onEnter(e)}
            onBlur={() => {
              const v = note.replace(/\s+$/, '');
              if (v !== node.note) set({ note: v }, '改备注');
            }}
          />
          <button className="ib nl" aria-label="换行" {...keepFocus} onClick={() => newline(setNote)}>
            <CornerDownLeft size={17} strokeWidth={1.6} />
          </button>
        </div>
      </Row>
      <Row label="日期">
        <DatePick value={node.date} open={open === 'date'} setOpen={(v) => setOpen(v ? 'date' : null)} onPick={pickDate} />
      </Row>
      {open === 'date' && (
        <div className="inset">
          <Month value={node.date} onPick={pickDate} />
          <TypeDate was={node.date} onPick={pickDate} />
          {node.date && (
            <button
              className="plain"
              onClick={() => {
                closeSheet();
                st().undateMany([id]);
              }}
            >
              移到未定
            </button>
          )}
        </div>
      )}
      {when !== null && (
        <Row label="大概">
          <div className="seg slim" role="radiogroup" aria-label="大概什么时候">
            <Thumb n={WHENS.length} at={WHENS.findIndex((w) => w.col === when)} />
            {WHENS.map((w) => (
              <button key={w.col} role="radio" aria-checked={when === w.col} className={when === w.col ? 'on' : undefined} onClick={() => st().setWhen([id], w.col, group)}>
                {w.label}
              </button>
            ))}
          </div>
        </Row>
      )}

      {has('time') && (
        <Row label="时刻">
          <div className="chips">
            <label className={`chip pick${node.time ? ' on' : ''}`}>
              {node.time ?? '没定'}
              <input
                type="time"
                value={node.time ?? ''}
                aria-label="时刻"
                onChange={(e) => {
                  wheel.current = wheel.current || `time:${id}:${Date.now()}`;
                  set({ time: e.target.value || null }, '改时刻', group ?? wheel.current);
                }}
                onBlur={() => (wheel.current = '')}
                onClick={showPicker}
              />
            </label>
            {node.time ? (
              <button className="ib" aria-label="去掉时刻" onClick={() => set({ time: null }, '清除时刻')}>
                <X size={16} strokeWidth={1.6} />
              </button>
            ) : (
              <Field value="" aria-label="打字写时刻" placeholder="或者打字：8pm" autoCapitalize="none" onSave={(v) => saveTyped(parseTime(v), '认不出这个时刻', (time) => set({ time }, '改时刻'))} />
            )}
          </div>
        </Row>
      )}

      {/* 没定日子的先不说重复：没有日子就不知道从哪天算起 */}
      {has('repeat') && node.date && (
        <Row label="重复">
          <div className="chips">
            <label className={`chip pick${node.repeat ? ' on' : ''}`}>
              {node.repeat ? repeatLabel(node.repeat) : '不重复'}
              <select
                value={preset}
                aria-label="重复"
                onChange={(e) => {
                  const repeat = ruleFromPreset(e.target.value as RepeatPreset, node.date ?? today, node.repeat?.interval ?? 2);
                  set({ repeat }, repeat ? '设置重复' : '取消重复');
                }}
              >
                {PRESETS.map((p) => (
                  <option key={p} value={p}>
                    {PRESET_LABEL[p]}
                  </option>
                ))}
              </select>
            </label>
            {preset === 'everyN' && node.repeat && (
              <div className="step">
                {([-1, 1] as const).map((d) => {
                  const n = (node.repeat?.interval ?? 2) + d;
                  return (
                    <button key={d} className="ib" aria-label={d < 0 ? '少一天' : '多一天'} disabled={n < 2 || n > 365} onClick={() => node.repeat && set({ repeat: { ...node.repeat, interval: n } }, '改重复')}>
                      {d < 0 ? <Minus size={16} strokeWidth={1.8} /> : <Plus size={16} strokeWidth={1.8} />}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </Row>
      )}

      {has('location') && (
        <Row label="地点">
          <Field value={node.location} placeholder="在哪" onSave={(v) => set({ location: v.trim() }, '改地点')} />
        </Row>
      )}
      {has('price') && (
        <Row label="单价">
          <div className="pair">
            <Field value={node.price === null ? '' : String(node.price)} placeholder="元" inputMode="decimal" onSave={(v) => saveNumber(v, (price) => set({ price }, '改单价'))} />
            <span className="f-label">数量</span>
            <Field value={node.qty === null ? '' : String(node.qty)} placeholder="1" inputMode="decimal" onSave={(v) => saveNumber(v, (qty) => set({ qty }, '改数量'))} />
          </div>
        </Row>
      )}
      {has('priority') && (
        <Row label="优先级">
          <div className="seg slim" role="radiogroup" aria-label="优先级">
            <Thumb n={4} at={node.priority} />
            {(['无', '!', '!!', '!!!'] as const).map((label, v) => (
              <button key={v} role="radio" aria-checked={node.priority === v} className={node.priority === v ? 'on' : undefined} onClick={() => set({ priority: v as Priority }, '改优先级')}>
                {label}
              </button>
            ))}
          </div>
        </Row>
      )}
      {has('deadline') && (
        <Row label="截止">
          <div className="chips">
            <button className={`chip${node.deadline ? ' on' : ''}${open === 'deadline' ? ' open' : ''}`} aria-expanded={open === 'deadline'} onClick={() => setOpen(open === 'deadline' ? null : 'deadline')}>
              <Flag size={15} strokeWidth={1.6} />
              {node.deadline ? dayLabel(node.deadline, today) : '没有'}
            </button>
            {node.deadline && (
              <button className="ib" aria-label="去掉截止" onClick={() => set({ deadline: null }, '清除截止日期')}>
                <X size={16} strokeWidth={1.6} />
              </button>
            )}
          </div>
        </Row>
      )}
      {open === 'deadline' && (
        <div className="inset">
          <Month value={node.deadline} near={node.date} onPick={pickDeadline} />
          <TypeDate was={node.deadline ?? node.date} onPick={pickDeadline} />
        </div>
      )}

      <Row label="颜色">
        <Dots value={node.color} onPick={(color) => set({ color }, '改颜色')} />
      </Row>
      <TagsRow node={node} set={set} />
      <LinksRow node={node} set={set} />

      {!quick && (
        <footer className="sheet-foot">
          <span>{`${shortDate(toKey(at), today)} ${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')} 记下`}</span>
          <button
            className="plain danger"
            onClick={() => {
              closeSheet();
              st().deleteNodes([id]);
            }}
          >
            <Trash2 size={16} strokeWidth={1.6} />
            删除
          </button>
        </footer>
      )}
    </Frame>
  );
}

/** 七个颜色；再点一次现在的颜色就是去掉 */
export function Dots({ value, onPick }: { value: LNode['color']; onPick: (c: LNode['color']) => void }) {
  return (
    <div className="dots" role="radiogroup" aria-label="颜色">
      {COLORS.map((c) => (
        <button key={c} role="radio" aria-checked={value === c} aria-label={COLOR_LABEL[c]} style={{ '--c': `var(--c-${c})` } as React.CSSProperties} className={value === c ? 'on' : undefined} onClick={() => onPick(value === c ? null : c)} />
      ))}
    </div>
  );
}

/** 认不出来的（undefined）说一声，留着让人改 */
function saveTyped<T>(v: T | undefined, bad: string, save: (v: T) => void) {
  if (v === undefined) st().showToast(bad);
  else save(v);
}
const saveNumber = (raw: string, save: (v: number | null) => void) => saveTyped(parseNumber(raw), '这里填数字', save);

/** 月历下面：远的日子不用翻，打字。was：原来是哪天，没写年份的按它算 */
function TypeDate({ was, onPick }: { was: string | null; onPick: (k: string) => void }) {
  const today = useToday();
  return (
    <Field value="" aria-label="打字写日期" placeholder="或者打字：27/01/12、下周五" onSave={(v) => saveTyped(parseDate(v, today, was), '认不出这个日期', (k) => k && onPick(k))} />
  );
}

/** 电脑上的浏览器要点到小图标才弹时间选择；手机上本来就会弹 */
function showPicker(e: React.MouseEvent<HTMLInputElement>) {
  if (!matchMedia('(hover: hover)').matches) return;
  try {
    e.currentTarget.showPicker();
  } catch {
    /* 不支持就算了 */
  }
}
