# ADR 0110 — Provas por versão e continuidade da escolha visual

**21/12/2026 · Implementação local.** Matheus pediu a integração da SCRUM-87, SCRUM-88 e SCRUM-89 no [PR 182](https://github.com/MathBorgess/compor/pull/182), mantendo os commits existentes. O contrato do Ateliê e a exploração visual continuam com finalidades diferentes.

## Revisão do Ateliê Maré

A [SCRUM-87](https://compor-mathai.atlassian.net/browse/SCRUM-87) exige distinguir o aceite do contrato da aprovação humana de cada variante. Complementamos o [ADR 0105](0105-contrato-compartilhado-atelie-mare.md) e substituímos a resolução da prova corrente no momento do download do [ADR 0106](0106-artefato-portatil-de-prototipagem.md).

- Uma revisão aprovada com rota A ou B permite inspecionar e levar protótipos. Cada cartaz e o banner começam pendentes. A pessoa pode aprovar cada um no estúdio. A aprovação vale apenas para o projeto, a conta, a versão e a peça. Mudar o título, desfazer ou retomar uma rota cria uma nova revisão sem aceites herdados. Publicação permanece separada.
- A migração `20261220205234` conserva o histórico imutável e os recibos. A RPC confere a sessão e a propriedade do projeto sob a mesma trava das revisões. `approve_variant` exige a versão atual com rota aprovada e é idempotente pela chave da tabela de aceites. Não cria outra revisão. O formulário exige origem e sessão. A ferramenta MCP e a rota JSON podem ler `approvals` e `proof` e rejeitam o comando de aceite. A RPC usa o mesmo papel autenticado da conta e não atesta presença humana.
- A página monta os controles da revisão mais recente do histórico. O limite de 30 itens é só de exibição. Em rascunho, `proof` sem versão obtém a última A ou B aprovada. A escolha C suspende as provas na tela inclusive ao reabrir o contrato. Uma URL emitida antes disso continua consultando a revisão histórica no projeto autorizado.
- Prévia, PNG, SVG e Markdown levam a versão da prova. Ausência, duplicidade, versão inválida ou sem prova impedem exportar. A prévia usa o SVG canônico com mídia sintética e tipografia incorporadas. A rasterização local da linha da marca pode adiantar a primeira exportação PNG. O arquivo exportado permanece disponível em outro processo, sem depender desse preparo. O teste de reabertura só reconhece o catálogo permitido.
- Após perda de resposta, o estúdio mantém o texto e oferece consulta. Para uma revisão, procura o recibo do comando. Para uma peça, consulta os aceites da versão original. Para o SOUL, distingue o rascunho do conteúdo salvo neste navegador. Nenhum desses caminhos reenvia a escrita automaticamente.

## Continuidade da exploração

A escolha de Matheus por [D03 no ensaio de distância](../quality/scrum-89-distancia.md) resolve a pendência de direção do [ADR 0109](0109-exploracao-por-texto-e-roteamento.md). Ao preservar uma composição e variar outro aspecto, o planejador descreve a escala do assunto e a relação entre planos quando compatíveis com a mudança. A escolha continua vinculada ao post. Não há estilo global D03, anexo gerado ou transferência de escolhas para o caso sintético do Ateliê.

O estúdio mantém Flare como executor. A avaliação humana por tarefa continua necessária antes de ativar outro modelo. O [registro de integração](../quality/scrum-89-integracao.md) distingue a validação técnica local dos ensaios privados e das etapas que dependem de produção.
