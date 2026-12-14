# ADR 0097 — Metadados para a cota local de imagens

**Status:** implementação local

O IndexedDB v7 substitui a leitura e validação de todos os blobs em cada gravação de imagem pela leitura do store `imageUsage`. Cada registro contém o store de origem, a chave, o escopo e o tamanho do blob. Os limites de 256 MiB e 500 arquivos compartilhados e os limites de referências por projeto não mudam.

O upgrade preenche o store a partir dos registros legados, sem regravá-los. Um registro legado inválido permanece intacto e bloqueia novas alocações até ser removido. A leitura de uma imagem e a cópia de um rascunho continuam validando os registros de origem e destino que consultam.

Gravações, substituições e exclusões atualizam os metadados e o blob na mesma transação. Isso serializa as alterações de cota entre abas e evita divergência se uma transação abortar. O cálculo ainda percorre os metadados, mas não materializa os blobs não envolvidos na gravação.
