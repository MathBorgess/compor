# ADR 0106 — Artefato portátil de prototipagem

Matheus aprovou um SVG editável separado na SCRUM-87. Este ADR não substitui o [ADR 0012](0012-arte-integral-e-deliberacao-adaptativa.md): posts e carrosséis no editor vigente continuam arte integral, sem sobrepor texto na prévia ou exportação.

O workspace Ateliê Maré exporta uma prova plana PNG, o contrato Markdown e um SVG separado de prototipagem. O SVG usa texto nativo e mídia raster incorporada sem tipografia. Marca, oferta e preço permanecem explícitos. Não há links externos necessários para a mídia.

A reabertura no Compor reconhece apenas SVGs canônicos emitidos pelo próprio workspace: o servidor compara o arquivo com os modelos permitidos, nunca executa ou renderiza o arquivo enviado e gera de novo a arte alterando só o título. O SVG continua editável externamente, mas edições arbitrárias externas não são importadas. A edição portátil não altera a revisão do contrato; a edição no workspace passa pelo CAS e tem desfazer dedicado.

As provas deste caso usam material sintético, não evidenciam geração por provedor real. Edição/importação no Canva ou Figma não foi comprovada.
