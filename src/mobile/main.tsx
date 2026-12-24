// 手机布局。数据、规则和电脑上是同一份代码，界面是另外一套。

import React from 'react';
import ReactDOM from 'react-dom/client';
import { useStore } from '../store/store';
import { hands } from '../sync/session';
import { open } from '../web/live';
import { Phone } from './Phone';
import { tl } from './scroll';
import { touching } from './touch';
import { ui, useUI } from './ui';
import './mobile.css';

// 开发时方便调试：控制台用 __lifeline.getState() 看数据，__ui.getState() 看界面状态
if (import.meta.env.DEV) Object.assign(window, { __lifeline: useStore, __ui: useUI });

// 两指捏合是换远近，不是把整页放大（iPhone 不理 user-scalable=no，要在这里拦）
document.addEventListener('gesturestart', (e) => e.preventDefault());

hands.busy = () => touching() || !!ui().drag || tl.gliding;
open();

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <Phone />
  </React.StrictMode>,
);
