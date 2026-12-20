# SCRUM-88 — Da escolha da B ao refinamento com o V3

**20/12/2026 · Validação parcial.** A partir de um parecer visual, o planejador recebeu uma imagem e produziu três prompts sem briefing digitado. O Flare devolveu as três imagens. Na inspeção técnica, o prato continuou reconhecível. A mão quase não mudou de posição. O parecer sobre essas novas imagens está aberto. Os demais geradores permanecem fora do ensaio.

## Percurso reproduzido

1. Conferimos o SHA-256 do PNG da B com o parecer da [rodada 01](scrum-88-flare-01.md). A escolha foi **Refinaria**, preservando o prato, sinalizando as mãos e variando o gesto. O arquivo só registra a preferência. O pedido na conversa e o limite da rodada foram tratados separadamente.
2. Como a B vinha de um ensaio externo ao estúdio, entramos por **Começar com imagens** e a enviamos como arquivo local. Reproduzimos os cliques com Playwright. Mantivemos o objetivo de mostrar o processo, o feed 4:5 e a arte sem texto. Marcamos **Produto ou pessoa**, **Gesto** e **Corrigir as mãos**. Ideia, oferta, público, objetivo escrito e direção escrita ficaram vazios. A aplicação não importa o JSON automaticamente.
3. Ao pedir as três propostas, o V3 usou a B como assunto obrigatório. O estúdio otimizou o arquivo para PNG de 422 × 527 px. Conferimos que o planejador e os três pedidos de imagem receberam a mesma cópia. A curadoria aqui consistiu em interpretar a referência e escolher ações. Não se mediu a capacidade de selecionar entre fontes concorrentes.
4. O planejador gerenciado usou `gpt-6.1-terra`. Reconstruímos os prompts e conferimos os hashes dos envios. O único gerador foi `gpt-image-2.6-flare` no perfil de referência, qualidade baixa, 768 × 960 px. O ensaio serializou os três envios e conferiu os arquivos e recibos antes de avançar. Não houve troca de provedor, repetição nem chamada ao revisor automático, apesar do aviso padrão na interface do ensaio.
5. No painel privado é possível comparar o original e as posições 1 a 3, ampliar, escolher a B, uma variação ou nenhuma, avaliar prato, mãos e gesto, marcar direções futuras e baixar o parecer. A página de percurso usa o componente de escolhas do estúdio e só revela os resultados salvos quando a combinação coincide. É uma reprodução local. Alterar a escolha não chama o planejador. As duas páginas foram testadas em Chromium em larguras de 320, 390 e 1.376 px, sem solicitações externas.

## Lições para o planejador

O primeiro plano incluiu a ferramenta de madeira, o pulso e a pinça de polegar e indicador na cena comum. Em tamanho de feed, a variação 1 prolonga o sulco, a 2 acrescenta um círculo e a 3 agrupa pontos. A mão entra pelo mesmo canto nas três. Na 2, a haste parece dobrar junto aos dedos. Não se veem inscrições. A correção anatômica e a utilidade de cada peça dependem de parecer humano.

O contraexemplo passou para a instrução do V3 e o [roteiro de comparação](../../scripts/verification/image-review.mjs) com `--vary gesture`. Cobrir o efeito no barro e verificar se ainda é possível distinguir as ações pela postura e pelo contato. No [ADR 0108](../adr/0108-refinamento-por-gesto.md), a pose e a ferramenta saem da cena comum. A instrução também omite a resolução da arte final, antes reproduzida como 1.024 × 1.280 no prompt de um protótipo menor.

Com a mesma entrada e a instrução revisada, rodamos **apenas o planejamento** mais uma vez. O V3 propôs prolongar o sulco com a esteca, varrer as aparas com um pincel e alisar a borda com a ponta do dedo. A diferença é observável nos textos. Nenhuma imagem foi gerada com essa revisão. O teste seguinte precisa verificar nos pixels se os gestos se distinguem sem mudar a identidade do prato. A pessoa ainda precisa escolher o que testar.

**Atualização posterior em 20/12/2026.** A pedido de Matheus, a [rodada 03](scrum-88-flare-03.md) gerou as três direções revisadas no Flare e explorou versões mais abertas com os quatro modelos candidatos. A decisão humana sobre as propostas continua separada da autorização para testar.

## Tempo e recuperação

O primeiro planejamento levou 31,686 s entre envio e confirmação, incluindo consultas. Os tempos acumulados abaixo começam no pedido no estúdio e terminam no recebimento pelo servidor do ensaio. Não medem tempo até a aprovação da pessoa.

| Posição | Tempo de geração observado | Acumulado | Tokens de texto de entrada | Estimativa em US$ |
| --- | ---: | ---: | ---: | ---: |
| 1 | 35,509 s | 76,568 s | 350 | 0,026436 |
| 2 | 43,845 s | 120,513 s | 347 | 0,026421 |
| 3 | 61,940 s | 182,547 s | 353 | 0,026451 |

O acompanhamento do lote pausou depois de 120 s, contados a partir da execução do lote, após o plano. A tela chegou a duas imagens e o teste excedeu o prazo de espera da terceira. O servidor concluiu os três pedidos. Conferimos os três registros e arquivos antes de qualquer outra ação.

Em contas locais de teste, reproduzimos o plano e os arquivos salvos sem usar provedores. Uma execução mostrou os três arquivos diretamente. Outra usou relógio controlado, pausou com duas imagens e exercitou **Consultar tentativa anterior**. Conferimos os três PNGs na galeria por hash, uma submissão de plano e uma execução por reprodução, além do bloqueio de leitura por outra conta. A galeria ordenou 3, 2, 1. A captura da retomada ainda mostrava o contador em 2 de 3 quando os três arquivos já estavam visíveis. A sincronização final desse contador e a retomada na própria sessão paga ficaram sem comprovação.

Não há base para prometer rapidez ou economia. A primeira rodada levou 21,228 s com plano manual e duas entradas diferentes. Esta amostra tem uma jornada real, uma referência, um lote e nenhuma avaliação concluída das variações. O custo por protótipo escolhido e o tempo até a primeira peça útil continuam indefinidos.

## Estimativa de custo

Cada imagem consumiu ainda 832 tokens visuais de entrada e 601 de saída. Os preços Standard consultados foram US$ 5 por milhão de tokens de texto de entrada, US$ 8 por milhão de tokens visuais de entrada e US$ 30 por milhão de saída no [Flare](https://developers.openai.com/api/docs/models/gpt-image-2.6-flare). Para o [Terra](https://developers.openai.com/api/docs/models/gpt-6.1-terra), usamos US$ 1 por milhão de entrada e US$ 5 por milhão de saída.

| Operação | Dados observados | Estimativa em US$ |
| --- | --- | ---: |
| Plano da rodada | 9.063 tokens de entrada e 955 de saída, recuperados da sessão | 0,013838 |
| Geração | Três PNGs | 0,079308 |
| Plano revisado, sem geração | 9.171 de entrada e 928 de saída em 24,652 s | 0,013811 |
| Total desta etapa | Dois planos e três imagens | 0,106957 |
| Acumulado com a primeira rodada | Dois planos e seis imagens | 0,209758 |

Os limites preventivos somaram US$ 2,95 dos US$ 3 autorizados, incluindo os US$ 0,60 da primeira rodada. Estimativa por uso, reserva preventiva e cobrança efetiva são medidas diferentes. Fatura e créditos não foram conciliados. Uma nova rodada exige verificar as reservas e o parecer.

## Ambiente e testes

- Branch isolada da SCRUM-88, alterações sobre `9f681b7`, base remota `0c73586`. Codex em macOS arm64, Node 24.16.0. Configuração `3b095b1e008e6bfd6af49351b12af544c3c295cc`, SHA-256 do contrato local `b309526748ea376db000a1429ae75746559914952fea3f764aff324fdd8a550e`.
- O primeiro ambiente de teste abriu portas em todas as interfaces. Foi encerrado antes de receber material privado ou credenciais de provedor. A nova instância foi limitada a 127.0.0.1. Supabase local, PostgreSQL 17.11, 59 migrações verificadas até `20261220094748`. Os contêineres do ensaio foram parados. Preservamos a VM compartilhada.
- O ensaio usou `StudioApp` compilado em memória, Chromium, módulos reais de intenção, planejamento, execução e consulta, Auth, PostgREST, RLS e Storage locais. O transporte HTTP foi intermediado pelo teste. Catálogo inicial, disponibilidade e vínculo local de credencial foram simulados. A integração privada resolveu a credencial do provedor no servidor. O cenário `supabase/tests/studio_generation_local.mjs` passou com dois uploads e nos quatro casos de escopo. Nenhuma nova migração remota ou publicação.
- A suíte de navegador registrou 1.020 aprovações, uma medição opcional pulada e um cancelamento por tempo no teste de conexão e envio em celular. Esse caso passou isolado em 5,2 s, com o limite original de 90 s. Depois do ajuste de duas fontes, passaram 39 testes focados de estúdio, rascunho e escolhas. O cenário com **Mais como esta** confirma a origem gerada, desfazer, correção, intervalo visível e novo pedido. A suíte inteira não foi repetida após esse ajuste.
- Lint, tipos, 798 testes Node e 22 Python de unidade, 134 testes dos avaliadores, 18 de geração, build e desempenho passaram. Um build concorrente encontrou uma página temporária removida pelo teste. O build final foi executado depois de encerrar o teste. O banco local e as chamadas reais antecederam os últimos ajustes da instrução e da interface. A integração com a SCRUM-87 e a CI permanecem separadas.

## Bundle do estúdio

Usamos o [mesmo método da primeira etapa](scrum-88-escolhas-visuais.md#bundle-e-fronteiras-do-cliente), com 56 rotas e quatro saídas de cobertura incompleta. As partes JS atribuídas pelo Next em `scrum88-r2-before`, `scrum88-r2-gesture`, `scrum88-r2-final` e `scrum88-r2-reviewed` somaram 351.505, 351.763, 351.440 e 351.425 bytes, respectivamente. No build de produção, de 299.858 bytes gzip na etapa anterior, o primeiro experimento foi a 300.198. Após compartilhar consultas, validação do plano, recibos e leitura de PNG, o resultado final foi **299.954 de 300.000 bytes**. A margem é de 46 bytes. Cinco medições da entrada sem sessão deram mediana de LCP de 611 ms e TBT de 0 ms.

| Módulo emitido no estúdio, rota / | Antes | Final | Responsabilidade verificada |
| --- | ---: | ---: | --- |
| `studio/visual-choice-panel.tsx` | 1.319 | 1.412 | Controles e síntese |
| `lib/visual-choice.ts` | 419 | 419 | Histórico por conversa |
| `lib/studio-domain.ts` | 2.430 | 2.465 | Validação da escolha |
| `lib/studio-post-projection.ts` | 982 | 1.014 | Revogação da correção |
| `studio/use-parallel-exploration.ts` | 5.058 | 5.082 | Espera visível |
| `lib/parallel-exploration-client.ts` | 2.020 | 2.101 | Consulta e validação do plano |
| `lib/parallel-exploration-dispatch.ts` | 2.637 | 2.522 | Envio autorizado |
| `lib/studio-reference-client.ts` | 1.025 | 1.074 | Leitura privada de recibos e PNGs |
| `lib/exploration-draft.ts` | 1.615 | 1.383 | Origem da v0 |
| `lib/studio-visual-feedback.ts` | 1.249 | 1.116 | Confirmação de proposta |
| `agents-api/src/exploration-plan-contract.mjs` | 1.495 | 1.421 | Validação do plano |
| `agents-api/src/exploration-visual-choice.mjs` | 1.195 | 1.321 | Compilação pública |
| `agents-api/src/visual-input-contract.mjs` | 1.249 | 1.245 | Manifesto visual |
| `lib/openai-byok-transport.ts` | 87 | 87 | Cabeçalho temporário |

Sem nova dependência. A inspeção dirigida partiu do painel, do despacho e de seus importadores. A busca nos JS emitidos não encontrou as variáveis de chaves dos novos provedores, o endereço de sessões gerenciadas ou a instrução privada de comparação de gestos. A inspeção não cobre todo o grafo.
