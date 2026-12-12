---
status: proposed
---

# ADR 0091 — Fluxo MCP para referências e dicas de agentes

**Status: Proposta.**

## Contexto

O [PR #83 (ADR 0090, ainda não incorporado)](https://github.com/MathBorgess/compor/pull/83) registra o conceito aprovado: guardar, anotar e retomar referências antes de prototipar. Este ADR depende dessa direção de produto, não da disponibilidade do connector. Claude, ChatGPT e outros clientes são hipóteses a validar. O [desenho do fluxo](../strategy/fluxo-mcp-agentes-referencias.md) detalha os contratos candidatos e as PoCs.

## Decisão proposta

- Estender `/api/mcp` com autorização OAuth limitada a cliente, projeto e escopos revogáveis de referências e pedido de protótipo. Manter o OAuth atual experimental e desativado por padrão até validação. Não usar `/api/agent-mcp` nem stdio como interface do connector.
- Usar a mesma coleção para estúdio e connector, com entrada limitada de link/texto, proveniência e dicas separadas da seleção efetiva. O Compor pede dicas via sampling com revisão humana e guarda a resposta do modelo como hipótese, não como fato ou comando. Usar ferramentas simples quando a capacidade faltar.
- Pedir seleção e intenção via elicitation quando disponível. Confirmação do cliente não substitui a autorização autenticada no estúdio. Adicionar ou listar não autoriza geração; o compositor usa seleção confirmada, consentimento e tentativa no post de origem. Consultar resultado incerto não repete a execução.
- Limitar o recorte ao fluxo de agentes e ao contrato comum de entrada. Adaptadores de Pinterest, Behance e Muse, anexos e testes com modelos reais de imagem ficam fora desta PoC.

A decisão preserva o [ADR 0009](0009-mcp-capacidades-compor.md) sobre capacidades próprias, o [ADR 0011](0011-agents-api-e-mcp-remoto.md) como proposta histórica sem mudança de status, as fronteiras do [ADR 0017](0017-mcp-transportes-e-capacidades.md), a seleção com CAS e o consentimento separado do [ADR 0067](0067-autoridade-de-referencias-com-cas.md) e a arte integral e revisão humana do [ADR 0012](0012-arte-integral-e-deliberacao-adaptativa.md). Não substitui decisões vigentes.

## Alternativas e consequências

Criar outro servidor ou reutilizar a delegação interna separaria protocolos à custa de duplicar identidade e escopo ou ampliar indevidamente a credencial interna. Tornar sampling ou elicitation obrigatórios reduziria os clientes elegíveis; oferecer ferramentas simples permite avaliar a entrada antes de comprovar essas capacidades. Confirmar no estúdio acrescenta uma transição, mas mantém a validação de seleção, consentimento e credencial sob autoridade do Compor.

## Verificação e portão

Após aprovação de Matheus, testar com cliente, OAuth e provedor simulados, fixtures e duas contas em Supabase local isolado. Verificar descoberta, escopo e revogação, capacidades ausentes/recusadas, retomada no estúdio e consulta sem repetir tentativa; validar compatibilidade cliente a cliente antes de anunciá-la. Este ADR é documental e não autoriza PoC de código, deploy, migração remota ou chamadas pagas.
