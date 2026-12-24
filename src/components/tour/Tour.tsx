// 新手教程：铺满整个窗口，底下是真的画布，放着一份示例。压暗别处，只露出要动手的地方，做对了才往下走。
// 改的都是示例，自己的收着（store 的 startTour），练完换回来。第一次打开时出来，设置的「快捷键」那一页能再看。
// 贯穿始终的是标志上那颗圆环：开场时在主干上，之后套住要动手的地方，最后回到主干上。

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import { DOCK_NAMES, DOCKS, dockX, dockY } from '../../lib/dock';
import { keysOf, keyText } from '../../lib/keys';
import { reduced } from '../../lib/motion';
import { isTauri } from '../../persist/env';
import { ownNodes, useStore } from '../../store/store';
import { titleText } from '../../model/types';
import { Pop } from '../Pop';
import { WindowControls } from '../TopBar';
import { aimAt, awayFromToday, canvasBox, cardAt, lineY, sideOf } from './aim';
import { guard } from './guard';
import { makeLight, type Light } from './light';
import { FAR } from './sample';
import { jobsFor, look, runOf, type Act, type Job, type Run } from './steps';
import { Tip } from './Tip';
import '../../styles/tour.css';

/** 开场、一步步做、收尾、盖住（换回自己的）、散开 */
type Stage = 'hello' | 'work' | 'bye' | 'out' | 'gone';

/** 做对了停这么久再往下，看得清成了什么样 */
const NICE = 1050;
/** 盖住、散开各多久，对上 tour.css */
const COVER = 260;
const CLEAR = 340;
/** 圆环多大 */
const RING = 44;

const noFocus = (e: React.MouseEvent) => e.preventDefault();
const afterLayout = (f: () => void) => requestAnimationFrame(() => requestAnimationFrame(f));

/** 这件事开始的时候，画面先摆好 */
function set({ job, card }: Run) {
  const st = useStore.getState();
  st.closeQuick();
  st.commitEdit();
  st.select(job === 'attrs' ? [card] : []);
  if (job === 'loose') st.setPanelCollapsed(false);
  if (job === 'write' || job === 'loose') st.goToday();
  if (job !== 'write' && job !== 'walk') afterLayout(() => useStore.getState().ensureVisible(card));
}

/** 一根线上几颗节点：做到哪了 */
function Track({ jobs, at, done }: { jobs: Job[]; at: number; done: boolean }) {
  return (
    <ol className="tour-track" style={{ '--n': jobs.length - 1, '--at': at } as React.CSSProperties} aria-label={`一共 ${jobs.length} 步，现在第 ${at + 1} 步`}>
      {jobs.map((j, i) => (
        <li key={j} style={{ '--i': i } as React.CSSProperties} data-done={i < at || (done && i === at) || undefined} />
      ))}
      <i data-done={done || undefined} />
    </ol>
  );
}

/** 未定能放的八个地方 */
function Spots() {
  const at = useStore((s) => s.dock);
  return (
    <div className="tour-spots" role="group" aria-label="未定放在哪边">
      {DOCKS.map((d) => (
        <button key={d} type="button" className="tour-spot tour-ui" data-at={d} aria-pressed={d === at} style={{ '--x': dockX(d), '--y': dockY(d) } as React.CSSProperties} onClick={() => useStore.getState().setDock(d)}>
          {DOCK_NAMES[d]}
        </button>
      ))}
    </div>
  );
}

/** 要找的那张在哪一边 */
function Way({ ref, side }: { ref: React.Ref<HTMLDivElement>; side: 'left' | 'right' | null }) {
  const far = useStore((s) => s.nodes[FAR]);
  return (
    far && (
      <div ref={ref} className="tour-way" data-side={side ?? undefined}>
        {side === 'left' && <ArrowLeft size={16} strokeWidth={2} />}
        <span>{titleText(far)}</span>
        {side === 'right' && <ArrowRight size={16} strokeWidth={2} />}
      </div>
    )
  );
}

/** 开场和收尾：圆环在主干上，线往两边伸出去 */
function Hall({ title, children, main, onMain, onSkip }: { title: string; children: React.ReactNode; main: string; onMain: () => void; onSkip?: () => void }) {
  return (
    <Pop className="tour-hall" ms={140}>
      <i className="tour-line" />
      <i className="tour-line" />
      <h1>{title}</h1>
      <div className="tour-below tour-ui">
        {children}
        <div className="tour-go">
          <button type="button" className="btn primary" onClick={onMain}>
            {main}
          </button>
          {onSkip && (
            <button type="button" className="btn quiet" onClick={onSkip}>
              跳过
            </button>
          )}
        </div>
      </div>
    </Pop>
  );
}

export function Tour() {
  const [jobs] = useState(() => jobsFor(useStore.getState().keys, useStore.getState().roam));
  const [mine] = useState(() => Object.keys(ownNodes()).length > 0);
  const [stage, setStage] = useState<Stage>('hello');
  const [nth, setNth] = useState(0);
  const [now, setNow] = useState<{ act: Act; id: string }>({ act: 'blank', id: '' });
  const [side, setSide] = useState<'left' | 'right' | null>(null);
  const [held, setHeld] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const way = useRef<HTMLDivElement>(null);
  const light = useRef<Light | null>(null);
  const run = useRef<Run | null>(null);
  const job = jobs[nth];

  const begin = (i: number) => {
    const next = jobs[i] && runOf(jobs[i], useStore.getState().nodes);
    if (jobs[i] && !next) return begin(i + 1);
    run.current = next || null;
    if (!next) return setStage('bye');
    set(next);
    setNth(i);
    setNow(look(next, useStore.getState(), { field: null, home: false }) ?? { act: 'done', id: next.card });
  };
  const start = () => {
    setStage('work');
    begin(0);
  };
  const fix = () => {
    if (run.current) run.current.placed = true;
  };
  const leave = (skipped: boolean) => {
    if (stage === 'out' || stage === 'gone') return;
    run.current = null;
    setStage('out');
    setTimeout(
      () => {
        useStore.getState().putBack();
        setStage('gone');
        setTimeout(() => {
          useStore.getState().endTour();
          if (skipped) useStore.getState().showToast('想再练，设置的「快捷键」里有新手教程');
        }, CLEAR);
      },
      reduced() ? 0 : COVER,
    );
  };

  // 每一帧、每一次按键都要读最新的
  const live = useRef({ stage, nth, now, side, held, start, fix, leave, begin });
  live.current = { stage, nth, now, side, held, start, fix, leave, begin };

  // 真的顶栏先藏起来；没教到未定，它也先藏着
  const bare = stage === 'hello' || (stage === 'work' && job !== 'loose');
  useLayoutEffect(() => {
    const html = document.documentElement;
    if (stage === 'gone') delete html.dataset.tour;
    else html.dataset.tour = bare ? 'bare' : '';
    return () => void delete html.dataset.tour;
  }, [stage, bare]);

  useLayoutEffect(() => {
    const el = root.current as HTMLDivElement;
    const lamp = (light.current = makeLight(el));
    let raf = 0;
    const tick = (t: number) => {
      raf = requestAnimationFrame(tick);
      const { stage, nth, now, side, held } = live.current;
      const r = run.current;
      let at = now;
      if (stage === 'work' && r) {
        const st = useStore.getState();
        const far = r.job === 'walk' ? cardAt(FAR) : null;
        const c = canvasBox();
        // 走到画面中间一带才算找到了
        if (far && Math.abs(far.x + far.w / 2 - c.x - c.w / 2) < c.w * 0.32) r.been = true;
        const seen = look(r, st, { field: document.querySelector<HTMLElement>('.attrs .q-line.active')?.dataset.line ?? null, home: awayFromToday() < 0.02 });
        if (!seen) return live.current.begin(nth);
        if (seen.act === 'open' && !st.editingId && st.selection[0] !== r.card) st.select([r.card]);
        if (seen.act !== now.act || seen.id !== now.id) setNow((at = seen));
        const to = seen.act === 'go' ? sideOf(FAR) : null;
        if (to !== side) setSide(to);
        // 比线上面最高的那一摞再高一点，不压着卡片
        if (way.current) way.current.style.translate = `0 ${Math.max(c.y + 12, lineY() - 212).toFixed(1)}px`;
      }
      const c = canvasBox();
      const hall = stage !== 'work' || !r;
      lamp.frame(t, {
        key: hall ? stage : `${nth}:${at.act}:${at.id}`,
        aim: hall ? { holes: [], ring: { x: c.x + (c.w - RING) / 2, y: c.y + (c.h - RING) / 2, w: RING, h: RING }, by: 'stay' } : aimAt(at, r, held),
        round: hall ? RING / 2 : 14,
        room: { x: 16, y: c.y + 12, w: innerWidth - 32, h: c.h - 12 - 24 },
        held,
      });
    };
    raf = requestAnimationFrame(tick);
    const free = guard({
      root: el,
      now: () => (live.current.stage === 'work' && run.current ? { act: live.current.now.act, job: run.current.job, card: run.current.card } : null),
      nudge: () => live.current.stage === 'work' && live.current.now.act !== 'done' && lamp.nudge(),
      busy: lamp.rest,
      hold: setHeld,
      enter() {
        const { stage, now, start, fix, leave } = live.current;
        if (stage === 'hello') start();
        else if (stage === 'bye') leave(false);
        else if (stage === 'work' && now.act === 'place') fix();
        else return false;
        return true;
      },
    });
    return () => {
      cancelAnimationFrame(raf);
      free();
    };
  }, []);

  // 用键盘按过「跳过这步」的，焦点别留在上面：下一步要按空格的话，又成了跳过
  useEffect(() => {
    const el = document.activeElement;
    if (el instanceof HTMLElement && el.closest('.tour')) el.blur();
  }, [stage, nth, now.act]);

  // 做对了：散开一圈，停一下再往下
  const done = stage === 'work' && now.act === 'done';
  useEffect(() => {
    if (!done) return;
    light.current?.cheer();
    const t = setTimeout(() => live.current.begin(nth + 1), job === 'loose' ? NICE / 2 : NICE);
    return () => clearTimeout(t);
  }, [done, nth, job]);

  const work = stage === 'work';
  const help = keyText(keysOf(useStore.getState().keys, 'help')[0]);
  return (
    <div
      ref={root}
      className="tour"
      role="dialog"
      aria-label="新手教程"
      data-stage={stage}
      data-act={work ? now.act : undefined}
      data-held={held || undefined}
      onMouseDown={noFocus}
      onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && e.stopPropagation()}
    >
      <svg className="tour-veil" aria-hidden="true">
        <path />
      </svg>
      {work && now.act === 'place' && <Spots />}
      {work && now.act === 'go' && <Way ref={way} side={side} />}
      <div className="tour-ring" data-off />
      <div className="tour-rip" />
      <div className="tour-lift" />
      <svg className="tour-hand" viewBox="0 0 13 19" aria-hidden="true">
        <path d="M1.5 1.5v13.2l3.3-3 2.3 5.1 2.3-1-2.3-5h4.5z" />
      </svg>
      <div className="tour-tip tour-ui" data-off={!work || undefined}>
        {work && <Tip act={now.act} job={job} id={now.id} back={side === 'left'} onSkip={() => begin(nth + 1)} onFix={fix} />}
      </div>
      {stage === 'hello' && (
        <Hall title="先练一遍" main="开始" onMain={start} onSkip={() => leave(true)}>
          <p>
            拿一份示例动动手，{'零一二三四五'[jobs.length]}步就完。{mine ? '你自己的都在，练完就回来。' : '示例随便改，不会留下来。'}
          </p>
        </Hall>
      )}
      {stage === 'bye' && (
        <Hall title="就这些" main="开始用" onMain={() => leave(false)}>
          <p>{help && `按 ${help} 能看全部操作。`}想再练一遍，设置的「快捷键」里有。</p>
        </Hall>
      )}
      <header className="tour-bar tour-ui" data-tauri-drag-region>
        <div className="brand" data-tauri-drag-region>
          <span className="logo" aria-hidden="true" />
          <span className="word" data-tauri-drag-region>
            LifeLine
          </span>
        </div>
        <Track jobs={jobs} at={nth} done={work ? done : nth === jobs.length - 1} />
        <div className="spacer" data-tauri-drag-region />
        <button type="button" className="link-btn tour-quit" onClick={() => leave(true)}>
          跳过教程
        </button>
        {isTauri && <WindowControls />}
      </header>
    </div>
  );
}
