# Integração do planejador V3 com o PR 182

**21/12/2026 · SCRUM-87, SCRUM-88 e SCRUM-89.** O ponto de comparação `7b77165` reúne a revisão `cb806d6` do Ateliê Maré e a revisão `ed84223` do planejador, ambas sobre `0c73586`. A [decisão de integração](../adr/0110-provas-por-versao-e-escolha-visual.md) preserva os dois históricos.

## Escolha e continuidade

Matheus escolheu o plano aberto [D03](scrum-89-distancia.md) no ensaio privado. A continuação em teste fixa a composição, escolhe luz como variável e inspeciona as três requisições simuladas. A descrição segue ao planejador sem o ID da imagem. Cada saída usa criação por texto com Flare, zero arquivos e uma das iluminações frontal, lateral ou contraluz. O teste também altera o aspecto ou a descrição depois do plano e verifica a recusa antes da reserva. A próxima geração real e seu julgamento visual ficam fora deste teste.

## Banco e jornada

- PostgreSQL 17.12 com Supabase local isolado, sessão real de teste e 64 migrações conferidas em ordem até `20261220205234`, incluindo a migração do Vault `20261220094748`. A execução usou porta local e nome de contêiner próprios na cópia do teste. O ambiente compartilhado foi preservado. Não foi aplicado SQL remoto.
- Seis cenários em `supabase/tests/studio_generation_local.mjs`, incluindo seleção de dois uploads, trio de propostas e nova rodada com zero anexos. Provedores simulados. Os testes de concorrência verificaram revisão, recibo, revogação e reserva. Em duas ordens de disputa entre aprovar uma peça e criar outra revisão, o aceite permaneceu na versão correta.
- Onze testes na jornada de `apps/web/test/atelie-mare-local-e2e.test.mjs` com Chromium, aplicativo, MCP autenticado e banco. Verificados o conflito entre abas, o isolamento entre contas, a rejeição de escrita de aceite pelo MCP, a leitura por versão e as respostas perdidas antes e depois da gravação. A consulta do recibo não repetiu o comando.
- Em Chromium com armazenamento simulado, os downloads da primeira aba preservaram os mesmos bytes de SVG, PNG e Markdown após 31 rascunhos e uma nova aprovação com outro título e rota na segunda aba. C suspendeu a visualização inclusive no rascunho. A consulta do SOUL manteve o texto local distinto do texto salvo. O estado da ação e o botão de recuperação ficaram visíveis a 390 e 1.280 px.
- As duas rotas, quatro títulos e três formatos de prova geraram 24 combinações. Os PNGs e SVGs comparados com `7b77165` foram idênticos byte a byte na mesma máquina. Entre os dois cartazes, mudaram 16.787 pixels na barra e no preço, nenhum fora dessas áreas. O teste de tipografia usa as variantes regular e negrito empacotadas com o aplicativo. O Fontconfig emitiu um aviso de configuração local. A verificação dos glifos passou.

## Tempo de interação no Ateliê

Medição em milissegundos no navegador desktop local. A primeira coluna é a mediana de três execuções. As duas últimas são observações individuais da mesma jornada funcional com etapas adicionais de aprovação e recuperação. A carga da máquina variou e não há conclusão estatística ou previsão para a produção.

| Etapa | Base integrada | Prévia SVG | SVG e preparo da marca |
| --- | ---: | ---: | ---: |
| Liberar escolha A/B/C | 133 | 241 | 301 |
| Revisar contrato | 101 | 101 | 97 |
| Retomar depois do MCP | 88 | 105 | 103 |
| Primeiro protótipo visível | 1.141 | 476 | 515 |
| Registrar escolha | 113 | 108 | 126 |
| Prévia do título | 176 | 128 | 191 |
| Exportar PNG | 55 | 847 | 162 |
| Exportar, reabrir e editar | 495 | 1.360 | 694 |
| Atualizar título | 118 | 128 | 138 |

Antes, a primeira prévia aguardava a rasterização de PNG. Ao usar o SVG autocontido diretamente, o custo de carregar a fonte pela primeira vez apareceu na exportação. Preparar os glifos da marca fixa em paralelo com a prévia reduziu essa espera no mesmo processo. Uma exportação atendida por outro processo ainda pode encontrar a fonte fria. A abertura das escolhas e o ciclo de edição e exportação ficaram mais lentos que a mediana inicial nesta rodada.

## Bundle e limites

Snapshots completos de `next analyze` no Next 16.4.6, com 57 rotas em ambas as medições. Foram somados os bytes comprimidos atribuídos a cada par de arquivo JS de cliente e fonte uma vez. Das sete saídas JS, três têm atribuição exata, três não são suportadas e uma não é um chunk. A medição de todos os arquivos no build é separada.

| Captura | JS atribuído | Gzip total do build |
| --- | ---: | ---: |
| `pr182-combined-v1` | 350.695 | 299.699 |
| `pr182-release` | 350.695 | 299.699 |

Não apareceram nas partes JS atribuídas os adaptadores MCP, Vault ou de imagens, o roteador ou os módulos do Ateliê. A página independente do Ateliê entrega o script e os estilos dentro do HTML. Comprimidos individualmente, somam 2.330 e 2.463 bytes respectivamente, fora da conta de chunks do estúdio. Restam 301 bytes no limite de 300.000. Em cinco execuções do Lighthouse, a entrada sem sessão teve medianas de LCP 623 ms, TBT 0 ms e CLS 0,008.

O caso continua sintético, com quatro títulos previstos e reabertura de SVG canônico. Não houve validação em Canva ou Figma, publicação, alteração de produção, nova cobrança ou qualificação de outro executor.
