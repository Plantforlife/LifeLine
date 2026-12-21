import { describe, expect, it } from 'vitest';
import { normalize, parseExport } from './repo';

describe('导入 JSON', () => {
  it('认导出的格式，也认直接的数组', () => {
    const one = parseExport(JSON.stringify({ app: 'LifeLine', version: 1, nodes: [{ id: 'a', title: '买菜', date: '2026-12-10' }] }));
    expect(one[0]).toMatchObject({ id: 'a', title: '买菜', date: '2026-12-10', reminders: [], repeat: null, status: 'todo' });
    expect(parseExport(JSON.stringify([{ id: 'b', title: 'x', date: null }]))[0].id).toBe('b');
  });

  it('跳过没有 id 的条目，坏日期当作未定', () => {
    const list = parseExport(JSON.stringify({ nodes: [{ title: '没 id' }, { id: 'c', date: '12/10' }] }));
    expect(list.map((x) => x.id)).toEqual(['c']);
    expect(list[0].date).toBeNull();
  });

  it('不是 JSON、没有节点列表、没有能导入的都报错', () => {
    expect(() => parseExport('不是 json')).toThrow('有效的 JSON');
    expect(() => parseExport('{"foo": 1}')).toThrow('节点列表');
    expect(() => parseExport('{"nodes": [{}]}')).toThrow('能导入');
  });

  it('旧数据缺字段时补默认值', () => {
    const n = normalize({ id: 'old', title: '第 1 段的数据', date: '2026-12-10' } as never);
    expect(n).toMatchObject({ reminders: [], repeat: null, seriesId: null, repeatChildren: 'ask', color: null, v: 2 });
  });
});

describe('坏数据', () => {
  it('类型不对的字段换成默认值，界面不会因此出错', () => {
    const n = normalize({
      id: 'x',
      title: { oops: 1 },
      type: 'weird',
      status: 'gone',
      side: 'left',
      time: '9点',
      qty: 'many',
      order: 'first',
      parentId: 'x',
      reminders: [10, 'soon'],
      tags: ['ok', 3],
      links: [{ url: 'https://a.com' }, null, { title: '没有地址' }],
      repeat: { freq: 'hourly' },
      color: 'pink',
    } as never);
    expect(n).toMatchObject({ title: '[object Object]', type: 'text', status: 'todo', side: 'below', time: null, qty: null, order: 0, parentId: null, repeat: null, color: null });
    expect(n.reminders).toEqual([10]);
    expect(n.tags).toEqual(['ok']);
    expect(n.links).toEqual([{ url: 'https://a.com', title: '' }]);
  });
});

const NL = String.fromCharCode(10);
const lines = (...xs: string[]) => xs.join(NL);

describe('0.3 的数据迁移到新格式', () => {
  it('备忘、想法变成文字；进行中变成没完成，放弃变成完成', () => {
    expect(normalize({ id: 'a', type: 'memo', title: 'x' } as never).type).toBe('text');
    expect(normalize({ id: 'b', type: 'idea', title: 'x' } as never).type).toBe('text');
    expect(normalize({ id: 'c', type: 'todo', status: 'doing' } as never).status).toBe('todo');
    expect(normalize({ id: 'd', type: 'todo', status: 'dropped' } as never).status).toBe('done');
  });

  it('备注并进正文：文字空一行接在后面，待办接在第二行，日程压成一行备注，购物接在同一行', () => {
    expect(normalize({ id: 'a', type: 'memo', title: '想法', note: lines('细节', '更多') } as never).title).toBe(lines('想法', '', '细节', '更多'));
    expect(normalize({ id: 'b', type: 'todo', title: '买菜', note: '带袋子' } as never).title).toBe(lines('买菜', '带袋子'));
    expect(normalize({ id: 'c', type: 'event', title: '周会', note: lines('带周报', '早到') } as never).title).toBe(lines('周会', '带周报 · 早到'));
    expect(normalize({ id: 'd', type: 'shopping', title: '牛奶', note: '无糖', store: '楼下超市' } as never).title).toBe('牛奶 · 无糖 · 在楼下超市买');
  });

  it('非日程的地点、预计耗时也并进正文；日程的地点留在地点里', () => {
    const t = normalize({ id: 'a', type: 'todo', title: '跑步', location: '公园', estimate: 30 } as never);
    expect(t.title).toBe(lines('跑步', '地点：公园 · 预计 30 分钟'));
    expect(t.location).toBe('');
    const e = normalize({ id: 'b', type: 'event', title: '看展', location: '美术馆' } as never);
    expect(e).toMatchObject({ title: '看展', location: '美术馆' });
  });

  it('迁移过的（版本 2）不会再迁移一次', () => {
    const once = normalize({ id: 'a', type: 'memo', title: '想法', note: '细节' } as never);
    expect(normalize({ ...once, note: '又写了备注' }).title).toBe(lines('想法', '', '细节'));
  });

  it('附件、旧的提醒提前量原样保留', () => {
    const n = normalize({
      id: 'a',
      type: 'todo',
      title: 'x',
      reminders: [30],
      attachments: [{ id: '1', name: 'a.png', path: '1-a.png', size: 3, kind: 'image' }],
    } as never);
    expect(n.reminders).toEqual([30]);
    expect(n.attachments).toHaveLength(1);
  });
});
