# Baseline offline de interação com a Agents API

```sh
node scripts/evals/agents-api/benchmark.mjs
npm --prefix packages/agents-api test
```

O replay chama os handlers reais do estúdio com armazenamento em memória, provedor falso e relógio virtual. Ele cobre texto com sessão nova e reutilizada em JSON, proposta de imagem sem execução, falha terminal sem reenvio e texto em streaming. Não precisa de credencial, não chama serviços externos e não gera imagens. O JSON inclui apenas métricas agregadas e as versões do modelo e da fixture.

- **Latência:** percentis pelo posto mais próximo, apenas para casos com medição disponível. Em streaming, o consumidor registra o TTFT ao ler o primeiro `text_delta` do handler; fora de streaming, o primeiro texto é o da resposta final e o TTFT é indisponível. Não mede a renderização em um navegador. Proposta de imagem e falha sem resposta textual têm primeiro texto indisponível. As durações de etapas podem se sobrepor.
- **Uso:** tokens conhecidos são o delta da sessão medido por tentativa. Um valor desconhecido não entra como zero.
- **Qualidade:** checagens binárias verificam as respostas e chamadas das fixtures; veto reprova o caso. O juiz sintético registra os digests da resposta esperada e da observada e se abstém de comparar preferências. Cobertura e abstenção de cada dimensão incluem avaliações sem nota; a média usa apenas notas disponíveis, incluindo zero explícito. O denominador da taxa de veto é o total de casos julgados.

A baseline mede orquestração sintética, não a velocidade do modelo nem a qualidade de respostas vivas. Os contratos v1 seguem o [desenho no Confluence](https://compor-mathai.atlassian.net/wiki/spaces/COMPOR/pages/22511695); o replay não ativa coleta de sinais ou persistência.

## Medição real (opt-in, fora de CI)

Com a chave fornecida ao processo pelo seu gerenciador de segredos como `OPENAI_API_KEY`:

```sh
COMPOR_AGENTS_LIVE_BENCHMARK=1 node scripts/evals/agents-api/benchmark.mjs --live
```

O modo real exige a flag, a variável de opt-in e a chave, e é bloqueado em CI. Ele pode gerar custos da Agents API, não usa Supabase e não chama a Images API. Executa, em ordem, uma sessão nova com streaming, um seguimento na mesma sessão, a mesma pergunta inicial em uma nova sessão via JSON/polling e uma proposta de imagem sem executar a ação. Uma falha ou ação inesperada é registrada sem interromper os casos independentes. Se não houver uma primeira resposta concluída, o seguimento é marcado como pulado, sem criar uma sessão substituta. Nenhuma solicitação é reenviada.

O JSON registra o transporte do provedor (inclusive JSON ou corpo vazio em `/events`), status HTTP, contagem e tempo até a primeira ocorrência de cada tipo SSE sanitizado, deltas, polls e latências do consumidor do handler. Não inclui chave, IDs, textos, propostas ou corpos HTTP. TTFT mede o primeiro delta entregue ao consumidor, não a geração do primeiro token no provedor ou a renderização no navegador. Tokens ausentes ficam como `null`; no caso da proposta, são os totais observados até a proposta na sessão nova. No comparativo, valores positivos indicam milissegundos economizados em relação ao polling; se não houver delta real, não há ganho calculado. Uma execução é uma comparação pontual, não uma estimativa de percentis. Em caso de falha, o comando retorna código diferente de zero.
