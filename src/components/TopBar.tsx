import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Copy, LocateFixed, Minus, Monitor, Moon, Redo2, Settings2, Square, Sun, Undo2, X } from 'lucide-react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { useStore, type ThemePref } from '../store/store';
import { isTauri } from '../persist/env';
import { rollKeys } from '../lib/roam';
import { overdueIds } from '../model/overdue';
import { useTips } from '../hooks/useKey';
import { useToday } from '../hooks/useToday';
import { useTrouble } from '../sync/session';
import { MonthNav } from './MonthNav';
import { SearchButton } from './Search';

const noFocus = (e: React.MouseEvent) => e.preventDefault();

const THEME_NEXT: Record<ThemePref, ThemePref> = { dark: 'light', light: 'system', system: 'dark' };
const THEME_LABEL: Record<ThemePref, string> = { system: '跟随系统', light: '浅色', dark: '深色' };

export function WindowControls() {
  const [max, setMax] = useState(false);
  useEffect(() => {
    const win = getCurrentWindow();
    win.isMaximized().then(setMax).catch(() => {});
    const un = win.onResized(() => {
      win.isMaximized().then(setMax).catch(() => {});
    });
    return () => {
      un.then((f) => f()).catch(() => {});
    };
  }, []);
  const win = () => getCurrentWindow();
  return (
    <div className="winctl">
      <button onMouseDown={noFocus} onClick={() => win().minimize()} title="最小化" aria-label="最小化">
        <Minus size={16} strokeWidth={1.5} />
      </button>
      <button onMouseDown={noFocus} onClick={() => win().toggleMaximize()} title={max ? '还原' : '最大化'} aria-label={max ? '还原' : '最大化'}>
        {max ? <Copy size={12} strokeWidth={1.5} /> : <Square size={12} strokeWidth={1.5} />}
      </button>
      <button className="close" onMouseDown={noFocus} onClick={() => win().close()} title="关闭" aria-label="关闭">
        <X size={16} strokeWidth={1.5} />
      </button>
    </div>
  );
}

/** 缩放比例单独一块：缩放、滑动时每一帧都变，别让整个顶栏跟着重画 */
function ZoomLabel() {
  const pct = useStore((s) => Math.round(s.view.zoom * 100));
  const roll = useStore((s) => rollKeys(s.wheel, 'zoom').join('+'));
  return (
    <button className="tool zoom" onMouseDown={noFocus} onClick={() => useStore.getState().resetZoom()} title={`${roll}缩放，点一下恢复 100%`}>
      {pct}%
    </button>
  );
}

export function TopBar() {
  const themePref = useStore((s) => s.themePref);
  const canUndo = useStore((s) => s.undoStack.length > 0);
  const canRedo = useStore((s) => s.redoStack.length > 0);
  const mode = useStore((s) => s.mode);
  const nodes = useStore((s) => s.nodes);
  const testMode = useStore((s) => s.testMode);
  const today = useToday();
  const overdueCount = useMemo(() => overdueIds(nodes, today).length, [nodes, today]);
  // 页签选中的底色：换页签时从旧的滑到新的（逾期数字变了，页签宽度也会变）
  const tabsRef = useRef<HTMLElement>(null);
  const [slide, setSlide] = useState<{ x: number; w: number } | null>(null);
  useLayoutEffect(() => {
    const el = tabsRef.current?.querySelector<HTMLElement>('.tab.active');
    if (el) setSlide((p) => (p?.x === el.offsetLeft && p?.w === el.offsetWidth ? p : { x: el.offsetLeft, w: el.offsetWidth }));
  }, [mode, overdueCount]);
  const settings = useStore((s) => s.settings !== null);
  const trouble = useTrouble();
  const tip = useTips();
  const st = useStore.getState();
  const ThemeIcon = themePref === 'system' ? Monitor : themePref === 'light' ? Sun : Moon;

  return (
    <header className="topbar" data-tauri-drag-region>
      <div className="brand" data-tauri-drag-region>
        <span className="logo" aria-hidden="true" />
        <span className="word" data-tauri-drag-region>
          LifeLine
        </span>
        {testMode && (
          <span className="test-badge" title="用的是临时数据目录（LIFELINE_DATA_DIR），不是正式数据">
            测试数据
          </span>
        )}
      </div>
      <nav className="tabs" data-tauri-drag-region ref={tabsRef}>
        {slide && <span className="tab-slider" style={{ transform: `translateX(${slide.x}px)`, width: slide.w }} />}
        <button className={`tab${mode === 'timeline' ? ' active' : ''}`} onMouseDown={noFocus} onClick={() => st.setMode('timeline')}>
          时间轴
        </button>
        <button className={`tab${mode === 'overdue' ? ' active' : ''}`} onMouseDown={noFocus} onClick={() => st.setMode('overdue')}>
          逾期
          {overdueCount > 0 && (
            <span className="badge" aria-label={`${overdueCount} 项逾期`}>
              {overdueCount > 99 ? '99+' : overdueCount}
            </span>
          )}
        </button>
      </nav>
      <div className="spacer" data-tauri-drag-region />
      <SearchButton />
      <MonthNav />
      <div className="tools">
        <button className="tool" onMouseDown={noFocus} onClick={() => st.goToday()} title={tip('today')}>
          <LocateFixed size={16} strokeWidth={1.5} />
          <span className="word">今天</span>
        </button>
        <button className="tool" onMouseDown={noFocus} onClick={() => st.undo()} disabled={!canUndo} title={tip('undo')} aria-label="撤销">
          <Undo2 size={16} strokeWidth={1.5} />
        </button>
        <button className="tool" onMouseDown={noFocus} onClick={() => st.redo()} disabled={!canRedo} title={tip('redo')} aria-label="重做">
          <Redo2 size={16} strokeWidth={1.5} />
        </button>
        <ZoomLabel />
        <button
          className="tool"
          onMouseDown={noFocus}
          onClick={() => st.setThemePref(THEME_NEXT[themePref])}
          title={`主题：${THEME_LABEL[themePref]}（点击切换）`}
          aria-label="切换主题"
        >
          <ThemeIcon size={16} strokeWidth={1.5} />
        </button>
        <button
          className={`tool settings-btn${settings ? ' on' : ''}${trouble ? ' warn' : ''}`}
          onMouseDown={noFocus}
          onClick={() => (settings ? st.closeSettings() : st.openSettings(trouble ? 'sync' : undefined))}
          title={trouble ? `设置（同步：${trouble}）` : tip('settings')}
          aria-label="设置"
        >
          <Settings2 size={16} strokeWidth={1.5} />
        </button>
      </div>
      {isTauri && <WindowControls />}
    </header>
  );
}
