# Site público do Compor

Landing estática em pt-BR para `https://compor.mathai.com.br`. Astro gera HTML, CSS e JS na build. O Cloudflare Workers serve essa pasta como [static assets](https://developers.cloudflare.com/workers/static-assets/), sem Worker script e sem o adapter SSR. O guia usado é o de [Astro estático na Cloudflare](https://developers.cloudflare.com/workers/framework-guides/web-apps/astro/).

O aplicativo Demo em Next.js, previsto para a Vercel, fica reservado em [`apps/web`](../web/README.md). Este site não altera `prototypes/compor-mcp`.

## Comandos

Na pasta `apps/site`, com Node.js 22.12 ou mais novo:

```sh
npm ci
npm run dev
```

`npm run dev` sobe o Astro em `http://127.0.0.1:4321`.

```sh
npm run build
```

A saída é `apps/site/dist` (`./dist` a partir desta pasta). O `wrangler.jsonc` aponta `assets.directory` para essa pasta. A build também grava `dist/_headers` e confere o texto da página.

```sh
npm run preview
```

Serve a build pelo Astro.

```sh
npm run build
npm run cf-dev
```

`wrangler dev` entrega `dist` como o Workers vai entregar, inclusive a página 404. Rode a build antes: o Wrangler não compila o Astro.

Publicar, só depois do ok de quem mantém o domínio:

```sh
npm run deploy
```

Isso executa `astro build` e `wrangler deploy`. A zona `mathai.com.br` precisa estar na mesma conta Cloudflare. O `wrangler.jsonc` registra o custom domain `compor.mathai.com.br` e deixa `workers_dev` desligado. A data de compatibilidade é `2026-10-31`. Logs e traces ficam ligados em `observability`.

No Workers Builds, o diretório raiz do projeto é `apps/site`. Build: `npm ci && npm run build`. Deploy: `npx wrangler deploy`.

## Rotas

| Caminho | Arquivo |
| --- | --- |
| `/` | `src/pages/index.astro` |
| `/connector/` | `src/pages/connector.astro` |
| 404 | `src/pages/404.astro` |

Páginas estáticas futuras, inclusive rotas de SEO, entram em `src/pages/` e passam a constar no sitemap gerado em `dist/sitemap-index.xml`. O layout já inclui meta, Open Graph e o ponto de JSON-LD. `public/robots.txt` aponta para o sitemap.

## Lista e CTA

“Entrar na lista” abre o formulário de e-mail em `#lista`. Não há backend nem inscrição automática: o visitante precisa enviar a mensagem no seu programa de e-mail. Confirme a caixa antes de publicar. O alvo padrão é `mailto:we@mathai.com.br`; configure outro destinatário com `PUBLIC_WAITLIST_SUBMIT_TARGET`.

## Analytics

Os eventos da Frente 1 ficam em `sessionStorage` (até 40 por origem na aba). Eles incluem apenas o nome do evento e os UTMs, não o e-mail, as imagens nem os links de referência. `waitlist_submit` significa que o visitante pediu para abrir a mensagem; não confirma entrega. O link para o estúdio carrega os UTMs para a segunda origem. Não há coleta central para esses eventos.

Cloudflare Web Analytics, sem dependência nova. O beacon `https://static.cloudflareinsights.com/beacon.min.js` só entra no HTML quando `CF_WEB_ANALYTICS_TOKEN` está definido na build. Vazio, o script não é renderizado.

```sh
CF_WEB_ANALYTICS_TOKEN=seu-token npm run build
```

Com o token, a build também libera na CSP o script e o envio para `cloudflareinsights.com`. Sem o token, esses hosts ficam de fora.
