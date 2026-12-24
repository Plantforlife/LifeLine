// 鼠标和键盘操作速查：F1 或 ? 打开，Esc 或点外面关闭。键、滚轮是设置里现在的样子，改了就跟着变。

import { useRef } from 'react';
import { X } from 'lucide-react';
import { useExit } from '../hooks/useExit';
import { capsOf, isPan, keysOf, keyText, midWord, CMDS, type CmdId, type KeyMap } from '../lib/keys';
import { rollKeys, type Wheel } from '../lib/roam';
import { useStore } from '../store/store';
import { Kbd } from './parts';

type Row = [keys: string[], what: string];

const mouse = (wheel: Wheel): Row[] => [
  [['左键点'], '选中节点'],
  [['双击节点'], '改正文；双击备注就改备注'],
  [['双击空白'], '在那里新建，日期就是那一天'],
  [['左键拖节点'], '同一天里换列、换上下、排先后；拖到另一个节点的卡片上，就放进它的子项'],
  [['Ctrl', '左键拖'], '从节点拖出一个新的子项，松手处就是它在子项里的位置'],
  [['Shift', '左键拖节点'], '换到别的日子；拖到两天之间就是上一天 / 下一天'],
  [['Alt', '左键拖'], '复制到松手的地方（连子项）'],
  [['右键拖'], '平移画布；左键拖空白处、中键拖也是'],
  [['Shift', '左键拖空白'], '框选；再按住 Ctrl 是加选'],
  [['Shift', '右键点'], '加选或取消一个节点'],
  [['右键点'], '菜单（Shift + 左键点也是）：改类型、颜色、日期；空白处的菜单里能选新建哪一种'],
  [rollKeys(wheel, 'y'), '上下移动'],
  [rollKeys(wheel, 'x'), '左右移动'],
  [rollKeys(wheel, 'zoom'), '缩放：70% 以下只剩标题，45% 以下每天缩成一根柱子'],
  [['未定'], '按住标题条拖，靠哪边都行；放大是一条小时间轴，点法、拖法和大的一样：左键直接拖就能换一栏，拖出来就排到那一天，拖进去就是移到未定'],
  [['点父节点边上的圆钮'], '折叠 / 展开子项；收起时写着藏了几个'],
  [['点链接'], '用浏览器打开（正文里的、卡片上的链接图标都行）'],
  [['中键、侧键'], '能当快捷键用：在设置里换上，指着哪张卡片就对着哪张做'],
];

const PANS = (Object.keys(CMDS) as CmdId[]).filter(isPan);
const ARROWS: CmdId[] = ['up', 'down', 'left', 'right'];

function keyboard(map: KeyMap, roam: boolean): Row[] {
  const names = (id: CmdId) => keysOf(map, id).map(keyText);
  /** 这几件事各用哪个键，排在一起 */
  const all = (ids: CmdId[]) => ids.map((id) => names(id)[0]).filter(Boolean).join(' ');
  /** 后面再带一件：没有键就不提 */
  const and = (id: CmdId, does: string) => (names(id).length ? `；${names(id).join(' 或 ')} ${does}` : '');
  const row = (id: CmdId, what: string): Row | null => {
    const [first, ...more] = keysOf(map, id);
    return first ? [capsOf(first), what + (more.length ? `；${more.map(keyText).join('、')} 也行` : '')] : null;
  };
  const rows: (Row | null)[] = [
    row('here', '什么都没选时：在视口中间那天新建，直接打字'),
    row('edit', '改正文；逾期画布里是打开属性'),
    row('note', '写备注'),
    row('attrs', '填属性，选中好几个时是一起改：Tab 或 ↑↓ 走到下一个，← → 换选项，Enter 完成'),
    row('next', '新建同级'),
    row('child', '新建子项'),
    row('indent', `变成上一个同级的子项${and('outdent', '升一级')}`),
    row('fold', `折叠子项，再按收起上一层${and('unfold', '展开')}`),
    row('done', '完成 / 取消完成（待办、购物）'),
    row('loose', '未定放大成小时间轴，再按收起'),
    row('remove', '删除（连子项）'),
    row('copy', `复制${and('cut', '剪切')}`),
    row('paste', '粘贴到选中的后面；别处复制来的列表会按缩进变成一棵树'),
    row('undo', `撤销${and('redo', '重做')}`),
    row('all', '选中看得见的节点（逾期画布里是全选）'),
    roam && all(PANS) ? [[all(PANS)], '画布漫游：按住推着画布走，松手停下；按住 Shift 走得快'] : null,
    row('today', '回到今天'),
    all(ARROWS) ? [[all(ARROWS)], '在节点之间移动'] : null,
    row('earlier', `把选中的提前一天，未定的换到前一栏${and('later', '推后、后一栏')}`),
    row('find', '搜索：↑ ↓ 选，Enter 跳过去并选中，Esc 关掉回到原处'),
    row('actual', '缩放恢复 100%'),
    row('settings', '设置'),
    row('cancel', '取消拖动、关闭浮层和菜单、取消选择'),
    row('help', '打开这个速查'),
  ];
  return rows.filter((r) => r !== null);
}

/** 正写着一条的时候：换成了会打出字来的键，那时候按就是打字，不列 */
function writing(map: KeyMap): Row[] {
  const on = (id: CmdId) => keysOf(map, id).find(midWord);
  const pair = (a: CmdId, does: string, b: CmdId, also: string): Row | null => {
    const [one, two] = [on(a), on(b)];
    if (one) return [capsOf(one), does + (two ? `；${keyText(two)} ${also}` : '')];
    return two ? [capsOf(two), also] : null;
  };
  const quit = on('cancel');
  const attrs = keysOf(map, 'attrs').includes('`') ? '`' : on('attrs');
  const rows: (Row | null)[] = [
    [['Enter'], '保存，结束编辑'],
    pair('next', '保存，接着写下一条同级', 'child', '接着写子项'),
    pair('indent', '边写边缩进', 'outdent', '升一级'),
    [['Shift', 'Enter'], '文字是换行；待办、日程、购物是往下写备注，在备注里再按是换行'],
    [quit ? capsOf(quit) : ['点别处'], `结束编辑${quit ? '；点到别处也一样' : ''}，不按回车也会保存（新建的什么都没写就不留）`],
    attrs ? [capsOf(attrs), attrs === '`' ? '打开属性快填；在快填里再按一次 ` 就是打一个反引号' : '打开属性快填，再按一次关掉'] : null,
  ];
  return rows.filter((r) => r !== null);
}

function Rows({ rows }: { rows: Row[] }) {
  return (
    <dl className="help-rows">
      {rows.map(([keys, what]) => (
        <div key={keys.join('+') + what} className="help-row">
          <dt>
            {keys.map((k, i) => (
              <span key={k}>
                {i > 0 && <span className="help-plus">+</span>}
                <Kbd>{k}</Kbd>
              </span>
            ))}
          </dt>
          <dd>{what}</dd>
        </div>
      ))}
    </dl>
  );
}

function Panel() {
  const keys = useStore((s) => s.keys);
  const wheel = useStore((s) => s.wheel);
  const roam = useStore((s) => s.roam);
  const ref = useRef<HTMLDivElement>(null);
  useExit(ref, 180);
  const st = useStore.getState();
  const close = () => st.setHelp(false);
  return (
    <div className="help-backdrop" ref={ref} data-no-canvas onPointerDown={(e) => e.target === e.currentTarget && close()}>
      <div className="help" role="dialog" aria-label="鼠标和键盘操作">
        <div className="help-head">
          <span className="help-title">鼠标和键盘操作</span>
          <button className="link-btn" onClick={() => st.openSettings('keys')}>
            换快捷键…
          </button>
          <button className="icon-btn" onClick={close} title="关闭" aria-label="关闭">
            <X size={16} strokeWidth={1.5} />
          </button>
        </div>
        <div className="help-cols">
          <section>
            <div className="menu-section">鼠标</div>
            <Rows rows={mouse(wheel)} />
          </section>
          <section>
            <div className="menu-section">键盘（先选中节点）</div>
            <Rows rows={keyboard(keys, roam)} />
            <div className="menu-section help-sub">编辑正文时</div>
            <Rows rows={writing(keys)} />
          </section>
        </div>
        <div className="help-foot">
          拖到另一个节点的卡片中间松手就是放进它的子项（会先出现一个小节点预览），Shift 拖、Alt 拖也一样；拖动时拖到画布边缘会自动滚动；拖动中可以按下、松开 Ctrl / Shift / Alt 换成别的拖法，按 Esc 取消。
        </div>
      </div>
    </div>
  );
}

export function Help() {
  return useStore((s) => s.help) && <Panel />;
}
