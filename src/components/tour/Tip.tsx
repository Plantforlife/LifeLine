// 每一小步说的那句话。大的是现在要做的，小的补一句；做完了说一声成了什么样。

import { Check } from 'lucide-react';
import { capsOf, keysOf, type CmdId, type Combo } from '../../lib/keys';
import { dayLabel, daysBetween, todayKey } from '../../lib/dates';
import { titleText } from '../../model/types';
import { useStore } from '../../store/store';
import { FAR } from './sample';
import type { Act, Job } from './steps';

/** 大键帽：自己一下一下地按给人看（hold：按住不放），真按下去就亮着 */
function Key({ combo, hold }: { combo: Combo; hold?: boolean }) {
  const names = combo.split('+');
  return capsOf(combo).map((text, i) => (
    <kbd key={text} className="tour-key" data-key={names[i]} data-hold={hold || undefined}>
      {text === '`' ? <span className="tick">`</span> : text}
    </kbd>
  ));
}

/** 离今天近的说得口语一点 */
function when(date: string): string {
  const today = todayKey();
  const near = ['今天', '明天', '后天'][daysBetween(today, date)];
  return near ?? ` ${dayLabel(date, today)} `;
}

interface Words {
  say: React.ReactNode;
  more?: React.ReactNode;
}

function useWords(act: Act, job: Job, id: string, back: boolean): Words {
  const keys = useStore((s) => s.keys);
  const node = useStore((s) => s.nodes[id]);
  const far = useStore((s) => s.nodes[FAR]);
  const key = (cmd: CmdId, hold?: boolean) => <Key combo={keysOf(keys, cmd)[0]} hold={hold} />;
  const enter = <Key combo="Enter" />;
  switch (act) {
    case 'blank':
      return { say: '在这里双击', more: '点在哪一天底下，就记在哪一天' };
    case 'write':
      return { say: <>写点什么，按 {enter}</>, more: '比如：下班买花' };
    case 'open':
      return { say: <>按 {key('attrs')} 打开它的属性</>, more: keysOf(keys, 'attrs')[0] === '`' ? 'Esc 下面、1 左边那个键' : undefined };
    case 'field':
      return { say: '点「日期」这一行' };
    case 'date':
      return { say: <>写「明天」，按 {enter}</>, more: '周五、1/12、+3 这样写也认得' };
    case 'shut':
      return { say: <>按 {enter} 收起来</> };
    case 'pull':
      return {
        say: (
          <>
            按住 <Key combo="Ctrl" hold />，从它往外拖
          </>
        ),
        more: '拖出来的是它的子项',
      };
    case 'name':
      return { say: <>写点什么，按 {enter}</>, more: '比如：带上购物袋' };
    case 'go':
      return {
        say: (
          <>
            按住 {key(back ? 'panLeft' : 'panRight', true)} 往{back ? '回' : '右'}走
          </>
        ),
        more: far && `去找${when(far.date as string)}的「${titleText(far)}」`,
      };
    case 'home':
      return { say: <>按 {key('today')} 回到今天</>, more: '走多远都能一下子回来' };
    case 'drop':
      return { say: '把它拖进「未定」', more: '还没想好哪天做的，都放那里' };
    case 'place':
      return { say: '把「未定」放在哪边？', more: '点一个位置。以后设置里能改，拖它的标题条也行' };
    case 'done':
      return { say: { write: '记下了', attrs: node?.date ? `挪到${when(node.date)}了` : '放进未定了', child: '挂在它下面了', walk: '回来了', loose: '放好了' }[job] };
  }
}

export function Tip({ act, job, id, back, onSkip, onFix }: { act: Act; job: Job; id: string; back: boolean; onSkip: () => void; onFix: () => void }) {
  const { say, more } = useWords(act, job, id, back);
  return (
    <>
      <div className="tour-text" key={act} aria-live="polite">
        <div className="tour-say">
          {act === 'done' && <Check className="tour-ok" size={20} strokeWidth={2.5} />}
          {say}
        </div>
        {more && <div className="tour-more">{more}</div>}
      </div>
      {act === 'place' ? (
        <button type="button" className="btn primary" onClick={onFix}>
          就放这里
        </button>
      ) : (
        act !== 'done' && (
          <button type="button" className="link-btn" onClick={onSkip}>
            跳过这步
          </button>
        )
      )}
    </>
  );
}
