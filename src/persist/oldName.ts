// 1.0 以前这个程序叫 Lifelist，界面设置记在 localStorage 的 lifelist.* 里：改成新名字接着用。
// 要赶在读设置之前，所以 main.tsx 里第一个引入它。

const OLD = 'lifelist.';
const NEW = 'lifeline.';

export function renameKeys(s: Pick<Storage, 'length' | 'key' | 'getItem' | 'setItem' | 'removeItem'>): void {
  const keys = Array.from({ length: s.length }, (_, i) => s.key(i)).filter((k): k is string => !!k?.startsWith(OLD));
  for (const k of keys) {
    const now = NEW + k.slice(OLD.length);
    if (s.getItem(now) === null) s.setItem(now, s.getItem(k) ?? '');
    s.removeItem(k);
  }
}

try {
  renameKeys(localStorage);
} catch {
  /* 读不到就用默认设置 */
}
