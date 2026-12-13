# Etapa 1 — O board vermelho não é minha identidade

Fixture inteiramente sintética do [plano de qualidade do SOUL e seu desenho](https://compor-mathai.atlassian.net/wiki/spaces/COMPOR/pages/22511695). Não contém dados de usuários, não simula um conector web e não executa modelo. Os rótulos são gabaritos manuais definidos neste pacote antes de qualquer execução de modelo; a revisão dos rótulos por Matheus é condição para autorizar uma execução futura, não um fato já registrado.

| Split | Uso | Campanha / coleção própria |
| --- | --- | --- |
| `dev` | Iterar classificação e adaptadores | Vermelho / gradiente azul-roxo e fita em espiral |
| `calibration` | Calibrar decisões sem usar a reserva final | Laranja / gradiente verde-lima e arco pontilhado |
| `holdout` | Medição final, depois de congelar método e decisões | Magenta / gradiente azul-turquesa e moldura ondulada |

Cada split tem uma pessoa sintética, três coleções e famílias próprias e os quatro cenários. Oito pins equivalem a três famílias, das quais uma concentra seis quase duplicatas. Os dois trabalhos de encomenda têm somente descrição (sem SVG); paleta, tipografia e textura são `unobservable`. Campanha e encomenda são casos explícitos de **não aprender**. A coleção própria tem três peças independentes e duas regras de criador com escopos separados, sem inferir tipografia ou preferência do público. No último cenário o briefing em preto e branco prevalece, o rollback não recupera evidências revogadas, e as regras só podem permanecer vinculadas a uma declaração independente e válida. Na variante independente, a pessoa confirma também os valores a que “esse gradiente” e “a fita” se referem; o registro explícito desses valores não depende dos arquivos revogados nem equivale à aprovação do SOUL.

Os arquivos `*.inputs.json` guardam insumos (miniaturas SVG integralmente locais nos itens com pixels); `*.labels.json` guardam o gabarito e não devem entrar em extração, revisão, prompts ou escolha de parâmetros. No replay futuro, projetar somente o conteúdo autorizado, seu contexto legítimo e IDs opacos; título narrativo, nome do cenário, split e IDs de família anotados são controles do avaliador, não entradas de modelo. O CI lê todos só para validar o pacote, não para medir desempenho. O holdout é uma reserva metodológica, não um segredo; quem ajusta modelos, prompts ou rubrica não deve consultá-lo para tomar decisões. Use apenas `dev` para ajuste, `calibration` para calibração e o `holdout` para a comparação final.

`rubric.json` congela as unidades, numeradores, denominadores e vetos. Cada taxa é numerador ÷ denominador (N/A se denominador é zero); não-observável não recebe nota zero. `SHA256SUMS.json` congela os bytes de entradas, gabaritos e rubrica na v1. Qualquer revisão futura de dados ou rubrica deve criar uma nova versão com motivo explícito, sem atualizar silenciosamente os hashes da v1.

```sh
node --test scripts/quality/soul-quality-fixture.test.mjs
```

Esse teste também roda no `npm run quality:test` do CI existente, sem credenciais, rede, geração ou contas.
