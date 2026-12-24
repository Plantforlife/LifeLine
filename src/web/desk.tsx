// 电脑网页：界面就是桌面程序那一套，外面多一层登录。

import React from 'react';
import ReactDOM from 'react-dom/client';
import App from '../App';
import { ErrorBoundary, Notice } from '../components/Fallbacks';
import { useLinger } from '../hooks/useLinger';
import { isTyping } from '../lib/typing';
import { useStore } from '../store/store';
import { DeskDoor } from './DeskDoor';
import { open, useInside, useMoved } from './live';
import '../styles/app.css';
import './desk.css';

if (import.meta.env.DEV) Object.assign(window, { __lifeline: useStore });

// 文件拖到窗口上松手，浏览器会把这一页换成那个文件。往输入框里拖文字照常
for (const k of ['dragover', 'drop'] as const)
  addEventListener(k, (e) => {
    if (!(e.target as HTMLElement).closest?.('input, textarea')) e.preventDefault();
  });

// Safari：按住卡片或空白处拖过输入框，它当成在框里选字，把焦点也送进去，之后按的键全打在框里。
// 从框里开始按的照常；还没拖、只是按下时送进去的是程序自己要的，也不管
let outside = false;
let away = false;
addEventListener(
  'pointerdown',
  (e) => {
    outside = !isTyping(e.target);
    away = false;
  },
  true,
);
addEventListener('pointermove', (e) => (away = outside && e.buttons > 0), true);
for (const k of ['pointerup', 'pointercancel'] as const) addEventListener(k, () => (outside = away = false), true);
addEventListener('focusin', (e) => {
  if (!away || !isTyping(e.target)) return;
  (e.target as HTMLElement).blur();
  getSelection()?.removeAllRanges();
});

function Desk() {
  const inside = useInside();
  const door = useLinger(inside ? null : 'door', 300);
  if (useMoved()) return <Notice title="在另一个窗口里开着" text="两个窗口一起改会互相盖掉，所以只让后开的那个用。" again="在这里用" />;
  return (
    <>
      {inside && <App />}
      {door.shown && <DeskDoor leaving={door.leaving} />}
    </>
  );
}

open();

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <ErrorBoundary>
      <Desk />
    </ErrorBoundary>
  </React.StrictMode>,
);
