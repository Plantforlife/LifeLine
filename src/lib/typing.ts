/** 正在打字的地方：按下的键是给它的 */
export const isTyping = (t: EventTarget | null) => !!(t as HTMLElement | null)?.closest?.('textarea, input, select, [contenteditable="true"]');
