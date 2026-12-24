import { version } from '../../../package.json';
import { repo } from '../../persist/repo';
import { useStore } from '../../store/store';
import { Group, Row } from './rows';

const HOME = 'https://github.com/Plantforlife/LifeLine';

export function LinkButton({ to = '', children }: { to?: string; children: React.ReactNode }) {
  return (
    <button type="button" className="btn" onClick={() => repo.openLink(encodeURI(HOME + to)).catch((e) => useStore.getState().showToast(String(e)))}>
      {children}
    </button>
  );
}

export function About() {
  return (
    <Group>
      <Row
        name={
          <span className="about">
            <span className="logo" aria-hidden="true" />
            LifeLine
          </span>
        }
        also="LifeLine 版本"
      >
        <span className="version">{version}</span>
      </Row>
      <Row name="源代码" note="在 GitHub 上，MIT 许可证" also="开源 GitHub">
        <LinkButton>打开</LinkButton>
      </Row>
      <Row name="更新记录" note="每一版改了什么，新的安装包也在那里" also="新版本 检查更新 下载">
        <LinkButton to="/releases">打开</LinkButton>
      </Row>
      <Row name="用到的开源软件">
        <LinkButton to="/blob/main/THIRD_PARTY_NOTICES.md">打开</LinkButton>
      </Row>
    </Group>
  );
}
