// 拼音搜索：打拼音或首字母找汉字。
// - 全拼 maicai、首字母 mc、混着打 maic / mcai、最后一个没打完 maica 都行；夹着汉字、英文、数字也行（买cai，sdk 找「SD 卡」）。
// - 模糊音：开头的 n 和 l 当成一样（liulai 找「牛奶」），结尾的 n 和 ng 当成一样（an = ang、en = eng、in = ing）。
// - 多音字每个读音都算。输入法在拼音中间加的隔音符号（mai'cai）不管；ü 打 v 或 ü 都行。

import { PINYIN } from './pinyin-data';

/** 一个读音 */
interface Syl {
  /** 第一个字母；l 记成 n（分不清的当成一样） */
  head: string;
  /** 后面的部分；结尾的 ng 去掉 g */
  rest: string;
  /** 结尾是 n 或 ng：后面多一个 g、少一个 g 都算对 */
  nasal: boolean;
}

const FIRST = 0x4e00;
const LAST = 0x9fff;
const letter = (c: string) => (c === 'l' ? 'n' : c);
const isLetter = (c: string) => c >= 'a' && c <= 'z';
const bit = (c: string) => 1 << (c.charCodeAt(0) - 97);

interface Table {
  /** 汉字（减去 FIRST）→ 第几组读音，0 是没有 */
  group: Uint16Array;
  groups: Syl[][];
  /** 每组读音的首字母（26 位，一位一个字母），先看一眼对不对得上，不用逐个比 */
  heads: number[];
  /** 首字母 → 所有以它开头的音节，判断一串字母是不是完整的拼音用 */
  byHead: Map<string, Syl[]>;
}

let table: Table | null = null;

/** 第一次用拼音搜的时候才拆开（几毫秒） */
function load(): Table {
  if (table) return table;
  const group = new Uint16Array(LAST - FIRST + 1);
  const groups: Syl[][] = [[]];
  const heads: number[] = [0];
  const byHead = new Map<string, Syl[]>();
  const known = new Map<string, Syl>();
  const syl = (head: string, rest: string, nasal: boolean): Syl => {
    const key = head + rest + (nasal ? '*' : '');
    let y = known.get(key);
    if (!y) {
      y = { head, rest, nasal };
      known.set(key, y);
      const list = byHead.get(head);
      if (list) list.push(y);
      else byHead.set(head, [y]);
    }
    return y;
  };
  for (const line of PINYIN.trim().split('\n')) {
    const [readings, chars] = line.split('|');
    const set = new Set<Syl>();
    for (const r of readings.split(' ')) {
      const head = letter(r[0]);
      const rest = r.slice(1).replace(/ng$/, 'n');
      const nasal = rest.endsWith('n');
      set.add(syl(head, rest, nasal));
      // 略、虐：lve、lue 两种打法都有
      if (rest === 've') set.add(syl(head, 'ue', false));
    }
    const list = [...set];
    groups.push(list);
    heads.push(list.reduce((m, y) => m | bit(y.head), 0));
    for (const ch of chars) group[ch.charCodeAt(0) - FIRST] = groups.length - 1;
  }
  table = { group, groups, heads, byHead };
  return table;
}

export interface PinyinWord {
  /** 去掉隔音符号、ü 换成 v 以后的词 */
  s: string;
  /** 正好能拆成一个个完整的拼音：这时字母不当首字母看（打 an 是找「安」，不是「爱你」） */
  whole: boolean;
}

/** 一个要搜的词（转过小写、半角的）能不能当拼音用；没有字母的返回 null */
export function pinyinWord(word: string): PinyinWord | null {
  const s = word.replace(/['’‘`]/g, '').replace(/ü/g, 'v');
  if (!/[a-z]/.test(s)) return null;
  const { byHead } = load();
  const ok = new Uint8Array(s.length + 1);
  ok[0] = 1;
  for (let i = 0; i < s.length; i++) {
    if (!ok[i]) continue;
    // 汉字、数字自己算一个
    if (!isLetter(s[i])) {
      ok[i + 1] = 1;
      continue;
    }
    for (const y of byHead.get(letter(s[i])) ?? []) {
      if (!s.startsWith(y.rest, i + 1)) continue;
      const e = i + 1 + y.rest.length;
      ok[e] = 1;
      if (y.nasal && s[e] === 'g') ok[e + 1] = 1;
    }
  }
  return { s, whole: !!ok[s.length] };
}

/** 每个字都是完整的拼音 / 每个字都是首字母（zh、ch、sh 打一个或两个字母都行）/ 混着，最后一个没打完也算 */
type Mode = 'full' | 'heads' | 'loose';

/** 从 text 的第 ti 个字、s 的第 qi 个字母开始往下对，对完返回到了 text 的哪里，对不上返回 -1 */
function walk(t: Table, text: string, s: string, ti: number, qi: number, mode: Mode): number {
  if (qi === s.length) return ti;
  if (ti === text.length) return -1;
  let r: number;
  // 同一个汉字、字母、数字
  if (text[ti] === s[qi] && (r = walk(t, text, s, ti + 1, qi + 1, mode)) >= 0) return r;
  const code = text.charCodeAt(ti);
  const g = code >= FIRST && code <= LAST ? t.group[code - FIRST] : 0;
  // 字中间的空格跳过（sdk 找「SD 卡」）；换行、标点不跳
  if (!g) return code === 32 && qi > 0 ? walk(t, text, s, ti + 1, qi, mode) : -1;
  if (!isLetter(s[qi])) return -1;
  const head = letter(s[qi]);
  if (!(t.heads[g] & bit(head))) return -1;
  for (const y of t.groups[g]) {
    if (y.head !== head) continue;
    if (mode !== 'heads') {
      if (s.startsWith(y.rest, qi + 1)) {
        const e = qi + 1 + y.rest.length;
        if (y.nasal && s[e] === 'g' && (r = walk(t, text, s, ti + 1, e + 1, mode)) >= 0) return r;
        if ((r = walk(t, text, s, ti + 1, e, mode)) >= 0) return r;
      } else if (mode === 'loose' && y.rest.startsWith(s.slice(qi + 1))) {
        return ti + 1;
      }
    }
    if (mode !== 'full' && (y.rest || mode === 'heads')) {
      if (y.rest[0] === 'h' && s[qi + 1] === 'h' && (r = walk(t, text, s, ti + 1, qi + 2, mode)) >= 0) return r;
      if ((r = walk(t, text, s, ti + 1, qi + 1, mode)) >= 0) return r;
    }
  }
  return -1;
}

/**
 * text（转过小写、半角的）里从 from 开始第一处读音对得上的地方：[开始, 结束)，没有返回 null。
 * 先按严的找（loose 为 false）：每个字都是完整的拼音；整个词拆不成完整的拼音时，也认一串首字母。
 * 一条都没有再按松的找：首字母和全拼混着打、最后一个字没打完也算。
 */
export function findPinyin(text: string, word: PinyinWord, loose: boolean, from = 0): [number, number] | null {
  const t = load();
  const { s } = word;
  const first = s[0];
  const b = isLetter(first) ? bit(letter(first)) : 0;
  for (let i = from; i < text.length; i++) {
    const code = text.charCodeAt(i);
    const g = code >= FIRST && code <= LAST ? t.group[code - FIRST] : 0;
    if (!(t.heads[g] & b) && text[i] !== first) continue;
    const modes: Mode[] = loose ? ['loose'] : word.whole ? ['full'] : ['full', 'heads'];
    for (const m of modes) {
      const e = walk(t, text, s, i, 0, m);
      if (e >= 0) return [i, e];
    }
  }
  return null;
}
