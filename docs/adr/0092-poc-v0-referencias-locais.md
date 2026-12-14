# ADR 0092 — PoC v0 local de captura e curadoria de referências

**Status:** implementação experimental.

Matheus pediu consolidar as PoCs e disponibilizar uma ferramenta para conectar o agente e experimentar captura e curadoria. Os PRs #85 (Behance), #86 (Pinterest), #87 (Muse) e #88 (entrada MCP) já integram a base. O [guia da PoC v0](../poc-v0.md) descreve a instalação e as limitações.

**Decisão.** Oferecer um catálogo stdio restrito para experimentar o fluxo em processo local. A prévia usa adaptadores de leitura e dados não confiáveis; guardar uma referência é uma ação separada e não acessa a fonte. Origem e dicas ficam na coleção em memória; as dicas são hipóteses. O host delimita o board do Allume e mantém as credenciais fora do contrato MCP. Sem configuração, usam-se fixtures explícitas, nunca retornadas como se fossem dados reais. A prévia e a curadoria não autorizam envio para geração nem substituem decisão humana ([ADR 0012](0012-arte-integral-e-deliberacao-adaptativa.md)).

**Limites.** O catálogo local não é o connector remoto do produto proposto no [ADR 0091](0091-fluxo-mcp-agentes-referencias.md); não substitui essa proposta nem as decisões vigentes de escopo e autorização. Não altera app, banco, deploy, geração ou autenticação. O cliente SDK e fixtures testam o protocolo e o contrato local, não a disponibilidade dos fornecedores reais ou a compatibilidade de clientes comerciais.
