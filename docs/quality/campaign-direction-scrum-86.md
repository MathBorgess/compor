# SCRUM-86 · evidência funcional de direção de campanha

Suíte bloqueante: `apps/web/test/campaign-direction-browser.test.mjs`, descoberta automaticamente por `npm run quality:browser` e pelo job Web do Quality gate. Usa o estúdio Next e IndexedDB do Chromium em loopback; injeta respostas sintéticas de sessão, catálogo, leitura de referências e transporte da Agents API. Não usa dados de clientes, chaves reais, login real, chamadas pagas ou migrações remotas.

| Caso | Asserção |
| --- | --- |
| Entrada → resumo → rascunho → revisão | Briefing, arquivo, links e notas aparecem no resumo; geração não inicia durante a conferência; falta de público gera uma pergunta e bloqueia a geração até ser preenchida. |
| Referência inacessível e substituição | O resumo marca “Não lido”; substituição foca o campo correto, preserva a nota e permite conferir a nova fonte. Se mantido, o link não dá origem a observação nem crédito no Markdown. |
| Falhas sem perda do trabalho | Indisponibilidade do provedor, sugestão de fundo vermelho com briefing “Sem vermelho” e abertura copiada do exemplo são recusadas; a interface mantém o resumo. As novas tentativas mantêm o mesmo ID e só o resultado válido acrescenta uma versão. |
| Aprovação, edição posterior e reabertura | Rascunho não tem exportação. Markdown e área de transferência são idênticos após a aprovação. Uma revisão posterior e sua recusa não mudam a exportação; reabrir restaura notas, as três versões e o mesmo Markdown. |
| Isolamento e autorização | Outro projeto abre vazio; não há gravação de SOUL, publicação ou tráfego externo. Contratos rejeitam origem/escopo indevidos, falta de sessão e links de loopback/metadata. |

As verificações de lint e tipos passaram. A execução focada do Chromium registrou seis testes aprovados: os dois de campanha, a verificação da rota Pages e os três cenários existentes de preparação por post e menu lateral (desktop, celular e referências globais). A suíte web completa registrou 867 testes: 866 aprovados, zero falhas e um benchmark de catálogo pulado.

O build de produção compilou e incluiu `/api/studio/campaign-direction`. A redução de código duplicado no fluxo e no IndexedDB, junto com o reaproveitamento da distribuição ESM do Next e o agrupamento de escopo CommonJS do Turbopack, reduziu o JavaScript emitido de 306.154 para 301.123 bytes gzip. O gate de performance ainda não passou: faltaram 1.123 bytes para o limite inalterado de 300.000 (a base sem a funcionalidade somou 299.981 bytes no mesmo ambiente). A auditoria Lighthouse não foi executada porque esse limite falhou.

Depois da redução, lint e tipos passaram novamente. O conjunto afetado (campanha, entradas Pages, preparação por post, URLs, consentimento/conflitos de referências e armazenamento) registrou 18 testes aprovados, sem falhas. Com o mesmo build de produção e serviços simulados, os dois testes do arquivo de campanha também passaram (`COMPOR_CAMPAIGN_PRODUCTION_TEST=1`, usando Chromium local).

Uma segunda rodada reaproveitou o transporte JSON da campanha e eliminou do cliente a declaração da ferramenta de busca de referências do agente, que o servidor continua usando. O gate mediu **300.920 bytes gzip**: 203 a menos que a rodada anterior, 920 acima do orçamento e 1.420 acima da meta de 299.500. Os dois testes focados passaram com o build final em `next start`, e os 104 testes de chat e ferramentas passaram no pacote instalado pelo app. O Lighthouse e a nova execução da suíte web completa ficaram pendentes com o orçamento acima do limite.

A suíte é evidência de comportamento da V1, não da qualidade da direção, do provedor ao vivo, de persistência entre dispositivos ou de integração com um Supabase local. O aceite cego é tratado separadamente.
