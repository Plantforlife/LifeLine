// 快捷键：有哪些事能用键做、默认是哪个键、按下的这一下是哪个键、几件事撞在一个键上了没有。
// 菜单、速查、提示里写的键名都从这里拿，在设置里改了键，它们跟着变。

/**
 * 一个触发，连着要按住的一起写：'Ctrl+Shift+Z'、'Alt+Left'、'Space'、'`'。Ctrl、Alt、Shift 按这个顺序。
 * 只写 'Ctrl'、'Ctrl+Shift' 是单按一下它们；鼠标的键是 'MouseMid'、'MouseBack'、'MouseFwd'，一样能带 Ctrl 这些
 */
export type Combo = string;

/** 一件事最多几个触发 */
export const MOST = 2;

/** 什么时候有用：没选中东西的时候、选中了的时候；不写就是随时。同一个键可以两边各管一件（回车） */
type Scope = 'none' | 'some';

interface Cmd {
  name: string;
  keys: readonly Combo[];
  scope?: Scope;
}

const cmd = (name: string, keys: Combo[], scope?: Scope): Cmd => ({ name, keys, scope });

export const CMDS = {
  today: cmd('回到今天', ['Space', 'Home']),
  find: cmd('搜索', ['Ctrl+F']),
  loose: cmd('放大、收起未定', ['U']),
  actual: cmd('缩放恢复 100%', ['Ctrl+0']),
  settings: cmd('设置', ['Ctrl+,']),
  help: cmd('操作速查', ['F1', '?']),
  cancel: cmd('取消、关掉浮层', ['Esc']),

  up: cmd('走到上面一个', ['Up']),
  down: cmd('走到下面一个', ['Down']),
  left: cmd('走到左边一个', ['Left']),
  right: cmd('走到右边一个', ['Right']),
  all: cmd('全选看得见的', ['Ctrl+A']),

  here: cmd('新建（没选中时）', ['Enter'], 'none'),
  next: cmd('新建同级', ['Alt+Enter'], 'some'),
  child: cmd('新建子项', ['Ctrl+Enter'], 'some'),
  edit: cmd('改正文', ['F2', 'Enter'], 'some'),
  note: cmd('写备注', ['N'], 'some'),
  attrs: cmd('填属性', ['`'], 'some'),

  done: cmd('完成、取消完成', ['X'], 'some'),
  earlier: cmd('提前一天', ['Alt+Left'], 'some'),
  later: cmd('推后一天', ['Alt+Right'], 'some'),
  indent: cmd('变成上一条的子项', ['Tab'], 'some'),
  outdent: cmd('升一级', ['Shift+Tab'], 'some'),
  fold: cmd('折叠子项', ['Ctrl+Up'], 'some'),
  unfold: cmd('展开子项', ['Ctrl+Down'], 'some'),
  copy: cmd('复制', ['Ctrl+C'], 'some'),
  cut: cmd('剪切', ['Ctrl+X'], 'some'),
  paste: cmd('粘贴', ['Ctrl+V']),
  remove: cmd('删除', ['Delete', 'Backspace'], 'some'),
  undo: cmd('撤销', ['Ctrl+Z']),
  redo: cmd('重做', ['Ctrl+Y', 'Ctrl+Shift+Z']),

  // 画布漫游：按住才走，在它自己那一页改
  panUp: cmd('画布漫游：往上', ['W']),
  panLeft: cmd('画布漫游：往左', ['A']),
  panDown: cmd('画布漫游：往下', ['S']),
  panRight: cmd('画布漫游：往右', ['D']),
} satisfies Record<string, Cmd>;

export type CmdId = keyof typeof CMDS;
export const cmdOf = (id: CmdId): Cmd => CMDS[id];
const IDS = Object.keys(CMDS) as CmdId[];

export type PanId = 'panUp' | 'panLeft' | 'panDown' | 'panRight';
/** 画布往反方向挪：按 W 是看上面的，画布就往下走 */
export const PANS: Record<PanId, [number, number]> = { panUp: [0, 1], panLeft: [1, 0], panDown: [0, -1], panRight: [-1, 0] };
export const isPan = (id: CmdId): id is PanId => id in PANS;
/** 按一下就做的 */
export type ActId = Exclude<CmdId, PanId>;

/** 设置里怎么分组 */
export const GROUPS: { name: string; ids: CmdId[] }[] = [
  { name: '画面', ids: ['today', 'find', 'loose', 'actual', 'settings', 'help', 'cancel'] },
  { name: '走动和选', ids: ['up', 'down', 'left', 'right', 'all'] },
  { name: '写', ids: ['here', 'next', 'child', 'edit', 'note', 'attrs'] },
  { name: '改', ids: ['done', 'earlier', 'later', 'indent', 'outdent', 'fold', 'unfold', 'copy', 'cut', 'paste', 'remove', 'undo', 'redo'] },
];

/** 改过的键。没改过的不在里面，以后默认的变了它们跟着变；空的一条是「不要键」 */
export type KeyMap = Partial<Record<CmdId, Combo[]>>;

export const keysOf = (map: KeyMap, id: CmdId): readonly Combo[] => map[id] ?? CMDS[id].keys;

// ── 按下的是哪个键 ─────────────────────────────────────

/** 单按一下 Ctrl、Alt、Shift 发出来的那次按键（hooks/presses.ts）的 code */
export const SOLO = 'Solo';

export type Press = Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>;

const NAMED: Record<string, string> = {
  Enter: 'Enter',
  Tab: 'Tab',
  Escape: 'Esc',
  Home: 'Home',
  End: 'End',
  PageUp: 'PageUp',
  PageDown: 'PageDown',
  Insert: 'Insert',
  Delete: 'Delete',
  Backspace: 'Backspace',
  ArrowUp: 'Up',
  ArrowDown: 'Down',
  ArrowLeft: 'Left',
  ArrowRight: 'Right',
};

const PLACED: Record<string, string> = {
  ...NAMED,
  Space: 'Space',
  NumpadEnter: 'Enter',
  Backquote: '`',
  Minus: '-',
  Equal: '=',
  BracketLeft: '[',
  BracketRight: ']',
  Backslash: '\\',
  Semicolon: ';',
  Quote: "'",
  Comma: ',',
  Period: '.',
  Slash: '/',
  NumpadAdd: 'Plus',
  NumpadSubtract: '-',
  NumpadMultiply: '*',
  NumpadDivide: '/',
  NumpadDecimal: '.',
  // 鼠标的键：也变成按键发出来（hooks/presses.ts）
  MouseMid: 'MouseMid',
  MouseBack: 'MouseBack',
  MouseFwd: 'MouseFwd',
};

/** 不算按住的那几个，按的是哪个键；只按着 Ctrl、Shift 这些，或者不认识的键是 null */
export function keyOf({ key, code }: Pick<Press, 'key' | 'code'>): string | null {
  // 字母看打出来的是什么：别的键盘布局也对得上键帽。中文输入法开着时认不出字母，才看位置
  if (/^[a-z]$/i.test(key)) return key.toUpperCase();
  if (NAMED[key]) return NAMED[key];
  if (/^F\d{1,2}$/.test(key)) return key;
  const place = /^(?:Key([A-Z])|(?:Digit|Numpad)(\d)|(F\d{1,2}))$/.exec(code);
  if (place) return place[1] ?? place[2] ?? place[3];
  // 屏幕键盘、远程桌面送来的键有时没有位置
  return PLACED[code] ?? (/^\d$/.test(key) ? key : null);
}

export function comboOf(e: Press): Combo | null {
  const ctrl = e.ctrlKey || e.metaKey;
  const mods = [ctrl && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift'].filter(Boolean);
  if (e.code === SOLO) return mods.join('+') || null;
  // 问号在哪个键上，各种键盘不一样：打出来是它就算
  if (!ctrl && !e.altKey && (e.key === '?' || e.key === '？' || (e.shiftKey && e.code === 'Slash'))) return '?';
  const key = keyOf(e);
  return key && [...mods, key].join('+');
}

const split = (c: Combo): string[] => c.split('+');
/** 最后那个键，不算要按住的 */
const mainOf = (c: Combo): string => split(c)[split(c).length - 1];
/** 正在打字的时候按它，会不会打出字来（单按 Ctrl、Shift 也算：输入法拿它们切换中英文） */
export const types = (c: Combo): boolean => /^(Ctrl|Alt|Shift)$/.test(mainOf(c)) || (!/^(Ctrl|Alt)\+/.test(c) && !/^(F\d+|Mouse\w+)$/.test(mainOf(c)));
/** 正写着一条的时候按它也认：打不出字来的，还有 Tab、Esc */
export const midWord = (c: Combo): boolean => !types(c) || /^(Tab|Esc)$/.test(mainOf(c));

// ── 这个键管什么 ─────────────────────────────────────

const tables = new WeakMap<KeyMap, Map<Combo, CmdId[]>>();
function table(map: KeyMap): Map<Combo, CmdId[]> {
  let t = tables.get(map);
  if (!t) {
    t = new Map();
    for (const id of IDS) for (const c of keysOf(map, id)) t.set(c, [...(t.get(c) ?? []), id]);
    tables.set(map, t);
  }
  return t;
}

/** 按下的键管哪件事。some：选中着东西 */
export function commandAt(map: KeyMap, combo: Combo, some: boolean): ActId | null {
  const find = (c: Combo) => table(map).get(c)?.find((id): id is ActId => !isPan(id) && cmdOf(id).scope !== (some ? 'none' : 'some')) ?? null;
  // 回车、方向键这些多按了 Shift 也算；字母不算（那是在打大写），Tab 也不算（Shift + Tab 是反过来）
  return find(combo) ?? (/^Shift\+(?!Tab$)\w{2,}$/.test(combo) ? find(combo.slice(6)) : null);
}

/** 这个键有没有人用，带着 Ctrl 这些按的也算 */
export const usesKey = (map: KeyMap, key: string): boolean => [...table(map).keys()].some((c) => mainOf(c) === key);

/** 这个键让画布往哪走 */
export const panAt = (map: KeyMap, key: string): PanId | null => (table(map).get(key)?.find(isPan) as PanId | undefined) ?? null;

export interface Clash {
  id: CmdId;
  name: string;
}

/** 按住 Shift 漫游是走快一点，所以漫游用着的键加上 Shift 也算占着 */
const bare = (c: Combo) => c.replace(/^Shift\+/, '');

/** 把这个键给 id，会和谁撞上。roam：漫游关着时它的四个键空着，谁都能用 */
export function clashes(map: KeyMap, id: CmdId, combo: Combo, roam: boolean): Clash[] {
  const mine = cmdOf(id).scope;
  return IDS.filter((o) => {
    if (o === id || (!roam && isPan(o) !== isPan(id))) return false;
    const its = cmdOf(o).scope;
    if (mine && its && mine !== its) return false;
    const same = isPan(o) !== isPan(id) ? (c: Combo) => bare(c) === bare(combo) : (c: Combo) => c === combo;
    return keysOf(map, o).some(same);
  }).map((o) => ({ id: o, name: cmdOf(o).name }));
}

// ── 改键 ─────────────────────────────────────────────

/** 和默认一样的不用记 */
function put(map: KeyMap, id: CmdId, keys: readonly Combo[]): KeyMap {
  const { [id]: _, ...rest } = map;
  const own = CMDS[id].keys;
  return keys.length === own.length && keys.every((k, i) => k === own[i]) ? rest : { ...rest, [id]: [...keys] };
}

/** 谁占着这个键，就让它空出来 */
function free(map: KeyMap, id: CmdId, combo: Combo, roam: boolean): KeyMap {
  let next = map;
  for (const c of clashes(map, id, combo, roam)) {
    const across = isPan(c.id) !== isPan(id);
    next = put(next, c.id, keysOf(next, c.id).filter((k) => (across ? bare(k) !== bare(combo) : k !== combo)));
  }
  return next;
}

/** 第 at 个换成 combo（at 超出去就是再加一个）；别的事占着的，让出来 */
export function bind(map: KeyMap, id: CmdId, at: number, combo: Combo, roam: boolean): KeyMap {
  const keys = [...keysOf(map, id)];
  keys[Math.min(at, keys.length)] = combo;
  return put(free(map, id, combo, roam), id, [...new Set(keys)]);
}

export const unbind = (map: KeyMap, id: CmdId, combo: Combo): KeyMap => put(map, id, keysOf(map, id).filter((k) => k !== combo));

/** 恢复成默认的键；这期间给了别人的，要回来 */
export function restore(map: KeyMap, ids: readonly CmdId[], roam: boolean): KeyMap {
  let next = map;
  for (const id of ids) for (const k of CMDS[id].keys) next = free(next, id, k, roam);
  for (const id of ids) next = put(next, id, CMDS[id].keys);
  return next;
}

/** 重新打开漫游：它的四个键这期间给了别的事，要回来 */
export function claim(map: KeyMap): KeyMap {
  let next = map;
  for (const id of IDS.filter(isPan)) for (const k of keysOf(map, id)) next = free(next, id, k, true);
  return next;
}

/** 存过的键读回来：不认识的、写坏了的丢掉。默认的键后来又加了几个，已经给了别的事的不抢 */
export function readKeys(raw: unknown): KeyMap {
  let out: KeyMap = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const id of IDS) {
    const v = (raw as Record<string, unknown>)[id];
    // 自己加过的，后来默认也有了：put 会当成没改过
    if (Array.isArray(v)) out = put(out, id, v.filter((c): c is Combo => typeof c === 'string' && /^(Ctrl\+)?(Alt\+)?(Shift\+)?[^+\s]+$/.test(c)).slice(0, MOST));
  }
  for (const id of IDS) {
    if (out[id] || isPan(id)) continue;
    const own = CMDS[id].keys;
    const left = own.filter((k) => !clashes(out, id, k, false).some((c) => out[c.id]));
    if (left.length < own.length) out[id] = left;
  }
  return out;
}

// ── 写给人看 ─────────────────────────────────────────

const SHOW: Record<string, string> = { Up: '↑', Down: '↓', Left: '←', Right: '→', Space: '空格', PageUp: 'PgUp', PageDown: 'PgDn', Plus: '+', MouseMid: '鼠标中键', MouseBack: '侧键后退', MouseFwd: '侧键前进' };
/** 拆成一个个键帽上的字 */
export const capsOf = (c: Combo): string[] => split(c).map((k) => SHOW[k] ?? k);
export const keyText = (c: Combo | undefined): string => (c ? capsOf(c).join('+') : '');
