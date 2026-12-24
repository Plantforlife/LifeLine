// 手机界面的自测：现打一份示例数据版的包，用无头 Edge（没有就用 Chrome）开成手机大小，
// 用真实的触摸事件点、按住、拖、捏，再看界面和存下来的数据对不对。键盘是假的：输入框一聚焦，看得见的那块就变矮，和 iPhone 一样。
// 几组几组同时跑，一分钟左右。数据都在临时文件夹里，跑完就删。
// 测不到的：iPhone 上真键盘弹出收起的动画、滚动和长按的手感、从主屏幕打开时系统给多大的窗口（只能照着量到的数摆出来）。
//
// 用法：node scripts/mobile-qa.mjs            全跑
//       node scripts/mobile-qa.mjs 拖 写      只跑名字里带这些字的组
//       node scripts/mobile-qa.mjs --shots 文件夹   每组结束时存一张图
//       QA_URL=http://…/ node scripts/mobile-qa.mjs   不打包，测已经放好的那一份（要是示例数据版）
import { mkdirSync, mkdtempSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import { join } from 'node:path';
import { sweep, wait } from './cdp.mjs';
import { openBrowser, openPhone } from './phone.mjs';
import { sample } from './sample.mjs';
import { buildWeb, DEMO_KEY as KEY, serveWeb } from './web.mjs';

const args = process.argv.slice(2);
const at = args.indexOf('--shots');
const shots = at >= 0 ? args.splice(at, 2)[1] : null;
if (shots) mkdirSync(shots, { recursive: true });

// ── 数据：今天、明天、逾期、未定是固定的几条，别的日子用示例脚本铺满 ─────────

const day = (off) => {
  const d = new Date();
  d.setDate(d.getDate() + off);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const T = day(0);
const md = (k) => `${Number(k.slice(5, 7))}/${Number(k.slice(8))}`;
/** 顶栏上写的月份 */
const ym = (k) => `${k.slice(0, 4) === T.slice(0, 4) ? '' : `${k.slice(0, 4)} 年 `}${Number(k.slice(5, 7))} 月`;
const blank = { title: '', type: 'text', status: 'todo', date: T, time: null, parentId: null, col: 0, side: 'below', order: 0, collapsed: false, repeat: null, seriesId: null, repeatChildren: 'ask', priority: 0, deadline: null, location: '', price: null, qty: null, links: [], tags: [], color: null, createdAt: 1, updatedAt: 1, completedAt: null, v: 2, reminders: [], note: '', attachments: [], store: '', estimate: null };
const FIXED = [
  { id: 'early', title: '早起', type: 'todo', status: 'done', side: 'above' },
  { id: 'ticket', title: '订票', type: 'todo', tags: ['出行'], order: 0 },
  { id: 'ball', title: '羽毛球', type: 'event', time: '19:30', location: '体育馆', order: 1 },
  { id: 'egg', title: '鸡蛋', type: 'shopping', price: 19.8, order: 2 },
  { id: 'noodle', title: '楼下新开了一家面馆', order: 3 },
  { id: 'tomato', title: '种番茄', type: 'todo', color: 'orange', order: 4 },
  { id: 'seed', title: '育苗', type: 'todo', parentId: 'tomato', order: 0 },
  { id: 'pot', title: '换大盆', type: 'todo', parentId: 'tomato', order: 1 },
  { id: 'soil', title: '营养土', type: 'todo', parentId: 'pot' },
  { id: 'house', title: '看房', type: 'event', time: '13:30', date: day(1), order: 0 },
  { id: 'reply', title: '回消息', type: 'todo', date: day(1), order: 1 },
  { id: 'bill', title: '交水电费', type: 'todo', date: day(-4) },
  { id: 'bike', title: '给自行车打气', type: 'todo', date: day(-9) },
  { id: 'cake', title: '学做提拉米苏', type: 'todo', date: null, order: 0 },
  { id: 'dunhuang', title: '想去的地方：敦煌', date: null, order: 1 },
  { id: 'brake', title: '修后刹', type: 'todo', date: null, col: 1, order: 0 },
  { id: 'album', title: '整理相册', type: 'todo', date: null, col: 2, order: 0 },
  { id: 'export', title: '先导出来', type: 'todo', date: null, col: 2, parentId: 'album' },
].map((p) => ({ ...blank, ...p }));
const START = 'early ticket ball egg noodle tomato ·seed ·pot ··soil';
const filler = (o) =>
  sample({ today: T, ...o })
    .filter((n) => n.date && n.date !== T && n.date !== day(1))
    .map((n) => (n.date < T && (n.type === 'todo' || n.type === 'shopping') ? { ...n, status: 'done' } : n));

const t0 = Date.now();
const tmp = mkdtempSync(join(tmpdir(), 'lifeline-mobile-qa-'));
const dist = join(tmp, 'dist');
const packed = process.env.QA_URL ? null : buildWeb(dist, { demo: true });
const web = await serveWeb(dist);
const HOME = process.env.QA_URL ?? web.url;

const browser = await openBrowser(tmp);
await packed;

/** 开一个手机大小的窗口，先放好示例数据 */
async function phone({ list = [...FIXED, ...filler({ past: 40, next: 30 })], ...opts } = {}) {
  const data = JSON.stringify(Object.fromEntries(list.map((n) => [n.id, n])));
  const m = await openPhone(browser, HOME, { ...opts, before: `if (!localStorage.getItem('${KEY}')) localStorage.setItem('${KEY}', ${JSON.stringify(data)});` });
  const { order } = m;
  return Object.assign(m, {
    /** 今天停回刚打开时的位置 */
    async home() {
      await m.run((t) => { const b = document.querySelector('.tl'); b.scrollTop = document.querySelector(`.day[data-date="${t}"]`).offsetTop - 230; }, T);
      await wait(220);
    },
    order: (date = T) => order(date),
    /** 未定的四栏，从上到下 */
    async loose() {
      const out = [];
      for (const i of [0, 1, 2, 3]) out.push(await order(`u${i}`));
      return out.join(' / ');
    },
    toast: () => m.run(() => document.querySelector('.toast-text')?.textContent ?? null),
    /**
     * 一边做一边每帧记下来。what：名字 → 选择器，记它在哪、多透明；out 里是正在退场的那些（类名、在哪、多透明）。
     * 影子是 React 已经拿掉的，点不到，动完就扔
     */
    async film(what, act, ms = 480) {
      await m.run((what) => {
        window.__film = [];
        const at = (e) => { const r = e.getBoundingClientRect(); return [Math.round(r.x * 10) / 10, Math.round(r.y * 10) / 10, Number(Number(getComputedStyle(e).opacity).toFixed(2))]; };
        const f = () => {
          if (!window.__film) return;
          const o = { out: [...document.querySelectorAll('[data-out], .layer.out > *')].map((e) => [e.className.split(' ')[0], ...at(e)]) };
          for (const [k, s] of Object.entries(what)) { const e = document.querySelector(s); o[k] = e && at(e); }
          window.__film.push(o);
          requestAnimationFrame(f);
        };
        requestAnimationFrame(f);
      }, what);
      await act();
      await wait(ms);
      const t = await m.run(() => { const t = window.__film; window.__film = null; return t; });
      const pick = (k) => t.map((o) => o[k]).filter(Boolean);
      return {
        /** 它停过几个地方：0、1 是没动，2 是一下跳过去，多了才是滑过去 */
        stops: (k) => new Set(pick(k).map((v) => `${v[0]},${v[1]}`)).size,
        fades: (k) => new Set(pick(k).map((v) => v[2])).size,
        gone: (kind) => t.map((o) => o.out.find((e) => e[0] === kind)).filter(Boolean),
        left: t.at(-1).out.map((e) => e[0]),
      };
    },
    /** 顶栏底下第一条，和它在多高：停在原处没有，看这个 */
    first: () =>
      m.run(() => {
        for (const e of document.querySelectorAll(`.tl[data-page="${document.querySelector('.phone').dataset.page}"] [data-flip]`)) {
          const y = e.getBoundingClientRect().top;
          if (y > 130) return [e.dataset.flip, Math.round(y)];
        }
      }),
    /** 存下来的数据 */
    data: (id) => m.run((k, id) => { const all = JSON.parse(localStorage.getItem(k)); return id ? all[id] ?? null : all; }, KEY, id),
    saved: (title) => m.run((k, t) => Object.values(JSON.parse(localStorage.getItem(k))).find((n) => n.title === t) ?? null, KEY, title),
  });
}

// ── 一组一组 ──────────────────────────────────────────

/** 每组用了几秒 */
const spent = [];
const groups = [];
const group = (name, opts, fn) => groups.push({ name, opts, fn });
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

async function go(g) {
  const { name, opts, fn } = g;
  const out = (g.out = []);
  const check = (what, ok, detail) => out.push({ ok: !!ok, text: `${name} · ${what}`, detail });
  const eq = (what, got, want) => check(what, same(got, want), { got, want });
  let m;
  const t = Date.now();
  try {
    m = await phone(opts);
    await fn(m, { check, eq });
    check('没有报错', !m.errors.length, m.errors);
  } catch (e) {
    check('跑完', false, String(e.message ?? e));
  }
  if (shots && m) await m.shot(join(shots, `${name}.png`)).catch(() => {});
  await m?.close().catch(() => {});
  for (const r of out) console.log(`${r.ok ? '✓' : '✗'} ${r.text}${r.ok ? '' : '  ' + JSON.stringify(r.detail)}`);
  spent.push([name, ((Date.now() - t) / 1000).toFixed(1)]);
}

group('看', {}, async (m, { check, eq }) => {
  const pill = await m.find(`.day[data-date="${T}"] .pill`);
  check('打开停在今天', pill.y > 130 && pill.y < 320, pill);
  eq('一天里从上到下的顺序', await m.order(), START);
  eq('顶栏写着现在看到的月份', await m.run(() => document.querySelector('.mon').textContent.trim()), ym(T));
  eq('没有东西伸出屏幕', await m.outside(), []);
  check('顶栏底栏的按钮够大', await m.run(() => [...document.querySelectorAll('.head button, .dock button:not(.off)')].every((b) => b.offsetHeight >= 44 && b.offsetWidth >= 44)));

  // 往回翻：手指一甩一甩地滑，停下来以后往上接更早的，画面不能跳
  await m.run(() => {
    // 一帧一帧记着：屏幕中间是哪天、在多高，最上面接到了哪天
    window.__seen = [];
    const step = () => {
      const el = document.elementFromPoint(120, 420)?.closest('.day');
      const now = { first: document.querySelector('.day').dataset.date, look: el && [el.dataset.date, Math.round(el.getBoundingClientRect().top)] };
      const was = window.__seen[window.__seen.length - 1];
      if (was && was.first !== now.first) window.__joint = [was, now];
      window.__seen = [now];
      requestAnimationFrame(step);
    };
    step();
  });
  for (let i = 0; i < 16 && !(await m.run(() => window.__joint)); i++) await m.swipe(250, 720, i % 2 ? 420 : 60);
  const joint = (await m.run(() => window.__joint)) ?? [{}, {}];
  check('往回翻：更早的接上了', joint[1].first < joint[0].first, joint);
  eq('接上的时候画面没有跳', joint[1].look, joint[0].look);
  // 有时滑一下就接上了，今天还在屏幕里：接着翻，翻到看不见今天为止
  for (let i = 0; i < 4 && (await m.run(() => !!document.querySelector('.dock .back.off'))); i++) await m.swipe(250, 720, 200);
  await m.tap('今天', 1100);
  const back = await m.find(`.day[data-date="${T}"] .pill`);
  check('点「今天」回到今天', Math.abs(back.y - pill.y) < 3, [back.y, pill.y]);
  await m.swipe(250, 720);
  await m.swipe(250, 720, 200);
  await m.tap('今天', 60);
  await m.run(() => { const b = document.querySelector('.tl'); b.scrollTo({ top: b.scrollTop - 40 }); });
  await wait(420);
  const fixed = await m.find(`.day[data-date="${T}"] .pill`);
  check('滑到一半被打断，停下来会自己对准', Math.abs(fixed.y - pill.y) < 3, [fixed.y, pill.y]);
  eq('正看着今天：「今天」按钮收起来，不占地方', await m.run(() => { const r = document.querySelector('.dock .back').getBoundingClientRect(); return [r.width, document.querySelector('.dock .add').getBoundingClientRect().left].map(Math.round); }), [0, 14]);
  check('输入框字小也不会放大整页', await m.run(() => /maximum-scale=1\b/.test(document.querySelector('meta[name=viewport]').content)));
});

group('滑', {}, async (m, { check, eq }) => {
  for (const [name, sel] of [['圆圈', '[data-id="ticket"] .ck'], ['收起箭头', '[data-id="tomato"] .fold'], ['文字', '[data-id="noodle"] .md']]) {
    await m.home();
    // 刚打开、刚跳过去的，等它停稳再量
    await m.stop();
    const r = await m.find(`.tl ${sel}`);
    // 量今天在屏幕上挪了多少：滚动位置会因为往上接日子而变
    const top = async () => (await m.find(`.day[data-date="${T}"]`)).y;
    const was = await top();
    m.x = r.cx;
    m.y = r.cy;
    await m.touch('touchStart', [m.x, m.y]);
    await m.to(m.x, m.y - 170, { n: 8, ms: 80, rest: 160 });
    await m.touch('touchEnd');
    await m.stop();
    const went = was - (await top());
    check(`从${name}上开始滑，一样滑得动`, went > 90 && went < 200, went);
  }
  eq('滑过去的时候什么都没点到', [(await m.data('ticket')).status, (await m.data('tomato')).collapsed, await m.editing()], ['todo', false, false]);

  /** 屏幕中间随便一张卡片 */
  const mid = () => m.run(() => { for (let y = 380; y < 640; y += 6) { const c = document.elementFromPoint(100, y)?.closest('.tl .card'); if (c) return [100, y]; } });
  await m.fling(640, 300);
  await wait(60);
  const a = await m.scroll();
  await wait(50);
  const b = await m.scroll();
  await m.tapAt(...(await mid()), 60);
  const c = await m.scroll();
  await wait(260);
  check('甩出去以后还在滑', b > a, [a, b]);
  eq('按一下就停住，不会点进去改', [Math.abs((await m.scroll()) - c) < 2, await m.editing()], [true, false]);
  await m.home();
  await m.swipe(250, 720);
  await m.swipe(250, 720, 200);
  await m.tap('今天', 90);
  await m.tapAt(...(await mid()), 500);
  eq('自己滑着的时候按一下，也不会点进去改', await m.editing(), false);

  await m.fling(640, 400);
  await m.stop();
  const [x, y] = await mid();
  await m.touch('touchStart', [x, y]);
  await wait(560);
  check('停下来马上按住：抓得起来', await m.run(() => !!document.querySelector('.tl .card.held, .menu:not(.out)')));
  await m.touch('touchCancel');
  await m.tapAt(370, 130, 300);

  await m.home();
  const gap = [await m.card('ball'), await m.card('egg')];
  await m.tapAt(gap[0].x + 70, (gap[0].bottom + gap[1].y) / 2 + 1.5, 420);
  eq('点在两张之间的缝里，算近的那张', await m.run(() => document.activeElement.dataset.editor), 'egg');
  await m.tap('.keybar .ok', 380);

  const count = async () => Object.keys(await m.data()).length;
  const n = await count();
  const add = await m.find('.dock .add');
  [m.x, m.y] = [add.x + 50, add.cy];
  await m.touch('touchStart', [m.x, m.y]);
  await m.to(m.x, m.y - 320, { n: 7, ms: 90, rest: 60 });
  eq('从底栏一下滑上来：不会拖出新的一条', await m.run(() => !!document.querySelector('.ghost, .slot')), false);
  await m.drop(420);
  eq('也不会新建', [await count(), await m.editing()], [n, false]);
  await m.touch('touchStart', [add.x + 50, add.cy]);
  await m.until(() => !!document.querySelector('.dock .add.held'));
  await m.drop(520);
  eq('按得久了一点再松手，还是点了一下', await m.editing(), true);
  await m.tap('.keybar .ok', 380);
});

group('远近和月历', {}, async (m, { check, eq }) => {
  await m.pinch(300, 215);
  eq('捏一下只剩标题', await m.run(() => document.querySelector('.tl').dataset.level), 'titles');
  await m.pinch(300, 215);
  eq('再捏一天一条', await m.run(() => [document.querySelector('.tl').dataset.level, document.querySelectorAll('.day .row').length]), ['days', 0]);
  check('一天一条也还停在今天附近', await m.run((t) => { const r = document.querySelector(`.day[data-date="${t}"]`).getBoundingClientRect(); return r.top > 60 && r.bottom < 800; }, T));
  await m.pinch(100, 170);
  eq('张开回到整张卡片', await m.run(() => document.querySelector('.tl').dataset.level), 'full');

  await m.tap('.mon', 320);
  const now = () => m.run(() => document.querySelector('.month-head span').innerText);
  const month = await now();
  const cells = await m.find('.cells');
  [m.x, m.y] = [cells.cx + 60, cells.cy];
  await m.touch('touchStart', [m.x, m.y]);
  await m.to(m.x - 40, m.y, { rest: 160 });
  check('月历跟着手指走', await m.run((x) => document.querySelector('.cells').getBoundingClientRect().x < x - 15, cells.x));
  await m.drop(320);
  eq('只划了一点：弹回来', [await now(), Math.round((await m.find('.cells')).x)], [month, Math.round(cells.x)]);
  [m.x, m.y] = [cells.cx + 60, cells.cy];
  await m.touch('touchStart', [m.x, m.y]);
  await m.to(m.x - 120, m.y, { rest: 160 });
  await m.drop(320);
  check('划得够远：下个月', (await now()) !== month, await now());
  [m.x, m.y] = [cells.cx - 40, cells.cy];
  await m.touch('touchStart', [m.x, m.y]);
  await m.to(m.x + 44, m.y, { n: 4, ms: 50, rest: 0 });
  await m.drop(320);
  eq('轻轻一甩：又回来', await now(), month);
  await m.tap('下个月', 280);
  await m.tap('下个月', 280);
  const to = await m.run(() => { const c = [...document.querySelectorAll('.cell:not(.out):not(.has)')][10]; return c.getAttribute('aria-label'); });
  await m.tap(`[aria-label="${to}"]`, 1000);
  check('月历跳到没有事的一天', await m.run((d) => { const e = document.querySelector(`.day[data-date="${d}"]`); return e?.innerText.includes('这天还没有事') && e.getBoundingClientRect().top < 400; }, to), to);
  check('底栏变成记在那天', (await m.run(() => document.querySelector('.dock .add').innerText)).includes(md(to)));
  await m.tap('.mon', 320);
  eq('顶上写的、月历里亮着的都是那天', await m.run(() => [document.querySelector('.mon').textContent.trim(), document.querySelector('.cell.on')?.getAttribute('aria-label')]), [ym(to), to]);
});

group('总览', {}, async (m, { check, eq }) => {
  const btn = '.head [aria-label="总览"]';
  const level = () => m.run(() => document.querySelector('.tl').dataset.level);
  await m.run(() => (document.querySelector('.tl').scrollTop += 260));
  await wait(400);
  const was = await m.first();
  await m.tap(btn, 60);
  check('卡片收进那一天，是动着过去的', await m.run(() => document.querySelectorAll('.zoom > .card').length > 2 && document.getAnimations().some((a) => a.id === 'zoom')));
  await wait(700);
  eq('一天一行，按钮亮着，影子都收干净了', await m.run((s) => [document.querySelector('.tl').dataset.level, document.querySelectorAll('.tl .card').length, document.querySelector(s).getAttribute('aria-pressed'), document.querySelectorAll('.zoom').length], btn), ['days', 0, 'true', 0]);
  check('按月分段', await m.run(() => [...document.querySelectorAll('.month-name')].every((e) => / 月$/.test(e.textContent)) && document.querySelectorAll('.month-name').length >= 1));
  await m.tap(btn, 760);
  eq('没动过：再点一下原样回去', [await level(), ...(await m.first())], ['full', ...was]);

  await m.tap(btn, 900);
  const d = await m.run(() => [...document.querySelectorAll('.day.line')].find((e) => e.getBoundingClientRect().top > 420).dataset.date);
  await m.tap(`.day[data-date="${d}"] .line-in`, 760);
  const top = await m.run((d) => document.querySelector(`.day[data-date="${d}"]`).getBoundingClientRect().top, d);
  check('点一天就展开到那天', (await level()) === 'full' && top > 110 && top < 320, [await level(), top]);

  await m.tap('.dock .add', 480);
  await m.type('试：写到一半');
  await m.tap(btn, 760);
  eq('写到一半去点总览：先存好', [(await m.saved('试：写到一半'))?.date, await level(), await m.editing()], [d, 'days', false]);
  for (let i = 0; i < 3; i++) await m.tap(btn, 40);
  await wait(760);
  eq('连着点几下也不乱', [await level(), await m.run(() => document.querySelectorAll('.zoom').length)], ['full', 0]);
});

group('写', {}, async (m, { check, eq }) => {
  const bar = () => m.find('.keybar');
  await m.tap('.tl [data-id="noodle"] .card', 520);
  eq('点一下就在原地改', await m.run(() => [document.activeElement.dataset.editor, document.activeElement.value]), ['noodle', '楼下新开了一家面馆']);
  const b = await bar();
  check('工具条贴在键盘上', Math.abs(b.bottom - (852 - 382)) < 1, b.bottom);
  check('正在写的在工具条上面', (await m.card('noodle')).bottom <= b.y - 6, [(await m.card('noodle')).bottom, b.y]);
  await m.type('，汤很好喝');
  await m.tap('下一条', 380);
  await m.type('记得带现金');
  const cash = async () => (await m.saved('记得带现金'))?.id;
  await m.swipe(300, 200, 200);
  eq('键盘开着也能滑，还在写这一条', await m.run(() => document.activeElement.value), '记得带现金');
  await m.tap('.tl [data-id="tomato"] .card', 420);
  eq('点另一张：上一张存好，直接改这张', [await m.run(() => document.activeElement.dataset.editor), !!(await cash())], ['tomato', true]);
  eq('键盘没有收起又弹出', await m.run(() => window.__dips), 0);
  const id = await cash();
  eq('下一条接在下面', await m.order(), `early ticket ball egg noodle ${id} tomato ·seed ·pot ··soil`);
  eq('沿用上一条的类型', (await m.data(id)).type, 'text');
  await m.tap('子项', 380);
  await m.type('试：搭架子');
  await m.tap('下一条', 380);
  await m.type('试：浇水');
  check('连着写，一直在工具条上面', (await m.find('.card.edit')).bottom <= (await bar()).y - 6);
  await m.tap('缩进成上一条的子项', 340);
  await m.tap('.keybar .ok', 420);
  const [frame, water] = [await m.saved('试：搭架子'), await m.saved('试：浇水')];
  eq('子项、缩进', [frame.parentId, water.parentId], ['tomato', frame.id]);
  eq('子项沿用颜色', water.color, 'orange');
  await m.tap(`.tl [data-id="${water.id}"] .card`, 480);
  await m.tap('升一级', 340);
  await m.type('一次');
  await m.key('Enter');
  await wait(300);
  eq('升一级；回车就是保存', [(await m.saved('试：浇水一次'))?.parentId, await m.editing()], ['tomato', false]);
  await m.home();
  await m.tap('.tl [data-id="noodle"] .card', 480);
  await m.tap('换行', 100);
  await m.type('人均三十');
  await m.tap('.keybar .ok', 380);
  eq('文字里有「换行」', (await m.data('noodle')).title, '楼下新开了一家面馆，汤很好喝\n人均三十');
});

/** 今天空着，前后隔得很远：一屏里露着三个月 */
const SPARSE = [
  { id: 'lamp', title: '修台灯', type: 'todo', status: 'done', date: day(-40) },
  { id: 'move', title: '搬家', type: 'todo', date: day(40) },
  { id: 'van', title: '订搬家的车', type: 'todo', date: day(40), parentId: 'move' },
].map((p) => ({ ...blank, ...p }));

group('苹果键盘', { apple: true, width: 402, height: 874, insets: [62, 34], keyboard: 423, list: SPARSE }, async (m, { check, eq }) => {
  const mon = () => m.run(() => document.querySelector('.mon').textContent.trim());
  const wide = () => m.run(() => [...document.querySelectorAll('.keybar button')].map((b) => Math.round(b.getBoundingClientRect().width)));
  /** 点系统那一条上的 ✓：输入框失去焦点，键盘收起 */
  const tick = async () => {
    await m.run(() => document.activeElement.blur());
    await wait(420);
  };
  eq('今天空着，顶上也写今天的月份', await mon(), ym(T));
  await m.tap('.dock .add', 520);
  eq('在今天写，还是这个月', await mon(), ym(T));
  const w = await wide();
  check('系统有 ✓，我们不再放「完成」；按钮匀开、够大', !(await m.run(() => document.querySelector('.keybar .ok'))) && w.length === 8 && Math.min(...w) >= 44 && Math.max(...w) - Math.min(...w) <= 1, w);
  check('选中的类型是点缀色', await m.run(() => { const i = document.body.appendChild(document.createElement('i')); i.style.color = 'var(--accent)'; const c = getComputedStyle(i).color; i.remove(); return getComputedStyle(document.querySelector('.kinds .on')).color === c; }));
  await m.type('试：买灯泡');
  check('写了字也够大', Math.min(...(await wide())) >= 44, await wide());
  await tick();
  eq('点系统的 ✓ 就存好', [(await m.saved('试：买灯泡'))?.date, await m.editing(), await mon()], [T, false, ym(T)]);
  await m.tap('.tl [data-id="move"] .card', 520);
  eq('写别的月份的，顶上跟着变', await mon(), ym(day(40)));
  await tick();
  eq('写完变回来', await mon(), ym(T));
});

group('备注', {}, async (m, { check, eq }) => {
  await m.tap('.tl [data-id="egg"] .card', 480);
  await m.tap('.keybar [aria-label="备注"]', 200);
  await m.type('要土鸡蛋');
  await m.key('Enter', 8);
  await m.type('一打就够');
  check('写备注时还在工具条上面', (await m.find('.card.edit')).bottom <= (await m.find('.keybar')).y - 6);
  await m.key('Enter');
  await wait(300);
  let n = await m.data('egg');
  eq('购物也能写备注：另存一栏，标题不变', [n.title, n.note, await m.editing()], ['鸡蛋', '要土鸡蛋\n一打就够', false]);
  check('卡片上看得到', await m.run(() => { const t = document.querySelector('.tl [data-id="egg"] .card').innerText; return t.includes('要土鸡蛋') && t.includes('一打就够'); }));
  await m.tap('.tl [data-id="egg"] .note', 480);
  eq('点备注那几行就接着写备注', await m.run(() => document.activeElement.value), '要土鸡蛋\n一打就够');
  await m.tap('.keybar .ok', 380);
  // 四种类型的属性里都有
  for (const id of ['noodle', 'ticket', 'ball', 'egg']) {
    await m.home();
    await m.attrs(id);
    check(`${id} 的属性里有备注`, await m.run(() => !!document.querySelector('.sheet textarea[aria-label="备注"]')));
    await m.tap('.sheet .ok', 420);
  }
});

group('认得的写法', {}, async (m, { check, eq }) => {
  const year = Number(T.slice(0, 4)) + 1;
  const put = async (sel, text) => {
    await m.tap(sel, 380);
    await m.type(text);
    await m.key('Enter');
    await wait(200);
  };
  await m.attrs('ticket');
  await put('[aria-label="打字写时刻"]', '10am');
  const a = (await m.data('ticket')).time;
  await m.tap('去掉时刻', 200);
  await put('[aria-label="打字写时刻"]', '8.30pm');
  eq('时刻认 10am、8.30pm', [a, (await m.data('ticket')).time], ['10:00', '20:30']);
  await m.tap('.sheet [aria-label="选日期"]', 380);
  await put('[aria-label="打字写日期"]', `${String(year).slice(2)}/01/12`);
  eq('日期认 27/01/12 这种', (await m.data('ticket')).date, `${year}-01-12`);
});

group('记一条', {}, async (m, { check, eq }) => {
  const count = async () => Object.keys(await m.data()).length;
  const n = await count();
  await m.tap('.dock .add', 520);
  check('还没写字时先选类型', await m.run(() => document.querySelectorAll('.kinds button').length === 4));
  await m.tap('日程', 120);
  await m.tap('.keybar .ok', 380);
  eq('什么都没写：不留空白节点', await count(), n);
  await m.tap('.dock .add', 520);
  await m.tap('日程', 120);
  await m.type('试：看牙');
  await m.tap('.keybar .ok', 380);
  const tooth = await m.saved('试：看牙');
  eq('「记在今天」排在最后', [tooth.date, tooth.type, (await m.order()).split(' ').pop()], [T, 'event', tooth.id]);

  await m.home();
  await m.tap('.tl [data-id="egg"] .card', 480);
  await m.type('一打');
  await m.tap('属性', 480);
  await m.tap('.sheet .dots button:nth-child(4)', 160);
  await m.tap('.sheet .ok', 420);
  eq('边写边填属性', [(await m.data('egg')).title, !!(await m.data('egg')).color], ['鸡蛋一打', true]);
  await m.undo();
  eq('撤销一次，正文和属性一起回去', [(await m.data('egg')).title, (await m.data('egg')).color], ['鸡蛋', null]);
});

group('拖', {}, async (m, { check, eq }) => {
  await m.hold('ticket');
  await m.drop();
  check('按住，松手出菜单', await m.menu());
  eq('没有点进去改', await m.editing(), false);
  await m.tapAt(370, 130, 300);
  eq('点空白处关掉', await m.run(() => !!document.querySelector('.menu')), false);
  await m.hold('ticket');
  await wait(320);
  check('按着不动：不用松手，菜单自己出来', await m.menu());
  await m.to(m.x + 5, m.y + 5, { n: 3, ms: 60, rest: 80 });
  eq('手指抖一下不算拖', [await m.menu(), await m.run(() => !!document.querySelector('.ghost'))], [true, false]);
  await m.drop();
  eq('松手以后菜单还在，也没有点进去改', [await m.menu(), await m.editing()], [true, false]);
  await m.tapAt(370, 130, 300);

  await m.hold('egg');
  await wait(320);
  await m.to(m.x, (await m.card('ticket')).y - 3);
  eq('菜单出来以后接着拖：菜单收起，变成拖', [await m.menu(), await m.run(() => !!document.querySelector('.ghost') && !!document.querySelector('.slot'))], [false, true]);
  await m.drop();
  eq('放得下', await m.order(), 'early egg ticket ball noodle tomato ·seed ·pot ··soil');
  await m.tap('撤销', 380);

  await m.hold('noodle');
  await m.to(m.x + 18, (await m.card('ball')).y - 3);
  check('让出位置，有预览的小节点', await m.run(() => !!document.querySelector('.slot .mini')));
  check('影子浮在手指上面', await m.run((y) => document.querySelector('.ghost .card').getBoundingClientRect().bottom < y, m.y));
  const g = await m.run(() => { const r = document.querySelector('.ghost .card').getBoundingClientRect(); return [r.x, r.y].map(Math.round); });
  // 一开始落就量：等松手再去问，电脑忙的时候它已经落了一截
  await m.run(() => {
    new MutationObserver((_, me) => {
      const r = document.querySelector('.landing .card')?.getBoundingClientRect();
      if (r) (window.__land = [r.x, r.y].map(Math.round)), me.disconnect();
    }).observe(document.querySelector('.tl'), { subtree: true, attributes: true, attributeFilter: ['class'] });
  });
  await m.touch('touchEnd');
  const l = await m.until(() => window.__land);
  check('从影子那里落回去', l && Math.hypot(l[0] - g[0], l[1] - g[1]) < 12, [g, l]);
  await wait(380);
  eq('换位置；竖着拖时偏一点不算缩进', await m.order(), 'early ticket noodle ball egg tomato ·seed ·pot ··soil');

  await m.hold('ball');
  await m.to(m.x, m.y - 140, { rest: 120 });
  await m.to(m.x, m.y + 140);
  await m.drop();
  eq('拖一圈放回原处：什么都不改', [await m.order(), (await m.run(() => document.querySelector('.toast')?.innerText ?? '')).split('\n')[0]], ['early ticket noodle ball egg tomato ·seed ·pot ··soil', '已移动']);

  await m.hold('noodle');
  const tray = await m.find('.dock .tray');
  await m.to(tray.x + 30, tray.y + 25);
  check('拖到未定上：亮起来', await m.run(() => document.querySelector('.tray').classList.contains('over')));
  await m.drop();
  eq('放进未定', (await m.data('noodle')).date, null);
});

group('拖成子项', {}, async (m, { check, eq }) => {
  await m.hold('egg');
  await m.to(m.x + 32, m.y + 1);
  await m.drop();
  eq('往右挪一点：成了上一条的子项', await m.order(), 'early ticket ball ·egg noodle tomato ·seed ·pot ··soil');
  await m.hold('egg');
  await m.to(m.x - 32, m.y + 1);
  await m.drop();
  eq('往左挪一点：又单独一条', await m.order(), START);

  await m.hold('ticket');
  const ball = await m.card('ball');
  await m.to(m.x, ball.y + ball.h / 2, { rest: 90 });
  eq('只是路过一张卡片：不算', await m.run(() => !!document.querySelector('.slot')), false);
  await wait(260);
  check('停在卡片中间：预览放进子项', await m.run(() => document.querySelector('.slot')?.style.getPropertyValue('--d') === '1'));
  await m.drop();
  eq('放进子项', await m.order(), 'early ball ·ticket egg noodle tomato ·seed ·pot ··soil');
  await m.tap('撤销', 380);
  eq('提示条上点撤销', await m.order(), START);
});

group('拖远一点', {}, async (m, { check, eq }) => {
  await m.run(() => (document.querySelector('.tl').scrollTop += 330));
  await wait(200);
  await m.hold('tomato');
  const reply = await m.card('reply');
  await m.to(m.x, reply.bottom + 3);
  check('影子上写着带了几个子项', await m.run(() => document.querySelector('.ghost .more')?.textContent === '+3'));
  await m.drop();
  eq('连子项一起挪到明天', [await m.order(), (await m.order(day(1))).startsWith('house reply tomato ·seed ·pot ··soil'), (await m.data('soil')).date], ['early ticket ball egg noodle', true, day(1)]);

  await m.home();
  await m.hold('ticket');
  const s0 = await m.scroll();
  await m.to(m.x, 760, { rest: 800 });
  const s1 = await m.scroll();
  check('拖到底边：自动往后滚', s1 - s0 > 250, s1 - s0);
  await m.touch('touchCancel');
  await wait(380);
  eq('中途被打断：什么都不改', [(await m.data('ticket')).date, await m.run(() => !!document.querySelector('.ghost'))], [T, false]);

  await m.home();
  const add = await m.find('.dock .add');
  m.x = add.x + 40;
  m.y = add.cy;
  await m.touch('touchStart', [m.x, m.y]);
  await m.until(() => !!document.querySelector('.dock .add.held'));
  await m.to(150, (await m.card('egg')).y - 3);
  eq('按住「＋」拖出来：预览在那里', await m.run(() => document.querySelector('.slot .mini')?.textContent), '新的一条');
  await m.drop(480);
  await m.type('插在这里');
  await m.tap('.keybar .ok', 400);
  const n = await m.saved('插在这里');
  eq('拖到哪就写在哪', await m.order(), `early ticket ball ${n?.id} egg noodle`);
});

group('属性', {}, async (m, { check, eq }) => {
  await m.attrs('ticket');
  eq('从菜单打开属性', await m.sheet(), '属性');
  const card = await m.card('ticket');
  const sheet = await m.find('.sheet');
  check('那张卡片露在面板上面', card.y > 105 && card.bottom <= sheet.y, [card.y, card.bottom, sheet.y]);
  await m.tap('.sheet .seg.slim button:nth-of-type(3)', 120);
  await m.tap('.sheet .dots button:nth-child(1)', 120);
  await m.tap('明天', 200);
  let n = await m.data('ticket');
  eq('优先级、颜色、日期', [n.priority, !!n.color, n.date], [2, true, day(1)]);
  await m.run(() => { const el = document.querySelector('.pick input[type=time]'); el.focus(); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; for (const v of ['08:00', '08:30', '09:15']) { set.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })); } el.blur(); });
  eq('时刻', (await m.data('ticket')).time, '09:15');
  await m.tap('.sheet .ok', 420);
  await m.undo();
  eq('转了三下时刻，撤销一次就回去', (await m.data('ticket')).time, null);
});

group('属性里打字', {}, async (m, { check, eq }) => {
  await m.attrs('ticket');
  await m.run(() => { const el = document.querySelector('.pick select'); el.value = 'daily'; el.dispatchEvent(new Event('change', { bubbles: true })); });
  await wait(80);
  check('重复', !!(await m.data('ticket')).repeat);
  await m.run(() => (document.querySelector('.sheet-body').scrollTop = 999));
  await m.tap('[placeholder="再加一个"]', 420);
  check('填标签时那一行露在键盘上面', (await m.find('.chips.scroll')).bottom <= 852 - 382);
  await m.tap('.chips.scroll .chip', 200);
  eq('点一下建议就加上', (await m.data('ticket')).tags.length, 2);
  await m.type('路上');
  await m.tap('.sheet .ok', 480);
  eq('正在填的时候点「完成」：一次就关，填的也存了', [await m.sheet(), (await m.data('ticket')).tags.includes('路上')], [null, true]);

  await m.home();
  await m.attrs('egg');
  await m.tap('[placeholder="1"]', 380);
  await m.type('3');
  await m.tap('.sheet .seg button:nth-of-type(1)', 420);
  eq('填着数字去点别的：两样都算', [(await m.data('egg')).qty, (await m.data('egg')).type], [3, 'text']);
  await m.tap('.title-in', 420);
  await m.tap('换行', 100);
  await m.type('要土鸡蛋');
  await m.key('Enter');
  await wait(260);
  eq('正文里换行、回车保存', (await m.data('egg')).title, '鸡蛋\n要土鸡蛋');
  const head = await m.find('.sheet h2');
  m.x = 190;
  m.y = head.cy;
  await m.touch('touchStart', [m.x, m.y]);
  await m.to(190, m.y + 170, { rest: 0 });
  await m.drop(420);
  eq('往下一拉就关', await m.sheet(), null);

  await m.attrs('noodle');
  await m.run(() => (document.querySelector('.sheet-body').scrollTop = 999));
  await m.tap('.sheet .danger', 460);
  eq('删除', await m.data('noodle'), null);
  await m.tap('撤销', 300);
  eq('撤销删除', (await m.data('noodle'))?.title, '楼下新开了一家面馆');
});

group('列表和搜索', {}, async (m, { check, eq }) => {
  eq('顶栏写着逾期几件', await m.run(() => document.querySelector('.od em').textContent), '2');
  await m.tap('.od', 460);
  await m.tap('.lis .chip', 420);
  eq('改到今天', [(await m.data('bill')).date, await m.run(() => document.querySelectorAll('.lis .li').length)], [T, 1]);
  await m.tap('.li-main', 1100);
  eq('点一条就过去看它', await m.sheet(), null);
  const bike = await m.card('bike');
  check('滑到它那里', bike.y > 110 && bike.y < 600, bike.y);

  await m.tap('.od', 460);
  await m.tapAt(200, 90, 420);
  eq('点上面空白处关掉', await m.sheet(), null);

  await m.tap('搜索', 300);
  eq('一打开就能打字', await m.run(() => document.activeElement.getAttribute('aria-label')), '搜索');
  await m.type('miantiao');
  eq('没有的写着没找到', await m.run(() => document.querySelector('.find .none')?.textContent.includes('没有找到')), true);
  await m.tap('清空', 100);
  await m.type('mianguan');
  await wait(150);
  eq('打拼音搜得到', await m.run(() => document.querySelector('.hit-t')?.textContent), '楼下新开了一家面馆');
  await m.tap('.hit', 1100);
  const hit = await m.card('noodle');
  check('点结果滑过去', hit.y > 110 && hit.y < 700, hit.y);
  // 填过的都搜得到
  const found = [];
  await m.tap('搜索', 300);
  for (const q of ['19:30', '7:30pm', '19.8', '体育馆', '过阵子']) {
    await m.tap('清空', 60).catch(() => {});
    await m.type(q);
    await wait(140);
    found.push(await m.run(() => document.querySelector('.hit-t')?.textContent ?? null));
  }
  eq('按时刻、价格、地点、未定的哪一栏都搜得到', found, ['羽毛球', '羽毛球', '鸡蛋', '羽毛球', '整理相册']);
  await m.tap('.hit', 900);
  eq('结果在未定里：翻到那一页', [await m.page(), (await m.card('album')).y > 110], ['undated', true]);
});

// 安卓的浏览器把往旁边划当成后退：自测的窗口前面有一张空白页，真退了就什么都没了
group('横着划', {}, async (m, { eq }) => {
  const across = async (y) => {
    for (const [a, b] of [[50, 350], [350, 50]]) {
      await m.touch('touchStart', [a, y]);
      for (let k = 1; k < 10; k++) {
        await m.touch('touchMove', [a + ((b - a) * k) / 9, y]);
        await wait(9);
      }
      // 停住再松手，不然惯性会吃掉下面那一下点
      await wait(90);
      await m.touch('touchEnd');
      await wait(420);
      if (!(await m.run(() => !!document.querySelector('.phone')))) return '没了';
    }
    return '还在';
  };
  await m.tap('搜索', 400);
  eq('搜索的结果上', await across(420), '还在');
  await m.tap('取消', 420);
  await m.attrs('ball');
  const chips = await m.find('.sheet .chips');
  eq('属性里那排按钮上', await across(chips.cy), '还在');
  await m.tapAt(200, 74, 420);
  await m.tap('设置', 420);
  const body = await m.find('.sheet-body');
  eq('设置里', await across(body.y + body.h * 0.7), '还在');
});

const LOOSE = 'cake dunhuang / brake / album ·export / ';
group('未定那一页', {}, async (m, { check, eq }) => {
  eq('角上写着有几件', await m.run(() => document.querySelector('.dock .tray').innerText.trim()), '5');
  await m.tap('.dock .tray', 520);
  eq('四栏都在，各在各的栏里', [await m.page(), await m.run(() => [...document.querySelectorAll('.pill.when')].map((e) => e.textContent.trim()).join(' ')), await m.loose()], ['undated', '没想好 最近 过阵子 以后', LOOSE]);
  await m.tap('记在「最近」', 480);
  await m.type('试：约牙医');
  await m.tap('下一条', 320);
  await m.type('试：带医保卡');
  await m.tap('缩进成上一条的子项', 280);
  await m.tap('.keybar .ok', 420);
  const [a, b] = [await m.saved('试：约牙医'), await m.saved('试：带医保卡')];
  eq('点栏名就在这一栏接着记，缩进也行', [await m.loose(), a.date, b.parentId === a.id], [`cake dunhuang / brake ${a.id} ·${b.id} / album ·export / `, null, true]);
  await m.tap('.dock .add', 480);
  await m.type('试：先记下来');
  await m.tap('.keybar .ok', 420);
  const c = await m.saved('试：先记下来');
  eq('「记在未定」放在没想好', (await m.loose()).split(' / ')[0], `cake dunhuang ${c.id}`);

  await m.run(() => (document.querySelector('.tl[data-page="undated"]').scrollTop = 0));
  await wait(200);
  await m.hold('cake');
  await m.above('brake', 400);
  await m.drop(480);
  eq('拖到别的栏', [(await m.loose()).split(' / ')[1].startsWith('cake brake'), await m.toast()], [true, '已放到「最近」']);
  await m.hold('dunhuang');
  await wait(320);
  await m.drop(300);
  await m.tap('.menu .seg button:nth-of-type(4)', 480);
  eq('菜单里换栏', [(await m.loose()).split(' / ')[3], await m.toast()], ['dunhuang', '已放到「以后」']);
  await m.attrs('cake');
  await m.tap('明天', 200);
  await m.tap('.sheet .ok', 480);
  eq('属性里排了日子：说一声去了哪', [(await m.data('cake')).date, await m.toast(), (await m.loose()).includes('cake')], [day(1), `已排到 ${md(day(1))} 周${'日一二三四五六'[new Date(`${day(1)}T12:00`).getDay()]}`, false]);
  await m.hold('brake');
  const tray = await m.find('.dock .tray');
  await m.to(tray.cx, tray.cy, { rest: 120 });
  await m.drop(480);
  eq('拖到角上：放到今天', [(await m.data('brake')).date, await m.page()], [T, 'undated']);
  await m.tap('撤销', 420);
  eq('撤销就回到原来的栏', [(await m.data('brake')).date, (await m.data('brake')).col], [null, 1]);
  await m.tap('.head .mon', 520);
  eq('点「‹ 未定」回到时间轴', await m.page(), 'time');
});

group('翻页', {}, async (m, { check, eq }) => {
  const pull = async (from, to, o = {}) => {
    [m.x, m.y] = [from, 420];
    await m.touch('touchStart', [m.x, m.y]);
    await m.to(to, 424, { rest: 120, ...o });
  };
  const was = await m.first();
  await pull(330, 260);
  check('手指横着拉：那一页跟着出来', await m.run(() => { const r = document.querySelector('.tl[data-page="undated"]').getBoundingClientRect(); return r.x > 250 && r.x < innerWidth; }));
  await m.drop(480);
  eq('没拉够：弹回来', [await m.page(), await m.run(() => document.querySelectorAll('.tl').length)], ['time', 1]);
  await pull(330, 150);
  await m.drop(480);
  eq('拉过去：到未定', await m.page(), 'undated');
  await pull(60, 120, { n: 4, ms: 40, rest: 0 });
  await m.drop(480);
  eq('往回一划：回到时间轴，还停在原处', [await m.page(), ...(await m.first())], ['time', ...was]);

  // 拖着一条停在角上：翻过去接着挑地方
  await m.hold('ticket');
  const tray = await m.find('.dock .tray');
  await m.to(tray.cx, tray.cy, { rest: 1100 });
  eq('拖着停在角上：翻到未定', await m.page(), 'undated');
  await m.to(200, (await m.card('brake')).y - 3, { rest: 400 });
  await m.drop(640);
  eq('接着放到想放的那一栏', [(await m.loose()).split(' / ')[1], (await m.data('ticket')).date], ['ticket brake', null]);
  await m.hold('ticket');
  const back = await m.find('.dock .tray');
  await m.to(back.cx, back.cy, { rest: 1100 });
  await m.to(200, 330, { rest: 200 });
  await m.to(200, (await m.card('egg')).y - 3, { rest: 400 });
  await m.drop(640);
  eq('从未定拖回时间轴的某一处', [await m.page(), await m.order(), (await m.data('ticket')).date], ['time', 'early ball ticket egg noodle tomato ·seed ·pot ··soil', T]);
});

group('重复和勾选', { list: [...FIXED.map((n) => (n.id === 'tomato' ? { ...n, repeat: { freq: 'daily', interval: 1, anchor: T } } : n)), ...filler({ past: 6, next: 6 })] }, async (m, { check, eq }) => {
  await m.tap('.tl [data-id="ticket"] .ck', 380);
  eq('点圆圈就勾上', (await m.data('ticket')).status, 'done');
  const ck = await m.find('.tl [data-id="ticket"] .ck');
  eq('勾还是圆的', [ck.w, ck.h].map(Math.round), [18, 18]);
  check('点的地方够大', await m.run(() => ['.ck', '.fold'].every((s) => { const e = document.querySelector(`.tl [data-id="tomato"] ${s}`); const r = e.getBoundingClientRect(); const c = getComputedStyle(e, '::after'); return r.width - parseFloat(c.left) - parseFloat(c.right) >= 44 && r.height - parseFloat(c.top) - parseFloat(c.bottom) >= 44; })));
  eq('点的是系统的开关（iPhone 会轻轻震一下）', await m.run(() => document.querySelector('#tick').checked), true);
  await m.tap('.tl [data-id="tomato"] .fold', 360);
  eq('收起子项', await m.order(), 'early ticket ball egg noodle tomato');
  await m.tap('.tl [data-id="tomato"] .fold', 360);
  await m.tap('.tl [data-id="tomato"] .ck', 420);
  check('重复的带着没做完的子项：问一句', await m.run(() => document.querySelector('.dialog')?.innerText.includes('下一次要带上子项吗')));
  await m.tap('带上子项', 420);
  const next = Object.values(await m.data()).filter((n) => n.date === day(1) && n.title === '种番茄');
  eq('生成了明天的，带着子项', [next.length, Object.values(await m.data()).filter((n) => n.date === day(1) && n.title === '育苗').length], [1, 1]);
});

// ── 进出都看得见：删掉的淡出，留下的滑过去，点进一页是推过来 ──

group('进场退场', { list: [...FIXED, { ...blank, id: 'water', title: '浇花', type: 'todo', order: 9, repeat: { freq: 'daily', interval: 1, anchor: T } }, { ...blank, id: 'yard', title: '阳台', type: 'todo', parentId: 'water' }, ...filler({ past: 6, next: 6 })] }, async (m, { check, eq }) => {
  const row = (id) => `.tl [data-flip="n:${id}"]`;
  await m.hold('ball');
  await m.drop(320);
  let f = await m.film({ egg: row('egg') }, () => m.tap('删除', 0), 620);
  let gone = f.gone('row');
  check('删掉的在原处淡掉，下面的滑上来', gone.length > 3 && gone.at(-1)[3] < 0.4 && f.stops('egg') > 4, [gone.length, gone.at(-1), f.stops('egg')]);
  eq('淡完不留影子', [f.left, await m.run(() => document.querySelectorAll('.ghosts').length)], [[], 0]);
  f = await m.film({ egg: row('egg'), ball: row('ball') }, () => m.tap('.toast button', 0), 520);
  check('撤销：回来的淡进来，下面的让开', f.stops('egg') > 4 && f.fades('ball') > 3, [f.stops('egg'), f.fades('ball')]);

  const home = (await m.find(row('tomato'))).y;
  const kid = (await m.find(row('pot'))).y;
  f = await m.film({}, () => m.tap('.tl [data-id="tomato"] .fold', 0));
  gone = f.gone('row');
  check('收起子项：往父节点那边收', gone.length > 3 && gone.at(-1)[2] < gone[0][2] - 8 && gone.at(-1)[3] < 0.4, [home, kid, gone[0], gone.at(-1)]);
  f = await m.film({ pot: row('pot') }, () => m.tap('.tl [data-id="tomato"] .fold', 0));
  check('展开：从父节点里出来', f.stops('pot') > 4 && f.fades('pot') > 3, [f.stops('pot'), f.fades('pot')]);
  eq('也不留影子', f.left, []);

  await m.tap('.tl [data-id="water"] .ck', 420);
  f = await m.film({}, () => m.tap('.dialog button', 0));
  check('问的那一层淡掉', ['dialog', 'veil'].every((k) => f.gone(k).length > 3 && f.gone(k).at(-1)[3] < 0.5), ['dialog', 'veil'].map((k) => f.gone(k).map((e) => e[3])));
  eq('淡完就没了，底下点得到', [f.left, await m.run(() => document.querySelectorAll('.layer').length)], [[], 0]);
});

group('设置的几页', {}, async (m, { check, eq }) => {
  await m.tap('设置', 420);
  const top = async () => (await m.find('.sheet')).y;
  const y0 = await top();
  let f = await m.film({ sheet: '.sheet', page: '.sheet-in:not([data-out])' }, () => m.tap('.into.about', 0));
  eq('点「关于」进到那一页', await m.sheet(), '关于');
  const [a, b] = [f.gone('sheet-in')[0], f.gone('sheet-in').at(-1)];
  check('旧的往左走着淡掉，新的从右边推过来', a && b[1] < a[1] - 5 && b[3] < 0.5 && f.stops('page') > 4, [a, b, f.stops('page')]);
  check('面板高矮不一样：上沿滑过去', Math.abs((await top()) - y0) < 1 || f.stops('sheet') > 4, [y0, await top(), f.stops('sheet')]);
  check('写着版本和一共几条', /^\d+\.\d+\.\d+$/.test(await m.run(() => document.querySelector('.about .f-note').textContent)));
  const back = await m.find('.sheet .ib.back');
  check('返回够大', Math.min(back.w, back.h) >= 40, [back.w, back.h]);
  f = await m.film({}, () => m.tap('返回', 0));
  eq('左上角退回来，不留影子', [await m.sheet(), f.left], ['设置', []]);
  const [c, d] = [f.gone('sheet-in')[0], f.gone('sheet-in').at(-1)];
  check('退回来是往右走的', c && d[1] > c[1] + 5, [c, d]);

  f = await m.film({ thumb: '.sheet .seg-thumb' }, () => m.tap('浅色', 0));
  const [t, on] = [await m.find('.sheet .seg-thumb'), await m.find('.sheet .seg .on')];
  check('选中的底色滑到新的那一格', f.stops('thumb') > 4 && Math.abs(t.cx - on.cx) < 3, [f.stops('thumb'), t.cx, on.cx]);
  await m.tap('深色', 420);

  // 点了没走完又点：停在后点的那一页
  await m.tap('.into.about', 60);
  await m.tap('返回', 60, true);
  await m.tap('.into.about', 520, true);
  eq('连着点：停在最后那一页，只剩一页', [await m.sheet(), await m.run(() => document.querySelectorAll('.sheet-in').length)], ['关于', 1]);
  await m.tapAt(200, 60, 420);
  await m.tap('设置', 420);
  eq('关了再开，从第一页开始', await m.sheet(), '设置');
});

group('面板变高', {}, async (m, { check }) => {
  await m.attrs('noodle');
  const fits = async () => { const [card, sheet] = [await m.card('noodle'), await m.find('.sheet')]; return [Math.round(card.y), Math.round(card.bottom), Math.round(sheet.y)]; };
  const was = await fits();
  const f = await m.film({ sheet: '.sheet' }, () => m.tap('.sheet .chip[aria-expanded]', 0), 700);
  const now = await fits();
  check('展开月历：面板滑着变高', now[2] < was[2] - 40 && f.stops('sheet') > 4, [was, now, f.stops('sheet')]);
  check('正在改的那张跟着抬上去，不被压住', now[1] <= now[2] && now[0] > 105, now);
});

group('空的', { list: [{ ...blank, id: 'only', title: '第一条', date: day(-3), type: 'text' }] }, async (m, { check, eq }) => {
  // 加到主屏幕要用的：清单和每个图标都取得到，都是相对地址，放到哪个目录下都行
  const files = await m.run(async () => {
    const link = (rel) => document.querySelector(`link[rel="${rel}"]`);
    const web = link('manifest');
    const list = [web.href, link('apple-touch-icon').href, ...(await fetch(web.href).then((r) => r.json())).icons.map((i) => new URL(i.src, web.href).href)];
    const bad = [];
    for (const f of list) if (!(await fetch(f)).ok) bad.push(f);
    return { bad, n: list.length, absolute: [web, link('apple-touch-icon')].filter((l) => l.getAttribute('href').startsWith('/')).length };
  });
  check('主屏幕要用的清单和图标都在', files.n >= 4 && !files.bad.length && !files.absolute, files);
  eq('今天写着还没有事，没有逾期', await m.run(() => [document.querySelector('.day:last-child .none')?.textContent, !!document.querySelector('.od')]), ['今天还没有事', false]);
  await m.tap('.tray', 520);
  eq('未定空着也说明白', await m.run(() => [...document.querySelectorAll('.tl[data-page="undated"] .none')].map((e) => e.textContent).join(' ')), '先记下来 有空就做 不着急 有机会再说');
  await m.tap('.tray', 520);
  await m.tap('.dock .add', 520);
  await m.type('试：今天的');
  await m.tap('.keybar .ok', 400);
  eq('记下第一条', [(await m.saved('试：今天的'))?.date, await m.run(() => !!document.querySelector('.day:last-child .none'))], [T, false]);
});

const clean = async (m, { check, eq }, page) => {
  eq('没有东西伸出屏幕', await m.outside(), []);
  await m.tap('.tray', 520);
  eq('未定那一页也没有', await m.outside(), []);
  await m.tap('.tray', 520);
  await m.tap('.head [aria-label="总览"]', 700);
  eq('总览也没有', await m.outside(), []);
  await m.tap('.head [aria-label="总览"]', 700);
  await m.tap('设置', 460);
  eq('面板也没有', await m.outside(), []);
  await m.tapAt(180, 90, 420);
  if (page) check('底色对', await m.run((p) => getComputedStyle(document.querySelector('.phone')).backgroundColor === p, page), await m.run(() => getComputedStyle(document.querySelector('.phone')).backgroundColor));
};
const PAGE = { dark: 'rgb(20, 20, 21)', light: 'rgb(243, 243, 244)' };
// 从主屏幕打开时系统给的三种窗口，都是真机上量过的样子
const APP = { width: 402, screen: [402, 874], installed: true };
const foot = (m) => m.run(() => [innerHeight - Math.round(document.querySelector('.dock .add').getBoundingClientRect().bottom), document.documentElement.hasAttribute('data-short')]);
group('窗口矮一截', { ...APP, height: 812, insets: [62, 34] }, async (m, { eq, check }) => {
  await wait(1900);
  eq('撑不开就贴到最底下，不再空一次', await foot(m), [8, true]);
  await m.tap('.dock .add', 520);
  eq('打字时工具条还贴着键盘', Math.round((await m.find('.keybar')).bottom), 812 - 382);
  await m.tap('.keybar .ok', 380);
  await m.tap('设置', 420);
  check('设置里写着怎么办', (await m.run(() => document.querySelector('.tip').innerText)).includes('重新添加一次'));
});
group('窗口占满', { ...APP, height: 874, insets: [62, 34] }, async (m, { eq, check }) => {
  await wait(700);
  eq('底下只给横条让地方', await foot(m), [28, false]);
  check('顶栏在状态栏下面', (await m.find('.mon')).y >= 62, (await m.find('.mon')).y);
});
group('状态栏归系统画', { ...APP, height: 812, insets: [0, 34] }, async (m, { eq, check }) => {
  await wait(700);
  eq('不当成矮了一截', await foot(m), [28, false]);
  // 状态栏那一条，系统拿页面的底色去画：顶上每一层都要是同一个颜色，换深浅色也一样，不然会露出一道接缝
  const tops = () =>
    m.run(() => {
      const color = (s) => getComputedStyle(document.querySelector(s)).backgroundColor;
      const page = color('body');
      const probe = document.createElement('i');
      probe.style.color = document.querySelector('meta[name="theme-color"]').content;
      document.body.append(probe);
      const meta = getComputedStyle(probe).color;
      probe.remove();
      return [color('.phone') === page, color('.head') === page, meta === page, page];
    });
  eq('顶上是一整片', await tops(), [true, true, true, 'rgb(20, 20, 21)']);
  await m.tap('设置', 420);
  check('面板打开时，变暗从顶边慢慢过渡', (await m.run(() => getComputedStyle(document.querySelector('.veil')).backgroundImage)).startsWith('linear-gradient(rgba(8, 8, 9, 0)'));
  await m.tap('浅色', 600);
  eq('换成浅色也是一整片', await tops(), [true, true, true, 'rgb(242, 242, 243)']);
});
group('窄屏', { width: 360, height: 640 }, async (m, t) => {
  await clean(m, t);
  await m.tap('.tl [data-id="egg"] .card', 480);
  t.eq('工具条放得下', await m.outside(), []);
  t.check('正在写的没被键盘盖住', (await m.card('egg')).bottom < 640 - 382 - 44, (await m.card('egg')).bottom);
});
group('浅色', { theme: 'light' }, async (m, t) => clean(m, t));
group('跟随系统', { theme: 'system', scheme: 'light' }, async (m, t) => {
  await clean(m, t);
  t.check('是浅色', await m.run(() => getComputedStyle(document.documentElement).colorScheme === 'light'));
});
group('减少动画', { reduce: true }, async (m, { eq, check }) => {
  const moving = () => m.run(() => document.getAnimations().filter((a) => a.effect.getTiming().duration > 5 && a.effect.getKeyframes().some((k) => k.transform && k.transform !== 'none')).length);
  await m.tap('.od', 20);
  const a = await moving();
  await wait(300);
  await m.tap('.lis .chip', 20);
  const b = await moving();
  await wait(300);
  await m.tapAt(200, 90, 20);
  const c = await moving();
  await wait(300);
  await m.tap('.head [aria-label="总览"]', 20);
  const d = await moving();
  await wait(300);
  await m.tap('.head [aria-label="总览"]', 20);
  const e = await moving();
  await wait(300);
  await m.tap('.dock .tray', 20);
  eq('没有东西在移动（面板、列表、总览来回、翻页）', [a, b, c, d, e, await moving()], [0, 0, 0, 0, 0, 0]);
  await wait(300);
  eq('翻得过去', await m.page(), 'undated');
  await m.tap('.head .mon', 420);
  await m.home();

  // 退场的也一样：只淡，不挪
  const still = (f, kind) => new Set(f.gone(kind).map((e) => `${e[1]},${e[2]}`)).size;
  await m.hold('ball');
  await m.drop(320);
  let f = await m.film({ egg: '.tl [data-flip="n:egg"]' }, () => m.tap('删除', 0));
  eq('删掉一条：原处淡掉，下面的直接到位', [f.gone('row').length > 3, still(f, 'row'), f.stops('egg') <= 2, f.left], [true, 1, true, []]);
  f = await m.film({}, () => m.tap('.tl [data-id="tomato"] .fold', 0));
  eq('收起子项：也只淡', [f.gone('row').length > 3, still(f, 'row'), f.left], [true, 1, []]);
  await m.tap('设置', 420);
  f = await m.film({ page: '.sheet-in:not([data-out])', sheet: '.sheet' }, () => m.tap('.into.about', 0));
  check('设置里进一页：也只淡', still(f, 'sheet-in') <= 2 && f.stops('page') <= 2 && f.stops('sheet') <= 2 && f.fades('page') > 2, [still(f, 'sheet-in'), f.stops('page'), f.stops('sheet'), f.fades('page')]);
});

const again = [];
const only = args.length ? groups.filter((g) => args.some((a) => g.name.includes(a))) : groups;
try {
  // 同时跑的不能太多：电脑忙不过来，甩、拖这些手势就走样了。用 QA_PARTS 改
  const queue = [...only];
  const lane = async () => {
    for (let g; (g = queue.shift()); ) await go(g);
  };
  await Promise.all(Array.from({ length: Number(process.env.QA_PARTS) || Math.max(4, availableParallelism() >> 1) }, lane));
  // 没过的单独再跑一遍：手势送晚了，停留、路过会算错；真有毛病的，再跑还是不过
  for (const g of only.filter((g) => g.out.some((r) => !r.ok))) {
    console.log(`↻ ${g.name}，单独再跑一遍`);
    again.push(g.name);
    await go(g);
  }
  // 量速度的单独跑，不和别的抢
  if (!args.length || args.some((a) => '速度'.includes(a))) {
    const list = [...FIXED, ...filler({ past: 560, next: 260, busy: 1.2 })];
    const speed = {
      name: '速度',
      opts: { list, slow: 4 },
      fn: async (m, { check }) => {
        check(`${list.length} 条、慢 4 倍的 CPU：${m.opened} 毫秒打开`, m.opened < 2500, m.opened);
        await wait(1500);
        const f = await m.run(async () => {
          const box = document.querySelector('.tl');
          const f = [];
          let last = performance.now();
          const end = last + 2500;
          await new Promise((done) => {
            const step = (now) => {
              f.push(now - last);
              last = now;
              box.scrollTop -= 40;
              if (now < end) requestAnimationFrame(step);
              else done();
            };
            requestAnimationFrame(step);
          });
          f.sort((a, b) => a - b);
          return { p95: Math.round(f[Math.floor(f.length * 0.95)]), max: Math.round(f[f.length - 1]) };
        });
        check(`滚动 95% 的帧在 ${f.p95} 毫秒以内，最长 ${f.max}`, f.p95 <= 34, f);
        // 两指捏合换远近：看这一下里最长的一帧
        await m.run(() => {
          window.__long = 0;
          let last = performance.now();
          const step = (now) => {
            window.__long = Math.max(window.__long, now - last);
            last = now;
            requestAnimationFrame(step);
          };
          requestAnimationFrame(step);
        });
        const longest = [];
        const top = () => m.run((t) => [document.querySelector(`.day[data-date="${t}"]`).offsetTop - document.querySelector('.tl').scrollTop, document.querySelector('.day').dataset.date], T);
        await m.tap('今天', 1100);
        for (const [a, b] of [[300, 215], [300, 215], [100, 170], [100, 170]]) {
          await m.run(() => (window.__long = 0));
          await m.pinch(a, b, 430, 40);
          const was = await top();
          await wait(longest.length === 1 ? 1500 : 700);
          const now = await top();
          longest.push(Math.round(await m.run(() => window.__long)));
          if (longest.length !== 2) continue;
          check('一天一条：先画附近的，停下来再往上接，画面不跳', now[1] < was[1] && Math.abs(now[0] - was[0]) < 1, [was, now]);
          const oldest = list.map((n) => n.date).filter(Boolean).sort()[0];
          check('一天一条：停下来以后往回一年半都接好了，连着甩也不碰头', now[1] === oldest, [now[1], oldest]);
        }
        check(`捏合换远近，最长一帧 ${longest.join('、')} 毫秒`, Math.max(...longest) <= 300, longest);
      },
    };
    await go(speed);
    only.push(speed);
  }
} finally {
  browser.close();
  web.close();
  await wait(500);
  sweep(tmp);
}
const results = only.flatMap((g) => g.out ?? []);
const bad = results.filter((r) => !r.ok);
console.log('\n' + spent.map(([a, b]) => `${a} ${b}`).join('，'));
console.log(`共 ${results.length} 项，通过 ${results.length - bad.length}，不通过 ${bad.length}（${Math.round((Date.now() - t0) / 1000)} 秒）${again.length ? `，重跑过：${again.join('、')}` : ''}`);
process.exit(bad.length ? 1 : 0);
