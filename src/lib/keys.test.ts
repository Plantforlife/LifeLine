import { describe, expect, it } from 'vitest';
import { bind, CMDS, claim, clashes, comboOf, commandAt, GROUPS, isPan, keysOf, keyText, midWord, MOST, panAt, readKeys, restore, SOLO, types, unbind, usesKey, type CmdId, type KeyMap, type Press } from './keys';

const press = (key: string, code: string, hold = ''): Press => ({
  key,
  code,
  ctrlKey: hold.includes('c'),
  altKey: hold.includes('a'),
  shiftKey: hold.includes('s'),
  metaKey: hold.includes('m'),
});

describe('按下的是哪个键', () => {
  it('字母看打出来的，中文输入法开着时看位置', () => {
    expect(comboOf(press('x', 'KeyX'))).toBe('X');
    expect(comboOf(press('Process', 'KeyX'))).toBe('X');
    // 法语键盘：打出来是 z，在 W 的位置上
    expect(comboOf(press('z', 'KeyW', 'c'))).toBe('Ctrl+Z');
  });
  it('按住的按 Ctrl、Alt、Shift 的顺序写；Mac 的 ⌘ 当成 Ctrl', () => {
    expect(comboOf(press('Z', 'KeyZ', 'cs'))).toBe('Ctrl+Shift+Z');
    expect(comboOf(press('ArrowLeft', 'ArrowLeft', 'a'))).toBe('Alt+Left');
    expect(comboOf(press('z', 'KeyZ', 'm'))).toBe('Ctrl+Z');
  });
  it('空格、标点、数字、小键盘', () => {
    expect(comboOf(press(' ', 'Space'))).toBe('Space');
    expect(comboOf(press('`', 'Backquote'))).toBe('`');
    expect(comboOf(press('·', 'Backquote'))).toBe('`');
    expect(comboOf(press(',', 'Comma', 'c'))).toBe('Ctrl+,');
    expect(comboOf(press('0', 'Digit0', 'c'))).toBe('Ctrl+0');
    expect(comboOf(press('0', 'Numpad0', 'c'))).toBe('Ctrl+0');
    // 屏幕键盘、远程桌面送来的键没有位置
    expect(comboOf(press('0', '', 'c'))).toBe('Ctrl+0');
    // 小键盘没开数字锁：就是方向键
    expect(comboOf(press('ArrowUp', 'Numpad8'))).toBe('Up');
  });
  it('问号不管在哪个键上', () => {
    expect(comboOf(press('?', 'Slash', 's'))).toBe('?');
    expect(comboOf(press('？', 'Slash', 's'))).toBe('?');
    expect(comboOf(press('?', 'Minus', 's'))).toBe('?');
  });
  it('只按着 Ctrl、Shift 不算', () => {
    expect(comboOf(press('Control', 'ControlLeft', 'c'))).toBeNull();
    expect(comboOf(press('Shift', 'ShiftLeft', 's'))).toBeNull();
  });
  it('单按一下它们、鼠标的键：变成按键发出来，一样认', () => {
    expect(comboOf(press('Unidentified', SOLO, 'c'))).toBe('Ctrl');
    expect(comboOf(press('Unidentified', SOLO, 'cs'))).toBe('Ctrl+Shift');
    expect(comboOf(press('Unidentified', 'MouseBack'))).toBe('MouseBack');
    expect(comboOf(press('Unidentified', 'MouseMid', 'ca'))).toBe('Ctrl+Alt+MouseMid');
  });
});

describe('这个键管哪件事', () => {
  it('回车：没选中时新建，选中了改正文', () => {
    expect(commandAt({}, 'Enter', false)).toBe('here');
    expect(commandAt({}, 'Enter', true)).toBe('edit');
  });
  it('多按了 Shift：方向键、删除照算；字母、Tab 不算', () => {
    expect(commandAt({}, 'Shift+Up', true)).toBe('up');
    expect(commandAt({}, 'Shift+Delete', true)).toBe('remove');
    expect(commandAt({}, 'Shift+X', true)).toBeNull();
    expect(commandAt({ outdent: [] }, 'Shift+Tab', true)).toBeNull();
  });
  it('漫游的键不当成命令', () => {
    expect(commandAt({}, 'W', true)).toBeNull();
    expect(panAt({}, 'W')).toBe('panUp');
    expect(panAt({ panUp: ['I'] }, 'W')).toBeNull();
    expect(panAt({ panUp: ['I'] }, 'I')).toBe('panUp');
  });
  it('改过以后：新的管用，旧的不管用', () => {
    const map = bind({}, 'done', 0, 'E', true);
    expect(commandAt(map, 'E', true)).toBe('done');
    expect(commandAt(map, 'X', true)).toBeNull();
  });
  it('默认的键互相不撞，每件事都在设置里列着', () => {
    const ids = Object.keys(CMDS) as CmdId[];
    for (const id of ids) for (const k of CMDS[id].keys) expect(clashes({}, id, k, true), `${id} ${k}`).toEqual([]);
    for (const id of ids) expect(CMDS[id].keys.length, id).toBeLessThanOrEqual(MOST);
    expect(GROUPS.flatMap((g) => g.ids).sort()).toEqual(ids.filter((id) => !isPan(id)).sort());
  });
});

describe('撞键', () => {
  it('撞上谁说得出来；一边只在没选中、一边只在选中时用的不算撞', () => {
    expect(clashes({}, 'done', 'Ctrl+Z', true)).toEqual([{ id: 'undo', name: '撤销' }]);
    expect(clashes({}, 'here', 'Delete', true)).toEqual([]);
    expect(clashes({}, 'today', 'Enter', true).map((c) => c.id)).toEqual(['here', 'edit']);
  });
  it('单按 Ctrl 和 Ctrl+别的 是两回事；带不带 Ctrl 的侧键也是', () => {
    const map = bind(bind({}, 'done', 1, 'Ctrl', true), 'undo', 1, 'MouseBack', true);
    expect(commandAt(map, 'Ctrl', true)).toBe('done');
    expect(commandAt(map, 'Ctrl+Z', true)).toBe('undo');
    expect(commandAt(map, 'MouseBack', true)).toBe('undo');
    expect(commandAt(map, 'Ctrl+MouseBack', true)).toBeNull();
    expect(clashes(map, 'note', 'MouseBack', true).map((c) => c.id)).toEqual(['undo']);
    // 浏览器的后退要不要拦：只看这个键有没有人用
    expect([usesKey(map, 'MouseBack'), usesKey(map, 'MouseFwd')]).toEqual([true, false]);
  });
  it('漫游开着，它的四个键（按着 Shift 也是）占着；关了就空出来', () => {
    expect(clashes({}, 'done', 'D', true).map((c) => c.id)).toEqual(['panRight']);
    expect(clashes({}, 'done', 'Shift+D', true).map((c) => c.id)).toEqual(['panRight']);
    expect(clashes({}, 'done', 'D', false)).toEqual([]);
    // 漫游关着，它自己四个键之间还是会撞
    expect(clashes({}, 'panUp', 'D', false).map((c) => c.id)).toEqual(['panRight']);
  });
  it('换过来：别的事让出这个键，剩下的键还在', () => {
    const map = bind({}, 'done', 0, 'F2', true);
    expect(keysOf(map, 'done')).toEqual(['F2']);
    expect(keysOf(map, 'edit')).toEqual(['Enter']);
    const pan = bind({}, 'panUp', 0, 'Up', true);
    expect(keysOf(pan, 'up')).toEqual([]);
    expect(panAt(pan, 'Up')).toBe('panUp');
  });
});

describe('改、去掉、恢复', () => {
  it('复制、粘贴、取消也能换', () => {
    const map = bind(bind({}, 'copy', 0, 'Ctrl+Q', true), 'cancel', 1, 'MouseFwd', true);
    expect(commandAt(map, 'Ctrl+Q', true)).toBe('copy');
    expect(commandAt(map, 'Ctrl+C', true)).toBeNull();
    expect(keysOf(map, 'cancel')).toEqual(['Esc', 'MouseFwd']);
  });
  it('再加一个、换掉第二个、去掉', () => {
    let map = bind({}, 'done', 9, 'E', true);
    expect(keysOf(map, 'done')).toEqual(['X', 'E']);
    map = bind(map, 'done', 1, 'R', true);
    expect(keysOf(map, 'done')).toEqual(['X', 'R']);
    map = unbind(map, 'done', 'X');
    expect(keysOf(map, 'done')).toEqual(['R']);
    map = unbind(map, 'done', 'R');
    expect(keysOf(map, 'done')).toEqual([]);
  });
  it('改回和默认一样就不用记了', () => {
    const map = bind(bind({}, 'done', 0, 'E', true), 'done', 0, 'X', true);
    expect(map).toEqual({});
  });
  it('恢复默认：给了别人的要回来', () => {
    let map = bind({}, 'done', 0, 'Delete', true);
    expect(keysOf(map, 'remove')).toEqual(['Backspace']);
    map = restore(map, ['remove'], true);
    expect(keysOf(map, 'remove')).toEqual(['Delete', 'Backspace']);
    expect(keysOf(map, 'done')).toEqual([]);
    expect(restore(map, Object.keys(CMDS) as CmdId[], true)).toEqual({});
  });
  it('重新打开漫游：四个键要回来', () => {
    const map = bind({}, 'done', 0, 'D', false);
    expect(keysOf(map, 'panRight')).toEqual(['D']);
    expect(keysOf(claim(map), 'done')).toEqual([]);
    expect(claim({})).toEqual({});
  });
});

describe('存过的读回来', () => {
  it('坏的丢掉；以前能存三个，现在只留前两个', () => {
    const raw = { done: ['E', 5, 'a b', 'Shift+Ctrl+Q'], undo: [], note: ['M', 'F4', 'F6'], nope: ['Q'], find: 'Ctrl+K' };
    const map: KeyMap = readKeys(raw);
    expect(map).toEqual({ done: ['E'], undo: [], note: ['M', 'F4'] });
    expect(readKeys(null)).toEqual({});
  });
  it('默认的键后来多了一个：已经给了别的事的，还是那件事的', () => {
    expect(readKeys({ redo: ['Ctrl+Y', 'Backspace'] })).toEqual({ redo: ['Ctrl+Y', 'Backspace'], remove: ['Delete'] });
    // 漫游的键不算：漫游关着时本来就能给别的事，重新打开时会要回来
    expect(readKeys({ done: ['D'] })).toEqual({ done: ['D'] });
    // 自己早就加上了的：现在和默认一样，不算改过
    expect(readKeys({ remove: ['Delete', 'Backspace'] })).toEqual({});
  });
});

it('打字的时候会打出字的键', () => {
  expect(['N', '`', 'Shift+N', 'Space', 'Enter'].map(types)).toEqual([true, true, true, true, true]);
  expect(['Ctrl+F', 'Alt+Enter', 'F1', 'Shift+F2', 'MouseBack', 'Shift+MouseMid'].map(types)).toEqual([false, false, false, false, false, false]);
  // 单按 Shift、Ctrl：打字时是输入法在换中英文
  expect(['Shift', 'Ctrl', 'Ctrl+Shift'].map(types)).toEqual([true, true, true]);
  // 正写着一条时按得动的：多了 Tab、Esc
  expect(['Alt+Enter', 'Tab', 'Shift+Tab', 'Esc', 'F4', 'MouseBack'].map(midWord)).toEqual([true, true, true, true, true, true]);
  expect(['N', '`', 'Enter', 'Up', 'Ctrl'].map(midWord)).toEqual([false, false, false, false, false]);
});

it('写给人看', () => {
  expect(keyText('Ctrl+Up')).toBe('Ctrl+↑');
  expect(keyText('Space')).toBe('空格');
  expect(keyText(undefined)).toBe('');
});
