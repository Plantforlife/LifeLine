import './persist/oldName';
import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { useStore } from './store/store';
import './styles/tokens.css';
import './styles/app.css';

// 开发预览里方便调试：控制台用 __lifeline.getState() 看状态
if (import.meta.env.DEV) (window as unknown as { __lifeline: typeof useStore }).__lifeline = useStore;

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
