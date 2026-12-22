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
    expect(parseQuery('  理发  #家里 ')).toEqual({ words: ['理发'], tags: ['家里'] });
    expect(parseQuery('＃周末　Ａ')).toEqual({ words: ['a'], tags: ['周末'] });
    expect(parseQuery('# ##')).toEqual({ words: [], tags: [] });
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
