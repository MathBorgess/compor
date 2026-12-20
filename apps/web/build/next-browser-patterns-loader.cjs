const { createHash } = require('node:crypto');

// Next 16.4.6 bundles this CommonJS module as a self-contained factory.
// Its only browser effect is setting module.exports. Keep unknown builds
// unchanged until the factory and its public exports have been reviewed.
module.exports = function browserPatternExports(source) {
  if (createHash('sha256').update(source).digest('hex') !== '2ec41abbe53eda0f9e0f224ea91e457214c22f8cb56693c8c4880c76ab5e7ced') return source;
  return `
    const patterns = /*#__PURE__*/ (() => {
      const module = {};
      ${source}
      return module.exports;
    })();
    export default patterns;
    export const parse = patterns.parse, compile = patterns.compile,
      tokensToFunction = patterns.tokensToFunction, match = patterns.match,
      regexpToFunction = patterns.regexpToFunction, tokensToRegexp = patterns.tokensToRegexp,
      pathToRegexp = patterns.pathToRegexp;
  `;
};
