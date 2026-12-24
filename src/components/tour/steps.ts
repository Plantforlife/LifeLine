// 新手教程教哪几件事，现在做到哪一小步。小步是看着程序现在的样子认出来的，不是一步一步数的：
// 写到一半删光了、面板又关了，说明自己会退回去。

import { keysOf, type CmdId, type KeyMap } from '../../lib/keys';
import type { NodeMap } from '../../model/types';
import { kids } from '../../model/tree';
import { DRAG, FAR, isSample, SPARE, SPARE_TOMORROW } from './sample';

/** 写一件、填属性、拖出子项、走一走再回来、放进未定 */
export const JOBS = ['write', 'attrs', 'child', 'walk', 'loose'] as const;
export type Job = (typeof JOBS)[number];

/** 没有键能做的、关掉了的就不教 */
export function jobsFor(keys: KeyMap, roam: boolean): Job[] {
  const has = (...ids: CmdId[]) => ids.every((id) => keysOf(keys, id).length > 0);
  return JOBS.filter((j) => (j === 'attrs' ? has('attrs') : j === 'walk' ? roam && has('today', 'panLeft', 'panRight') : true));
}

/** 小步。done：这一件做完了 */
export type Act = 'blank' | 'write' | 'open' | 'field' | 'date' | 'shut' | 'pull' | 'name' | 'go' | 'home' | 'drop' | 'place' | 'done';

export interface Run {
  job: Job;
  /** 拿哪张练 */
  card: string;
  /** 开始的时候它在哪天、有几个子项 */
  day: string | null;
  kids: number;
  /** 走到过远处那张了 */
  been: boolean;
  /** 未定放哪定好了 */
  placed: boolean;
}

/** 自己刚写的那张（不算它的子项） */
export const mineIn = (nodes: NodeMap) => Object.values(nodes).find((n) => !isSample(n.id) && !n.parentId && n.title.trim());

/** 这件事拿哪张练：自己刚写的那张最好；没写、删掉了、已经没有日子了，就用示例里的。一张都没有是 null */
export function runOf(job: Job, nodes: NodeMap): Run | null {
  const own = [mineIn(nodes)?.id, SPARE, SPARE_TOMORROW].find((id) => id && nodes[id]?.date);
  const card = job === 'walk' ? FAR : job === 'loose' ? DRAG : job === 'write' ? SPARE : own;
  return card && nodes[card] ? { job, card, day: nodes[card].date, kids: kids(nodes, card).length, been: false, placed: false } : null;
}

/** 数据里看不出来的，从画面上看：停在属性面板的哪一格、今天在不在中间 */
export interface Eyes {
  field: string | null;
  home: boolean;
}

interface Now {
  nodes: NodeMap;
  editingId: string | null;
  quickId: string | null;
}

/** id：说的是哪张卡片。null：练的那张没了，要换一张 */
export function look(run: Run, { nodes, editingId, quickId }: Now, eyes: Eyes): { act: Act; id: string } | null {
  const { job, card } = run;
  const at = (act: Act, id = card) => ({ act, id });
  if (!nodes[card]) return null;
  switch (job) {
    case 'write': {
      if (editingId && !isSample(editingId)) return at('write', editingId);
      const made = mineIn(nodes);
      return made ? at('done', made.id) : at('blank');
    }
    case 'attrs': {
      if (nodes[card].date !== run.day) return at(quickId || editingId ? 'shut' : 'done');
      return at(quickId === card ? (eyes.field === 'date' ? 'date' : 'field') : 'open');
    }
    case 'child': {
      if (editingId && nodes[editingId]?.parentId === card) return at('name', editingId);
      const list = kids(nodes, card);
      return list.length > run.kids ? at('done', list[list.length - 1].id) : at('pull');
    }
    case 'walk':
      return at(!run.been ? 'go' : eyes.home ? 'done' : 'home');
    case 'loose':
      return at(nodes[card].date !== null ? 'drop' : run.placed ? 'done' : 'place');
  }
}
