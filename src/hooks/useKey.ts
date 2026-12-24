import { cmdOf, keysOf, keyText, type CmdId } from '../lib/keys';
import { useStore } from '../store/store';

/** 这件事现在用哪个键做（写给人看的），没有键是空的 */
export function useKeyText(): (id: CmdId) => string {
  const map = useStore((s) => s.keys);
  return (id) => keyText(keysOf(map, id)[0]);
}

/** 按钮上的提示：做什么，后面带着键 */
export function useTips(): (id: CmdId, name?: string) => string {
  const key = useKeyText();
  return (id, name = cmdOf(id).name) => (key(id) ? `${name}（${key(id)}）` : name);
}
