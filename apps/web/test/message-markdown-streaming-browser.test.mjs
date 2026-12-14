import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';

const browserPath = process.env.BROWSER_EXECUTABLE_PATH || chromium.executablePath();
const historySize = 18;
const deltaCount = 100;
const fixture = String.raw`
import { useState } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import MessageMarkdown from './studio/message-markdown.tsx';

const history = Array.from({ length: ${historySize} }, (_, i) => [
  '## Proposta ' + (i + 1),
  '**Direção editorial:** tipografia *serifada* e respiro visual.',
  '- Use uma paleta quente com #C34F38.\n- Preserve a margem do título.',
  '1. Apresente a oferta.\n2. Feche com um convite.',
  '[Guia de composição](https://example.com/composicao)',
].join('\n\n'));
const words = 'Vamos experimentar uma composição mais clara para destacar a oferta sem perder o ritmo visual.'.split(' ');
let parseCount = 0;
globalThis.countMarkdownParse = () => parseCount++;

globalThis.exerciseMarkdown = () => {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  let appendDelta, editFirst;
  function Chat() {
    const [stream, setStream] = useState('');
    const [first, setFirst] = useState(history[0]);
    appendDelta = delta => setStream(text => text + delta);
    editFirst = setFirst;
    return <>
      {history.map((text, i) => <article key={i}><MessageMarkdown text={i === 0 ? first : text}/></article>)}
      <article data-provisional><p>{stream}</p></article>
    </>;
  }
  try {
    parseCount = 0;
    flushSync(() => root.render(<Chat/>));
    const initialParses = parseCount;
    const start = performance.now();
    for (let i = 0; i < ${deltaCount}; i++) {
      flushSync(() => appendDelta(words[i % words.length] + ' '));
    }
    const renderMs = performance.now() - start;
    const streamingParses = parseCount - initialParses;
    const provisional = container.querySelector('[data-provisional]').textContent;
    const update = text => {
      const before = parseCount;
      flushSync(() => editFirst(text));
      return { parses: parseCount - before, html: container.querySelector('article').innerHTML };
    };
    const changed = update('## Texto atualizado\n\n**Novo** detalhe.');
    const unchanged = update('## Texto atualizado\n\n**Novo** detalhe.');
    const empty = update('');
    const unsafe = update('[bloqueado](javascript:alert(1)) <img src=x>');
    return { initialParses, streamingParses, renderMs, provisional, changed, unchanged, empty, unsafe };
  } finally {
    root.unmount();
    container.remove();
  }
};
`;

test('streaming não reprocessa Markdown do histórico; mudanças de texto atualizam a saída', {
  skip: !existsSync(browserPath), timeout: 30_000,
}, async t => {
  const { outputFiles } = await build({
    stdin: { contents: fixture, loader: 'jsx', resolveDir: fileURLToPath(new URL('../', import.meta.url)) },
    bundle: true, write: false, format: 'iife', platform: 'browser', jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"production"' },
    plugins: [{
      name: 'count-markdown-parses',
      setup(build) {
        build.onLoad({ filter: /message-markdown\.tsx$/ }, async ({ path }) => {
          const source = await readFile(path, 'utf8');
          const parseStart = 'const lines = text.replace(';
          assert.equal(source.split(parseStart).length, 2, 'identificar o início de uma análise Markdown');
          return { contents: source.replace(parseStart, 'globalThis.countMarkdownParse(); ' + parseStart), loader: 'tsx' };
        });
      },
    }],
  });
  const browser = await chromium.launch({ executablePath: browserPath, headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.addScriptTag({ content: outputFiles[0].text });
  const samples = await page.evaluate(() => Array.from({ length: 11 }, () => globalThis.exerciseMarkdown()));
  const times = samples.slice(2).map(sample => sample.renderMs).sort((a, b) => a - b);
  const sample = samples.at(-1);
  t.diagnostic(`${await browser.version()} | ${historySize} respostas × ${deltaCount} deltas | ${sample.streamingParses} análises durante streaming | ${times[4].toFixed(2)} ms (mediana de 9, após 2 aquecimentos)`);
  for (const result of samples) {
    assert.equal(result.initialParses, historySize);
    assert.equal(result.provisional.trim().split(' ').length, deltaCount);
    assert.equal(result.streamingParses, 0);
  }
  assert.deepEqual(sample.changed, { parses: 1, html: '<h2>Texto atualizado</h2><p><strong>Novo</strong> detalhe.</p>' });
  assert.deepEqual(sample.unchanged, { ...sample.changed, parses: 0 });
  assert.deepEqual(sample.empty, { parses: 1, html: '' });
  assert.deepEqual(sample.unsafe, { parses: 1, html: '<p>bloqueado &lt;img src=x&gt;</p>' });
});
