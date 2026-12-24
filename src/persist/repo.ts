// 存储：桌面程序走 Rust 端的 SQLite，网页存在浏览器的 IndexedDB 里；示例数据放 localStorage，和真的分开。

import { invoke } from '@tauri-apps/api/core';
import type { Change, LNode } from '../model/types';
import { COLORS, SCHEMA, TYPE_LABEL } from '../model/types';
import { makeNode } from '../model/actions';
import { demoNodes } from './demo';
import { DEMO_KEY, isDemo, isTauri } from './env';
import { OPENABLE } from '../lib/markdown';
import { files } from './files';
import * as idb from './idb';
import { foldOps, opOf, pushAll, type Op, type Push } from '../sync/merge';

export { isTauri };

export interface DataInfo {
  dbPath: string;
  backupDir: string;
  keep: number;
  lastBackup: string | null;
}

export type { HistoryEntry as HistoryItem } from '../lib/history';
import type { HistoryEntry as HistoryItem } from '../lib/history';

export interface DbStatus {
  /** 启动时数据库没打开的原因；打开了是 null */
  error: string | null;
  path: string;
  /** 数据换过位置 */
  customDir: boolean;
  /** 测试模式（设了 LIFELINE_DATA_DIR）：顶栏显示「测试数据」，免得和正在用的那个搞混 */
  testMode: boolean;
}

export interface Loaded {
  nodes: LNode[];
  /** 读不出来、跳过的条数 */
  skipped: number;
  /** 旧版本的节点迁移成了新格式：要存回去（before 是原来的样子，进修改历史） */
  migrated: Change[];
}

/** 这台设备和服务器对到哪了。epoch 是 null：还没对过 */
export interface SyncPos {
  epoch: string | null;
  rev: number;
  /** 见过的最晚的一次改动是什么时候 */
  clock: number;
}

/** 同步要用的那几样。「还没送出去的改动」就记在修改记录里，断网、关掉程序都丢不了 */
export interface SyncStore {
  pos(): Promise<SyncPos>;
  /**
   * 还没送出去的改动；all：整份都送。mark 记下送到了哪，对完以后还给 settle。
   * hold：这一条先扣着（刚新建、还空着）。从它开始的都等下次，mark 停在它前面
   */
  outbox(all: boolean, hold: string | null): Promise<{ mark: number; out: Push[] }>;
  /** 对完一次：收下别处的改动，mark 以前的算送到了，都在一次写入里。mark 是 0：只写，没有新送到的；前后一样的只是补写，不进修改历史 */
  settle(pos: SyncPos, mark: number, changes: Change[]): Promise<void>;
}

export interface Repo {
  /** 读全部节点；读不出来的条目跳过并计数，旧版本的迁移成新格式 */
  load(): Promise<Loaded>;
  /** 迁移数据格式之前单独备份一份（这一版只备份一次，不参与自动清理）；返回备份路径，已经备份过返回 null */
  backupBefore(tag: string): Promise<string | null>;
  status(): Promise<DbStatus>;
  /** 启动时没打开的数据库再试一次 */
  retryOpen(): Promise<void>;
  /** 换过位置的数据找不到了：改回默认位置再打开 */
  useDefaultLocation(): Promise<void>;
  /** ts：这次改动算什么时候改的（sync/clock.ts） */
  apply(changes: Change[], ts: number): Promise<void>;
  /** 能不能和服务器同步。示例数据不能 */
  sync?: SyncStore;
  openLink(url: string): Promise<void>;
  /** 节点的修改历史，新的在前；不支持返回 null */
  history(id: string): Promise<HistoryItem[] | null>;
  /** 数据放在哪、备份在哪。这里往下四个只有桌面程序用得着，网页的界面上没有 */
  info(): Promise<DataInfo>;
  backupNow(): Promise<string>;
  /** 今天还没备份过就备份一份，返回备份路径；已经备份过返回 null */
  autoBackup(): Promise<string | null>;
  setBackupDir(dir: string): Promise<void>;
  moveData(dir: string): Promise<string>;
  /** 让用户选位置导出，取消返回 null */
  exportJson(nodes: LNode[]): Promise<string | null>;
  /** 让用户选文件导入，取消返回 null */
  importJson(): Promise<LNode[] | null>;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const oneLine = (s: string) => s.replace(/\s*\n\s*/g, ' · ').trim();

/**
 * 版本 1（0.3）→ 版本 2：类型换成 文字 / 待办 / 日程 / 购物，状态只剩完成和没完成；
 * 不再有的字段（备注、在哪买、预计耗时、非日程的地点）里填过的内容并进正文，一个字都不丢。
 * 附件和旧的提醒提前量原样留在数据里（界面上不再显示）。
 */
function migrateV2(n: LNode) {
  const t = n.type as string;
  if (t === 'memo' || t === 'idea') n.type = 'text';
  const st = n.status as string;
  if (st === 'doing') n.status = 'todo';
  if (st === 'dropped') n.status = 'done';
  const note = n.note.trim();
  const extras: string[] = [];
  if (n.store.trim()) extras.push(`在${n.store.trim()}买`);
  if (n.location.trim() && n.type !== 'event') extras.push(`地点：${n.location.trim()}`);
  if (n.estimate !== null) extras.push(`预计 ${n.estimate} 分钟`);
  if (note || extras.length) {
    const title = n.title;
    const tail = extras.join(' · ');
    if (n.type === 'text') n.title = [title, note, tail].filter(Boolean).join('\n\n');
    else if (n.type === 'todo') n.title = [title, note, tail].filter(Boolean).join('\n');
    else if (n.type === 'event') n.title = [title, [oneLine(note), tail].filter(Boolean).join(' · ')].join('\n');
    else n.title = [title, oneLine(note), tail].filter(Boolean).join(' · ');
    n.note = '';
    n.store = '';
    n.estimate = null;
    if (n.type !== 'event') n.location = '';
  }
}

/** 读出来的数据：缺字段补默认值，类型不对的换成默认值，旧版本的迁移成新格式 */
export function normalize(raw: Partial<LNode> & { id: string }): LNode {
  const n = { ...makeNode({ date: null }), ...raw } as LNode;
  if (!Array.isArray(n.reminders)) n.reminders = [];
  if (!Array.isArray(n.links)) n.links = [];
  if (!Array.isArray(n.tags)) n.tags = [];
  if (!Array.isArray(n.attachments)) n.attachments = [];
  if (n.date !== null && !DATE_RE.test(String(n.date))) n.date = null;
  if (n.deadline !== null && !DATE_RE.test(String(n.deadline))) n.deadline = null;
  if (![0, 1, 2, 3].includes(n.priority)) n.priority = 0;
  // 坏掉的数据或手改过的导入文件：类型不对的字段换成默认值，免得界面渲染时出错
  for (const k of ['title', 'note', 'store', 'location'] as const) if (typeof n[k] !== 'string') n[k] = n[k] == null ? '' : String(n[k]);
  for (const k of ['qty', 'price', 'estimate'] as const) if (n[k] !== null && !Number.isFinite(n[k])) n[k] = null;
  for (const k of ['col', 'order'] as const) if (!Number.isFinite(n[k])) n[k] = 0;
  if ((Number(raw.v) || 1) < 2) migrateV2(n);
  if (!(n.type in TYPE_LABEL)) n.type = 'text';
  if (n.status !== 'todo' && n.status !== 'done') n.status = 'todo';
  if (n.color !== null && !COLORS.includes(n.color)) n.color = null;
  if (n.side !== 'above' && n.side !== 'below') n.side = 'below';
  if (n.time !== null && !/^\d{2}:\d{2}$/.test(String(n.time))) n.time = null;
  if (n.parentId !== null && typeof n.parentId !== 'string') n.parentId = null;
  if (n.parentId === n.id) n.parentId = null;
  n.reminders = n.reminders.filter((m) => Number.isFinite(m));
  n.tags = n.tags.filter((t) => typeof t === 'string');
  n.links = n.links.filter((l) => l && typeof l.url === 'string').map((l) => ({ url: l.url, title: typeof l.title === 'string' ? l.title : '' }));
  n.attachments = n.attachments.filter((a) => a && typeof a.path === 'string' && typeof a.name === 'string');
  if (n.repeat && (typeof n.repeat !== 'object' || !['daily', 'weekly', 'monthly', 'yearly'].includes(n.repeat.freq))) n.repeat = null;
  n.v = SCHEMA;
  return n;
}

/** 一条原始数据：读得出来就规范化；版本旧的记进 migrated */
function readOne(raw: unknown, out: Loaded) {
  if (!raw || typeof raw !== 'object' || typeof (raw as LNode).id !== 'string') {
    out.skipped += 1;
    return;
  }
  const n = normalize(raw as LNode);
  out.nodes.push(n);
  if ((Number((raw as LNode).v) || 1) < SCHEMA) out.migrated.push({ id: n.id, before: raw as LNode, after: n });
}

/** 解析导出的 JSON，校验后补齐字段 */
export function parseExport(text: string): LNode[] {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('这个文件不是有效的 JSON');
  }
  const list = Array.isArray(data) ? data : (data as { nodes?: unknown })?.nodes;
  if (!Array.isArray(list)) throw new Error('文件里没有找到节点列表');
  const out: LNode[] = [];
  for (const item of list) {
    if (!item || typeof item !== 'object' || typeof (item as LNode).id !== 'string') continue;
    out.push(normalize(item as LNode));
  }
  if (!out.length) throw new Error('文件里没有能导入的节点');
  return out;
}

const pad = (n: number) => String(n).padStart(2, '0');

/** 本地时间 20261210-073015 */
function stamp(d = new Date()): string {
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

function exportPayload(nodes: LNode[]): string {
  return JSON.stringify({ app: 'LifeLine', version: 1, exportedAt: new Date().toISOString(), nodes }, null, 2);
}

const parseNode = (s: string | null): LNode | null => {
  if (!s) return null;
  try {
    return normalize(JSON.parse(s));
  } catch {
    return null;
  }
};

class TauriRepo implements Repo {
  async load() {
    const rows = await invoke<string[]>('db_load');
    const out: Loaded = { nodes: [], skipped: 0, migrated: [] };
    for (const r of rows) {
      let raw: unknown;
      try {
        raw = JSON.parse(r);
      } catch {
        out.skipped += 1;
        continue;
      }
      readOne(raw, out);
    }
    return out;
  }
  async backupBefore(tag: string) {
    return invoke<string | null>('backup_before', { tag, stamp: stamp() });
  }
  async status() {
    return invoke<DbStatus>('db_status');
  }
  async retryOpen() {
    await invoke('db_retry');
  }
  async useDefaultLocation() {
    await invoke('db_use_default');
  }
  async apply(changes: Change[], ts: number) {
    await invoke('db_apply', { changes, ts });
  }
  sync: SyncStore = {
    pos: () => invoke<SyncPos>('sync_pos'),
    async outbox(all, hold) {
      type Row = { ts: number; id: string; before: string | null; after: string | null };
      const r = await invoke<{ mark: number; ops: Row[]; nodes: string[]; deleted: { id: string; ts: number }[] }>('sync_outbox', { all, hold });
      const raw = (s: string | null) => (s === null ? null : (JSON.parse(s) as LNode));
      const ops = r.ops.map((o) => opOf({ id: o.id, before: raw(o.before), after: raw(o.after) }, o.ts)).filter((o): o is Op => !!o);
      // 存着的是旧格式的（刚升级还没存回去）也要送新格式的
      const nodes = r.nodes.map((s) => normalize(raw(s) as LNode));
      const now = new Map(nodes.map((n) => [n.id, n]));
      return { mark: r.mark, out: all ? pushAll(nodes, ops, r.deleted) : foldOps(ops, (id) => now.get(id)) };
    },
    settle: (pos, mark, changes) => invoke('sync_settle', { pos, mark, changes }),
  };
  async openLink(url: string) {
    await invoke('open_link', { url });
  }
  async history(id: string) {
    const rows = await invoke<{ ts: number; kind: HistoryItem['kind']; before: string | null; after: string | null }[]>('node_history', {
      id,
      limit: 50,
    });
    return rows.map((r) => ({ ts: r.ts, kind: r.kind, before: parseNode(r.before), after: parseNode(r.after) }));
  }
  async info() {
    return invoke<DataInfo>('data_info');
  }
  async backupNow() {
    return invoke<string>('backup_now', { stamp: stamp() });
  }
  async autoBackup() {
    const s = stamp();
    return invoke<string | null>('auto_backup', { day: s.slice(0, 8), stamp: s });
  }
  async setBackupDir(dir: string) {
    await invoke('set_backup_dir', { dir });
  }
  async moveData(dir: string) {
    return invoke<string>('move_data', { dir });
  }
  async exportJson(nodes: LNode[]) {
    const path = await files.saveJson(`LifeLine 导出 ${stamp().slice(0, 8)}.json`);
    if (!path) return null;
    await invoke('write_text', { path, text: exportPayload(nodes) });
    return path;
  }
  async importJson() {
    const path = await files.openJson();
    if (!path) return null;
    return parseExport(await invoke<string>('read_text', { path }));
  }
}

/** 只有桌面程序有的，网页的界面上没有这些按钮 */
const notHere = async (): Promise<never> => {
  throw new Error('只有桌面程序才有');
};

class LocalRepo implements Repo {
  private demo = isDemo;
  private key = isDemo ? DEMO_KEY : 'lifeline.nodes';
  private read(): Record<string, LNode> {
    try {
      return JSON.parse(localStorage.getItem(this.key) ?? '{}');
    } catch {
      return {};
    }
  }
  async load() {
    let map = this.read();
    if (this.demo && !Object.keys(map).length) {
      map = Object.fromEntries(demoNodes().map((x) => [x.id, x]));
      localStorage.setItem(this.key, JSON.stringify(map));
    }
    const out: Loaded = { nodes: [], skipped: 0, migrated: [] };
    for (const raw of Object.values(map)) readOne(raw, out);
    return out;
  }
  sync?: SyncStore;
  async backupBefore() {
    return null;
  }
  async status(): Promise<DbStatus> {
    return { error: null, path: this.key, customDir: false, testMode: false };
  }
  async retryOpen() {}
  async useDefaultLocation() {}
  async apply(changes: Change[], _ts?: number) {
    const map = this.read();
    for (const c of changes) {
      if (c.after) map[c.id] = c.after;
      else delete map[c.id];
    }
    try {
      localStorage.setItem(this.key, JSON.stringify(map));
    } catch {
      /* 示例数据，存不下就算了 */
    }
  }
  info = notHere;
  backupNow = notHere;
  setBackupDir = notHere;
  moveData = notHere;
  openLink(url: string): Promise<void> {
    // 说法和桌面程序的 open_link 一样
    if (!OPENABLE.test(url)) return Promise.reject('只能打开 http、https、mailto 和 obsidian 链接');
    if (/^http/i.test(url)) window.open(url, '_blank', 'noopener');
    // 交给邮件、Obsidian 去开的，不用多开一个空白标签页
    else location.href = url;
    return Promise.resolve();
  }
  async history() {
    return null;
  }
  async autoBackup() {
    return null;
  }
  async exportJson(nodes: LNode[]) {
    const blob = new Blob([exportPayload(nodes)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `LifeLine 导出 ${stamp().slice(0, 8)}.json`;
    a.click();
    // 有的浏览器过一会儿才真的去拿，别收太早
    setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
    return `下载文件夹：${a.download}`;
  }
  importJson(): Promise<LNode[] | null> {
    return new Promise((resolve, reject) => {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = '.json,application/json';
      input.oncancel = () => resolve(null);
      input.onchange = async () => {
        const f = input.files?.[0];
        if (!f) return resolve(null);
        try {
          resolve(parseExport(await f.text()));
        } catch (e) {
          reject(e);
        }
      };
      input.click();
    });
  }
}

/** 网页：整份存在浏览器的 IndexedDB 里，断网也有。别的（导出、打开链接）和示例数据那个一样 */
class WebRepo extends LocalRepo {
  async load() {
    const out: Loaded = { nodes: [], skipped: 0, migrated: [] };
    for (const raw of await idb.loadNodes()) readOne(raw, out);
    return out;
  }
  async status(): Promise<DbStatus> {
    return { error: null, path: 'IndexedDB', customDir: false, testMode: false };
  }
  apply = idb.apply;
  sync = idb.syncStore;
}

/** 示例数据、跑在 Node 里的单元测试：没有 IndexedDB，也不用同步 */
const local = isDemo || typeof indexedDB === 'undefined';
export const repo: Repo = isTauri ? new TauriRepo() : local ? new LocalRepo() : new WebRepo();
