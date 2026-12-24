// 属性面板：一块板，三种打开的办法（见 Fields 的 Kind），里面的格子、大小、按键都一样。这里只管它放在哪、怎么动。
// 右上角的「…」点开，就在原处往下多几行，不换别的面板。

import { useLayoutEffect, useMemo, useRef } from 'react';
import { useStore, type Anchor, type View } from '../../store/store';
import type { Layout } from '../../layout/layout';
import { slideFrom } from '../../lib/motion';
import { Pop } from '../Pop';
import { placeOnCanvas } from '../where';
import { Fields, type Kind } from './Fields';
import '../../styles/attrs.css';

const WIDTH = 344;
/** 离窗口边至少这么远 */
const EDGE = 8;

interface Size {
  w: number;
  h: number;
}

interface Props {
  layout: Layout;
  view: View;
  size: Size;
}

/** 未定（收着的胶囊、清单）：未定的节点没画出来时，贴着它 */
function panelBox(): Anchor | null {
  const root = document.querySelector('.canvas')?.getBoundingClientRect();
  const r = document.querySelector('.panel-pill, .panel')?.getBoundingClientRect();
  return root && r ? { x: r.left - root.left, y: r.top - root.top, w: r.width, h: r.height } : null;
}

const keep = (v: number, max: number) => Math.max(EDGE, Math.min(v, max - EDGE));

type Side = 'below' | 'above' | 'beside';

/** 清单里点开的在那一行旁边。别的在卡片下面，放不下就上面，都放不下也去旁边，别盖住卡片 */
function sideOf(kind: Kind, box: Anchor | null, h: number, size: Size): Side {
  if (kind === 'list') return 'beside';
  if (!box || box.y + box.h + 8 + h <= size.h - EDGE) return 'below';
  if (box.y - 8 - h >= EDGE) return 'above';
  return box.x + box.w + 12 + WIDTH <= size.w - EDGE || box.x - 12 - WIDTH >= EDGE ? 'beside' : 'below';
}

/** 放在哪、从哪里长出来。一个都看不见就放中间 */
function place(side: Side, box: Anchor | null, h: number, size: Size): { x: number; y: number; origin: string } {
  const [w, tall] = [size.w - WIDTH, size.h - h];
  if (!box) return { x: keep(w / 2, w), y: keep(tall / 2, tall), origin: '50% 50%' };
  if (side === 'beside') {
    const right = box.x + box.w + 12;
    const flip = right > w - EDGE;
    const y = keep(box.y - 8, tall);
    return { x: keep(flip ? box.x - WIDTH - 12 : right, w), y, origin: `${flip ? '100%' : '0'} ${box.y + Math.min(box.h, 40) / 2 - y}px` };
  }
  const x = keep(box.x, w);
  const up = side === 'above';
  return { x, y: keep(up ? box.y - h - 8 : box.y + box.h + 8, tall), origin: `${box.x + box.w / 2 - x}px ${up ? '100%' : '0'}` };
}

export function Attrs(props: Props) {
  const quickId = useStore((s) => s.quickId);
  const batchIds = useStore((s) => s.batchIds);
  const popoverId = useStore((s) => s.popoverId);
  const kind: Kind | null = quickId ? 'card' : batchIds?.length ? 'batch' : popoverId ? 'list' : null;
  const ids = useMemo(() => (quickId ? [quickId] : (batchIds ?? (popoverId ? [popoverId] : []))), [quickId, batchIds, popoverId]);
  const there = useStore((s) => ids.some((id) => s.nodes[id]));
  return kind && there ? <Board key={kind} kind={kind} ids={ids} {...props} /> : null;
}

function Board({ kind, ids, layout, view, size }: Props & { kind: Kind; ids: string[] }) {
  const anchor = useStore((s) => s.popoverAnchor);
  const loose = useStore((s) => s.nodes[ids[0]]?.date === null);
  useStore((s) => s.boardMoved);
  const ref = useRef<HTMLDivElement>(null);
  const first = useRef(ids);
  const last = useRef<{ ids: string[]; layout: Layout; box: Anchor | null; side: Side; x: number; y: number } | null>(null);

  // 好几个时贴着最后选中的那个
  const boxIn = (v: View) => {
    let b = kind === 'list' ? anchor : null;
    for (let i = ids.length - 1; i >= 0 && !b; i--) b = placeOnCanvas(ids[i], layout, v);
    return b ?? (loose && kind !== 'batch' ? panelBox() : null);
  };
  const box = boxIn(view);

  /** 按真实的高度放好。旁边的卡片换了地方（改了日期、又点了清单里别的一行）就跟着滑过去；拖着画布走时紧跟着 */
  const settle = () => {
    const el = ref.current;
    if (!el) return;
    const h = el.offsetHeight;
    const a = last.current;
    const moved = !a || ((a.layout !== layout || a.ids !== ids) && Math.abs((a.box?.x ?? 0) - (box?.x ?? 0)) + Math.abs((a.box?.y ?? 0) - (box?.y ?? 0)) > 1);
    // 在卡片的哪一边，打开时定好：长高了也不跳来跳去。画布还在滑的话，按它停下来的地方定
    const side = moved ? sideOf(kind, boxIn(useStore.getState().viewTarget()), h, size) : a.side;
    const { x, y, origin } = place(side, box, h, size);
    el.style.left = `${x}px`;
    el.style.top = `${y}px`;
    el.style.transformOrigin = origin;
    if (a && moved) slideFrom(el, a.x - x, a.y - y);
    last.current = { ids, layout, box, side, x, y };
  };
  const now = useRef(settle);
  now.current = settle;
  useLayoutEffect(settle);
  // 高度一直在变的时候（往下展开）每一帧都放一次，靠着下边的往上长，不会伸到窗口外面
  useLayoutEffect(() => {
    const ro = new ResizeObserver(() => now.current());
    if (ref.current) ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);

  return (
    <Pop
      ref={ref}
      className="attrs"
      data-no-canvas
      data-kind={kind}
      style={{ width: WIDTH, maxHeight: size.h - EDGE * 2 }}
      onPointerDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.stopPropagation()}
    >
      <Fields key={ids.join()} kind={kind} ids={ids} swap={ids !== first.current} />
    </Pop>
  );
}
