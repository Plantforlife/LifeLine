// 设置里的「同步」和「改密码」两页：登录着的是谁、和服务器对上了没有，能改密码、退出。

import { useEffect, useRef, useState } from 'react';
import { ChevronRight, KeyRound, LogOut, RefreshCw } from 'lucide-react';
import { useStore } from '../store/store';
import { changePassword } from '../sync/net';
import { leave, retry, syncText, useSync, wake, wrongPassword } from '../sync/session';
import { nextEmpty } from '../web/hooks';

const text = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function Password({ onDone }: { onDone: () => void }) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (busy) return;
    const f = new FormData(e.currentTarget);
    const [old, next] = ['old', 'next'].map((k) => String(f.get(k) ?? ''));
    const wrong = wrongPassword(old, next);
    setError(wrong);
    if (wrong) return;
    setBusy(true);
    try {
      await changePassword(old, next);
      useStore.getState().showToast('密码改好了，别的设备要重新登录');
      onDone();
    } catch (err) {
      setError(text(err));
      setBusy(false);
    }
  };
  return (
    <form className="pw" onSubmit={submit} onKeyDown={nextEmpty} onInput={() => setError(null)} noValidate>
      <input type="text" name="username" autoComplete="username" value={useSync.getState().user ?? ''} readOnly hidden />
      <input className="in" name="old" type="password" autoComplete="current-password" placeholder="现在的密码" maxLength={200} enterKeyHint="next" autoFocus />
      <input className="in" name="next" type="password" autoComplete="new-password" placeholder="新密码，至少 8 位" maxLength={200} enterKeyHint="done" />
      {error && (
        <p className="say bad" role="alert">
          {error}
        </p>
      )}
      <button className="go slim" type="submit" disabled={busy}>
        {busy ? '稍等…' : '改好了'}
      </button>
    </form>
  );
}

export function Account({ onPassword }: { onPassword: () => void }) {
  const s = useSync();
  /** 退出前再问一次；没送完的要说清楚 */
  const [sure, setSure] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const busy = useRef(false);
  // 打开这一页就顺手对一次：连不上的也马上再试，不用等
  useEffect(() => wake(), []);
  if (!s.user) return null;

  const out = async () => {
    if (!sure) return setSure(true);
    if (busy.current) return;
    busy.current = true;
    try {
      await leave();
      location.reload();
    } catch (e) {
      setError(`${text(e)}，现在退不了`);
      setSure(false);
    }
    busy.current = false;
  };
  return (
    <div className="acct">
      <div className="f">
        <span className="cut">{s.user}</span>
        <span className={`f-note${s.phase === 'bad' ? ' bad' : ''}`} role="status">
          {syncText(s)}
        </span>
      </div>
      {(s.phase === 'away' || s.phase === 'bad') && (
        <button className="item" onClick={retry}>
          <RefreshCw size={17} strokeWidth={1.6} />
          再试一次
        </button>
      )}
      <button className="item" onClick={onPassword}>
        <KeyRound size={17} strokeWidth={1.6} />
        改密码
        <ChevronRight className="more" size={16} strokeWidth={1.8} />
      </button>
      <button className="item danger" onClick={out}>
        <LogOut size={17} strokeWidth={1.6} />
        {!sure ? '退出登录' : s.waiting ? '还有改动没送到服务器，退出就没了。仍然退出' : '再点一次退出，这台手机上的数据会清掉'}
      </button>
      {error && <p className="say bad">{error}</p>}
    </div>
  );
}
