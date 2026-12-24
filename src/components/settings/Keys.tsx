// 设置里的「快捷键」：一件事一行，每行两个位置，点一下再按就换好。

import { Plus, RotateCcw, X } from 'lucide-react';
import { useTips } from '../../hooks/useKey';
import { todayKey } from '../../lib/dates';
import { CMDS, GROUPS, keysOf, keyText, MOST, restore, type CmdId } from '../../lib/keys';
import { useStore } from '../../store/store';
import { Caps } from '../parts';
import { sampleNodes } from '../tour/sample';
import { Clashing, useRecorder, type Recorder } from './record';
import { Group, Row } from './rows';

const ALL = GROUPS.flatMap((g) => g.ids);
const SLOTS = Array.from({ length: MOST }, (_, i) => i);

const back = (ids: readonly CmdId[]) => {
  const { keys, roam, setKeys } = useStore.getState();
  setKeys(restore(keys, ids, roam));
};

function Slot({ rec, id, at }: { rec: Recorder; id: CmdId; at: number }) {
  const combo = useStore((s) => keysOf(s.keys, id)[at]);
  const on = rec.slot?.id === id && rec.slot.at === at;
  const name = CMDS[id].name;
  return (
    <span className={on ? 'key-slot recording' : 'key-slot'}>
      <button
        type="button"
        className="key"
        title={combo ? '点一下，换一个' : '再加一个'}
        aria-label={`${name}：${on ? '等着按' : combo ? keyText(combo) : '再加一个'}`}
        onClick={() => rec.start(id, at)}
      >
        {on ? <span className="key-wait">{rec.held ? `${rec.held}…` : '按一下'}</span> : combo ? <Caps combo={combo} /> : <Plus className="key-none" size={12} strokeWidth={1.75} />}
      </button>
      {on && combo && (
        <button type="button" className="icon-btn small" title="这个不要了" aria-label="这个不要了" onClick={rec.remove}>
          <X size={14} strokeWidth={1.5} />
        </button>
      )}
    </span>
  );
}

function KeyRow({ rec, id }: { rec: Recorder; id: CmdId }) {
  const keys = useStore((s) => keysOf(s.keys, id));
  const changed = useStore((s) => !!s.keys[id]);
  return (
    <Row name={CMDS[id].name} also={keys.flatMap((k) => [k, keyText(k)]).join(' ')} below={rec.hit?.id === id && <Clashing rec={rec} />}>
      {changed && (
        <button type="button" className="icon-btn small key-back" title={`变回 ${CMDS[id].keys.map(keyText).join('、')}`} aria-label={`${CMDS[id].name}：变回原来的`} onClick={() => back([id])}>
          <RotateCcw size={13} strokeWidth={1.5} />
        </button>
      )}
      {SLOTS.map((at) => (
        <Slot key={at} rec={rec} id={id} at={at} />
      ))}
    </Row>
  );
}

export function Keys() {
  const rec = useRecorder();
  const changed = useStore((s) => ALL.filter((id) => s.keys[id]).length);
  const tip = useTips();
  return (
    <>
      <Group>
        <Row name="操作速查" note="鼠标怎么点、怎么拖，打字的时候按什么">
          <button type="button" className="btn" title={tip('help', '打开')} onClick={() => useStore.getState().setHelp(true)}>
            打开
          </button>
        </Row>
        <Row name="新手教程" note="拿一份示例从头练一遍，不动你自己的" also="教学 引导 帮助 上手 练习">
          <button type="button" className="btn" onClick={() => useStore.getState().startTour(sampleNodes(todayKey()))}>
            再练一遍
          </button>
        </Row>
        <Row name="恢复默认" note={changed ? `改过 ${changed} 个` : '现在都是默认的'}>
          <button type="button" className="btn" disabled={!changed} onClick={() => back(ALL)}>
            全部恢复
          </button>
        </Row>
      </Group>
      <p className="set-lead">点一下再按，每件事能放两个：组合键、单按一下 Ctrl Alt Shift、鼠标的中键和侧键都行。</p>
      {GROUPS.map((g) => (
        <Group key={g.name} name={g.name} className="tight">
          {g.ids.map((id) => (
            <KeyRow key={id} rec={rec} id={id} />
          ))}
        </Group>
      ))}
    </>
  );
}
