# SCRUM-90 · Conexão com o Pinterest e busca isolada

**23/12/2026 · Implementação local a partir de `0f6b509`.** O [ADR 0111](../adr/0111-pinterest-conectado-e-busca-isolada.md) descreve o contrato. O [roteiro do avaliador](../../scripts/evals/pinterest/README.md) separa controle sintético, leitura real e classificação humana.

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
