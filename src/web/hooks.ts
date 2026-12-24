// 手机布局、电脑网页都用得着的几个小东西。

/** 按了不抢走输入框的焦点：键盘不会收起来 */
export const keepFocus = { onMouseDown: (e: React.MouseEvent) => e.preventDefault() };

/** 表单里按回车（手机键盘上的「下一项」）：还有空着的就去填，都填了就交 */
export function nextEmpty(e: React.KeyboardEvent<HTMLFormElement>) {
  if (e.key !== 'Enter' || e.nativeEvent.isComposing || !(e.target instanceof HTMLInputElement)) return;
  const empty = [...e.currentTarget.querySelectorAll('input')].find((i) => !i.value);
  if (!empty || empty === e.target) return;
  e.preventDefault();
  empty.focus();
}
