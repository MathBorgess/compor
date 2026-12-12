---
status: proposed
---

# ADR 0090 — Referências e prototipação rápida

**Status: Proposta.**

## Contexto

A landing atual no repositório apresenta o Compor como gerador de posts de divulgação para quem lança cursos, mentorias e ebooks. O estúdio já oferece um compositor para reunir pedido, formato e referências no próprio post ([ADR 0089](0089-compositor-padrao-e-retomada-no-post.md)). O MCP remoto autenticado e o protótipo stdio já têm contratos distintos ([ADR 0017](0017-mcp-transportes-e-capacidades.md)); isso não comprova um connector de referências e prototipação disponível em Claude ou ChatGPT.

O [conceito de produto](../strategy/conceito-referencias-prototipacao.md) propõe testar um ponto de entrada diferente para designers e pessoas criativas: organizar o material que já têm e materializar uma direção que possam revisar. As páginas **1376258** e **7536652** do Confluence **não foram lidas por falta de integração**. O Jira também não foi consultado.

## Decisão proposta

- Fazer da coleção de referências (imagens, links, posts e materiais de marca) o ponto de partida para pedir e refinar protótipos. Reaproveitar o compositor, a revisão e o histórico do estúdio; não criar uma segunda jornada de edição. Começar pelo fluxo de post.
- Levar o mesmo trabalho a agentes externos via MCP. Avaliar a reutilização do transporte remoto existente, com operações para adicionar e listar referências e solicitar um protótipo no escopo autorizado da pessoa. Usar o mesmo vínculo de projeto, referências selecionadas, tentativa e versão do estúdio; não criar um repositório de materiais por cliente de chat. Claude e ChatGPT são clientes-alvo, não integrações entregues.
- Manter identidade e autorização por operação. Adicionar ou listar referências não autoriza geração. A solicitação de imagem requer intenção explícita, acesso ao projeto e seleção autorizada. Consultar um resultado incerto não dispara um novo pedido.
- Preservar a [ADR 0012](0012-arte-integral-e-deliberacao-adaptativa.md): na arte integral o texto faz parte da imagem, a legenda sai separada e correções visuais criam nova versão por geração ou edição da imagem. O resultado exige revisão da pessoa. Esta proposta não substitui a ADR 0012 nem os contratos atuais de composição de carrossel, credenciais ou publicação.

## Alternativas e consequências

Manter o foco exclusivo na divulgação de infoprodutos preservaria uma entrada estreita e clara, mas deixaria fora a hipótese de valor em organizar referências antes de compor. Competir como editor genérico de peças editáveis no chat ampliaria o escopo e exigiria rever a decisão de arte integral antes de prometer edição por camada. Um connector sem estúdio próprio reduziria a interface a construir, mas faria a revisão e a retomada dependerem do cliente externo.

A proposta reaproveita o fluxo de criação e permite testar duas entradas para o mesmo trabalho. Em contrapartida, organizar a coleção pode acrescentar esforço, e a integração externa aumenta o trabalho de autorização, consentimento e compatibilidade. “Rápida” é uma intenção de produto, não uma medição ou garantia. A escolha de provedores e a disponibilidade do connector não são decididas por este ADR.

## Verificação e portão

Depois de aprovado o conceito, usar um briefing real e materiais autorizados para observar se a pessoa consegue reunir, selecionar, gerar, explicar e retomar um protótipo sem refazer o contexto. Antes de anunciar integração, verificar descoberta e chamadas MCP com dados sintéticos e provedor fake, incluindo coleção vazia, acesso negado e tentativa de resultado incerto. Sem essas evidências, benefício e compatibilidade permanecem hipóteses.

**Frente 0: somente documentação.** Não há decisão vigente substituída nem autorização de implementação, deploy, publicação, migração ou chamada paga. As próximas frentes aguardam aprovação explícita de Matheus.
