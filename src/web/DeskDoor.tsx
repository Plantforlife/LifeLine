// 电脑网页的登录。长得就是时间轴上的今天：日期牌、主干、一格一格的位置都和画布上一样，
// 登录好了主干和日期牌还在原处，换成真的那些天。

import { L } from '../layout/constants';
import { branchPath } from '../layout/layout';
import { retry, unsafe } from '../sync/session';
import { useDoor } from './useDoor';

/** 一格多高：和一行字的卡片一样 */
const ROW = 36;

/** 从主干长下来、连到每一格的那根线 */
function Spine({ rows }: { rows: number }) {
  const at = Array.from({ length: rows }, (_, i) => ({ x: L.SPINE_GAP, y: L.TRUNK_GAP + i * (ROW + L.V_GAP) + ROW / 2 }));
  return (
    <>
      <svg className="links">
        <path d={branchPath(0, 0, at, 1)} />
      </svg>
      <span className="joint today" />
    </>
  );
}

function Cell({ label, ...rest }: { label: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className="door-cell">
      <span>{label}</span>
      <input spellCheck={false} {...rest} />
    </label>
  );
}

export function DeskDoor({ leaving }: { leaving: boolean }) {
  const { step, create, expired, user, busy, error, ask, form } = useDoor();
  return (
    <div className={`door${leaving ? ' out' : ''}`}>
      <header className="topbar">
        <div className="brand">
          <span className="logo" aria-hidden="true" />
          LifeLine
        </div>
      </header>
      <div className="door-in">
        <div className="trunk" />
        {step === 'form' && (
          <form className="door-day" key={String(create)} {...form}>
            <span className="pill today">{create ? '建账号' : expired ? '重新登录' : '登录'}</span>
            <div className="frame today" />
            <Spine rows={create ? 3 : 2} />
            <Cell label="用户名" name="username" autoComplete="username" maxLength={40} defaultValue={expired ? (user ?? '') : ''} autoFocus={!expired} />
            <Cell label="密码" name="password" type="password" autoComplete={create ? 'new-password' : 'current-password'} maxLength={200} autoFocus={expired} />
            {create && <Cell label="再填一遍" name="twice" type="password" autoComplete="new-password" maxLength={200} />}
            <button className="door-go" type="submit" disabled={busy}>
              {busy ? '稍等…' : create ? '建好，进去' : '登录'}
            </button>
            {error && (
              <p className="say bad" role="alert">
                {error}
              </p>
            )}
            {create && !error && (
              <p className="say">
                手机和电脑都用这一个账号。
                {unsafe(location.origin) && '现在的地址没有加密，别用和别处一样的密码。'}
              </p>
            )}
            {expired && !error && <p className="say">登录过期了。没同步的改动还在这个浏览器里，登录后接着送。</p>}
          </form>
        )}
        {(step === 'away' || step === 'taking') && (
          <div className="door-day" key={step}>
            <span className="pill">{step === 'away' ? error : error ? '没拿到' : '同步中'}</span>
            <p className="say" role="status">
              {step === 'away' ? '看看网络，还有服务器是不是开着。' : (error ?? '正在拿你的数据…')}
            </p>
            {error && (
              <button className="door-go" type="button" onClick={step === 'away' ? ask : retry}>
                再试一次
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
