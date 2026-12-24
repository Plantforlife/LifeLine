// 系统剪贴板。Ctrl + C / X / V 走浏览器自己的复制、粘贴事件（hooks/useKeyboard.ts）；菜单里点的、换成别的键的走这里。

import { keysOf } from '../lib/keys';
import type { Placement } from '../model/actions';
import { isTauri } from '../persist/env';
import { useStore } from './store';

/** 放进系统剪贴板。放不进去也不影响在程序里粘贴 */
export function toSystem(text: string) {
  if (navigator.clipboard) {
    navigator.clipboard.writeText(text).catch(() => {});
    return;
  }
  // 没加密的地址（家里的局域网）浏览器不给用上面那个，只能放进输入框里选中了再复制
  const box = document.createElement('textarea');
  box.value = text;
  box.style.cssText = 'position:fixed;opacity:0';
  document.body.append(box);
  box.select();
  document.execCommand('copy');
  box.remove();
}

/** 系统剪贴板里的文字，读不到是 null。ask：浏览器还没放开的话，要不要让它跳出来问 */
export async function fromSystem(ask = true): Promise<string | null> {
  try {
    if (!ask && !isTauri && (await navigator.permissions.query({ name: 'clipboard-read' as PermissionName })).state !== 'granted') return null;
    return await navigator.clipboard.readText();
  } catch {
    return null;
  }
}

/** 粘贴。at：粘贴在这里；不给就排在选中的后面 */
export async function pasteIn(at?: Placement) {
  // 先看系统的：在这里复制过以后，可能又去别处复制了东西。网页要问才给看的，已经有自己复制的就不问了
  const text = await fromSystem(!useStore.getState().clipboard);
  const { clipboard, keys, paste, showToast } = useStore.getState();
  if (text !== null || clipboard) return paste(text, at);
  showToast(`读不到系统剪贴板${keysOf(keys, 'paste').includes('Ctrl+V') ? '，用 Ctrl+V 粘贴' : ''}`);
}
