# Adaptador isolado da Images API

`createImageHandler` recebe um autenticador fornecido pelo servidor e trata requisição HTTP `POST` com `apiKey`, `prompt` e `authorizeGeneration: true`. A chave existe somente durante a requisição e fica fora de disco, banco e logs. Em sucesso, a resposta interna traz o PNG em base64 com `Cache-Control: no-store`. Aprovação e publicação são decisões externas ao adaptador. O prompt da operação orienta os textos dentro da arte.

Para arte final, a chamada usa `gpt-image-2.6-flare`, tamanho `1024x1280` ou `864x1536`, qualidade `auto`, formato PNG e uma imagem. O perfil de referências, escolhido no servidor para a exploração, mantém o mesmo modelo e usa `768x960` ou `720x1280`, qualidade `low` e complexidade `low`; ele não altera a arte final. A redução busca menor latência, que depende do provedor e deve ser medida em chamadas reais. A [prova sintética anterior](../../docs/spikes/2026-11-03-validacao-sintetica-openai.md) usou `gpt-image-2.5-flare` em qualidade `low` e recebeu uma imagem com assinatura PNG. Os limites são 3 MiB na requisição interna, 2 MiB para o total decodificado das imagens de entrada e 12 MiB na resposta JSON do provedor. O PNG retornado ocupa até 8 MiB, tem até 2048 pixels por eixo e contém uma imagem estática. O adaptador confere os blocos, seus CRCs e a descompressão limitada dos dados da imagem antes da revisão ou entrega. Contadores válidos de tokens e detalhes numéricos de texto e imagem são retornados. Valores ausentes ou inválidos ficam como `null` e o valor faturado tem sua própria fonte. [Especificação PNG](https://www.w3.org/TR/png-3/)

Falhas após envio, incluindo timeout, erro do provedor ou resposta inválida ou maior que o limite, retornam `generation_result_unknown`. A imagem pode ter sido gerada ou cobrada. Uma credencial explicitamente recusada retorna 401 ou 403. O adaptador realiza um envio por chamada.

A revisão opcional recebe o PNG validado e o prompt. Quando o servidor fornece `reviewCandidate`, só um parecer explícito `approve` com `findings: []` libera os bytes. Reprovação fundamentada retorna `422 image_quality_rejected`. Uma resposta incerta, inválida, atrasada ou interrompida retorna `503 image_quality_inconclusive`. Ambos incluem `retryAutomatically: false` e o uso conhecido da geração. O adaptador usa o juiz fornecido pelo servidor. O estúdio pode compor `createOpenAiImageCandidateReviewer` com credencial dedicada. Em modo obrigatório, o servidor revalida a autorização antes do envio e da liberação. [Contrato e condições de ativação](../../docs/adr/0075-revisao-de-candidatas-a-imagem.md)

Os testes usam serviços simulados e dispensam credenciais.

```sh
npm test
```

As rotas autenticadas do estúdio vinculam a operação ao usuário, ao projeto e à autorização antes de chamar o adaptador. Reservas, idempotência durável, armazenamento privado e recuperação pertencem aos chamadores. [Arquitetura do Compor](../../docs/architecture.md)

## Avaliação privada de modelos

O submódulo de servidor `@compor/images-api/evaluation` expõe `imageEvaluationSpec`, `validateImageEvaluationInput` e `evaluateImage`. O handler público e os perfis Flare continuam separados. O adaptador não procura chaves. O chamador autentica a pessoa, valida a propriedade e o consentimento, reserva a tentativa e seu orçamento e fornece a credencial exclusiva do provedor. A imagem e o uso retornam em memória para armazenamento privado. A presença de uma chave não habilita um modelo.

Cada operação solicita um PNG em 1K e recebe as referências como bytes em linha, na ordem aprovada. Os quatro perfis aceitam 4:5 e 9:16. Os limites locais são 2 MiB no total de referências, 2048 px por eixo, 3 MiB no corpo enviado e 12 MiB na resposta. O pré-voo examina contêiner e dimensões. A entrada JPEG requer validação prévia pelo fluxo de ingestão, pois o adaptador não decodifica os pixels JPEG. Os PNGs passam pelo validador completo antes de envio ou entrega.

| Perfil | Operador e modelo | Limites de referências |
| --- | --- | --- |
| `muse` | Meta, [Muse Image 2](https://openrouter.ai/api/v1/images/models/meta/muse-image-2/endpoints) | Até 10 |
| `flux` | Black Forest Labs, [FLUX 3.1 Image](https://openrouter.ai/api/v1/images/models/black-forest-labs/flux-3-1-image/endpoints) com `quality: low` | Até 10 com pelo menos 256 px por eixo |
| `seedream` | Seed, [Seedream 5.5](https://openrouter.ai/api/v1/images/models/bytedance-seed/seedream-5-5/endpoints) | Até 10, com cobrança por entrada |
| `gemini` | Google, [Nano Banana 3](https://aistudio.google.com/docs/models/gemini-nano-banana-3) direto | Até 10 de objetos e 4 de personagens. Acima de 4, informar `kind` em cada entrada |

O [OpenRouter Images](https://openrouter.ai/docs/guides/overview/multimodal/image-generation) recebe uma lista com um operador, sem fallback e com `data_collection: deny`. O adaptador verifica o operador informado na resposta, exige PNG em base64 e nunca busca URLs de saída. Como o gateway varia as dimensões concretas de 1K, adotamos para avaliação uma faixa de 0,5 a 2,1 megapixels e desvio relativo de até 2% na proporção. Preservamos os pixels recebidos.

A [Gemini API](https://aistudio.google.com/docs/image-generation) recebe a chamada direta em Interactions, revisão `2026-05-20`, com PNG opaco solicitado. Exigimos uma imagem final de 895×1120 em 4:5 ou 756×1344 em 9:16. [Desligar a persistência da interação](https://aistudio.google.com/docs/interactions-overview) e bloquear treinamento no gateway não garantem retenção zero.

Em falhas após o envio, o resultado fica desconhecido, salvo recusa de credencial em HTTP 401 ou 403. O adaptador não repete a chamada. Contadores e custo reportado pelo gateway podem ser nulos. A [contagem do Gemini](https://aistudio.google.com/docs/tokens) não informa aqui um valor faturado. O controle financeiro precisa acompanhar o perfil, as fontes e a tarifa aplicável antes de admitir qualquer envio. Os testes simulam o transporte e não comprovam acesso, qualidade visual, latência ou cobrança.
