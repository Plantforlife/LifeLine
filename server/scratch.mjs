// 测试用：放在内存里的一份数据，备份写在临时文件夹里。

import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openData } from './data.mjs';

export function scratch() {
  const dir = mkdtempSync(join(tmpdir(), 'll-sync-'));
  const me = {
    data: openData(dir, { file: ':memory:' }),
    /** 服务器坏了，拿今天的备份恢复：今天第一次改之前的样子 */
    restore() {
      const file = me.data.backup() ?? join(dir, 'backups', readdirSync(join(dir, 'backups')).sort().at(-1));
      me.data.close();
      me.data = openData(dir, { file });
    },
    end() {
      me.data.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
  return me;
}
