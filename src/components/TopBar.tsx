import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Copy, LocateFixed, Minus, Monitor, Moon, Redo2, Settings2, Square, Sun, Undo2, X } from 'lucide-react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { useStore, type ThemePref } from '../store/store';
import { isTauri, repo, type DataInfo } from '../persist/repo';
import { files } from '../persist/files';
import { overdueIds } from '../model/overdue';
import { useToday } from '../hooks/useToday';
import { MonthNav } from './MonthNav';
import { SearchButton } from './Search';

const noFocus = (e: React.MouseEvent) => e.preventDefault();

const THEME_NEXT: Record<ThemePref, ThemePref> = { dark: 'light', light: 'system', system: 'dark' };
const THEME_LABEL: Record<ThemePref, string> = { system: '跟随系统', light: '浅色', dark: '深色' };

/** 网盘同步目录的特征：数据库放进去可能被同步程序弄坏 */
const CLOUD = /onedrive|icloud|dropbox|google ?drive|坚果云|nutstore|baidunetdisk|百度网盘|synologydrive|阿里云盘/i;

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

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

function SettingsMenu({ onClose }: { onClose: () => void }) {
  const showProgress = useStore((s) => s.showProgress);
  const notifyAtTime = useStore((s) => s.notifyAtTime);
  const [info, setInfo] = useState<DataInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const st = useStore.getState();

  const refresh = () =>
    repo
      .info()
      .then(setInfo)
      .catch((e) => st.showToast('读取数据位置失败：' + msg(e)));

  useEffect(() => {
    refresh();
    const close = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node) && !(e.target as HTMLElement).closest('.settings-btn')) onClose();
    };
    window.addEventListener('pointerdown', close);
    return () => window.removeEventListener('pointerdown', close);
  }, [onClose]);

  const run = async (fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      st.showToast(msg(e));
    } finally {
      setBusy(false);
      refresh();
    }
  };

  const moveData = () =>
    run(async () => {
      const dir = await files.pickFolder('选一个放数据库的文件夹');
      if (!dir) return;
      if (CLOUD.test(dir)) {
        const ok = await files.confirm(
          '这个文件夹看起来是网盘同步目录。网盘可能在数据库写入时同步，把文件弄坏。还是要放在这里吗？',
          '换数据位置',
        );
        if (!ok) return;
      }
      const path = await repo.moveData(dir);
      st.showToast('数据库已移到 ' + path + '（原来的文件还留在原处）');
    });

  const pickBackupDir = () =>
    run(async () => {
      const dir = await files.pickFolder('选一个放备份的文件夹');
      if (!dir) return;
      await repo.setBackupDir(dir);
      st.showToast('备份文件夹已更改');
    });

  const backupNow = () =>
    run(async () => {
      const path = await repo.backupNow();
      st.showToast('已备份到 ' + path);
    });

  const exportJson = () =>
    run(async () => {
      const path = await repo.exportJson(Object.values(useStore.getState().nodes));
      if (path) st.showToast('已导出到 ' + path);
    });

  const importJson = () =>
    run(async () => {
      const list = await repo.importJson();
      if (!list) return;
      const n = st.importNodes(list);
      st.showToast(`导入了 ${n} 项`, 'undo');
    });

  return (
    <div className="menu-pop" ref={ref}>
      <div className="menu-section">显示</div>
      <label className="check-row">
        <input type="checkbox" checked={showProgress} onChange={(e) => st.setShowProgress(e.target.checked)} />
        父节点显示子项进度
      </label>
      <label className="check-row">
        <input type="checkbox" checked={notifyAtTime} onChange={(e) => st.setNotifyAtTime(e.target.checked)} />
        待办、日程到了时刻发系统通知
      </label>
      <button
        className="menu-row"
        onClick={() => {
          onClose();
          st.setHelp(true);
        }}
      >
        鼠标和键盘操作
        <kbd>F1</kbd>
      </button>

      <div className="menu-section">数据</div>
      <div className="menu-item">
        <div className="menu-label">数据库</div>
        <div className="path">{info?.dbPath ?? '…'}</div>
        {info?.supported && (
          <div className="menu-actions">
            <button className="link-btn" disabled={busy} onClick={moveData}>
              换位置…
            </button>
          </div>
        )}
      </div>
      <div className="menu-item">
        <div className="menu-label">自动备份</div>
        {info?.supported ? (
          <>
            <div className="menu-text">每天第一次打开时备份一份，保留最近 {info.keep} 份</div>
            <div className="path">{info.backupDir}</div>
            {info.lastBackup && <div className="menu-text">最近一次：{info.lastBackup}</div>}
            <div className="menu-actions">
              <button className="link-btn" disabled={busy} onClick={backupNow}>
                立即备份
              </button>
              <button className="link-btn" disabled={busy} onClick={pickBackupDir}>
                换文件夹…
              </button>
            </div>
          </>
        ) : (
          <div className="menu-text">浏览器预览里不能备份，桌面版才有</div>
        )}
      </div>
      <div className="menu-item">
        <div className="menu-label">导出和导入</div>
        <div className="menu-actions">
          <button className="link-btn" disabled={busy} onClick={exportJson}>
            导出 JSON…
          </button>
          <button className="link-btn" disabled={busy} onClick={importJson}>
            导入 JSON…
          </button>
        </div>
      </div>
    </div>
  );
}

/** 缩放比例单独一块：缩放、滑动时每一帧都变，别让整个顶栏跟着重画 */
function ZoomLabel() {
  const pct = useStore((s) => Math.round(s.view.zoom * 100));
  return (
    <button className="tool zoom" onMouseDown={noFocus} onClick={() => useStore.getState().resetZoom()} title="Ctrl+滚轮缩放，点一下恢复 100%">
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
  const [settings, setSettings] = useState(false);
  const closeSettings = useCallback(() => setSettings(false), []);
  const st = useStore.getState();
  const ThemeIcon = themePref === 'system' ? Monitor : themePref === 'light' ? Sun : Moon;

  return (
    <header className="topbar" data-tauri-drag-region>
      <div className="brand" data-tauri-drag-region>
        <span className="logo" aria-hidden="true" />
        LifeLine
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
        <button className="tool" onMouseDown={noFocus} onClick={() => st.goToday()} title="回到今天（Home）">
          <LocateFixed size={16} strokeWidth={1.5} />
          今天
        </button>
        <button className="tool" onMouseDown={noFocus} onClick={() => st.undo()} disabled={!canUndo} title="撤销（Ctrl+Z）" aria-label="撤销">
          <Undo2 size={16} strokeWidth={1.5} />
        </button>
        <button className="tool" onMouseDown={noFocus} onClick={() => st.redo()} disabled={!canRedo} title="重做（Ctrl+Y）" aria-label="重做">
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
        <div className="settings-wrap">
          <button className={`tool settings-btn${settings ? ' on' : ''}`} onMouseDown={noFocus} onClick={() => setSettings((v) => !v)} title="设置" aria-label="设置">
            <Settings2 size={16} strokeWidth={1.5} />
          </button>
          {settings && <SettingsMenu onClose={closeSettings} />}
        </div>
      </div>
      {isTauri && <WindowControls />}
    </header>
  );
}
