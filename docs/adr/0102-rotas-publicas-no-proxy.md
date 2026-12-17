# ADR 0102 — Resolver as URLs do estúdio no servidor

Implementação local em 17/12/2026. O estúdio tem uma única página e controla o histórico no navegador. O cliente recebia também o código de interpretação de rewrites do Next para rotas que só o servidor precisa resolver. O build durante a implementação da revisão já media 300.862 bytes gzip diante do limite de 300.000.

A tabela de destinos fixos passou de `next.config.mjs` para `lib/studio-rewrites.ts`, usada por `proxy.ts`. Isso substitui apenas a localização das regras do [ADR 0068](0068-prototipo-pages-router-com-paridade-http.md). As URLs públicas de autenticação, consentimento, descoberta MCP e favicon, a página em `/projetos/...`, a entrada leve e o bloqueio de acesso direto a `/api/__compor_bridge/...` permanecem. Os handlers preservam autenticação e autorização. Há agora passagem pelo proxy nas rotas correspondentes.

A reescrita usa a origem da própria requisição e conserva sua query. Ativamos `skipProxyUrlNormalize` para preservar também a origem de loopback. Com a normalização de `127.0.0.1` para `localhost`, o servidor local interpretou o destino como externo e bloqueou o segundo acesso à ponte. Os testes HTTP verificam as URLs públicas, origem, decisão OAuth, callback e a recusa do endereço interno. O teste das entradas relaciona cada handler à sua rota. Repetir em atualizações do Next e conferir um preview antes de publicar.

A comparação segue o [ADR 0033](0033-turbopack-e-analise-do-bundle.md). O limite e o somatório de todos os arquivos JavaScript produzidos continuam os mesmos. A medida local não representa o tempo de autenticação ou geração.

## Medição local de 17/12/2026 com a integração experimental

A medição abaixo registra o ensaio original. A publicação da revisão, do progresso e das prévias exclui a integração com contas do Pinterest, que segue em desenvolvimento separado.

Comparação entre uma cópia limpa da `main` em `5f760cb` e o estúdio com revisão, progresso e Pinterest. Mesmo host macOS arm64, Node 24.16.0, Next 16.4.6 e dependências do lockfile. Cada build produziu 15 arquivos JavaScript em `.next/static`. Somamos os tamanhos de cada arquivo comprimido separadamente com `gzipSync`, incluindo os manifestos.

| JavaScript em bytes gzip | Base | Com as alterações | Variação |
| --- | ---: | ---: | ---: |
| Framework | 94.465 | 91.013 | −3.452 |
| Estúdio | 191.147 | 194.156 | +3.009 |
| Demais arquivos | 14.427 | 14.409 | −18 |
| Total | 300.039 | 299.578 | −461 |

O orçamento permanece em 300.000 bytes. A margem local de 422 bytes é pequena. O custo adicional do estúdio justifica acompanhar o total em cada alteração. O proxy também passa a trabalhar nas rotas reescritas, um custo fora dessa métrica.

Os snapshots `fluxo-base-1712` e `fluxo-1712-pins` do `next analyze` cobrem todas as rotas, respectivamente 55 e 56, com quatro entradas distintas de cliente em ambos. Nos registros de saída de `[client-fs]` a cobertura passou de 224 para 228 ocorrências `exact`, de 57 para 58 `unsupported` e de 55 para 56 `not_a_chunk`. Para localizar as contribuições, contamos uma vez cada par de arquivo JS e caminho de origem em `part`, usando `compressed_size`. Esses números atribuídos pelo analisador não são somáveis ao gzip do build.

O novo seletor `pinterest-library.tsx` pesa 2.239 bytes atribuídos. O módulo `first-post-composer-workspace.tsx` passa de 3.643 para 4.044, `studio-chat.tsx` de 18.935 para 19.281 e `studio-app.tsx` de 26.397 para 26.582. React DOM se mantém em 63.823. O analisador ainda encontra `path-to-regexp`, portanto o ganho observado ao mover as reescritas não implica a remoção dessa biblioteca. Os módulos de OAuth, sessão e processamento com Sharp permanecem no servidor. Não houve dependências novas.

## Versão do estúdio publicada separadamente

A versão preparada sobre `5f760cb` mantém as 53 entradas HTTP do estúdio e as sugestões públicas de referência. O seletor de contas e as rotas de integração com o Pinterest ficam fora desta entrega. Ao repetir a análise completa com o mesmo lockfile, os snapshots `release-base-5f760cb` e `release-fluxo-1712` cobriram 55 rotas cada. O build local da versão separada mediu 297.396 bytes de JavaScript gzip com o mesmo orçamento de 300.000 bytes.
