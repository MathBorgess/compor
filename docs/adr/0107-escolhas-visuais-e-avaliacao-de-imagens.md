# ADR 0107 — Escolhas visuais no planejador e avaliação privada de imagens

**20/12/2026 · Implementação local da primeira etapa da SCRUM-88.** A migração das duas funções de leitura já foi aplicada ao Supabase remoto. A interface e o planejador ainda aguardam integração. Nenhum candidato foi ativado.

## Decisão de produto

Matheus pediu que o caminho até o protótipo pudesse começar com uma imagem e escolhas, sem escrever um briefing. O primeiro controle é o Flare. Cada outro modelo precisa de avaliação visual humana antes de ser liberado. Matheus autorizou nesta rodada o uso das chaves do Vault, até US$ 3 no total e a aplicação remota isolada das duas funções, aceitando o intervalo em que o banco estaria à frente da branch principal. O limite financeiro aqui inclui o controle, por precaução.

- **Começar com imagens** cria um projeto com título de organização. O título não vira um fato da oferta. Com a exploração paralela e as entradas visuais disponíveis, a pessoa pode enviar uma imagem, escolher o propósito e atribuir uma função a cada referência.
- Cada fonte contribui com um aspecto entre assunto, gesto, cores, luz e composição, ou serve de inspiração. Uma síntese mostra o efeito antes do pedido. A pessoa pode alterar, limpar ou desfazer até oito mudanças no post. Uma imagem gerada pode entrar na seleção confirmada por **Mais como esta**. O ponto de partida sugerido é manter a composição e variar a distância. As escolhas já explícitas têm precedência.
- **Pedir 3 propostas** é o gesto que inicia o lote. Toques na direção não pedem análise, planejamento ou geração. Permanecem o aviso, a autorização de referências externas, o bloqueio por conflito de público, a pausa, a consulta de recibos incertos e a espera visível de 15 segundos seguida de novo pedido do [ADR 0086](0086-lotes-confirmados-e-rascunhos.md).
- **Usar esta** escolhe uma imagem confirmada para uma v0 vazia em post único ou Story. A escolha tem precedência sobre a última conclusão do [ADR 0054](0054-bancada-de-referencias-e-rascunho-v0.md). Sem uma escolha explícita, continua valendo a regra anterior. Preservamos os bytes do PNG, a identidade da proposta e o contexto de origem disponível. A ação não aprova a arte. Trabalho existente, inclusive em outra aba, impede a substituição. Carrossel e coleção continuam no fluxo próprio de lâminas.

## Contrato do planejador

O campo opcional `visualChoice.version = 3` faz parte do contexto verificado na intenção, no plano, na retomada e no lote. A versão do manifesto visual e do plano continua sendo 2. Os fluxos sem direção visual conservam o contrato anterior. O servidor exige as fontes na ordem do manifesto, confere os anexos usados e rejeita planos que omitam uploads ou qualquer fonte com aspecto fixado. Somente inspirações externas e geradas admitem omissão no V3. Esse é o ajuste na triagem do [ADR 0072](0072-triagem-visual-no-post-e-lote.md). Permissões, snapshot e revogação continuam sob o contrato anterior.

O agente descreve foco, gesto, enquadramento e contraste para leitura em tela pequena. Na exploração, há três propostas distintas. Na convergência, o servidor reaproveita a cena da primeira posição e acrescenta três valores de uma dimensão escolhida. Por exemplo, para distância usa plano fechado, médio e aberto. Fixar luz desabilita variar luz. O servidor renumera os anexos finais, inclui os fatos confirmados como contexto e recompõe os prompts para verificar o plano. A validação estrutural não prova fidelidade visual.

Para este lote visual, arte sem texto é o padrão. Só entra como texto literal uma frase selecionada explicitamente da mensagem do post, de uma linha e até 500 caracteres. A opção substitui a exigência de chamada na arte do [ADR 0080](0080-skills-criativas-copy-e-modos-de-post.md) apenas nesta exploração. A legenda continua separada e não há sobreposição de texto.

O estado local v4 ganha os mapas opcionais `workflow.visualChoices` e `workflow.explorationSelections` por conversa. A alteração de uma fonte reconcilia todo o histórico pelo ID. Remover a última âncora volta à exploração e mudar a mensagem revoga a seleção literal antiga, inclusive em desfazer. O encaminhamento explícito ao primeiro post pode transferir sua direção. Há espaço para a conclusão mais recente, duas anteriores com contexto e a preferida. Uma origem sem histórico local preserva a identificação confirmada sem atribuir referências atuais ao passado.

## Separação dos provedores

A exploração do estúdio permanece em `gpt-image-2.6-flare` no perfil de referência. A escolha de uma imagem e o modelo da arte final continuam independentes. Os perfis de [avaliação privada](../../packages/images-api/README.md) são Muse Image 2, FLUX 3.1 Image e Seedream 5.5 via OpenRouter e Nano Banana 3 diretamente pela Gemini API. São adaptadores internos sem seletor no navegador, endpoint público, mudança do MCP ou fallback de provedor.

O servidor de ensaio exige a opção `COMPOR_IMAGE_EVALUATION_ENABLED=true`, origem válida, sessão, propriedade e autorização pontual antes de ler o Vault. O [ADR 0038](0038-chave-padrao-openai-no-vault.md) permanece para OpenAI. A migração `20261220094748_image_evaluation_vault.sql` acrescenta duas RPCs sem argumentos, com privilégio de execução para `service_role`. A credencial administrativa acessa só a função daquele provedor. O token do usuário permanece responsável pelos dados sob RLS. O avaliador recusa BYOK, não armazena as chaves e não as entrega ao navegador.

`describeImageTrial` confere o plano concluído, as fontes, o projeto, a posição e os bytes e calcula os identificadores do controle e da candidata. Só o servidor pode confirmar o controle Flare avaliado, os limites de custo e a autorização de compartilhamento com cada operador. `runImageModelEvaluation` utiliza uma reserva anterior à leitura da chave e entrega o resultado ao registrador privado. O acordo de custo e a sessão não vêm de argumentos da interface.

`privateEvaluationRound` atende um ensaio em um único host com diretório privado fixo e persistente. O mesmo diretório deve ser reutilizado para a autorização inteira. O primeiro processo cria a pasta de forma exclusiva, cada posição cria um recibo exclusivo e só a conclusão anterior com a mesma autorização libera a próxima. A soma dos limites em milionésimos de dólar, incluindo Flare, não pode ultrapassar 3.000.000. Uma medição ausente conserva o teto reservado. Resposta incerta ou custo informado acima do teto interrompem a sequência. Antes de enviar, a integração precisa verificar tarifas, limites reais e consentimento das fontes. Esse mecanismo não atende a múltiplos hosts nem impede uma cobrança acima da estimativa pelo provedor.

## Avaliação e retorno

O [roteiro de validação](../quality/scrum-88-escolhas-visuais.md) separa qualidade humana, contrato simulado, banco local e desempenho da entrada. O ensaio não é ativação. Primeiro comparar o planejador antigo e o novo com Flare. Depois comparar cada candidato com o controle usando o mesmo plano e os mesmos anexos, sem revelar identidade ou preço. Um erro crítico, custo desconhecido ou parecer ausente ou inconclusivo mantém o respectivo perfil desligado.

Para interromper ensaios, desabilitar a opção de servidor e preservar recibos. Para interromper a exploração paralela, usar a opção existente e manter consultas de operações pendentes. Não reescrever migração aplicada, recuar o histórico nem reaproveitar um pedido incerto. Na volta a uma interface anterior, conservar o estado local com campos novos, pois uma versão antiga com schema estrito pode recusá-lo.
