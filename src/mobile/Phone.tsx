// 外壳：时间轴铺满，上下各一条栏，别的都是盖在上面的层。

import { Component, useEffect, useRef } from 'react';
import { Plus } from 'lucide-react';
import { useStore } from '../store/store';
import { Toast } from '../components/Toast';
import { Dialog } from '../components/Dialog';
import { useInside, useMoved } from '../web/live';
import { Dock, Head, Keybar } from './Bars';
import { CalendarPane } from './Calendar';
import { CardShape } from './Card';
import { Door } from './Door';
import { useLinger } from '../hooks/useLinger';
import { Menu } from './Menu';
import { Sheets } from './Sheet';
import { Timeline } from './Timeline';
import { redo, undo } from './edit';
import { reset } from './pages';
import { ghostRef } from './touch';
import { useUI } from './ui';
import { useKeyboard } from './viewport';

/** 拖着的影子 */
function Ghost() {
  const drag = useUI((s) => s.drag);
  const over = useUI((s) => s.overTray);
  if (!drag) return null;
  const style = { width: drag.box.w, transformOrigin: `${drag.gx}px 0`, '--lift': `${drag.lift}px` } as React.CSSProperties;
  return (
    <div className="ghost" ref={ghostRef}>
      <div className={`ghost-in${over ? ' over' : ''}${drag.box.h > 100 ? ' tall' : ''}`} style={style}>
        {drag.id ? (
          <CardShape id={drag.id} />
        ) : (
          <div className="card new">
            <Plus size={16} strokeWidth={1.8} />
            新的一条
          </div>
        )}
        {drag.extra > 0 && <span className="more">+{drag.extra}</span>}
      </div>
    </div>
  );
}

function Broken({ title = '出了点问题', message, again = '重新打开' }: { title?: string; message: string; again?: string }) {
  return (
    <div className="broken" role="alert">
      <b>{title}</b>
      <p>{message}</p>
      <button onClick={() => location.reload()}>{again}</button>
    </div>
  );
}

/** 画到一半出错：不留一片空白 */
class Guard extends Component<{ children: React.ReactNode }, { error: string | null }> {
  state = { error: null as string | null };
  static getDerivedStateFromError(e: unknown) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
  render() {
    return this.state.error === null ? this.props.children : <Broken message={this.state.error} />;
  }
}

/** 状态栏的颜色跟着页面走。iOS 26 起它只看页面的底色，不看这里写的，但这里一改它就重新取一次色 */
function paintBar() {
  const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (meta) meta.content = getComputedStyle(document.documentElement).getPropertyValue('--page').trim();
}

function Screen() {
  const shell = useRef<HTMLDivElement>(null);
  const ready = useKeyboard(shell);
  const loaded = useStore((s) => s.loaded);
  const failed = useStore((s) => s.loadError);
  const typing = useStore((s) => !!s.editingId && !s.quickId);
  const theme = useStore((s) => s.themePref);
  const ask = useLinger(useStore((s) => (s.dialog ? 'ask' : null)), 200);
  const first = useRef(true);
  const inside = useInside();
  const door = useLinger(inside ? null : 'door', 300);
  const page = useUI((s) => s.page);
  const side = useUI((s) => s.side);
  useEffect(() => (inside ? undefined : reset()), [inside]);

  // 换深浅色：整页淡过去
  useEffect(() => {
    const apply = () => {
      document.documentElement.dataset.theme = theme;
      paintBar();
    };
    if (first.current) {
      first.current = false;
      apply();
    } else if (document.startViewTransition) document.startViewTransition(apply).ready.catch(() => {});
    else apply();
  }, [theme]);

  // 跟随系统时，系统换了深浅色也要跟着
  useEffect(() => {
    const light = matchMedia('(prefers-color-scheme: light)');
    light.addEventListener('change', paintBar);
    return () => light.removeEventListener('change', paintBar);
  }, []);

  if (useMoved())
    return (
      <div className="phone" ref={shell}>
        <Broken title="在另一个窗口里开着" message="两个窗口一起改会互相盖掉。" again="在这里用" />
      </div>
    );
  return (
    <div className="phone" ref={shell} data-page={page}>
      {failed && <Broken message={failed} />}
      {inside && (
        <>
          {loaded && !failed && <Timeline page="time" />}
          {loaded && !failed && side && <Timeline page="undated" />}
          <Head />
          {loaded && (typing ? <Keybar ready={ready} /> : <Dock />)}
          <CalendarPane />
          <Sheets />
          <Menu />
          <Ghost />
          {ask.shown && (
            <div className={`layer ask${ask.leaving ? ' out' : ''}`}>
              <div className="veil" onClick={() => useStore.getState().cancelDialog()} />
              <Dialog />
            </div>
          )}
        </>
      )}
      {!failed && door.shown && <Door leaving={door.leaving} />}
      <Toast undo={undo} redo={redo} />
    </div>
  );
}

export const Phone = () => (
  <Guard>
    <Screen />
  </Guard>
);
