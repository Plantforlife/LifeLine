// 上下两条固定的栏：顶栏（现在看到哪个月、逾期、搜索、设置），底栏（记一条、翻到另一页），打字时换成键盘上面那一排。

import { useEffect, useMemo, useRef } from 'react';
import { ArrowDown, ArrowUp, ChevronDown, ChevronLeft, CornerDownLeft, CornerDownRight, GitCommitVertical, Inbox, Indent, ListChevronsDownUp, ListChevronsUpDown, ListPlus, NotebookPen, Outdent, Plus, Search, Settings2, Tag } from 'lucide-react';
import { useStore } from '../store/store';
import { useSync } from '../sync/session';
import { useToday } from '../hooks/useToday';
import { dayLabel } from '../lib/dates';
import { overdueIds } from '../model/overdue';
import { undatedRoots } from '../model/actions';
import { subtree } from '../model/tree';
import { TYPES, TYPE_LABEL, hasCheck } from '../model/types';
import { whenKey, whenOfKey, WHENS } from '../model/when';
import { TYPE_ICON } from '../components/icons';
import { addChild, addNext, addOn, attrsWhileTyping, canIndent, canOutdent, finish, indent, newline, openLayer, outdent, writeNote } from './edit';
import { turnTo } from './pages';
import { goDay, toggleOverview } from './scroll';
import { bindPlus } from './touch';
import { keepFocus } from '../web/hooks';
import { ui, useUI } from './ui';
import { systemDone } from './viewport';

/** 还没定日子的有几件，和电脑上一样算：没勾的待办、购物，加上全部文字、日程 */
function useLoose(): number {
  const nodes = useStore((s) => s.nodes);
  return useMemo(
    () =>
      undatedRoots(nodes)
        .flatMap((r) => subtree(nodes, r.id))
        .filter((n) => !hasCheck(n) || n.status !== 'done').length,
    [nodes],
  );
}

/** 未定那一页的顶栏：名字就是回去的按钮 */
function LooseTitle() {
  const n = useLoose();
  return (
    <button className="mon home" aria-label="回到时间轴" onClick={() => turnTo('time')}>
      <ChevronLeft size={21} strokeWidth={1.8} />
      未定
      {n > 0 && <em>{n}</em>}
    </button>
  );
}

/** 时间轴的顶栏：现在看到哪个月（点开选日期）、有几件逾期 */
function TimeTitle() {
  const nodes = useStore((s) => s.nodes);
  const day = useUI((s) => s.at.day);
  const open = useUI((s) => s.calendar);
  const far = useUI((s) => s.level === 'days');
  const today = useToday();
  const late = useMemo(() => overdueIds(nodes, today).length, [nodes, today]);
  const [y, m] = (day || today).split('-').map(Number);
  return (
    <>
      <button className={`mon${open ? ' on' : ''}`} aria-expanded={open} aria-label="选日期跳过去" onClick={() => openLayer({ calendar: !ui().calendar })}>
        {y === Number(today.slice(0, 4)) ? `${m} 月` : `${y} 年 ${m} 月`}
        <ChevronDown size={16} strokeWidth={1.8} />
      </button>
      <span className="sp" />
      {late > 0 && (
        <button className="od" onClick={() => openLayer({ sheet: { kind: 'overdue' } })}>
          逾期<em>{late}</em>
        </button>
      )}
      <button
        className={`ib${far ? ' on' : ''}`}
        aria-label="总览"
        aria-pressed={far}
        onClick={() => {
          openLayer({});
          toggleOverview();
        }}
      >
        {far ? <ListChevronsUpDown size={20} strokeWidth={1.6} /> : <ListChevronsDownUp size={20} strokeWidth={1.6} />}
      </button>
    </>
  );
}

export function Head() {
  const loose = useUI((s) => s.page === 'undated');
  const trouble = useSync((s) => s.phase === 'bad');
  return (
    <header className="head">
      <div className="head-in" key={String(loose)}>
        {loose ? <LooseTitle /> : <TimeTitle />}
      </div>
      {/* 点下去的同时就要聚焦，不然 iPhone 不弹键盘 */}
      <button className="ib" aria-label="搜索" onClick={() => openLayer({ sheet: { kind: 'find' } })}>
        <Search size={20} strokeWidth={1.6} />
      </button>
      <button className={`ib${trouble ? ' warn' : ''}`} aria-label="设置" onClick={() => openLayer({ sheet: { kind: 'settings' } })}>
        <Settings2 size={20} strokeWidth={1.6} />
      </button>
    </header>
  );
}

export function Dock() {
  const loose = useUI((s) => s.page === 'undated');
  const { day, away } = useUI((s) => s.at);
  const over = useUI((s) => s.overTray);
  const taking = useUI((s) => !!s.drag?.id);
  const today = useToday();
  const plus = useRef<HTMLButtonElement>(null);
  useEffect(() => bindPlus(plus.current as HTMLButtonElement), []);
  const count = useLoose();
  // 今天（未定里是第一栏）还看得见就记在那里，不然记在正看着的那天（那一栏）
  const home = loose ? whenKey(0) : today;
  const on = away && day ? day : home;
  const where = on === home ? (loose ? '记在未定' : '记在今天') : loose ? `记在「${WHENS[whenOfKey(on) ?? 0].label}」` : `记在 ${dayLabel(on, today)}`;
  // 收回去的那一下，箭头别翻个儿
  const way = useRef<-1 | 1>(-1);
  if (away) way.current = away;
  return (
    <div className="dock">
      <button className={`back${away && !loose ? '' : ' off'}`} onClick={() => goDay(today)}>
        {way.current < 0 ? <ArrowUp size={16} strokeWidth={1.8} /> : <ArrowDown size={16} strokeWidth={1.8} />}
        今天
      </button>
      <button className="add" ref={plus} onClick={() => addOn(on)}>
        <Plus size={18} strokeWidth={1.8} />
        {where}
      </button>
      {/* 翻到另一页。拖着卡片时它是能放的地方：时间轴上放进未定，未定里放到今天 */}
      <button className={`tray${taking ? ' open' : ''}${over ? ' over' : ''}`} aria-label={loose ? '回到时间轴' : `未定 ${count} 件`} onClick={() => turnTo(loose ? 'time' : 'undated')}>
        {loose ? <GitCommitVertical size={19} strokeWidth={1.6} /> : <Inbox size={19} strokeWidth={1.6} />}
        {loose ? <em>{taking ? '今天' : '时间轴'}</em> : taking ? <em>未定</em> : count > 0 && <em>{count}</em>}
      </button>
    </div>
  );
}

/** 键盘上面那一排。还没写字时先选类型，写了字换成「下一条」「子项」 */
export function Keybar({ ready }: { ready: boolean }) {
  const id = useStore((s) => s.editingId) as string;
  const noted = useStore((s) => s.editNote !== null);
  const blank = useStore((s) => !s.editText.trim() && !s.editNote?.trim());
  const node = useStore((s) => s.nodes[id]);
  // 层级一变（缩进、升级），能不能再缩进也要重新看
  useStore((s) => s.nodes);
  if (!node) return null;
  const st = useStore.getState();
  return (
    <div className={`keybar${ready ? ' on' : ''}${systemDone ? ' even' : ''}`} role="toolbar" aria-label="编辑" {...keepFocus}>
      {blank ? (
        <div className="kinds" role="radiogroup" aria-label="类型">
          {TYPES.map((t) => {
            const Icon = TYPE_ICON[t];
            return (
              <button key={t} role="radio" aria-checked={node.type === t} aria-label={TYPE_LABEL[t]} className={`ib${node.type === t ? ' on' : ''}`} onClick={() => st.updateNode(id, { type: t }, '改类型', st.editGroup)}>
                <Icon size={19} strokeWidth={1.6} />
              </button>
            );
          })}
        </div>
      ) : (
        <>
          <button className="wide" onClick={() => addNext(id)}>
            <ListPlus size={18} strokeWidth={1.6} />
            下一条
          </button>
          <button className="wide" onClick={() => addChild(id)}>
            <CornerDownRight size={18} strokeWidth={1.6} />
            子项
          </button>
        </>
      )}
      <i className="bar" />
      <button className="ib" aria-label="升一级" disabled={!canOutdent(id)} onClick={() => outdent(id)}>
        <Outdent size={19} strokeWidth={1.6} />
      </button>
      <button className="ib" aria-label="缩进成上一条的子项" disabled={!canIndent(id)} onClick={() => indent(id)}>
        <Indent size={19} strokeWidth={1.6} />
      </button>
      <button className="ib" aria-label="属性" onClick={() => attrsWhileTyping(id)}>
        <Tag size={18} strokeWidth={1.6} />
      </button>
      <button className={`ib${noted ? ' on' : ''}`} aria-label="备注" onClick={writeNote}>
        <NotebookPen size={18} strokeWidth={1.6} />
      </button>
      {/* 文字可以有好几行；别的类型正文就一行，写备注的时候才用得上 */}
      {(node.type === 'text' || noted) && !blank && (
        <button className="ib" aria-label="换行" onClick={() => newline()}>
          <CornerDownLeft size={18} strokeWidth={1.6} />
        </button>
      )}
      {!systemDone && (
        <>
          <span className="sp" />
          <button className="ok" onClick={finish}>
            完成
          </button>
        </>
      )}
    </div>
  );
}
