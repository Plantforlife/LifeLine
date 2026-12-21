// 画布每次渲染时更新的共享引用：键盘、属性浮层等需要读最新排版和视口大小。
import type { Layout } from '../layout/layout';

export const refs = {
  layout: null as Layout | null,
  viewport: { w: 0, h: 0 },
  /**
   * 换缩放档位时屏幕上哪一点不动（画布坐标）：滚轮缩放就是指针那里；null 是视口中间。
   * false：视图已经是按新排版给的（切回时间轴、定位），不用换算
   */
  zoomPoint: null as { x: number; y: number } | null | false,
  /** 有正在进行的拖动就取消并返回 true（Esc 用） */
  cancelGesture: null as null | (() => boolean),
  /** 未定面板里按下一条：交给画布，拖开了就是把它排到某一天（clientX / clientY） */
  startPanelDrag: null as null | ((id: string, x: number, y: number) => void),
  /** 刚删掉的节点旁边那个：接着按方向键从它开始（不自动选中，免得多按一下 Delete 又删一个） */
  navFrom: null as string | null,
};
