import { useEffect, useState } from 'react';
import { files } from '../../persist/files';
import { isTauri, repo, type DataInfo } from '../../persist/repo';
import { ownNodes, useStore } from '../../store/store';
import { Group, Row } from './rows';

/** 网盘同步目录的特征：数据库放进去可能被同步程序弄坏 */
const CLOUD = /onedrive|icloud|dropbox|google ?drive|坚果云|nutstore|baidunetdisk|百度网盘|synologydrive|阿里云盘/i;

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function Data() {
  const [info, setInfo] = useState<DataInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const st = useStore.getState();

  const refresh = () => {
    if (!isTauri) return;
    repo
      .info()
      .then(setInfo)
      .catch((e) => st.showToast('读取数据位置失败：' + msg(e)));
  };
  useEffect(refresh, []);

  const run = (fn: () => Promise<void>) => async () => {
    if (busy) return;
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      st.showToast(msg(e));
    } finally {
      setBusy(false);
      refresh();
    }
  };

  const moveData = run(async () => {
    const dir = await files.pickFolder('选一个放数据库的文件夹');
    if (!dir) return;
    if (CLOUD.test(dir)) {
      const ok = await files.confirm('这个文件夹看起来是网盘同步目录。网盘可能在数据库写入时同步，把文件弄坏。还是要放在这里吗？', '换数据位置');
      if (!ok) return;
    }
    const path = await repo.moveData(dir);
    st.showToast('数据库已移到 ' + path + '（原来的文件还留在原处）');
  });

  const pickBackupDir = run(async () => {
    const dir = await files.pickFolder('选一个放备份的文件夹');
    if (!dir) return;
    await repo.setBackupDir(dir);
    st.showToast('备份文件夹已更改');
  });

  const backupNow = run(async () => st.showToast('已备份到 ' + (await repo.backupNow())));

  const exportJson = run(async () => {
    const path = await repo.exportJson(Object.values(ownNodes()));
    if (path) st.showToast('已导出到 ' + path);
  });

  const importJson = run(async () => {
    const list = await repo.importJson();
    if (list) st.showToast(`导入了 ${st.importNodes(list)} 项`, 'undo');
  });

  const wait = busy || !info;
  return (
    <>
      {/* 网页的数据在服务器上，那边每天备份，这里没有什么要管的 */}
      {isTauri && (
        <Group name="在这台电脑上">
          <Row name="数据库" note={<span className="path">{info?.dbPath ?? '…'}</span>} also="位置 文件夹">
            <button type="button" className="btn" disabled={wait} onClick={moveData}>
              换位置…
            </button>
          </Row>
          <Row
            name="自动备份"
            also="备份文件夹 立即备份"
            note={
              <>
                每天第一次打开时备份一份，留最近 {info?.keep ?? 30} 份{info?.lastBackup && `。上次是 ${info.lastBackup}`}
                <span className="path">{info?.backupDir ?? '…'}</span>
              </>
            }
          >
            <button type="button" className="btn" disabled={wait} onClick={pickBackupDir}>
              换文件夹…
            </button>
            <button type="button" className="btn" disabled={wait} onClick={backupNow}>
              立即备份
            </button>
          </Row>
        </Group>
      )}
      <Group name="导出和导入">
        <Row name="导出" note="全部内容存成一个 JSON 文件" also="JSON 备份">
          <button type="button" className="btn" disabled={busy} onClick={exportJson}>
            导出 JSON…
          </button>
        </Row>
        <Row name="导入" note="导出过的文件加进来；同一条已经有了，换成文件里的" also="JSON 恢复">
          <button type="button" className="btn" disabled={busy} onClick={importJson}>
            导入 JSON…
          </button>
        </Row>
      </Group>
    </>
  );
}
