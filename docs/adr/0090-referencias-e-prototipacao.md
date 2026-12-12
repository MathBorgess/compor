---
status: proposed
---

# ADR 0090 — Referências e prototipação rápida

**Status: Proposta.**

## Contexto

A landing atual no repositório apresenta o Compor como gerador de posts de divulgação para quem lança cursos, mentorias e ebooks. O estúdio já oferece um compositor para reunir pedido, formato e referências no próprio post ([ADR 0089](0089-compositor-padrao-e-retomada-no-post.md)). O MCP remoto autenticado e o protótipo stdio já têm contratos distintos ([ADR 0017](0017-mcp-transportes-e-capacidades.md)); isso não comprova um connector de referências e prototipação disponível em Claude ou ChatGPT.

O [Guia do produto (163842)](https://compor-mathai.atlassian.net/wiki/spaces/COMPOR/pages/163842) registra a direção de 12/12: guardar, anotar e retomar uma escolha na rotina de quem cria. O [conceito de produto](../strategy/conceito-referencias-prototipacao.md) aplica essa direção ao recorte inicial de designers e pessoas criativas, ainda como hipótese. A [SCRUM-85](https://compor-mathai.atlassian.net/browse/SCRUM-85) acompanha a captura e a retomada de referências; a [SCRUM-63](https://compor-mathai.atlassian.net/browse/SCRUM-63) pede que a página pública comunique a curadoria e só anuncie capacidades verificadas.

A [Arquitetura v0 (1376258)](https://compor-mathai.atlassian.net/wiki/spaces/COMPOR/pages/1376258) registra a transição para Agents API gerenciada, MCP remoto e Supabase com RLS. Sua descrição de camadas separadas, também presente como hipótese no [Mapa competitivo de 29/10 (7536652)](https://compor-mathai.atlassian.net/wiki/spaces/COMPOR/pages/7536652), não substitui a ADR 0012.

## Decisão proposta

- Fazer da coleção de referências (imagens, links, posts e materiais de marca) o ponto de partida. Preservar origem e motivo da escolha e testar se ela pode ser retomada e levada ao editor habitual sem depender de geração. Quando a pessoa pedir um protótipo no Compor, reaproveitar o compositor, a revisão e o histórico do estúdio, começando pelo fluxo de post.
- Tratar o connector externo como hipótese posterior, sem condicionar a curadoria à integração, conforme o [roadmap de validação](https://compor-mathai.atlassian.net/wiki/spaces/COMPOR/pages/4784129). Avaliar o transporte MCP remoto existente para adicionar e listar referências e solicitar um protótipo em nome da pessoa. Usar o mesmo vínculo de projeto, referências selecionadas, tentativa e versão do estúdio; não criar um repositório de materiais por cliente de chat. Claude e ChatGPT são clientes-alvo, não integrações entregues.
- Manter identidade e autorização por operação. Adicionar ou listar referências não autoriza geração. A solicitação de imagem requer intenção explícita, acesso ao projeto e seleção autorizada. Consultar um resultado incerto não dispara um novo pedido.
- Preservar a [ADR 0012](0012-arte-integral-e-deliberacao-adaptativa.md): na arte integral o texto faz parte da imagem, a legenda sai separada e correções visuais criam nova versão por geração ou edição da imagem. O resultado exige revisão da pessoa. Esta proposta não substitui a ADR 0012 nem os contratos atuais de composição de carrossel, credenciais ou publicação.

## Alternativas e consequências

Manter o foco exclusivo na divulgação de infoprodutos preservaria uma entrada estreita e clara, mas deixaria fora a hipótese de valor em organizar referências antes de compor. Competir como editor genérico de peças editáveis no chat ampliaria o escopo e exigiria rever a decisão de arte integral antes de prometer edição por camada. Um connector sem estúdio próprio reduziria a interface a construir, mas faria a revisão e a retomada dependerem do cliente externo.

A proposta reaproveita o fluxo de criação e permite avaliar a curadoria sem esperar pelo connector. Em contrapartida, organizar a coleção pode acrescentar esforço, e a integração externa aumenta o trabalho de autorização, consentimento e compatibilidade. “Rápida” é uma intenção de produto, não uma medição ou garantia. A escolha de provedores e a disponibilidade do connector não são decididas por este ADR.

## Verificação e portão

Matheus aprovou o conceito em **12/12/2026** e indicou o [Paper — Da referência à peça](https://app.paper.design/file/01M8VDD1FWAS41QV7TVRY60JAH/PbN/b6C9) como referência de design. A tela inicial comunica curadoria antes da execução e apresenta dois exemplos ilustrativos, Recorte e Dobra. O desenho orienta a Frente 1, sem provar capacidades nem alterar a ADR 0012.

Para validar o benefício, usar um briefing real e materiais autorizados para observar primeiro se a pessoa consegue colar ou anexar uma referência, explicar a escolha, sair e retomá-la no contexto do trabalho habitual. Avaliar separadamente se o protótipo ajuda a aplicar a direção. Antes de anunciar integração, verificar descoberta e chamadas MCP com dados sintéticos e provedor fake, incluindo coleção vazia, acesso negado e tentativa de resultado incerto. Sem essas evidências, benefício e compatibilidade permanecem hipóteses.

**Frente 0: somente documentação.** A aprovação do conceito não ratifica o desenho técnico em proposta. Este PR não substitui decisão vigente nem autoriza deploy, publicação, migração ou chamada paga. O merge fica com Matheus.
