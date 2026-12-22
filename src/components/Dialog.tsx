import { useEffect, useState } from 'react';
import { useStore } from '../store/store';
import { nextDateOf } from '../model/recurrence';
import { titleText } from '../model/types';
import { dayLabel, todayKey } from '../lib/dates';

/** 重复事项完成时的询问：子项要不要带到下一次 */
export function Dialog() {
  const dialog = useStore((s) => s.dialog);
  const nodes = useStore((s) => s.nodes);
  const [remember, setRemember] = useState(false);

  useEffect(() => {
    setRemember(false);
    if (!dialog) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        useStore.getState().cancelDialog();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [dialog]);

  if (!dialog) return null;
  const st = useStore.getState();
  const first = nodes[dialog.about[0]];
  const name = first ? `「${titleText(first) || '未命名'}」` : '';
  const today = todayKey();

  {
    const next = dialog.nextDate ?? (first ? nextDateOf(first, today) : null);
    return (
      <div className="dialog" data-no-canvas role="dialog" aria-label="子项要不要带到下一次" onPointerDown={(e) => e.stopPropagation()}>
        <div className="dialog-title">下一次要带上子项吗</div>
        <p className="dialog-text">
          {name}完成后会在 {next ? dayLabel(next, today) : '下一次'} 生成下一次。
        </p>
        <label className="check-row">
          <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
          这一串以后都这样，不再问
        </label>
        <div className="dialog-actions">
          <button className="btn" onClick={() => st.cancelDialog()}>
            取消
          </button>
          <button className="btn" onClick={() => st.answerDialog({ children: 'skip', remember })}>
            只要它自己
          </button>
          <button className="btn primary" autoFocus onClick={() => st.answerDialog({ children: 'carry', remember })}>
            带上子项
          </button>
        </div>
      </div>
    );
  }

  return null;
}
