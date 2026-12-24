// 设置：左边分类，右边一项一行。改了马上生效，没有「保存」。
// 点外面、按 Esc 关掉。上面的顶栏露着：窗口还能拖、能最小化。

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Database, Info, Keyboard, Move, RefreshCw, Search, SlidersHorizontal, X } from 'lucide-react';
import { useExit } from '../../hooks/useExit';
import { refs } from '../../store/refs';
import { useStore, type SettingsPage } from '../../store/store';
import { useTrouble } from '../../sync/session';
import { About } from './About';
import { Data } from './Data';
import { General } from './General';
import { Keys } from './Keys';
import { Roam } from './Roam';
import { Asking, wordsOf } from './rows';
import { Sync } from './Sync';
import '../../styles/settings.css';

interface Page {
  id: SettingsPage;
  name: string;
  Icon: typeof Info;
  Body: () => React.ReactNode;
}

const PAGES: Page[][] = [
  [
    { id: 'general', name: '通用', Icon: SlidersHorizontal, Body: General },
    { id: 'roam', name: '画布漫游', Icon: Move, Body: Roam },
    { id: 'keys', name: '快捷键', Icon: Keyboard, Body: Keys },
  ],
  [
    { id: 'sync', name: '同步', Icon: RefreshCw, Body: Sync },
    { id: 'data', name: '数据', Icon: Database, Body: Data },
  ],
  [{ id: 'about', name: '关于', Icon: Info, Body: About }],
];
const ALL = PAGES.flat();
const at = (id: SettingsPage) => ALL.findIndex((p) => p.id === id);

const close = () => useStore.getState().closeSettings();
const go = (id: SettingsPage) => useStore.getState().openSettings(id);

/** 左边那一列。选中的底色从旧的滑到新的 */
function Side({ page, searching, onPick }: { page: SettingsPage; searching: boolean; onPick: (id: SettingsPage) => void }) {
  const trouble = useTrouble();
  const nav = useRef<HTMLElement>(null);
  const [y, setY] = useState<number | null>(null);
  useLayoutEffect(() => setY(nav.current?.querySelectorAll('button')[at(page)].offsetTop ?? null), [page]);
  return (
    <nav
      className="set-nav"
      role="tablist"
      aria-orientation="vertical"
      aria-label="设置分类"
      ref={nav}
      onKeyDown={(e) => {
        const to = ALL[at(page) + (e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : NaN)];
        if (!to) return;
        e.preventDefault();
        onPick(to.id);
        nav.current?.querySelectorAll('button')[at(to.id)].focus();
      }}
    >
      {y !== null && <i className="set-thumb" aria-hidden="true" style={{ transform: `translateY(${y}px)`, opacity: searching ? 0 : 1 }} />}
      {PAGES.map((group, i) => (
        <div key={i} className="set-nav-group">
          {group.map(({ id, name, Icon }) => (
            <button key={id} type="button" role="tab" aria-selected={id === page && !searching} tabIndex={id === page ? 0 : -1} title={name} onClick={() => onPick(id)}>
              <Icon size={16} strokeWidth={1.5} />
              <span>{name}</span>
              {id === 'sync' && trouble && <i className="dot-bad" title={trouble} />}
            </button>
          ))}
        </div>
      ))}
    </nav>
  );
}

/** 搜的时候：对得上的都列出来，按哪一页分开 */
function Found({ text }: { text: string }) {
  const words = useMemo(() => wordsOf(text), [text]);
  return (
    <>
      {ALL.map(({ id, name, Icon, Body }) => (
        <section key={id} className="set-found">
          <h2>
            <Icon size={14} strokeWidth={1.5} />
            {name}
          </h2>
          <Asking value={{ words, under: name }}>
            <Body />
          </Asking>
        </section>
      ))}
      <p className="set-none">没有找到</p>
    </>
  );
}

function Panel({ page }: { page: SettingsPage }) {
  const veil = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const find = useRef<HTMLInputElement>(null);
  const [text, setText] = useState('');
  const searching = text.trim() !== '';
  useExit(veil, 200);

  // 换了一页，从头看起
  const body = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (body.current) body.current.scrollTop = 0;
  }, [page, searching]);

  // 换页时新的一页从要去的那边过来
  const [last, setLast] = useState({ page, dir: 0 });
  if (last.page !== page) setLast({ page, dir: Math.sign(at(page) - at(last.page)) });

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    panel.current?.focus({ preventScroll: true });

    // 先于全局快捷键收到。录新键的时候、速查盖在上面的时候，Esc 归它们
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing || refs.recording || useStore.getState().help) return;
      e.stopPropagation();
      const input = find.current;
      if (!input?.value) return close();
      setText('');
      input.focus();
    };
    const outside = (e: PointerEvent) => {
      const el = e.target as HTMLElement;
      if (el.closest('.settings, .settings-btn, .winctl, .help-backdrop, .toast')) return;
      // 顶栏空着的地方是拖窗口的
      if (el.closest('.topbar') && !el.closest('button, input')) return;
      close();
    };
    window.addEventListener('keydown', esc, true);
    window.addEventListener('pointerdown', outside);
    return () => {
      window.removeEventListener('keydown', esc, true);
      window.removeEventListener('pointerdown', outside);
      if (before?.isConnected) before.focus({ preventScroll: true });
    };
  }, []);

  /** Tab 只在设置里面转 */
  const onTab = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'Tab') return;
    const all = [...e.currentTarget.querySelectorAll<HTMLElement>('button, input')].filter((x) => x.tabIndex >= 0 && x.checkVisibility() && !x.matches(':disabled, [inert] *'));
    const [first, end] = [all[0], all[all.length - 1]];
    const now = document.activeElement;
    const to = e.shiftKey ? (now === first || now === panel.current ? end : null) : now === end ? first : null;
    if (!to) return;
    e.preventDefault();
    to.focus();
  };

  const { Body } = ALL[at(page)];
  return (
    <div className="settings-veil" ref={veil} data-no-canvas>
      <div className="settings" role="dialog" aria-modal="true" aria-label="设置" tabIndex={-1} ref={panel} onKeyDown={onTab}>
        <header className="set-head">
          <h1>设置</h1>
          <button type="button" className="icon-btn" title="关闭" aria-label="关闭设置" onClick={close}>
            <X size={16} strokeWidth={1.5} />
          </button>
        </header>
        <div className="set-side">
          <label className="set-find">
            <Search size={14} strokeWidth={1.5} />
            <input ref={find} value={text} placeholder="搜索" aria-label="搜索设置" spellCheck={false} onChange={(e) => setText(e.target.value)} />
          </label>
          <Side
            page={page}
            searching={searching}
            onPick={(id) => {
              setText('');
              go(id);
            }}
          />
        </div>
        <div className="set-body" ref={body}>
          <div key={searching ? 'find' : page} className="set-page" style={{ '--dir': searching ? 0 : last.dir } as React.CSSProperties}>
            {searching ? <Found text={text} /> : <Body />}
          </div>
        </div>
      </div>
    </div>
  );
}

export function Settings() {
  const page = useStore((s) => s.settings);
  return page && <Panel page={page} />;
}
