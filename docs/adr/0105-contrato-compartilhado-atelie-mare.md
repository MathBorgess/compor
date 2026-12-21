# ADR 0105 — Contrato compartilhado Ateliê Maré

Implementação local da SCRUM-87. O caso Ateliê Maré exige histórico do contrato com continuidade entre o estúdio e MCP remoto. A escolha local do [ADR 0098](0098-direcao-criativa-de-campanha.md) permanece para a direção legada; para o contrato compartilhado deste caso, a autoridade passa a ser do servidor. Não há alteração no ADR 0012, no manifesto de referências ou em recibos anteriores.

O comando de revisão exige versão esperada e `commandId`. A RPC `execute_campaign_direction` verifica a sessão atual e o projeto não excluído sob trava antes de qualquer leitura de conteúdo ou recibo. Cada revisão é imutável e também registra o recibo, em tabela fora de `piece_versions`. Um replay idêntico retorna a revisão original; a reutilização do ID com conteúdo diferente é conflito. Uma resposta incerta não dispara nova escrita: o comando `receipt` consulta o resultado sob a mesma autoridade.

O primeiro comando guarda revisão em rascunho ou aprovada, preservando marca, público da oficina e preço. Horário, data, local e vagas ficam omitidos; o contrato não admite a data da referência de hierarquia nem o corte do aro do contraexemplo. Esta decisão não liga SOUL ou geração, não redefine papéis do estúdio e não introduz exportação editável.

As leituras MCP de peças também passam a preservar os campos de carrossel já persistidos. A escrita MCP de versões mantém o seu contrato anterior.
