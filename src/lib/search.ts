// 搜索：自己填过的都能找。正文、备注、标签、地点、链接、重复、未定的大概什么时候拿字去找；日期、时刻、截止、价格、数量、优先级按意思找（见 meaning.ts）。
// 空格隔开的几个词都要有；# 开头的只在标签里找。不分大小写，全角半角当成一样（ＡＢＣ 和 abc、１２ 和 12）。
// 打拼音、首字母也能找（见 pinyin.ts）：先找字一样、拼音完整的；一条都没有，再算上没打完的、首字母和全拼混着的。
// 结果按日期从新到旧排，未定的排最后。

import type { LNode, NodeMap } from '../model/types';
import { firstLine, plain, supports } from '../model/types';
import { rootOf } from '../model/tree';
import { WHENS, whenOf } from '../model/when';
import { money, priceText, prioMark } from '../layout/measure';
import { dayLabel, daysBetween, todayKey } from './dates';
import { displayUrl } from './markdown';
import { meaningOf, meets, type Meaning, type MeaningHit } from './meaning';
import { findPinyin, pinyinWord, type PinyinWord } from './pinyin';
import { repeatLabel } from './recur';

export interface Query {
  /** 哪儿都找的词（已经转成小写、半角） */
  words: string[];
  /** 每个词还可能是哪天、几点、多少钱 */
  means: Meaning[];
  /** # 开头的词（去掉 #）：只在标签里找 */
  tags: string[];
}

export type Range = [number, number];

/** 比较用：转小写、全角转半角。每个字的长度不变，高亮的位置还对得上原文 */
export function fold(s: string): string {
  let out = '';
  for (let i = 0; i < s.length; i++) {
    let c = s.charCodeAt(i);
    if (c >= 0xff01 && c <= 0xff5e) c -= 0xfee0;
    else if (c === 0x3000) c = 0x20;
    const ch = String.fromCharCode(c);
    const lo = ch.toLowerCase();
    out += lo.length === 1 ? lo : ch;
  }
  return out;
}

/** 中间有空格也是一个词的：8 pm、下午 3:00、¥ 12 */
const joined = (s: string) =>
  s
    .replace(/(\d)\s+(?=[ap]\.?m\.?(?:\s|$))/g, '$1')
    .replace(/([午上晨晚夜里])\s+(?=\d{1,2}[点:])/g, '$1')
    .replace(/([¥￥])\s+(?=\d)/g, '$1');

let asked: { text: string; today: string; q: Query } | null = null;

export function parseQuery(text: string, today = todayKey()): Query {
  // 每条结果显示的时候都要问一遍，字没变就不用再认
  if (asked?.text === text && asked.today === today) return asked.q;
  const words: string[] = [];
  const tags: string[] = [];
  for (const raw of joined(fold(text)).split(/\s+/)) {
    // 整个网址贴进来找：开头的 https:// 去掉（链接里也是不带它比的）
    const w = raw.replace(/^https?:\/\//, '');
    if (!w) continue;
    if (w.startsWith('#')) {
      const t = w.replace(/^#+/, '');
      if (t) tags.push(t);
    } else words.push(w);
  }
  const q = { words, means: words.map((w) => meaningOf(w, today)), tags };
  asked = { text, today, q };
  return q;
}

export const emptyQuery = (q: Query): boolean => !q.words.length && !q.tags.length;

// 换过类型的，藏起来的旧属性不算
const placeOf = (n: LNode) => (supports(n.type, 'location') ? n.location : '');
/** 「每 3 天」写成「每3天」：中间有没有空格都找得到 */
const repeatOf = (n: LNode) => (supports(n.type, 'repeat') && n.repeat ? repeatLabel(n.repeat).replace(/\s/g, '') : '');

/** 还没定日子的：搜「未定」、搜在哪一栏（最近、以后……）都找得到。子项跟着最外层的走，不单独算 */
const whenWords = (n: LNode) => (n.date === null && !n.parentId ? `未定 ${WHENS[whenOf(n)].label}` : '');

// 每个节点要找的字先拼好、转好存起来；节点一改就是新对象，自然重新算
const hay = new WeakMap<LNode, { all: string; tags: string[] }>();
function hayOf(n: LNode) {
  let h = hay.get(n);
  if (!h) {
    const tags = n.tags.map(fold);
    // 网址不带开头的 https://：不然打一两个字母就把带链接的全搜出来了
    const parts = [n.title, n.note, placeOf(n), repeatOf(n), whenWords(n), ...n.links.flatMap((l) => [l.title, displayUrl(l.url)])].map(fold);
    h = { all: [...parts, ...tags].join('\n'), tags };
    hay.set(n, h);
  }
  return h;
}

const pinyins = new Map<string, PinyinWord | null>();
/** 这个词当拼音看是什么样；同一个词只拆一次 */
function pinyinOf(w: string): PinyinWord | null {
  let p = pinyins.get(w);
  if (p === undefined) {
    if (pinyins.size > 50) pinyins.clear();
    p = pinyinWord(w);
    pinyins.set(w, p);
  }
  return p;
}

/** 词在一段字（转过小写、半角的）里第一次出现的位置：先看字一样的，再看读音对得上的 */
function spot(text: string, w: string, loose: boolean): Range | null {
  const i = text.indexOf(w);
  if (i >= 0) return [i, i + w.length];
  const p = pinyinOf(w);
  return p && findPinyin(text, p, loose);
}

/** loose：拼音没打完、首字母和全拼混着的也算；没说上下午的时刻、点号隔开的月日也算 */
export function matches(n: LNode, q: Query, loose = false): boolean {
  if (emptyQuery(q)) return false;
  const h = hayOf(n);
  return q.words.every((w, i) => spot(h.all, w, loose) || meets(n, q.means[i], loose)) && q.tags.every((t) => h.tags.some((x) => spot(x, t, loose)));
}

/** 日期从新到旧，未定的排最后；同一天按建的先后 */
export function byDateDesc(a: LNode, b: LNode): number {
  if (a.date !== b.date) {
    if (a.date === null) return 1;
    if (b.date === null) return -1;
    return a.date < b.date ? 1 : -1;
  }
  return a.createdAt - b.createdAt;
}

export interface SearchResult {
  /** 排好序的结果 */
  ids: string[];
  set: Set<string>;
  /** 严的一条都没找到，是放松了才找到的：标出找到的字时也要一样放松 */
  loose: boolean;
}

/**
 * 一开始停在第几条：今天的，没有就是上一次（离今天最近的过去）；全在以后就是最近要来的那次；只有未定的就第一条。
 * 往上是以后的，往下是更早的，和时间轴一个方向。ids 要先按 byDateDesc 排好。
 */
export function startIndex(ids: string[], nodes: NodeMap, today: string): number {
  let soon = 0;
  for (let i = 0; i < ids.length; i++) {
    const date = nodes[ids[i]].date;
    if (date === null) break;
    if (date <= today) return i;
    soon = i;
  }
  return soon;
}

const NONE: SearchResult = { ids: [], set: new Set(), loose: false };
let last: { nodes: NodeMap; text: string; today: string; result: SearchResult } | null = null;

/** 搜索框和画布（没匹配的变淡）都要用：同一份数据、同一串字只算一次 */
export function searchNodes(nodes: NodeMap, text: string, today = todayKey()): SearchResult {
  if (last && last.nodes === nodes && last.text === text && last.today === today) return last.result;
  const q = parseQuery(text, today);
  let result = NONE;
  if (!emptyQuery(q)) {
    const all = Object.values(nodes);
    let list = all.filter((n) => matches(n, q));
    const loose = !list.length && ([...q.words, ...q.tags].some((w) => pinyinOf(w)) || q.means.some((m) => m.loose));
    if (loose) list = all.filter((n) => matches(n, q, true));
    list.sort(byDateDesc);
    const ids = list.map((n) => n.id);
    result = { ids, set: new Set(ids), loose };
  }
  last = { nodes, text, today, result };
  return result;
}

/** 这些词在 text 里出现的位置（字一样的、读音对得上的；合并重叠的） */
export function marksOf(text: string, words: string[], loose = false): Range[] {
  const f = fold(text);
  const rs: Range[] = [];
  for (const w of words) {
    if (!w) continue;
    for (let i = f.indexOf(w); i >= 0; i = f.indexOf(w, i + w.length)) rs.push([i, i + w.length]);
    const p = pinyinOf(w);
    if (p) for (let r = findPinyin(f, p, loose); r; r = findPinyin(f, p, loose, r[1])) rs.push(r);
  }
  rs.sort((a, b) => a[0] - b[0] || b[1] - a[1]);
  const out: Range[] = [];
  for (const r of rs) {
    const prev = out[out.length - 1];
    if (prev && r[0] <= prev[1]) prev[1] = Math.max(prev[1], r[1]);
    else out.push([r[0], r[1]]);
  }
  return out;
}

export type DetailKind = 'body' | 'note' | 'tags' | 'location' | 'link' | 'repeat' | 'time' | 'deadline' | 'price' | 'priority';

export interface HitView {
  /** 第一行（标题），去掉了 Markdown 记号 */
  title: string;
  titleMarks: Range[];
  /** 父节点路径（最近的两层）：「周末 › 买菜」；根节点是空的 */
  crumb: string;
  /** 标题里没有、在别处找到的：后面几行或备注里的那一句、标签、地点、链接、时刻、价格…… */
  detail: string | null;
  detailKind: DetailKind | null;
  detailMarks: Range[];
  /** 对上的是日期、大概什么时候：本来就写在右边，标出来就行 */
  dateHit: boolean;
}

/** 按意思找到的：写成卡片上的样子，标出对上的那一段 */
function showMeaning(n: LNode, hit: Exclude<MeaningHit, 'date'>, today: string): Pick<HitView, 'detail' | 'detailKind' | 'detailMarks'> {
  const show = (detailKind: DetailKind, detail: string, a = 0, b = detail.length) => ({ detail, detailKind, detailMarks: [[a, b]] as Range[] });
  if (hit === 'time') return show('time', n.time ?? '');
  if (hit === 'deadline') return show('deadline', hitDate(n.deadline, today));
  if (hit === 'priority') return show('priority', prioMark(n).trim());
  const text = priceText(n) ?? '';
  if (hit === 'price') return show('price', text, 0, `¥${money(n.price ?? 0)}`.length);
  if (hit === 'sum') return show('price', text, text.lastIndexOf('¥'));
  const at = text.indexOf('× ') + 2;
  return show('price', text, at, at + money(n.qty ?? 0).length);
}

/** 长的一行从关键字前面一点开始显示，后面让样式截掉 */
function around(line: string, at: number): string {
  return at > 12 ? '…' + line.slice(at - 6) : line;
}

export function crumbOf(n: LNode, nodes: NodeMap): string {
  const names: string[] = [];
  for (let p = n.parentId ? nodes[n.parentId] : undefined; p; p = p.parentId ? nodes[p.parentId] : undefined) {
    names.unshift(plain(firstLine(p.title)) || '未命名');
  }
  return (names.length > 2 ? ['…', ...names.slice(-2)] : names).join(' › ');
}

export function describeHit(n: LNode, nodes: NodeMap, text: string, loose = false, today = todayKey()): HitView {
  const q = parseQuery(text, today);
  const lines = n.title.split('\n');
  const title = plain(lines[0]);
  const ft = fold(title);
  const view: HitView = {
    title,
    titleMarks: marksOf(title, q.words, loose),
    crumb: crumbOf(n, nodes),
    detail: null,
    detailKind: null,
    detailMarks: [],
    dateHit: false,
  };
  const all = hayOf(n).all;
  // 标题里没有的头一个词，下面说清楚是在哪找到的
  let want: string | null = null;
  let hit: MeaningHit | null = null;
  q.words.forEach((w, i) => {
    if (spot(ft, w, loose)) return;
    if (spot(whenWords(n), w, loose)) return void (view.dateHit = true);
    const by = spot(all, w, loose) ? null : meets(n, q.means[i], loose);
    if (by === 'date') view.dateHit = true;
    else if (want === null) [want, hit] = [w, by];
  });
  if (hit) return { ...view, ...showMeaning(n, hit, today) };
  const show = (detailKind: DetailKind, detail: string): HitView => ({ ...view, detail, detailKind, detailMarks: marksOf(detail, [...q.words, ...q.tags], loose) });
  const tagsLine = () => n.tags.map((t) => '#' + t).join(' ');
  if (want === null) return q.tags.length ? show('tags', tagsLine()) : view;
  const at = (s: string) => spot(fold(s), want!, loose);
  const inLines = (kind: DetailKind, list: string[]) => {
    for (const line of list) {
      const r = at(line);
      if (r) return show(kind, around(line, r[0]));
    }
    return null;
  };
  const link = n.links.find((l) => at(l.title) || at(displayUrl(l.url)));
  return (
    inLines('body', lines.slice(1).map(plain)) ??
    inLines('note', n.note.split('\n')) ??
    (n.tags.some(at) ? show('tags', tagsLine()) : null) ??
    (at(placeOf(n)) ? show('location', n.location) : null) ??
    (link ? show('link', at(link.title) ? link.title : displayUrl(link.url)) : null) ??
    (at(repeatOf(n)) ? show('repeat', repeatOf(n)) : null) ??
    view
  );
}

/** 结果右边的日期：今天、昨天、明天；今年的「12/17 周四」；别的年份「2025/12/17」；未定 */
export function hitDate(date: string | null, today: string): string {
  if (date === null) return '未定';
  const d = daysBetween(today, date);
  if (d === 0) return '今天';
  if (d === -1) return '昨天';
  if (d === 1) return '明天';
  if (date.slice(0, 4) !== today.slice(0, 4)) return `${date.slice(0, 4)}/${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`;
  return dayLabel(date, today);
}

/** 结果右边写的：哪天；没定日子的写在哪一栏（「未定 · 最近」，没想好的就只写「未定」） */
export function hitWhen(n: LNode, nodes: NodeMap, today: string): string {
  if (n.date !== null) return hitDate(n.date, today);
  const col = whenOf(rootOf(nodes, n.id));
  return col ? `未定 · ${WHENS[col].label}` : '未定';
}

/**
 * 输入法还在拼的那一段，拼音中间的隔音符号、空格是输入法自己加的（有的写成 niu'nai，有的写成 niu nai）：
 * 去掉再找。不去的话，空格会把它拆成两个词。前面已经选好的字不动。
 */
export function unsplit(value: string, composing: string): string {
  const at = composing ? value.lastIndexOf(composing) : -1;
  return at < 0 ? value : value.slice(0, at) + composing.replace(/[\s'’]+/g, '') + value.slice(at + composing.length);
}
