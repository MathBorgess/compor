# ADR 0099 — Arte local de rascunhos v0 por lâmina

**Status:** implementação local

Em carrosséis e coleções v0 sem `carouselPlan`, a arte é gravada no IndexedDB apenas no endereço `base` com o `frameId` da lâmina. Isso substitui a gravação anterior da arte da lâmina 1 em dois endereços (`base` com e sem `frameId`), que fazia uma nova capa vazia herdar o PNG da capa movida. A posição pode mudar sem alterar a identidade da lâmina.

O endereço sem `frameId` continua válido para posts de imagem única e para rascunhos legados da [ADR 0080](0080-skills-criativas-copy-e-modos-de-post.md). No editor, na revisão e no salvamento de um rascunho multilâmina, a base sem chave só pode preencher a posição 1 se não for uma cópia idêntica da arte de uma lâmina identificada. Não há migração dos blobs legados.

Ao trocar para Post único ou Story, o estúdio move a arte identificada da capa atual para o endereço sem `frameId` antes de descartar a lista de lâminas. Essa regra não muda as prévias ou os recibos de carrosséis com plano, nem os vínculos canônicos de versões salvas.
