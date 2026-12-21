// 搜索：在正文、标签、地点、链接里找字。
// 空格隔开的几个词都要有；# 开头的只在标签里找。不分大小写，全角半角当成一样（ＡＢＣ 和 abc、１２ 和 12）。
// 打拼音、首字母也能找（见 pinyin.ts）：先找字一样、拼音完整的；一条都没有，再算上没打完的、首字母和全拼混着的。
// 结果按日期从新到旧排，未定的排最后。

import type { LNode, NodeMap } from '../model/types';
import { firstLine } from '../model/types';
import { dayLabel, daysBetween } from './dates';
import { displayUrl } from './markdown';
import { findPinyin, pinyinWord, type PinyinWord } from './pinyin';

export interface Query {
  /** 在正文、标签、地点、链接里找的词（已经转成小写、半角） */
  words: string[];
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

export function parseQuery(text: string): Query {
  const words: string[] = [];
  const tags: string[] = [];
  for (const raw of fold(text).split(/\s+/)) {
    // 整个网址贴进来找：开头的 https:// 去掉（链接里也是不带它比的）
    const w = raw.replace(/^https?:\/\//, '');
    if (!w) continue;
    if (w.startsWith('#')) {
      const t = w.replace(/^#+/, '');
      if (t) tags.push(t);
    } else words.push(w);
  }
  return { words, tags };
}

export const emptyQuery = (q: Query): boolean => !q.words.length && !q.tags.length;

// 每个节点要找的字先拼好、转好存起来；节点一改就是新对象，自然重新算
const hay = new WeakMap<LNode, { all: string; tags: string[] }>();
function hayOf(n: LNode) {
  let h = hay.get(n);
  if (!h) {
    const tags = n.tags.map(fold);
    // 网址不带开头的 https://：不然打一两个字母就把带链接的全搜出来了
    const parts = [n.title, n.location ?? '', ...n.links.flatMap((l) => [l.title, displayUrl(l.url)])].map(fold);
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

/** loose：拼音没打完、首字母和全拼混着的也算 */
export function matches(n: LNode, q: Query, loose = false): boolean {
  if (emptyQuery(q)) return false;
  const h = hayOf(n);
  return q.words.every((w) => spot(h.all, w, loose)) && q.tags.every((t) => h.tags.some((x) => spot(x, t, loose)));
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
let last: { nodes: NodeMap; text: string; result: SearchResult } | null = null;

/** 搜索框和画布（没匹配的变淡）都要用：同一份数据、同一串字只算一次 */
export function searchNodes(nodes: NodeMap, text: string): SearchResult {
  if (last && last.nodes === nodes && last.text === text) return last.result;
  const q = parseQuery(text);
  let result = NONE;
  if (!emptyQuery(q)) {
    const all = Object.values(nodes);
    let list = all.filter((n) => matches(n, q));
    const loose = !list.length && [...q.words, ...q.tags].some((w) => pinyinOf(w));
    if (loose) list = all.filter((n) => matches(n, q, true));
    list.sort(byDateDesc);
    const ids = list.map((n) => n.id);
    result = { ids, set: new Set(ids), loose };
  }
  last = { nodes, text, result };
  return result;
}

/** 一行 Markdown 去掉记号只留字：「- [ ] 买菜」→「买菜」、「**重要**」→「重要」、「[标题](网址)」→「标题」 */
export function plain(line: string): string {
  return line
    .replace(/^\s*(?:#{1,6}\s+|>\s?|[-*+]\s+(?:\[[ xX]\]\s+)?|\d+[.)]\s+)/, '')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\*\*|__|~~|`/g, '')
    .trim();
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

export type DetailKind = 'body' | 'tags' | 'location' | 'link';

export interface HitView {
  /** 第一行（标题），去掉了 Markdown 记号 */
  title: string;
  titleMarks: Range[];
  /** 父节点路径（最近的两层）：「周末 › 买菜」；根节点是空的 */
  crumb: string;
  /** 标题里没有、在别处找到的：后面几行里的那一句、标签、地点、链接 */
  detail: string | null;
  detailKind: DetailKind | null;
  detailMarks: Range[];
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

export function describeHit(n: LNode, nodes: NodeMap, text: string, loose = false): HitView {
  const q = parseQuery(text);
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
  };
  const want = q.words.find((w) => !spot(ft, w, loose));
  const tagsLine = () => n.tags.map((t) => '#' + t).join(' ');
  if (want) {
    const has = (s: string) => !!spot(fold(s), want, loose);
    for (const raw of lines.slice(1)) {
      const line = plain(raw);
      const at = spot(fold(line), want, loose);
      if (at) {
        view.detail = around(line, at[0]);
        view.detailKind = 'body';
        break;
      }
    }
    if (!view.detail) {
      const link = n.links.find((l) => has(l.title) || has(displayUrl(l.url)));
      if (n.tags.some(has)) {
        view.detail = tagsLine();
        view.detailKind = 'tags';
      } else if (has(n.location ?? '')) {
        view.detail = n.location;
        view.detailKind = 'location';
      } else if (link) {
        view.detail = has(link.title) ? link.title : displayUrl(link.url);
        view.detailKind = 'link';
      }
    }
  } else if (q.tags.length) {
    view.detail = tagsLine();
    view.detailKind = 'tags';
  }
  if (view.detail) view.detailMarks = marksOf(view.detail, [...q.words, ...q.tags], loose);
  return view;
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
