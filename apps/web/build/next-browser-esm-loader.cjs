const {createHash} = require('node:crypto');
const {existsSync, readFileSync} = require('node:fs');

module.exports = function useNextBrowserESM(source) {
  // Keep the original module address and let Turbopack tree-shake Next's ESM distribution.
  const file = this.resourcePath.replace(/([\\/]node_modules[\\/]next[\\/]dist[\\/])/, '$1esm/');
  if (file === this.resourcePath || !existsSync(file)) return source;
  this.addDependency(file);
  const esm = readFileSync(file, 'utf8');
  // Only the last-resort branch, reached after the site's own /_error fails.
  // Avoid fetching two more chunks when the application is already offline.
  // Keep the stock handler on any change to the reviewed Next bootstrap.
  if (file.replaceAll('\\','/').endsWith('/esm/client/index.js') &&
      createHash('sha256').update(esm).digest('hex') === '5a009c7b65fb1cb2cc2f038d6ef0e1a96a346ff01821d508b01533371cf5ce4d') {
    return esm
      .replace("import('../pages/_error')", `Promise.resolve({default: function FatalError(){
        return _jsx('p',{role:'alert',children:'Não foi possível abrir o estúdio. Recarregue a página.'})
      }})`)
      .replace("import('../pages/_app')", `Promise.resolve({default: function ErrorApp({Component,pageProps}){
        return _jsx(Component,pageProps)
      }})`);
  }
  return esm;
};
