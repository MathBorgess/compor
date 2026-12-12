import {setTimeout} from 'node:timers/promises';
import {loadReviewFrames} from '../lib/studio-review-frames.ts';

const scenarios = [
  [40, 55, 70],
  [350, 65, 100, 130, 180],
  [90, 115, 180, 205, 250, 300, 400, 480, 550, 650],
];
const rounds = 9;
const jpeg = new Blob(['simulated JPEG'], {type: 'image/jpeg'});

async function measure(delays, progressive) {
  const frames = delays.map((delay, index) => ({id: String(index + 1), delay}));
  const start = performance.now();
  let first;
  await loadReviewFrames(frames, async ({delay}) => {
    await setTimeout(delay);
    return jpeg;
  }, progressive ? () => { first ??= performance.now() - start; } : undefined);
  const all = performance.now() - start;
  return {first: first ?? all, all};
}

function median(values) {
  return [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
}

console.log(`Node ${process.versions.node} (${process.platform}/${process.arch}): mediana de ${rounds} rodadas pareadas, sem navegador ou rede.`);
console.log('| Latências simuladas (ms) | Primeira antes (ms) | Primeira depois (ms) | Ganho | Todas antes (ms) | Todas depois (ms) |');
console.log('| --- | ---: | ---: | ---: | ---: | ---: |');
for (const delays of scenarios) {
  const byMode = [[], []];
  for (let round = 0; round < rounds; round++) {
    for (const mode of [round % 2, 1 - (round % 2)]) {
      byMode[mode].push(await measure(delays, mode === 1));
    }
  }
  const [[firstBefore, allBefore], [firstAfter, allAfter]] = byMode.map(samples =>
    ['first', 'all'].map(metric => median(samples.map(sample => sample[metric]))));
  const gain = 100 * (1 - firstAfter / firstBefore);
  console.log(`| ${delays.join(', ')} | ${firstBefore.toFixed(1)} | ${firstAfter.toFixed(1)} | ${gain.toFixed(1)}% | ${allBefore.toFixed(1)} | ${allAfter.toFixed(1)} |`);
}
