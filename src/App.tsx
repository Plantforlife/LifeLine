// 电脑上的界面：桌面程序（Program.tsx）和电脑网页（web/desk.tsx）都用这一套。

import { useEffect, useLayoutEffect, useRef } from 'react';
import { useStore } from './store/store';
import { useKeyboard } from './hooks/useKeyboard';
import { usePanKeys } from './hooks/usePanKeys';
import { useReminders } from './hooks/useReminders';
import { hands, useSync, wake } from './sync/session';
import { todayKey } from './lib/dates';
import { paintSkin, watchSkin } from './lib/skin';
import { hasSeen } from './lib/toured';
import { TopBar } from './components/TopBar';
import { Canvas } from './components/Canvas';
import { Toast } from './components/Toast';
import { ErrorBoundary, LoadError } from './components/Fallbacks';
import { Help } from './components/Help';
import { Settings } from './components/settings/Settings';
import { sampleNodes } from './components/tour/sample';
import { Tour } from './components/tour/Tour';

/** 切回来时离上次对好超过这么久，就马上再对一次 */
const STALE = 60_000;

/** 教程自己出错、练手的画布出错：换回自己的，别停在示例里 */
const endTour = () => useStore.getState().endTour();

export default function App() {
  const loaded = useStore((s) => s.loaded);
  const loadError = useStore((s) => s.loadError);
  const themePref = useStore((s) => s.themePref);
  const touring = useStore((s) => s.touring);
  /** 教程里练手：画布上放的是示例 */
  const practice = useStore((s) => s.mine !== null);

  // 第一次打开：一出来就是新手教程，不先闪一下空的时间轴
  const started = useRef(hasSeen());
  useLayoutEffect(() => {
    if (!loaded || started.current) return;
    started.current = true;
    useStore.getState().startTour(sampleNodes(todayKey()));
  }, [loaded]);

  // 鼠标按着的时候，先别把别处改的换上来；切回来了，马上对一次
  useEffect(() => {
    let down = false;
    hands.busy = () => down;
    const mouse = (e: PointerEvent) => {
      down = e.buttons !== 0;
    };
    const up = () => {
      down = false;
    };
    const back = () => {
      const { phase, at } = useSync.getState();
      if (phase !== 'ok' || !at || Date.now() - at > STALE) wake();
    };
    const mice = ['pointerdown', 'pointermove', 'pointerup'] as const;
    for (const k of mice) window.addEventListener(k, mouse, true);
    window.addEventListener('pointercancel', up, true);
    window.addEventListener('blur', up);
    window.addEventListener('focus', back);
    return () => {
      for (const k of mice) window.removeEventListener(k, mouse, true);
      window.removeEventListener('pointercancel', up, true);
      window.removeEventListener('blur', up);
      window.removeEventListener('focus', back);
    };
  }, []);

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

  // 屏蔽浏览器自带的右键菜单和 Ctrl+滚轮整页缩放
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

  useKeyboard();
  usePanKeys();
  useReminders();

  return (
    <div className="app">
      <ErrorBoundary bar>
        <TopBar />
      </ErrorBoundary>
      <main className="stage">
        <ErrorBoundary key={practice ? 'sample' : 'own'} onError={practice ? endTour : undefined}>
          {loadError ? <LoadError message={loadError} /> : loaded && started.current && <Canvas />}
        </ErrorBoundary>
      </main>
      {touring && (
        <ErrorBoundary quiet onError={endTour}>
          <Tour />
        </ErrorBoundary>
      )}
      <Toast />
      <ErrorBoundary bar>
        <Settings />
      </ErrorBoundary>
      <Help />
    </div>
  );
}
