import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import test from 'node:test';
import config from '../next.config.mjs';

test('a fachada ESM do matcher do Next conserva a API e ignora versões desconhecidas', async () => {
  const require = createRequire(new URL('../next.config.mjs', import.meta.url));
  const rule = config.turbopack.rules['index.js'];
  const filename = require.resolve('next/dist/compiled/path-to-regexp');
  const [browser, production, match] = rule.condition.all;
  assert.deepEqual([browser, production], ['browser','production']);
  assert.match(filename, match.path);
  assert.doesNotMatch(require.resolve('react'), match.path);
  const original = require(filename);
  const source = await readFile(filename,'utf8');
  const load = require(rule.loaders[0]);
  assert.equal(load(source + '\n'),source + '\n');
  const compiled = load(source);
  assert.notEqual(compiled,source);
  // Exercise real ESM imports before the test runner's CommonJS interop.
  const url = 'data:text/javascript;base64,' + Buffer.from(compiled).toString('base64');
  const {esm} = await import('data:text/javascript,' + encodeURIComponent(`export * as esm from "${url}";`));
  assert.deepEqual(Object.keys(esm.default).sort(),Object.keys(original).sort());
  for (const name of Object.keys(original)) assert.equal(esm[name],esm.default[name]);
  function route(api) {
    const path = '/projetos/:project/posts/:post';
    const keys = [], tokens = api.parse(path);
    const build = api.compile(path);
    const args = {project:'azul',post:'story'};
    const url = build(args);
    const re = api.pathToRegexp(path, keys);
    return [tokens,url,api.tokensToFunction(tokens)(args),String(api.tokensToRegexp(tokens)),
      api.regexpToFunction(re,keys)(url),api.match(path)(url),api.match(path)('/projetos')];
  }
  assert.deepEqual(route(esm),route(original));
});
