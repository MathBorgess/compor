const ts = require('typescript');
const supported = new Set([
  'useState','useEffect','useId','useRef','Fragment','createElement','memo','useCallback',
  'useEffectEvent','useImperativeHandle','useMemo','useLayoutEffect','Suspense',
]);

// Only the studio's production browser graph uses these static ESM bindings.
// Leave strings, type-only imports, server rendering and React itself alone.
module.exports = function studioReact(source) {
  const file = ts.createSourceFile(this.resourcePath, source, ts.ScriptTarget.Latest);
  const jsx = this.resourcePath.endsWith('.tsx') && !source.includes('@jsxImportSource');
  for (const statement of [...file.statements].reverse()) {
    if (!ts.isImportDeclaration(statement) || !statement.importClause || statement.importClause.isTypeOnly ||
        statement.moduleSpecifier.text !== 'react') continue;
    const bindings = statement.importClause.namedBindings;
    if (bindings && (!ts.isNamedImports(bindings) ||
        bindings.elements.some(item => !item.isTypeOnly && !supported.has((item.propertyName ?? item.name).text)))) continue;
    const specifier = statement.moduleSpecifier;
    source = source.slice(0, specifier.getStart(file)) + "'../lib/studio-react'" + source.slice(specifier.end);
  }
  return jsx ? '/** @jsxImportSource ../lib/studio-react */\n' + source : source;
};
