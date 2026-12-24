// 画布每次渲染时更新的共享引用：键盘、属性面板等需要读最新排版和视口大小。
import type { Layout } from '../layout/layout';
import type { Box } from '../lib/dock';
import type { Change } from '../model/types';

export const refs = {
  layout: null as Layout | null,
  /** 未定的小时间轴，没打开是 null。show：滚到看得见这个节点（center：放到中间） */
  board: null as { layout: Layout; show: (id: string, center?: boolean) => void } | null,
  viewport: { w: 0, h: 0 },
  /** 打开着的未定盖住了画布的哪一块（画布坐标）；收成胶囊了是 null */
  cover: null as (() => Box | null) | null,
  /**
   * 换缩放档位时屏幕上哪一点不动（画布坐标）：滚轮缩放就是指针那里；null 是视口中间。
   * false：视图已经是按新排版给的（切回时间轴、定位），不用换算
   */
  zoomPoint: null as { x: number; y: number } | null | false,
  /** 有正在进行的拖动就取消并返回 true（Esc 用） */
  cancelGesture: null as null | (() => boolean),
  /** 未定面板里按下一条：交给画布，拖开了就是把它排到某一天（clientX / clientY） */
  startPanelDrag: null as null | ((id: string, x: number, y: number) => void),
  /** 本机改了东西就叫一声（同步用）。同步写进来的不算 */
  edited: null as null | ((changes: Change[]) => void),
  /** 正在换上别的设备改的：画布、时间轴要让眼前的东西留在原处 */
  remote: false,
  /** 设置里正等着按一个新的快捷键：按下的都归它，别的快捷键先别动 */
  recording: false,
  /** 新手教程开着：按下的先问它。返回 true 就是不让按 */
  gate: null as null | ((e: KeyboardEvent) => boolean),
  /** 刚删掉的节点旁边那个：接着按方向键从它开始（不自动选中，免得多按一下 Delete 又删一个） */
  navFrom: null as string | null,
};

/** 这个节点画在哪条时间轴上（收起着、没画出来是 null） */
export const layoutWith = (id: string): Layout | null => [refs.layout, refs.board?.layout].find((l) => l?.boxes.has(id)) ?? null;
