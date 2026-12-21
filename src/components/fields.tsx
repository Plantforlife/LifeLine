// 属性浮层里的字段。文字输入在失焦或回车时保存（不用非按回车），免得每敲一个字都进撤销栈。

import { useEffect, useMemo, useState } from 'react';
import { ExternalLink, Link2, X } from 'lucide-react';
import { useStore } from '../store/store';
import type { LNode } from '../model/types';
import { repo } from '../persist/repo';
import { displayUrl, normalizeUrl } from '../lib/markdown';
import { describeChange, fmtTime, type HistoryEntry } from '../lib/history';

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** 单行输入：失焦或回车时保存 */
export function CommitInput({
  value,
  onCommit,
  placeholder,
  type = 'text',
  width,
  min,
  step,
}: {
  value: string;
  onCommit: (v: string) => void;
  placeholder?: string;
  type?: 'text' | 'number';
  width?: number;
  min?: number;
  step?: number;
}) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  return (
    <input
      className="text-input"
      type={type}
      value={draft}
      min={min}
      step={step}
      placeholder={placeholder}
      spellCheck={false}
      style={width ? { width } : undefined}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => draft !== value && onCommit(draft)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && !e.nativeEvent.isComposing) (e.target as HTMLInputElement).blur();
        else if (e.key === 'Escape') {
          setDraft(value);
          e.stopPropagation();
        }
      }}
    />
  );
}

export function TagsField({ node }: { node: LNode }) {
  const nodes = useStore((s) => s.nodes);
  const [text, setText] = useState('');
  const all = useMemo(() => {
    const set = new Set<string>();
    for (const n of Object.values(nodes)) for (const t of n.tags) set.add(t);
    return [...set].sort();
  }, [nodes]);
  const add = (raw: string) => {
    const tags = raw
      .split(/[,，\s]+/)
      .map((t) => t.replace(/^#/, '').trim())
      .filter(Boolean)
      .filter((t) => !node.tags.includes(t));
    if (tags.length) useStore.getState().updateNode(node.id, { tags: [...node.tags, ...tags] }, '改标签');
    setText('');
  };
  return (
    <div className="row wrap">
      {node.tags.map((t) => (
        <span key={t} className="chip">
          #{t}
          <button aria-label={`去掉标签 ${t}`} onClick={() => useStore.getState().updateNode(node.id, { tags: node.tags.filter((x) => x !== t) }, '改标签')}>
            <X size={12} strokeWidth={1.5} />
          </button>
        </span>
      ))}
      <input
        className="text-input grow"
        list="lifeline-tags"
        value={text}
        placeholder={node.tags.length ? '再加一个' : '加标签，空格分开'}
        spellCheck={false}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => text.trim() && add(text)}
        onKeyDown={(e) => {
          if ((e.key === 'Enter' || e.key === ',') && !e.nativeEvent.isComposing) {
            e.preventDefault();
            add(text);
          }
        }}
      />
      <datalist id="lifeline-tags">
        {all.filter((t) => !node.tags.includes(t)).map((t) => (
          <option key={t} value={t} />
        ))}
      </datalist>
    </div>
  );
}

export function LinksField({ node }: { node: LNode }) {
  const [text, setText] = useState('');
  const st = useStore.getState();
  const add = () => {
    const url = normalizeUrl(text);
    if (!url) {
      if (text.trim()) st.showToast('这不像一个链接');
      return;
    }
    if (!node.links.some((l) => l.url === url)) st.updateNode(node.id, { links: [...node.links, { url, title: '' }] }, '加链接');
    setText('');
  };
  return (
    <div className="list">
      {node.links.map((l) => (
        <div key={l.url} className="list-row">
          <Link2 size={14} strokeWidth={1.5} className="muted-icon" />
          <button className="list-main" title={l.url} onClick={() => repo.openLink(l.url).catch((e) => st.showToast(msg(e)))}>
            {l.title || displayUrl(l.url)}
          </button>
          <ExternalLink size={12} strokeWidth={1.5} className="muted-icon" />
          <button className="icon-btn small" aria-label="去掉这个链接" onClick={() => st.updateNode(node.id, { links: node.links.filter((x) => x.url !== l.url) }, '去掉链接')}>
            <X size={12} strokeWidth={1.5} />
          </button>
        </div>
      ))}
      <input
        className="text-input"
        value={text}
        placeholder="粘贴链接"
        spellCheck={false}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => text.trim() && add()}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
            e.preventDefault();
            add();
          }
        }}
      />
    </div>
  );
}

export function HistoryField({ node }: { node: LNode }) {
  const [items, setItems] = useState<HistoryEntry[] | null | 'loading'>(null);
  const [open, setOpen] = useState(false);
  const load = () => {
    setOpen(true);
    setItems('loading');
    repo
      .history(node.id)
      .then((h) => setItems(h))
      .catch(() => setItems(null));
  };
  useEffect(() => {
    setOpen(false);
    setItems(null);
  }, [node.id]);
  if (!open) {
    return (
      <button className="link-btn" onClick={load}>
        查看修改历史
      </button>
    );
  }
  if (items === 'loading') return <span className="muted">读取中…</span>;
  if (items === null) return <span className="muted">浏览器预览里没有修改历史，桌面版才有</span>;
  if (!items.length) return <span className="muted">还没有记录</span>;
  return (
    <ol className="history">
      {items.map((h, i) => (
        <li key={i}>
          <span className="mono muted">{fmtTime(h.ts)}</span>
          <span>{describeChange(h)}</span>
        </li>
      ))}
    </ol>
  );
}
