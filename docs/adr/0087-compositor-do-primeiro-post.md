# ADR 0087 — Compositor do primeiro post

Estado: implementação local em validação. Direção aprovada por Matheus em 02/12/2026 no protótipo do Compor.

## Jornada

Criar um projeto confirma com o catálogo um rascunho chamado **Post 1 · Abertura** e abre o compositor. O rascunho tem um ID estável desde a preparação, preservado se a confirmação precisar ser consultada de novo. A pessoa pode escrever o pedido, completar oferta e público, anexar imagens ou abrir o editor. **Sugerir contexto** reaproveita trechos explícitos de pedidos no formato “divulgar X para Y”. O botão **Gerar post** exige o pedido da pessoa e uma fonte de IA disponível. Criar projeto, abrir referências, selecionar imagens, editar contexto e recarregar não autorizam geração. Essa decisão substitui a entrada inicial em várias etapas dos ADRs 0044, 0058 e 0073. A preparação e as imagens v0 já registradas permanecem recuperáveis.

**+ Referências** abre um painel junto ao formulário no desktop e uma bandeja modal no mobile. A bandeja devolve o foco ao botão que a abriu. A pessoa escolhe upload, Pinterest ou propostas do Compor. A fonte Pinterest abre com até três resultados e permite expandir. Os arquivos anexados podem orientar a composição. A opção **Foto do produto** identifica um upload no pedido da arte, com orientação para preservar as características do produto. Quando o primeiro pedido confirma arte e legenda, o estúdio abre a revisão do mesmo post.

Durante um lote, uma candidata pode entrar no pedido assim que sua imagem foi confirmada. Essa escolha fica em memória até a pausa, quando o estúdio confirma a seleção pelos mesmos contratos dos demais materiais. A arte usa somente as referências confirmadas para aquele pedido. **Pausar propostas e gerar post** interrompe novos despachos e aguarda o recibo da intenção. Se a resposta for incerta, a consulta seguinte usa a mesma intenção. A admissão do pedido final continua sujeita às verificações de execução e prioridade do servidor. Continuam válidos os lotes e os intervalos do ADR 0086.

Quando falta permissão para usar o Pinterest na geração com autoridade de referências, a pessoa pode voltar ao painel para autorizar ou escolher **Retirar Pinterest e gerar**. A segunda ação altera explicitamente a seleção efetiva desse post antes da geração, preservando as referências compartilhadas dos demais posts. Esse comportamento usa o contrato vigente de igualdade entre a seleção efetiva e o manifesto enviado à geração.

## Camadas e verificação

- Os módulos `studio-*-client.ts` em `apps/web/lib` cuidam de transporte e validação de respostas. O controlador de jornada coordena a escrita do rascunho e as versões com os clientes.
- `studio-post-projection.ts` lê o estado sem importar mutações. `studio-post-context.ts` aplica mudanças. A separação elimina o ciclo de imports estáticos com `studio-state.ts`.
- `use-studio-navigation.ts` resolve a URL e a navegação local. O compositor e a bandeja cuidam da interface. Os hooks de geração e exploração coordenam intenções, escopo e recibos, e encaminham o pedido à conversa existente.
- O teste `scripts/quality/studio-imports.test.mjs` protege o grafo de imports estáticos de produção. Chromium com serviços simulados mede o comportamento de interface e transporte.

A medição local com Next 16.4.6 registrou 297.952 bytes gzip de JavaScript na base e 305.655 bytes com a integração inicial. O layout em uso, o CSS do compositor e a atualização progressiva do lote reduziram a integração para 302.469 bytes. Consolidar os imports de módulos já carregados pelo estúdio e servir as formas dos ícones em um SVG compartilhado levou o build a **299.575 bytes gzip**. A entrada sem sessão tem zero bytes de JavaScript inicial. A meta de cinco minutos depende de medição com geração real.
