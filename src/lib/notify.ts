// 系统通知。桌面程序直接发；网页要先问过用户，而且只有加密的地址（或者就在本机）浏览器才让发。

import { isTauri } from '../persist/env';

/** 这里发不发得了：发不了就不给这个选项 */
export const canNotify = isTauri || (typeof Notification !== 'undefined' && isSecureContext);

/** 准不准发 */
export const mayNotify = (): boolean => isTauri || (canNotify && Notification.permission === 'granted');

/** 网页问一句准不准发。以前点过「不准」的，浏览器不会再问 */
export const askNotify = async (): Promise<boolean> => mayNotify() || (canNotify && (await Notification.requestPermission()) === 'granted');

export async function notify(title: string, body: string): Promise<void> {
  try {
    if (isTauri) {
      const n = await import('@tauri-apps/plugin-notification');
      let ok = await n.isPermissionGranted();
      if (!ok) ok = (await n.requestPermission()) === 'granted';
      if (ok) n.sendNotification({ title, body });
    } else if (mayNotify()) {
      const n = new Notification(title, { body, icon: 'icon-192.png' });
      // 点了就切回这一页（切回来以后定位到那一条，见 useReminders）
      n.onclick = () => {
        window.focus();
        n.close();
      };
    }
  } catch {
    /* 通知失败不影响别的 */
  }
}
