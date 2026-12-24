import type { Change, LNode, NodeMap } from './types';
import { between, tooClose } from '../lib/order';

export const FIELDS: (keyof LNode)[] = [
  'title',
  'type',
  'status',
  'date',
  'time',
  'parentId',
  'col',
  'side',
  'order',
  'collapsed',
  'reminders',
  'repeat',
  'seriesId',
  'repeatChildren',
  'priority',
  'deadline',
  'note',
  'links',
  'tags',
  'attachments',
  'qty',
  'price',
  'store',
  'location',
  'estimate',
  'color',
  'v',
  'completedAt',
];

export function sameNode(a: LNode | null, b: LNode | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return FIELDS.every((k) => a[k] === b[k]);
}

/** 一组修改的草稿：读写都基于"改到一半"的状态，最后合并成每个节点一条 Change */
export class Tx {
  private over = new Map<string, LNode | null>();
  readonly now = Date.now();
  constructor(private base: NodeMap) {}

  get(id: string): LNode | undefined {
    if (this.over.has(id)) return this.over.get(id) ?? undefined;
    return this.base[id];
  }

  set(id: string, patch: Partial<LNode>) {
    const cur = this.get(id);
    if (!cur) return;
    this.over.set(id, { ...cur, ...patch, updatedAt: this.now });
  }

  create(node: LNode) {
    this.over.set(node.id, node);
  }

  remove(id: string) {
    this.over.set(id, null);
  }

  changes(): Change[] {
    const out: Change[] = [];
    for (const [id, after] of this.over) {
      const before = this.base[id] ?? null;
      if (!sameNode(before, after)) out.push({ id, before, after });
    }
    return out;
  }
}

/** 在排好序的 list 的第 index 位插入时用的排序值；挤得太近就先把这一组重新编号 */
export function insertOrder(tx: Tx, list: LNode[], index: number): number {
  const a = list[index - 1]?.order;
  const b = list[index]?.order;
  if (!tooClose(a, b)) return between(a, b);
  list.forEach((n, i) => tx.set(n.id, { order: i }));
  return index - 0.5;
}
