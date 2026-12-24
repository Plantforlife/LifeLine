// 设置里一行一项的样子。搜索也在这里：每一行自己看对不对得上，对不上就不出来；搜出来的就是真的控件，当场能改。

import { createContext, useContext } from 'react';
import { findPinyin, pinyinWord, type PinyinWord } from '../../lib/pinyin';
import { fold } from '../../lib/search';
import { Drawer } from '../parts';

interface Word {
  s: string;
  py: PinyinWord | null;
}

/** 在搜什么。under：外面几层叫什么名字，搜「滚轮」，滚轮那一组的都出来 */
export const Asking = createContext<{ words: Word[]; under: string }>({ words: [], under: '' });

/** 搜的是一个组合键（ctrl f、Ctrl+Shift+Z）：整个对，不当成几个词，也不当成拼音 */
const COMBO = /^((ctrl|alt|shift|win)[\s+]+)+\S+$/;

export function wordsOf(text: string): Word[] {
  const t = fold(text).trim();
  if (COMBO.test(t)) return [{ s: t.split(/[\s+]+/).join('+'), py: null }];
  return t
    .split(/\s+/)
    .filter(Boolean)
    .map((s) => ({ s, py: pinyinWord(s) }));
}

/** 没在搜，或者对得上 */
export function useHit(text: string): boolean {
  const { words, under } = useContext(Asking);
  const all = fold(`${under} ${text}`);
  return words.every(({ s, py }) => all.includes(s) || (!!py && !!findPinyin(all, py, true)));
}

const text = (...xs: React.ReactNode[]) => xs.filter((x) => typeof x === 'string').join(' ');

interface RowProps {
  name: React.ReactNode;
  /** 名字下面那句小字 */
  note?: React.ReactNode;
  /** 搜的时候，还能用哪些字找到它 */
  also?: string;
  /** 右边的控件 */
  children?: React.ReactNode;
  /** 在这一行下面展开的：要再问一句的、要填的 */
  below?: React.ReactNode;
}

export function Row({ name, note, also, children, below }: RowProps) {
  if (!useHit(text(name, note, also))) return null;
  return (
    <div className="set-row">
      <div className="set-line">
        <div className="set-text">
          <div className="set-name">{name}</div>
          {note && <div className="set-note">{note}</div>}
        </div>
        {children && <div className="set-ctl">{children}</div>}
      </div>
      <Drawer className="set-fold">{below && <div className="set-below">{below}</div>}</Drawer>
    </div>
  );
}

interface GroupProps {
  name?: string;
  note?: React.ReactNode;
  /** 标题右边的按钮 */
  side?: React.ReactNode;
  className?: string;
  children: React.ReactNode;
}

export function Group({ name = '', note, side, className = '', children }: GroupProps) {
  const { words, under } = useContext(Asking);
  return (
    <section className={`set-group ${className}`}>
      {(name || side) && (
        <header>
          <h3>{name}</h3>
          {side}
        </header>
      )}
      {note && <p className="set-lead">{note}</p>}
      <Asking value={{ words, under: `${under} ${name}` }}>{children}</Asking>
    </section>
  );
}
