import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';

const browserPath = process.env.BROWSER_EXECUTABLE_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

test('Revisão usa o título do post nos nomes dos PNGs de um mesmo projeto', { skip: !existsSync(browserPath) }, async t => {
  const { outputFiles } = await build({
    stdin: {
      resolveDir: process.cwd(),
      loader: 'tsx',
      contents: `
        import { createRoot } from 'react-dom/client';
        import StudioReview from './studio/studio-review';

        const canvas = document.createElement('canvas');
        const base = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
        const title = 'Ateliê da Rua';
        const draft = { baseVersion: 1, content: {} };
        createRoot(document.body).render(<>
          <StudioReview title={title} downloadTitle="Feira / Sábado" draft={draft} base={base} format="single" />
          <StudioReview title={title} downloadTitle="Bastidores" draft={draft} base={base} format="story" />
          <StudioReview title={title} downloadTitle="Vitrine" draft={draft} base={base} format="collection"
            frames={[{ id: 'cover', position: 1 }, { id: 'second', position: 2 }]}
            frameBlobs={{ second: base }} />
          <StudioReview title={title} draft={draft} base={base} />
        </>);
      `,
    },
    jsx: 'automatic',
    bundle: true,
    format: 'esm',
    write: false,
  });
  const browser = await chromium.launch({ executablePath: browserPath, headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.setContent('<!doctype html>');
  await page.addScriptTag({ type: 'module', content: outputFiles[0].text });

  const pngs = page.getByRole('button', { name: 'Baixar PNG', exact: true });
  const downloadNames = [];
  for (const button of [pngs.nth(0), pngs.nth(1), page.getByRole('button', { name: 'Baixar lâmina 1', exact: true }), pngs.nth(2)]) {
    const [download] = await Promise.all([page.waitForEvent('download'), button.click()]);
    downloadNames.push(download.suggestedFilename());
  }
  t.diagnostic(downloadNames.join(' | '));
  assert.deepEqual(downloadNames, ['Feira - Sábado-v1.png', 'Bastidores-v1.png', 'Vitrine-v1-01.png', 'Ateliê da Rua-v1.png']);
});
