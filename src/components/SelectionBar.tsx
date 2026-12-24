// 选中好几个节点时，画布顶上中间出现一条：已选几项，能批量编辑、完成、删除。
// 未定放大成小时间轴时那里被它占了，就放进它的标题栏中间（inHead）。

import { useKeyText } from '../hooks/useKey';
import type { CmdId } from '../lib/keys';
import { useStore } from '../store/store';
import { hasCheck } from '../model/types';
import { addDays, todayKey } from '../lib/dates';
import { Kbd } from './parts';
import { Pop } from './Pop';

const noFocus = (e: React.MouseEvent) => e.preventDefault();

function Key({ id }: { id: CmdId }) {
  const key = useKeyText()(id);
  return key && <Kbd>{key}</Kbd>;
}

export function SelectionBar({ inHead }: { inHead?: boolean }) {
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
    <Pop className={`selbar${inHead ? ' in-head' : ''}`} data-no-canvas role="toolbar" aria-label={`已选 ${ids.length} 项`} onPointerDown={(e) => e.stopPropagation()}>
      <span className="selbar-count">已选 {ids.length} 项</span>
      {mode === 'timeline' && (
        <button onMouseDown={noFocus} onClick={() => st.openBatch(ids)}>
          批量编辑 <Key id="attrs" />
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
          {allDone ? '取消完成' : '完成'} <Key id="done" />
        </button>
      )}
      <button className="danger" onMouseDown={noFocus} onClick={() => st.deleteNodes(ids)}>
        删除 <Key id="remove" />
      </button>
      <button onMouseDown={noFocus} onClick={() => st.select([])}>
        取消 <Key id="cancel" />
      </button>
    </Pop>
  );
}
