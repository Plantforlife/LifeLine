import { describe, expect, it } from 'vitest';
import { plain } from '../model/types';
import { crumbOf, describeHit, fold, hitDate, marksOf, matches, parseQuery, searchNodes, startIndex } from './search';
import { map, n, TODAY } from '../test/helpers';

describe('搜索：比较用的字', () => {
  it('不分大小写、全角半角一样，长度不变', () => {
    expect(fold('ＡＢＣ１２ＸyZ')).toBe('abc12xyz');
    expect(fold('全角　空格')).toBe('全角 空格');
    // 转小写会变长的字保持原样，高亮的位置才对得上
    expect(fold('İ').length).toBe(1);
  });

  it('空格分开的词都要有，# 开头的只找标签', () => {
    expect(parseQuery('  理发  #家里 ')).toMatchObject({ words: ['理发'], tags: ['家里'] });
    expect(parseQuery('＃周末　Ａ')).toMatchObject({ words: ['a'], tags: ['周末'] });
    expect(parseQuery('# ##')).toMatchObject({ words: [], tags: [] });
  });
});

describe('搜索：哪些算找到', () => {
  const a = n('a', { title: '买菜\n西红柿 鸡蛋', tags: ['家里'], type: 'text' });
  const b = n('b', { title: '看电影', type: 'event', location: '万达影城' });
  const c = n('c', { title: '读文章', links: [{ title: 'React 文档', url: 'https://react.dev' }] });

  it('正文（包括后面几行）、地点、链接、标签都找', () => {
    expect(matches(a, parseQuery('鸡蛋'))).toBe(true);
    expect(matches(b, parseQuery('万达'))).toBe(true);
    expect(matches(c, parseQuery('react.dev'))).toBe(true);
    expect(matches(c, parseQuery('文档'))).toBe(true);
    expect(matches(a, parseQuery('家里'))).toBe(true);
  });

  it('几个词都要有；# 只找标签', () => {
    expect(matches(a, parseQuery('买菜 鸡蛋'))).toBe(true);
    expect(matches(a, parseQuery('买菜 牛奶'))).toBe(false);
    expect(matches(a, parseQuery('#家'))).toBe(true);
    expect(matches(a, parseQuery('#鸡蛋'))).toBe(false);
  });

  it('链接：开头的 https:// 不算，整个网址贴进来也找得到', () => {
    expect(matches(c, parseQuery('https'))).toBe(false);
    expect(matches(c, parseQuery('tt'))).toBe(false);
    expect(matches(c, parseQuery('https://react.dev'))).toBe(true);
    expect(describeHit(c, map(c), 'react.dev')).toMatchObject({ detail: 'react.dev', detailKind: 'link', detailMarks: [[0, 9]] });
  });

  it('没输入就什么都不算找到', () => {
    expect(matches(a, parseQuery('  '))).toBe(false);
  });
});

describe('搜索：自己填过的都能找', () => {
  const nodes = map(
    n('meet', { title: '周会', note: '带上周报\n顺便交表', type: 'event', time: '10:00', location: '3 楼会议室', date: '2026-12-25' }),
    n('film', { title: '看电影', type: 'event', time: '20:10', date: TODAY }),
    n('ball', { title: '羽毛球', type: 'event', time: '20:00', date: '2025-12-25' }),
    n('milk', { title: '牛奶', type: 'shopping', price: 12.9, qty: 2, date: '2026-12-11' }),
    n('milk2', { title: '酸奶', type: 'shopping', price: 12.5, qty: 1, date: '2026-12-05' }),
    n('cell', { title: '电池', type: 'shopping', price: 2.5, qty: 4, date: '2026-11-30' }),
    n('tax', { title: '报税', type: 'todo', deadline: '2026-12-25', priority: 3, date: '2026-12-15' }),
    n('bin', { title: '倒垃圾', type: 'todo', time: '08:30', repeat: { freq: 'monthly', interval: 1, anchor: '2026-12-15' }, date: '2027-01-15' }),
    n('was', { title: '改成文字的', type: 'text', time: '20:00', price: 12, deadline: '2026-12-25', location: '老地方', date: '2026-10-01' }),
  );
  const ids = (q: string) => searchNodes(nodes, q, TODAY).ids.sort();
  const see = (id: string, q: string) => describeHit(nodes[id], nodes, q, false, TODAY);

  it('备注', () => {
    expect(ids('周报')).toEqual(['meet']);
    expect(ids('jiaobiao')).toEqual(['meet']);
    expect(see('meet', '交表')).toMatchObject({ detail: '顺便交表', detailKind: 'note', detailMarks: [[2, 4]] });
  });

  it('时刻：怎么写都行；只说到几点的，那一个小时里的都算', () => {
    for (const q of ['8pm', '8 PM', '晚上8点', '晚上 8点', '20点', '20:']) expect(ids(q)).toEqual(['ball', 'film']);
    for (const q of ['20:00', '8:00pm', '晚上八点钟']) expect(ids(q)).toEqual(['ball']);
    expect(ids('20:10')).toEqual(['film']);
    expect(ids('八点半')).toEqual(['bin']);
    expect(see('film', '8pm')).toMatchObject({ detail: '20:10', detailKind: 'time', detailMarks: [[0, 5]] });
    // 没说上下午：先按早上找，一条都没有再看晚上
    expect(ids('8点')).toEqual(['bin']);
    expect(searchNodes(nodes, '8点10', TODAY)).toMatchObject({ ids: ['film'], loose: true });
  });

  it('日期、截止：没写年份的是每年的这一天，也可以只写到月', () => {
    for (const q of ['12/25', '12月25日', '12-25']) expect(ids(q)).toEqual(['ball', 'meet', 'tax']);
    for (const q of ['26/12/25', '2026-12-25', '20261225']) expect(ids(q)).toEqual(['meet', 'tax']);
    expect(ids('今天')).toEqual(['film']);
    expect(ids('明天')).toEqual(['milk']);
    expect(ids('26年12月')).toEqual(['film', 'meet', 'milk', 'milk2', 'tax']);
    expect(ids('12月 羽毛球')).toEqual(['ball']);
    expect(ids('2027年')).toEqual(['bin']);
    // 日期本来就写在右边，标出来就行；截止的写在下面
    expect(see('meet', '12/25')).toMatchObject({ dateHit: true, detail: null });
    expect(see('tax', '12/25')).toMatchObject({ dateHit: false, detail: '12/25 周五', detailKind: 'deadline' });
    expect(see('meet', '12/25 周报')).toMatchObject({ dateHit: true, detail: '带上周报', detailKind: 'note' });
  });

  it('价格：只写整数的不管零头；数量、小计也算；光是数字的不当日期、时刻', () => {
    for (const q of ['12', '¥12', '12元', '￥ 12']) expect(ids(q)).toEqual(['milk', 'milk2']);
    expect(ids('12.9')).toEqual(['milk']);
    expect(ids('25.8')).toEqual(['milk']);
    expect(ids('×4')).toEqual(['cell']);
    expect(ids('10')).toEqual(['cell']);
    expect(ids('20')).toEqual([]);
    expect(see('milk', '12.9')).toMatchObject({ detail: '¥12.90 × 2 = ¥25.80', detailKind: 'price', detailMarks: [[0, 6]] });
    expect(see('milk', '25.8').detailMarks).toEqual([[13, 19]]);
    expect(see('cell', '4').detailMarks).toEqual([[8, 9]]);
    // 12.5 是价格；没有这个价钱，才当成 12 月 5 日
    expect(ids('12.5')).toEqual(['milk2']);
    expect(ids('12.15')).toEqual(['tax']);
  });

  it('重复、优先级', () => {
    for (const q of ['每月', '每月15日', '每月 15 日', 'meiyue']) expect(ids(q)).toEqual(['bin']);
    expect(ids('!!!')).toEqual(['tax']);
    expect(ids('！！')).toEqual([]);
  });

  it('换过类型的：藏起来的旧属性不算', () => {
    expect(ids('改成')).toEqual(['was']);
    expect(ids('老地方')).toEqual([]);
  });

  it('普通的字照旧：不会带出一堆不相干的', () => {
    const all = map(n('a', { title: '用 A4 纸打印', type: 'todo', time: '04:00' }), n('b', { title: '小明的生日', type: 'todo', date: '2026-12-11' }), n('c', { title: '别的', type: 'todo', date: '2026-12-11', time: '04:00' }));
    const ids = (q: string) => searchNodes(all, q, TODAY).ids;
    expect(ids('a4')).toEqual(['a']);
    expect(ids('明')).toEqual(['b']);
    expect(ids('4')).toEqual(['a']);
  });
});

describe('搜索：结果顺序', () => {
  it('日期从新到旧，未定的排最后；同一份数据和字只算一次', () => {
    const nodes = map(
      n('old', { title: '理发', date: '2026-10-01' }),
      n('undated', { title: '理发店办卡', date: null }),
      n('new', { title: '理发', date: '2026-12-01' }),
      n('future', { title: '理发', date: '2027-01-05' }),
      n('other', { title: '买菜' }),
    );
    const r = searchNodes(nodes, '理发');
    expect(r.ids).toEqual(['future', 'new', 'old', 'undated']);
    expect(r.set.has('other')).toBe(false);
    expect(searchNodes(nodes, '理发')).toBe(r);
    expect(searchNodes(nodes, '').ids).toEqual([]);
  });
});

describe('搜索：打拼音', () => {
  const nodes = map(
    n('buy', { title: '买菜\n西红柿 牛奶', type: 'text', tags: ['家务'] }),
    n('film', { title: '看电影', type: 'event', location: '万达影城' }),
    n('cut', { title: '理发' }),
    n('card', { title: '备用 SD 卡' }),
    n('plan', { title: '买单反相机', tags: ['拍摄'] }),
  );
  const ids = (q: string) => searchNodes(nodes, q).ids.sort();

  it('正文、后面几行、地点、标签都能用拼音找；模糊音也行', () => {
    expect(ids('maicai')).toEqual(['buy']);
    expect(ids('liulai')).toEqual(['buy']);
    expect(ids('wandayincen')).toEqual([]);
    expect(ids('wandayincheng')).toEqual(['film']);
    expect(ids('nifa')).toEqual(['cut']);
    expect(ids('sdk')).toEqual(['card']);
    expect(ids('#jw')).toEqual(['buy']);
    expect(ids('#paisheng')).toEqual([]);
    expect(ids('#paishe')).toEqual(['plan']);
  });

  it('几个词都要有：拼音和汉字可以混', () => {
    expect(ids('mai niunai')).toEqual(['buy']);
    expect(ids('买 xiangji')).toEqual(['plan']);
    expect(ids("mai'cai")).toEqual(['buy']);
  });

  it('有完整对得上的就只要它们；一条都没有才放松（没打完、混着打）', () => {
    expect(searchNodes(nodes, 'mai')).toMatchObject({ loose: false });
    expect(ids('mai')).toEqual(['buy', 'plan']);
    expect(searchNodes(nodes, 'maic')).toMatchObject({ ids: ['buy'], loose: true });
    expect(searchNodes(nodes, 'zzzz')).toMatchObject({ ids: [], loose: true });
    expect(searchNodes(nodes, '没有这个')).toMatchObject({ ids: [], loose: false });
  });

  it('标出来的是对上的那几个字', () => {
    expect(marksOf('买菜，再买菜', ['maicai'])).toEqual([
      [0, 2],
      [4, 6],
    ]);
    expect(describeHit(nodes.buy, nodes, 'liulai')).toMatchObject({ detail: '西红柿 牛奶', detailKind: 'body', detailMarks: [[4, 6]] });
    expect(describeHit(nodes.film, nodes, 'wanda')).toMatchObject({ detail: '万达影城', detailKind: 'location', detailMarks: [[0, 2]] });
    expect(describeHit(nodes.buy, nodes, '#jw')).toMatchObject({ detail: '#家务', detailKind: 'tags', detailMarks: [[1, 3]] });
    expect(describeHit(nodes.buy, nodes, 'maic', true).titleMarks).toEqual([[0, 2]]);
    // 字一样的和拼音对得上的都标
    expect(marksOf('SD 卡 和 sdk', ['sdk'])).toEqual([
      [0, 4],
      [7, 10],
    ]);
  });
});

describe('搜索：一开始停在哪一条', () => {
  const at = (...dates: (string | null)[]) => {
    const nodes = map(...dates.map((date, i) => n('x' + i, { title: '理发', date })));
    const ids = searchNodes(nodes, '理发').ids;
    return nodes[ids[startIndex(ids, nodes, TODAY)]]?.date;
  };

  it('今天的；今天没有就是上一次', () => {
    expect(at('2027-01-05', TODAY, '2026-12-01')).toBe(TODAY);
    expect(at('2027-01-05', '2026-12-30', '2026-12-01', '2026-10-01')).toBe('2026-12-01');
  });

  it('全在以后：最近要来的那次；只有未定的就第一条', () => {
    expect(at('2027-03-01', '2026-12-20', null)).toBe('2026-12-20');
    expect(at(null, null)).toBe(null);
    expect(startIndex([], {}, TODAY)).toBe(0);
  });
});

describe('搜索：结果里怎么显示', () => {
  it('去掉 Markdown 记号', () => {
    expect(plain('- [ ] 买菜')).toBe('买菜');
    expect(plain('## **重要** 的事')).toBe('重要 的事');
    expect(plain('看 [这篇](https://x.com) 文章')).toBe('看 这篇 文章');
  });

  it('高亮的位置：不分大小写，重叠的合并', () => {
    expect(marksOf('Abc abc', ['abc'])).toEqual([
      [0, 3],
      [4, 7],
    ]);
    expect(marksOf('西红柿', ['西红', '红柿'])).toEqual([[0, 3]]);
  });

  it('父节点路径最多两层', () => {
    const nodes = map(
      n('r', { title: '周末' }),
      n('p', { title: '买菜', parentId: 'r' }),
      n('k', { title: '西红柿', parentId: 'p' }),
      n('g', { title: '小番茄', parentId: 'k' }),
    );
    expect(crumbOf(nodes.k, nodes)).toBe('周末 › 买菜');
    expect(crumbOf(nodes.g, nodes)).toBe('… › 买菜 › 西红柿');
    expect(crumbOf(nodes.r, nodes)).toBe('');
  });

  it('标题里没有的词：显示后面几行里的那一句、标签、地点或链接', () => {
    const body = n('a', { title: '周末计划\n去超市买鸡蛋和牛奶', type: 'text' });
    const v = describeHit(body, map(body), '牛奶');
    expect(v.detailKind).toBe('body');
    expect(v.detail).toBe('去超市买鸡蛋和牛奶');
    expect(v.detailMarks).toEqual([[7, 9]]);

    const tagged = n('t', { title: '跑步', tags: ['运动', '早上'] });
    expect(describeHit(tagged, map(tagged), '#运动')).toMatchObject({ detail: '#运动 #早上', detailKind: 'tags', detailMarks: [[1, 3]] });

    const place = n('p', { title: '看电影', type: 'event', location: '万达影城' });
    expect(describeHit(place, map(place), '万达')).toMatchObject({ detail: '万达影城', detailKind: 'location' });

    const titled = n('x', { title: '理发' });
    expect(describeHit(titled, map(titled), '理发')).toMatchObject({ titleMarks: [[0, 2]], detail: null });
  });

  it('长的一行从关键字前面一点开始', () => {
    const long = n('l', { title: `标题\n${'很长的前文'.repeat(5)}关键字在这里`, type: 'text' });
    const v = describeHit(long, map(long), '关键字');
    expect(v.detail?.startsWith('…')).toBe(true);
    expect(v.detail).toContain('关键字在这里');
  });

  it('日期：今天、昨天、明天、今年、别的年份、未定', () => {
    expect(hitDate(TODAY, TODAY)).toBe('今天');
    expect(hitDate('2026-12-09', TODAY)).toBe('昨天');
    expect(hitDate('2026-12-11', TODAY)).toBe('明天');
    expect(hitDate('2026-12-17', TODAY)).toBe('12/17 周四');
    expect(hitDate('2025-03-02', TODAY)).toBe('2025/3/2');
    expect(hitDate(null, TODAY)).toBe('未定');
  });
});
