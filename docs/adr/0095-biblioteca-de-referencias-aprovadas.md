# ADR 0095 — Fundação da biblioteca de referências aprovadas por conta

- Estado: implementação local, desativada por padrão
- Decisão: seguir com extensão e Pinterest Business; primeiro recorte sem integração externa.

O dono da conta e a versão da autorização delimitam a biblioteca. Uma conexão ativa, uma coleção aprovada e um item marcado não são equivalentes à seleção visual de um post. Uma conexão expirada/revogada, coleção revogada ou versão de autorização divergente torna suas referências inelegíveis para consultas novas. A migração 20261213000055 oferece leitura com o JWT da pessoa, RLS e chaves compostas; não oferece escrita autenticada diretamente nas tabelas.

Pinterest OAuth guarda só o ponteiro do pin e anotações estruturadas aprovadas, não título, tags, resumo, miniatura ou arquivo copiados do pin. O resolvedor injetável de domínio pode obter uma prévia efêmera; não há resolvedor real neste recorte. A busca SQL offline encontra snapshots por texto e pode listar ponteiros, mas não executa busca semântica nem pesquisa conteúdo privado no Pinterest. Captura por extensão ou MCP local pode registrar um snapshot com metadados selecionados; ingestão, armazenamento de imagens e acesso a páginas autenticadas não são implementados aqui.

`search_approved_references` no chat gerenciado usa o ator autenticado. Devolve metadados de consulta e identificadores que não servem de entrada visual. Não abre links, carrega imagens ou altera seleção, consentimento ou geração conforme o [ADR 0088](0088-pinterest-na-geracao-sem-confirmacao-separada.md), que permanece vigente. Sessões com esta ferramenta não são reutilizadas pelo servidor para evitar reaproveitar resultados antigos da ferramenta. Revogação não apaga conteúdo já entregue em uma conversa; semântica de retenção, eliminação e revalidação/rollback do SOUL ficam para a integração do piloto.

O adaptador de triagem do domínio monta evidências aprovadas para a [bancada SOUL](../design/profile-triage-soul-rsi.md), que retorna um candidato Markdown para revisão humana. Não persiste nem ativa o candidato automaticamente e não o injeta no agente. Sem chamadas reais, contas de fornecedores ou migração remota.
