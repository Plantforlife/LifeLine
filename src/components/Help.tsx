// 鼠标和键盘操作速查：F1 或 ? 打开，Esc 或点外面关闭。

import { X } from 'lucide-react';
import { useStore } from '../store/store';

type Row = [keys: string[], what: string];

const MOUSE: Row[] = [
  [['左键点'], '选中节点'],
  [['双击节点'], '改正文（也可以按 F2）'],
  [['双击空白'], '在那里新建，日期就是那一天'],
  [['左键拖节点'], '同一天里换列、换上下、排先后；拖到另一个节点的卡片上，就放进它的子项'],
  [['Ctrl', '左键拖'], '从节点拖出一个新的子项，松手处就是它在子项里的位置'],
  [['Shift', '左键拖节点'], '换到别的日子；拖到两天之间就是上一天 / 下一天'],
  [['Alt', '左键拖'], '复制到松手的地方（连子项）'],
  [['右键拖'], '平移画布；左键拖空白处、中键拖也是'],
  [['Shift', '左键拖空白'], '框选；再按住 Ctrl 是加选'],
  [['Shift', '右键点'], '加选或取消一个节点'],
  [['右键点'], '菜单（Shift + 左键点也是）：改类型、颜色、日期；空白处的菜单里能选新建哪一种'],
  [['滚轮'], '上下滚动；Shift + 滚轮左右滚动'],
  [['Ctrl', '滚轮'], '缩放：70% 以下只剩标题，45% 以下每天缩成一根柱子'],
  [['拖未定面板里的一条'], '拖到哪天就排到哪天；把节点拖进未定面板就是移到未定'],
  [['点父节点边上的圆钮'], '折叠 / 展开子项；收起时写着藏了几个'],
  [['点链接'], '用浏览器打开（正文里的、卡片上的链接图标都行）'],
];

const KEYS: Row[] = [
  [['Enter'], '什么都没选时：在视口中间那天新建，直接打字'],
  [['F2'], '改正文（Enter 也行；逾期画布里是打开属性）'],
  [['`'], '填属性，选中好几个时是一起改：Tab 或 ↑↓ 走到下一个，← → 换选项，Enter 完成'],
  [['Alt', 'Enter'], '新建同级'],
  [['Ctrl', 'Enter'], '新建子项'],
  [['Tab'], '变成上一个同级的子项；Shift + Tab 升一级'],
  [['Ctrl', '↑'], '折叠子项（再按收起上一层）；Ctrl + ↓ 展开'],
  [['空格'], '完成 / 取消完成（待办、购物）'],
  [['Delete'], '删除（连子项）'],
  [['Ctrl', 'C'], '复制；Ctrl + X 剪切，Ctrl + V 粘贴到选中的后面。粘贴别处复制来的列表会按缩进变成一棵树'],
  [['Ctrl', 'Z'], '撤销；Ctrl + Y 或 Ctrl + Shift + Z 重做'],
  [['Ctrl', 'A'], '选中看得见的节点（逾期画布里是全选）'],
  [['方向键'], '在节点之间移动'],
  [['Alt', '← →'], '把选中的提前 / 推后一天'],
  [['Ctrl', 'F'], '搜索：↑ ↓ 选，Enter 跳过去并选中，Esc 关掉回到原处'],
  [['Home'], '回到今天'],
  [['Ctrl', '0'], '缩放恢复 100%'],
  [['Esc'], '取消拖动、关闭浮层和菜单、取消选择'],
  [['F1'], '打开这个速查（也可以按 ?）'],
];

const EDITING: Row[] = [
  [['Enter'], '保存，结束编辑'],
  [['Alt', 'Enter'], '保存，接着写下一条同级；Ctrl + Enter 接着写子项'],
  [['Tab'], '边写边缩进；Shift + Tab 升一级'],
  [['Shift', 'Enter'], '换行（待办其余几行是小字，日程第二行是备注，购物只有一行）'],
  [['Esc'], '结束编辑；点到别处也一样，不按回车也会保存（新建的什么都没写就不留）'],
  [['`'], '打开属性快填；在快填里再按一次 ` 就是打一个反引号'],
];

function Rows({ rows }: { rows: Row[] }) {
  return (
    <dl className="help-rows">
      {rows.map(([keys, what]) => (
        <div key={keys.join('+') + what} className="help-row">
          <dt>
            {keys.map((k, i) => (
              <span key={k}>
                {i > 0 && <span className="help-plus">+</span>}
                <kbd>{k}</kbd>
              </span>
            ))}
          </dt>
          <dd>{what}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Help() {
  const open = useStore((s) => s.help);
  if (!open) return null;
  const close = () => useStore.getState().setHelp(false);
  return (
    <div className="help-backdrop" data-no-canvas onPointerDown={(e) => e.target === e.currentTarget && close()}>
      <div className="help" role="dialog" aria-label="鼠标和键盘操作">
        <div className="help-head">
          <span className="help-title">鼠标和键盘操作</span>
          <button className="icon-btn" onClick={close} aria-label="关闭">
            <X size={16} strokeWidth={1.5} />
          </button>
        </div>
        <div className="help-cols">
          <section>
            <div className="menu-section">鼠标</div>
            <Rows rows={MOUSE} />
          </section>
          <section>
            <div className="menu-section">键盘（先选中节点）</div>
            <Rows rows={KEYS} />
            <div className="menu-section help-sub">编辑正文时</div>
            <Rows rows={EDITING} />
          </section>
        </div>
        <div className="help-foot">
          拖到另一个节点的卡片中间松手就是放进它的子项（会先出现一个小节点预览），Shift 拖、Alt 拖也一样；拖动时拖到画布边缘会自动滚动；拖动中可以按下、松开 Ctrl / Shift / Alt 换成别的拖法，按 Esc 取消。
        </div>
      </div>
    </div>
  );
}
