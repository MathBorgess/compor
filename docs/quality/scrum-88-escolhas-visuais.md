# SCRUM-88 — Da referência ao protótipo

20/12/2026 · [Decisão e limites](../adr/0107-escolhas-visuais-e-avaliacao-de-imagens.md) · Base inicial `0c73586`. A primeira etapa usou fornecedores simulados. O [ensaio posterior com Flare](scrum-88-flare-01.md) registrou os primeiros pixels e o uso real do modelo. A elegibilidade dos créditos e o custo por protótipo escolhido ainda aguardam verificação.

## O que reproduzir no estúdio

1. Com IA configurada, entradas visuais e exploração paralela disponíveis, escolher **Começar com imagens**. Enviar uma foto e deixar vazios ideia, oferta e direção escrita.
2. Marcar **Mostrar o processo**, manter o **Gesto** da primeira imagem e variar **Distância**. Trocar para **Ângulo** e desfazer pelo teclado. Confirmar a síntese e a ausência de chamadas de chat, plano ou geração até o pedido.
3. Pedir as três propostas diretamente. Conferir no transporte simulado um plano, a ordem dos anexos, os três prompts e o lote único. Em convergência, a mesma cena deve ter plano fechado, médio e aberto. O modo padrão deve pedir uma arte sem texto.
4. Usar a segunda proposta concluída. Conferir os bytes da v0, a origem, o ordinal e os pixels exibidos, com a conversa recolhida. Preservar um rascunho que já tenha conteúdo. Na exploração seguinte, esperar o intervalo e o gesto da pessoa.
5. Em outra rodada, usar **Mais como esta** com a autoridade de seleção disponível. Conferir a fonte gerada, alterar o aspecto e verificar o novo resumo antes do próximo pedido. Remover uma âncora ou alterar uma mensagem selecionada precisa invalidar a instrução antiga, inclusive no histórico de desfazer.

O teste de navegador em `apps/web/test/parallel-exploration-studio-browser.test.mjs` cobre o caminho até a segunda imagem, inclusive **Mais como esta**, combinação de gesto com cores, desfazer e uso da proposta original, com comparação dos bytes do arquivo e verificação de um pixel do PNG de teste. Os testes de estado e de rascunho cobrem fontes, escopos, mudanças de texto, histórico e proteção de edições. A comparação visual separada em 1440 × 1000 e 390 × 844 reutilizou imagens dos experimentos antigos de mentoria no repositório e conferiu a seleção sem teclado de texto. Os três cartões cabem na mesma linha em 488 px. O celular usa duas colunas. A conferência de layout não é um parecer sobre modelos.

## Resultados locais

- `quality:browser` registrou 1.018 testes aprovados, uma medição opcional do catálogo pulada e nenhuma falha. O teste de emergência da página de erro foi corrigido no executor que inicia TSX antes da troca de diretório. A suíte completa usou a cópia anterior ao ajuste final de abertura da arte e do botão. Depois desse ajuste, 43 testes focados passaram e o cenário ampliado de refinamento passou também em execução separada.
- `quality:unit` passou isoladamente após duas execuções concorrentes com timeout no simulador Allume. As suítes executadas pelo comando registraram 795 testes Node e 22 Python. `quality:test` passou com 133 e `quality:generation` com 18. Lint, checagem estrita de tipos, build e performance passaram. Os limites e testes do Allume foram preservados.
- A página de comparação A/B foi exercitada offline no Chromium com PNGs sintéticos, sem pedidos HTTP. Essa verificação não substitui o parecer de uma pessoa.
- Na etapa simulada não houve chamada de imagem paga, ativação, publicação ou teste de credenciais reais dos fornecedores. A validação de CI e da combinação com a SCRUM-87 fica separada. Os resultados não medem o custo ou a velocidade de geração.

Após a validação simulada, o [primeiro ensaio real com Flare](scrum-88-flare-01.md) registrou tempos, uso e custo estimado para três cenas elaboradas manualmente. O parecer escolheu a B para refinar. A [segunda rodada](scrum-88-flare-02.md) exercitou o V3 com a B e gerou três imagens. O parecer sobre essas novas imagens continua pendente.

## Controle e avaliação humana

1. Obter material autorizado para cada destinatário. Primeiro comparar as duas versões do planejamento com Flare. Registrar no servidor o resultado confirmado do controle, a posição, o parecer humano e o limite de gasto considerando também o que já foi consumido. Nenhuma aprovação se transfere a outra combinação.
2. Congelar contexto, plano e manifesto. Para cada posição, `describeImageTrial` confere os bytes e identifica a combinação. O servidor precisa conferir se a origem é o controle autorizado, se os dados podem seguir ao provedor específico e se há preço máximo demonstrável para as operações. Se alguma condição falhar, interromper antes do envio.
3. A integração privada fornece a `runImageModelEvaluation` a sessão verificada, verificação de propriedade e os callbacks de `privateEvaluationRound`. Usar um diretório novo para a autorização e sempre o mesmo nas retomadas, fora do repositório, em um único host persistente. A função de autorização confere a cada chamada a conta, o projeto, o digest do controle, o Flare concluído e avaliado, o ID da imagem, os IDs e digests dos pedidos e seus tetos. Cada posição só avança após a anterior ter resultado conclusivo dentro do orçamento. O custo reportado pode ficar nulo. Conservar a reserva nesse caso e conciliar a fatura antes de concluir a avaliação. Não criar outra pasta para contornar um recibo.
4. Para cada par de PNGs autorizados, montar uma comparação local. Exemplo para uma variação de distância em uma cena de processo.

```sh
node scripts/verification/image-review.mjs \
  --control /privado/controle.png --candidate /privado/candidata.png \
  --out /privado/revisao-01 --intent process --vary distance
```

O diretório de saída deve ser novo. A ferramenta suporta as intenções `show`, `process`, `invite` e as variações `explore`, `distance`, `light`, `angle`, `gesture`. Apenas `review.html` vai para a avaliação privada. A ordem A/B é aleatória. A pessoa registra a primeira leitura, consulta a intenção, amplia as imagens e salva `parecer.json`. Só depois consultar `mapping.json`. O HTML contém pixels, tem uso local e esconde a intenção na interface. O código-fonte permite ler a intenção. A remoção de metadados inclui perfis de cor. Conferir qualquer dúvida de cor no original privado antes do parecer.

Repetir por uso aplicável, incluindo objeto, convite sem produto, oferta em português, Story, sequência e refinamento localizado. Verificar o conjunto de três para julgar diversidade. Um par isolado não qualifica o modelo. Registrar falha crítica, texto, fidelidade, legibilidade pequena e integral e se usaria uma, ambas ou nenhuma. Parecer humano e comprovante financeiro são necessários para avaliar uma futura ativação. Não há envio ou ativação neste utilitário.

## Persistência e publicação

- O Supabase local isolado com PostgreSQL 17.11 recebeu as 59 migrações em ordem até `20261220094748_image_evaluation_vault.sql`. O cenário de `supabase/tests/studio_generation_local.mjs` usou Auth, PostgREST, RLS e Storage locais, duas fontes, um planejamento e três imagens simuladas, com inspeção dos arquivos e restrição de leitura por outra conta. As funções de avaliação recusaram acessos anônimo e autenticado comuns. O teste dos segredos sintéticos foi revertido na transação.
- A verificação local da lista atômica aceitou os 59 arquivos. A aplicação remota autorizada usou uma única transação no editor SQL do projeto validado. O histórico anterior tinha 58 linhas e terminava em `20261219000058`. O procedimento verificou o histórico, o bloqueio de publicação livre, as travas e a ausência das duas funções. Executou os seis comandos da migração, conferiu as permissões e gravou os comandos originais no histórico. A releitura encontrou 59 versões coincidentes, as duas funções restritas e o bloqueio livre. A verificação de presença no Vault consultou metadados, sem ler valores.
- O arquivo em `f6eaeb7` tem SHA-256 `7a3162b9285ba4a0f6119233ed6dfae474433e510a826e221e98868f5bc4319d`. O histórico ordenado de versões, nomes e comandos após a aplicação teve SHA-256 `fa278769e73564151e4ff4509ce6884d308ce8f7e8689ea58432a2e967e81bf0`. O deploy pode ficar retido enquanto o arquivo estiver ausente de `main`. Toda migração inédita deve ordenar depois dessa versão. Nunca renumerar o arquivo já aplicado.

### Coordenação com a SCRUM-87

Na revisão `bfc1a21` do PR #182, a equipe renumerou as duas migrações inéditas e acrescentou uma terceira. As versões são `20261220100000`, `20261220100100` e `20261220100200`. Em um diretório temporário, o validador de entradas do runner aceitou a lista combinada de 62 migrações. As 59 primeiras coincidiram byte a byte com esta branch. A checagem não executou as três migrações da SCRUM-87. O manifesto e o teste de inventário precisam ser conciliados ao integrar as branches.

## Bundle e fronteiras do cliente

Capturas no Next 16.4.6, em `apps/web`, com `npx --no-install next analyze --output --snapshot NOME` e `npx --no-install next analyze export --snapshot NOME | gzip`, conferindo o status da pipeline. As exportações locais foram `before.jsonl.gz`, `ui.jsonl.gz` e `studio.jsonl.gz`. O recorte do grafo v1 cobre 56 rotas. Soma de `compressed_size` para partes JS de `[client-fs]`, uma vez por par de arquivo emitido e fonte. O gate mede os arquivos de produção gzip de forma independente.

| Captura | Partes JS atribuídas | Gzip do build |
| --- | ---: | ---: |
| `scrum88-before` | 350.562 | 299.920 na [medição anterior](recuperacao-geracao.md) |
| `scrum88-ui` | 357.790 | 312.237 no primeiro experimento |
| `scrum88-studio` | 351.505 | 299.858 |

A compilação limpa em `05ad576` passou com 142 bytes de margem. Cinco medições do Lighthouse na entrada sem sessão com configuração sintética retornaram medianas de 629 ms de LCP, 0 ms de TBT e 0,008 de CLS. Elas medem essa entrada, sem login ou geração.

A diferença de partes foi de +943 em relação à base e −6.285 em relação à primeira interface. Análise dirigida aos caminhos que passaram a ser necessários no estúdio. O painel é usado no primeiro pedido e a reconstrução do plano também ocorre na recuperação. O teste de separação dinâmica do painel aumentou o total. A inspeção foi direta nos importadores, sem identificar grupos ou calcular corte mínimo para todo o app.

A fachada de Zod Mini retém mensagens detalhadas em inglês no servidor. O navegador apresenta os avisos do estúdio. Os contratos reaproveitam validadores de conteúdo e normalizam a aprovação antiga só depois da validação estrita. A comparação de dados brutos rejeita formatos inválidos. Mantivemos o carregador normal de scripts. O loader de ESM só troca o último recurso para falha na renderização da própria página de erro no bootstrap revisado, em produção no navegador. Quatro testes executam o trecho instalado, inclusive o caminho normal e a mudança do hash. Numa atualização do Next, o hash diferente mantém o comportamento original e pode exigir uma nova otimização. A falha de download da página de erro não entra nesse ramo. O limite de 300.000 bytes permanece inalterado.

### Dependências de cliente

Os caminhos abaixo omitem os prefixos `apps/web` e `node_modules/@compor`. A coluna de rota usa o ponto de entrada de código da página. Quatro saídas do grafo têm cobertura de módulos incompleta. A atribuição da parte por arquivo usa o mapeamento de fonte, sem inferir uma lista exaustiva de módulos por rota.

| Fonte e importador | Identidade emitida | Rota | Bytes atribuídos | Verificação |
| --- | --- | --- | ---: | --- |
| `studio-app.tsx` | `studio/visual-choice-panel.tsx` | / | 1.319 | Controles públicos |
| `visual-choice-panel.tsx` | `studio/visual-choice-panel.module.css` | / | 73 | Mapa de classes |
| `studio-app.tsx` | `lib/visual-choice.ts` | / | 419 | Alteração e desfazer locais |
| `parallel-exploration-client.ts` | `agents-api/src/exploration-plan-contract.mjs` | / | 1.495 | Reconstrução do plano |
| `exploration-plan-contract.mjs` | `agents-api/src/exploration-visual-choice.mjs` | / | 1.195 | Instruções públicas e validação |
| `parallel-exploration-client.ts` | `agents-api/src/visual-input-contract.mjs` | / | 1.249 | Contrato público do manifesto |
| `studio-chat.tsx` | `agents-api/src/image-proposal.mjs` | / | 564 | Leitura da proposta |
| `studio-chat-client.ts` | `agents-api/src/interaction-quality-contract.mjs` | / | 650 | Validação de evento |
| `studio-chat.tsx` | `agents-api/src/studio-chat-tools.mjs` | / | 4.246 | Interpretação local de ações |
| `studio-state.ts` | `agents-api/src/uuid-text.mjs` | / | 77 | Validação de ID |
| `studio-post-formats.ts` | `agents-api/src/creative-skills/format-limits.mjs` | / | 185 | Formatos permitidos |
| `use-exploration-loop.ts` | `agile-deliberation/src/exploration.js` | / | 2.026 | Instruções da exploração serial |
| `studio-chat.tsx` | `agile-deliberation/src/readiness.js` | / | 986 | Prontidão da conversa |
| `parallel-exploration-client.ts` | `lib/openai-byok-transport.ts` | / | 87 | Cabeçalhos da sessão |
| `workspace.tsx` | `studio/use-ai-credentials.tsx` | / | 1.418 | BYOK em memória e disponibilidade |
| `studio-chat.tsx` | `studio/post-image-observer.ts` | / | 442 | Acompanhamento do PNG |
| `use-parallel-exploration.ts` | `lib/parallel-exploration-observer.ts` | / | 483 | Prazo de observação local |

### Possíveis vazamentos de código do servidor

Nenhum dos caminhos inspecionados apresentou conteúdo exclusivo do servidor no cliente. A busca nos JS de produção não encontrou os nomes das RPCs novas, as variáveis de segredo ou o endereço de geração da Gemini API. Não foram identificadas Server Actions importadas pelo cliente. A limitação de cobertura acima impede generalizar o resultado para todas as dependências.

Ambiente observado em 20/12/2026 com Codex, macOS arm64, Node 24 e Chrome 159. Revisão da configuração `3b095b1e008e6bfd6af49351b12af544c3c295cc`, SHA-256 de `AGENTS.md` `b309526748ea376db000a1429ae75746559914952fea3f764aff324fdd8a550e`.
