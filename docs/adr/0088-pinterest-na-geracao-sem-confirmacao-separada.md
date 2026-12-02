# 0088 — Pinterest na geração sem confirmação separada

- Data: 02/12/2026
- Estado: implementação local
- Decisão: solicitação de Matheus no chat de trabalho do Compor

A busca e as prévias do Pinterest ficam sempre disponíveis no seletor do estúdio para a conta autenticada. A interface web e mobile remove os avisos de permissão, os botões de conceder ou retirar a permissão da sessão e a alternativa **Retirar Pinterest e gerar**. A pessoa escolhe e retira cada pin na seleção do post.

Um pedido explícito de arte, conversa ou propostas com pins escolhidos confirma automaticamente a autorização da sessão no servidor e reaproveita a capacidade já confirmada nesta página. Uma geração nova após recarregar pode obter nova capacidade. Abrir o painel, buscar, visualizar prévias ou selecionar uma imagem não cria uma autorização de geração. Só imagens da seleção efetiva entram no manifesto. A geração depende da confirmação do servidor, da propriedade do projeto e da correspondência do snapshot com a seleção. A capacidade fica em memória e o escopo de conta continua sendo invalidado ao sair ou trocar de conta.

No chat, o estado `consent_required` sinaliza que o agente propôs a ação de imagem. O estúdio verifica o snapshot e os vínculos e continua o pedido autorizado. O navegador grava a marca de envio imediatamente antes da requisição, depois de validar a autoridade. Se essa preparação falhar, a consulta pode recuperar a mesma proposta sem marcar um envio inexistente. Um envio com resultado incerto continua protegido contra repetição.

A retomada de uma tentativa continua vinculada ao snapshot e à capacidade originais. Se o snapshot exigir uma capacidade que se perdeu na recarga, continuam disponíveis a consulta e o encerramento da tentativa. Um pedido novo tem seu próprio identificador.

Este registro substitui o aviso de busca e prévias do [ADR 0085](0085-busca-externa-com-aviso.md), a exigência de confirmação separada e seu controle no seletor no [ADR 0067](0067-autoridade-de-referencias-com-cas.md) e a alternativa do primeiro pedido no [ADR 0087](0087-compositor-do-primeiro-post.md). Os contratos de sessão, seleção, snapshot e revogação do servidor permanecem válidos.
