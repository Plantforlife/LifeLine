// 系统文件对话框（Tauri 的 dialog 插件，只有桌面程序有）。

const JSON_FILTER = [{ name: 'JSON', extensions: ['json'] }];

export const files = {
  async pickFolder(title: string): Promise<string | null> {
    const { open } = await import('@tauri-apps/plugin-dialog');
    const r = await open({ directory: true, title });
    return typeof r === 'string' ? r : null;
  },

  async saveJson(defaultPath: string): Promise<string | null> {
    const { save } = await import('@tauri-apps/plugin-dialog');
    return (await save({ defaultPath, filters: JSON_FILTER, title: '导出到' })) ?? null;
  },

  async openJson(): Promise<string | null> {
    const { open } = await import('@tauri-apps/plugin-dialog');
    const r = await open({ multiple: false, directory: false, filters: JSON_FILTER, title: '选一个导出过的 JSON 文件' });
    return typeof r === 'string' ? r : null;
  },

  async confirm(message: string, title: string): Promise<boolean> {
    const { confirm } = await import('@tauri-apps/plugin-dialog');
    return confirm(message, { title, kind: 'warning', okLabel: '确定', cancelLabel: '取消' });
  },
};
