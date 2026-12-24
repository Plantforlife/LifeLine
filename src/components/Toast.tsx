import { useEffect, useState } from 'react';
import { useStore } from '../store/store';
import { Pop } from './Pop';

const back = () => useStore.getState().undo();
const forth = () => useStore.getState().redo();

/** 底部的提示条：一般 2.6 秒消失；带「撤销」「重做」的留 5 秒，鼠标停在上面时不消失 */
export function Toast({ undo = back, redo = forth }: { undo?: () => void; redo?: () => void }) {
  const toast = useStore((s) => s.toast);
  const [hover, setHover] = useState(false);
  /** 已经到时间收起的那一条 */
  const [gone, setGone] = useState<number | null>(null);
  const key = toast?.key;
  const action = toast?.action;

  // 换了一条提示：从头计时（鼠标在不在上面，等它真的移进来再说）
  useEffect(() => setHover(false), [key]);
  useEffect(() => {
    if (key === undefined || hover) return;
    const timer = setTimeout(() => setGone(key), action ? 5000 : 2600);
    return () => clearTimeout(timer);
  }, [key, action, hover]);

  if (!toast || gone === toast.key) return null;
  return (
    <Pop
      className={`toast${action ? ' has-action' : ''}`}
      key={toast.key}
      role="status"
      // 手指点一下也会冒出一次「移进来」，却没有「移出去」：触屏上不算
      onMouseEnter={() => matchMedia('(hover: hover)').matches && setHover(true)}
      onMouseLeave={() => setHover(false)}
    >
      <span className="toast-text">{toast.text}</span>
      {action && (
        <button
          className="toast-action"
          // 不抢焦点：点完了键盘快捷键照常用
          onMouseDown={(e) => e.preventDefault()}
          onClick={action === 'undo' ? undo : redo}
        >
          {action === 'undo' ? '撤销' : '重做'}
        </button>
      )}
    </Pop>
  );
}
