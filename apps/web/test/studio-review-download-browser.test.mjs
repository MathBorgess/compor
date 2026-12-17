import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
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

test('Baixar PNG preserva as dimensões exibidas de JPEG com orientação EXIF 6', { skip: !existsSync(browserPath) }, async t => {
  const { outputFiles } = await build({
    stdin: {
      resolveDir: process.cwd(),
      loader: 'tsx',
      contents: `
        import { createRoot } from 'react-dom/client';
        import { studioImageDimensions } from './lib/studio-image';
        import StudioReview from './studio/studio-review';

        const canvas = document.createElement('canvas');
        canvas.width = 64;
        canvas.height = 32;
        const jpeg = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg'));
        const exif = new Uint8Array([
          0xff, 0xe1, 0, 34, 69, 120, 105, 102, 0, 0,
          0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1,
          1, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0, 0, 0, 0, 0,
        ]);
        const base = new Blob([jpeg.slice(0, 2), exif, jpeg.slice(2)], { type: 'image/jpeg' });
        const raw = await studioImageDimensions(base);
        const bitmap = await createImageBitmap(base);
        document.body.dataset.dimensions = [raw.width, raw.height, bitmap.width, bitmap.height].join(',');
        bitmap.close();
        createRoot(document.body).render(
          <StudioReview title="Foto do celular" draft={{ baseVersion: 1, content: {} }} base={base} />
        );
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

  const button = page.getByRole('button', { name: 'Baixar PNG', exact: true });
  await button.waitFor();
  assert.equal(await page.locator('body').getAttribute('data-dimensions'), '64,32,32,64');
  const [download] = await Promise.all([
    Promise.race([
      page.waitForEvent('download'),
      page.getByText('Dimensões de imagem inválidas.', { exact: true }).waitFor().then(() => {
        assert.fail('Dimensões de imagem inválidas.');
      }),
    ]),
    button.click(),
  ]);
  assert.equal(download.suggestedFilename(), 'Foto do celular-v1.png');
  const png = await readFile(await download.path());
  assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [32, 64]);
});

test('Revisão distingue coleções parciais, vazias e completas no download', { skip: !existsSync(browserPath) }, async t => {
  const { outputFiles } = await build({
    stdin: {
      resolveDir: process.cwd(),
      loader: 'tsx',
      contents: `
        import { createRoot } from 'react-dom/client';
        import StudioReview from './studio/studio-review';

        const photo = await new Promise(resolve => document.createElement('canvas').toBlob(resolve, 'image/png'));
        const draft = { baseVersion: 1, content: {} };
        const frames = [{ id: 'first', position: 1 }, { id: 'second', position: 2 }, { id: 'third', position: 3 }];
        createRoot(document.body).render(<>
          <StudioReview title="Coleção parcial" draft={draft} base={null} format="collection" frames={frames}
            frameBlobs={{ second: photo }} />
          <StudioReview title="Coleção vazia" draft={draft} base={null} format="collection" frames={frames} />
          <StudioReview title="Coleção completa" draft={draft} base={photo} format="collection" frames={frames}
            frameBlobs={{ second: photo, third: photo }} />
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
  const review = title => page.getByRole('region', { name: 'Arte e legenda do projeto' })
    .filter({ has: page.getByRole('heading', { name: title, exact: true }) });

  const partial = review('Coleção parcial');
  const downloadAvailable = partial.getByRole('button', { name: 'Baixar fotos disponíveis (1 de 3)', exact: true });
  await downloadAvailable.waitFor({ timeout: 5000 });
  assert.equal(await downloadAvailable.isEnabled(), true);
  const [download] = await Promise.all([page.waitForEvent('download'), downloadAvailable.click()]);
  assert.equal(download.suggestedFilename(), 'Coleção parcial-v1-02.png');
  assert.equal(await download.failure(), null);

  const empty = review('Coleção vazia');
  assert.equal(await empty.getByRole('button', { name: 'Baixar todas (0 PNGs)', exact: true }).isDisabled(), true);
  const complete = review('Coleção completa');
  const downloadAll = complete.getByRole('button', { name: 'Baixar todas (3 PNGs)', exact: true });
  assert.equal(await downloadAll.isEnabled(), true);
  const completeDownloads = [];
  page.on('download', file => completeDownloads.push(file.suggestedFilename()));
  await Promise.all([
    page.waitForEvent('download', file => file.suggestedFilename() === 'Coleção completa-v1-03.png'),
    downloadAll.click(),
  ]);
  assert.deepEqual(completeDownloads, ['Coleção completa-v1-01.png', 'Coleção completa-v1-02.png', 'Coleção completa-v1-03.png']);
});

test('Download de coleção identifica a foto ilegível sem iniciar downloads', { skip: !existsSync(browserPath) }, async t => {
  const { outputFiles } = await build({
    stdin: {
      resolveDir: process.cwd(),
      loader: 'tsx',
      contents: `
        import { createRoot } from 'react-dom/client';
        import StudioReview from './studio/studio-review';

        window.downloadNames = [];
        HTMLAnchorElement.prototype.click = function () {
          if (this.download) window.downloadNames.push(this.download);
        };
        const photo = await new Promise(resolve => document.createElement('canvas').toBlob(resolve, 'image/png'));
        const unreadable = new Blob(['ilegível'], { type: 'image/png' });
        const draft = { baseVersion: 1, content: {} };
        const frames = [{ id: 'first', position: 1 }, { id: 'second', position: 2 }, { id: 'third', position: 3 }];
        createRoot(document.body).render(<>
          <StudioReview title="Coleção completa" draft={draft} base={null} format="collection" frames={frames.slice(0, 2)}
            frameBlobs={{ first: photo, second: unreadable }} />
          <StudioReview title="Coleção parcial" draft={draft} base={null} format="collection" frames={frames}
            frameBlobs={{ first: photo, third: unreadable }} />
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

  for (const [title, button, position, total] of [
    ['Coleção completa', 'Baixar todas (2 PNGs)', 2, 2],
    ['Coleção parcial', 'Baixar fotos disponíveis (2 de 3)', 3, 3],
  ]) {
    await t.test(title, async () => {
      const review = page.getByRole('region', { name: 'Arte e legenda do projeto' })
        .filter({ has: page.getByRole('heading', { name: title, exact: true }) });
      const download = review.getByRole('button', { name: button, exact: true });
      await page.evaluate(() => { window.downloadNames = []; });
      await download.click();
      const status = review.getByRole('status');
      await status.waitFor({ timeout: 5000 });
      assert.deepEqual({
        notice: await status.textContent(),
        downloads: await page.evaluate(() => window.downloadNames),
      }, {
        notice: `Não foi possível preparar a foto ${position} de ${total}. Nenhum download foi iniciado.`,
        downloads: [],
      });
      assert.equal(await download.isEnabled(), true);
    });
  }
});

test('Revisão oferece o link quando o compartilhamento nativo de imagem não aparece', { skip: !existsSync(browserPath) }, async t => {
  const { outputFiles } = await build({
    stdin: {
      resolveDir: process.cwd(),
      loader: 'tsx',
      contents: `
        import { createRoot } from 'react-dom/client';
        import StudioReview from './studio/studio-review';

        const base = await new Promise(resolve => document.createElement('canvas').toBlob(resolve, 'image/png'));
        const draft = { baseVersion: 1, content: {} };
        const frames = [{ id: 'cover', position: 1 }, { id: 'second', position: 2 }];
        const frameBlobs = { second: base };
        const post = slug => location.origin + '/posts/' + slug;
        createRoot(document.body).render(<>
          <StudioReview title="Carrossel" postUrl={post('carousel')} draft={draft} base={base}
            format="carousel" frames={frames} frameBlobs={frameBlobs} />
          <StudioReview title="Coleção" postUrl={post('collection')} draft={draft} base={base}
            format="collection" frames={frames} frameBlobs={frameBlobs} />
          <StudioReview title="Post sem imagem" postUrl={post('sem-imagem')} draft={draft} base={null} />
          <StudioReview title="Post com imagem" postUrl={post('com-imagem')} draft={draft} base={base} />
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
  const page = await browser.newPage({ permissions: ['clipboard-read', 'clipboard-write'] });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'share', { value: async () => {} });
  });
  const origin = 'http://localhost';
  await page.route(`${origin}/review`, route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><body></body>' }));
  await page.goto(`${origin}/review`);
  assert.equal(await page.evaluate(() => typeof navigator.share), 'function');
  await page.addScriptTag({ type: 'module', content: outputFiles[0].text });

  const review = title => page.getByRole('region', { name: 'Arte e legenda do projeto' })
    .filter({ has: page.getByRole('heading', { name: title, exact: true }) });
  const nativeShare = kit => kit.getByRole('button', { name: 'Compartilhar / Salvar nas Fotos', exact: true });
  const handoff = kit => kit.getByText('Vai postar pelo celular? Abra este post no telefone', { exact: true });
  for (const [title, slug] of [['Carrossel', 'carousel'], ['Coleção', 'collection'], ['Post sem imagem', 'sem-imagem']]) {
    await t.test(title, async () => {
      const kit = review(title);
      await kit.waitFor();
      assert.equal(await nativeShare(kit).count(), 0);
      assert.equal(await handoff(kit).isVisible(), true, 'a opção de copiar o link está disponível');
      await handoff(kit).click();
      await kit.getByRole('button', { name: 'Copiar link deste post', exact: true }).click();
      await kit.getByRole('button', { name: 'Link copiado ✓', exact: true }).waitFor();
      assert.equal(await page.evaluate(() => navigator.clipboard.readText()), `${origin}/posts/${slug}`);
    });
  }
  await t.test('Post com imagem', async () => {
    const kit = review('Post com imagem');
    await kit.waitFor();
    assert.equal(await nativeShare(kit).isEnabled(), true);
    assert.equal(await handoff(kit).count(), 0);
  });
});

async function openCaptionReview(t, initialCaption) {
  const { outputFiles } = await build({
    stdin: {
      resolveDir: process.cwd(),
      loader: 'tsx',
      contents: `
        import { useState } from 'react';
        import { createRoot } from 'react-dom/client';
        import StudioReview from './studio/studio-review';

        const canvas = document.createElement('canvas');
        canvas.width = 80;
        canvas.height = 100;
        const context = canvas.getContext('2d');
        context.fillStyle = '#234878';
        context.fillRect(0, 0, 80, 100);
        const base = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
        const frameBlobs = { second: base };
        function Fixture() {
          const [confirmedFacts, setConfirmedFacts] = useState([
            { id: 'date', label: 'Data', value: 'Sábado' },
            { id: 'location', label: 'Local', value: 'Praça Central' },
          ]);
          const editLocation = patch => setConfirmedFacts([confirmedFacts[0], { ...confirmedFacts[1], ...patch }]);
          const [draft, setDraft] = useState({
            pieceId: 'feira', baseVersion: 1, content: { caption: ${JSON.stringify(initialCaption)} },
          });
          return <>
            <button onClick={() => setDraft({ ...draft, pieceId: 'bastidores' })}>Trocar post</button>
            <button onClick={() => setDraft({ ...draft, baseVersion: 2 })}>Trocar versão</button>
            <button onClick={() => editLocation({ value: 'Praça Nova' })}>Editar texto do local</button>
            <button onClick={() => editLocation({ label: 'Endereço' })}>Editar nome do local</button>
            <StudioReview title="Ateliê da Rua" downloadTitle="Feira de sábado" draft={draft} confirmedFacts={confirmedFacts}
              base={base} format="carousel" frameBlobs={frameBlobs}
              frames={[{ id: 'cover', position: 1 }, { id: 'second', position: 2 }]}
              onCaptionChange={caption => setDraft({ ...draft, dirty: true, content: { caption } })}
              onSave={() => setDraft({ ...draft, baseVersion: draft.baseVersion + 1, dirty: false })} />
          </>;
        }
        createRoot(document.getElementById('review')).render(<Fixture />);
      `,
    },
    jsx: 'automatic',
    bundle: true,
    format: 'esm',
    write: false,
  });
  const browser = await chromium.launch({ executablePath: browserPath, headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ permissions: ['clipboard-read', 'clipboard-write'] });
  await page.route('http://localhost/review', route => route.fulfill({
    contentType: 'text/html',
    body: '<!doctype html><main id="review" class="compor-studio"></main>',
  }));
  await page.goto('http://localhost/review');
  const evidence = process.env.STUDIO_REVIEW_EVIDENCE_PREFIX;
  if (evidence) {
    for (const file of ['studio/studio-guided.css', 'studio/style.css']) {
      await page.addStyleTag({ content: await readFile(file, 'utf8') });
    }
  }
  await page.addScriptTag({ type: 'module', content: outputFiles[0].text });
  await page.getByRole('heading', { name: 'Ateliê da Rua' }).waitFor();
  return {
    page,
    button: name => page.getByRole('button', { name, exact: true }),
    caption: page.getByRole('textbox', { name: 'Legenda', exact: true }),
    capture: name => evidence && page.screenshot({ path: `${evidence}-${name}.png`, fullPage: true }),
  };
}

for (const initialCaption of ['', 'Legenda original']) {
  test(`Abrir a edição foca a legenda ${initialCaption ? 'existente' : 'vazia'}`, { skip: !existsSync(browserPath) }, async t => {
    const { page, button, caption } = await openCaptionReview(t, initialCaption);
    await button('Editar legenda').click();
    assert.equal(await caption.evaluate(element => element === document.activeElement), true);
    // On macOS, End can scroll the view without moving the insertion point.
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowRight' : 'End');
    assert.deepEqual(await caption.evaluate(el => [el.selectionStart, el.selectionEnd]), [initialCaption.length, initialCaption.length]);
    await page.keyboard.insertText('!');
    assert.equal(await caption.inputValue(), `${initialCaption}!`);
  });
}

test('A legenda na revisão referencia o contador e acompanha o limite do Instagram', { skip: !existsSync(browserPath) }, async t => {
  const { page, button, caption } = await openCaptionReview(t, '');
  await button('Editar legenda').click();
  const count = page.locator('.studio-caption-count');
  const descriptionId = await caption.getAttribute('aria-describedby');
  assert.ok(descriptionId, 'a legenda deve referenciar o contador');
  assert.equal(descriptionId, await count.getAttribute('id'));
  assert.equal(await caption.getAttribute('maxlength'), '4000');

  for (const [value, status, text] of [
    ['Feira', null, '1 parágrafo · 5 / 2200 caracteres'],
    ['x'.repeat(2000), 'near', '1 parágrafo · 2000 / 2200 caracteres · Próximo do limite do Instagram'],
    ['x'.repeat(2201), 'over', '1 parágrafo · 2201 / 2200 caracteres · Limite do Instagram excedido'],
    ['Feira', null, '1 parágrafo · 5 / 2200 caracteres'],
  ]) {
    await caption.fill(value);
    assert.equal(await count.textContent(), text);
    assert.equal(await count.getAttribute('data-status'), status);
    assert.equal(await count.getAttribute('id'), descriptionId);
    assert.equal(await caption.getAttribute('aria-describedby'), descriptionId);
  }
});

test('Revisão permite escrever uma legenda inicialmente vazia', { skip: !existsSync(browserPath) }, async t => {
  const { page, button, caption, capture } = await openCaptionReview(t, '');
  await capture('legenda-vazia');
  assert.equal(await button('Editar legenda').count(), 1, 'a edição fica disponível sem legenda');
  assert.equal(await button('Copiar legenda').isDisabled(), true);
  await button('Editar legenda').click();
  await caption.fill('Nos vemos no sábado!');
  await button('Concluir edição').click();
  assert.equal(await page.getByText('Nos vemos no sábado!', { exact: true }).count(), 1);
  assert.equal(await button('Copiar legenda').isEnabled(), true);
  await capture('legenda-adicionada');
});

test('Editar a legenda mantém os indicadores de exportação da revisão', { skip: !existsSync(browserPath) }, async t => {
  const { page, button, caption, capture } = await openCaptionReview(t, 'Legenda original');
  const zip = button('Baixar carrossel em ZIP');
  const [download] = await Promise.all([page.waitForEvent('download'), zip.click()]);
  assert.equal(download.suggestedFilename(), 'Feira de sábado-v1.zip');
  const copy = button('Copiar legenda');
  await copy.click();
  await page.getByText('Legenda copiada.', { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), 'Legenda original');
  await button('Editar legenda').click();
  await caption.press('End');
  await caption.pressSequentially('!');
  await capture('estado-exportacao');
  assert.equal(await zip.getAttribute('data-downloaded'), 'true');
  assert.equal(await copy.getAttribute('data-copied'), 'true');
  assert.equal(await page.getByText('Legenda copiada.', { exact: true }).count(), 1);
});

test('Baixar uma lâmina confirma o download na revisão', { skip: !existsSync(browserPath) }, async t => {
  const { page, button, capture } = await openCaptionReview(t, 'Legenda original');
  const checklist = page.getByRole('list', { name: 'Passos do kit para postar' });
  await checklist.getByText('2. Baixar arte', { exact: true }).waitFor();
  const [download] = await Promise.all([page.waitForEvent('download'), button('Baixar lâmina 1').click()]);
  assert.equal(download.suggestedFilename(), 'Feira de sábado-v1-01.png');
  assert.equal(await download.failure(), null);
  await capture('lamina-baixada');
  assert.equal(await page.getByRole('status').textContent({ timeout: 3000 }), 'Lâmina 1 baixada.');
  assert.equal(await checklist.getByText('2. Arte baixada ✓', { exact: true }).getAttribute('data-done'), 'true');

  await button('Trocar versão').click();
  await checklist.getByText('2. Baixar arte', { exact: true }).waitFor();
  assert.equal(await page.getByText('Lâmina 1 baixada.', { exact: true }).count(), 0);
});

test('Editar a legenda não cancela um ZIP em preparação', { skip: !existsSync(browserPath) }, async t => {
  const { page, button, caption, capture } = await openCaptionReview(t, 'Legenda original');
  await page.evaluate(() => {
    const read = Blob.prototype.arrayBuffer;
    let release;
    const pending = new Promise(resolve => { release = resolve; });
    window.releaseZip = release;
    Blob.prototype.arrayBuffer = async function () {
      Blob.prototype.arrayBuffer = read;
      await pending;
      return read.call(this);
    };
  });
  const zip = button('Baixar carrossel em ZIP');
  await button('Editar legenda').click();
  await zip.click();
  const notice = page.getByText('Preparando ZIP…', { exact: true });
  await notice.waitFor();
  await caption.press('End');
  await caption.pressSequentially('!');
  await capture('zip-em-preparacao');
  assert.equal(await zip.isDisabled(), true, 'o ZIP continua em preparação durante a edição');
  assert.equal(await notice.count(), 1);
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.evaluate(() => window.releaseZip()),
  ]);
  assert.equal(download.suggestedFilename(), 'Feira de sábado-v1.zip');
  await page.getByText('Download do ZIP iniciado.', { exact: true }).waitFor();
  await capture('zip-concluido');
});

test('Um ZIP de outra versão não libera nem sobrescreve o ZIP atual', { skip: !existsSync(browserPath) }, async t => {
  const { page, button } = await openCaptionReview(t, 'Legenda original');
  await page.evaluate(() => {
    const read = Blob.prototype.arrayBuffer;
    window.zipReads = [];
    Blob.prototype.arrayBuffer = async function () {
      if (this.type.startsWith('text/plain')) {
        await new Promise((resolve, reject) => window.zipReads.push({ resolve, reject }));
      }
      return read.call(this);
    };
  });
  const zip = button('Baixar carrossel em ZIP');
  await zip.click();
  await page.waitForFunction(() => window.zipReads.length === 1);
  await button('Trocar versão').click();
  await zip.click();
  await page.waitForFunction(() => window.zipReads.length === 2);

  await page.evaluate(async () => {
    window.zipReads[0].reject(new Error('Falha do ZIP anterior.'));
    await new Promise(requestAnimationFrame);
  });
  assert.equal(await zip.isDisabled(), true);
  assert.equal(await page.getByText('Preparando ZIP…', { exact: true }).count(), 1);

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.evaluate(() => window.zipReads[1].resolve()),
  ]);
  assert.equal(download.suggestedFilename(), 'Feira de sábado-v2.zip');
  await page.getByText('Download do ZIP iniciado.', { exact: true }).waitFor();
  assert.equal(await zip.isEnabled(), true);
});

test('Salvar a legenda como nova versão desmarca a conferência de fatos', { skip: !existsSync(browserPath) }, async t => {
  const { page, button, caption, capture } = await openCaptionReview(t, 'Legenda original');
  const facts = page.getByRole('group', { name: 'Conferência de fatos confirmados' });
  const date = facts.getByRole('checkbox', { name: 'Data: Sábado' });
  const location = facts.getByRole('checkbox', { name: 'Local: Praça Central' });
  assert.deepEqual([await date.isChecked(), await location.isChecked()], [false, false]);
  await date.check();
  await location.check();
  await button('Editar legenda').click();
  await caption.fill('Nos vemos no sábado!');
  await button('Concluir edição').click();
  assert.deepEqual([await date.isChecked(), await location.isChecked()], [true, true]);
  await button('Salvar versão').click();
  await page.getByText('Salvo · v2', { exact: true }).waitFor();
  await page.getByText('Nos vemos no sábado!', { exact: true }).waitFor();
  await capture('conferencia-apos-salvar');
  assert.deepEqual([await date.isChecked(), await location.isChecked()], [false, false]);
});

test('Editar um fato confirmado desmarca só a conferência desse fato', { skip: !existsSync(browserPath) }, async t => {
  const { page, button, capture } = await openCaptionReview(t, 'Legenda original');
  const facts = page.getByRole('group', { name: 'Conferência de fatos confirmados' });
  const date = facts.getByRole('checkbox', { name: 'Data: Sábado' });
  await date.check();
  await facts.getByRole('checkbox', { name: 'Local: Praça Central' }).check();
  await button('Editar texto do local').click();
  const location = facts.getByRole('checkbox', { name: 'Local: Praça Nova' });
  await capture('conferencia-apos-editar-fato');
  assert.deepEqual([await date.isChecked(), await location.isChecked()], [true, false]);
  await location.check();
  await button('Editar nome do local').click();
  assert.deepEqual(
    [await date.isChecked(), await facts.getByRole('checkbox', { name: 'Endereço: Praça Nova' }).isChecked()],
    [true, false],
  );
});

for (const [change, evidence] of [['Trocar post', 'troca-post'], ['Trocar versão', 'troca-versao']]) {
  test(`${change} fecha a edição e limpa a marca de postado`, { skip: !existsSync(browserPath) }, async t => {
    const { page, button, caption, capture } = await openCaptionReview(t, 'Legenda original');
    const date = page.getByRole('checkbox', { name: 'Data: Sábado' });
    await date.check();
    await button('Editar legenda').click();
    await button('Marcar como postado').click();
    await button(change).click();
    await capture(evidence);
    assert.deepEqual(
      [await caption.count(), await page.getByRole('button', { name: 'Marcar como postado', exact: true, pressed: false }).count()],
      [0, 1],
    );
    assert.equal(await date.isChecked(), false);
  });
}

for (const change of ['Trocar post', 'Sair da revisão']) {
  test(`${change} cancela o compartilhamento nativo durante a preparação do PNG`, { skip: !existsSync(browserPath) }, async t => {
    const { outputFiles } = await build({
      stdin: {
        resolveDir: process.cwd(),
        loader: 'tsx',
        contents: `
          import { useState } from 'react';
          import { createRoot } from 'react-dom/client';
          import StudioReview from './studio/studio-review';

          const canvas = document.createElement('canvas');
          const base = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
          const pngBytes = await base.arrayBuffer();
          const read = Blob.prototype.arrayBuffer;
          Blob.prototype.arrayBuffer = function () {
            Blob.prototype.arrayBuffer = read;
            return new Promise(resolve => { window.finishPngRead = () => resolve(pngBytes); });
          };
          window.sharedFiles = [];
          navigator.canShare = () => true;
          navigator.share = async ({ files }) => { window.sharedFiles.push(files[0].name); };

          function Fixture() {
            const [post, setPost] = useState('Feira');
            return <>
              <button onClick={() => setPost('Bastidores')}>Trocar post</button>
              <button onClick={() => setPost(null)}>Sair da revisão</button>
              {post && <StudioReview title={post} draft={{ pieceId: post, baseVersion: 1, content: {} }} base={base} />}
            </>;
          }
          createRoot(document.body).render(<Fixture />);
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
    const share = page.getByRole('button', { name: 'Compartilhar / Salvar nas Fotos', exact: true });
    await share.click();
    await page.waitForFunction(() => typeof window.finishPngRead === 'function');
    await page.getByRole('button', { name: change, exact: true }).click();
    await page.getByRole('heading', { name: 'Feira', exact: true }).waitFor({ state: 'detached' });
    await page.evaluate(async () => {
      window.finishPngRead();
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    assert.deepEqual(await page.evaluate(() => window.sharedFiles), []);

    if (change === 'Trocar post') {
      await share.click();
      await page.getByText('Arte compartilhada.', { exact: true }).waitFor();
      assert.deepEqual(await page.evaluate(() => window.sharedFiles), ['Bastidores-v1.png']);
    }
  });
}

for (const action of ['Compartilhar / Salvar nas Fotos', 'Baixar PNG']) {
  test(`A revisão ignora "${action}" durante o compartilhamento nativo`, { skip: !existsSync(browserPath) }, async t => {
    const { outputFiles } = await build({
      stdin: {
        resolveDir: process.cwd(),
        loader: 'tsx',
        contents: `
          import { createRoot } from 'react-dom/client';
          import StudioReview from './studio/studio-review';

          const canvas = document.createElement('canvas');
          const base = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
          const pngBytes = await base.arrayBuffer();
          Blob.prototype.arrayBuffer = async () => pngBytes;
          window.shareCalls = 0;
          window.downloadNames = [];
          const click = HTMLAnchorElement.prototype.click;
          HTMLAnchorElement.prototype.click = function () {
            if (this.download) window.downloadNames.push(this.download);
            click.call(this);
          };
          navigator.canShare = () => true;
          navigator.share = async () => {
            window.shareCalls++;
            if (window.finishShare) throw new DOMException('Compartilhamento pendente', 'InvalidStateError');
            await new Promise(resolve => {
              window.finishShare = () => {
                delete window.finishShare;
                resolve();
              };
            });
          };

          createRoot(document.body).render(<StudioReview title="Feira" draft={{ baseVersion: 1, content: {} }} base={base} />);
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
    const share = page.getByRole('button', { name: 'Compartilhar / Salvar nas Fotos', exact: true });
    const download = page.getByRole('button', { name: /^(Baixar PNG|Preparando…)$/ });
    await share.click();
    await page.waitForFunction(() => typeof window.finishShare === 'function');
    await (action === 'Baixar PNG' ? download : share).evaluate(element => element.click());
    assert.deepEqual(await page.evaluate(() => window.downloadNames), [], 'não inicia download atrás da folha de compartilhamento');
    assert.equal(await page.evaluate(() => window.shareCalls), 1);
    assert.equal(await share.isDisabled(), true);
    assert.equal(await download.isDisabled(), true);

    await page.evaluate(() => window.finishShare());
    await page.getByText('Arte compartilhada.', { exact: true }).waitFor();
    await page.evaluate(() => {
      navigator.share = async () => { throw new DOMException('Compartilhamento indisponível', 'NotAllowedError'); };
    });
    const [exported] = await Promise.all([page.waitForEvent('download'), share.click()]);
    assert.equal(exported.suggestedFilename(), 'Feira-v1.png');
    await page.getByText('Arte baixada.', { exact: true }).waitFor();
    assert.equal(await download.isEnabled(), true);
  });
}

test('Fallback de compartilhamento nativo reutiliza o PNG já preparado quando canShare recusa arquivos', { skip: !existsSync(browserPath) }, async t => {
  const { outputFiles } = await build({
    stdin: {
      resolveDir: process.cwd(),
      loader: 'tsx',
      contents: `
        import { createRoot } from 'react-dom/client';
        import StudioReview from './studio/studio-review';

        const canvas = document.createElement('canvas');
        canvas.width = 40;
        canvas.height = 40;
        const context = canvas.getContext('2d');
        context.fillStyle = '#234878';
        context.fillRect(0, 0, 40, 40);
        const base = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg'));

        window.pngPrep = { decodeCalls: 0, encodeCalls: 0, shareCalls: 0 };
        const originalDecode = window.createImageBitmap.bind(window);
        window.createImageBitmap = async (...args) => {
          window.pngPrep.decodeCalls++;
          if (window.failNextDecode) {
            window.failNextDecode = false;
            throw new Error('Falha transitória na decodificação.');
          }
          return originalDecode(...args);
        };
        const originalToBlob = HTMLCanvasElement.prototype.toBlob;
        HTMLCanvasElement.prototype.toBlob = function (callback, type, ...rest) {
          if (type === 'image/png') window.pngPrep.encodeCalls++;
          return originalToBlob.call(this, callback, type, ...rest);
        };
        navigator.canShare = () => false;
        navigator.share = async () => { window.pngPrep.shareCalls++; };

        createRoot(document.body).render(<StudioReview title="Feira" draft={{ baseVersion: 1, content: {} }} base={base} />);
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

  const share = page.getByRole('button', { name: 'Compartilhar / Salvar nas Fotos', exact: true });
  const download = page.getByRole('button', { name: 'Baixar PNG', exact: true });

  const [fallbackDownload] = await Promise.all([page.waitForEvent('download'), share.click()]);
  assert.equal(fallbackDownload.suggestedFilename(), 'Feira-v1.png');
  await page.getByText('Arte baixada.', { exact: true }).waitFor();
  assert.deepEqual(await page.evaluate(() => window.pngPrep), { decodeCalls: 1, encodeCalls: 1, shareCalls: 0 });
  assert.equal(await share.isEnabled(), true);
  assert.equal(await download.isEnabled(), true);

  await page.evaluate(() => {
    window.pngPrep = { decodeCalls: 0, encodeCalls: 0, shareCalls: 0 };
    window.failNextDecode = true;
  });
  const [retryDownload] = await Promise.all([page.waitForEvent('download'), share.click()]);
  assert.equal(retryDownload.suggestedFilename(), 'Feira-v1.png');
  await page.getByText('Arte baixada.', { exact: true }).waitFor();
  assert.deepEqual(await page.evaluate(() => window.pngPrep), { decodeCalls: 2, encodeCalls: 1, shareCalls: 0 });
});
