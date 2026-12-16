import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {createServer} from 'node:http';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
import {chromium} from 'playwright-core';

const browserPath = process.env.BROWSER_EXECUTABLE_PATH;

test('Grade de lâminas preserva foco por teclado ao mover para as bordas e ao remover lâminas', {skip: !browserPath || !existsSync(browserPath), timeout: 30000}, async t => {
  const bundle = await build({
    stdin: {
      loader: 'tsx',
      resolveDir: fileURLToPath(new URL('../', import.meta.url)),
      contents: `
        import {useState} from 'react';
        import {createRoot} from 'react-dom/client';
        import StudioEditor from './studio/studio-editor';
        import './studio/studio-guided.css';
        import './studio/studio-shell.css';
        import './studio/style.css';

        const initialFrames = [
          {id: 'f1', position: 1, role: 'Capa', headline: 'Gancho inicial', body: '', visualCue: '', assetId: null},
          {id: 'f2', position: 2, role: 'Problema', headline: 'Dor principal', body: '', visualCue: '', assetId: null},
          {id: 'f3', position: 3, role: 'Mecanismo', headline: 'Como funciona', body: '', visualCue: '', assetId: null},
          {id: 'f4', position: 4, role: 'Prova', headline: 'Resultado real', body: '', visualCue: '', assetId: null},
          {id: 'f5', position: 5, role: 'CTA', headline: 'Convite final', body: '', visualCue: '', assetId: null},
        ];

        function Screen() {
          const [frames, setFrames] = useState(initialFrames);
          const [activeFrameId, setActiveFrameId] = useState('f1');
          const draft = {
            pieceId: 'piece-1',
            baseVersion: 1,
            content: {headline: 'Gancho inicial', price: '', date: '', caption: '', fields: [], frames},
          };
          return (
            <div className="compor-studio" style={{padding: 16, background: '#f7f5ef', height: '100vh', display: 'grid', gridTemplateRows: 'auto 1fr', gap: 8, boxSizing: 'border-box'}}>
              <div><button type="button" onClick={() => setFrames(initialFrames)}>Resetar lâminas</button></div>
              <div className="guided-artwork-editor" style={{minHeight: 0, height: '100%'}}>
                <StudioEditor
                draft={draft}
                brief={{}}
                format="carousel"
                frames={frames}
                activeFrameId={activeFrameId}
                onSelectFrame={setActiveFrameId}
                onReorderFrame={(from, to) => {
                  setFrames(prev => {
                    if (from < 0 || to < 0 || from >= prev.length || to >= prev.length || from === to) return prev;
                    const next = [...prev];
                    const [moved] = next.splice(from, 1);
                    next.splice(to, 0, moved);
                    return next.map((item, idx) => ({...item, position: idx + 1}));
                  });
                }}
                onRemoveFrame={frameId => {
                  setFrames(prev => prev.filter(item => item.id !== frameId).map((item, idx) => ({...item, position: idx + 1})));
                }}
              />
              </div>
            </div>
          );
        }

        createRoot(document.getElementById('root')!).render(<Screen />);
      `,
    },
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'browser',
    target: 'es2022',
    jsx: 'automatic',
    outdir: 'studio-editor-grid-focus-fixture',
    external: ['/studio/*'],
    define: {'process.env.NODE_ENV': '"production"'},
  });

  const files = Object.fromEntries(bundle.outputFiles.map(file => [file.path.endsWith('.js') ? '/fixture.js' : '/fixture.css', file.contents]));
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (url.pathname in files) {
      return res.writeHead(200, {'content-type': url.pathname.endsWith('.js') ? 'text/javascript' : 'text/css'}).end(files[url.pathname]);
    }
    res.writeHead(200, {'content-type': 'text/html'}).end('<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/fixture.css"><div id="root"></div><script type="module" src="/fixture.js"></script>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); });

  const browser = await chromium.launch({executablePath: browserPath, headless: true});
  t.after(() => browser.close());
  const page = await browser.newPage({viewport: {width: 960, height: 720}});
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));

  const activeSummary = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => {
    const el = document.activeElement;
    resolve({
      tag: el?.tagName ?? null,
      ariaLabel: el?.getAttribute('aria-label') ?? null,
      className: el?.className ?? null,
      cardLabel: el?.closest('article')?.getAttribute('aria-label') ?? null,
      cardHeading: el?.closest('article')?.querySelector('strong')?.textContent ?? null,
      focusVisible: Boolean(el?.matches(':focus-visible')),
    });
  }))));

  await page.goto(`http://127.0.0.1:${server.address().port}`);
  await page.getByRole('button', {name: 'Ver grade (5)', exact: true}).click();
  await page.getByRole('region', {name: 'Grade de lâminas do post', exact: true}).waitFor();

  await t.test('mover lâmina para a primeira e última posição mantém foco no botão oposto sem cair no BODY', async () => {
    const moveLeft2 = page.getByRole('button', {name: 'Mover lâmina 2 para antes', exact: true});
    await moveLeft2.focus();
    await page.keyboard.press('Enter');

    let focused = await activeSummary();
    assert.notEqual(focused.tag, 'BODY', 'mover para a primeira posição não pode derrubar o foco no BODY');
    assert.equal(focused.ariaLabel, 'Mover lâmina 1 para depois');
    assert.equal(focused.cardLabel, 'Lâmina 1');
    assert.equal(focused.cardHeading, '1. Problema');
    assert.equal(focused.focusVisible, true);

    // Move right off the edge (1 -> 2 -> 3 -> 4): stays on the corresponding → button
    for (const pos of [2, 3, 4]) {
      await page.keyboard.press('Enter');
      focused = await activeSummary();
      assert.equal(focused.ariaLabel, `Mover lâmina ${pos} para depois`);
      assert.equal(focused.cardHeading, `${pos}. Problema`);
    }

    // Move right to last position (4 -> 5): → becomes disabled, focus moves to opposite ← button
    await page.keyboard.press('Enter');
    focused = await activeSummary();
    assert.notEqual(focused.tag, 'BODY', 'mover para a última posição não pode derrubar o foco no BODY');
    assert.equal(focused.ariaLabel, 'Mover lâmina 5 para antes');
    assert.equal(focused.cardLabel, 'Lâmina 5');
    assert.equal(focused.cardHeading, '5. Problema');
    assert.equal(focused.focusVisible, true);
  });

  await t.test('remover lâmina move o foco para a lâmina vizinha e faz fallback ao atingir o mínimo', async () => {
    await page.getByRole('button', {name: 'Resetar lâminas', exact: true}).click();
    const remove2 = page.getByRole('button', {name: 'Remover lâmina 2', exact: true});
    await remove2.focus();
    await page.keyboard.press('Enter');

    let focused = await activeSummary();
    assert.notEqual(focused.tag, 'BODY', 'remover lâmina do meio não pode derrubar o foco no BODY');
    assert.equal(focused.ariaLabel, 'Remover lâmina 2');
    assert.equal(focused.cardLabel, 'Lâmina 2');
    assert.equal(focused.cardHeading, '2. Mecanismo');
    assert.equal(focused.focusVisible, true);

    // Remove the last slide (position 4 of 4) hitting minFrames=3 where × disappears
    const remove4 = page.getByRole('button', {name: 'Remover lâmina 4', exact: true});
    await remove4.focus();
    await page.keyboard.press('Enter');

    focused = await activeSummary();
    assert.notEqual(focused.tag, 'BODY', 'remover última lâmina ao atingir o mínimo não pode derrubar o foco no BODY');
    assert.equal(focused.className, 'studio-frame-grid-preview');
    assert.equal(focused.cardLabel, 'Lâmina 3');
    assert.equal(focused.cardHeading, '3. Prova');
    assert.equal(focused.focusVisible, true);
  });

  await t.test('interação por mouse não exibe anel focus-visible indevido nem rouba foco externo', async () => {
    await page.getByRole('button', {name: 'Resetar lâminas', exact: true}).click();
    await page.getByRole('button', {name: 'Mover lâmina 2 para antes', exact: true}).click();

    const afterMouseMove = await activeSummary();
    assert.equal(afterMouseMove.focusVisible, false, 'clique de mouse não deve ativar :focus-visible');

    const textsToggle = page.getByRole('button', {name: 'Textos', exact: true});
    await textsToggle.focus();
    assert.equal((await activeSummary()).tag, 'BUTTON');
    assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'Textos');
  });

  await t.test('abrir prévia com Enter transfere foco para a lâmina correspondente na faixa', async () => {
    const grid = page.getByRole('region', {name: 'Grade de lâminas do post', exact: true});
    const preview = grid.getByRole('button', {name: /Como funciona/});
    const chip = page.getByRole('button', {name: '3. Mecanismo Planejada', exact: true});

    await preview.focus();
    await page.keyboard.press('Enter');
    await grid.waitFor({state: 'hidden'});

    const focused = await activeSummary();
    assert.notEqual(focused.tag, 'BODY');
    assert.equal(await chip.evaluate(button => button === document.activeElement), true);
    assert.equal(await chip.getAttribute('aria-current'), 'true');
    assert.equal(focused.focusVisible, true);
  });

  await t.test('sair da grade sem foco na prévia não redireciona o foco', async () => {
    const toggle = page.getByRole('button', {name: 'Ver grade (5)', exact: true});
    const grid = page.getByRole('region', {name: 'Grade de lâminas do post', exact: true});
    if (!(await grid.isVisible())) await toggle.click();
    await toggle.focus();
    await page.keyboard.press('Enter');
    await grid.waitFor({state: 'hidden'});
    assert.equal(await toggle.evaluate(button => button === document.activeElement), true);

    await toggle.click();
    await grid.getByRole('button', {name: /Como funciona/}).evaluate(button => button.click());
    await grid.waitFor({state: 'hidden'});
    assert.equal(await toggle.evaluate(button => button === document.activeElement), true);

    await toggle.click();
    const chip = page.getByRole('button', {name: '4. Prova Planejada', exact: true});
    await chip.click();
    await grid.waitFor({state: 'hidden'});
    assert.equal(await chip.evaluate(button => button === document.activeElement), true);
    assert.equal((await activeSummary()).focusVisible, false);
  });

  assert.deepEqual(errors, []);
});
