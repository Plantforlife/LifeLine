// 更新 THIRD_PARTY_NOTICES.md 的后半部分：编进程序的 Rust crate 和 npm 包各用什么许可证，附上原文。
// 只列真正编进去的，构建工具、测试工具不算。前半部分是手写的，不动。
//
// 用法：node scripts/third-party.mjs（发布前 release.mjs 会自动跑）

import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'THIRD_PARTY_NOTICES.md');
const MARK = '<!-- 从这里往下由 scripts/third-party.mjs 生成，别手改 -->';

/** 能选的时候按这个顺序挑一种 */
const PREFER = ['MIT', 'MIT-0', 'Apache-2.0', 'ISC', 'BSD-3-Clause', 'Zlib', 'Unlicense', 'CC0-1.0', 'Unicode-3.0', 'MPL-2.0', 'CDLA-Permissive-2.0'];
/** 怎么认出一份文件是哪种许可证（空白先压成一个空格） */
const SIGN = {
  MIT: /Permission is hereby granted, free of charge, to any person obtaining/i,
  'MIT-0': /Permission is hereby granted, free of charge, to any person obtaining/i,
  'Apache-2.0': /Apache License,? Version 2\.0/i,
  ISC: /Permission to use, copy, modify, and\/or distribute this software/i,
  'BSD-3-Clause': /Redistribution and use in source and binary forms/i,
  Zlib: /provided ['‘]as-is['’], without any express or implied warranty/i,
  Unlicense: /released into the public domain/i,
  'CC0-1.0': /CC0 1\.0 Universal/i,
  'Unicode-3.0': /UNICODE LICENSE V3/i,
  'MPL-2.0': /Mozilla Public License,? Version 2\.0|Mozilla Public License Version 2\.0/i,
  // 根证书的清单是数据，不是代码
  'CDLA-Permissive-2.0': /Community Data License Agreement - Permissive - Version 2\.0/i,
};
/** 包里没带许可证文件的，跟着同一个项目的另一个包走 */
const SAME_AS = {
  selectors: 'cssparser',
  'alloc-stdlib': 'alloc-no-stdlib',
  '@tauri-apps/plugin-dialog': 'tauri-plugin-dialog',
  '@tauri-apps/plugin-notification': 'tauri-plugin-notification',
  '@tauri-apps/plugin-opener': 'tauri-plugin-opener',
};
/** 原文写在文件前半部分的 */
const BY_HAND = new Set(['webview2-com', 'webview2-com-sys']);

/** 编进程序的 crate：从根包出发，只走普通依赖，跳过过程宏 */
function crates() {
  const meta = JSON.parse(execFileSync('cargo', ['metadata', '--format-version', '1', '--locked', '--filter-platform', 'x86_64-pc-windows-msvc'],
    { cwd: join(root, 'src-tauri'), encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'inherit'] }));
  const pkg = new Map(meta.packages.map((p) => [p.id, p]));
  const node = new Map(meta.resolve.nodes.map((n) => [n.id, n]));
  const seen = new Set([meta.resolve.root]);
  for (const id of seen)
    for (const d of node.get(id).deps)
      if (d.dep_kinds.some((k) => k.kind === null) && !pkg.get(d.pkg).targets.some((t) => t.kind.includes('proc-macro'))) seen.add(d.pkg);
  seen.delete(meta.resolve.root);
  return [...seen].map((id) => pkg.get(id)).map((p) => ({ name: p.name, version: p.version, license: p.license, url: p.repository ?? `https://crates.io/crates/${p.name}`, dir: dirname(p.manifest_path) }));
}

/** 编进界面的 npm 包：从 package.json 的 dependencies 往下走 */
function npm() {
  const read = (dir) => JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
  const found = new Map();
  const walk = (dir) => {
    for (const name of Object.keys(read(dir).dependencies ?? {})) {
      const at = [join(dir, 'node_modules', name), join(root, 'node_modules', name)].find((d) => existsSync(d));
      if (!at || found.has(at)) continue;
      const p = read(at);
      const repo = typeof p.repository === 'string' ? p.repository : p.repository?.url;
      found.set(at, { name, version: p.version, license: p.license, url: p.homepage ?? repo ?? `https://www.npmjs.com/package/${name}`, dir: at });
      walk(at);
    }
  };
  walk(root);
  return [...found.values()];
}

const flat = (s) => s.replace(/\s+/g, ' ').trim();

/** 「A OR B」挑一个，「A AND B」都要；「A/B」是 OR 的老写法 */
function choices(license) {
  return license.replaceAll('/', ' OR ').split(/\s+AND\s+/i).map((part) => {
    const names = part.replace(/[()]/g, '').split(/\s+OR\s+/i).map((s) => s.trim());
    return PREFER.filter((p) => names.includes(p));
  });
}

/** 这个包要附哪几份原文；找不到就是空的 */
function texts(p) {
  const files = readdirSync(p.dir).filter((f) => /^(licen[sc]e|copying|unlicense|notice)/i.test(f) && !/\.spdx$/i.test(f) && statSync(join(p.dir, f)).isFile());
  const read = files.map((f) => ({ f, body: readFileSync(join(p.dir, f), 'utf8').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').replace(/\f/g, '').replace(/[ \t]+$/gm, '').trim() }));
  const got = [];
  for (const options of choices(p.license)) {
    if (!options.length) throw new Error(`${p.name}：不认识的许可证 ${p.license}`);
    const hit = options.map((o) => ({ kind: o, file: read.find((r) => r.f.toUpperCase().includes(o.toUpperCase()) && SIGN[o].test(flat(r.body))) ?? read.find((r) => SIGN[o].test(flat(r.body))) })).find((x) => x.file);
    if (!hit) return [];
    got.push({ kind: hit.kind, body: hit.file.body });
  }
  if (got.some((g) => g.kind === 'Apache-2.0')) for (const r of read) if (/^notice/i.test(r.f)) got.push({ kind: 'NOTICE', body: r.body });
  return got;
}

const all = [...crates(), ...npm()].sort((a, b) => a.name.localeCompare(b.name, 'en') || a.version.localeCompare(b.version, 'en'));
const byName = new Map(all.map((p) => [p.name, p]));
const groups = new Map();
const missing = [];
for (const p of all) {
  if (BY_HAND.has(p.name)) continue;
  let list = texts(p);
  if (!list.length && SAME_AS[p.name]) list = texts(byName.get(SAME_AS[p.name]));
  if (!list.length) missing.push(`${p.name} ${p.version}（${p.license}）`);
  for (const { kind, body } of list) {
    const key = kind + flat(body);
    if (!groups.has(key)) groups.set(key, { kind, body, who: [] });
    groups.get(key).who.push(`${p.name} ${p.version}`);
  }
}
if (missing.length) throw new Error('这些没带许可证文件，去它们的仓库看一眼，再加进 SAME_AS 或写进声明的前半部分：' + missing.join('、'));

const link = (p) => p.url.replace(/^git\+/, '').replace(/\.git$/, '').replace(/^git:/, 'https:');
const order = (g) => (g.kind === 'NOTICE' ? 99 : PREFER.indexOf(g.kind));
const body = [
  '## 编进程序的开源组件',
  '',
  '能选许可证的，用的是下面附了原文的那一种。源代码在各自的链接里，都没有改动过。',
  '',
  '| 组件 | 版本 | 许可证 |',
  '| --- | --- | --- |',
  ...all.map((p) => `| [${p.name}](${link(p)}) | ${p.version} | ${p.license} |`),
  '',
  '## 许可证原文',
  '',
  ...[...groups.values()].sort((a, b) => order(a) - order(b) || b.who.length - a.who.length || a.who[0].localeCompare(b.who[0], 'en'))
    .flatMap((g) => [`### ${g.kind}`, '', g.who.join('、'), '', '```text', g.body, '```', '']),
].join('\n');

const head = readFileSync(out, 'utf8').replace(/\r\n/g, '\n').split(MARK)[0].trimEnd();
writeFileSync(out, `${head}\n\n${MARK}\n\n${body.trimEnd()}\n`);
console.log(`第三方声明：${all.length} 个组件，${groups.size} 份原文，${Math.round(statSync(out).size / 1024)} KB`);
