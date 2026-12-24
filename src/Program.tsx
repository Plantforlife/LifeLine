// 桌面程序：界面外面的那些事。打开时读数据、每天备份一份、登录过就接着同步；关窗口前先把东西存好。

import { useEffect } from 'react';
import App from './App';
import { isTauri, repo } from './persist/repo';
import { flushSaves, useStore } from './store/store';
import { push, resume, wake } from './sync/session';

/** 关窗口前最多等这么久，等没存完的改动写完 */
const CLOSE_WAIT = 3000;
/** 存完以后，再等这么久把没送的送到服务器；送不完也没事，下次打开接着送 */
const PUSH_WAIT = 1500;

export function Program() {
  const loaded = useStore((s) => s.loaded);

  useEffect(() => {
    useStore.getState().load();
  }, []);

  useEffect(() => {
    if (!loaded) return;
    // 每天第一次打开时自动备份
    repo.autoBackup().catch((e) => useStore.getState().showToast('自动备份失败：' + (e instanceof Error ? e.message : String(e))));
    // 登录过的话，数据读好以后接着和服务器对
    resume().catch(() => {});
  }, [loaded]);

  useEffect(() => {
    window.addEventListener('online', wake);
    return () => window.removeEventListener('online', wake);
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
          await push(PUSH_WAIT);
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

  return <App />;
}
