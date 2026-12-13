# Triagem de perfil e RSI de gosto — bancada offline

Recorte implementado do [desenho no Confluence](https://compor-mathai.atlassian.net/wiki/spaces/COMPOR/pages/22511695), para revisão antes do piloto. Não substitui nenhuma decisão. Não há conector novo, geração, alteração de prompt, gravação, endpoint nem interface no estúdio. A leitura atual de sinais do perfil permanece conforme o [ADR 0058](../adr/0058-referencias-focadas-e-aprendizados-do-perfil.md).

## Contratos e fluxo

1. [`triageProfile`](../../apps/web/lib/taste-triage.ts) recebe um `TriageInput` com `TriageJob`, grant atual e metadados já normalizados de uma conexão. A conexão, conta, versão do grant, coleção e escopos `read` + `analyze_metadata` precisam coincidir; escopo de geração ou análise de pixels não dá permissão para esta operação. Deduplica ID e SHA-256 na conexão e alterna coleções até o limite, ordenando por seleção explícita, contraexemplo, salvo, recência e ID. `TriageOutput` registra cobertura, exclusões e `TasteDescriptor` com evidência e polaridade. Confiança de metadados é uma heurística baixa e não calibrada, não uma métrica medida. `eligible` cobre apenas o lote fornecido; sem acesso fica desconhecido. Não há clustering, pixels ou paginação executada aqui. Base `curated` não é evidência pessoal; `agent_import` é fonte adicional normalizada e exige o mesmo grant. `allume` representa Muse via ponte autorizada, não conexão pronta para o web.
2. [`createEmptySoul` / `runTasteRsiStep`](../../apps/web/lib/taste-rsi.ts) usam [schemas e tipos](../../apps/web/lib/taste-rsi-contract.ts) `SoulRecord`, `SoulDocument`, `Claim` e `SoulPatchProposal`. A versão tem ordinal, pai e SHA-256 do Markdown; o texto lista IDs de evidência, estado, escopo, confiança, motivo e mudanças. O patch contém o delta tipado e o resultado mantém a base para comparação. Aceitar, rejeitar e editar são sinais explícitos, com supersessão vinculada à geração; sinal de contexto específico não fundamenta alegação geral. O adaptador de propostas não recebe holdout e não pode confirmar nem alterar alegação confirmada. Um perfil vazio pode formar uma hipótese inicial a partir de referências autorizadas, sem inventar feedback.
3. O `TasteRsiProvider` tem duas operações injetadas: `propose` e `judge`. A primeira retorna no máximo um patch com até cinco mudanças; o runner resolve cada evidência contra a triagem atual e os sinais mais recentes. A segunda recebe `EvalCase` congelado e o par de claims por digest, sem rótulo de braço, histórico ou conta, em ambas as ordens. A resposta `JudgeResult` é vinculada ao caso, artefatos e mesma versão de juiz/rubrica. Sobreposição com a reserva por ID de referência ou digest disponível falha antes de chamar o provedor; separação adicional por pessoa, board, tempo e família semântica pertence ao preparo do conjunto. A bancada avalia claims, não imagens geradas.
4. `RsiStepOutput` mantém a versão ativa. Só solicita revisão humana quando melhora a aderência e vence o pareado, com notas para todas as comparações e sem veto. Empate, abstenção, regressão ou veto retêm a candidata e o resultado por caso para depuração, sem ativá-la. O usuário tem a palavra final ([ADR 0012](../adr/0012-arte-integral-e-deliberacao-adaptativa.md)); fatos e texto literal na arte têm veto próprio, não viram gosto nem sobreposição corretiva.

A chamada é de domínio, para um adaptador interno confiável. O adaptador deve obter identidade, snapshots de grants, itens e feedback de fontes autorizadas, não do navegador/modelo. Antes de uma integração real: aplicar RLS e revalidar autorização no I/O, envio ao modelo e aprovação/rollback com compare-and-swap, com fluxos de revogação/exclusão, snapshot de evidências autorizadas e revisão humana. Aqui, se uma evidência da versão ativa deixa de estar no recorte autorizado, o replay para antes de chamar o provedor. Markdown e detalhes do patch são privados; não são instruções nem telemetria. As fixtures não têm chaves, contas reais, URLs privadas ou bytes de imagem.

## Métricas computáveis (sem baseline nem meta)

| Nome no desenho | Regra nesta bancada |
| --- | --- |
| Aderência às referências | Média de notas 0–2 ÷ 2 por braço em comparações com `reference_adherence_A` e `reference_adherence_B` ancoradas em IDs autorizados do caso. Ausência de nota/evidência e abstenção ficam fora da média; cobertura, abstenções e vetos são reportados. |
| Preferência de gosto | (Vitórias da candidata + 0,5 × empates) ÷ comparações avaliadas nas duas ordens; N/A quando nenhuma é avaliável. A comparação de bancada exige melhora estrita de aderência e preferência superior ao controle (mais de metade dos pontos); isso não é limiar validado para piloto. |
| Sucesso da tarefa / aceite de primeira | `measureTasteInteractions` calcula pedidos maduros com aceite / pedidos maduros; e primeiro artefato exibido aceito sem edição ou regeneração anterior / pedidos maduros com arte exibida (também sobre todos os maduros). Não aplica a lotes simultâneos. |
| Aceite, rejeição, edição e regeneração | Última decisão explícita por artefato exibido, usando todos os exibidos no denominador e indicando os sem decisão. Edição substantiva e regeneração solicitada são taxas por tarefa com arte exibida; o esforço de correção é a média de campos distintos alterados por evento, somados por tarefa editada. |
| Turnos até arte aceita | Inclui o pedido inicial; mediana e p90 pelo posto mais próximo (`ceil(p × n)`) até o primeiro aceite dos pedidos maduros aceitos, com quantidade censurada. Poll, retry técnico e espera não são turnos. |

O [medidor](../../apps/web/lib/taste-interaction-metrics.ts) consome uma projeção de eventos intencionais, em ordem por tarefa, já deduplicados e recortados na janela de atribuição fixada por quem avalia; não coleta eventos. Não interpreta silêncio como rejeição. Desconhecido não vira zero. Segmentação, IC, calibração humana, abandono, clarificação, qualidade visual real, latência e custo ficam no desenho para o piloto; replays sintéticos não estimam resultados reais.

```sh
npm ci --ignore-scripts --prefix apps/web
cd apps/web
node --import tsx --test test/taste-rsi.test.mjs
```

O teste usa apenas fixtures e provedor fake e também entra na suíte web existente.
