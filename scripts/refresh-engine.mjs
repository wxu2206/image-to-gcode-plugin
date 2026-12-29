import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const vendor = path.join(root, 'vendor/image-to-gcode');
const revision = readFileSync(path.join(vendor, 'REVISION'), 'utf8').trim();
const upstream = process.argv[2];
if (!upstream || !/^[a-f0-9]{40}$/.test(revision)) {
  throw new Error('Pass a local upstream checkout and record its full commit in vendor/image-to-gcode/REVISION.');
}
const git = (...args) => execFileSync('git', ['-C', upstream, ...args], { maxBuffer: 16 * 1024 * 1024 });
const files = git('ls-tree', '-r', '--name-only', '-z', revision, '--',
  'LICENSE', 'public/fonts', 'src/core', 'src/image', 'src/vector', 'src/text',
  'src/workers', 'src/postprocessors', 'src/visualization', 'src/utils',
).toString().split('\0').filter((file) => file && !/\.test\.[jt]sx?$/.test(file) && !file.includes('/fixtures/'));

const oldFiles = readdirSync(vendor, { recursive: true, withFileTypes: true });
for (const entry of oldFiles) {
  if (!entry.isFile()) continue;
  const file = path.relative(vendor, path.join(entry.parentPath, entry.name));
  if (!files.includes(file) && file !== 'REVISION') throw new Error(`Review and remove stale vendored file ${file} before refreshing.`);
}
for (const file of files) {
  const destination = path.join(vendor, file);
  mkdirSync(path.dirname(destination), { recursive: true });
  writeFileSync(destination, git('show', `${revision}:${file}`));
}
copyFileSync(path.join(vendor, 'LICENSE'), path.join(root, 'LICENSE'));
console.log(`Copied ${files.length} files from Image to G-code at ${revision}.`);
