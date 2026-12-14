# Executor offline · SCRUM-86

Execute na raiz com Node 24. Este executor não chama agentes, URLs, serviços ou APIs. Os arquivos de produção, fichas e resoluções são importados; o executor não confirma a independência das sessões ou a identidade de quem assinou. Siga o [protocolo congelado](../../../docs/evals/creative-direction-blind-v1/protocol.md).

```sh
CLI=scripts/evals/creative-direction-blind/cli.mjs
node "$CLI" preparar piloto producoes.json semente.txt rodada
node "$CLI" adjudicar rodada ficha-1.json ficha-2.json revisao
node "$CLI" abrir rodada ficha-1.json ficha-2.json resolucoes.json resultado
```

Escolha uma semente aleatória e privada de 32 bytes para `semente.txt` (64 dígitos hexadecimais minúsculos). Use caminhos de saída novos e não publique os diretórios de trabalho. Envie apenas `rodada/avaliador-1/` à primeira sessão e `rodada/avaliador-2/` à segunda. Cada diretório contém o pacote e a ficha em branco. Complete todas as fichas preservando IDs e hashes fornecidos. Valores de `critical` são listas de objetos `{type, evidence, reason}` com tipos da rubrica.

Depois que ambas as fichas forem entregues, dê ao humano apenas os arquivos gerados em `revisao/`. O revisor preenche o nome, as duas avaliações e a razão da resolução de cada dupla exigida. O comando `abrir` só aceita `-` no lugar das resoluções se não houver nenhuma dupla para adjudicar. O relatório final é JSON detalhado e Markdown resumido. O mapa com braços, revisões e metadados tem selo SHA-256, mas **não é criptografado**: não o abra ou distribua antes da adjudicação.

## Entrada de produção

Forneça um array JSON de 24 registros para o conjunto escolhido. Exemplo de um registro:

```json
{
  "caseId": "piloto-01",
  "arm": "A",
  "run": 1,
  "metadata": {
    "model": "modelo-declarado",
    "effort": "effort-declarado",
    "budget": "orçamento declarado",
    "revision": "revisão do produtor",
    "elapsedMs": 0
  },
  "output": {
    "markdown": "## Conceito\nConteúdo da direção, sem cabeçalhos de execução.",
    "sources": [
      {"name": "Cartaz de retalhos", "note": "Nota de origem", "url": null}
    ]
  }
}
```

Mantenha os textos e fontes da direção tal como saíram. Metadados, incluindo autoria, ficam em `metadata`; o pacote do avaliador nunca inclui esse objeto. Use `output: null` para uma execução sem saída. As duas fichas atribuem zero a todos os eixos desse registro, com evidência e motivo da ausência. Revise a exportação quanto a pistas de autoria no texto antes de enviar os pacotes.

O código também expõe `loadCorpus` em `corpus.mjs`, `preparePackets` em `packets.mjs` e `buildAdjudicationSheet`, `unblind` e `renderReport` em `adjudication.mjs`.
