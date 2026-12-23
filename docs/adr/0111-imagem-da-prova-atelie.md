# ADR 0111 — Imagem por revisão do Ateliê Maré

**23/12/2026 · Implementação local.** Matheus pediu que o PNG e o SVG do Ateliê levassem a imagem gerada. Substituímos apenas a premissa de mídia sempre sintética dos ADRs [0106](0106-artefato-portatil-de-prototipagem.md) e [0110](0110-provas-por-versao-e-escolha-visual.md). Não muda a arte integral de posts e carrosséis, nem há transferência automática de escolhas da Exploração.

## Escolha e autoridade

Com imagens privadas habilitadas, a pessoa escolhe uma imagem sem texto na seção de provas. O Ateliê não gera imagens nem envia mídia a um provedor. A seleção é explícita porque o projeto pode conter várias imagens sem relação com esta campanha. O formulário mostra até seis resultados concluídos na página recente da Exploração. Cabe à pessoa verificar que a imagem não tem texto e respeita o aro.

A migração 20261223000000 estende a RPC existente. A ação de imagem exige sessão, projeto da conta, contrato aprovado, rota A ou B e uma exploração concluída da mesma conta e projeto. Cria revisão com `workspace.imageId` usando a mesma trava, versão esperada e recibo; nenhum aceite de peça é copiado. Título e desfazer mantêm a imagem. Só o formulário oferece essa ação na aplicação; MCP e JSON leem o vínculo. A RPC autenticada não comprova presença humana.

## Arquivos

A versão no link determina a mídia. O servidor lê o PNG privado com o token da sessão, sem URL pública ou cache de arte entre contas. Compõe a mesma mídia JPEG nas prévias, no PNG plano e no SVG com texto nativo. A imagem cabe inteira no quadro, inclusive no banner. O JPEG limitado a 400 kB deixa espaço para as fontes e o texto no limite de reabertura. A ausência de vínculo mantém a ilustração de exemplo. Falha ao obter uma imagem vinculada impede o download, sem substituição silenciosa.

O SVG inclui a mídia em `xlink:href` para o Inkscape 1.1. A versão no SVG é apenas uma pista para refazer a consulta autorizada no projeto. O Compor compara o arquivo ao modelo canônico reconstruído, sem executar o conteúdo, inclusive para originais anteriores que usavam `href`. A edição portátil mantém a mídia da revisão reaberta. Uma cópia salva em outro editor não é importada. A reabertura de prova com imagem gerada requer acesso à fonte original.
