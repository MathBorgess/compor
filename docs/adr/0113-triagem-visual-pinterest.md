# ADR 0113 — Triagem visual dos pins salvos

**23/12/2026 · Implementação local da [SCRUM-90](https://compor-mathai.atlassian.net/browse/SCRUM-90).** Depois do [ensaio com a Compor Business](../../scripts/evals/pinterest/BUSINESS.md), Matheus escolheu no Codex o CLIP com intenção visual e autorizou o uso temporário das imagens para curadoria e triagem rápida. A busca entre os salvos passa a fazer parte da tela de referências.

## O que a pessoa pode fazer

Em **+ Referências → Pinterest**, depois de conectar, a pessoa vê o pedido do post ou a ideia do projeto no campo editável. Pode buscar na amostra das pastas públicas ou entrar em uma pasta antes de buscar. A ação **Buscar por imagem** devolve até seis prévias com uma pista visual e o link de origem. A pessoa marca um a seis pins e usa **Mais como estes** para refinar sem escrever outra mensagem. Editar a busca não altera o texto do post. Abrir o painel não dispara inferência.

O painel mostra a quantidade de imagens comparadas, avisa quando a amostra é parcial e distingue ausência de correspondência, permissão negada e serviço indisponível. Se uma escolha estiver fora da amostra geral, a pessoa pode abrir a pasta de origem e restringir a seleção aos pins dessa pasta. É possível navegar manualmente com o CLIP desativado.

Ao cancelar a busca ou voltar de outra aba, o painel interrompe a leitura em curso, oculta os pins e revalida a conexão. O cancelamento do refinamento só restaura a pasta, a lista em ordem e as escolhas quando a mesma conexão continua válida. Se a confirmação falhar, o painel descarta os dados anteriores. Fechar o painel, mudar de projeto ou conta, desconectar ou deixar o acesso expirar também limpa a seleção.

## Decisão e limites

Esta decisão substitui apenas o isolamento da busca semântica e a suspensão da triagem visual local do [ADR 0112](0112-pinterest-conectado-e-busca-isolada.md). Permanecem os mesmos escopos públicos, controles de sessão e restrições de geração. Comentários sobre pins antigos saem do planejamento de novas propostas. O perfil, a revisão das seleções históricas, a recuperação de operações e os registros existentes são preservados.

- `POST /api/studio/pinterest/curate` verifica origem, sessão autenticada, projeto e conexão. Aceita um pedido de até 320 caracteres, uma pasta assinada opcional e, no refinamento, até seis IDs distintos. O cliente não fornece URLs, bytes, escores ou credenciais da API. O servidor relê a conta a cada operação e revalida o vencimento antes de responder.
- O [curador](../../apps/web/lib/pinterest-curator.ts) consulta uma página de pastas públicas ou a pasta indicada. Distribui até quatro páginas de 12 pins entre elas, intercala as listas e remove repetições por ID ou URL da prévia antes de limitar a 32 imagens. Uma biblioteca maior pode exigir a busca dentro de uma pasta. A ausência de qualquer escolha na amostra legível interrompe o refinamento com 422. A pessoa pode rever a seleção.
- O servidor lê prévias JPEG ou PNG de `i.pinimg.com` sem encaminhar credenciais, sem redirecionamentos, em grupos de seis, com até 512 KiB e 3,5 s por prévia. Admite até 11 MiB de imagens para inferência. O orçamento da operação de curadoria é de 21 s. Cancelar a requisição não garante a interrupção imediata de um cálculo já iniciado.
- A [interpretação do pedido](../../apps/web/lib/pinterest-intent.ts) usa regras de vocabulário e hipóteses fixas. Por exemplo, “Nike” sugere aceleração, diagonais e câmera baixa. Termos desconhecidos são preservados. O CLIP compara o texto com as imagens e escolhe entre dez pistas visuais para cada resultado. Nenhum modelo de linguagem reescreve a intenção. A pista é uma hipótese e pode se repetir.
- O primeiro ranking usa similaridade cosseno entre texto e imagem. No refinamento, soma 0,15 vezes a similaridade média com as imagens selecionadas e exclui as próprias escolhas. O corte de 0,22 incide somente na similaridade com o pedido. Os dois valores são experimentais. Os escores não são probabilidades. A escolha orienta esta consulta, sem treinar o modelo ou atribuir uma preferência permanente à pessoa.

## Tratamento das imagens

O [processo CLIP](../../scripts/pinterest-clip/README.md) escuta apenas na interface local do host do servidor. Recebe a intenção, as prévias, as frases de comparação e as posições das escolhas. A aplicação não grava o lote, os vetores, os resultados ou as escolhas da triagem em disco, no banco ou no histórico. O processo mantém os pesos carregados e libera as referências ao lote após o cálculo. A interface mantém as prévias exibidas e a seleção em memória. Isso não garante sobrescrita de RAM nem o comportamento do cache do navegador, do CDN ou de registros de infraestrutura.

As [diretrizes do Pinterest](https://policy.pinterest.com/en/developer-guidelines) limitam retenção e repasse de dados da API. A implementação mantém os pins fora da OpenAI, do agente gerenciado, das ferramentas de geração e do prompt do post. A autorização para estudar as imagens na conta Business não resolve as condições de distribuição do recurso. Seguem pendentes a orientação do Pinterest sobre o processamento e a aprovação de **Pinner Data Access** na conta pessoal.

A implantação web atual não inclui esse processo Python. Sem configuração, o painel mantém a leitura manual. A [evidência local](../quality/scrum-90-pinterest.md) separa a busca real, o teste de integração com dados simulados e a avaliação futura da influência de uma escolha na direção gerada.
