# Contrato de recuperação e geração

Decisão de Matheus no Codex em 19/12/2026. [Arquitetura e precedência dos estados](../adr/0104-recuperacao-de-tentativas-no-servidor.md).

A condição de sucesso exige uma resposta válida do provedor e autorização vigente. Cada pedido de lote deve produzir três propostas distintas e três imagens privadas. Cada pedido de post individual deve produzir uma versão e uma imagem privada. Uma repetição do mesmo pedido precisa conservar a identidade e o efeito. Nenhuma consulta pode iniciar uma geração. Indisponibilidade, recusa ou perda de confirmação exigem estado verificável, sem inventar sucesso nem tentar uma segunda cobrança.

## Cenários de aceite

```gherkin
# language: pt
Funcionalidade: Voltar a propor e gerar sem pedir à pessoa que encontre o plano antigo

  Cenário: Dois registros antigos de projetos distintos
    Dado um plano concluído em A com intenção revogada, zero lotes e zero imagens
    E um envio em B esperando ação, com versão salva e zero reservas
    Quando a pessoa abre C e consulta quatro vezes
    Então o servidor identifica as duas origens autorizadas
    E não cria turno, versão, reserva ou imagem

  Esquema do Cenário: Novo pedido após o descarte
    Dado que o envio anterior foi encerrado sem reserva
    Quando a pessoa pede um post em <destino>
    E duas abas enviam a mesma ação autorizada
    Então há uma nova versão e um único envio de imagem
    E uma reserva tardia do pedido encerrado é recusada
    Exemplos:
      | destino                 |
      | o mesmo post            |
      | outro post do projeto   |
      | um novo projeto         |

  Esquema do Cenário: Novo lote após um plano revogado no post
    Dado um plano sem lote com revogação confirmada no post de origem
    Quando a pessoa pede três propostas em <destino>
    E chegam duas execuções do mesmo lote seguidas de uma repetição
    Então o lote revogado continua ausente
    E o destino recebe três propostas e três arquivos distintos na conversa certa
    Exemplos:
      | destino                 |
      | o mesmo post            |
      | outro post do projeto   |
      | um novo projeto         |

  Cenário: Entrega ao chat pendente
    Dado que o PNG foi salvo e a entrega ao agente segue sem confirmação
    Quando a pessoa consulta a imagem
    Então o PNG aparece e a conversa permanece consultável na origem
    E um novo projeto pode gerar sem repetir o envio anterior

  Cenário: Imagem salva e conversa encerrada em outra aba
    Dado que o banco ainda mostra o turno em andamento
    E a aba atual não tem o registro da sessão de chat
    Quando a pessoa consulta o envio no post de origem
    Então o servidor confere a imagem, o vínculo, a conversa e o turno exato
    E grava o estado terminal confirmado sem chamar uma ferramenta
    E a interface relê o recibo antes de liberar o próximo pedido
    E repetir a confirmação não consulta o provedor de novo

  Esquema do Cenário: Pausa depois do prazo de observação
    Dado que o comando de <etapa> continua sem resposta
    Quando passam 120 segundos de observação
    Então a galeria volta a responder e a pausa continua disponível
    Quando a pessoa pausa a exploração
    Então o Compor interrompe a requisição e pede a revogação uma vez
    E nenhum segundo comando de geração é enviado
    Exemplos:
      | etapa               |
      | criação da intenção |
      | envio do plano      |
      | execução do lote    |

  Cenário: A reserva vence o encerramento
    Dado que o banco reservou a imagem em outra transação
    Quando chega o encerramento do pedido
    Então a reserva e a tentativa permanecem intactas
    E o encerramento não afirma que o envio foi impedido

  Cenário: A imagem ficou pronta antes da conversa
    Dado que a proposta de Story recebeu a referência selecionada
    E o objeto privado e a execução confirmam a mesma versão
    Quando a resposta do envio se perde
    Então a consulta recupera o PNG dessa versão
    E outro pedido pode avançar se a entrega ao agente não estiver ativa ou incerta
    E a outra conta não pode ler o arquivo nem encerrar a tentativa

  Cenário: A pessoa não observou o lote anterior
    Dado que os três recibos e os arquivos conferem com o lote
    E o diário local não registrou conclusões, falha, incerteza ou reposição
    Quando a pessoa pede novas propostas
    Então o Compor aguarda 15 segundos visíveis e arquiva a pendência por revisão
    E relê a época da intenção e prossegue com o mesmo gesto
    Mas perder o foco antes do fim impede o despacho

  Cenário: A execução ainda não apareceu na consulta
    Quando a consulta lê ausência antes de receber a resposta de execução
    Então o acompanhamento continua dentro do prazo
    Mas uma recusa válida seguida de ausência encerra a espera
    E o Compor nunca repete a execução automaticamente
```

## Gates determinísticos

| Requisito | Critério de reprovação | Evidência |
| --- | --- | --- |
| Entrega e idempotência | Número de envios diferente de 1 por post, 3 por lote ou 0 em plano revogado. Uma posição repetida ou imagem vazia também falha. | `quality:generation` usa os handlers de plano e lote, reserva real em PGlite, execução de imagem e armazenamento privado com bytes conhecidos. |
| Persistência e autoria | PNG divergente, versão errada, recibo sem vínculo ou leitura por segunda conta | Mesmo cenário com Supabase local. A resposta do provedor de imagem é um PNG 9×16 de teste, com conteúdo comprimido e linhas descomprimidas conferidos. O fluxo inclui um Story com manifesto e autorização de referência. |
| Concorrência | Encerramento e reserva vencem juntos, ou os dois perdem uma tentativa válida | Prova local em duas conexões PostgreSQL. O teste exige bloqueio observado antes de confirmar a transação vencedora. |
| Isolamento e minimização | Origem, dono, operação ou IDs divergentes aceitos. Corpo acima de 1.024 bytes aceito. Presença de campos privados na resposta. | Testes da rota e das funções SQL, com dois usuários e leitura de outra origem da mesma conta. |
| Espera limitada | Novo envio depois de 403, 409 ou ausência, leitura pendurada após 120 s virtuais por etapa ou resposta tardia que retoma o despacho | `parallel-exploration-deadline.test.mjs` integra o gate de geração. Não é um prazo para o fornecedor concluir uma imagem. |
| Progresso e continuidade | Novo recibo não reduz o próximo atraso a 500 ms, renova o prazo do turno, recria o pedido ou impede visualizar a imagem pronta | `studio-chat-flow-browser.test.mjs` e `studio-reference-preparation-browser.test.mjs` no Chromium. O observador do PNG faz até seis leituras e não inicia leitura após 90 s. |
| Intervalo e navegação | Recomeço sem gesto, com aba oculta, revisão divergente ou intervalo inferior a 15 s | `parallel-exploration-archive-browser.test.mjs`, com tempo virtual. |
| Pausa após o prazo | A leitura expirada cancela o comando, a pessoa perde a opção de pausar ou a resposta tardia dispara novo envio | `parallel-exploration-loop-browser.test.mjs` e `parallel-exploration-studio-browser.test.mjs`, com tempo virtual. |
| Conversa em outra aba | Abertura inicia um envio, o fim do turno é aceito sem prova ou a tentativa continua pendente após confirmação no banco | `studio-chat.test.mjs`, `studio-reference-preparation-browser.test.mjs` e o último post de `quality:generation`. |

O comando `npm run quality:generation` roda no job **Static checks**. O executor exige casos executados em cada arquivo e falha diante de cancelamento, skip ou TODO. As simulações usam dados sintéticos, respostas de IA fixas, relógio virtual onde o tempo é relevante e schemas de produção. IDs únicos evitam colisões entre rodadas. O cenário offline aplica todas as migrações do manifesto. O adaptador simula Auth, Storage e respostas PostgREST, com instruções SQL serializadas por PGlite.

O gate não estima percentis de produção nem garante qualidade visual da IA. Antes de prometer um prazo externo, medir separadamente o tempo do gesto até a primeira proposta, as três imagens, a reserva e a decodificação. Separar pedidos concluídos, recusados e com resultado desconhecido. Não incluir prompts, chaves ou provas nessas medições.

## Reproduzir no Supabase local

Usar uma instância isolada e descartável com ID `compor-recovery-*`, Auth anônimo habilitado, Storage, PostgREST e PostgreSQL. Conferir a porta de loopback e comparar o histórico de `supabase_migrations.schema_migrations` ao manifesto antes do ensaio. Os comandos abaixo supõem o diretório dessa instância em `LOCAL`, o cliente local configurado no Colima e a raiz do repositório como diretório de trabalho. A porta e o nome são os usados no ensaio de 19/12.

```sh
set -o pipefail
node --input-type=module -e "import {verifyMigrations} from './scripts/verification/infra/preflight.mjs'; await verifyMigrations()"
COMPOR_RECOVERY_PG_CONTAINER=supabase_db_compor-recovery-1219 \
  node supabase/tests/studio_attempt_recovery_concurrency.mjs
supabase --workdir "$LOCAL" status -o json | \
  COMPOR_RECOVERY_PORT=57321 node supabase/tests/studio_generation_local.mjs
```

O ensaio cria cinco usuários de teste, com um titular diferente para cada lote e uma segunda conta para o teste de isolamento. Isso preserva o intervalo real entre lotes por conta. O JSON da CLI vai apenas para a entrada do processo. Usa a chave pública local e os tokens dos usuários em memória. O adaptador aponta o transporte unicamente para a porta local indicada, sem mudar a exigência de HTTPS do app. A prova de concorrência remove apenas as linhas que criou. O teste de geração preserva o histórico da instância isolada.

A suíte do Chromium usa serviços simulados. O ensaio com Supabase executa os handlers e adaptadores com sessões locais reais e provedores de IA simulados. O teste de post começa na preparação do turno e simula a ação de geração do agente. Não mede a confiabilidade do modelo ao propor uma ação.

## Evidências de 19/12/2026

A base de publicação é `a790b7e`, com histórico até `20261214000056`. A instância isolada recebeu as 58 migrações em ordem até `20261219000058`. Foram conferidos os arquivos contra o manifesto e as versões contra o histórico do PostgreSQL. O ensaio usou Supabase CLI 3.0.0, PostgreSQL 17, Auth anônimo, PostgREST e Storage.

| Verificação | Resultado observado |
| --- | --- |
| Origem e isolamento | Quatro inspeções identificaram o plano revogado e o turno sem reserva. A segunda conta não recebeu os metadados nem conseguiu ler os PNGs privados. |
| Encerramento repetido e chegada tardia | Os dois encerramentos devolveram `closed`. A reserva antiga foi recusada. Na prova separada com duas conexões, o PostgreSQL registrou a espera de uma transação pela outra nas duas ordens de aquisição. Em cada ordem houve um vencedor. |
| Novo post depois do descarte | Mesma peça v2, outra peça v1 e peça em outro projeto v1. Cada par de chamadas simultâneas, seguido da repetição do pedido, resultou em exatamente um envio. O teste rejeitou a referência alterada antes do envio. |
| Resposta da imagem perdida | A primeira execução encontrou `busy` no pedido seguinte mesmo após o armazenamento. A migração 58 corrigiu essa condição. Na repetição, cada leitura recuperou a imagem da versão original e o pedido seguinte avançou. |
| Conversa em outra aba | Na rodada após a revisão, o último post passou de `stored` com `deliveryPending` para o mesmo recibo sem pendência. O turno ficou `completed` no Supabase. Houve duas leituras simuladas da API gerenciada e nenhuma leitura adicional ao repetir a confirmação. |
| Novos lotes | Quatro destinos, incluindo a conversa geral de referências. Os quatro planos revogados produziram zero imagens. Cada novo lote produziu três imagens distintas e devolveu 200 e 409 na concorrência e 409 na repetição. |
| Persistência | A diferença entre as contagens no banco antes e depois da rodada final foi de quatro lotes concluídos, doze imagens de propostas, três execuções de post, um encerramento de turno e quinze objetos privados. O teste conferiu os bytes dos quinze PNGs. |
| Sensibilidade do gate | Duas alterações deliberadas em cópia isolada, um segundo envio contabilizado e uma versão com PNG divergente, reprovaram o gate separadamente. Após a restauração e a ampliação da matriz, passaram os 18 casos sem skips, incluindo a resposta tardia da retomada. |

O build local de produção do Next passou nos 14 cenários de recuperação de post no Chromium com respostas simuladas. Em dois ensaios adicionais da versão anterior à revisão, a rota de consulta e encerramento foi ligada por um adaptador de teste ao handler real com Supabase local. No mesmo projeto e em outro, um clique encerrou a tentativa no PostgreSQL, limpou o marcador certo e gerou um único pedido de imagem ao simulador. O restante da interface nesses dois ensaios usou fixtures. Não houve inferência paga.

O lint, os tipos, os 779 testes Node e 22 Python de `quality:unit`, os 129 de `quality:test`, o build de produção do Next, a verificação e o build do site passaram localmente. O diagnóstico opcional de manutenção apontou 176 funções acima de 20 em 421 arquivos, incluindo `reconcile` (42) e `inspectSavedPause` (26).

### Custo no navegador

Medição local em macOS arm64, Node 24.16.0 e Next 16.4.6. A entrada sem sessão continuou com zero bytes de JavaScript externo inicial. O total inclui todos os chunks do cliente.

| Captura de `next analyze` | JavaScript total gzip | Partes atribuídas pelo Next |
| --- | ---: | ---: |
| `release0`, base de publicação | 297.396 bytes | 345.589 bytes |
| `release1`, recuperação antes das otimizações finais | 302.784 bytes | 352.849 bytes |
| `release5`, antes da revisão | 299.716 bytes | 350.339 bytes |
| `release8`, após a revisão | 299.920 bytes | 350.562 bytes |

A contagem de partes usa arquivo de saída e caminho de fonte, sem duplicar por rota. A compressão por parte difere da compressão do arquivo completo. Os maiores acréscimos foram a recuperação de post (1.621 bytes atribuídos), a recuperação de referências (886) e o chat (849).

O contrato do [ADR 0033](../adr/0033-turbopack-e-analise-do-bundle.md) continua vigente. O matcher da rota do Next usa `safeRouteMatcher`, mas o CommonJS de `next/dist/compiled/path-to-regexp` também entrava no cliente sem consumo dos seus métodos. A fachada ESM permite ao Turbopack excluir o código não utilizado (2.380 bytes atribuídos). Só é aplicada ao arquivo revisado do Next no navegador em produção, com o hash exato. O teste compara os sete métodos e verifica o retorno ao código original quando o arquivo muda.

A página privada passou a carregar o módulo do estúdio junto com `workspace.tsx`. Isso elimina uma requisição depois de validar a sessão e antecipa o download para quem entra na página completa, inclusive com cookie vencido. A montagem ainda exige identidade confirmada. O proxy mantém a entrada leve em `/` sem cookie de sessão. A tentativa de alterar os construtores Zod foi revertida para preservar os contratos originais. A margem final é de 80 bytes. O Lighthouse, em cinco medições da entrada pública local, registrou medianas de LCP de 636 ms, TBT de 0 ms e CLS de 0,008. Não mede o tempo de geração.

### Possíveis vazamentos

A inspeção de módulos com associação exata ao cliente encontrou três correspondências de nomes internos do Next nas duas capturas. Os dois módulos de compatibilidade de `process` (120 e 817 bytes atribuídos) chegam pelo bootstrap e o módulo `request-meta` (289) pela página de erro do Next. Nenhum adaptador de servidor do Compor foi identificado nessa parte do grafo. A cobertura passou de 168 para 170 associações exatas por rota, com 57 e 58 registros sem suporte e 55 e 56 classificados como `not_a_chunk`. Essa inspeção parcial não comprova ausência de segredos.
