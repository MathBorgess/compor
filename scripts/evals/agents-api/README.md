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
