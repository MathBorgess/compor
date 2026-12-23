# Controle sintético da recuperação de imagens

Em 23/12/2026, o CLIP local encontrou a imagem exata entre as cinco primeiras em **11 de 24** consultas em português e **24 de 24** em inglês. A combinação de texto e imagem elevou o acerto em português para **16 de 24**. Os dados são inteiramente sintéticos. Esta execução não mede a relevância dos Pins de uma conta, o gosto da pessoa ou a influência da seleção na direção criativa.

## Reprodução offline

Com o ambiente de [requirements.txt](requirements.txt) ativo e os pesos locais já preparados, execute na pasta deste arquivo, indicando o diretório dos pesos em `MODEL_DIRECTORY`.

```sh
python -B -m unittest -v test_retrieval
python -B control.py "$MODEL_DIRECTORY"
```

A execução usou macOS arm64, Python 3.12.1, ONNX Runtime 1.22.1 em CPU e CLIP ViT-B/32 quantizado na revisão `6b7c5237`. O carregador [confere os hashes](clip_local.py). Os sete testes de unidade e de contrato rodam à parte da inferência. A segunda linha executa o modelo real e imprime os agregados. A ordem exata pode variar entre plataformas.

## O que a prova mede

[control.py](control.py) combina seis cores com quatro formas em fundo branco. Cada consulta descreve um único desenho. Por exemplo, “círculo em vermelho sobre fundo branco” e “a red circle on a white background” apontam para os mesmos pixels. O gabarito vem da combinação que originou cada desenho, independente dos resultados. A execução usa [o mesmo avaliador da amostra real](evaluate.py) e mantém em memória apenas os dados deste teste.

O avaliador exclui todos os títulos da busca textual ao recuperar o item de origem. As legendas contêm apenas a cor, em inglês para três cores e em português para as demais. Isso dá quatro candidatos empatados em 12 consultas por idioma, com desempate pela ordem de entrada. As outras 12 não têm termos em comum com a legenda do alvo. A troca de idioma muda quais cores entram nesse recorte. O vocabulário de expansão não inclui as formas ou cores, portanto o controle expandido coincide com o literal aqui. Um teste separado verifica a expansão de “Nike”.

O CLIP recebe só a consulta e os pixels. Não houve empates exatos nos escores visuais. A busca híbrida combina as posições da expansão e do CLIP por soma recíproca com constante 10. Os empates do texto podem deslocar um alvo que o CLIP já colocou em primeiro lugar.

| Idioma | Método | nDCG@5 | Acertos entre 5 | Recall@10 | Acertos entre 5 sem termos comuns |
| --- | --- | ---: | ---: | ---: | ---: |
| Português | Literal e expandido | 0,3202 | 12/24 | 50,0% | 0/12 |
| Português | CLIP | 0,3004 | 11/24 | 66,7% | 4/12 |
| Português | Híbrido | 0,5231 | 16/24 | 75,0% | 4/12 |
| Inglês | Literal e expandido | 0,3202 | 12/24 | 50,0% | 0/12 |
| Inglês | CLIP | 1,0000 | 24/24 | 100% | 12/12 |
| Inglês | Híbrido | 0,9692 | 24/24 | 100% | 12/12 |

Com um alvo por consulta, nDCG@5 recompensa acertos nas primeiras posições e Recall@10 conta a fração de consultas que recuperam o alvo até a décima posição. Para referência, cinco itens aleatórios sem reposição acertariam em média 5/24. As consultas usam formas e frases repetidas. A diferença entre idiomas justifica testar descrições visuais equivalentes nos dois idiomas com referências reais, antes de escolher uma estratégia.

## Controle sem correspondência

Nenhum desenho representa a marca Nike ou uma campanha esportiva. A busca literal e a expansão se abstiveram. O CLIP, tanto com “Nike” quanto com a descrição visual em inglês, e a busca híbrida devolveram resultados. **A posição no ranking não garante relevância.** O avaliador ainda precisa de exemplos negativos e positivos independentes para calibrar quando não sugerir nada. Este único caso negativo serve para revelar o problema e não permite definir o limiar.
