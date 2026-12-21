import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import React from 'react';
import * as runtime from 'react/jsx-runtime';
import {renderToStaticMarkup} from 'react-dom/server';
import config from '../next.config.mjs';
import * as hooks from '../lib/studio-react/index.ts';
import * as jsx from '../lib/studio-react/jsx-runtime.ts';

const rule=config.turbopack.rules['*.{ts,tsx}'];
const require=createRequire(new URL('../next.config.mjs',import.meta.url));
const transform=require(rule.loaders[0]);
test('somente componentes e hooks de produção do estúdio recebem a fachada ESM no navegador',()=>{
  const [target,mode,{path}]=rule.condition.all;
  assert.deepEqual([target,mode],['browser','production']);
  assert.ok(path.test('apps/web/studio/studio-app.tsx')&&path.test('studio/use-parallel-exploration.ts'));
  for(const file of ['pages/index.tsx','studio/nested/test.tsx','lib/studio-react/index.ts','lib/studio-react/jsx-runtime.ts'])assert.ok(!path.test(file));
  const sample=`'use client';
import type {ReactNode} from 'react';
import {useState} from "react";
const text = "from 'react'";`;
  const compiled=transform.call({resourcePath:'studio/test.tsx'},sample);
  assert.equal(compiled,"/** @jsxImportSource ../lib/studio-react */\n"+sample.replace('"react"',"'../lib/studio-react'"));
  const custom='/** @jsxImportSource custom */\nconst text = "from \'react\'";';
  assert.equal(transform.call({resourcePath:'studio/test.tsx'},custom),custom);
  for(const source of ["import {futureHook} from 'react';","import * as React from 'react';"]){
    assert.equal(transform.call({resourcePath:'studio/test.ts'},source),source);
  }
  assert.equal(transform.call({resourcePath:'studio/test.ts'},sample),sample.replace('"react"',"'../lib/studio-react'"));
});

test('a fachada usa a mesma instância de React e preserva hooks, JSX, fragmentos e chaves',()=>{
  assert.equal(hooks.default,React);
  for(const [key,value] of Object.entries(hooks)){
    if(key!=='default')assert.equal(value,React[key]);
  }
  for(const key of ['jsx','jsxs','Fragment'])assert.equal(jsx[key],runtime[key]);
  function Component(){
    const [value]=hooks.useState('Tinta');
    return jsx.jsxs(jsx.Fragment,{children:[jsx.jsx('b',{children:value},'k'),' azul']});
  }
  const element=jsx.jsx(Component,{},'key');
  assert.equal(element.key,'key');
  assert.equal(renderToStaticMarkup(element),'<b>Tinta</b> azul');
});
