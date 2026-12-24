// 按住一张卡片：卡片浮在原处，下面长出菜单。

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { CalendarDays, CornerDownRight, Link2, Tag, Trash2 } from 'lucide-react';
import { Thumb } from '../components/parts';
import { useStore } from '../store/store';
import { useToday } from '../hooks/useToday';
import { addDays } from '../lib/dates';
import { displayUrl } from '../lib/markdown';
import { rootOf } from '../model/tree';
import { whenOf, WHENS } from '../model/when';
import { Month } from './Calendar';
import { Dots } from './Attrs';
import { CardShape } from './Card';
import { addChild, openAttrs, openLink, putWhen } from './edit';
import { useLinger } from '../hooks/useLinger';
import { setUI, useUI } from './ui';

const st = useStore.getState;
const NEAR = ['今天', '明天', '后天'];

export function Menu() {
  const menu = useUI((s) => s.menu);
  const { shown, leaving } = useLinger(menu, 200);
  const nodes = useStore((s) => s.nodes);
  const today = useToday();
  const [cal, setCal] = useState(false);
  const dragging = useUI((s) => !!s.drag);
  const pop = useRef<HTMLDivElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  const open = !!menu;

  useLayoutEffect(() => {
    if (open) setCal(false);
  }, [open]);

  // 下面放不下：连卡片一起往上挪；卡片再高也别顶出屏幕
  useLayoutEffect(() => {
    const el = pop.current;
    const root = layer.current;
    if (!el || !root || !menu) return;
    const css = getComputedStyle(root);
    const top = parseFloat(css.paddingTop) + 8;
    const floor = root.clientHeight - parseFloat(css.paddingBottom) - 8;
    const { y, h } = menu.box;
    const want = y + h + 12;
    const over = Math.max(0, want + el.offsetHeight - floor);
    const up = Math.min(over, Math.max(0, y - top));
    root.style.setProperty('--up', `${-up}px`);
    el.style.top = `${Math.min(want - up, floor - el.offsetHeight)}px`;
    el.style.left = `${Math.min(menu.box.x, root.clientWidth - el.offsetWidth - 12)}px`;
  }, [menu, cal]);

  const node = shown && nodes[shown.id];
  // 菜单开着的时候在别的设备上被删了
  const gone = !!menu && !nodes[menu.id];
  useEffect(() => {
    if (gone) setUI({ menu: null });
  }, [gone]);
  if (!shown || !node) return null;
  const { id, box } = shown;
  const close = () => setUI({ menu: null });
  const act = (fn: () => void) => () => {
    close();
    fn();
  };
  const days = NEAR.map((label, i) => ({ label, key: addDays(today, i) }))
    .filter((d) => d.key !== node.date)
    .slice(0, 2);
  return (
    <div className={`layer menu${leaving ? ' out' : ''}`} ref={layer} onContextMenu={(e) => e.preventDefault()}>
      <div className="veil deep" onClick={close} />
      {!dragging && (
        <div className="lifted-card" style={{ left: box.x, top: box.y, width: box.w }} onClick={close}>
          <CardShape id={id} />
        </div>
      )}
      <div className={`pop${cal ? ' cal' : ''}`} ref={pop} role="menu">
        {cal ? (
          <>
            <Month value={node.date} onPick={(k) => act(() => k !== node.date && st().moveToDate([id], k))()} />
            {node.date && (
              <button className="item" onClick={act(() => st().undateMany([id]))}>
                移到未定
              </button>
            )}
          </>
        ) : (
          <>
            <div className="days3">
              {days.map((d) => (
                <button key={d.key} onClick={act(() => st().moveToDate([id], d.key))}>
                  {d.label}
                </button>
              ))}
              <button onClick={() => setCal(true)}>
                <CalendarDays size={16} strokeWidth={1.6} />
                选日期
              </button>
            </div>
            {node.date === null && (
              <div className="seg" role="radiogroup" aria-label="大概什么时候">
                <Thumb n={WHENS.length} at={WHENS.findIndex((w) => w.col === whenOf(rootOf(nodes, id)))} />
                {WHENS.map((w) => {
                  const on = whenOf(rootOf(nodes, id)) === w.col;
                  return (
                    <button key={w.col} role="radio" aria-checked={on} className={on ? 'on' : undefined} onClick={act(() => putWhen(id, w.col))}>
                      {w.label}
                    </button>
                  );
                })}
              </div>
            )}
            <Dots value={node.color} onPick={(color) => act(() => st().updateNode(id, { color }, '改颜色'))()} />
            {node.links.slice(0, 3).map((l) => (
              <button key={l.url} className="item" onClick={act(() => openLink(l.url))}>
                <Link2 size={18} strokeWidth={1.6} />
                <span className="cut">打开 {l.title || displayUrl(l.url).split('/')[0]}</span>
              </button>
            ))}
            <button className="item" onClick={act(() => addChild(id))}>
              <CornerDownRight size={18} strokeWidth={1.6} />
              加子项
            </button>
            <button className="item" onClick={() => openAttrs(id)}>
              <Tag size={18} strokeWidth={1.6} />
              属性
            </button>
            <button className="item danger" onClick={act(() => st().deleteNodes([id]))}>
              <Trash2 size={18} strokeWidth={1.6} />
              删除
            </button>
          </>
        )}
      </div>
    </div>
  );
}
