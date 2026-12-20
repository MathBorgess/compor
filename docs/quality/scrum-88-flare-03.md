# SCRUM-88 — Três gestos e cinco modelos no feed

**20/12/2026 · Experimento privado sobre `ab73881`.** Matheus pediu as três direções revisadas do V3 com Flare e liberdade criativa para testar os outros modelos. Recebemos 15 PNGs distintos em 16 chamadas. No [parecer humano](#parecer-humano), a E01 do Seedream 5.5 foi a favorita para refinar. Nenhum perfil novo foi ativado no estúdio.

## O que ficou fixo

Mantivemos a B da primeira rodada, o prato como assunto, a correção das mãos, a intenção de mostrar o processo e o feed 4:5 sem texto. Conferimos por SHA-256 a origem e o PNG otimizado de 422 × 527 entregue em cada pedido. Cada modelo executou as mesmas três ações, nesta ordem.

1. Puxar a esteca para prolongar um sulco e mostrar a rebarba no contato.
2. Varrer as aparas com um pincel e preservar o ramo.
3. Alisar o aro com o indicador, sem ferramenta.

No **refinamento**, o Flare recebeu os três prompts exatos do [planejamento revisado](scrum-88-flare-02.md). A pose e a ferramenta passaram a fazer parte da ação individual. A cena manteve fundo azul, vista de cima e luz lateral.

Na **exploração**, adaptamos manualmente essas ações ao modo `explore` e as compilamos pelo contrato V3. Pedimos um ponto de vista inesperado que mostrasse a resistência do barro, ritmo nas aparas e sensação tátil no aro. Liberamos enquadramento, luz, ambiente e tratamento visual. A comparação de hashes confirmou um prompt por ação compartilhado pelos quatro modelos. Não houve nova chamada paga de planejamento. Como o Flare recebeu outra instrução e resolução, esta amostra não permite atribuir a diferença de criatividade ao modelo isoladamente.

## Medições

Tempo em segundos do envio até o recebimento local do arquivo, incluindo transferência. As medianas consideram os três arquivos entregues por modelo. A coluna de custo inclui todas as tentativas cobradas. Uma imagem por combinação é insuficiente para ordenar os provedores por qualidade ou velocidade típica.

| Modelo e perfil | PNG em pixels | Esteca | Pincel | Dedo | Mediana | Total em US$ |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Flare 2.6, referência low | 768 × 960 | 75,4 | 93,7 | 66,8 | 75,4 | 0,079158 |
| FLUX 3.1 Image low | 894 × 1.118 | 57,0 | 22,4 | 22,4 | 22,4 | 0,033750 |
| Muse Image 2 | 816 × 1.024 | 21,0 | 24,1 | 24,4 | 24,1 | 0,040000 |
| Seedream 5.5 | 860 × 1.074 | 22,6 | 90,5 | 62,6 | 62,6 | 0,084000 |
| Gemini Nano Banana 3 | 895 × 1.120 | 43,9 | 31,5 | 42,8 | 42,8 | 0,118557 |

As chamadas do OpenRouter somaram US$ 0,157750 nos recibos, incluindo US$ 0,01 do primeiro pedido do Muse. Estimamos o restante pelos contadores e tarifas Standard do [Flare](https://developers.openai.com/api/docs/models/gpt-image-2.6-flare) e do [Gemini](https://aistudio.google.com/docs/pricing#gemini-nano-banana-3), incluindo o raciocínio informado pelo Google. Foram **US$ 0,355465 na rodada e US$ 0,565223 acumulados** dos US$ 3 autorizados. Créditos, fatura e custo por protótipo escolhido ainda não foram confirmados.

## Inspeção técnica antes do parecer

- **Flare** preservou o prato e distinguiu as três ações. A mão ainda entra pelo mesmo canto e a pegada permanece semelhante nas duas primeiras. Na terceira, conferir se o dedo parece alisar ou apenas segurar.
- **FLUX** manteve o desenho ramificado nas três. No pincel, a cena se aproxima do controle e quase não há aparas deslocadas.
- **Muse** abriu mais o ambiente e mostrou a faixa úmida junto ao dedo. Na esteca, perdeu as ramificações, traço que identificava a peça.
- **Seedream** mudou a direção da mão e do ramo. No pedido do dedo, a ponta parece indicar o desenho interno em vez de deslizar pelo aro.
- **Gemini** enfatizou a rebarba enrolada junto à esteca e o caminho varrido pelas cerdas. O enquadramento mais fechado cortou parte do prato.

O painel local oferece filtros por gesto e alternância com a B. O avaliador pode escolher uma favorita ou nenhuma por grupo, ampliar, julgar ação, prato, mãos e uso no feed, revelar o modelo e baixar o parecer sem texto livre. A ordem das criativas deriva dos hashes e os metadados ficam ocultos na interface até a revelação. O arquivo é privado e contém esses dados. O parecer não concede autorização de envio, geração ou publicação.

## Recuperação e limites

O ensaio de servidor usou o adaptador de referência, o compilador de planos e `evaluateImage` com credenciais do Vault, sem habilitar rotas públicas, revisão automática ou fluxo de produção. O Gemini foi chamado diretamente. O OpenRouter recebeu um operador definido por modelo, com fallback desabilitado. Os recibos, anexos e arquivos ficaram fora do Git.

O primeiro pedido do Muse recebeu HTTP 200 e terminou localmente sem PNG. O histórico do OpenRouter confirmou conclusão, operador e custo. O registro de conteúdo estava desligado. Não o habilitamos. Os demais envios ao OpenRouter usaram um transporte que preserva o ID da geração e mede a transferência. Uma nova chamada de esteca ocorreu apenas após a confirmação de Matheus. O corpo do pedido era idêntico e o recibo é independente. A integração de produção não ganhou repetição automática.

Validamos os 15 PNGs, a correspondência entre pedidos e anexos, o ZIP com a B e os 15 resultados e a avaliação offline em Chromium a 320, 390 e 1.376 px. Essa execução não percorreu a interface autenticada do estúdio. O percurso anterior está descrito na rodada 02.

## Parecer humano

Em 20/12/2026, Matheus considerou o **Seedream 5.5** o melhor e mais natural da rodada. No arquivo privado `parecer-compor-03.json`, a primeira escolha da exploração foi **E01, esteca no sulco**, aos 209,273 s. O painel registrou a primeira revelação aos 218,629 s. A E01 continuou favorita ao salvar. O grupo Flare ficou sem seleção. Não há horário por resposta para afirmar que as notas foram dadas antes da revelação.

Conferimos a identificação da rodada, a B e os hashes dos 15 PNGs e prompts contra o painel, os pedidos e os recibos. As 60 respostas estão preenchidas. Cada modelo teve três imagens. As três primeiras colunas contam apenas “Sim”. A última conta “Refinaria” na pergunta sobre uso no feed.

| Modelo | Gesto reconhecível | Prato reconhecível | Mãos e contato naturais | Refinaria |
| --- | ---: | ---: | ---: | ---: |
| Seedream 5.5 | 2/3 | 2/3 | 1/3 | 1/3 |
| Gemini Nano Banana 3 | 2/3 | 3/3 | 2/3 | 2/3 |
| FLUX 3.1 Image low | 2/3 | 3/3 | 1/3 | 3/3 |
| Flare 2.6 | 3/3 | 3/3 | 0/3 | 1/3 |
| Muse Image 2 | 1/3 | 1/3 | 0/3 | 0/3 |

- **Preferência e consistência.** A E01 recebeu “Sim” nos três critérios visuais e “Refinaria” para o feed. Custou US$ 0,028 e chegou em 22,551 s. O Gemini recebeu “Sim” para mãos e contato em duas ações, esteca e dedo. A preferência expressa pelo conjunto do Seedream e a frequência de acertos em um critério específico medem coisas diferentes.
- **Caso para repetir em teste.** Todas as imagens com pincel receberam “Há defeitos” para mãos e contato. Na E12 do Seedream o gesto e o prato foram reconhecidos mesmo assim. O parecer não localiza o defeito. Na próxima comparação, conferir a pegada no cabo, a flexão das cerdas no barro e o deslocamento das aparas em miniatura. A causa ainda é incerta.
- **Uso no feed.** Sete imagens receberam “Refinaria”, oito receberam “Não” e nenhuma recebeu “Sim”. A única favorita representa uma direção a desenvolver. O custo da imagem isolada difere do gasto para chegar à escolha e ainda não há peça pronta para medir custo por publicação.

## Hipótese para o V3

Na exploração, distinguir a **ação**, o **ponto de contato** e o **efeito visível**. Preservar explicitamente os traços que identificam o objeto. Depois de uma escolha, restringir os aspectos confirmados pela pessoa. Antes de recomendar roteamento, comparar também o Flare com o pedido aberto e medir a preferência humana por gesto. Nenhuma nova execução decorre desta hipótese.

Para este post, a sugestão é manter **o prato da B** (borda larga e ramo inciso) e **o gesto da E01** (pegada, inclinação da esteca e contato com a argila). O eixo de refinamento fica em aberto. O Seedream é o primeiro candidato a reavaliar neste tipo de cena. A preferência não define o modelo padrão, não se transfere a outros posts e não autoriza nova geração, envio ou publicação.

Na prévia privada, escrevemos a cena uma vez e usamos o compilador local do V3 com dois arquivos locais, sem briefing digitado. Compilamos três planos alternativos, cada um variando apenas distância, luz ou ângulo. O validador recusou omitir a E01, inverter as referências e variar o gesto já fixado. No Chromium offline a 320, 390 e 736 px, os nove prompts exibidos coincidiram com os compilados. A prévia permite inspecionar instruções. O planejador remoto e os pixels de uma nova rodada continuam sem teste com esse par.
