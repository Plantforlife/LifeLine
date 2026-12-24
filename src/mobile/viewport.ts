// 窗口有多高。
// 键盘弹出来时 iOS 不改页面高度，只把看得见的那块缩小、往下挪。整个界面跟着这一块走，工具条就正好贴在键盘上。
// 只在打字时跟：iOS 26 收起键盘以后，这个位置有时回不到原处，不打字时一律占满整屏。

import { useEffect, useState } from 'react';
import { useStore } from '../store/store';
import { makeRoom } from './scroll';

/** 键盘至少有这么高才算开着 */
const MIN_KEYBOARD = 120;

const isField = (el: Element | null): boolean =>
  !!el && (el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && !/^(checkbox|radio|button|date|time)$/.test((el as HTMLInputElement).type)));

/** 安全区：上面是状态栏，下面是横条 */
export function insets(): { top: number; bottom: number } {
  const probe = document.createElement('i');
  probe.style.cssText = 'position:fixed;visibility:hidden;padding:env(safe-area-inset-top) 0 env(safe-area-inset-bottom)';
  document.body.append(probe);
  const { paddingTop, paddingBottom } = getComputedStyle(probe);
  probe.remove();
  return { top: parseFloat(paddingTop), bottom: parseFloat(paddingBottom) };
}

/**
 * iPhone 打字时，键盘上面总有系统自己的一条：上下箭头和 ✓。网页关不掉它（WebKit 里只要是能打字的格子就给，没有开关，
 * 只有 App 能去掉）。点 ✓ 就是收起键盘，和我们的「完成」是一回事，所以在 iPhone 上不再放一个。iPad 没有这一条
 */
export const systemDone = /iPhone|iPod/.test(navigator.userAgent);

/** 苹果手机上从主屏幕打开的（只有 Safari 有这个属性） */
const onHome = (): boolean => !!(navigator as Navigator & { standalone?: boolean }).standalone;
/** 从主屏幕打开的。iOS 26 上 display-mode 有时答错，先问它自己的 */
export const installed = (): boolean => onHome() || matchMedia('(display-mode: standalone)').matches;

/** 窗口正好比屏幕矮了一个状态栏，可状态栏又归我们画：底下空着一条，画什么都画不进去 */
function isShort(): boolean {
  if (!installed() || innerWidth > innerHeight) return false;
  const { top } = insets();
  return top > 0 && Math.abs(Math.max(screen.width, screen.height) - innerHeight - top) < 8;
}

/** 推一下以后隔多久再看。系统自己撑开也要零点几秒，别急着认定撑不开 */
const STEPS = [400, 500, 900];

/**
 * iOS 26 起，从主屏幕打开时窗口有时比屏幕矮一个状态栏（WebKit 313800），底栏悬在半空。
 * 整页比窗口高，系统就会把窗口撑到全屏，mobile.css 里 html 的 min-height 管这个；
 * 没撑开的在这里再推几下。还是不行就记下来：底下反正空着，不用再给横条让一次地方。
 */
function fillScreen(): () => void {
  const root = document.documentElement;
  let timer = 0;
  let step = 0;
  const look = () => {
    clearTimeout(timer);
    // 正在打字时别动，键盘会跟着跳
    if (isField(document.activeElement)) return;
    if (!isShort()) return root.removeAttribute('data-short');
    if (step >= STEPS.length) return root.setAttribute('data-short', '');
    root.style.minHeight = 'calc(100lvh + 1px)';
    // 头一回推一下就放手；放手又缩回去的，后面就一直撑着（多出来的 1px 滚不动，看不出来）
    if (!step) requestAnimationFrame(() => requestAnimationFrame(() => (root.style.minHeight = '')));
    timer = window.setTimeout(look, STEPS[step++]);
  };
  const again = () => {
    clearTimeout(timer);
    timer = window.setTimeout(look, 120);
  };
  look();
  addEventListener('resize', again);
  addEventListener('pageshow', again);
  document.addEventListener('visibilitychange', again);
  document.addEventListener('focusout', again);
  return () => {
    clearTimeout(timer);
    removeEventListener('resize', again);
    removeEventListener('pageshow', again);
    document.removeEventListener('visibilitychange', again);
    document.removeEventListener('focusout', again);
  };
}

/** 登录、改密码：屏幕矮的时候，正在填的那格连同下面的按钮要露在键盘上面。时间轴上正在写的那张另有安排 */
const showField = () => document.activeElement?.closest('.blank, .pw .in')?.scrollIntoView({ block: 'nearest' });

/** 返回工具条能不能露出来：键盘到位了，或者等了一会儿没有键盘（接了实体键盘、在电脑上看） */
export function useKeyboard(shell: React.RefObject<HTMLElement | null>): boolean {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const vv = window.visualViewport;
    let timer = 0;
    let typing = false;
    const place = () => {
      const el = shell.current;
      if (!el) return;
      const open = typing && !!vv && window.innerHeight - vv.height > MIN_KEYBOARD;
      const was = el.hasAttribute('data-keyboard');
      el.style.setProperty('--h', open ? `${vv.height}px` : '100%');
      el.style.setProperty('--y', open ? `${vv.offsetTop}px` : '0px');
      el.toggleAttribute('data-keyboard', open);
      if (open) setReady(true);
      // 键盘多高弹出来才知道：正在写的那张要是还被盖着，再往上挪一点
      const { editingId, quickId } = useStore.getState();
      if (open && !was && editingId && !quickId) makeRoom(editingId);
      if (open && !was) showField();
      // 看得见的那块挪回原处：有的版本收起键盘以后页面会停在挪过的位置上
      if (!typing && window.scrollY) window.scrollTo(0, 0);
    };
    const sync = () => {
      typing = isField(document.activeElement);
      clearTimeout(timer);
      if (typing) timer = window.setTimeout(() => setReady(true), 420);
      else setReady(false);
      place();
      if (shell.current?.hasAttribute('data-keyboard')) showField();
    };
    // 从一个输入框换到另一个时，中间有一瞬间哪个都没选中：等一下再看
    const soon = () => setTimeout(sync, 0);
    document.addEventListener('focusin', sync);
    document.addEventListener('focusout', soon);
    vv?.addEventListener('resize', place);
    vv?.addEventListener('scroll', place);
    place();
    return () => {
      clearTimeout(timer);
      document.removeEventListener('focusin', sync);
      document.removeEventListener('focusout', soon);
      vv?.removeEventListener('resize', place);
      vv?.removeEventListener('scroll', place);
    };
  }, [shell]);
  useEffect(fillScreen, []);
  return ready;
}
