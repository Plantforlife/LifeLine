import { useEffect, useRef } from 'react';
import { flushSaves, useStore } from './store/store';
import { useKeyboard } from './hooks/useKeyboard';
import { useReminders } from './hooks/useReminders';
import { isTauri, repo } from './persist/repo';
import { paintSkin, watchSkin } from './lib/skin';
import { TopBar } from './components/TopBar';
import { Canvas } from './components/Canvas';
import { Toast } from './components/Toast';
import { ErrorBoundary, LoadError } from './components/Fallbacks';
import { Help } from './components/Help';

/** 关窗口前最多等这么久，等没存完的改动写完 */
const CLOSE_WAIT = 3000;

export default function App() {
  const loaded = useStore((s) => s.loaded);
  const loadError = useStore((s) => s.loadError);
  const themePref = useStore((s) => s.themePref);

  useEffect(() => {
    useStore.getState().load();
  }, []);

  // 每天第一次打开时自动备份（桌面版）
  useEffect(() => {
    if (!loaded) return;
    repo.autoBackup().catch((e) => useStore.getState().showToast('自动备份失败：' + (e instanceof Error ? e.message : String(e))));
  }, [loaded]);

  // 换主题时整页淡过去（第一次打开不淡）
  const themeOnce = useRef(true);
  useEffect(() => {
    const root = document.documentElement;
    if (themeOnce.current) {
      themeOnce.current = false;
      root.setAttribute('data-theme', themePref);
      paintSkin();
      return;
    }
    const apply = () => {
      root.setAttribute('data-theme', themePref);
      paintSkin();
    };
    // 旧画面拍一张照，新主题直接换好，照片淡出：整页只动两张图。让每个元素各自变色的话，满屏卡片一帧要算五六十毫秒
    // （窗口最小化时不淡，直接换好，这时 ready 会报错，不用管）
    if (document.startViewTransition) document.startViewTransition(apply).ready.catch(() => {});
    else apply();
  }, [themePref]);

  // 影子、虚线框的贴图跟着系统深浅色和屏幕缩放走
  useEffect(watchSkin, []);

  // 屏蔽 WebView 自带的右键菜单和 Ctrl+滚轮整页缩放
  useEffect(() => {
    const menu = (e: MouseEvent) => {
      if (!(e.target as HTMLElement).closest('input, textarea')) e.preventDefault();
    };
    const wheel = (e: WheelEvent) => {
      if (e.ctrlKey) e.preventDefault();
    };
    window.addEventListener('contextmenu', menu);
    window.addEventListener('wheel', wheel, { passive: false });
    return () => {
      window.removeEventListener('contextmenu', menu);
      window.removeEventListener('wheel', wheel);
    };
  }, []);

  // 关窗口（关闭按钮、Alt+F4、任务栏）前：先把正在输入的内容提交，等保存写完再关
  useEffect(() => {
    if (!isTauri) return;
    let un: (() => void) | null = null;
    let alive = true;
    import('@tauri-apps/api/window').then(({ getCurrentWindow }) =>
      getCurrentWindow()
        .onCloseRequested(async () => {
          (document.activeElement as HTMLElement | null)?.blur?.();
          useStore.getState().commitEdit();
          await Promise.race([flushSaves(), new Promise((r) => setTimeout(r, CLOSE_WAIT))]);
        })
        .then((f) => {
          if (alive) un = f;
          else f();
        }),
    );
    return () => {
      alive = false;
      un?.();
    };
  }, []);

  useKeyboard();
  useReminders();

  return (
    <div className="app">
      <ErrorBoundary bar>
        <TopBar />
      </ErrorBoundary>
      <main className="stage">
        <ErrorBoundary>{loadError ? <LoadError message={loadError} /> : loaded && <Canvas />}</ErrorBoundary>
      </main>
      <Toast />
      <Help />
    </div>
  );
}
