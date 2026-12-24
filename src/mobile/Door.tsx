// 登录。长得就是时间轴上的一天，每一格挂在主干上；登录好了主干还在原处，换成真的那些天。

import { retry, unsafe } from '../sync/session';
import { useDoor } from '../web/useDoor';
import { keepFocus, nextEmpty } from '../web/hooks';

function Cell({ label, ...rest }: { label: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className="blank">
      <i className="tick" />
      <span>{label}</span>
      <input spellCheck={false} autoCapitalize="none" autoCorrect="off" {...rest} />
    </label>
  );
}

export function Door({ leaving }: { leaving: boolean }) {
  const { step, create, expired, user, busy, error, ask, form } = useDoor();
  return (
    <div className={`door${leaving ? ' out' : ''}`}>
      <h1>LifeLine</h1>
      <div className="door-in">
        {step === 'taking' && (
          <>
            <span className="pill">{error ? '没拿到' : '同步中'}</span>
            <p className="say" role="status">
              {error ?? '正在拿你的数据…'}
            </p>
            {error && (
              <button className="go" type="button" onClick={retry}>
                再试一次
              </button>
            )}
          </>
        )}
        {step === 'form' && (
          <form {...form} onKeyDown={nextEmpty}>
            <span className="pill today">{create ? '建账号' : expired ? '重新登录' : '登录'}</span>
            <Cell label="用户名" name="username" autoComplete="username" enterKeyHint="next" maxLength={40} defaultValue={expired ? (user ?? '') : ''} />
            <Cell label="密码" name="password" type="password" autoComplete={create ? 'new-password' : 'current-password'} enterKeyHint={create ? 'next' : 'go'} maxLength={200} />
            {create && <Cell label="再填一遍" name="twice" type="password" autoComplete="new-password" enterKeyHint="go" maxLength={200} />}
            {error && (
              <p className="say bad" role="alert">
                {error}
              </p>
            )}
            {/* 键盘开着时点它：先让它收到这一下，不然键盘一收，按钮就从手指底下挪走了 */}
            <button className="go" type="submit" disabled={busy} {...keepFocus}>
              {busy ? '稍等…' : create ? '建好，进去' : '登录'}
            </button>
            {create && (
              <p className="say">
                手机和电脑都用这一个账号。
                {unsafe(location.origin) && '现在的地址没有加密，别用和别处一样的密码。'}
              </p>
            )}
            {expired && <p className="say">登录过期了。没同步的改动还在这台手机上，登录后接着送。</p>}
          </form>
        )}
        {step === 'away' && (
          <>
            <span className="pill">{error}</span>
            <p className="say">看看网络，还有服务器是不是开着。</p>
            <button className="go" type="button" onClick={ask}>
              再试一次
            </button>
          </>
        )}
      </div>
    </div>
  );
}
