// 改一个键：点一下，等着按；和别的事撞上了就问一句。快捷键、画布漫游两页都用。
// 单按一下 Ctrl 这些、鼠标的中键和侧键，在 hooks/presses.ts 里已经变成按键了，这里一样收。

import { useEffect, useState } from 'react';
import { bind, clashes, comboOf, isPan, keyOf, keysOf, keyText, unbind, type Clash, type CmdId, type Combo, type KeyMap } from '../../lib/keys';
import { refs } from '../../store/refs';
import { useStore } from '../../store/store';

/** 哪件事的第几个（超出去就是再加一个） */
interface Slot {
  id: CmdId;
  at: number;
}

/** 按下的已经有人用了 */
interface Hit extends Slot {
  combo: Combo;
  with: Clash[];
}

export interface Recorder {
  /** 正等着按哪一个 */
  slot: Slot | null;
  /** 已经按住的（Ctrl、Shift……）：按下去要看得见有反应 */
  held: string;
  /** 撞上了，等着回答 */
  hit: Hit | null;
  start(id: CmdId, at: number): void;
  /** 正在改的这个不要了 */
  remove(): void;
  /** 撞上的让出来，给它用 */
  take(): void;
  forget(): void;
}

const change = (f: (map: KeyMap, roam: boolean) => KeyMap) => {
  const { keys, roam, setKeys } = useStore.getState();
  setKeys(f(keys, roam));
};

/** 按下了 combo：没人用就换好，有人用就先问 */
function put({ id, at }: Slot, combo: Combo): Hit | null {
  const { keys, roam } = useStore.getState();
  const old = keysOf(keys, id)[at];
  if (old === combo) return null;
  const hit = clashes(keys, id, combo, roam);
  if (!hit.length) {
    change((m) => bind(m, id, at, combo, roam));
    return null;
  }
  // 漫游的几个方向之间：直接对调，不用问
  if (isPan(id) && hit.every((c) => isPan(c.id))) {
    const other = hit[0].id;
    const its = keysOf(keys, other).indexOf(combo);
    change((m) => {
      const next = bind(m, id, at, combo, roam);
      return old ? bind(next, other, its, old, roam) : next;
    });
    return null;
  }
  return { id, at, combo, with: hit };
}

/** single：只收单独一个能按住的键（画布漫游用） */
export function useRecorder(single = false): Recorder {
  const [slot, setSlot] = useState<Slot | null>(null);
  const [held, setHeld] = useState('');
  const [hit, setHit] = useState<Hit | null>(null);
  const stop = () => {
    setSlot(null);
    setHeld('');
  };

  useEffect(() => {
    if (!slot) return;
    refs.recording = true;
    // 按下的全归这里：别的快捷键、浏览器自己的都先别动
    const down = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.repeat) return;
      if (e.key === 'Escape' && slot.id !== 'cancel') return stop();
      const mods = [(e.ctrlKey || e.metaKey) && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift'].filter(Boolean).join('+');
      const combo = single ? keyOf(e) : comboOf(e);
      if (!combo) return setHeld(single ? '' : mods);
      if (single && (mods || combo === 'MouseMid')) return;
      setHit(put(slot, combo));
      stop();
    };
    const up = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopImmediatePropagation();
      setHeld('');
    };
    const away = (e: PointerEvent) => {
      if (e.button !== 1 && !(e.target as HTMLElement).closest('.recording')) stop();
    };
    window.addEventListener('keydown', down, true);
    window.addEventListener('keyup', up, true);
    window.addEventListener('pointerdown', away, true);
    window.addEventListener('blur', stop);
    return () => {
      refs.recording = false;
      window.removeEventListener('keydown', down, true);
      window.removeEventListener('keyup', up, true);
      window.removeEventListener('pointerdown', away, true);
      window.removeEventListener('blur', stop);
    };
  }, [slot, single]);

  return {
    slot,
    held,
    hit,
    start(id, at) {
      setHit(null);
      setSlot({ id, at });
    },
    remove() {
      if (!slot) return;
      const combo = keysOf(useStore.getState().keys, slot.id)[slot.at];
      if (combo) change((m) => unbind(m, slot.id, combo));
      stop();
    },
    take() {
      if (hit) change((m, roam) => bind(m, hit.id, hit.at, hit.combo, roam));
      setHit(null);
    },
    forget: () => setHit(null),
  };
}

/** 已经有人用了：给它用，还是算了 */
export function Clashing({ rec }: { rec: Recorder }) {
  if (!rec.hit) return null;
  const { combo, with: others } = rec.hit;
  return (
    <div className="set-ask" role="alert">
      <span>
        {keyText(combo)} 现在是「{others.map((c) => c.name).join('」「')}」
      </span>
      <button type="button" className="link-btn strong" onClick={rec.take}>
        给它用
      </button>
      <button type="button" className="link-btn" onClick={rec.forget}>
        算了
      </button>
    </div>
  );
}
