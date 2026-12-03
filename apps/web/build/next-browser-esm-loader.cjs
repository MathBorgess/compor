const {existsSync, readFileSync} = require('node:fs');

module.exports = function useNextBrowserESM(source) {
  // Keep the original module address and let Turbopack tree-shake Next's ESM distribution.
  const file = this.resourcePath.replace(/([\\/]node_modules[\\/]next[\\/]dist[\\/])/, '$1esm/');
  if (file === this.resourcePath || !existsSync(file)) return source;
  this.addDependency(file);
  return readFileSync(file, 'utf8');
};
