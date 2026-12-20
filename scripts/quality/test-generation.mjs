import {run} from 'node:test';
import {spec} from 'node:test/reporters';
import {finished} from 'node:stream/promises';
import {resolve} from 'node:path';

// Run from apps/web so the worker resolves the same TypeScript loader as Chromium.
const files = [
  '../../scripts/quality/generation.gate.mjs',
  'test/studio-attempts.test.mjs',
  'test/parallel-exploration-deadline.test.mjs',
].map(file => resolve(file));
const stream = run({files, concurrency:1, timeout:60000, execArgv:['--import','tsx']});
const executed = new Set();
let success = false;
stream.on('test:pass', event => {
  if (!event.skip && !event.todo && event.file) executed.add(resolve(event.file));
});
stream.on('test:summary', event => {
  if (!event.file) success = event.success && !event.counts.skipped && !event.counts.todo && !event.counts.cancelled;
});
const report = stream.compose(spec);
report.pipe(process.stdout);
await finished(report);
if (!success || files.some(file => !executed.has(file))) throw Error('A suíte de geração não foi concluída integralmente.');
