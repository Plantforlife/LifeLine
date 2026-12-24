import { useState } from 'react';
import { DOCK_NAMES } from '../../lib/dock';
import { askNotify, canNotify, mayNotify } from '../../lib/notify';
import { useStore, type ThemePref } from '../../store/store';
import { DockPicker } from '../DockPicker';
import { Switch } from '../parts';
import { Group, Row } from './rows';

const LOOKS: { v: ThemePref; name: string }[] = [
  { v: 'system', name: '跟随系统' },
  { v: 'light', name: '浅色' },
  { v: 'dark', name: '深色' },
];

/** 一扇小窗：主干、几天、几张卡片。颜色是写死的，现在用哪个主题，看着都一样 */
const Look = ({ as }: { as: 'light' | 'dark' }) => (
  <svg className={`look ${as}`} viewBox="0 0 112 68" aria-hidden="true">
    <path className="page" d="M0 0h112v68H0z" />
    <path className="bar" d="M0 0h112v9H0z" />
    <path className="line" d="M0 42.5h112M22 42V31M56 42V20M56 43v13M92 42V31" />
    <rect className="card" x="8" y="24" width="28" height="9" rx="2.5" />
    <rect className="card" x="42" y="15" width="28" height="9" rx="2.5" />
    <rect className="card" x="42" y="27" width="28" height="9" rx="2.5" />
    <rect className="card" x="42" y="51" width="28" height="9" rx="2.5" />
    <rect className="card" x="78" y="24" width="28" height="9" rx="2.5" />
    <circle className="day" cx="22" cy="42.5" r="2" />
    <circle className="day" cx="92" cy="42.5" r="2" />
    <circle className="now" cx="56" cy="42.5" r="3" />
  </svg>
);

function Looks() {
  const value = useStore((s) => s.themePref);
  const pick = useStore.getState().setThemePref;
  const at = LOOKS.findIndex((l) => l.v === value);
  return (
    <div
      className="looks"
      role="radiogroup"
      aria-label="主题"
      onKeyDown={(e) => {
        const to = LOOKS[at + (e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : NaN)];
        if (!to) return;
        e.preventDefault();
        pick(to.v);
        e.currentTarget.querySelectorAll('button')[LOOKS.indexOf(to)].focus();
      }}
    >
      {LOOKS.map(({ v, name }) => (
        <button key={v} type="button" role="radio" aria-checked={v === value} tabIndex={v === value ? 0 : -1} onClick={() => pick(v)}>
          <span className="look-pic">
            <Look as={v === 'dark' ? 'dark' : 'light'} />
            {v === 'system' && <Look as="dark" />}
          </span>
          {name}
        </button>
      ))}
    </div>
  );
}

/** 网页要先问过用户才能发通知，加密的地址才发得了 */
function Notify() {
  const on = useStore((s) => s.notifyAtTime);
  const [may, setMay] = useState(mayNotify);
  const [no, setNo] = useState(false);
  const change = async (want: boolean) => {
    const ok = !want || (await askNotify());
    setNo(!ok);
    setMay(mayNotify());
    if (ok) useStore.getState().setNotifyAtTime(want);
  };
  return (
    <Row name="到时刻发系统通知" note={no ? '浏览器没让发：点地址栏左边的图标，可以改' : '写了时刻的待办、日程，到点提醒一声'} also="提醒">
      <Switch label="到时刻发系统通知" on={on && may} onChange={change} />
    </Row>
  );
}

export function General() {
  const showProgress = useStore((s) => s.showProgress);
  const at = useStore((s) => s.dock);
  return (
    <>
      <Group name="外观">
        <Row name="主题" also="跟随系统 浅色 深色 颜色">
          <Looks />
        </Row>
        <Row name="未定靠在哪里" note={`现在在${DOCK_NAMES[at]}。点小窗里的位置，或者按住它的标题条拖过去`} also="未定栏 面板 位置 靠边 左上 右上 左下 右下 上边 下边 左边 右边">
          <DockPicker />
        </Row>
        <Row name="父节点上写着子项的进度" note="做完几个、一共几个">
          <Switch label="父节点上写着子项的进度" on={showProgress} onChange={useStore.getState().setShowProgress} />
        </Row>
      </Group>
      {canNotify && (
        <Group name="通知">
          <Notify />
        </Group>
      )}
    </>
  );
}
