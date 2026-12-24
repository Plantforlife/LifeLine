// 打发布用的安装包：更新第三方声明，打包，再查一遍程序里有没有带上这台电脑的路径。
// Rust 会把源码的绝对路径写进程序（出错时报位置用），里面有 Windows 用户名，所以打包时换成短名字。
//
// 用法：node scripts/release.mjs

import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const { version } = JSON.parse(readFileSync(join(root, 'src-tauri', 'tauri.conf.json'), 'utf8'));
const run = (cmd, env) => {
  if (spawnSync(cmd, { cwd: root, shell: true, stdio: 'inherit', env: { ...process.env, ...env } }).status !== 0) process.exit(1);
};

run('node scripts/third-party.mjs');

// 每换一个版本号、改一次设置，Cargo 都另存一整套中间文件，旧的从来不删（攒到过 49G）。
// 打包前先清掉自家的，只留这一版；别人的库留着，下次还快。攒得实在多了就整个清掉重来
const target = join(root, 'src-tauri', 'target');
const release = join(target, 'release');
const clean = 'cargo clean --manifest-path src-tauri/Cargo.toml';
const size = (dir) => (existsSync(dir) ? readdirSync(dir, { recursive: true, withFileTypes: true }).reduce((n, f) => n + (f.isFile() ? statSync(join(f.parentPath, f.name)).size : 0), 0) : 0);
if (size(target) > 6 * 2 ** 30) run(clean);
else {
  run(`${clean} -p lifeline`);
  run(`${clean} -p lifeline --release`);
}
rmSync(join(release, 'bundle'), { recursive: true, force: true });

// 好几条都对得上时以后面的为准，所以从大到小排
const remap = [
  [homedir(), '~'],
  [root, 'lifeline'],
  [process.env.RUSTUP_HOME ?? join(homedir(), '.rustup'), 'rustup'],
  [process.env.CARGO_HOME ?? join(homedir(), '.cargo'), 'cargo'],
];
run('npx tauri build', { CARGO_ENCODED_RUSTFLAGS: remap.map(([from, to]) => `--remap-path-prefix=${from}=${to}`).join('\x1f') });

const setup = join(release, 'bundle', 'nsis', `LifeLine_${version}_x64-setup.exe`);
for (const file of [join(release, 'lifeline.exe'), setup]) {
  const bytes = readFileSync(file);
  for (const dir of [homedir(), root])
    for (const text of [dir, dir.replaceAll('\\', '/')])
      for (const code of ['utf8', 'utf16le'])
        if (bytes.includes(Buffer.from(text, code))) throw new Error(`${file} 里带着本机路径 ${text}，别发布`);
}
const bytes = readFileSync(setup);
console.log(`\n${setup}\n${(bytes.length / 1048576).toFixed(2)} MB，没有本机路径\nSHA-256 ${createHash('sha256').update(bytes).digest('hex')}\n中间文件现在 ${(size(target) / 2 ** 30).toFixed(1)} GB`);
