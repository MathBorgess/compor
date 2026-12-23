# ADR 0115 — Retomada de post e conversa

**23/12/2026 · PR [#183](https://github.com/MathBorgess/compor/pull/183).** O relato descreve um projeto que abre sem retomar o trabalho. Os cenários reproduzidos em contas de teste explicam sintomas possíveis. Não identificamos o evento da conta que originou o relato.

## Decisão

- A leitura do catálogo distingue espera, falha e resposta válida. Um erro ao consultar um post ainda desconhecido preserva o endereço e oferece nova leitura ou volta à lista. A consulta expira em 20 segundos. Só uma leitura válida pode confirmar que o post não consta do catálogo. As respostas antigas perdem validade quando chega outra leitura ou uma alteração de versão. Repetir a consulta não cria posts, envia mensagens ou gera imagens.
- O link do projeto abre a lista. Se a última seleção local ainda estiver nela, **Retomar último post** abre essa peça. Uma URL de post inválida nunca escolhe outro por conta própria. Na ausência de histórico local, o compositor explica como encontrar a conversa no navegador de origem.
- O compositor continua com a conversa recolhida no primeiro uso. Ao reabrir na mesma aba, respeita a escolha de exibição para a conta, projeto e post. O valor `1` em `sessionStorage` sob `compor-chat-open:<userId>:<projectId>:<pieceId>` registra apenas a expansão. Recolher remove a entrada. Se o armazenamento falhar, a escolha vale na tela. **Pedir ajuste no estúdio** continua abrindo a conversa.
- A pessoa pode retirar um pin pendente sem concluir o vínculo aposentado. Se ainda não há seleção confirmada nem comando pendente, um pin vinculado só no navegador pode ser retirado depois da comparação com o servidor. Um critério pode manter a referência no histórico local. A projeção não inclui esse pin inativo em novas seleções e ainda reconhece comandos e seleções já registrados. Uma divergência restante bloqueia a geração.
- O chat do estúdio lê comentários das imagens geradas. A leitura de comentários de pins desconectados fica no adaptador de compatibilidade. A triagem de pins conectados permanece separada do contexto da geração.

O primeiro ponto esclarece quando considerar um post indisponível no [ADR 0056](0056-navegacao-por-url-e-organizacao-do-estudio.md). A preferência por aba substitui apenas o fechamento incondicional da conversa ao retomar o compositor do [ADR 0089](0089-compositor-padrao-e-retomada-no-post.md). Permanecem o isolamento por conversa do [ADR 0045](0045-conversas-isoladas-por-post.md) e as restrições da [triagem visual](0113-triagem-visual-pinterest.md).

## Verificação

No Chromium local a 1.440 e 390 px, abrir o projeto, sair e recarregar conservou a rota, a mensagem e a preferência de exibição. O teste de conversa simula a resposta do agente. Outra sessão de navegador, sem o IndexedDB da primeira, encontrou o nome no servidor e informou a ausência de histórico local. A lista oferece a retomada só quando a peça ainda está disponível.

Com Supabase local e as 65 migrações até `20261223000000`, a [jornada integrada](../../apps/web/test/atelie-mare-local-e2e.test.mjs) cria um post no catálogo de um projeto com dois carrosséis. A primeira leitura simula 503. O clique em **Tentar novamente** obtém 200 pela rota real e abre o mesmo post. O teste cria um rascunho, volta à lista e reabre o trabalho em tela estreita. A retomada não dispara nova criação ou geração. O teste adaptou apenas a conexão com a pilha isolada de desenvolvimento.

A massa anterior usava uma sequência de letras como resumo do plano renderizado. Isso causava um segundo 503, inclusive para outro post do projeto. A massa agora deriva o resumo do plano canônico. A [recusa de conteúdo inconsistente](../../apps/web/test/pieces-http.test.mjs) continua coberta e uma falha persistente requer investigação dos registros originais. Nenhum registro de produção foi consultado ou reparado para reproduzir esse caso.

## Tamanho do cliente

No build local, o JavaScript inicial da entrada permaneceu em zero e o total comprimido dos arquivos passou de 299.817 para 299.814 bytes, com limite de 300.000. Nas cinco medições locais da entrada pública, as medianas foram 630 ms de LCP, 0 ms de TBT e 0,008 de CLS. A entrada pública não mede o tempo de retomada autenticada.

O `next analyze` antes e depois manteve 58 rotas e sete arquivos JavaScript de cliente. Na atribuição por módulo, o leitor histórico e os contratos da busca desconectada deixaram de participar do estúdio. O leitor de feedback atual ocupa 653 bytes e os validadores de URLs dos pins ocupam 257. Os testes de compatibilidade exercitam separadamente a leitura histórica. Nenhum orçamento foi alterado.

## Post excluído e pin compartilhado

Se um post excluído ignorava um pin compartilhado, o espelho da seleção deixa de incluir a exceção daquele post. Para distinguir esse caso de uma reativação do pin, o servidor consulta o catálogo com a sessão da pessoa, após conferir a propriedade do projeto e a revisão. Todas as exceções ausentes devem corresponder a posts inteiros cuja exclusão foi confirmada no mesmo projeto. Um post ativo, desconhecido ou apenas alterado mantém o bloqueio. Falha ao ler o catálogo impede a gravação.

Na verificação adicional com o Supabase local e a autoridade de seleção habilitada, a gravação recebeu 410 com o post ativo. Após excluir o post pela API, o mesmo conjunto de referências recebeu 200 e o espelho avançou uma revisão, mantendo o pin compartilhado e o novo upload. O [teste da rota](../../apps/web/test/reference-authority-route.test.mjs) cobre também catálogo parcial, falha de leitura e tentativa de remover uma exclusão em post ainda listado.
