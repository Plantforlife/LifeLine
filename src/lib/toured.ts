// 新手教程看过了没有：每台设备、每个浏览器各记各的。

const KEY = 'lifeline.toured';
/** 教程大改过就换一个：看过旧的，新的再出来一次 */
const NOW = '2';

/** 存不了东西的浏览器当作看过了，不然每次打开都要出来 */
export function hasSeen(): boolean {
  try {
    return localStorage.getItem(KEY) === NOW;
  } catch {
    return true;
  }
}

export function markSeen() {
  try {
    localStorage.setItem(KEY, NOW);
  } catch {
    /* 记不下就算了 */
  }
}
