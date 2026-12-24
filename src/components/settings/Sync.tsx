// 设置里的「同步」：登录自己的服务器，手机和电脑看同一份。登录以后看得到对上了没有，能改密码、退出。
// 电脑网页也用它：那边一打开就要登录（web/DeskDoor.tsx），这里只剩登录以后的那几样。

import { useEffect, useState } from 'react';
import { isTauri } from '../../persist/env';
import { useStore } from '../../store/store';
import { changePassword } from '../../sync/net';
import { enter, leave, look, retry, syncText, unsafe, useSync, wake, wrongEntry, wrongPassword } from '../../sync/session';
import { LinkButton } from './About';
import { Group, Row, useHit } from './rows';

const text = (e: unknown) => (e instanceof Error ? e.message : String(e));

function Line({ label, ...rest }: { label: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className="sync-line">
      <span>{label}</span>
      <input className="text-input" spellCheck={false} {...rest} />
    </label>
  );
}

/** 交一张小表单：正在办、办砸了为什么 */
function useSubmit(job: (f: (name: string) => string) => Promise<string | null | void>) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const onSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (busy) return;
    const f = new FormData(e.currentTarget);
    setBusy(true);
    setError(null);
    try {
      setError((await job((name) => String(f.get(name) ?? ''))) ?? null);
    } catch (err) {
      setError(text(err));
    }
    setBusy(false);
  };
  return { error, setError, busy, form: { className: 'sync-form', onSubmit, onInput: () => setError(null), noValidate: true } };
}

const Say = ({ error }: { error: string | null }) =>
  error && (
    <p className="say bad" role="alert">
      {error}
    </p>
  );

/** 登录。那边还没有账号就变成建账号 */
function SignIn({ server, user }: { server: string; user: string | null }) {
  const [create, setCreate] = useState(false);
  const [addr, setAddr] = useState(server);

  const { error, setError, busy, form } = useSubmit(async (get) => {
    const typed = get('server').trim();
    if (!typed) return '还没填服务器地址';
    const [name, password] = [get('username').trim(), get('password')];
    const wrong = wrongEntry(name, password, create ? get('twice') : null);
    if (wrong) return wrong;
    const at = await look(typed);
    setAddr(at.server);
    if (create === at.registered) {
      setCreate(!at.registered);
      if (!at.registered) return '那边还没有账号：再填一遍密码，就建好了';
    }
    await enter({ server: at.server, name, password, create: !at.registered });
  });

  // 地址有了就先看看那边有没有账号，免得填完才说
  const peek = (typed: string) => {
    if (typed.trim())
      look(typed).then(
        (r) => {
          setCreate(!r.registered);
          setError(null);
        },
        (e) => setError(text(e)),
      );
  };
  useEffect(() => peek(server), []);

  return (
    <form {...form}>
      <Line label="服务器" name="server" placeholder="地址:端口" defaultValue={server} autoComplete="url" maxLength={200} onBlur={(e) => e.target.value !== addr && (setAddr(e.target.value), peek(e.target.value))} />
      <Line label="用户名" name="username" autoComplete="username" maxLength={40} defaultValue={user ?? ''} />
      <Line label="密码" name="password" type="password" autoComplete={create ? 'new-password' : 'current-password'} maxLength={200} />
      {create && <Line label="再填一遍" name="twice" type="password" autoComplete="new-password" maxLength={200} />}
      <Say error={error} />
      <button className="btn" type="submit" disabled={busy}>
        {busy ? '稍等…' : create ? '建账号' : '登录'}
      </button>
      {create && (
        <p className="say">
          手机和电脑都用这一个账号。
          {unsafe(addr) && '这个地址没有加密，别用和别处一样的密码。'}
        </p>
      )}
    </form>
  );
}

function Password({ user, onDone }: { user: string; onDone: () => void }) {
  const { error, busy, form } = useSubmit(async (get) => {
    const wrong = wrongPassword(get('old'), get('next'));
    if (wrong) return wrong;
    await changePassword(get('old'), get('next'));
    useStore.getState().showToast('密码改好了，别的设备要重新登录');
    onDone();
  });
  return (
    <form {...form}>
      <input type="text" name="username" autoComplete="username" value={user} readOnly hidden />
      <Line label="现在的" name="old" type="password" autoComplete="current-password" maxLength={200} autoFocus />
      <Line label="新密码" name="next" type="password" autoComplete="new-password" placeholder="至少 8 位" maxLength={200} />
      <Say error={error} />
      <button className="btn" type="submit" disabled={busy}>
        {busy ? '稍等…' : '改好了'}
      </button>
    </form>
  );
}

/** 桌面程序退出登录，数据还留在电脑上；网页退出会把这个浏览器里的清掉，先问一句 */
function Leave() {
  const waiting = useSync((s) => s.waiting);
  const [ask, setAsk] = useState(false);
  const [busy, setBusy] = useState(false);
  const { showToast } = useStore.getState();
  const out = async () => {
    setBusy(true);
    try {
      await leave();
      if (!isTauri) return location.reload();
    } catch (e) {
      showToast(isTauri ? text(e) : `${text(e)}，现在退不了`);
    }
    setBusy(false);
  };
  return (
    <Row
      name="退出登录"
      note={isTauri ? '数据还留在这台电脑上，只是不再和别的设备对' : '这个浏览器里的数据会清掉，服务器上的还在'}
      below={
        ask && (
          <div className="set-ask" role="alert">
            <span>{waiting ? '还有改动没送到服务器，退出就没了。' : '退出以后要重新登录才看得到。'}</span>
            <button type="button" className="link-btn danger" disabled={busy} onClick={out}>
              {busy ? '稍等…' : waiting ? '仍然退出' : '退出'}
            </button>
            <button type="button" className="link-btn" disabled={busy} onClick={() => setAsk(false)}>
              不退了
            </button>
          </div>
        )
      }
    >
      <button type="button" className="btn" disabled={busy || ask} onClick={isTauri ? out : () => setAsk(true)}>
        退出登录
      </button>
    </Row>
  );
}

function Door({ server, user }: { server: string; user: string | null }) {
  if (!useHit('登录 服务器 账号 用户名 密码')) return null;
  return (
    <div className="set-row">
      <SignIn server={server} user={user} />
    </div>
  );
}

export function Sync() {
  const s = useSync();
  const [pw, setPw] = useState(false);
  // 打开这一页就顺手对一次：连不上的也马上再试，不用等
  useEffect(() => wake(), []);

  const { user, server, phase } = s;
  if (user === undefined) return <p className="set-none only">这里是示例数据，不用同步</p>;
  if (!user)
    return (
      <Group name="登录" note="在自己一直开着的机器上架一个服务器，手机和电脑就看同一份。不登录，什么都不会传出去。" side={<LinkButton to="#手机电脑一起用">怎么架</LinkButton>}>
        <Door server={server} user={null} />
      </Group>
    );
  const bad = phase === 'bad' || phase === 'login' || phase === 'old';
  return (
    <>
      <Group name="账号">
        <Row
          name={user}
          also="账号 用户名 状态 再试"
          note={
            <span className={`sync-state${bad ? ' bad' : phase === 'ok' ? ' ok' : ''}`} role="status">
              {syncText(s)}
            </span>
          }
        >
          {(phase === 'away' || phase === 'bad') && (
            <button type="button" className="btn" onClick={retry}>
              再试
            </button>
          )}
        </Row>
        {phase === 'login' ? (
          <Door server={server} user={user} />
        ) : (
          <>
            {server && (
              <Row name="服务器" also="地址">
                <span className="path">{server.replace(/^https?:\/\//, '')}</span>
              </Row>
            )}
            <Row name="密码" note="改了以后，别的设备要重新登录" also="改密码" below={pw && <Password user={user} onDone={() => setPw(false)} />}>
              <button type="button" className="btn" aria-expanded={pw} onClick={() => setPw(!pw)}>
                {pw ? '不改了' : '改密码…'}
              </button>
            </Row>
          </>
        )}
        {phase !== 'login' && <Leave />}
      </Group>
    </>
  );
}
