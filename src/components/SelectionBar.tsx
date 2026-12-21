// 选中好几个节点时，画布顶上中间出现一条：已选几项，能批量编辑、完成、删除。

import { useStore } from '../store/store';
import { hasCheck } from '../model/types';
import { addDays, todayKey } from '../lib/dates';

const noFocus = (e: React.MouseEvent) => e.preventDefault();

export function SelectionBar() {
  const selection = useStore((s) => s.selection);
  const nodes = useStore((s) => s.nodes);
  const editing = useStore((s) => s.editingId !== null);
  const batch = useStore((s) => s.batchIds !== null);
  const mode = useStore((s) => s.mode);
  const ids = selection.filter((id) => nodes[id]);
  if (ids.length < 2 || editing || batch) return null;
  const st = useStore.getState();
  const checkable = ids.filter((id) => hasCheck(nodes[id]));
  const allDone = checkable.length > 0 && checkable.every((id) => nodes[id].status === 'done');
  return (
    <div className="selbar" data-no-canvas role="toolbar" aria-label={`已选 ${ids.length} 项`} onPointerDown={(e) => e.stopPropagation()}>
      <span className="selbar-count">已选 {ids.length} 项</span>
      {mode === 'timeline' && (
        <button onMouseDown={noFocus} onClick={() => st.openBatch(ids)}>
          批量编辑 <kbd>`</kbd>
        </button>
      )}
      {mode === 'overdue' && (
        // 逾期里最常做的就是往后挪
        <>
          <button onMouseDown={noFocus} onClick={() => st.moveToDate(ids, todayKey())}>
            改到今天
          </button>
          <button onMouseDown={noFocus} onClick={() => st.moveToDate(ids, addDays(todayKey(), 1))}>
            改到明天
          </button>
        </>
      )}
      {checkable.length > 0 && (
        <button onMouseDown={noFocus} onClick={() => st.toggleDone(ids)}>
          {allDone ? '取消完成' : '完成'} <kbd>空格</kbd>
        </button>
      )}
      <button className="danger" onMouseDown={noFocus} onClick={() => st.deleteNodes(ids)}>
        删除 <kbd>Delete</kbd>
      </button>
      <button onMouseDown={noFocus} onClick={() => st.select([])}>
        取消 <kbd>Esc</kbd>
      </button>
    </div>
  );
}
