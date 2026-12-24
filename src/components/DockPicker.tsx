// 一扇小窗：点哪个角、哪条边，未定就靠到哪里。设置和新手教程里都是它。

import { DOCKS, DOCK_NAMES, dockX, dockY, stepDock } from '../lib/dock';
import { useStore } from '../store/store';

const STEP: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

export function DockPicker() {
  const at = useStore((s) => s.dock);
  const pick = useStore.getState().setDock;
  return (
    <div
      className="docks"
      role="radiogroup"
      aria-label="未定靠在哪里"
      onKeyDown={(e) => {
        const d = STEP[e.key];
        if (!d) return;
        e.preventDefault();
        const to = stepDock(at, ...d);
        pick(to);
        e.currentTarget.querySelector<HTMLElement>(`[data-at="${to}"]`)?.focus();
      }}
    >
      <svg viewBox="0 0 156 90" aria-hidden="true">
        <path d="M0 45h156M34 45v-12M78 45v14M122 45v-12" />
        <rect x="18" y="24" width="32" height="9" rx="2.5" />
        <rect x="62" y="59" width="32" height="9" rx="2.5" />
        <rect x="106" y="24" width="32" height="9" rx="2.5" />
        <circle cx="78" cy="45" r="2.5" />
      </svg>
      <i style={{ '--x': dockX(at), '--y': dockY(at) } as React.CSSProperties} />
      {DOCKS.map((d) => (
        <button
          key={d}
          type="button"
          role="radio"
          aria-checked={d === at}
          aria-label={DOCK_NAMES[d]}
          title={DOCK_NAMES[d]}
          data-at={d}
          tabIndex={d === at ? 0 : -1}
          style={{ gridArea: `${dockY(d) * 2 + 1} / ${dockX(d) * 2 + 1}` }}
          onClick={() => pick(d)}
        />
      ))}
    </div>
  );
}
