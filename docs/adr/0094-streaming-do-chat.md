---
status: implemented locally
---

# Streaming do chat

O Estúdio solicita SSE para um envio de mensagem a `POST /api/studio/chat`. A rota também aceita `stream: true` em um envio. Clientes sem opt-in, seleção automática de referências, `poll` e `inspect_pending` continuam em JSON. Erros de autorização ou admissão anteriores ao início do stream também permanecem em JSON. Isso substitui apenas a entrega inicial exclusivamente por consulta.

Um evento `TurnEvent` v1 carrega o ID do pedido e uma sequência contígua iniciada em 1. A criação no provedor solicita streaming; o reuso negocia SSE no envio ao endpoint de eventos sem mudar o corpo ou repetir o POST. Se o provedor responder JSON, a tentativa mantém a mesma recuperação. Assim que a sessão é conhecida, o servidor grava seus vínculos antes de encaminhar texto. Deltas aparecem como texto provisório, não entram no histórico e não autorizam ações. A resposta `state` usa a consulta e a validação do turno já existentes, inclusive para propostas de imagem.

Se o fluxo for interrompido depois do vínculo, a interface pode consultar a mesma tentativa. Desconexão, sequência inválida ou estado não validado não autorizam novo envio. O benchmark mede a chegada do primeiro delta com fixtures, sem rede nem credenciais reais; não prova latência do provedor ou do ambiente publicado.
