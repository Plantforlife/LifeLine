// 用 canvas 量文字宽度，估算节点卡片的宽高。
// 卡片真实高度由 ResizeObserver 量出来回填，这里的估算只是第一帧用的；宽度直接用这里算的。

import { EDIT_HINT, L, NOTE_HINT, PLACEHOLDER_TITLE } from './constants';
import type { LNode } from '../model/types';
import { firstLine, hasCheck, restLines, titleText } from '../model/types';
import { shortDate, todayKey } from '../lib/dates';

/** 和 styles/tokens.css 的 --font、--mono 一致：量出来的宽度才和显示的一样 */
export const UI_FONT = '-apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "HarmonyOS Sans SC", "MiSans", "Microsoft YaHei UI", "Microsoft YaHei", "Noto Sans SC", system-ui, sans-serif';
export const MONO_FONT = 'ui-monospace, "SF Mono", "Cascadia Mono", "JetBrains Mono", Consolas, "PingFang SC", "HarmonyOS Sans SC", "MiSans", "Microsoft YaHei UI", "Microsoft YaHei", monospace';

let ctx: CanvasRenderingContext2D | null | undefined;
function getCtx(): CanvasRenderingContext2D | null {
  if (ctx !== undefined) return ctx;
  ctx = typeof document !== 'undefined' ? document.createElement('canvas').getContext('2d') : null;
  return ctx;
}

/** 没有 canvas 时（单元测试）的近似宽度 */
function approx(s: string, size: number, mono: boolean): number {
  let w = 0;
  for (const ch of s) w += ch.charCodeAt(0) < 0x2e80 ? size * (mono ? 0.6 : 0.56) : size;
  return w;
}

const cache = new Map<string, number>();

export function textWidth(s: string, size: number = L.FONT_SIZE, mono = false): number {
  const key = (mono ? 'm' : 'u') + size + '|' + s;
  const hit = cache.get(key);
  if (hit !== undefined) return hit;
  const c = getCtx();
  let w: number;
  if (c) {
    c.font = `${size}px ${mono ? MONO_FONT : UI_FONT}`;
    w = c.measureText(s).width;
  } else {
    w = approx(s, size, mono);
  }
  // 每个标题、每个字各占一条；几千个节点时 5000 条会反复清空重量，放宽到 5 万条（几 MB）
  if (cache.size > 50000) cache.clear();
  cache.set(key, w);
  return w;
}

/** 切成换行单位：中日文每个字一个单位，西文按词，空白单独一个 */
function tokens(s: string): string[] {
  return s.match(/[⺀-鿿豈-﫿＀-￯]|[^\s⺀-鿿豈-﫿＀-￯]+|\s+/g) ?? [];
}

/** 估算在 maxW 宽度内会折成几行 */
export function lineCount(s: string, maxW: number, size: number = L.FONT_SIZE): number {
  let lines = 0;
  for (const para of s.split('\n')) {
    lines += 1;
    let x = 0;
    for (const t of tokens(para)) {
      const w = textWidth(t, size);
      if (x + w <= maxW) {
        x += w;
        continue;
      }
      if (/^\s+$/.test(t)) {
        x = 0;
        lines += 1;
        continue;
      }
      if (w > maxW) {
        // 一个词比整行还长，按字符拆
        for (const ch of t) {
          const cw = textWidth(ch, size);
          if (x + cw > maxW && x > 0) {
            lines += 1;
            x = 0;
          }
          x += cw;
        }
        continue;
      }
      lines += 1;
      x = w;
    }
  }
  return Math.max(1, lines);
}

/** 截止日期在卡片上的写法：12/15（只有待办有截止日期）；离它那天太远、光看月日会弄错年份时带上年份 */
export function deadlineText(n: LNode): string | null {
  return n.type === 'todo' && n.deadline ? shortDate(n.deadline, n.date ?? todayKey()) : null;
}

/** 时刻（待办、日程） */
export const timeText = (n: LNode): string | null => (n.type === 'todo' || n.type === 'event' ? n.time : null);

/** 卡片右侧的小字（时刻、子项进度），用等宽字体显示 */
export function metaParts(n: LNode, progress: string | null): string[] {
  return [timeText(n), progress].filter((x): x is string => !!x);
}

/** 卡片右侧的小图标：有链接、重复 */
export function metaIcons(n: LNode): { link: boolean; repeat: boolean } {
  return { link: n.links.length > 0, repeat: n.type === 'todo' && !!n.repeat };
}

/** 标题前的优先级记号：! / !! / !!!（只有待办有） */
export const prioMark = (n: LNode): string => (n.type === 'todo' && n.priority > 0 ? '!'.repeat(n.priority) + ' ' : '');

export const money = (v: number) => (Number.isInteger(v) ? String(v) : v.toFixed(2));

/** 购物卡片底部：单价；数量 2 个以上时加上数量和小计 */
export function priceText(n: LNode): string | null {
  if (n.type !== 'shopping') return null;
  const q = n.qty ?? 1;
  if (n.price === null) return q >= 2 ? `× ${money(q)}` : null;
  return q >= 2 ? `¥${money(n.price)} × ${money(q)} = ¥${money(n.price * q)}` : `¥${money(n.price)}`;
}

/** 卡片各部分的文字：渲染和估算尺寸都用它，两边对得上 */
export interface CardParts {
  check: boolean;
  /** 类型图标（日程、购物） */
  icon: boolean;
  /** 文字类型：整段 Markdown；其他类型是 null */
  markdown: string | null;
  /** 第一行（不含优先级记号和路径） */
  head: string;
  /** 第一行下面的小字（以前写的待办的其余几行、日程的第二行） */
  small: string[];
  /** 备注 */
  note: string;
  /** 日程的地点 */
  place: string;
  /** 购物的价格 */
  price: string | null;
  /** 「#家务 #周末」 */
  tags: string;
}

export function cardParts(n: LNode): CardParts {
  const tags = n.tags.length ? n.tags.map((t) => '#' + t).join(' ') : '';
  const base = { check: hasCheck(n), icon: n.type === 'event' || n.type === 'shopping', tags, place: '', price: null, small: [] as string[], note: n.note.trimEnd() };
  if (n.type === 'text') return { ...base, markdown: n.title, head: firstLine(n.title) };
  if (n.type === 'shopping') return { ...base, markdown: null, head: n.title.split('\n').join(' '), price: priceText(n) };
  const rest = restLines(n.title).replace(/\n+$/, '');
  if (n.type === 'event') return { ...base, markdown: null, head: firstLine(n.title), small: rest ? [rest.split('\n').join(' ')] : [], place: n.location };
  return { ...base, markdown: null, head: firstLine(n.title), small: rest ? rest.split('\n') : [] };
}

export const META_ICON = 14;
const FLAG_ICON = 12;
const PLACE_ICON = 12;

/** 中等缩放（只剩标题）时卡片的高度 */
export const COMPACT_H = 28;

/** 只剩标题的卡片：一行，太长显示省略号 */
export function compactSize(n: LNode, crumb?: string): { w: number; h: number } {
  const text = prioMark(n) + (crumb ?? '') + (titleText(n) || PLACEHOLDER_TITLE);
  const w = Math.min(200, Math.max(72, Math.ceil(textWidth(text)) + L.PAD_X * 2 + 2 + (n.color ? 3 : 0)));
  return { w, h: COMPACT_H };
}

/** 卡片右侧小图标和小字一共多宽（不含和标题之间的间距）；没有就是 0 */
function metaWidth(n: LNode, progress: string | null): number {
  const parts = metaParts(n, progress);
  const iconCount = Object.values(metaIcons(n)).filter(Boolean).length;
  const dl = deadlineText(n);
  const dlW = dl ? FLAG_ICON + 2 + textWidth(dl, L.META_FONT_SIZE, true) : 0;
  const items = parts.length + iconCount + (dl ? 1 : 0);
  if (!items) return 0;
  return Math.ceil(parts.reduce((s, p) => s + textWidth(p, L.META_FONT_SIZE, true), 0) + iconCount * META_ICON + dlW + (items - 1) * L.GAP);
}

/** 内容左边的固定部分：内边距、勾选圈、类型图标 */
function chromeWidth(p: CardParts): number {
  return L.PAD_X * 2 + (p.check ? L.CHECK_W + L.GAP : 0) + (p.icon ? L.TYPE_W + L.GAP : 0);
}

/**
 * 小图标和小字太多、和标题挤在一行放不下时，放到标题下面另起一行，免得把标题挤成一个字一行。
 * 判断：和标题一行放不下，而且小图标和小字要占掉标题可用宽度的四成以上。文字类型的小图标总在底部一行。
 */
export function metaBelow(n: LNode, progress: string | null, crumb?: string): boolean {
  if (n.type === 'text') return false;
  const metaW = metaWidth(n, progress);
  if (!metaW) return false;
  const p = cardParts(n);
  const base = chromeWidth(p);
  const headW = Math.ceil(textWidth(prioMark(n) + (crumb ?? '') + (p.head || PLACEHOLDER_TITLE))) + 2;
  if (base + metaW + L.GAP + headW <= L.NODE_MAX_W) return false;
  return metaW + L.GAP > (L.NODE_MAX_W - base) * 0.4;
}

/**
 * 正在编辑的卡片宽度：按编辑框里的原文量（Markdown 符号也算），空的时候按提示文字量。
 * 打字时卡片跟着变宽，不会挤在最小宽度里一行只有几个字。标题右边的小图标和小字编辑时也在，要算上。
 * note：正在写的备注，没在写是 null
 */
export function editorWidth(n: LNode, text: string, progress: string | null = null, note: string | null = null): number {
  const metaW = n.type === 'text' || metaBelow(n, progress) ? 0 : metaWidth(n, progress);
  const base = chromeWidth(cardParts(n));
  // 多留几像素给光标，免得刚好放满一行时被挤到下一行
  const longest = (s: string, size?: number) => Math.max(...s.split('\n').map((l) => Math.ceil(textWidth(l, size)) + 4));
  const body = Math.ceil(textWidth(prioMark(n))) + longest(text || EDIT_HINT) + (metaW ? metaW + L.GAP : 0);
  return Math.min(n.type === 'text' ? L.TEXT_MAX_W : L.NODE_MAX_W, Math.max(L.NODE_MIN_W, base + body, note === null ? 0 : base + longest(note || NOTE_HINT, L.SMALL_FONT)));
}

/** 列表每一级缩进多少、引用的竖线占多少、列表里的勾选框占多少（对应 app.css 里 .card-md 的 ul、blockquote、input） */
const MD = { LIST: 18, QUOTE: 12, CHECK: 23 };

/** Markdown 一行大概显示成什么样：去掉记号以后的文字、左边被缩进占掉的宽度、字号 */
function mdLine(line: string): { text: string; left: number; size: number } {
  const [head, pad, mark = ''] = /^(\s*)(#{1,6}\s+|[-*+]\s+\[[ xX]\]\s+|[-*+]\s+|\d+[.)]\s+|>\s?)?/.exec(line) as RegExpExecArray;
  const text = line
    .slice(head.length)
    .replace(/[*_`~]/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1');
  const level = mark.startsWith('#') ? mark.trim().length : 0;
  const deeper = MD.LIST * Math.min(5, Math.floor(pad.length / 2));
  const left = !mark || level ? 0 : mark.startsWith('>') ? MD.QUOTE : deeper + (mark.includes('[') ? MD.CHECK : MD.LIST);
  return { text, left, size: level === 1 ? 16 : level === 2 ? 15 : L.FONT_SIZE };
}

/** 节点卡片的估算尺寸：宽度在最小、最大之间跟着内容变，超过最大宽度就换行 */
export function nodeSize(n: LNode, progress: string | null, crumb?: string): { w: number; h: number } {
  const p = cardParts(n);
  const base = chromeWidth(p);
  const metaW = metaWidth(n, progress);
  const smallW = (s: string) => Math.ceil(textWidth(s, L.SMALL_FONT)) + 2;
  const note = p.note ? p.note.split('\n') : [];
  const noteW = Math.max(0, ...note.map(smallW));
  const noteLines = (avail: number) => Math.min(L.NOTE_LINES, note.reduce((s, l) => s + lineCount(l || ' ', avail, L.SMALL_FONT), 0));

  if (p.markdown !== null) {
    // 文字：宽度按最长的一行估，高度按行数估（标题、列表的真实高度靠 ResizeObserver 量）
    const lines = ((crumb ?? '') + (p.markdown || PLACEHOLDER_TITLE)).split('\n').map(mdLine);
    const longest = Math.max(...lines.map((l) => l.left + Math.ceil(textWidth(l.text, l.size)) + 2));
    const footer = p.tags || metaW ? smallW(p.tags) + (metaW ? metaW + L.GAP : 0) : 0;
    const w = Math.min(L.TEXT_MAX_W, Math.max(L.NODE_MIN_W, base + longest, base + footer, base + noteW));
    const rows = lines.reduce((s, l) => s + (l.text.trim() ? lineCount(l.text, w - base - l.left, l.size) : 0.5), 0);
    return { w, h: Math.round(L.PAD_Y * 2 + Math.max(1, rows) * L.LINE_H + noteLines(w - base) * L.SMALL_H + (footer ? L.SMALL_H + L.FOOT_GAP : 0)) };
  }

  const head = prioMark(n) + (crumb ?? '') + (p.head || PLACEHOLDER_TITLE);
  const headW = Math.ceil(textWidth(head)) + 2;
  const below = metaBelow(n, progress, crumb);
  const extra = [...p.small, p.tags].filter(Boolean);
  // 价格用等宽字体显示，按等宽量
  const priceW = p.price ? Math.ceil(textWidth(p.price, L.SMALL_FONT, true)) + 2 : 0;
  const extraW = Math.max(noteW, ...extra.map(smallW), priceW, p.place ? smallW(p.place) + PLACE_ICON + 4 : 0);
  const w = Math.min(
    L.NODE_MAX_W,
    Math.max(L.NODE_MIN_W, base + headW + (below || !metaW ? 0 : metaW + L.GAP), base + extraW, below ? base + metaW : 0),
  );
  const avail = w - base;
  const headLines = lineCount(head, below || !metaW ? avail : Math.max(40, avail - metaW - L.GAP));
  const smallLines =
    p.small.reduce((s, l) => s + lineCount(l || ' ', avail, L.SMALL_FONT), 0) +
    noteLines(avail) +
    (p.place ? 1 : 0) +
    (p.price ? 1 : 0) +
    (p.tags ? lineCount(p.tags, avail, L.SMALL_FONT) : 0);
  return { w, h: L.PAD_Y * 2 + headLines * L.LINE_H + smallLines * L.SMALL_H + (p.tags ? L.FOOT_GAP : 0) + (below ? L.LINE_H : 0) };
}
