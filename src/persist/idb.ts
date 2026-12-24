// 网页存数据的地方：IndexedDB。节点一份，还没送出去的改动一份，和服务器对到哪了一份。

import type { Change, LNode } from '../model/types';
import { foldOps, opOf, pushAll, type Op } from '../sync/merge';
import type { SyncPos, SyncStore } from './repo';

const NAME = 'lifeline';
type Table = 'nodes' | 'ops' | 'meta';

let conn: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  conn ??= new Promise<IDBDatabase>((res, rej) => {
    const req = indexedDB.open(NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      db.createObjectStore('nodes', { keyPath: 'id' });
      db.createObjectStore('ops', { autoIncrement: true });
      db.createObjectStore('meta');
    };
    req.onsuccess = () => {
      const db = req.result;
      const drop = () => {
        db.close();
        conn = null;
      };
      db.onclose = drop;
      db.onversionchange = drop;
      res(db);
    };
    req.onerror = () => rej(req.error);
  }).catch((e) => {
    conn = null;
    throw e;
  });
  return conn;
}

const got = <T>(req: IDBRequest<T>): Promise<T> =>
  new Promise((res, rej) => {
    req.onsuccess = () => res(req.result);
    req.onerror = () => rej(req.error);
  });

/** 一次读写：里面的要么都成，要么都不算 */
async function run<T>(tables: Table[], mode: IDBTransactionMode, fn: (at: (t: Table) => IDBObjectStore) => Promise<T> | T): Promise<T> {
  const once = async () => {
    const tx = (await open()).transaction(tables, mode);
    const done = new Promise<void>((res, rej) => {
      tx.oncomplete = () => res();
      tx.onabort = () => rej(tx.error ?? new Error('没存上'));
    });
    done.catch(() => {});
    try {
      const out = await fn((t) => tx.objectStore(t));
      // 该写的都写了：现在就提交，不等浏览器自己来。关标签页前的那一下，等不到它来
      if (mode === 'readwrite') tx.commit?.();
      await done;
      return out;
    } catch (e) {
      // 写到一半出错：前面写的也不算
      try {
        tx.abort();
      } catch {
        /* 已经结束了 */
      }
      throw e;
    }
  };
  try {
    return await once();
  } catch (e) {
    // iPhone 把网页放到后台久了，回来时连接会断：重新连上再来一次
    if (!['InvalidStateError', 'UnknownError', 'AbortError'].includes((e as Error)?.name)) throw e;
    conn = null;
    return once();
  }
}

export const loadNodes = (): Promise<unknown[]> => run(['nodes'], 'readonly', (at) => got(at('nodes').getAll()));

function write(nodes: IDBObjectStore, changes: Change[]) {
  for (const c of changes) {
    if (c.after) nodes.put(c.after);
    else nodes.delete(c.id);
  }
}

export const apply = (changes: Change[], ts: number): Promise<void> =>
  run(['nodes', 'ops'], 'readwrite', (at) => {
    write(at('nodes'), changes);
    for (const c of changes) {
      const op = opOf(c, ts);
      if (op) at('ops').add(op);
    }
  });

const NOWHERE: SyncPos = { epoch: null, rev: 0, clock: 0 };

export const syncStore: SyncStore = {
  pos: () => run(['meta'], 'readonly', async (at) => ((await got(at('meta').get('pos'))) as SyncPos | undefined) ?? NOWHERE),
  outbox: (all, hold) =>
    run(['nodes', 'ops'], 'readonly', async (at) => {
      const [list, keys] = await Promise.all([got(at('ops').getAll()) as Promise<Op[]>, got(at('ops').getAllKeys())]);
      const cut = hold ? list.findIndex((o) => o.id === hold) : -1;
      const ops = cut < 0 ? list : list.slice(0, cut);
      const one = (id: string) => got(at('nodes').get(id)) as Promise<LNode | undefined>;
      const nodes = all ? ((await got(at('nodes').getAll())) as LNode[]).filter((n) => n.id !== hold) : (await Promise.all([...new Set(ops.map((o) => o.id))].map(one))).filter((n) => !!n);
      const now = new Map(nodes.map((n) => [n.id, n]));
      return { mark: Number(keys[ops.length - 1] ?? 0), out: all ? pushAll(nodes, ops) : foldOps(ops, (id) => now.get(id)) };
    }),
  settle: (pos, mark, changes) =>
    run(['nodes', 'ops', 'meta'], 'readwrite', (at) => {
      write(at('nodes'), changes);
      if (mark) at('ops').delete(IDBKeyRange.upperBound(mark));
      at('meta').put(pos, 'pos');
    }),
};

/** 这台设备上登录着的是谁（令牌在 cookie 里，脚本读不到，这里只记个名字） */
export const getUser = (): Promise<string | null> => run(['meta'], 'readonly', async (at) => ((await got(at('meta').get('user'))) as string | undefined) ?? null);
export const setUser = (name: string): Promise<void> => run(['meta'], 'readwrite', (at) => void at('meta').put(name, 'user'));

/** 退出登录：这台设备上什么都不留 */
export const wipe = (): Promise<void> =>
  run(['nodes', 'ops', 'meta'], 'readwrite', (at) => {
    for (const t of ['nodes', 'ops', 'meta'] as const) at(t).clear();
  });
