# Ensaio de desenvolvimento com a consulta “Nike”

**Hipótese registrada antes da medição.** Para a intenção de transmitir aceleração atlética, o CLIP com a descrição visual fixa de [evaluate.py](evaluate.py) deve superar a busca literal e o CLIP com “Nike” em nDCG@5. A busca literal pode favorecer o nome da marca mesmo que falte movimento. A hipótese compara listas para um pedido hipotético. Uma pessoa pode preferir outra leitura da marca.

## Gabarito fixado antes da execução

Os números identificam os desenhos sintéticos em [sports_control.py](sports_control.py). A nota vem da intenção de cada desenho e fica fora dos dados enviados ao avaliador.

| Nota | Critério | Candidatos |
| --- | --- | --- |
| 3 | Corrida em aceleração | 1 corredor ao sol, 3 corredor com rastros, 8 dupla na pista, 13 corredor e faixas diagonais |
| 2 | Outro indício forte de ação esportiva | 6 tênis com rastros, 10 ciclista, 12 salto sobre barreira |
| 1 | Apenas contexto esportivo ou sensação de velocidade | 5 linhas de velocidade, 9 pista vazia, 14 tênis em repouso |
| 0 | Distrator estático | 0 cartaz com “Nike”, 2 caneca, 4 relógio, 7 formas geométricas, 11 listras verticais, 15 vaso |

A métrica principal é nDCG@5 com as notas acima. Recall@10 usa os dez candidatos de nota positiva. O recorte sem termos em comum mede quantos dos sete positivos sem correspondência com o vocabulário expandido entraram entre os cinco primeiros da lista completa. Duplicação conta repetições do mesmo item ou PNG e, separadamente, repetições do mesmo tema entre os cinco. Falsa abstenção significa lista vazia apesar de haver positivos. Uma lista que traz apenas distratores também falha, por outro motivo.

## Resultado em 23/12/2026

| Busca | Primeiros itens, em ordem | nDCG@5 | Recall@10 | Sem termos entre 5 |
| --- | --- | ---: | ---: | ---: |
| Literal | 0 | 0,0000 | 0% | 0/7 |
| Texto expandido | 3, 12, 0, 4, 9 | 0,4861 | 30% | 0/7 |
| CLIP com “Nike” | 0, 14, 6, 15, 11 | 0,1116 | 70% | 2/7 |
| CLIP com descrição visual | 9, 8, 12, 7, 3 | 0,5041 | 80% | 1/7 |
| Híbrida | 12, 9, 3, 4, 0 | 0,3735 | 60% | 0/7 |

A hipótese se sustentou neste caso. O CLIP com descrição visual trouxe a dupla de corredores sem termos comuns em segundo lugar, mas pôs a pista vazia em primeiro e incluiu formas geométricas em quarto. A fusão com texto retirou a dupla dos cinco primeiros e recolocou o cartaz. A pequena vantagem sobre o texto expandido é inconclusiva com um único pedido.

Todas as listas retornaram ao menos um item, sem duplicatas exatas. O CLIP com “Nike” repetiu o tema tênis e o CLIP com a descrição repetiu corrida. O [controle negativo](CONTROL.md) mostra o risco de sugerir algo quando nenhum item atende ao pedido.

Para reproduzir, use o mesmo ambiente do [controle sintético](CONTROL.md) e execute `python -B sports_control.py "$MODEL_DIRECTORY"`. Em uma execução local em CPU arm64 com CLIP ViT-B/32 int8 `6b7c5237`, a carga levou 1,652 s e o lote de 16 imagens com as duas consultas visuais e os cinco rankings levou 9,426 s. O tempo exclui o desenho em memória. Não estima latência no estúdio. As imagens e notas vieram do mesmo autor, sem ajustes após a medição, sem Pins reais ou avaliação humana independente.
