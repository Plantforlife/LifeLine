// 登录页要办的事：那边有没有账号、填得对不对、登录以后拿第一份数据。
// 手机、电脑的登录页各长各的样子，办的是同一件事。

import { useCallback, useEffect, useState } from 'react';
import { enter, look, useSync, wrongEntry } from '../sync/session';

const text = (e: unknown) => (e instanceof Error ? e.message : String(e));

export interface DoorState {
  /** blank 还没问到那边有没有账号；away 问不到；form 填用户名和密码；taking 登录好了，在拿第一份数据 */
  step: 'blank' | 'away' | 'form' | 'taking';
  /** 那边还没有账号：建一个 */
  create: boolean;
  /** 登录过期了：再登录一次 */
  expired: boolean;
  /** 上次登录的是谁 */
  user: string | null;
  /** 正在登录 */
  busy: boolean;
  /** 不对在哪 */
  error: string | null;
  /** 再问一次那边在不在 */
  ask: () => void;
  /** 直接放在 form 上 */
  form: { onSubmit: (e: React.FormEvent<HTMLFormElement>) => void; onInput: () => void; noValidate: true };
}

export function useDoor(): DoorState {
  const user = useSync((s) => s.user) ?? null;
  const known = useSync((s) => s.user !== undefined);
  const expired = useSync((s) => s.phase === 'login');
  const stuck = useSync((s) => s.error);
  /** 那边有没有账号。null：还没问到 */
  const [registered, setRegistered] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const ask = useCallback(() => {
    setError(null);
    look().then((r) => setRegistered(r.registered), (e) => setError(text(e)));
  }, []);
  useEffect(() => {
    if (known && !user) ask();
  }, [known, user, ask]);

  // 登录好了，正在拿第一份：一般一眨眼就好，慢了才说
  const taking = !!user && !expired;
  const [late, setLate] = useState(false);
  useEffect(() => {
    setLate(false);
    if (!taking) return setBusy(false);
    const t = setTimeout(() => setLate(true), 700);
    return () => clearTimeout(t);
  }, [taking]);

  const create = !expired && registered === false;
  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (busy) return;
    const f = new FormData(e.currentTarget);
    const [name, password, twice] = ['username', 'password', 'twice'].map((k) => String(f.get(k) ?? ''));
    const wrong = wrongEntry(name.trim(), password, create ? twice : null);
    setError(wrong);
    if (wrong) {
      const empty = [...e.currentTarget.querySelectorAll('input')].find((i) => !i.value);
      empty?.focus();
      return;
    }
    setBusy(true);
    try {
      await enter({ server: '', name: name.trim(), password, create });
      (document.activeElement as HTMLElement | null)?.blur?.();
    } catch (err) {
      setBusy(false);
      setError(text(err));
      // 刚好在别处建过了：换成登录
      if (create && (err as { status?: number }).status === 409) setRegistered(true);
    }
  };

  return {
    step: taking && (late || stuck) ? 'taking' : expired || registered !== null ? 'form' : error ? 'away' : 'blank',
    create,
    expired,
    user,
    busy,
    error: taking ? stuck : error,
    ask,
    form: { onSubmit: submit, onInput: () => setError(null), noValidate: true },
  };
}
