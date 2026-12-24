// 排版常量（单位 px，世界坐标，都在 4px 网格上）。
// 改卡片尺寸要同步 styles/app.css 里 .node 的内边距、行高和图标尺寸。
export const L = {
  NODE_MIN_W: 120,
  /** 一行能放二十来个字，日程、待办带着时刻也很少换行 */
  NODE_MAX_W: 400,
  /** 文字类型（整段 Markdown）可以宽一点 */
  TEXT_MAX_W: 480,
  /** 小字（备注、地点、购物价格、标签）的字号和行高 */
  SMALL_FONT: 12,
  SMALL_H: 18,
  /** 备注在卡片上最多露几行，对应样式里 .small.note 的 line-clamp */
  NOTE_LINES: 4,
  /** 最底下一行（标签、文字类型的小图标）和上面隔开一点，对应样式里 .small.foot 的 margin-top */
  FOOT_GAP: 2,
  /** 卡片左右内边距 */
  PAD_X: 12,
  /** 卡片上下内边距 */
  PAD_Y: 8,
  LINE_H: 20,
  FONT_SIZE: 13,
  META_FONT_SIZE: 12,
  CHECK_W: 16,
  TYPE_W: 16,
  /** 卡片内各部分的间距 */
  GAP: 8,
  /** 子项缩进 */
  INDENT: 32,
  /** 子项折线竖段离父节点左边的距离（对准勾选圈的圆心） */
  ELBOW_X: 20,
  /** 从主干长出的竖线在列左边多远 */
  SPINE_GAP: 12,
  /** 折线拐角的圆角半径 */
  ELBOW_R: 6,
  /** 同一叠里节点之间的间距 */
  V_GAP: 8,
  /** 主干到第一个节点的距离 */
  TRUNK_GAP: 28,
  /** 主干到日期框边缘的距离（框不横穿主干） */
  FRAME_EDGE: 16,
  COL_GAP: 24,
  FRAME_PAD_X: 24,
  FRAME_PAD_Y: 12,
  DAY_GAP: 40,
  PILL_H: 24,
  PILL_PAD_X: 12,
  /** 空的今天框 */
  EMPTY_W: 168,
  EMPTY_BELOW: 76,
  /** 未定的小时间轴：几栏都摆着，栏和栏挨得近一点，空的也窄一点 */
  WHEN_GAP: 16,
  WHEN_EMPTY_W: 124,
  /** 拖到节点上时预览的小节点高度 */
  MINI_H: 24,
};

/** 节点第一行文字中线离卡片顶边的距离（勾选圈圆心也在这里） */
export const FIRST_LINE = L.PAD_Y + L.LINE_H / 2;

export const PLACEHOLDER_TITLE = '未命名';

/** 空着的备注框里的提示 */
export const NOTE_HINT = '备注';

/** 空着的正文框里的提示，哪种类型都一样；空卡片编辑时按它的长度定宽，一行放得下 */
export const EDIT_HINT = '写点什么';
