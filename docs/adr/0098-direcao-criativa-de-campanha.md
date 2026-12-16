---
status: implementação em validação
---

# Direção criativa de campanha

A [SCRUM-86](https://compor-mathai.atlassian.net/browse/SCRUM-86) acrescenta um documento de trabalho no projeto: briefing, 3–5 referências anotadas e exemplo de entrega autorizado → resumo → rascunho editável → revisão, recusa ou aprovação explícita → Markdown copiável. Não substitui a deliberação por critério do [ADR 0012](0012-arte-integral-e-deliberacao-adaptativa.md), nem aprova um post, publica, ou promove preferências ao SOUL.

O IndexedDB guarda a direção por conta e projeto numa store própria. O histórico conserva rascunhos, revisões, recusas e aprovações. Cada versão tem suas fontes e notas congeladas; o Markdown lê apenas a última versão escolhida por aprovação explícita. Alterar entradas ou salvar uma revisão não altera essa exportação. A retomada é no mesmo navegador, sem sincronização com o Supabase.

Conferir o resumo lê links HTTPS públicos sem login, redirecionamentos ou execução de scripts; a V1 aceita texto e PNG/JPEG, não painéis autenticados nem páginas que dependem de JavaScript. Arquivos locais aceitam PNG, JPEG, TXT e Markdown de até 256 KB. Links inacessíveis aparecem como não lidos e podem ser substituídos; seu conteúdo e suas notas não são enviados ao gerador nem aparecem como fontes na direção. A pergunta sobre público só aparece quando ele não está informado.

O pedido explícito de geração usa a credencial escolhida para o projeto, depois de origem, identidade e propriedade verificadas. O adaptador da Agents API não usa ferramentas e mantém separadas as entradas e as instruções. O resultado é validado para estrutura, IDs das fontes lidas, conflitos de cor reconhecidos no briefing e sinais de cópia do exemplo. Essas verificações são guardas determinísticas limitadas, não uma avaliação semântica geral. A tentativa fica no projeto: falha não cria versão e o reenvio explícito mantém o ID local. Isso não promete deduplicação de custo no provedor após um resultado de rede desconhecido.

As evidências funcionais offline estão no [registro da SCRUM-86](../quality/campaign-direction-scrum-86.md). A avaliação cega e a validação com pessoas são evidências separadas.
