import { describe, expect, it } from 'vitest';
import { renameKeys } from './oldName';

const fake = (init: Record<string, string>) => {
  const m = new Map(Object.entries(init));
  return {
    m,
    get length() {
      return m.size;
    },
    key: (i: number) => [...m.keys()][i] ?? null,
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  };
};

describe('旧名字的界面设置', () => {
  it('改成新名字接着用，别的键不动', () => {
    const s = fake({ 'lifelist.settings': '{"themePref":"light"}', 'lifelist.fired': '{}', other: '1' });
    renameKeys(s);
    expect(Object.fromEntries(s.m)).toEqual({ 'lifeline.settings': '{"themePref":"light"}', 'lifeline.fired': '{}', other: '1' });
  });

  it('新名字的已经有了就以新的为准', () => {
    const s = fake({ 'lifelist.settings': 'old', 'lifeline.settings': 'new' });
    renameKeys(s);
    expect(Object.fromEntries(s.m)).toEqual({ 'lifeline.settings': 'new' });
  });
});
