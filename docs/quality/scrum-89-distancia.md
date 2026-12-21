# SCRUM-89 — Três distâncias pelo prompt

**20/12/2026 · Ensaio privado com Flare 2.6.** [Decisão e limites](../adr/0109-exploracao-por-texto-e-roteamento.md). Os arquivos de imagem, a avaliação local e os identificadores operacionais ficam fora do repositório.

## O que foi testado

A B da [primeira rodada](scrum-88-flare-01.md) orientou o prato de terracota. A E01 do Seedream 5.5 escolhida na [terceira rodada](scrum-88-flare-03.md) orientou o contato da esteca com o barro. A bancada recuperou os textos anteriores e preparou as pistas de assunto e gesto, incluindo a lona ultramarina, a pegada relaxada e a rebarba. A escolha dessas pistas envolveu curadoria. A interface hoje recupera composição e contraste dos planos registrados.

O roteador fixou Flare nos três pedidos a pedido de Matheus. O teto privado foi de US$ 0,30 incluindo planejamento. A bancada reservou US$ 0,10 para planejar e US$ 0,06 por imagem, totalizando US$ 0,28. Conferiu a simulação e depois o plano real com três corpos de requisição antes do envio. Usou o perfil de referência, 768 × 960, qualidade e complexidade baixas, arte sem texto. Os três pedidos sequenciais foram para `/v1/images/generations`. Cada recibo registra zero tokens de imagem de entrada, 601 de saída e um PNG diferente. Não houve reenvio.

| Etapa | Entrada | Saída | Tempo | US$ estimados |
| --- | ---: | ---: | ---: | ---: |
| V3 | 8.351 | 833 | 18,898 s | 0,012516 |
| D01, fechado | 295 | 601 | 5,204 s | 0,019505 |
| D02, médio | 291 | 601 | 5,092 s | 0,019485 |
| D03, aberto | 300 | 601 | 4,192 s | 0,019530 |
| Total | | | 33,386 s | 0,071036 |

Tempos de cada operação, sem preparação e revisão. A estimativa aplica os preços por milhão de tokens de [GPT-6.1 Terra](https://developers.openai.com/api/docs/models/gpt-6.1-terra) para texto e [Flare 2.6](https://developers.openai.com/api/docs/models/gpt-image-2.6-flare) para texto de entrada e imagem de saída. Custos de fatura e descontos não foram verificados.

## Leitura visual preliminar

O fechado enfatiza contato e textura. O médio mostra o prato inteiro, mas a ponta parece se curvar e se confundir com o sulco. O aberto dá contexto ao ateliê e reduz a leitura da mão em miniatura. Nos três resultados o motivo ganhou várias folhas. O formato da borda, a luz e os objetos também variaram. Controlar um único eixo do prompt não garantiu constância dos outros detalhes. Na data do ensaio, a escolha de uso para feed e a avaliação das mãos estavam em aberto.

Após o ensaio, a instrução do planejador passou a pedir composição e contraste mais específicos para que as próximas escolhas tenham pistas de material, marcas e ação. A instrução também pede limites para o número e a geometria das marcas e diferencia a ponta rígida da ferramenta do material deslocado. Conferimos essas instruções em teste, sem repetir a rodada paga.

## Escolha de Matheus em 21/12/2026

Matheus escolheu **D03, plano aberto**, no retorno do ensaio privado. A bancada azul e a oficina situam o prato e a esteca em uso. A decisão vale para esta exploração. Continuam em aberto a avaliação específica das mãos, a aprovação para publicar e a qualificação de novos executores.

Um teste de continuidade usa a descrição do plano aberto como composição escolhida, com o pedido de variar a luz como exemplo simulado. O V3 orienta a manter a escala do assunto, o primeiro plano e a relação com o ambiente quando o novo eixo permitir. O teste verifica três prompts distintos para criação, sem identificador externo ou imagem de entrada. Não houve nova geração paga.

## Verificação técnica

- No Chromium, duas propostas simuladas foram escolhidas por cliques. Depois da remoção do upload, planejamento e execução receberam zero anexos. No caso misto, só o original seguiu. A jornada com seis casos também passou em um build isolado de produção com a página de teste e os serviços simulados.
- No Supabase local isolado com PostgreSQL 17.12, as 60 migrações foram conferidas até `20261220205233`. Com Auth, Storage, seleção, intenção, reserva e provedores simulados, a primeira rodada partiu de dois uploads e a segunda usou duas escolhas geradas no mesmo post, com três distâncias e destino Flare. Alterações de descrição, anexos antigos e repetição foram recusadas. A comparação adicional entre revisões de reposição foi coberta depois em testes da rota.
- A bancada real verificou V3 e Flare com autorização própria. Não houve uma sessão web simultaneamente ligada ao Supabase local e aos provedores reais. Os adaptadores privados de Muse, FLUX, Seedream e Gemini receberam apenas texto em testes simulados. Sunburst foi avaliado apenas pela política de roteamento.

## Bundle do estúdio

Com o mesmo procedimento do [ensaio anterior](scrum-88-escolhas-visuais.md#bundle-e-fronteiras-do-cliente), exportamos os snapshots completos do Next 16.4.6. Cada captura cobriu 56 rotas com quatro saídas de cobertura incompleta. Contamos a atribuição de JS uma vez por par de arquivo e fonte. O gate calcula separadamente o gzip de todos os arquivos JS de produção, inclusive manifestos.

| Captura | Partes JS atribuídas | Gzip do build |
| --- | ---: | ---: |
| `scrum89-before` | 351.425 | 299.954 na base |
| `scrum89-after` com imports dinâmicos | 356.744 | sem medição |
| Imports estáticos antes da otimização | sem captura | 301.045 |
| `scrum89-studio` | 350.600 | 299.643 |

Aproximar o carregamento do pedido aumentou o total atribuído no experimento. Mantivemos os imports estáticos. O novo loader de produção aplica a fachada de React e JSX só aos componentes e hooks diretamente em `studio/`. Ele usa a árvore sintática do TypeScript para preservar módulos desconhecidos, imports de tipo, strings e namespaces. Os componentes usam as mesmas funções públicas e a mesma instância de React. O teste verifica identidade, renderização, chaves e escopo do loader. Uma atualização dos imports pode diminuir a folga de 357 bytes e exige repetir a medição.

O contexto paralelo passou de 341 a 991 bytes atribuídos. A reconstrução do plano passou de 1.421 a 1.546 e as regras de escolha visual de 1.321 a 1.587. As duas fachadas somaram 190. Não identificamos o roteador, o adaptador de avaliação nem o pacote de geração entre as partes JS do navegador.

## Cobertura local

A suíte web durante a integração registrou 1.047 aprovações, nenhuma falha e um benchmark opcional de catálogo pulado por falta da base comparativa. Depois das últimas alterações, 85 testes focados do app, 41 do planejador e nove do fluxo no navegador passaram. A combinação de duas propostas foi repetida a 390 × 844, com seleção por Enter e desfazer pelo teclado. A avaliação privada funcionou sem rede a 1.320, 390 e 320 px, inclusive a exportação de um parecer de teste. Os testes de interação não representam uma escolha real de Matheus.
