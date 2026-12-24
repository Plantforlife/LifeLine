// 服务器上的那一份数据：data/lifeline.db（SQLite）。每次有改动就涨一个版本号，设备拿着上次的版本号来要后面的。

import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { blank, isGone, merge } from './merge.mjs';

/** 每天备份一份，留这么多份 */
const KEEP = 30;
/** 设备的钟最多快这么多，再快就按服务器的钟算 */
const FAST_CLOCK = 60_000;

/** 编号最长这么多 */
const ID_MAX = 200;
const FIELD = /^[a-z][A-Za-z0-9]{0,39}$/;

export class Refused extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const isTime = (v) => Number.isSafeInteger(v) && v > 0;
const isMap = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

/** 送来的改动长得对不对：不对就整批不要，不会写进去一半 */
function check(changes) {
  if (!Array.isArray(changes) || changes.length > 50_000) throw new Refused(400, '改动的格式不对');
  for (const c of changes) {
    const ok = isMap(c) && typeof c.id === 'string' && c.id !== '' && c.id.length <= ID_MAX && isMap(c.n) && isMap(c.t) && (c.del === undefined || isTime(c.del));
    if (!ok || !Object.entries(c.t).every(([k, at]) => FIELD.test(k) && isTime(at) && c.n[k] !== undefined)) throw new Refused(400, '改动的格式不对');
  }
}

const pad = (n) => String(n).padStart(2, '0');
const dayOf = (ms) => {
  const d = new Date(ms);
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
};

export function openData(dir, { now = Date.now, file = join(dir, 'lifeline.db') } = {}) {
  mkdirSync(dir, { recursive: true });
  const backups = join(dir, 'backups');
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = FULL;
    CREATE TABLE IF NOT EXISTS nodes (id TEXT PRIMARY KEY, rev INTEGER NOT NULL, gone INTEGER NOT NULL, del INTEGER NOT NULL, n TEXT NOT NULL, t TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS nodes_by_rev ON nodes(rev);
    CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  `);
  const sql = {
    meta: db.prepare('SELECT value FROM meta WHERE key = ?'),
    setMeta: db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'),
    one: db.prepare('SELECT * FROM nodes WHERE id = ?'),
    put: db.prepare('INSERT INTO nodes (id, rev, gone, del, n, t) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET rev = excluded.rev, gone = excluded.gone, del = excluded.del, n = excluded.n, t = excluded.t'),
    since: db.prepare('SELECT id, gone, n FROM nodes WHERE rev > ?'),
    alive: db.prepare('SELECT id, gone, n FROM nodes WHERE gone = 0'),
    count: db.prepare('SELECT COUNT(*) AS c FROM nodes WHERE gone = 0'),
  };
  const num = (key) => Number(sql.meta.get(key)?.value ?? 0);
  // 这份数据的编号。换了一份（从备份恢复、整个重来），编号就不一样，设备会从头对一遍
  if (!sql.meta.get('epoch')) sql.setMeta.run('epoch', randomUUID());
  const meta = { epoch: sql.meta.get('epoch').value, rev: num('rev'), clock: num('clock'), schema: num('schema') };

  const listeners = new Set();
  const show = (r) => (r.gone ? { id: r.id, gone: true } : { id: r.id, n: JSON.parse(r.n) });

  /** 今天还没备份过就备份一份。备份里换一个编号：哪天拿它恢复，设备自己会发现 */
  function backup() {
    const name = `lifeline-${dayOf(now())}.db`;
    const file = join(backups, name);
    if (existsSync(file)) return null;
    mkdirSync(backups, { recursive: true });
    db.prepare('VACUUM INTO ?').run(file);
    const copy = new DatabaseSync(file);
    copy.prepare("UPDATE meta SET value = ? WHERE key = 'epoch'").run(randomUUID());
    copy.close();
    const old = readdirSync(backups).filter((f) => /^lifeline-\d{8}\.db$/.test(f)).sort().slice(0, -KEEP);
    for (const f of old) rmSync(join(backups, f));
    return file;
  }

  /**
   * 对一次：先收下这台设备的改动，再把它还不知道的给它。
   * epoch、since：它上次对到哪。epoch 是 null：第一次来，整份给它。
   * more：后面还有几批，先只收、不给，最后一批再一起给。
   */
  function sync({ epoch = null, since = 0, schema = 0, changes = [], more = false }) {
    check(changes);
    if (!Number.isSafeInteger(since) || since < 0 || !Number.isSafeInteger(schema)) throw new Refused(400, '改动的格式不对');
    // 旧版程序不认识新版的数据：让它先更新，免得改坏
    if (schema < meta.schema) throw new Refused(426, '别的设备已经用上新版了，这一台也要先更新');
    // 它对的不是这一份，或者这一份是从备份恢复的：告诉它从头来
    if (epoch !== null && (epoch !== meta.epoch || since > meta.rev)) return { reset: true };
    const mine = new Set();
    if (changes.length) {
      if (meta.rev) backup();
      const latest = now() + FAST_CLOCK;
      const next = { ...meta, rev: meta.rev + 1, schema };
      let changed = false;
      db.exec('BEGIN IMMEDIATE');
      try {
        for (const c of changes) {
          const row = sql.one.get(c.id);
          // 没听说过的，又说删掉了：不用记
          if (!row && !Object.keys(c.t).length) continue;
          mine.add(c.id);
          const doc = row ? { n: JSON.parse(row.n), t: JSON.parse(row.t), del: row.del } : blank();
          const seen = merge(doc, c, latest);
          changed ||= seen;
          sql.put.run(c.id, seen || !row ? next.rev : row.rev, isGone(doc) ? 1 : 0, doc.del, JSON.stringify(doc.n), JSON.stringify(doc.t));
          next.clock = Math.max(next.clock, doc.del, ...Object.values(doc.t));
        }
        if (!changed) next.rev = meta.rev;
        for (const k of ['rev', 'clock', 'schema']) sql.setMeta.run(k, String(next[k]));
        db.exec('COMMIT');
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
      Object.assign(meta, next);
      if (changed) for (const f of listeners) f(meta.rev);
    }
    const at = { epoch: meta.epoch, rev: meta.rev, clock: meta.clock, count: sql.count.get().c };
    if (more) return { ...at, nodes: [] };
    const rows = epoch === null ? sql.alive.all() : sql.since.all(since);
    const nodes = new Map(rows.map((r) => [r.id, show(r)]));
    // 它送来的也都还给它：没被采用的（别处改得更晚），它要改回来
    for (const id of mine) if (!nodes.has(id)) nodes.set(id, show(sql.one.get(id)));
    return { ...at, nodes: [...nodes.values()] };
  }

  return {
    sync,
    backup,
    at: () => ({ epoch: meta.epoch, rev: meta.rev }),
    /** 有新改动时叫一声；返回取消的办法 */
    onChange(f) {
      listeners.add(f);
      return () => listeners.delete(f);
    },
    close: () => db.close(),
  };
}
