// Dedicated one-shot loopback process. This never registers a debug route in the Next app.
import {createServer} from 'node:http';
import {randomBytes} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createPinterestApi, PinterestError} from '../../../apps/web/lib/pinterest-api.ts';
import {sample, infer} from './sample.mjs';

const origin = 'http://localhost:3000';
const callback = '/api/studio/pinterest/callback';
const nonce = () => randomBytes(32).toString('hex');
const style = readFileSync(new URL('review.css',import.meta.url),'utf8');
const review = readFileSync(new URL('review.js',import.meta.url),'utf8');
function page(content, n, script='') {
  return `<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Compor · Estudo de referências</title><style nonce="${n}">${style}</style>
  <main><header>Compor <span>Pesquisa visual · sessão local</span></header>${content}</main>
  <script nonce="${n}">history.replaceState(null,'','/');${script}</script></html>`;
}

function form(n, hasSecret) {
  return page(`<h1>Buscar nos meus pins</h1>
    <p>Uma amostra de até 48 pins públicos salvos. O Compor compara texto e imagem neste Mac. Sem geração, treinamento ou envio à OpenAI.</p>
    <form autocomplete="off" method="post" action="/connect">
    ${hasSecret ? '' : '<label>Segredo do aplicativo Pinterest<input type="password" name="client" required autocomplete="off" maxlength="256"></label>'}
    <button>Autorizar leitura no Pinterest</button></form>
    <small>Acesso de leitura a pins e pastas públicas. A credencial do aplicativo fica em memória para uma única troca OAuth. Esta página é exclusiva para quem administra o aplicativo.</small>`, n);
}

export function evaluationServer({clientId, clientSecret, python, model, adapter=createPinterestApi, runSample=sample, evaluate=infer, report=()=>{}}) {
  let pending, formSession, complete=false;
  const server = createServer(async (req,res) => {
    const n = nonce();
    res.setHeader('Content-Type','text/html; charset=utf-8');
    res.setHeader('Cache-Control','no-store, private');
    res.setHeader('Referrer-Policy',req.url==='/'?'same-origin':'no-referrer');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Content-Security-Policy',`default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self' https://www.pinterest.com; img-src https://i.pinimg.com; style-src 'nonce-${n}'; script-src 'nonce-${n}'`);
    const fail = (status=403, message='Sessão inválida ou expirada.') => {
      res.writeHead(status);
      res.end(page('<h1>'+message+'</h1>',n));
    };
    const finish = () => {complete=true; pending=undefined; formSession=undefined; server.close();};
    if (complete || !server.listening) return fail();
    const host = 'localhost:'+server.address().port;
    const origin = 'http://'+host;
    if (req.headers.host !== host || !req.url?.startsWith('/')) return fail();
    let url;
    try { url = new URL(req.url,origin); } catch { return fail(400); }
    if (url.origin !== origin) return fail();
    const cookie = req.headers.cookie?.split(/; */).find(x=>x.startsWith('compor_eval='))?.slice(12);
    const set = (value, age) => res.setHeader('Set-Cookie', 'compor_eval='+value+'; HttpOnly; SameSite=Lax; Path=/; Max-Age='+age);
    if (req.method==='GET' && req.url==='/' && !pending) {
      formSession=nonce();
      set(formSession,600);
      return res.end(form(n, Boolean(clientSecret)));
    }
    if (req.method==='POST' && req.url==='/connect' && !pending && formSession && cookie===formSession &&
        req.headers.origin===origin && req.headers['content-type']?.split(';')[0]==='application/x-www-form-urlencoded') {
      let body='';
      try {
        for await (const piece of req) {
          body+=piece;
          if (body.length>1024) return fail(400);
        }
      } catch { return fail(400); }
      if (pending || !formSession || cookie!==formSession) return fail();
      const secret=clientSecret || new URLSearchParams(body).get('client');
      if (!secret || !/^[!-~]{12,256}$/.test(secret)) return fail(400,'Verifique a configuração local.');
      const api=adapter({clientId,clientSecret:secret,redirectUri:origin+callback,includeMetadata:true});
      clientSecret=undefined;
      pending={state:nonce(),api,expires:Date.now()+600000};
      res.writeHead(303,{location:api.authorize(pending.state)});
      return res.end();
    }
    if (req.method==='POST') return fail(403,'Origem ou sessão do formulário inválida.');
    if (req.method!=='GET'||url.pathname!==callback||!pending||cookie!==formSession||Date.now()>pending.expires||
        url.searchParams.getAll('state').length!==1||url.searchParams.get('state')!==pending.state) return fail();
    const {api}=pending;
    pending=undefined;
    complete=true;
    set('',0);
    const code=url.searchParams.get('code');
    if (url.searchParams.has('error') || url.searchParams.getAll('code').length!==1 || !code || !/^[!-~]{1,4096}$/.test(code)){
      finish();
      return fail(400,'Leitura não autorizada.');
    }
    let step='oauth';
    try {
      const grant=await api.exchange(code);
      step='read';
      report({step:'oauth',status:200});
      const {entries,coverage}=await runSample(api,grant.accessToken);
      report({coverage});
      if (!entries.length) return fail(422,coverage.boards===0
        ? 'Nenhuma pasta pública acessível nesta amostra.'
        : 'Nenhum pin com prévia compatível nesta amostra.');
      step='inference';
      const {summary,positions,retained}=await evaluate(entries,python,model);
      report({summary});
      const payload={summary,coverage,positions,pins:retained.map(i=>({i,link:entries[i].link,preview:entries[i].preview}))};
      // Data for the signed-in owner only. Never interpolate provider data as markup.
      const json=JSON.stringify(payload).replaceAll('<','\\u003c');
      res.end(page('<section id="review"></section>',n,'const data='+json+';'+review));
    } catch(e) {
      const status=e instanceof PinterestError?e.status:500;
      const reason=e instanceof PinterestError?e.reason:undefined;
      report({step,status,reason});
      if (reason==='pinner_data_access_denied') {
        return fail(403,'O Pinterest exige aprovação do aplicativo para ler dados de contas pessoais.');
      }
      fail(status,status===403?'O Pinterest negou a leitura nesta conta. Confira as permissões do aplicativo.':'Não foi possível concluir a etapa '+step+'.');
    } finally {finish();}
  });
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const {PINTEREST_CLIENT_ID:clientId,PINTEREST_CLIENT_SECRET:clientSecret}=process.env;
  if(!/^[0-9]+$/.test(clientId??'') || process.argv.length!==4) throw Error('Informe ID do app, Python e diretório do modelo.');
  const server=evaluationServer({clientId,clientSecret,python:process.argv[2],model:process.argv[3],report:value=>console.log(JSON.stringify(value))});
  server.listen(3000,'127.0.0.1',()=>console.log('Compor · '+origin+' · uma execução · 10 min para conectar'));
  setTimeout(()=>server.close(),600000).unref();
}
