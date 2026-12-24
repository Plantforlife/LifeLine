// 随机生成一份示例数据（README 的配图用它）。全是编的；同一个种子每次生成的都一样。

/** 固定种子的随机数 */
export function random(seed) {
  let s = seed >>> 0;
  const next = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    chance: (p) => next() < p,
    int: (a, b) => a + Math.floor(next() * (b - a + 1)),
    pick: (list) => list[Math.floor(next() * list.length)],
  };
}

/** [写什么, 标签, 备注] */
const TODO = [
  ['取快递', '', '驿站 3 号架'], ['交水电费', '家里'], ['给绿萝浇水'], ['换床单', '家里'], ['预约体检'], ['还图书馆的书'], ['清理冰箱', '家里'], ['备份手机照片'], ['给自行车打气'], ['洗车'], ['写周报', '工作'], ['回房东消息'],
  ['换净水器滤芯'], ['退掉那双鞋'], ['整理书桌'], ['寄明信片'], ['修台灯'], ['换灯泡'], ['订高铁票', '出行'], ['续宽带'], ['跑步 5 公里', '运动'], ['给妈妈打电话'], ['晒被子'], ['擦窗户', '家里'], ['练琴半小时'],
  ['背 20 个单词', '学习'], ['倒垃圾'], ['核对预算表', '工作'], ['回复评审意见', '工作'], ['拉伸 15 分钟', '运动'],
];
/** [写什么, 几点, 在哪, 备注] */
const EVENT = [
  ['周会', '10:00', '3 楼会议室', '带上周报'], ['牙医复诊', '15:30', '口腔门诊'], ['羽毛球', '19:30', '体育馆 2 号场'], ['看展', '14:00', '美术馆'], ['和同学吃饭', '18:30', '老城面馆'],
  ['看电影', '20:10', '影城 5 号厅'], ['理发', '11:00', '楼下理发店'], ['线上分享会', '20:00', ''], ['带猫打疫苗', '16:00', '宠物医院'], ['看房', '13:30', '地铁口集合'], ['游泳课', '09:00', '游泳馆'],
];
const SHOP = [
  ['牛奶', 12.9, 2], ['鸡蛋', 19.8, null], ['番茄', 6.5, null], ['咖啡豆', 68, null], ['洗衣液', 39.9, null], ['面包', 15, null], ['橙子', 22, null], ['电池 5 号', 2.5, 4], ['垃圾袋', 9.9, 3], ['猫砂', 35, 2],
  ['牛腩', 58, null], ['酸奶', 8.8, 3], ['纸巾', 29.9, null], ['蓝莓', 16.8, 2], ['米', 45, null], ['大蒜', 4, null],
];
const TEXT = [
  '想到：阳台可以改成小花园', '今天的晚霞是粉色的', '楼下新开了一家面馆，汤很好喝', '> 慢慢来，比较快。', '想到：把旧平板当电子相框', '第一次自己烤出能吃的面包', '下雨，在家待了一天', '地铁上想通了一个问题',
  '想到：周末试试不看手机', '在旧书摊淘到一本菜谱', '猫学会开抽屉了', '想到：每个月写一封信给自己', '桂花开了，整条街都是香的',
];
/** 往下拆的：[标题, [第一步, 再拆……], ……] */
const TREE = [
  ['周末去露营', ['装备', '帐篷', '炉子和气罐', '头灯'], ['吃的', '腌好的鸡翅', '玉米'], ['查一下天气']],
  ['装一个书架', ['量墙的尺寸'], ['买木板', '白蜡木', '螺丝'], ['借电钻']],
  ['生日聚会', ['订蛋糕'], ['拟名单'], ['布置客厅', '气球', '彩灯']],
  ['大扫除', ['厨房', '抽油烟机'], ['卫生间'], ['阳台', '洗纱窗']],
  ['学期报告', ['查资料'], ['列提纲'], ['写初稿', '第一部分', '第二部分'], ['请老师看一遍']],
  ['去海边三天', ['订民宿'], ['行李', '防晒霜', '泳镜'], ['把猫托给邻居']],
  ['换一台显示器', ['比较型号'], ['量桌子宽度'], ['卖掉旧的']],
  ['种番茄', ['育苗'], ['换大盆', '营养土'], ['搭架子']],
];
const NOTE = [
  '**番茄牛腩**\n\n1. 牛腩冷水下锅焯水\n2. 番茄一半炒出沙\n3. 小火炖 *90 分钟*',
  '**这周想做的**\n\n- [x] 理一理照片\n- [x] 写完提纲\n- [ ] 早睡三天',
  '**读书摘抄**\n\n> 日子是一天一天过的，\n> 也是一件一件做的。',
];
const COLORS = ['red', 'orange', 'yellow', 'green', 'cyan', 'blue', 'purple'];

/**
 * 生成 today 前后若干天的节点。past / next：往前、往后各多少天；busy：除了今天，每天多忙几倍。
 * 过去的大多做完了，留几件没做完的（逾期）；今天放得适中，一打开看着不挤
 */
export function sample({ seed = 71, today, past = 75, next = 45, busy = 1 }) {
  const r = random(seed);
  const [y, m, d] = today.split('-').map(Number);
  const key = (off) => {
    const x = new Date(Date.UTC(y, m - 1, d + off));
    return x.toISOString().slice(0, 10);
  };
  const nodes = [];
  const add = (p) => {
    const i = nodes.length;
    const n = {
      id: 's' + i, title: '', type: 'text', status: 'todo', date: null, time: null, parentId: null, col: 0, side: 'below', order: i, collapsed: false, repeat: null, seriesId: null,
      repeatChildren: 'ask', priority: 0, deadline: null, location: '', price: null, qty: null, links: [], tags: [], color: null, createdAt: i + 1, updatedAt: i + 1, completedAt: null, v: 2,
      reminders: [], note: '', attachments: [], store: '', estimate: null, ...p,
    };
    nodes.push(n);
    return n;
  };
  // 每一类打乱了轮着用：挨着的几天不会老是同一件事
  const deck = (list) => {
    let rest = [];
    return () => {
      if (!rest.length) rest = list.map((x) => [r.next(), x]).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
      return rest.pop();
    };
  };
  const [todo, event, shop, text, tree, note] = [TODO, EVENT, SHOP, TEXT, TREE, NOTE].map(deck);

  const plan = (date, off) => {
    const settled = (type) => (off < 0 && (type === 'todo' || type === 'shopping') && r.chance(0.985) ? 'done' : 'todo');
    const place = (col) => ({ date, col, side: r.chance(0.32) ? 'above' : 'below' });
    const look = () => ({ color: r.chance(0.13) ? r.pick(COLORS) : null });
    const near = Math.abs(off) <= 3;
    const cols = off === 0 ? 2 : r.chance(near ? 0.35 : 0.5) ? 1 : 2;
    for (let col = 0; col < cols; col++) {
      const kinds = off === 0 ? (col === 0 ? ['event', 'todo', 'shop', 'text', 'todo'] : ['tree', 'note']) : Array.from({ length: Math.round(r.int(near ? 2 : 1, 3) * busy) }, () => r.pick(['todo', 'todo', 'todo', 'event', 'shop', 'text', 'text']));
      if (off !== 0) for (let i = 0; i < Math.max(1, Math.round(busy)); i++) if (r.chance(0.17)) kinds.push(r.chance(0.8) ? 'tree' : 'note');
      for (const k of kinds) {
        if (k === 'todo') {
          const [title, tag, note = ''] = todo();
          add({ ...place(col), ...look(), type: 'todo', title, note, tags: tag ? [tag] : [], status: settled('todo'), priority: r.chance(0.1) ? r.int(1, 3) : 0 });
        } else if (k === 'event') {
          const [title, time, location, note = ''] = event();
          add({ ...place(col), ...look(), type: 'event', title, note, time, location });
        } else if (k === 'shop') {
          const [title, price, qty] = shop();
          add({ ...place(col), type: 'shopping', title, price, qty, status: settled('shopping') });
        } else if (k === 'text') add({ ...place(col), ...look(), type: 'text', title: text() });
        else if (k === 'note') add({ ...place(col), type: 'text', title: note() });
        else {
          const [title, ...steps] = tree();
          const top = add({ ...place(col), side: 'below', type: 'todo', title, status: settled('todo'), color: r.chance(0.5) ? r.pick(COLORS) : null });
          for (const [step, ...subs] of steps) {
            const s = add({ date, parentId: top.id, type: 'todo', title: step, status: top.status === 'done' || (off >= 0 && r.chance(0.25)) ? 'done' : 'todo' });
            for (const sub of subs) add({ date, parentId: s.id, type: 'todo', title: sub, status: s.status });
          }
        }
      }
    }
  };
  for (let off = -past; off <= next; off++) if (off === 0 || r.chance(off < 0 ? 0.8 : 0.62)) plan(key(off), off);
  for (const title of ['学做提拉米苏', '给台式机清灰', '想去的地方：敦煌', '学会游自由泳', '把老照片扫进电脑']) {
    add({ title, type: title.startsWith('想') ? 'text' : 'todo' });
  }
  return nodes;
}
