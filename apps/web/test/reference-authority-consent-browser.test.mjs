import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {chromium} from 'playwright-core';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {basename} from 'node:path';
import {spawn} from 'node:child_process';
import {createServer as createSocket} from 'node:net';
import {waitForApp,stopApp} from './wait-for-app.mjs';

const browserPath=process.env.BROWSER_EXECUTABLE_PATH||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
test('Workspace invalida consentimento ao trocar conta e ao sair',{skip:!existsSync(browserPath),timeout:60000},async t=>{
 const fixture=await mkdtemp(new URL('../pages/authority-consent-test-',import.meta.url));let child,browser;
 t.after(async()=>{try{await browser?.close();}finally{try{await stopApp(child);}finally{await rm(fixture,{recursive:true,force:true});}}});
 await writeFile(new URL('index.jsx',`file://${fixture}/`),`'use client';import Workspace from '../../studio/workspace';import {grantReferenceAuthorityConsent,readReferenceAuthorityConsent} from '../../lib/reference-authority-consent';if(typeof window!=='undefined'){window.testGrant=user=>grantReferenceAuthorityConsent(user);window.testRead=user=>readReferenceAuthorityConsent(user);}export default function Page(){return <Workspace loginAvailable/>;}`);
 const socket=createSocket();await new Promise(resolve=>socket.listen(0,'127.0.0.1',resolve));const port=socket.address().port;await new Promise(resolve=>socket.close(resolve));const origin=`http://127.0.0.1:${port}`;
 let startup='';child=spawn(process.execPath,['node_modules/next/dist/bin/next','dev','-p',String(port),'-H','127.0.0.1'],{stdio:['ignore','pipe','pipe'],env:{...process.env,APP_ORIGIN:origin}});for(const stream of [child.stdout,child.stderr])stream.on('data',chunk=>{startup=(startup+chunk).slice(-6000);});
 await waitForApp({url:`${origin}/${basename(fixture)}`,child,signal:t.signal,diagnostics:()=>startup});browser=await chromium.launch({executablePath:browserPath,headless:true});const page=await browser.newPage();page.setDefaultTimeout(10000);
 const alice='00000000-0000-4000-8000-000000000001',bob='00000000-0000-4000-8000-000000000002';let identity=alice,holdGrant=false,releaseGrant,markGrant;
 const grantPending=new Promise(resolve=>{markGrant=resolve;});
 await page.route('**/auth/session',route=>route.fulfill({json:{state:'connected',userId:identity}}));await page.route('**/auth/sign-out',route=>route.fulfill({json:{state:'signed-out'}}));await page.route('**/api/projects',route=>route.fulfill({json:{projects:[]}}));
 await page.route('**/api/studio/reference-authority/consent',route=>{const body=route.request().postDataJSON(),finish=()=>route.fulfill({json:{status:'granted',consentId:body.consentId,capability:'A'.repeat(43)}});if(holdGrant)return new Promise(resolve=>{releaseGrant=()=>{void finish().then(resolve);};markGrant();});return finish();});
 await page.goto(`${origin}/${basename(fixture)}`);await page.getByLabel('Nome do projeto',{exact:true}).waitFor();await page.evaluate(user=>window.testGrant(user),alice);assert.ok(await page.evaluate(user=>window.testRead(user),alice));
 identity=bob;await page.evaluate(()=>window.dispatchEvent(new Event('focus')));await page.waitForFunction(user=>window.testRead(user)===null,alice);await page.evaluate(user=>window.testGrant(user),bob);assert.ok(await page.evaluate(user=>window.testRead(user),bob));
 holdGrant=true;await page.evaluate(user=>{window.pendingGrant=window.testGrant(user).then(()=>true,()=>false);},bob);await grantPending;
 await page.getByLabel(/Conta:/).click();await page.getByRole('button',{name:'Sair',exact:true}).click();await page.waitForFunction(user=>window.testRead(user)===null,bob);
 releaseGrant();assert.equal(await page.evaluate(()=>window.pendingGrant),false);assert.equal(await page.evaluate(user=>window.testRead(user),bob),null);
});
