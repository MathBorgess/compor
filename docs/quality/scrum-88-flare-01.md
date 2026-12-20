# SCRUM-88 — Primeiro ensaio real com Flare

Em 20/12/2026, três chamadas sequenciais a `gpt-image-2.6-flare`, no perfil `reference`, produziram três PNGs de 768 × 960 px em **21,228 s** de tempo total. O custo estimado da geração foi de **US$ 0,102801**.

**Parecer recebido em 20/12/2026.** A primeira escolha, aos 6,731 s da abertura do painel, e a escolha registrada foram B. A pessoa pediu refinamento, mantendo o prato, corrigindo as mãos e variando o gesto. O registro de preferência não autoriza geração nem aprova a peça. A [segunda rodada com o planejador V3](scrum-88-flare-02.md) usou essa B.

## Condições do ensaio

A escolha visual V3 pediu mostrar o processo, explorar cenas diferentes e manter a arte sem texto. Um desenho de prato de barro definiu o assunto. Uma composição geométrica forneceu apenas azul ultramarino e creme. Os campos de briefing escrito ficaram vazios.

As três cenas e suas instruções fotográficas foram elaboradas manualmente. O ensaio compilou o plano com `validateExplorationPlan`, reconferiu os anexos e os prompts e chamou o adaptador real `createImageHandler`. Os arquivos conferem com os hashes do manifesto e dos recibos. A interface e o planejador gerenciado ficaram fora da execução. Não houve chamada a outro modelo.

| Ordem sorteada para apresentação | Posição no plano | Gesto | Duração | Tokens de texto de entrada | Estimativa em US$ |
| --- | ---: | --- | ---: | ---: | ---: |
| A | 2 | Alisar a borda com os dedos | 7,219 s | 449 | 0,034227 |
| B | 1 | Abrir o sulco com uma esteca | 8,057 s | 442 | 0,034192 |
| C | 3 | Soltar o prato com um fio | 5,924 s | 480 | 0,034382 |

Cada recibo registrou ainda 1.744 tokens de imagem na entrada e 601 na saída. Aplicamos ao `usage` as [tarifas Standard do Flare](https://developers.openai.com/api/docs/models/gpt-image-2.6-flare) de US$ 5 por milhão de tokens de texto de entrada, US$ 8 de imagem de entrada e US$ 30 de imagem de saída. As durações individuais somam 21,200 s. A cobrança efetiva e o custo por protótipo escolhido permanecem desconhecidos.

## O que conferir nas próximas comparações

- **Gesto em miniatura.** Antes de revelar o pedido, mostrar cada imagem a 360 px de largura e perguntar qual ação está acontecendo. Em A, verificar se a pressão deixa uma mudança visível na borda. Em B, procurar a rebarba junto à ponta da ferramenta. Em C, o fio fino pode desaparecer na redução e as mãos parecerem apenas segurar a peça.
- **Forma e material.** O sulco ramificado tem duas faixas de cor regulares que podem parecer um desenho sobre o barro. A própria referência já traz esse acabamento chapado. Para investigar a causa, manter cena e paleta e trocar apenas o desenho por uma foto do relevo. Comparar o efeito da luz, a profundidade e a continuidade da textura.
- **Restrições visuais.** Nos três arquivos inspecionados não se veem inscrições. Conferir também a preservação do contorno do prato e o uso das cores no entorno sem copiar os círculos da paleta.

A inspeção técnica orienta a [avaliação humana](scrum-88-escolhas-visuais.md#controle-e-avaliação-humana). O ensaio isolado não permite atribuir a qualidade ao V3, comparar modelos ou prever o tempo até a escolha no estúdio.
