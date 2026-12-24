// 键盘上真的按着 Ctrl 没有。触控板两指捏合时，浏览器会说成「按着 Ctrl 滚」，要靠它分开。

export const held = { ctrl: false };

if (typeof window !== 'undefined') {
  const on = (down: boolean) => (e: KeyboardEvent) => {
    if (e.key === 'Control' || e.key === 'Meta') held.ctrl = down;
  };
  window.addEventListener('keydown', on(true), true);
  window.addEventListener('keyup', on(false), true);
  window.addEventListener('blur', () => {
    held.ctrl = false;
  });
}
