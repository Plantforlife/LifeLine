import { makeNode } from '../model/actions';
import type { LNode, NodeMap } from '../model/types';

export const TODAY = '2026-12-10';

let seq = 0;
/** 测试用节点：id 可读，createdAt 递增保证排序稳定 */
export function n(id: string, p: Partial<LNode> = {}): LNode {
  seq += 1;
  // 默认是待办（这些测试大多关于完成、重复、逾期）；要别的类型自己传 type
  return makeNode({ id, title: id, date: TODAY, type: 'todo', createdAt: seq, updatedAt: seq, ...p });
}

export function map(...nodes: LNode[]): NodeMap {
  return Object.fromEntries(nodes.map((x) => [x.id, x]));
}
