import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '../..');
const npm = process.env.npm_execpath;
if (!npm) throw Error('Run package checks through npm run quality:unit.');
const packages = readdirSync(resolve(root, 'packages'), { withFileTypes: true })
  .filter(entry => entry.isDirectory())
  .map(entry => `packages/${entry.name}`);

for (const directory of packages) {
  console.log(`Testing ${directory}`);
  const result = spawnSync(process.execPath, [npm, 'test', '--prefix', directory], { cwd: root, stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}

console.log('Checking PoC v0');
const poc = spawnSync(process.execPath, [npm, 'run', 'poc:check'], { cwd: root, stdio: 'inherit' });
if (poc.error) throw poc.error;
if (poc.status !== 0) process.exit(poc.status ?? 1);

console.log('Testing carousel evaluation');
const carousel = spawnSync(process.execPath, ['--test', 'scripts/evals/carrossel/*.test.mjs'], { cwd: root, stdio: 'inherit' });
if (carousel.error) throw carousel.error;
if (carousel.status !== 0) process.exit(carousel.status ?? 1);

// unittest discovery skips the hyphenated worker directory. Its HTTP tests need no weights.
for (const directory of ['scripts', 'scripts/pinterest-clip']) {
  const python = spawnSync(process.platform === 'win32' ? 'python' : 'python3',
    ['-B', '-m', 'unittest', 'discover', '-s', directory, '-p', 'test_*.py'], { cwd: root, stdio: 'inherit' });
  if (python.error) throw python.error;
  if (python.status !== 0) process.exit(python.status ?? 1);
}
