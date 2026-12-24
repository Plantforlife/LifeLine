// 出错时的画面：数据没读出来、界面渲染出错。都不会丢数据——改动在出错之前已经逐条存好了。

import { Component, useEffect, useState, type ErrorInfo, type ReactNode } from 'react';
import { useStore } from '../store/store';
import { isTauri, repo, type DbStatus } from '../persist/repo';
import { WindowControls } from './TopBar';

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** 停在这里，要重新打开才接着用 */
export function Notice({ title, text, error, again }: { title: string; text?: string; error?: string; again: string }) {
  return (
    <div className="fallback">
      <div className="fallback-card" role="alert">
        <div className="fallback-title">{title}</div>
        {error && <p className="fallback-error">{error}</p>}
        {text && <p className="fallback-text">{text}</p>}
        <div className="dialog-actions">
          <button className="btn primary" autoFocus onClick={() => location.reload()}>
            {again}
          </button>
        </div>
      </div>
    </div>
  );
}

/** 数据没读出来 */
export const LoadError = ({ message }: { message: string }) =>
  isTauri ? <DbError message={message} /> : <Notice title="数据没有打开" error={message} text="浏览器没让读存着的数据。服务器上的那份还在，重新打开一般就好了。" again="重新打开" />;

/** 数据库没打开：说明原因，可以重试，换过位置的可以改回默认位置 */
function DbError({ message }: { message: string }) {
  const [status, setStatus] = useState<DbStatus | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    repo.status().then(setStatus).catch(() => {});
  }, [message]);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
      await useStore.getState().load();
    } catch (e) {
      useStore.getState().setLoadError(msg(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fallback">
      <div className="fallback-card" role="alert">
        <div className="fallback-title">数据没有打开</div>
        <p className="fallback-error">{message}</p>
        <p className="fallback-text">
          如果数据放在移动硬盘、U 盘或网络位置上，先确认它连上了再重试。打开之前不会写入任何东西，数据不会丢。
        </p>
        {status?.customDir && (
          <p className="fallback-text">
            「改用默认位置」会改回 %APPDATA%\LifeLine，用的是换位置之前留在那里的那份数据；现在这个位置上的文件不会删，之后可以在设置里再换回来。
          </p>
        )}
        <div className="dialog-actions">
          {status?.customDir && (
            <button className="btn" disabled={busy} onClick={() => run(() => repo.useDefaultLocation())}>
              改用默认位置
            </button>
          )}
          <button className="btn primary" disabled={busy} onClick={() => run(() => repo.retryOpen())}>
            {busy ? '正在打开…' : '重试'}
          </button>
        </div>
      </div>
    </div>
  );
}

interface BoundaryProps {
  /** 顶栏出错时要留一个能拖动、能关的窗口条 */
  bar?: boolean;
  /** 出错了就不画，什么都不说 */
  quiet?: boolean;
  onError?: () => void;
  children: ReactNode;
}

/** 界面渲染出错：不白屏，给出错误信息和重新加载 */
export class ErrorBoundary extends Component<BoundaryProps, { error: Error | null }> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('LifeLine 界面出错', error, info.componentStack);
    this.props.onError?.();
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    if (this.props.quiet) return null;
    if (this.props.bar) {
      return (
        <header className="topbar" data-tauri-drag-region>
          <div className="brand" data-tauri-drag-region>
            LifeLine
          </div>
          <div className="spacer" data-tauri-drag-region />
          <button className="btn" onClick={() => location.reload()}>
            顶栏出错了，重新加载
          </button>
          {isTauri && <WindowControls />}
        </header>
      );
    }
    return (
      <div className="fallback">
        <div className="fallback-card" role="alert">
          <div className="fallback-title">画面出错了</div>
          <p className="fallback-text">出错之前的改动都已经存好了。重新加载通常就能恢复；如果反复出现，记下下面的错误信息。</p>
          <pre className="fallback-error">{String(error.stack ?? error.message ?? error)}</pre>
          <div className="dialog-actions">
            <button className="btn primary" onClick={() => location.reload()}>
              重新加载
            </button>
          </div>
        </div>
      </div>
    );
  }
}
