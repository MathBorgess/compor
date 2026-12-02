import assert from 'node:assert/strict';
import {readdirSync, readFileSync} from 'node:fs';
import {join, relative} from 'node:path';
import {fileURLToPath} from 'node:url';
import test from 'node:test';
import ts from 'typescript';

const app = fileURLToPath(new URL('../../apps/web/', import.meta.url));

function sourceFiles(dir) {
  return readdirSync(dir, {withFileTypes:true}).flatMap(entry => {
    const file = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(file);
    return /\.tsx?$/.test(entry.name) && !entry.name.endsWith('.d.ts') ? [file] : [];
  });
}

function importedModule(statement) {
  if (ts.isImportDeclaration(statement)) {
    const clause = statement.importClause;
    if (clause?.isTypeOnly) return null;
    const bindings = clause?.namedBindings;
    if (!clause?.name && bindings && ts.isNamedImports(bindings) &&
      bindings.elements.length > 0 && bindings.elements.every(element => element.isTypeOnly)) return null;
  } else if (ts.isExportDeclaration(statement)) {
    const clause = statement.exportClause;
    if (statement.isTypeOnly || clause && ts.isNamedExports(clause) &&
      clause.elements.length > 0 && clause.elements.every(element => element.isTypeOnly)) return null;
  } else return null;
  return statement.moduleSpecifier && ts.isStringLiteral(statement.moduleSpecifier) ? statement.moduleSpecifier.text : null;
}

test('the web app has no cycles in its static runtime imports', () => {
  const files = new Set(['studio','pages','lib','handlers'].flatMap(directory => sourceFiles(join(app,directory))));
  const config = ts.readConfigFile(join(app,'tsconfig.json'), ts.sys.readFile);
  assert.equal(config.error, undefined);
  const options = ts.parseJsonConfigFileContent(config.config,ts.sys,app).options;
  const cache = ts.createModuleResolutionCache(app, file => file, options);
  const checked = new Set();
  const visiting = new Set();

  function visit(file) {
    if (checked.has(file)) return;
    if (visiting.has(file)) {
      const path = [...visiting, file];
      assert.fail(path.slice(path.indexOf(file)).map(step => relative(app,step)).join(' → '));
    }
    visiting.add(file);
    const source = ts.createSourceFile(file,readFileSync(file,'utf8'),ts.ScriptTarget.Latest);
    for (const statement of source.statements) {
      const module = importedModule(statement);
      if (!module) continue;
      const target = ts.resolveModuleName(module,file,options,ts.sys,cache).resolvedModule?.resolvedFileName;
      if (files.has(target)) visit(target);
    }
    visiting.delete(file);
    checked.add(file);
  }

  for (const file of files) visit(file);
});
