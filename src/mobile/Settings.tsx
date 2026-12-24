// 手机上的设置：常用的几样直接在第一页，同步、改密码、关于各是一页，点进去从右边推过来，左上角退回来。

import { ChevronRight, Redo2, RotateCcw, Undo2 } from 'lucide-react';
import { version } from '../../package.json';
import { Thumb } from '../components/parts';
import { useStore, type ThemePref } from '../store/store';
import { isDemo } from '../persist/env';
import { syncText, useSync } from '../sync/session';
import { Account, Password } from './Account';
import { openLayer, redo, undo } from './edit';
import { Frame } from './Sheet';
import { setUI, type SettingsPage } from './ui';
import { goDay } from './scroll';
import { insets, installed } from './viewport';
import { todayKey } from '../lib/dates';
import { seedDemo } from '../web/demo';

const THEMES: [ThemePref, string][] = [
  ['system', '系统'],
  ['light', '浅色'],
  ['dark', '深色'],
];

const go = (at?: SettingsPage) => () => openLayer({ sheet: { kind: 'settings', at } });

/** 点进去还有一页的那种行 */
function Into({ to, name, note, bad }: { to: SettingsPage; name: string; note: string; bad?: boolean }) {
  return (
    <button className={`f into ${to}`} onClick={go(to)}>
      <span className="cut">{name}</span>
      <span className={`f-note${bad ? ' bad' : ''}`}>{note}</span>
      <ChevronRight size={16} strokeWidth={1.8} />
    </button>
  );
}

function Home() {
  const back = useStore((s) => s.undoStack[s.undoStack.length - 1]?.label);
  const forth = useStore((s) => s.redoStack[s.redoStack.length - 1]?.label);
  const theme = useStore((s) => s.themePref);
  const progress = useStore((s) => s.showProgress);
  const sync = useSync();
  const st = useStore.getState();
  return (
    <Frame title="设置">
      <div className="undo">
        <button disabled={!back} onClick={undo}>
          <Undo2 size={18} strokeWidth={1.6} />
          <span className="cut">{back ? `撤销：${back}` : '没有可撤销的'}</span>
        </button>
        <button disabled={!forth} onClick={redo}>
          <Redo2 size={18} strokeWidth={1.6} />
          <span className="cut">{forth ? `重做：${forth}` : '重做'}</span>
        </button>
      </div>
      {sync.user && <Into to="sync" name={sync.user} note={syncText(sync)} bad={sync.phase === 'bad'} />}
      <div className="f">
        <span className="f-wide">外观</span>
        <div className="seg slim" role="radiogroup" aria-label="外观">
          <Thumb n={THEMES.length} at={THEMES.findIndex(([v]) => v === theme)} />
          {THEMES.map(([v, label]) => (
            <button key={v} role="radio" aria-checked={theme === v} className={theme === v ? 'on' : undefined} onClick={() => st.setThemePref(v)}>
              {label}
            </button>
          ))}
        </div>
      </div>
      <label className="f switch">
        <span className="f-wide">卡片上显示子项进度</span>
        <input type="checkbox" role="switch" checked={progress} onChange={(e) => st.setShowProgress(e.target.checked)} />
      </label>
      {isDemo && (
        <button
          className="item"
          onClick={async () => {
            await seedDemo(true);
            useStore.setState({ undoStack: [], redoStack: [], pinnedDay: null });
            await st.load();
            setUI({ sheet: null });
            requestAnimationFrame(() => goDay(todayKey(), true));
            st.showToast('示例数据恢复好了');
          }}
        >
          <RotateCcw size={17} strokeWidth={1.6} />
          恢复示例数据
        </button>
      )}
      <Into to="about" name="关于" note={version} />
      {document.documentElement.hasAttribute('data-short') && <p className="tip">底下空着一条：删掉主屏幕上的图标，用 Safari 重新添加一次。</p>}
    </Frame>
  );
}

function About() {
  const total = useStore((s) => Object.keys(s.nodes).length);
  // 屏幕对不上时好查：窗口大小、安全区、是不是从主屏幕打开的
  const { top, bottom } = insets();
  const facts = [
    ['版本', version],
    ['一共', isDemo ? `${total} 条，都是编的` : `${total} 条`],
    ['打开方式', installed() ? '从主屏幕' : '在浏览器里'],
    ['窗口', `${innerWidth} × ${innerHeight}`],
    ['屏幕', `${screen.width} × ${screen.height}`],
    ['安全区', `上 ${top}，下 ${bottom}`],
  ];
  return (
    <Frame title="关于" back={go()}>
      <div className="about">
        {facts.map(([k, v]) => (
          <div className="f" key={k}>
            <span className="f-wide">{k}</span>
            <span className="f-note">{v}</span>
          </div>
        ))}
        {isDemo && <p className="tip">试用版：改了只留在这台手机上。</p>}
      </div>
    </Frame>
  );
}

export function Settings({ at }: { at?: SettingsPage }) {
  if (at === 'about') return <About />;
  if (at === 'sync')
    return (
      <Frame title="同步" back={go()}>
        <Account onPassword={go('password')} />
      </Frame>
    );
  if (at === 'password')
    return (
      <Frame title="改密码" back={go('sync')}>
        <Password onDone={go('sync')} />
      </Frame>
    );
  return <Home />;
}
