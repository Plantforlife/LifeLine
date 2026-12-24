// 未定的小时间轴：和大时间轴一样的框、折线、卡片，只是「日子」换成没想好、最近、过阵子、以后。
// 点、拖、双击、右键都归画布管（Canvas.tsx），键盘也和大时间轴一样；这里只管画，滚动用浏览器自己的。

import { Plus } from 'lucide-react';
import { useStore } from '../store/store';
import type { DropTarget } from '../layout/drop';
import type { Layout } from '../layout/layout';
import type { NodeMap } from '../model/types';
import { whenPlacement } from '../model/actions';
import { WHENS } from '../model/when';
import { useRef, type RefObject } from 'react';
import { useFlow, type Hand } from '../hooks/useFlow';
import type { Point } from '../layout/camera';
import { DayFrame, DayJoints, frameProps, jointsOf, Links, steady } from './Frame';
import { NodeCard } from './NodeCard';

/** 小时间轴的原点（第一栏的左边、主干）在滚动区里的位置；end 是最右边、最下面留多少 */
export const BOARD = { x: 16, y: 28, end: 16 };

interface Props {
  layout: Layout;
  nodes: NodeMap;
  today: string;
  selection: string[];
  editingId: string | null;
  /** 搜索时匹配的节点：没匹配的变淡 */
  hits: Set<string> | null;
  peek: string | null;
  flashId: string | null;
  /** 正在被拖走的 */
  lifted: Set<string> | null;
  /** 按住 Ctrl / Shift 时鼠标下的节点 */
  hoverId: string | null;
  /** 拖到了小时间轴上：插入线、要放进哪个节点、那里预览的小节点 */
  target: DropTarget | null;
  parentId: string | null;
  mini: string | null;
  anim: boolean;
  /** 刚从手里放下的，和画布上的一点在这里是哪里 */
  hand: RefObject<Hand | null>;
  place: (p: Point) => Point;
  observe: (el: HTMLElement) => () => void;
  scroller: React.RefObject<HTMLDivElement | null>;
  onScroll: () => void;
}

export function UndatedBoard({
  layout,
  nodes,
  today,
  selection,
  editingId,
  hits,
  peek,
  flashId,
  lifted,
  hoverId,
  target,
  parentId,
  mini,
  anim,
  hand,
  place,
  observe,
  scroller,
  onScroll,
}: Props) {
  const boxes = steady([...layout.boxes.values()]);
  const world = useRef<HTMLDivElement>(null);
  useFlow(world, { layout, nodes, off: false, hand, place, name: 'board' });
  const selected = new Set(selection);
  const { days } = layout;
  const last = days[days.length - 1];
  // 「没想好」不在时间上：主干从「最近」才开始，越往后越淡
  const start = BOARD.x + (days[1]?.x ?? 0) - (days[1]?.x - days[0].x - days[0].w) / 2;
  return (
    <div className="board" ref={scroller} onScroll={onScroll}>
      <div className="board-in" style={{ minWidth: BOARD.x + last.x + last.w + BOARD.end, minHeight: BOARD.y + Math.max(...days.map((d) => d.bottom)) + BOARD.end }}>
        {/* 表头：主干、日子牌一直贴在顶上，往下滚的时候卡片从它下面滑过去 */}
        <div className="board-top">
          <div className="board-trunk loose" style={{ width: start }} />
          <div className="board-trunk" style={{ left: start }} />
          <div className="board-joints" data-flow style={{ left: BOARD.x }}>
            {days.map((d) => (
              <DayJoints key={d.date} date={d.date} joints={jointsOf(d)} isToday={false} />
            ))}
          </div>
          {days.map((d) => (
            <button
              key={d.date}
              type="button"
              className="pill when"
              data-no-canvas
              style={{ left: BOARD.x + d.x + d.w / 2 }}
              title={`在「${d.label}」里加一条`}
              onClick={() => useStore.getState().createAt(whenPlacement(useStore.getState().nodes, d.when))}
            >
              {d.label}
              <Plus size={12} strokeWidth={1.75} />
            </button>
          ))}
        </div>
        <div className="world" ref={world} data-flow data-anim={anim ? 'on' : 'off'} style={{ left: BOARD.x, top: BOARD.y }}>
          <div className="backdrop" data-flow>
            {days.map((d) => (
              <DayFrame key={d.date} {...frameProps(d, WHENS[d.when ?? 0].hint)} />
            ))}
            <Links list={layout.connectors} lifted={lifted} />
          </div>
          {boxes.map(
            (b) =>
              nodes[b.id] && (
                <NodeCard
                  key={b.id}
                  node={nodes[b.id]}
                  x={b.x}
                  y={b.y}
                  w={b.w}
                  today={today}
                  selected={selected.has(b.id)}
                  editing={editingId === b.id}
                  progress={layout.progress.get(b.id) ?? null}
                  crumb={null}
                  modTarget={hoverId === b.id}
                  lifted={!!lifted?.has(b.id)}
                  fold={layout.folds.get(b.id) ?? null}
                  dropParent={parentId === b.id}
                  dimmed={!!hits && !hits.has(b.id)}
                  peek={peek === b.id}
                  flash={flashId === b.id}
                  observe={observe}
                />
              ),
          )}
          {target?.line && <div className="drop-line" style={{ left: target.line.x, top: target.line.y, width: target.line.w }} />}
          {mini && layout.preview && (
            <div
              key={layout.preview.parentId ?? ''}
              className="mini-node"
              style={{ left: layout.preview.x, top: layout.preview.y, width: layout.preview.w, height: layout.preview.h }}
            >
              {mini}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
