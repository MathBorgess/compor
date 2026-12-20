import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import test from 'node:test';
import {runInNewContext} from 'node:vm';
import React from 'react';
import {jsx} from 'react/jsx-runtime';
import {renderToStaticMarkup} from 'react-dom/server';
import config from '../next.config.mjs';
import StudioError from '../pages/_error.tsx';

const require=createRequire(new URL('../next.config.mjs',import.meta.url));
const rule=config.turbopack.rules['*.js'];
const loaderPath=require.resolve(rule.loaders[0]);
const load=require(loaderPath);
const {loadGetInitialProps}=require('next/dist/shared/lib/utils');
const read=file=>readFileSync(file,'utf8');
const esmFile=path=>require.resolve('next/dist/esm/'+path);
const bootstrap='client/index.js';
const original=read(esmFile(bootstrap));

function transform(path,loader=load) {
  const resourcePath=require.resolve('next/dist/'+path);
  const deps=[];
  const output=loader.call({resourcePath,addDependency:file=>deps.push(file)},read(resourcePath));
  assert.deepEqual(deps,[esmFile(path)]);
  return output;
}

// Execute the production handler from the installed Next bootstrap. Stub its
// page cache and the DOM commit, keeping real React and Next's getInitialProps.
function errorHandler(source) {
  const handler=source.match(/^function renderError\(renderErrorProps\) \{[\s\S]*?^\}/m)?.[0];
  assert.ok(handler,'Revisar o ponto de entrada de erros do Next');
  return handler;
}

function harness(page) {
  const calls=[];
  const styles=[{href:'/normal.css'}];
  const context={
    process:{env:{NODE_ENV:'production'}},console:{error(){}},
    _jsx:jsx,loadGetInitialProps,router:{},initialData:{page:'/',query:{}},asPath:'/',lastAppProps:undefined,
    wrapApp:App=>App,
    pageLoader:{async loadPage(path){calls.push(path);return {page,styleSheets:styles};}},
    doRender({App,Component,props,styleSheets}){
      // Next records this identity before attempting the render, even on failure.
      context.lastAppProps={Component};
      return {html:renderToStaticMarkup(jsx(App,{Component,...props})),styleSheets};
    },
  };
  const renderError=runInNewContext('('+errorHandler(transform(bootstrap))+')',context);
  const App=({Component,pageProps})=>jsx(Component,pageProps);
  return {calls,styles,render:err=>renderError({App,err})};
}

test('o erro normal preserva a página /_error do estúdio e suas folhas de estilo',async t=>{
  // The worker initializes tsx before chdir, so the copied page can use classic JSX.
  if(!Object.hasOwn(globalThis,'React')){
    globalThis.React=React;
    t.after(()=>{delete globalThis.React;});
  }
  const app=harness(StudioError);
  const result=await app.render({statusCode:500});
  assert.equal(result.html,renderToStaticMarkup(jsx(StudioError,{statusCode:500})));
  assert.equal(result.styleSheets,app.styles);
  assert.deepEqual(app.calls,['/_error']);
});

test('se a própria página de erro falhar, o alerta em português dispensa chunks adicionais',async()=>{
  const app=harness(()=>{throw Error('falha na página de erro');});
  await assert.rejects(app.render(Error('falha inicial')),/falha na página de erro/);
  const result=await app.render(Error('falha na página de erro'));
  assert.equal(result.html,'<p role="alert">Não foi possível abrir o estúdio. Recarregue a página.</p>');
  assert.equal(result.styleSheets.length,0);
  assert.deepEqual(app.calls,['/_error','/_error']);
  assert.doesNotMatch(errorHandler(transform(bootstrap)),/\bimport\s*\(/);
});

test('a regra de produção preserva o carregamento de scripts e o restante do bootstrap',()=>{
  const [browser,production,match]=rule.condition.all;
  assert.deepEqual([browser,production],['browser','production']);
  assert.match(require.resolve('next/dist/'+bootstrap),match.path);
  const output=transform(bootstrap);
  assert.notEqual(output,original);
  assert.equal(output.replace(errorHandler(output),''),original.replace(errorHandler(original),''));
  assert.match(output,/initScriptLoader\(initialData\.scriptLoader\)/);
  for(const path of ['client/script.js','pages/_error.js','pages/_app.js']){
    assert.equal(transform(path),read(esmFile(path)));
  }
});

test('um único byte novo no bootstrap conserva o fallback original do Next',()=>{
  const changed=original+'\n';
  // Simulate a Next upgrade without writing into node_modules or patching global fs.
  const module={exports:{}};
  runInNewContext(read(loaderPath),{
    module,require:name=>name==='node:fs'?{
      ...require(name),readFileSync:file=>file===esmFile(bootstrap)?changed:read(file),
    }:require(name),
  });
  assert.equal(transform(bootstrap,module.exports),changed);
});
