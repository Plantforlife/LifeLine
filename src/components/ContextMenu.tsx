// 右键菜单。↑ ↓ 选、回车执行、Esc 关；按别的快捷键先关掉菜单再照常执行。

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useStore, type MenuState } from '../store/store';
import { pasteIn, toSystem } from '../store/clipboard';
import type { Layout } from '../layout/layout';
import { computeDrop } from '../layout/drop';
import { kids, rootOf } from '../model/tree';
import { WHENS, whenOf } from '../model/when';
import { COLORS, COLOR_LABEL, TYPES, TYPE_LABEL, hasCheck, type ColorKey, type NodeType } from '../model/types';
import { addDays, todayKey } from '../lib/dates';
import { displayUrl } from '../lib/markdown';
import { repo } from '../persist/repo';
import { TYPE_ICON } from './icons';
import { Kbd, Thumb } from './parts';
import { Pop } from './Pop';
import { useKeyText } from '../hooks/useKey';

interface Item {
  label: string;
  hint?: string;
  danger?: boolean;
  run: () => void;
}

type Row = Item | 'sep' | 'colors' | 'types' | 'whens';
const isItem = (r: Row): r is Item => typeof r === 'object';

const MENU_W = 232;
/** 菜单里最多直接列几个链接 */
const MAX_LINKS = 4;

/** board：未定的小时间轴（没打开是 null） */
export function ContextMenu({ layout, board, size }: { layout: Layout; board: Layout | null; size: { w: number; h: number } }) {
  const menu = useStore((s) => s.menu);
  if (!menu) return null;
  return <Menu key={`${menu.x}|${menu.y}|${menu.nodeId}|${menu.links ?? ''}`} menu={menu} layout={(menu.board && board) || layout} size={size} />;
}

function Menu({ menu, layout, size }: { menu: MenuState; layout: Layout; size: { w: number; h: number } }) {
  const nodes = useStore((s) => s.nodes);
  const selection = useStore((s) => s.selection);
  const mode = useStore((s) => s.mode);
  const clipboard = useStore((s) => s.clipboard);
  const key = useKeyText();
  const ref = useRef<HTMLDivElement>(null);
  /** 停在第几项（只数能点的行）：鼠标移上去、按 ↑ ↓ 都算 */
  const [active, setActive] = useState(-1);
  const st = useStore.getState();
  const rows: Row[] = [];
  const node = menu.nodeId ? nodes[menu.nodeId] : undefined;
  const today = todayKey();
  const targets = node ? (selection.includes(node.id) ? selection.filter((t) => nodes[t]) : [node.id]) : [];

  const openLink = (url: string) => () => repo.openLink(url).catch((e) => st.showToast(String(e)));
  const linkRows = (): Item[] => (node?.links ?? []).map((l) => ({ label: `打开 ${l.title || displayUrl(l.url)}`, run: openLink(l.url) }));

  if (node && menu.links) {
    rows.push(...linkRows());
  } else if (node) {
    const id = node.id;
    const many = targets.length > 1 ? ` ${targets.length} 项` : '';
    const checkable = targets.filter((t) => hasCheck(nodes[t]));
    const allDone = checkable.length > 0 && checkable.every((t) => nodes[t].status === 'done');
    const finish: Item[] = checkable.length ? [{ label: allDone ? '取消完成' : `完成${many}`, hint: key('done'), run: () => st.toggleDone(targets) }] : [];
    const links = targets.length === 1 ? linkRows().slice(0, MAX_LINKS) : [];
    const tomorrow = addDays(today, 1);
    const allOn = (d: string) => targets.every((t) => nodes[t].date === d);
    // 还没定日子的：「排到」；已经有日子的：「改到」
    const verb = targets.every((t) => nodes[t].date === null) ? '排到' : '改到';
    const dates: Item[] = [];
    if (!allOn(today)) dates.push({ label: `${verb}今天${many}`, run: () => st.moveToDate(targets, today) });
    if (!allOn(tomorrow)) dates.push({ label: `${verb}明天${many}`, run: () => st.moveToDate(targets, tomorrow) });
    if (mode === 'overdue') {
      rows.push({ label: '属性…', hint: key('edit'), run: () => st.openPopover(id) }, ...links, ...finish, 'sep', ...dates);
      rows.push({ label: '选日期…', run: () => st.openPopover(id, null, 'date') }, 'sep');
      if (targets.length === 1) rows.push({ label: '在时间轴里看', run: () => st.locate(id) });
    } else {
      const loose = targets.every((t) => nodes[t].date === null);
      // 在未定的清单里点的：那里没有地方打字，正文也在属性里改
      const listed = loose && !menu.board;
      if (targets.length > 1) {
        rows.push({ label: `批量编辑属性 ${targets.length} 项…`, hint: key('attrs'), run: () => st.openBatch(targets) });
      } else if (listed) {
        rows.push({ label: '属性…', run: () => st.openPopover(id) });
      } else {
        rows.push({ label: '编辑', hint: key('edit'), run: () => st.startEdit(id) });
        rows.push({ label: node.note ? '改备注' : '加备注', hint: key('note'), run: () => st.startEdit(id, true) });
        rows.push({ label: '属性…', hint: key('attrs'), run: () => st.openQuick(id) });
      }
      rows.push(...links, ...finish, 'types', 'colors', 'sep');
      // 还没定日子的：先说大概什么时候，再是排到哪天
      if (loose) rows.push('whens');
      rows.push(...dates);
      rows.push({ label: '选日期…', run: () => (targets.length > 1 ? st.openBatch(targets, 'date') : listed ? st.openPopover(id, null, 'date') : st.openQuick(id, 'date')) });
      if (!loose) rows.push({ label: `移到未定${many}`, run: () => st.undateMany(targets) });
      rows.push(
        'sep',
        {
          label: `复制${many}`,
          hint: key('copy'),
          run: () => {
            st.select(targets);
            const clip = st.copySelection();
            if (clip) toSystem(clip.text);
          },
        },
        {
          label: `剪切${many}`,
          hint: key('cut'),
          run: () => {
            st.select(targets);
            const clip = st.cutSelection();
            if (clip) toSystem(clip.text);
          },
        },
      );
      if (!listed) {
        rows.push(
          {
            label: '粘贴到后面',
            hint: key('paste'),
            run: () => {
              st.select([id]);
              void pasteIn();
            },
          },
          'sep',
          { label: '新建同级', hint: key('next'), run: () => st.createSibling(id) },
          { label: '新建子项', hint: key('child'), run: () => st.createChild(id) },
        );
      }
      if (kids(nodes, id).length > 0) {
        rows.push({ label: node.collapsed ? '展开子项' : '折叠子项', hint: key(node.collapsed ? 'unfold' : 'fold'), run: () => st.setCollapsed(id, !node.collapsed) });
      }
      rows.push('sep');
    }
    rows.push({ label: `删除${many}`, hint: key('remove'), danger: true, run: () => st.deleteNodes(targets) });
  } else if (mode === 'overdue') {
    const all = [...layout.boxes.keys()];
    if (selection.length) rows.push({ label: `已选 ${selection.length} 项改到今天`, run: () => st.moveToDate(selection, today) });
    if (all.length) rows.push({ label: `全部改到今天 ${all.length} 项`, run: () => st.moveToDate(all, today) });
    rows.push({ label: '回到时间轴', run: () => st.setMode('timeline') });
  } else {
    rows.push(
      { label: '在这里新建', hint: '双击', run: () => create() },
      'types',
      'sep',
      {
        label: clipboard ? '粘贴' : '粘贴文字',
        hint: key('paste'),
        run: () => {
          st.select([]);
          void pasteIn((menu.board && spot()) || undefined);
        },
      },
    );
    if (!menu.board) rows.push({ label: '回到今天', hint: key('today'), run: () => st.goToday() });
  }

  const spot = () => computeDrop(st.nodes, layout, { mode: 'create', sourceId: null, pointer: menu.world });
  /** 在点的地方新建；从类型那一行点的就直接是那个类型 */
  const create = (type?: NodeType) => {
    const t = spot();
    if (t) st.createAt(t, [], type ? { type } : {});
  };
  const pickColor = (c: ColorKey | null) => {
    st.closeMenu();
    st.updateMany(targets, { color: c }, '改颜色');
  };
  const pickType = (t: NodeType) => {
    st.closeMenu();
    if (node) st.updateMany(targets, { type: t }, '改类型');
    else create(t);
  };
  // 选了好几个、大家不一样时，类型和颜色都不亮
  const same = <T,>(get: (id: string) => T): T | undefined => (targets.length && targets.every((t) => get(t) === get(targets[0])) ? get(targets[0]) : undefined);
  const type = same((t) => nodes[t].type);
  const color = same((t) => nodes[t].color);
  const when = same((t) => whenOf(rootOf(nodes, t)));

  const items = rows.filter(isItem);
  const run = (it: Item) => {
    st.closeMenu();
    it.run();
  };

  // 点菜单外面（包括顶栏）就关
  useEffect(() => {
    const down = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) useStore.getState().closeMenu();
    };
    window.addEventListener('pointerdown', down, true);
    return () => window.removeEventListener('pointerdown', down, true);
  }, []);

  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  keys.current = (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const d = e.key === 'ArrowDown' ? 1 : -1;
      setActive((i) => (i < 0 ? (d > 0 ? 0 : items.length - 1) : (i + d + items.length) % items.length));
    } else if (e.key === 'Enter') {
      if (items[active]) run(items[active]);
      else st.closeMenu();
    } else {
      // Esc 交给全局的（只关菜单）；别的快捷键先关菜单，再照常执行
      if (!['Escape', 'Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) st.closeMenu();
      return;
    }
    e.preventDefault();
    e.stopPropagation();
  };
  useEffect(() => {
    const on = (e: KeyboardEvent) => keys.current(e);
    window.addEventListener('keydown', on, true);
    return () => window.removeEventListener('keydown', on, true);
  }, []);

  // 按实际高度放：靠下边时往上挪，比窗口还高就自己滚动
  const [height, setHeight] = useState(0);
  useLayoutEffect(() => {
    const h = ref.current?.offsetHeight ?? 0;
    if (h !== height) setHeight(h);
  });
  const left = Math.max(8, Math.min(menu.x, size.w - MENU_W - 8));
  const top = Math.max(8, Math.min(menu.y, size.h - height - 8));

  return (
    <Pop
      ref={ref}
      className="ctxmenu"
      data-no-canvas
      // 从点的地方长出来：靠边时菜单挪进来了，起点还是点的那个位置
      style={{ left, top, width: MENU_W, maxHeight: size.h - 16, transformOrigin: `${menu.x - left}px ${menu.y - top}px` }}
      onPointerDown={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.preventDefault()}
      onPointerLeave={() => setActive(-1)}
    >
      {rows.map((it, i) => {
        if (it === 'sep') return <div key={'sep' + i} className="sep" />;
        if (it === 'types') {
          return (
            <div key="types" className="seg menu-types" role="radiogroup" aria-label={node ? '类型' : '在这里新建哪一种'}>
              <Thumb n={TYPES.length} at={TYPES.findIndex((t) => t === type)} />
              {TYPES.map((t) => {
                const Icon = TYPE_ICON[t];
                return (
                  <button key={t} className={type === t ? 'on' : undefined} title={node ? `改成${TYPE_LABEL[t]}` : `在这里新建${TYPE_LABEL[t]}`} onClick={() => pickType(t)}>
                    <Icon size={13} strokeWidth={1.5} />
                    {TYPE_LABEL[t]}
                  </button>
                );
              })}
            </div>
          );
        }
        if (it === 'whens') {
          return (
            <div key="whens" className="seg menu-types" role="radiogroup" aria-label="大概什么时候">
              <Thumb n={WHENS.length} at={WHENS.findIndex((w) => w.col === when)} />
              {WHENS.map((w) => (
                <button
                  key={w.col}
                  className={when === w.col ? 'on' : undefined}
                  title={`大概什么时候：${w.label}`}
                  onClick={() => {
                    st.closeMenu();
                    st.setWhen(targets, w.col);
                  }}
                >
                  {w.label}
                </button>
              ))}
            </div>
          );
        }
        if (it === 'colors') {
          return (
            <div key="colors" className="menu-colors" role="radiogroup" aria-label="颜色">
              <button className={`swatch none${color === null ? ' on' : ''}`} title="无颜色" aria-label="无颜色" onClick={() => pickColor(null)} />
              {COLORS.map((c) => (
                <button
                  key={c}
                  className={`swatch${color === c ? ' on' : ''}`}
                  style={{ '--c': `var(--c-${c})` } as React.CSSProperties}
                  title={COLOR_LABEL[c]}
                  aria-label={COLOR_LABEL[c]}
                  onClick={() => pickColor(c)}
                />
              ))}
            </div>
          );
        }
        const at = items.indexOf(it);
        return (
          <button
            key={it.label + i}
            className={['menu-item-btn', it.danger && 'danger', at === active && 'active'].filter(Boolean).join(' ')}
            onPointerMove={() => at !== active && setActive(at)}
            onClick={() => run(it)}
          >
            <span className="menu-text-line">{it.label}</span>
            {it.hint && <Kbd>{it.hint}</Kbd>}
          </button>
        );
      })}
    </Pop>
  );
}
