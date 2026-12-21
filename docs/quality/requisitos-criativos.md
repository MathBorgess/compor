# Requisitos criativos de cada funcionalidade do Compor

Em 20/12/2026, Matheus definiu que cada funcionalidade deve contribuir para a curadoria e a prototipação rápida ou preservar esse percurso. A pessoa deve poder mostrar uma referência, comparar propostas e escolher o que manter ou mudar sem precisar descrever a imagem em palavras. O agente traduz essas escolhas no próximo pedido. A meta é oferecer mais variações úteis sem aumentar o custo.

## O que verificar no desenho e na revisão

Para cada linha, registre na especificação ou na revisão o efeito esperado, a evidência e o que ainda falta conferir. Se a mudança não afeta diretamente uma dimensão, explique qual comportamento existente precisa continuar funcionando. Uma melhoria de navegação, por exemplo, pode preservar a imagem escolhida sem chamar modelo algum.

| Dimensão | Critério observável |
| --- | --- |
| Coletânea de conhecimento | Indique quais exemplos, contraexemplos, pesquisas e decisões orientam a mudança, com origem, data e limites. Mostre onde uma lição mudou o comportamento esperado. Reaproveite a [curadoria de práticas criativas](../creative-skills-curation.md) e preserve a distinção entre fatos, gostos declarados e hipóteses do agente. |
| Harness do agente | Descreva como o agente recebe o contexto, monta o pedido, usa ferramentas, verifica a saída e retoma uma tentativa. Inclua um caso reproduzível de acerto e outro de falha. Transforme problemas observados em casos de regressão, seguindo o [contrato de feedback](../adr/0006-feedback-e-evolucao-do-harness.md). |
| Roteamento de modelos | Justifique a rota por tarefa, capacidade de usar as referências, fidelidade, tempo e custo total. Filtre primeiro por disponibilidade, permissões de envio e orçamento. Compare candidatas com o controle antes de habilitá-las. Uma falha ou um resultado incerto não autoriza trocar de provedor ou repetir a geração. |
| Prevenção de *AI slop* | O pedido deve indicar o detalhe específico da ideia, o foco e as restrições. Confira a arte no tamanho de uso. Trocar a oferta deixaria toda a ideia intacta? Aponte no resultado onde se perdeu uma característica, surgiu um defeito ou apareceu texto indevido. Aplique a [rubrica visual](pesquisa-ai-slop.md) respeitando a intenção estética. |
| Curadoria | Preserve origem, ordem e função de cada referência selecionada. Permita rever e desfazer escolhas. A seleção orienta o post atual. Aprovação da peça, autorização de envio externo e reutilização como preferência são decisões separadas. |
| Prototipação rápida | Verifique o percurso sem digitar um briefing. Na exploração, ofereça ideias distinguíveis. Na convergência, mantenha o que a pessoa fixou e varie a dimensão escolhida. Confira a proposta exata no rascunho e a preservação do trabalho anterior. |

## Como produzir evidência

1. **Reproduza o percurso** com entradas sintéticas. Por exemplo, escolha uma foto de uma oficina, preserve o gesto e varie a distância. Confira que as escolhas atualizam a síntese antes do pedido explícito. Inspecione os anexos e os prompts. Escolha uma proposta que terminou antes da última e verifique a origem ao reabrir o rascunho. Veja o [roteiro da SCRUM-88](scrum-88-escolhas-visuais.md).
2. **Isole a mudança** em ensaios autorizados. Para avaliar o prompt, mantenha o modelo. Para avaliar o modelo, mantenha o plano, os anexos e o formato. Examine os pixels sem identificar fornecedor ou preço e alterne a ordem de apresentação. Registre o parecer humano e as dúvidas por versão. A habilitação de modelos segue o [ADR 0107](../adr/0107-escolhas-visuais-e-avaliacao-de-imagens.md).
3. **Compare com a versão anterior** em tarefas equivalentes. Registre a amostra, os denominadores, falhas, desistências e dados desconhecidos. Use as [etapas de avaliação](../evals/pr61/README.md) para localizar onde o resultado mudou.

| Pergunta | Medição |
| --- | --- |
| Ficou mais rápido escolher? | Tempo do pedido à primeira proposta utilizável e da primeira seleção ao protótipo escolhido. Registre quantas rodadas e intervenções escritas foram necessárias e a proporção das jornadas iniciadas que chegaram à escolha sem digitação. |
| Houve mais opções úteis? | Propostas distintas e utilizáveis por lote, proporção dos atributos pedidos que foram preservados e defeitos por peça revisada. Separe exploração voluntária de correção. |
| O custo se manteve? | Custo conhecido de planejamento, geração, revisão e novas tentativas dividido pelos protótipos escolhidos. Sem escolhas, a razão fica indefinida. Informe o gasto total conhecido e os casos sem escolha ou sem custo conhecido. |

A revisão criativa de cada funcionalidade é manual. Os [gates automatizados](gates.md) cobrem partes do percurso técnico. Uma simulação confirma o comportamento testado. Qualidade dos pixels, preferência do criador e economia efetiva exigem evidências próprias.
