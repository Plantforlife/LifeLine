// 属性面板右上角的「…」点开后，接在下面的几行：这一串重复的、什么时候建的、改过什么，还有移到未定、删除。

import { useState } from 'react';
import { useStore } from '../../store/store';
import { hasCheck, type LNode } from '../../model/types';
import { seriesOf } from '../../model/recurrence';
import { repo } from '../../persist/repo';
import { isTauri } from '../../persist/env';
import { useToday } from '../../hooks/useToday';
import { shortDate, toKey } from '../../lib/dates';
import { describeChange, fmtTime, type HistoryEntry } from '../../lib/history';
import { Drawer } from '../parts';

/** 一串重复的最多列出最近这么多次 */
const SERIES = 8;

function clock(ts: number, today: string): string {
  const d = new Date(ts);
  return `${shortDate(toKey(d), today)} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** done：先存好、关掉面板，再去做 */
export function More({ node, done }: { node: LNode; done: (then: () => void) => void }) {
  const st = useStore.getState();
  const nodes = useStore((s) => s.nodes);
  const today = useToday();
  const series = node.type === 'todo' && (node.repeat || node.seriesId) ? seriesOf(nodes, node) : [];
  const [past, setPast] = useState<HistoryEntry[] | string | null>(null);
  const history = () => {
    if (past !== null) return setPast(null);
    setPast('读取中…');
    repo.history(node.id).then(
      (list) => setPast(!list ? '没读出来' : list.length ? list : '还没有记录'),
      () => setPast('没读出来'),
    );
  };
  return (
    <div className="q-more">
      {series.length > 1 && (
        <div className="q-row">
          <label>这一串</label>
          <div className="series">
            {series.slice(-SERIES).map((x) => (
              <button
                key={x.id}
                type="button"
                tabIndex={-1}
                className={`series-item s-${x.status}${x.id === node.id ? ' current' : ''}`}
                title={x.status === 'done' ? '完成' : '没完成'}
                onClick={() => x.id !== node.id && done(() => st.locate(x.id))}
              >
                <span className="dot" />
                {x.date ? shortDate(x.date, today) : '未定'}
              </button>
            ))}
          </div>
        </div>
      )}
      <div className="q-row">
        <label>创建</label>
        <div className="q-ctl">
          <span className="q-when">
            {clock(node.createdAt, today)}
            {hasCheck(node) && node.status === 'done' && node.completedAt ? ` · 完成于 ${clock(node.completedAt, today)}` : ''}
          </span>
          {/* 改过什么记在桌面程序的数据库里，网页上没有 */}
          {isTauri && (
            <button type="button" tabIndex={-1} className="link-btn" aria-expanded={past !== null} onClick={history}>
              修改历史
            </button>
          )}
        </div>
      </div>
      <Drawer>
        {past !== null &&
          (typeof past === 'string' ? (
            <p className="q-none">{past}</p>
          ) : (
            <ol className="history">
              {past.map((h, i) => (
                <li key={i}>
                  <span className="mono muted">{fmtTime(h.ts)}</span>
                  <span>{describeChange(h)}</span>
                </li>
              ))}
            </ol>
          ))}
      </Drawer>
      <div className="q-foot">
        {node.date && (
          <button type="button" tabIndex={-1} className="link-btn" title="没定哪天，放到未定里" onClick={() => done(() => st.undateMany([node.id]))}>
            移到未定
          </button>
        )}
        <button type="button" tabIndex={-1} className="link-btn danger" onClick={() => done(() => st.deleteNodes([node.id]))}>
          删除
        </button>
      </div>
    </div>
  );
}
