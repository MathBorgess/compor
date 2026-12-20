# ADR 0104 — Recuperação de tentativas no servidor

Implementação local em 19/12/2026. Matheus pediu no Codex que uma geração antiga sem utilidade observável pudesse sair do caminho e que o próximo pedido funcionasse no mesmo post, em outro ou em um projeto novo. A investigação está [aqui](../design/2026-12-19-recuperacao-e-latencia/README.md).

## Evidência e decisão

O marcador por conta no navegador podia interromper a geração depois de o chat retornar `consent_required`. Um plano concluído sem lote também sobrevivia à revogação. O teste integrado revelou uma segunda trava. Mesmo com a imagem no Storage, `reserve_studio_turn` ainda devolvia `busy` se a conversa anterior aguardava uma ação.

A autoridade para recuperar é o servidor. O navegador fornece IDs e guarda o rascunho, o histórico, as referências privadas e a revisão do diário. Ele nunca decide pela idade da tentativa. Descartar significa retirar a pendência operacional. Os registros de uso, versões, arquivos e vínculos anteriores continuam disponíveis.

### P0 — Inspeção

`POST /api/studio/attempts` com `op=inspect` aceita o projeto aberto e um pedido, um par lote/intenção ou ambos. A sessão determina a identidade. O handler exige origem exata, JSON estrito de até 1 KiB e acesso ao projeto com o token da pessoa. A função SQL estável `inspect_studio_attempts` verifica a propriedade das origens, inclusive se diferentes. Respostas sem evidência são nulas ou não verificadas. A leitura não expira trabalho, não toca no Vault, não prepara versões e não chama fornecedores. O endpoint de ocupação continua responsável pelas execuções em curso.

| Evidência | Efeito permitido |
| --- | --- |
| Plano concluído, revogação com época posterior, nenhum lote, nenhuma imagem e nenhuma intenção ativa para o lote | No próximo pedido explícito, arquivar o preparo por ID e revisão e reler a época. O post pode avançar sem consumir o plano. |
| Três posições atuais concluídas, arquivos privados e recibos coerentes, sem confirmação observada localmente | Preservar os recibos e arquivar após 15 segundos visíveis. Revalidar foco, sessão e revisão. |
| Turno em ação, tentativa iniciada, sem reserva ou entrega em curso | Permitir encerramento pela RPC específica. No pedido novo, o gesto pode resolver o marcador anterior. Na retomada do próprio pedido, distinguir encerrar de continuar. |
| Uma execução concluída com versão, caminho e arquivo correspondentes | Recuperar a imagem privada da versão correta. Exigir concordância do vínculo canônico quando já existir. Uma conversa que ainda não respondeu não implica nova geração. |
| Processamento ativo, IDs divergentes, ausência de prova ou resultado incerto | Conservar o recibo e permitir nova consulta. Permanecem os mecanismos de encerramento do ADR 0076. |

O editor aberto pela URL também consulta o marcador antes de enviar uma nova mensagem. Se a consulta for inconclusiva, o campo mantém o texto. Quando a imagem está salva e a conversa continua ativa ou incerta, o servidor devolve `stored` com `deliveryPending`. A imagem pode ser exibida e a pendência permanece consultável no projeto de origem. Outro projeto pode prosseguir. A admissão relê o estado sob trava.

Na origem, **Consultar tentativa** e **Consultar envio anterior** podem confirmar o fim da conversa. Com o registro local do turno, o chat usa `poll` para recuperar a resposta. Quando falta esse registro, `POST /api/studio/chat` aceita uma operação explícita `reconcile_stored`. O servidor confere a identidade, a credencial vinculada, a conversa, o turno conhecido e o recibo SQL do PNG nesse post. Faz apenas leituras no provedor. Um estado terminal desse turno, sem ação pendente, permite concluir a espera no banco. A resposta traz somente o estado e a indicação de que não deve ser repetida automaticamente. Os totais da sessão não são atribuídos ao turno recuperado. A interface relê o recibo antes de retirar a pendência. A operação `inspect_pending` continua sem escritas.

O diário sem confirmações é apenas um indício de que a pessoa não viu as imagens naquele navegador. Não é possível determinar a visualização humana em outro dispositivo. O histórico preservado permite voltar ao resultado. O servidor não infere o post pelo horário de criação de uma versão. Um pedido anterior à reserva pode ter apenas o projeto identificado.

### P1 — Concorrência e admissão

A migração 57 separa a inspeção de `op=close_unsubmitted`. Esta última operação exige o projeto de origem. Na transação, a conta, o projeto, a tentativa e o turno são serializados e o estado é relido. Se a reserva ganhar a corrida, o encerramento é recusado. Se o encerramento ganhar, a tentativa deixa de aceitar reserva e a decisão é registrada em `studio_unsubmitted_closures`. Repetir o encerramento devolve o mesmo recibo. Consumo de chat sem confirmação permanece desconhecido.

A migração 58 altera a admissão de **outro ID de pedido**. Se o único turno anterior aguarda uma ação e a imagem está comprovadamente salva, o banco pode encerrar a espera local pela resposta do chat na mesma transação da nova reserva. A execução da imagem continua concluída. O turno sem resposta é registrado como falha, sem inventar resposta ou custo. Envio de ação ou de resultado em curso ou incerto impede essa transição. Uma repetição do mesmo ID continua devolvendo o turno original. As duas operações que podem encerrar uma espera exigem `READ COMMITTED` para reler as decisões após a trava.

### P2 — Espera observável

O chat reduz a espera após um novo recibo de ação, preservando o prazo e a contagem total. O compositor pode mostrar um PNG individual verificado antes da resposta final. Quadros de carrossel mantêm o fluxo próprio. No lote, a resposta de execução e os recibos são observados separadamente. Uma ausência transitória não decide o resultado. Uma recusa válida e uma leitura posterior de ausência encerram a espera. O prazo interrompe a observação e conserva os identificadores.

Se a criação da intenção, a retomada, o envio do plano ou a execução continuar após os 120 segundos de observação, a galeria volta a aceitar interação. A pessoa ainda pode pausar o comando em curso. Pausa, saída da tela, perda de foco ou mudança de credencial interrompem a requisição local e pedem revogação da intenção original. A revogação não garante que o provedor tenha interrompido um trabalho já aceito.

## Decisões anteriores e reversão

Substitui a exigência de ir à origem do [ADR 0089](0089-compositor-padrao-e-retomada-no-post.md) somente para os casos com prova acima. Estende o [ADR 0069](0069-retomada-de-imagem-com-versao-fixa.md) mantendo a versão fixa. Preserva o tratamento de incerteza do [ADR 0076](0076-saida-de-falha-de-imagem.md), a revisão da exploração sequencial do [ADR 0062](0062-reconciliacao-explicita-da-exploracao.md) e os gestos e o intervalo do [ADR 0086](0086-lotes-confirmados-e-rascunhos.md).

Aplicar as migrações em ordem antes de expor o novo cliente. Se a rota estiver indisponível, a leitura falha de modo conservador. Em reversão, manter os encerramentos e os registros de execução. Restaurar a regra de admissão anterior por migração aditiva se necessário. Não reabrir tentativas encerradas.

[Contrato de testes e cenários](../quality/recuperacao-geracao.md)
