// 设置里的「画布漫游」：W A S D 推着画布走，滚轮滚一下做什么。最上面有一块小画布，改了当场就能试。

import { useContext, useEffect, useRef, useState } from 'react';
import { Plus, X } from 'lucide-react';
import { held } from '../../lib/held';
import { cmdOf, isPan, keyOf, keysOf, keyText, MOST, panAt, PANS, restore, CMDS, type CmdId, type Combo, type PanId } from '../../lib/keys';
import { FAST, moveOf, PACE, PACES, pusher, ROLLS, setRoll, WHEEL, type Wheel } from '../../lib/roam';
import { isTyping } from '../../lib/typing';
import { refs } from '../../store/refs';
import { useStore } from '../../store/store';
import { Caps, Seg, Switch } from '../parts';
import { Clashing, useRecorder, type Recorder } from './record';
import { Asking, Group, Row } from './rows';

const PAN_IDS = (Object.keys(CMDS) as CmdId[]).filter(isPan) as PanId[];

// ── 试一试的小画布 ─────────────────────────────

/** 几天一份，左右一直重复下去：画多少份都一样，走多远也走不到头 */
const SPAN = 640;
const COPIES = 5;
/** 每一天在哪、主干上面几张、下面几张 */
const DAYS = [
  [80, 2, 0],
  [236, 1, 2],
  [396, 3, 0],
  [552, 1, 1],
];
const CARD = { w: 116, h: 24, gap: 7, away: 20 };
const ZOOM = [0.5, 1.8];
/** 上下最多挪多远：主干总看得见 */
const TALL = 64;
/** 滚轮跟过去的快慢（毫秒） */
const FOLLOW = 60;

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

function Card({ x, y, short }: { x: number; y: number; short: boolean }) {
  return (
    <>
      <rect className="card" x={x - CARD.w / 2} y={y} width={CARD.w} height={CARD.h} rx="6" />
      <path className="words" d={`M${x - CARD.w / 2 + 12} ${y + CARD.h / 2}h${short ? 48 : 76}`} />
    </>
  );
}

const Day = ({ x, up, down }: { x: number; up: number; down: number }) => {
  const step = CARD.h + CARD.gap;
  return (
    <>
      <path className="stem" d={`M${x} ${up ? -CARD.away : 0}V${down ? CARD.away : 0}`} />
      {Array.from({ length: up }, (_, i) => (
        <Card key={i} x={x} y={-CARD.away - CARD.h - i * step} short={(i + x) % 3 === 0} />
      ))}
      {Array.from({ length: down }, (_, i) => (
        <Card key={-1 - i} x={x} y={CARD.away + i * step} short={i % 2 === 0} />
      ))}
      <circle className="day" cx={x} r="3" />
    </>
  );
};

/** 小画布现在看着哪里。cur 是画出来的，to 是要去的：滚轮一格一格的，平滑跟过去 */
function useTry() {
  const box = useRef<HTMLDivElement>(null);
  const world = useRef<SVGGElement>(null);
  const [used, setUsed] = useState(false);
  const [api] = useState(() => {
    // 一开始往右挪一点：左下角那句话不压着卡片
    const cur = { x: 36, y: 0, z: 1 };
    let to = { ...cur };
    let [raf, last] = [0, 0];
    const paint = () => {
      const span = SPAN * cur.z;
      world.current?.setAttribute('transform', `translate(${(((cur.x % span) + span) % span) - span} ${cur.y}) scale(${cur.z})`);
    };
    const tick = (now: number) => {
      const k = 1 - Math.exp(-(last ? Math.min(50, now - last) : 16) / FOLLOW);
      last = now;
      for (const a of ['x', 'y', 'z'] as const) cur[a] += (to[a] - cur[a]) * k;
      const near = Math.abs(to.x - cur.x) + Math.abs(to.y - cur.y) + Math.abs(to.z - cur.z) * 200 < 0.2;
      if (near) Object.assign(cur, to);
      paint();
      raf = near ? 0 : requestAnimationFrame(tick);
      if (near) last = 0;
    };
    const go = (next: typeof to, smooth: boolean) => {
      setUsed(true);
      to = { ...next, y: clamp(next.y, -TALL, TALL) };
      if (smooth) return void (raf ||= requestAnimationFrame(tick));
      cancelAnimationFrame(raf);
      [raf, last] = [0, 0];
      Object.assign(cur, to);
      paint();
    };
    return {
      paint,
      move: (dx: number, dy: number, smooth: boolean) => go({ ...to, x: to.x + dx, y: to.y + dy }, smooth),
      /** px、py：指针离主干起点多远，放大缩小时那一点不动 */
      zoom(px: number, py: number, by: number, smooth: boolean) {
        const z = clamp(to.z * by, ZOOM[0], ZOOM[1]);
        const k = z / to.z;
        go({ x: px - (px - to.x) * k, y: py - (py - to.y) * k, z }, smooth);
      },
      stop: () => cancelAnimationFrame(raf),
    };
  });

  useEffect(() => {
    api.paint();
    const el = box.current;
    if (!el) return;
    const roll = (e: WheelEvent) => {
      e.preventDefault();
      const m = moveOf(e, useStore.getState().wheel, held.ctrl);
      if (!('zoom' in m)) return api.move(m.dx, m.dy, m.smooth);
      const r = el.getBoundingClientRect();
      api.zoom(e.clientX - r.left, e.clientY - r.top - r.height * BASE, m.zoom, m.smooth);
    };
    el.addEventListener('wheel', roll, { passive: false });
    return () => {
      el.removeEventListener('wheel', roll);
      api.stop();
    };
  }, [api]);
  return { box, world, used, move: api.move };
}

/** 主干在小画布的多高：上面的卡片多，往下放一点 */
const BASE = 0.62;

type Try = ReturnType<typeof useTry>;

function TryBox({ it, tip }: { it: Try; tip: string }) {
  // 按着拖也能挪
  const last = useRef<[number, number]>([0, 0]);
  const grab = (e: React.PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    last.current = [e.clientX, e.clientY];
  };
  const drag = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
    it.move(e.clientX - last.current[0], e.clientY - last.current[1], false);
    last.current = [e.clientX, e.clientY];
  };
  return (
    <div className="try" ref={it.box} onPointerDown={grab} onPointerMove={drag} aria-hidden="true">
      <svg>
        <svg y={`${BASE * 100}%`} overflow="visible">
          <g ref={it.world}>
            <path className="line" d={`M0 0H${SPAN * COPIES}`} />
            {Array.from({ length: COPIES }, (_, n) => DAYS.map(([x, up, down]) => <Day key={`${n}-${x}`} x={n * SPAN + x} up={up} down={down} />))}
          </g>
        </svg>
      </svg>
      <span className={it.used ? 'try-tip off' : 'try-tip'}>{tip}</span>
    </div>
  );
}

// ── 往四边走的键 ─────────────────────────────

/** 按着的时候小画布跟着走，键帽亮着。给的是正按着哪几个键 */
function usePush(move: Try['move']): ReadonlySet<Combo> {
  const [down, setDown] = useState<ReadonlySet<Combo>>(new Set());
  useEffect(() => {
    let fast = false;
    const push = pusher(
      () => PACE[useStore.getState().pace] * (fast ? FAST : 1),
      (dx, dy) => move(dx, dy, false),
    );
    const held = new Map<string, Combo>();
    const show = () => setDown(new Set(held.values()));
    const onDown = (e: KeyboardEvent) => {
      fast = e.shiftKey;
      const { keys, roam } = useStore.getState();
      const key = keyOf(e);
      const id = roam && key ? panAt(keys, key) : null;
      if (!key || !id || refs.recording || e.ctrlKey || e.metaKey || e.altKey || isTyping(e.target)) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.repeat) return;
      held.set(e.code, key);
      push.push(e.code, PANS[id]);
      show();
    };
    const onUp = (e: KeyboardEvent) => {
      fast = e.shiftKey;
      push.lift(e.code);
      if (held.delete(e.code)) show();
    };
    const drop = () => {
      push.drop();
      held.clear();
      show();
    };
    window.addEventListener('keydown', onDown, true);
    window.addEventListener('keyup', onUp, true);
    window.addEventListener('blur', drop);
    return () => {
      push.stop();
      window.removeEventListener('keydown', onDown, true);
      window.removeEventListener('keyup', onUp, true);
      window.removeEventListener('blur', drop);
    };
  }, [move]);
  return down;
}

/** 四个方向各一个键，摆成键盘上的样子。at：第几套 */
function Pad({ rec, down, at }: { rec: Recorder; down: ReadonlySet<Combo>; at: number }) {
  const keys = useStore((s) => s.keys);
  return (
    <div className="pad">
      {PAN_IDS.map((id) => {
        const combo = keysOf(keys, id)[at];
        const on = rec.slot?.id === id && rec.slot.at === at;
        const name = cmdOf(id).name;
        // 「侧键后退」「Delete」：键帽就这么宽，字小一点才放得下
        const long = !on && /[^\x00-\xff]{3}|.{5}/.test(keyText(combo));
        return (
          <span key={id} className={['cap', id, on && 'recording', !combo && !on && 'empty', long && 'long', combo && down.has(combo) && 'down'].filter(Boolean).join(' ')}>
            <button type="button" title={`${name.split('：')[1]}（点一下，${combo ? '换一个' : '再加一个'}）`} aria-label={`${name}：${on ? '等着按' : keyText(combo) || '再加一个'}`} onClick={() => rec.start(id, at)}>
              {on ? '…' : combo ? <Caps combo={combo} /> : <Plus size={12} strokeWidth={1.75} />}
            </button>
            {on && combo && (
              <button type="button" className="cap-off" title="这个不要了" aria-label="这个不要了" onClick={rec.remove}>
                <X size={10} strokeWidth={2} />
              </button>
            )}
          </span>
        );
      })}
    </div>
  );
}

// ── 滚轮 ─────────────────────────────

const HOLDS: { hold: keyof Wheel; key: string }[] = [
  { hold: 'plain', key: '' },
  { hold: 'ctrl', key: 'Ctrl' },
  { hold: 'shift', key: 'Shift' },
];

function WheelRows() {
  const wheel = useStore((s) => s.wheel);
  return HOLDS.map(({ hold, key }) => {
    const name = key ? `按住 ${key} 滚` : '直接滚';
    return (
      <Row
        key={hold}
        also={name}
        name={
          key ? (
            <>
              按住 <kbd>{key}</kbd> 滚
            </>
          ) : (
            name
          )
        }
      >
        <Seg label={name} value={wheel[hold]} options={ROLLS} onPick={(to) => useStore.getState().setWheel(setRoll(wheel, hold, to))} />
      </Row>
    );
  });
}

export function Roam() {
  const roam = useStore((s) => s.roam);
  const pace = useStore((s) => s.pace);
  const wheel = useStore((s) => s.wheel);
  const keys = useStore((s) => s.keys);
  const asking = useContext(Asking).words.length > 0;
  const rec = useRecorder(true);
  const it = useTry();
  const down = usePush(it.move);
  const st = useStore.getState();
  const caps = PAN_IDS.map((id) => keyText(keysOf(keys, id)[0])).filter(Boolean);
  const same = pace === 'mid' && !PAN_IDS.some((id) => keys[id]) && HOLDS.every(({ hold }) => wheel[hold] === WHEEL[hold]);
  return (
    <>
      {!asking && <TryBox it={it} tip={roam && caps.length ? `在这里试：滚一滚，按住 ${caps.join(' ')}` : '在这里试：滚一滚'} />}
      <Group name="键盘">
        <Row name="画布漫游" note="按住下面的键推着画布走，松手滑一小段停下" also="WASD 平移">
          <Switch label="画布漫游" on={roam} onChange={st.setRoam} />
        </Row>
        <Row name="用哪几个键" note="点一下键帽再按；鼠标侧键也行" also="WASD 键位 方向" below={rec.hit && <Clashing rec={rec} />}>
          <div className={roam ? 'pads' : 'pads off'} inert={!roam}>
            {Array.from({ length: MOST }, (_, at) => (
              <Pad key={at} rec={rec} down={down} at={at} />
            ))}
          </div>
        </Row>
        <Row name="快慢" note={<>按住 <kbd>Shift</kbd> 走得更快</>} also="速度">
          <div className={roam ? undefined : 'off'} inert={!roam}>
            <Seg label="快慢" value={pace} options={PACES} onPick={st.setPace} />
          </div>
        </Row>
      </Group>
      <Group name="滚轮" className="roll" note="三样都留着：选了别处正用着的，那一处就和它对调。触控板两指捏合一直是缩放。">
        <WheelRows />
      </Group>
      <Group>
        <Row name="恢复默认" note={same ? '现在都是默认的' : '键、快慢、滚轮都变回原来的'}>
          <button
            type="button"
            className="btn"
            disabled={same}
            onClick={() => {
              st.setKeys(restore(keys, PAN_IDS, roam));
              st.setPace('mid');
              st.setWheel(WHEEL);
            }}
          >
            恢复
          </button>
        </Row>
      </Group>
    </>
  );
}
