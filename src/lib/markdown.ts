// 备注的 Markdown 渲染：marked 转 HTML，DOMPurify 去掉脚本之类的危险内容。

import { marked } from 'marked';
import DOMPurify from 'dompurify';

marked.setOptions({ gfm: true, breaks: true });

export function renderMarkdown(src: string): string {
  const html = marked.parse(src, { async: false }) as string;
  return DOMPurify.sanitize(html, { ADD_ATTR: ['target'] });
}

/** 能点开的链接。别的（比如 javascript:）一律不开，桌面程序的 open_link（lib.rs）也是这几种 */
export const OPENABLE = /^(https?:\/\/|mailto:|obsidian:\/\/)/i;

/** 补上协议：用户粘贴 example.com 也能打开 */
export function normalizeUrl(input: string): string | null {
  const s = input.trim();
  if (!s) return null;
  if (OPENABLE.test(s)) return s;
  if (/^[\w-]+(\.[\w-]+)+(\/.*)?$/i.test(s)) return 'https://' + s;
  return null;
}

/** 链接显示用：去掉协议和结尾的斜杠 */
export function displayUrl(url: string): string {
  return url.replace(/^(https?:\/\/|mailto:)/i, '').replace(/\/$/, '');
}
