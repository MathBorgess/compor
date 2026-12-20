# ADR 0108 — Refinamento por gesto no V3

**20/12/2026 · SCRUM-88 · Implementação local.** Ao escolher a B da primeira rodada, Matheus pediu que o planejador fizesse a curadoria a partir de suas escolhas, sem digitação. O parecer identifica o prato como assunto a preservar, as mãos como problema e o gesto como dimensão variável. O pedido mantém Flare como único gerador nesta etapa.

## Decisão

Estendemos a escolha visual v3 do [ADR 0107](0107-escolhas-visuais-e-avaliacao-de-imagens.md). A única regra substituída é a de sempre pré-definir três níveis fixos na convergência. Distância, luz e ângulo conservam seus níveis. Para `vary: 'gesture'`, a ação depende da cena. O planejador a escreve em `differenceFromOthers` de cada item. O servidor ordena os itens, conserva a cena da posição 1, incorpora a ação da posição correspondente e aplica as restrições da pessoa. Repetir uma ação com diferenças de normalização invalida o plano. Diferenças de texto ainda podem resultar na mesma postura.

A [segunda rodada](../quality/scrum-88-flare-02.md) motivou uma mudança na instrução do planejador. Descrever identidade, ambiente, enquadramento e luz na cena comum. Reservar a postura, a pegada, o apoio e as ferramentas para cada ação. Para comparar, ocultar mentalmente as marcas resultantes e exigir que a silhueta e o contato distingam os três pares em miniatura. O adaptador determina o tamanho em pixels a partir do perfil.

O campo opcional `repair: 'hands'` pertence à seleção do post. Exige pelo menos um aspecto fixado e independe do eixo variável. Remover uma fonte fixada apaga a correção também do histórico que dependia dela. Mudar uma fonte para inspiração limpa a correção atual e pode ser desfeito. Fixar gesto impede variar gesto, como já ocorria com luz. Marcar uma correção, selecionar uma referência ou desfazer não inicia chamadas de planejamento ou geração.

## Compatibilidade e retomada

O contexto verificado inclui a correção e a dimensão variável, inclusive ao consultar o mesmo plano. As versões de estado local, manifesto e plano permanecem 4, 2 e 2. Sem as novas escolhas, o formato anterior continua válido. Para voltar a um cliente antigo, preservar os dados locais, pois um leitor estrito anterior pode recusar o novo eixo ou campo. Não houve migração, mudança de autoridade nem aprovação de modelo nesta etapa.

O intervalo visível de 15 segundos prossegue enquanto uma nova seleção é confirmada, apenas após conclusão do lote. O envio continua bloqueado até a confirmação e um novo pedido explícito. O prazo de acompanhamento de uma geração é independente desse intervalo. Encerrado o acompanhamento, consultar a tentativa existente. Nunca reenviar para recuperar imagens.
