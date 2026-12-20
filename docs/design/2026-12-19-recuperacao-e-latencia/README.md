# Geração de referências e posts com recuperação por tentativa

**Proposta para revisão, 19/12/2026.** Investigação solicitada por Matheus no Codex. A referência de produção é [a790b7e](https://github.com/MathBorgess/compor/commit/a790b7ec5c85002a8c82cbf7e1ad1a6ea4f064af). O painel de migrações indicava `20261214000056` como a mais recente. Este documento descreve o incidente sem identificadores privados. Não altera a arquitetura em vigor nem substitui ADRs.

**Atualização posterior à investigação.** Matheus autorizou retirar a pendência antiga no próprio gesto de pedir outra geração. A decisão implementada está no [ADR 0104](../../adr/0104-recuperacao-de-tentativas-no-servidor.md). Os [cenários e resultados locais](../../quality/recuperacao-geracao.md) registram o que foi verificado depois deste diagnóstico.

## O que travou

**O navegador trata dois registros de recuperação como impedimentos para a conta inteira. O servidor aceita um novo turno por projeto e só verifica a concorrência de imagens em outra etapa.** O sistema pode gastar um turno preparando uma arte que o navegador já sabe que não enviará. Consultar o turno volta a mostrar a mesma proposta.

| Caminho | Evidência observada | Consequência |
| --- | --- | --- |
| Propostas | Em outro projeto, o IndexedDB preservou uma preparação `planned`, revisão 5, com revogação confirmada e sem diário de execução. No banco, plano concluído, intenção revogada, lote ausente e zero imagens desse lote. | O painel lê a preparação por conta e o clique para ao comparar o projeto. A aba consultou a disponibilidade, sem iniciar outro planejamento. |
| Imagem antiga | O navegador preservou um marcador global de envio e um destino v1 na conversa técnica `references` de um terceiro projeto. O banco tinha uma versão e um turno `action_required`, sem reserva nem execução de imagem. | O marcador diz que o navegador tentou iniciar um envio. A versão salva não demonstra que a imagem foi pedida. O motivo da interrupção original continua desconhecido. |
| Post atual | Quatro ações aceitas, uma ação seguinte observada quatro vezes com o mesmo ID, aviso explícito de geração anterior na conversa e snapshot visual local presente. O banco tinha o turno em `action_required`, nenhuma versão nem reserva. | A aba parou antes de salvar a versão e chamar `/api/agent/image`. Nenhuma evidência de lentidão do gerador de pixels **neste pedido**. |

No instante da leitura, não havia imagem de post ou proposta em `running` ou `unknown`, nem planejamento em `starting`, `running` ou `unknown` na conta. Os dois turnos pendentes continuavam abertos. Uma leitura pontual não impede que um envio atrasado chegue depois.

## Onde as decisões divergem

```mermaid
sequenceDiagram
    participant C as Compositor
    participant L as Dados da aba e do navegador
    participant A as Chat e Agents API
    participant D as Supabase
    participant I as Rota de imagem
    C->>A: Pedido explícito com referências
    A->>D: Reservar turno no projeto
    loop Quatro ações observadas
        A-->>C: Ação local
        C->>A: Resultado de ferramenta
        C->>A: Consultar o turno após espera
    end
    A->>D: Registrar action_required
    A-->>C: consent_required e visualInputRequired
    C->>L: Recuperar referências e consultar marcador da conta
    alt Marcador de outro pedido presente
        L-->>C: Envio anterior a verificar
        C->>A: Consultar tentativa
        A-->>C: Mesma proposta pendente
    else Condições atendidas
        C->>D: Preparar versão por rota autenticada
        C->>L: Persistir destino e marcar envio
        C->>I: Enviar uma vez com a autorização válida
        I->>D: Reservar, registrar execução e vincular resultado
        I->>A: Entregar resultado da ferramenta
        I-->>C: Identificador da imagem privada
    end
```

### Referências

- O [diário](../../../apps/web/lib/parallel-exploration-journal.ts) usa uma chave por conta para a preparação ativa e uma chave por conta, projeto e lote para o diário. A preparação é escrita antes de confirmar a intenção. Revogar impede despachos futuros daquela intenção e permite preservar um plano reutilizável.
- [Recuperação](../../../apps/web/studio/parallel-exploration-recovery.tsx), linhas 25–36 e 129–136, lê a preparação sem identificar a origem para a pessoa. [Início do lote](../../../apps/web/studio/use-parallel-exploration.ts), linhas 207–224, adquire a trava da conta, consulta as condições e compara projeto e conversa **antes** de conferir o estágio. Daí os dois avisos para um só registro.
- A confirmação da pausa de propostas aceita a revogação em `readSavedPause`. Por isso o post pode avançar até o chat enquanto o próximo lote continua impedido. Só consultar o plano mantém a pausa. Na origem, **Verificar encerramento da tentativa** pode arquivar o plano após confirmar a revogação e a ausência correlacionada do lote. Se a intenção estiver ativa, esse comando também pode revogá-la.
- Um lote concluído ainda pode estar na espera visível de 15 s. Se o foco for perdido, a espera pausa. O histórico do lote e o tempo que resta precisam sobreviver à navegação.

### Post

- [Chat gerenciado](../../../packages/agents-api/src/studio-chat.mjs), linhas 344–381 na revisão analisada, recebe `generate_image`, valida a proposta e a seleção visual, consulta o recibo de ação e registra `action_required`. O HTTP 202 com `consent_required` entrega uma ação para o cliente. `visualInputRequired` exige que o material visual corresponda ao pedido. Esses campos sozinhos não comprovam erro, necessidade de outro clique ou despacho.
- [StudioChat](../../../apps/web/studio/studio-chat.tsx), linhas 351–366, 573–678 e 1487–1556, tenta preparar a entrada e depois confere `compor-image-submission:<conta>`. Se o ID for de outro pedido, descarta a ação da tela, exibe o aviso e retorna. Quando prossegue, salva a versão, conserva o destino por pedido e grava o marcador **antes** do envio. Um erro entre essa gravação e a reserva remota pode deixar o marcador sem execução correspondente. O ponto exato onde o envio antigo parou não é recuperável pelos dados consultados.
- [Consulta do compositor](../../../apps/web/studio/first-post-composer-workspace.tsx) → `inspectPostAttempt` (linhas 835–870 de StudioChat) converte uma proposta em `action_required` e exibe uma decisão genérica. A consulta mantém o pedido sem gerar. Já **Consultar esta tentativa** na conversa usa `poll → handle`, que pode executar a ação se as condições forem satisfeitas. Os rótulos semelhantes escondem efeitos diferentes.
- [Turnos](../../../supabase/migrations/20261117000033_exploration_parallel_batches.sql) serializam a admissão por projeto. [Bloqueio de conta](../../../supabase/migrations/20261202000054_image_hold_origin.sql) cobre execuções de imagem em andamento ou incertas. A RPC também processa expirações. Ela não representa cada plano, turno ou marcador local. Uma resposta `none` não autoriza descartar marcadores.
- [Reconciliação de encerramento](../../../supabase/migrations/20261119000045_image_attempt_closure.sql) exige turno terminal. Um turno em `action_required` sem reserva fica fora dessa saída. A [reconciliação da chamada](../../../supabase/migrations/20261118000040_reconcile_reserved_image_tool_call.sql) já sabe impedir execução futura sem despacho sob trava, inclusive criando uma reserva só para bloqueá-la. A [rota](../../../apps/web/lib/agent-image-reconcile.ts) exige prova válida da ação original e o destino correto. Um ID do navegador, o tempo transcorrido ou a prova do post atual não servem para o turno antigo.
- A [execução](../../../packages/agents-api/src/image-tool-execution.mjs), a [entrega ao agente](../../../packages/agents-api/src/image-tool-result.mjs) e a aplicação local são etapas separadas. Um arquivo já armazenado precisa ser recuperável mesmo quando a entrega ao agente ou a resposta HTTP falha.

## Tempo observado

A primeira resposta com a ação de imagem chegou **44,527 s** depois do início do primeiro HTTP de chat. No servidor, entre a reserva e a primeira observação da ação, foram **42,712 s**. Transcorreram outros **71,686 s** entre a primeira e a quarta observação dessa mesma ação. O período final inclui consultas da pessoa.

| Medição da aba até a proposta | Tempo |
| --- | ---: |
| 6 requisições de chat e 4 de ação, somadas | 17,418 s |
| Intervalos entre ações ou leituras e o próximo poll | 1,002 + 2,003 + 8,004 + 8,003 + 8,002 = 27,014 s |
| Demais intervalos | 0,095 s |

O contador usado por `chatPollDelay` cresce tanto ao observar `running` quanto ao devolver resultados de ação. Depois de progresso real, a próxima consulta pode continuar a oito segundos de distância. O agente também trabalha nesses intervalos. O tempo economizável é a diferença entre a disponibilidade da próxima ação e a sua observação. Falta registrar a primeira dessas marcas.

Os tempos históricos de servidor são amostras pequenas de execuções concluídas, com revisões e entradas diferentes. Em dois lotes completos, do início do planejamento até o fim do lote, foram 30,5 s e 35,0 s, antes da espera de revisão. O [coordenador paralelo](../../../apps/web/lib/exploration-batch-coordinator.ts) já despacha três itens em concorrência depois da reserva. Em dez execuções de imagem ligadas a turnos, as medianas foram 29,9 s antes da execução, 14,5 s de execução e 46,0 s do turno à conclusão da imagem. Cada mediana foi calculada separadamente. As durações incluem trabalho do servidor e não medem exibição na tela nem tempo puro do fornecedor.

## Arquitetura proposta

Começar com os registros existentes e uma leitura autenticada comum para compositor, conversa e referências. Manter o processamento no contexto da requisição enquanto a credencial e as entradas privadas dependerem da sessão. Uma fila permanente não resolveria a divergência dos recibos e exigiria outra decisão sobre credenciais, custos e retenção.

### 1. Identificar a pendência antes de abrir outro turno

Criar uma leitura sem efeitos, por exemplo `POST /api/studio/attempts/inspect`. A sessão determina a conta. A entrada identifica o projeto em uso e, quando existem, os IDs de recuperação locais. A rota valida a propriedade de cada origem, inclusive quando ela difere do projeto aberto. Consultar somente metadados operacionais sob RLS. Não chamar o fornecedor, expirar trabalho, revogar ou gerar durante essa leitura.

A resposta representa **várias** pendências. Para cada uma, trazer tipo, origem autorizada, conversa de post ou `references`, ID estável, etapa, revisão, hora, operações afetadas, motivo e ações possíveis. Não devolver chaves, provas, conteúdo criativo ou bytes. Um marcador sem origem demonstrável exige recuperação assistida. A interface deve mostrar o motivo específico na própria tela, preservar o rascunho e oferecer acesso à origem mesmo para a conversa técnica sem post navegável.

A admissão consulta esse estado antes de gastar um turno destinado à imagem. Uma exceção de geração não impede edição local. Revalidar no despacho sob a trava transacional da conta, pois outra aba pode mudar o estado após a leitura. A autoridade final permanece no servidor.

### 2. Separar consulta, encerramento e geração

| Evidência autenticada | Ação proposta | Garantia |
| --- | --- | --- |
| Plano revogado e lote comprovadamente ausente | Na origem, oferecer **Arquivar plano sem imagens** ou manter o plano pausado | Arquivar por revisão esperada, preservar histórico e atualizar a versão da intenção antes de novo gesto |
| Falta de resposta, divergência de IDs ou execução incerta | Mostrar o que falta confirmar e oferecer leitura do mesmo pedido | Nenhum reenvio automático ou liberação por idade |
| Ação antiga aberta, versão salva e nenhuma execução | Oferecer **Encerrar sem gerar** após identificar a operação exata | Transação impede envio tardio e confirma ausência de execução. Retirar só o marcador correspondente após comprovação |
| Imagem já armazenada | Recuperar a imagem da versão, conferir vínculo e mostrar a entrega pendente ao agente separadamente | Não gerar novamente para reparar a entrega |
| Proposta válida e sem impedimento | No fluxo original, continuar sob a intenção válida. Na recuperação, oferecer **Continuar geração** separadamente de **Consultar** | Mesmo pedido, mesma ação e mesma versão. Revalidar credencial, seleção, textos, bytes e intenção |

Para o caso legado sem prova renovável, projetar um encerramento por tentativa. Sob a mesma ordem de travas do despacho, verificar dono, origem, estado e revisão, serializar com reserva e execução e impedir admissões futuras daquela tentativa antes de confirmar o encerramento. Se o despacho ganhou a corrida, devolver o estado efetivo e conservar o recibo. Um encerramento local do trabalho de imagem não afirma cancelamento do turno no fornecedor nem ausência de custo do chat. O comando deve ser idempotente e deixar histórico auditável. A capacidade de impedir a execução atrasada precisa ser testada com duas transações reais.

Guardar no cliente um índice de recuperação por conta, projeto, conversa e pedido, com o destino de cada `imageActionId` ou lote. Importar os marcadores legados sem descartá-los e reconciliar por comparação de ID e revisão. Um índice de histórico não deve ser o bloqueio de concorrência da conta. Preservar os limites de execução por conta do banco.

### 3. Tornar a espera limitada e visível

- Usar um contador de leituras consecutivas sem mudança. Reiniciar só o atraso ao aceitar uma **nova** ação. Manter o prazo total e os limites de ações, consultas e chamadas. Testar a relação entre consultas adicionais e tempo até observar a próxima ação.
- Em [despacho do lote](../../../apps/web/lib/parallel-exploration-dispatch.ts), consumir a resposta de `/execute` junto com os recibos. Hoje o cliente ignora essa resposta. [Consulta do lote](../../../apps/web/lib/parallel-exploration-client.ts) espera três posições e o [observador](../../../apps/web/lib/parallel-exploration-observer.ts) repete a cada três segundos sem prazo quando recebe `absent`. Ausência inicial pode ser uma corrida legítima. Uma recusa correlacionada deve orientar a recuperação e interromper a espera inútil.
- Limitar planejamento e observação por prazo absoluto, inclusive se a requisição de leitura ficar pendente. Como ponto de partida para teste, 120 s como no chat. Ao atingir o limite, pausar **a observação**, manter o recibo e a pausa explícita. Preservar os 15 s visíveis após três confirmações e exigir novo pedido.
- Exibir etapas confirmadas no compositor. Usar “Preparando o post”, “Verificando envio anterior”, “Gerando imagem” apenas após reserva e execução, “Imagem salva” e “Finalizando conversa”. Uma imagem pronta pode aparecer antes do fim do turno após validação do vínculo e da revisão de qualidade.
- Evoluir o SSE existente para avisar mudanças de etapa quando o servidor as conhece. Só substituir consultas quando houver uma fonte de progresso verificável. Medir custo e latência antes de migrar ações locais para o servidor.

## Ordem de entrega e critérios de aceite

1. **Diagnóstico e origem.** Mostrar as duas pendências separadamente. Reproduzir um plano revogado em A, uma imagem antiga sem reserva em B e o pedido em C. A tela identifica a origem técnica e interrompe cedo apenas a operação afetada. Consultar quatro vezes produz zero gerações.
2. **Recuperação sem repetição.** Testar arquivo de plano, versão de intenção desatualizada, prova expirada, ação antiga sem reserva, duas abas, resposta perdida após armazenamento, credencial trocada e conta diferente. Ao final de uma resolução comprovada, o pedido atual deve poder prosseguir uma vez. Nunca iniciar um segundo pedido como efeito da consulta.
3. **Tempos e controle.** Simular `403` antes da reserva, `409 busy`, `absent` transitório, falha de leitura e lote parcial. Exigir término da observação dentro do prazo e uma única chamada de execução. Medir p50 e p95 do gesto à primeira proposta visível, às três propostas, à reserva de imagem e à arte decodificada. Acompanhar consultas por turno, bloqueios por motivo e envios duplicados.
4. **Validação antes da publicação.** Registrar ADRs ao aprovar mudanças de autoridade ou contratos. Testar no Supabase local atualizado, com duas contas e concorrência real, depois aplicar os gates da área. Iniciar a nova leitura em paralelo com a decisão atual e comparar divergências antes de mudar a admissão. Em reversão, conservar recibos e bloqueios de despacho já gravados.

### Evidência e limites

A aba original, as rotas da Vercel e consultas de metadados no Supabase foram inspecionadas em leitura. A confirmação do plano veio de um registro com intenção revogada, sem linha do lote e sem imagens. O controle sintético com o mesmo compositor e entrada visual, variando só o marcador anterior, teve zero versões e zero imagens com o marcador, uma versão e um envio simulado sem ele. O ensaio de resposta recusada fez 200 leituras em dez minutos virtuais. Esse último é um problema adicional reproduzido, sem atribuição ao episódio observado.

As decisões existentes constam dos ADRs [0062](../../adr/0062-reconciliacao-explicita-da-exploracao.md), [0069](../../adr/0069-retomada-de-imagem-com-versao-fixa.md), [0076](../../adr/0076-saida-de-falha-de-imagem.md), [0079](../../adr/0079-bancada-bloqueada-durante-o-lote.md), [0086](../../adr/0086-lotes-confirmados-e-rascunhos.md), [0089](../../adr/0089-compositor-padrao-e-retomada-no-post.md) e [0094](../../adr/0094-streaming-do-chat.md). Os ensaios locais usaram serviços simulados. Não houve aplicação de migrações, geração real, alteração do fluxo de produção ou teste integrado local com Supabase.
