# ADR 0096 — Onboarding de fontes e rascunho inicial do SOUL

- Estado: fluxo validado offline, desativado por padrão.

Após autenticar, o site pode orientar a conexão e a seleção de referências por conta sem bloquear a entrada no estúdio. O MCP remoto informa o mesmo próximo passo e direciona ao navegador para autorizar fontes; o MCP stdio encaminha ao servidor remoto somente quando o host fornece origem e credencial da conta. O login não autoriza acesso a Pinterest ou Behance.

Uma conexão só é registrada pelo servidor após confirmação do conector. O cliente não tem a permissão de gravar uma concessão nem de afirmar que ela já existe. Este recorte permite testar conectores via adaptadores; não implementa OAuth Business real ou pareamento da extensão. Sem um adaptador configurado a conexão é indisponível, não simulada. A migração 00056 acrescenta operações específicas; preserva as regras de armazenamento, RLS e consulta da ADR 0095.

Ao solicitar o primeiro SOUL, o servidor usa atributos de referências aprovadas com concessão válida de leitura e análise de metadados. O modo de bootstrap determinístico cria hipóteses para revisão humana, sem executar ou declarar aprovação de avaliador. A gravação verifica novamente as evidências e não ativa o SOUL. Isto estende a ADR 0095 com persistência de rascunho e não altera a autoridade de geração da ADR 0088.
