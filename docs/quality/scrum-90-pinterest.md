# SCRUM-90 · Conexão com o Pinterest e busca isolada

**23/12/2026 · Implementação local a partir de `0f6b509`.** O [ADR 0112](../adr/0112-pinterest-conectado-e-busca-isolada.md) descreve o contrato. O [roteiro do avaliador](../../scripts/evals/pinterest/README.md) separa controle sintético, leitura real e classificação humana.

## Alcance das evidências

| Verificação | Evidência | Limite |
| --- | --- | --- |
| OAuth com o Pinterest | Troca aceita nas duas contas com `boards:read` e `pins:read`. A conta pessoal recebeu 403 com código 6410. A primeira leitura Business retornou listas vazias. Depois da curadoria, quatro leituras HTTP 200 cobriram três pastas públicas e 24 pins. | Processo local com o adaptador do servidor. A aprovação para contas pessoais continua pendente. |
| [Busca em 24 pins reais](../../scripts/evals/pinterest/BUSINESS.md) | Em `11c4069`, para “Nike” como aceleração, nDCG@5 de 0,7808 com descrição visual, 0,3263 com texto literal e 0,1846 com CLIP sobre a marca. A busca visual encontrou cinco cenas de ação no top 5, três ausentes na busca por termos expandidos. | Notas dos agentes antes do ranking. Sem julgamento humano. A consulta sem correspondência gerou falsos positivos. |
| Biblioteca no estúdio | Páginas de pastas, prévias, seleção por teclado entre pastas, filtro de títulos, expiração, revogação e saída. Testes de primeiro post em desktop e celular. | Respostas simuladas do Pinterest. A seleção fica no painel. |
| Isolamento | Dois logins, dois projetos, seletor em Chromium, rotas Pages e Supabase local. 64 migrações conferidas na ordem até `20261220205234`. | O teste de integração usa provedor e CDN simulados. A pilha dedicada foi encerrada após o teste. |
| Controles sintéticos de recuperação | CLIP local em 24 desenhos com duas línguas e [16 itens para a consulta “Nike”](../../scripts/evals/pinterest/SPORTS.md). A chamada Node → Python reproduziu as cinco primeiras posições da busca visual e híbrida e a lista literal do ensaio esportivo. | Sem geração ou teste de influência na direção. |
| Fluxo anterior | As rotas antigas recusam busca e prévia. Testes de contrato e ponte HTTP/SQL exercitam registros antigos, preservação e retirada da seleção, bloqueio de novo despacho, uploads e imagens geradas. | A PoC stdio permanece independente. |

O pedido adicional foi recebido pelo suporte. A confirmação do formulário não fornece o acesso nem resolve as condições de uso de inferência sobre o conteúdo. Sem implantação, migração remota, chamada paga ou transferência de pins para a OpenAI.

## Verificações locais

No macOS arm64 com Node 24.16.0, Next 16.4.6, Chromium 153 e Python 3.12.1 passaram `quality:lint`, `quality:typecheck`, `quality:test` (138), `quality:unit`, `quality:generation` (18), o build de produção e a medição de desempenho. O laboratório teve quatro testes em Node e sete em Python, separados dos gates. O diagnóstico de manutenção indica duas funções no seletor acima de complexidade 20.

A execução geral de `quality:browser` teve 1.084 aprovações, nenhuma falha e três testes opcionais pulados. O teste local do Pinterest passou em execução explícita. Os outros dois são do Ateliê Maré integrado e do benchmark de catálogo. A execução geral e o teste com Supabase antecederam a troca do import da biblioteca e a revisão dos avisos. A bateria focada posterior identificou e corrigiu duas expectativas da mensagem de página vazia desatualizadas. A repetição com o seletor, o adaptador, as rotas e o compositor passou em 44 testes. Outros 22 casos de perfil, seleção, troca de conta e retorno ao post também passaram. A suíte geral não foi repetida por inteiro após os últimos ajustes.

## JavaScript do estúdio

As capturas completas de `next analyze` cobriram 57 rotas na base e 58 com a nova rota de API. A soma dos bytes comprimidos atribuídos a pares únicos de arquivo JS de cliente e fonte foi 364.210 na base e 363.480 no fim. A atribuição do analisador é parcial. O limite é aplicado sobre todos os arquivos JS do build comprimidos individualmente.

O primeiro build com importação dinâmica chegou a 301.891 bytes gzip. O import direto evitou a divisão do código compartilhado em mais chunks. O build final ficou em **299.153 de 300.000 bytes** e a entrada sem sessão carregou zero bytes de JavaScript. Nas cinco execuções de Lighthouse, as medianas foram LCP 635 ms, TBT 0 ms e CLS 0,008. São medidas da entrada sem sessão. A latência do Pinterest e a qualidade das referências exigem avaliação separada.

## Triagem visual no painel · 23/12/2026

**Implementação local `1cb4d38` sobre `6952e0a`.** Matheus escolheu CLIP com intenção visual para a primeira triagem. O [ADR 0113](../adr/0113-triagem-visual-pinterest.md) registra a decisão, os limites e o uso transitório das prévias. A [receita de execução](../../scripts/pinterest-clip/README.md) inclui o serviço local e os testes com pesos verificados.

### Consulta à conta Business

Com OAuth real, o [curador do servidor](../../apps/web/lib/pinterest-curator.ts) e o processo CLIP local, cada operação releu as três pastas públicas e comparou 24 imagens sem indicação de cobertura parcial. O processo de medição chamou diretamente o adaptador, fora da interface e do Supabase. O tempo de cada operação inclui leitura da API, download das prévias, inferência e ordenação. Exclui login, inicialização do processo e exibição no navegador.

| Operação | Tempo observado | Resultado |
| --- | ---: | --- |
| Buscar “Nike” | 4,382 s | Seis resultados distintos. Os cinco primeiros mostram ação esportiva, incluindo três corridas. |
| Mais como estes | 3,099 s | Seis resultados distintos, com cinco ações e três corridas no top 5. A primeira imagem da busca anterior saiu da lista e entrou uma opção nova. |
| Buscar “submarino” | 3,015 s | Um falso positivo em uma coleção sem exemplos. A avaliação anterior sem corte devolvia cinco no top 5. |

As notas são dos agentes que montaram a coleção, anteriores à ordenação. O teste de refinamento usou a primeira imagem como escolha simulada. Somente a exclusão desse pin já poderia trazer uma nova opção. O ensaio não demonstra preferência humana nem ganho causal da afinidade. Um teste controlado com escores fixos verifica que a afinidade pode inverter dois candidatos. As seis imagens receberam uma única pista visual distinta em cada uma das duas consultas esportivas. A variedade das pistas ainda precisa ser avaliada.

Foi uma medida por operação, na mesma amostra do [ensaio inicial](../../scripts/evals/pinterest/BUSINESS.md). O corte de 0,22 e o peso de 0,15 são hipóteses de implementação. Não há calibração independente, percentis de latência ou evidência de que as mesmas decisões funcionem em acervos grandes. Testar pedidos sem resposta e intenções em outras famílias visuais continua necessário. Os ajustes posteriores para frases completas em português preservam as descrições usadas nesses controles. Nenhuma prévia foi enviada ao agente gerenciado ou à OpenAI. Esta rodada não gerou propostas.

### Integração e verificações

- **Supabase local e Chromium** passaram nos modos manual e com CLIP real. O teste conferiu 64 migrações em ordem até `20261220205234`, verificou dois logins e dois projetos, a seleção, a falta de acesso cruzado e a saída. Com OAuth e CDN simulados, o primeiro resultado foi o círculo vermelho pedido em um conjunto de 24 formas. O refinamento excluiu a referência marcada e preservou a seleção. “Quero criar um post sobre submarino” retornou vazio nessa amostra sintética. A pilha dedicada foi encerrada e a VM compartilhada permaneceu ligada.
- **Compositor** em 390 e 1440 px reaproveitou o pedido, pesquisou apenas com ação explícita, refinou sem outra mensagem e retornou ao texto original sem registrar o post ou enviar uma mensagem. As respostas do Pinterest foram simuladas. Os testes também cobriram cancelamento, erros sem resultados antigos, seleção fora da amostra, indisponibilidade e expiração.
- **Suíte web** com 1.101 aprovações e três testes optativos pulados. O teste do Pinterest passou separadamente. Ateliê Maré integrado e benchmark de catálogo ficaram de fora. Após a suíte geral, os ajustes no descarte da lista anterior e na leitura de frases completas tiveram uma execução focada com 75 aprovações e o teste optativo de Supabase pulado, seguido pelas duas execuções explícitas acima.
- **Demais verificações** passaram em `quality:lint`, `quality:typecheck`, `quality:test` (138), `quality:unit`, `quality:generation` (18), oito testes do processo CLIP, sete do avaliador Python e quatro do laboratório Node. O diagnóstico de manutenção aponta complexidade 50 no painel e 36 no tratamento das respostas, acima da referência de 20.
- **Bundle** medido antes e depois com `next analyze` em 58 rotas. Nos sete arquivos JS de cliente com partes atribuídas, a soma comprimida de pares únicos de arquivo e fonte foi de 349.965 para 350.526 bytes. A parte do seletor passou de 2.586 para 3.284 bytes. O analisador não atribuiu módulos de interpretação, classificação, OAuth ou acesso à API ao JavaScript de cliente. O ajuste final de vocabulário foi restrito ao servidor. A métrica do analisador é parcial e não equivale ao orçamento do build.

O build de produção e `quality:performance` passaram no commit da implementação. O JavaScript total ficou em **299.778 de 300.000 bytes gzip**, 625 bytes acima do build anterior e com 222 bytes de margem. A entrada sem sessão teve zero bytes de JavaScript inicial. Nas cinco execuções do Lighthouse, as medianas foram LCP 627 ms, TBT 0 ms e CLS 0,008. Essas medidas não incluem a consulta ao Pinterest. Não houve publicação ou migração remota.

## Integração com o Ateliê Maré no [PR 183](https://github.com/MathBorgess/compor/pull/183)

Em 23/12/2026, `7dd6c3b` reuniu a triagem com a exportação por revisão de `3f19f322`. O Ateliê manteve o [ADR 0111](../adr/0111-imagem-da-prova-atelie.md). A conexão e a triagem passaram aos ADRs 0112 e 0113. Marcar um pin refina a consulta. A exportação continua vinculada à imagem da Exploração que a pessoa escolheu para aquela revisão.

Na pilha local isolada, conferimos as 64 migrações da base e aplicamos somente a migração do Ateliê, `20261223000000`. Os dois testes integrados conferiram as 65 versões em ordem. As 12 verificações do Ateliê passaram com Chromium, MCP e geração simulada, incluindo as imagens distintas de duas abas nos arquivos PNG e SVG e a edição do título após reabrir o SVG original. A cópia temporária do teste usou o contêiner, a porta e o diretório da pilha dedicada. Também passaram os modos manual e CLIP do Pinterest. Os testes usaram contas de teste e provedor simulado.

### Revisão conjunta e regressões

A revisão do Devin indicou três pontos. O navegador reproduziu quatro falhas antes da correção em `8515d70`.

- Ao voltar de outra aba durante a busca, tanto a desconexão quanto a troca de conta podiam deixar passar a resposta antiga. O painel agora cancela a leitura, oculta os dados e revalida a sessão. Uma falha de confirmação também limpa a seleção.
- Cancelar um refinamento apagava a lista. Ao confirmar a mesma conexão, o teste agora recupera as três imagens na ordem original, a pasta e as duas escolhas. Uma resposta tardia não substitui a lista.
- Uma referência na quinta pasta pode ficar fora da amostra geral. A orientação agora indica abrir a pasta dos pins. O teste com cinco pastas confirma que a consulta geral recusa o refinamento incompleto e que a consulta restrita usa a seleção. O teto de 32 prévias permanece.

Após o ajuste, passaram 13 testes do painel em Chromium, dentro de 82 testes web focados. O teste optativo do Pinterest rodou separadamente. Os seis controles do curador também passaram, incluindo o caso da quinta pasta acrescentado após a bateria focada. Em uma rodada com suítes concorrentes o refinamento com CLIP real e dados sintéticos respondeu 503. A repetição passou sem alterar prazos ou código. A causa do erro ficou indeterminada. A avaliação na conta Business não foi repetida nesta integração.

O build de produção, tipos, lint e cinco execuções do Lighthouse passaram. Nos arquivos JS medidos pelo gate, o total gzip foi de 299.778 para 299.817 bytes. O script no HTML independente do Ateliê tem mais 2.330 bytes gzip fora da métrica. A soma é 302.147 bytes e não representa a transferência inicial de uma única página. Nenhum orçamento foi alterado.

### Refinamento sob carga

Em 23/12/2026, o teste de **Mais como estes** com Chromium e Supabase local reproduziu o 503 do próprio `/rank`. O registro da primeira ocorrência em `371444d` só guardava o status de `/curate` e a duração da jornada inteira. Não permite identificar a exceção original. A reprodução separou o tempo de cada chamada ao processo Python.

Usamos o mesmo CLIP quantizado em CPU, 24 formas sintéticas, o pedido de um círculo vermelho em fundo branco, dez pistas e uma seleção. O Mac arm64 tinha dez núcleos lógicos. A carga controlada usou processos locais de cálculo, ativos somente durante a medição. O teste de integração incluiu também cerca de 0,3 s para preparar a carga no refinamento. O OAuth e o CDN do Pinterest foram simulados.

| Cenário | Antes | Com prazo compartilhado e espera ativa desativada |
| --- | --- | --- |
| Um refinamento sem carga induzida | 200 em 2,027 s | 200 em 2,071 s |
| Um refinamento por vez, 16 processos concorrentes | 200 em 7,871 s e 503 em 8,078 s | Dois 200 em 6,489 s e 6,532 s |
| Um refinamento por vez, 20 processos concorrentes | Dois 503 em 8,107 s e 8,295 s | Dois 200 em 7,946 s e 8,114 s |
| Dois refinamentos simultâneos, 20 processos concorrentes | Sem medida pareada | Dois 200 em 7,940 s e 16,229 s, incluindo fila |
| Refinamento no estúdio, 20 processos concorrentes | 503 em 8,731 s | 200 em 8,737 s |

Nos dois 503 isolados com 20 processos, o relógio do processo Python ultrapassou oito segundos após a 21ª imagem. O código lançou `TimeoutError` antes de comparar os textos. Havia uma única requisição. Com apenas um thread de inferência, os dois testes ainda falharam. Com dois threads e apenas a espera ativa desativada, um dos dois ainda falhou. O [ADR 0114](../adr/0114-prazo-compartilhado-clip.md) registra como o prazo considera a leitura e a fila sem aumentar os 21 segundos do estúdio.

As 11 chamadas diretas após o ajuste devolveram 200, incluindo controles com 12 processos concorrentes e duas requisições simultâneas sem carga induzida. O conteúdo dos escores, pistas e afinidades coincidiu com o de uma execução bem-sucedida da versão anterior no mesmo lote sintético. O [controle de busca isolada](../../scripts/evals/pinterest/CONTROL.md) manteve 11 acertos entre os cinco primeiros em 24 consultas em português e 24 em 24 em inglês. A amostra é pequena. Uma fila maior ou uma leitura lenta ainda podem esgotar o prazo.

Com o código de `ae6018c`, a jornada passou durante as suítes de testes e o build local. A busca levou 15,474 s, o refinamento 4,598 s e a abstenção 3,534 s em `/rank`. A pilha tinha 65 migrações até `20261223000000`. O teste verificou que a referência escolhida saiu dos resultados e continuou marcada em **Selecionados**. O teste manual sem CLIP também passou. Nenhuma nova consulta à conta Business, geração de imagens ou chamada à OpenAI participou deste diagnóstico.

Para repetir o controle sem saturar a máquina, execute `python3 -B -m unittest discover -s scripts/pinterest-clip -v`. O relógio controlado simula 9,6 s de processamento e duas chamadas HTTP nas quais a primeira consome nove dos dez segundos disponíveis para a segunda. A bateria também verifica a expiração entre frases, descarte de pedidos vencidos e funcionamento da próxima chamada. O [roteiro com pesos reais](../../scripts/pinterest-clip/README.md#verificar) imprime os tempos de cada etapa no teste de integração.
