# Busca visual em 24 pins reais da Compor Business

**23/12/2026 · SCRUM-90 · Código local `11c4069`.** Para o pedido “Nike”, a descrição de aceleração atlética trouxe cinco cenas de ação entre os cinco primeiros resultados. Três eram corridas. A busca literal trouxe uma corrida e quatro referências de contexto. O CLIP com a palavra “Nike” sozinha não trouxe corrida entre as cinco primeiras.

## Amostra e método

A primeira leitura da conta havia retornado listas vazias. A pedido de Matheus, três agentes Sol 6.2 selecionaram referências de estilos distintos. A curadoria foi salva pelo site do Pinterest em três pastas públicas da conta comercial. O aplicativo conservou apenas `boards:read` e `pins:read`.

| Grupo | Pins | Variações |
| --- | ---: | --- |
| Editorial e produto | 7 | Natureza-morta, cosméticos, cerâmica, calçados e moda |
| Design gráfico | 8 | Tipografia, colagem, arte óptica, geometria e campanha esportiva |
| Movimento e esporte | 9 | Atletismo, basquete, tênis, ciclismo, salto e surfe |

O [adaptador do Compor](../../../apps/web/lib/pinterest-api.ts) concluiu OAuth e quatro leituras com HTTP 200. A página de pastas e as três páginas de pins não indicaram continuação. As 24 prévias foram compatíveis e decodificadas. Não houve descarte nem repetição por ID ou URL. A verificação não detecta uma mesma foto republicada com outra URL e outro ID.

Antes do ranking, os agentes classificaram os pins a partir das prévias públicas pelo critério do [controle esportivo](SPORTS.md). As notas ficaram associadas em memória às referências salvas. A conferência encontrou 24 correspondências únicas. As pastas, notas e identificadores ficaram fora da entrada de ranqueamento. Os mesmos agentes escolheram e classificaram as referências. Esse desenho favorece exemplos claros e não mede o gosto de uma pessoa.

O pedido curto foi associado à hipótese fixa em inglês de [evaluate.py](evaluate.py). Um processo local auxiliar aplicou [as mesmas funções de ranking e medição](retrieval.py) aos controles e conferiu a igualdade de todas as posições de “Nike” com a execução principal. O CLIP ViT-B/32 int8 `6b7c5237` rodou em CPU com pesos congelados. Nenhuma chamada de geração, treinamento ou envio das prévias da API à OpenAI. A página de revisão foi encerrada sem votos humanos. O registro contém apenas resultados agregados. A repetição do procedimento exige uma nova leitura autorizada e uma nova associação das notas antes de consultar os rankings.

## “Nike” como aceleração atlética

A escala inclui cinco corridas ou largadas (3), cinco outras ações esportivas (2), seis referências de contexto ou movimento sugerido (1) e oito distratores (0). Uma das corridas aparece em um cartaz de design. A amostra contém também imagens com a marca e sem corrida.

A métrica principal, nDCG@5, dá mais peso às notas altas nas primeiras posições. O valor ideal é 1. A coluna de ação inclui as corridas. A penúltima coluna conta quantas das cinco corridas aparecem nos dez primeiros. O Recall@10 considera os 16 pins de nota positiva, inclusive sinais fracos.

| Método | nDCG@5 | Corridas no top 5 | Ação no top 5 | Corridas no top 10 | Recall@10 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Texto literal | 0,3263 | 1/5 | 1/5 | 2/5 | 37,5% |
| Texto expandido | 0,5841 | 3/5 | 3/5 | 3/5 | 43,75% |
| CLIP com o termo original | 0,1846 | 0/5 | 1/5 | 4/5 | 62,5% |
| CLIP com a descrição visual | 0,7808 | 3/5 | 5/5 | 5/5 | 56,25% |
| Híbrida | 0,7623 | 3/5 | 3/5 | 4/5 | 62,5% |

A descrição visual encontrou três referências no top 5 que a busca por termos expandidos sequer recuperou. Uma era corrida. Também recuperou o cartaz com corredores da pasta de design. Na fusão por posições, dois dos cinco lugares foram ocupados por referências fracas com o nome da marca. O ganho de Recall@10 da fusão inclui contexto esportivo. Para a hipótese específica de corrida, a descrição visual encontrou as cinco no top 10.

## Outras intenções e ausência de resultado

Os dois controles positivos usam categorias definidas na curadoria. “Cartaz” representa as oito peças de design gráfico, incluindo a arte óptica. “Produto” representa cinco naturezas-mortas, excluindo os dois editoriais de moda. “Submarino” não tem exemplo na coleção. A tabela mostra acertos entre os cinco primeiros ou ausência de resultados.

| Método | Cartaz | Produto | Submarino |
| --- | ---: | ---: | --- |
| Texto literal | Vazio | Vazio | Vazio |
| Texto expandido | 5/5 | Vazio | Vazio |
| CLIP com o termo original | 0/5 | 2/5 | 5 falsos positivos |
| CLIP com a descrição visual | 5/5 | 3/5 | 5 falsos positivos |
| Híbrida | 5/5 | 3/5 | 5 falsos positivos |

Descrições usadas antes de inspecionar as listas, em inglês como no controle esportivo.

- **Cartaz** — “graphic design poster with bold typography and a strong graphic layout”
- **Produto** — “editorial still life photograph of an object or a product in a staged setting, no people”
- **Submarino** — “an underwater photograph of a military submarine at sea”

O CLIP compara todas as imagens sem um limiar de semelhança mínima. A fusão herda esse comportamento. Trocar “cartaz” ou “produto” por uma frase em inglês altera idioma e detalhamento ao mesmo tempo. O teste não separa esses efeitos.

## Recuperação do próprio pin

Doze títulos únicos tinham pelo menos três termos úteis. Cada título serviu como consulta. A busca textual só pôde usar descrição e texto alternativo de todos os candidatos. O alvo era o pin daquele título.

| Método | nDCG@5 médio | Alvo no top 5 | Alvo no top 10 |
| --- | ---: | ---: | ---: |
| Texto literal | 0,8442 | 11/12 | 11/12 |
| Texto expandido | 0,8552 | 11/12 | 11/12 |
| CLIP com o título | 0,7624 | 12/12 | 12/12 |
| Híbrida | 0,8859 | 11/12 | 12/12 |

Em um único caso o título e a legenda de origem não compartilhavam termos. O CLIP recuperou o alvo em segundo lugar. A fusão só o encontrou entre o sexto e o décimo. Uma consulta isolada não permite estimar a frequência desse efeito.

A amostragem, incluindo busca das prévias, levou 6,257 s. A execução principal do modelo e dos rankings levou 2,85 s, sem a segunda conferência auxiliar. Com os vetores prontos, as 12 consultas por título levaram 9,10 ms na mediana e 25,12 ms no p95. Essas medidas locais excluem a interação OAuth e não estimam o tempo da jornada no estúdio.

## Decisão que este ensaio orienta

Vale comparar primeiro a intenção visual com o termo original e reservar espaço para referências sem correspondência textual. A fusão atual pode reintroduzir itens de marca menos relevantes. Antes de definir pesos ou um limiar de abstenção, testar outras interpretações da mesma marca, traduções equivalentes, novos acervos e pedidos sem resposta em amostra separada e com julgamento humano cego. A influência de uma referência escolhida na direção gerada exige o ensaio com o pin, sem ele e com uma troca.
