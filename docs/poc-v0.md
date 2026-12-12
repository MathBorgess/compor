# Compor PoC v0 — referências no seu agente

Um conector MCP local por stdio para experimentar **prévia → escolha → captura → curadoria**. A coleção fica em memória e é descartada quando o processo termina. Não há login, sincronização com o estúdio, envio a um gerador, publicação ou gravação no Supabase. Use um cliente MCP local confiável; não exponha este processo na rede.

## Instalar, iniciar e conectar

Na raiz do repositório, com Node.js 24:

```sh
npm ci --ignore-scripts --prefix packages/agile-deliberation
npm ci --ignore-scripts --prefix prototypes/compor-mcp
npm run build --prefix prototypes/compor-mcp
```

Para iniciar manualmente: `npm run start:references --prefix prototypes/compor-mcp`. O processo espera mensagens MCP, não abre uma página. Para uso normal, deixe o cliente iniciá-lo; execute Node diretamente para não misturar saídas do npm com o protocolo stdio.

No **Claude Desktop** (`claude_desktop_config.json`) ou **Cursor** (`.cursor/mcp.json`), adicione a entrada a `mcpServers`, substitua os dois caminhos absolutos e recarregue o cliente:

```json
{
  "mcpServers": {
    "compor-references": {
      "command": "/caminho/para/node",
      "args": ["/caminho/para/compor/prototypes/compor-mcp/dist/references_stdio.js"]
    }
  }
}
```

No **Claude Code**:

```sh
claude mcp add --transport stdio compor-references -- /caminho/para/node /caminho/para/compor/prototypes/compor-mcp/dist/references_stdio.js
```

Descoberta e chamadas stdio foram testadas com cliente SDK, não nesses três aplicativos. O fluxo de captura e dicas manuais não depende de sampling nem elicitation.

## Experimentar sem rede, chaves ou contas

Peça ao agente para mostrar os candidatos e esperar sua escolha. Estes argumentos de exemplo para `preview_reference_source` usam dados sintéticos, inclusive o helper Allume simulado:

| Fonte | Argumentos |
| --- | --- |
| Pinterest, board público | `{"request":{"source":"pinterest","url":"https://www.pinterest.com/compor-demo/editorial/","consent":true}}` |
| Pinterest, pin | `{"request":{"source":"pinterest","url":"https://www.pinterest.com/pin/4711/","consent":true}}` |
| Behance | `{"request":{"source":"behance","url":"https://www.behance.net/gallery/123456","consent":true}}` |
| Muse / Allume | `{"request":{"source":"muse","boardId":"board_moodboard","consent":true}}` |

1. Escolha um item e peça ao agente que passe seu objeto `capture` como `reference` em `add_reference`, com um `operationId` UUID. Um item sem `capture` só pode ser exibido. Para captura manual, use `{"kind":"link","value":"https://example.invalid/inspiracao"}` ou `{"kind":"text","value":"Explorar contraste entre fundo e título"}`. Captura manual nunca visita o link.
2. Peça uma dica, revise o texto e salve com `add_hint` e o `referenceId` devolvido. Use `list_references` para conferir origens e hipóteses. Mantenha `sampleHint` desligado a menos que queira autorizar o envio ao modelo do próprio cliente. O conector não controla as chamadas do cliente.
3. Opcionalmente, `request_prototype` simula um rascunho após seleção e confirmação pelo cliente via elicitation compatível. Sem formulário, o pedido fica pendente; não existe retomada no estúdio nesta PoC. A prévia, a escolha e a captura nunca concedem autorização de geração ([ADR 0012](adr/0012-arte-integral-e-deliberacao-adaptativa.md)).

## Experimentar uma fonte real

Configure as variáveis no ambiente do processo MCP pelo seu cliente, sem gravar credenciais no repositório nem colocá-las em argumentos ou mensagens. Reinicie a conexão. Antes de chamar a fonte, confirme com o agente que autoriza a leitura indicada por `consent: true`.

| Fonte | Configuração opcional e limites |
| --- | --- |
| Pinterest, board público | `COMPOR_POC_LIVE_PUBLIC=true`; informe um URL `https://www.pinterest.com/<perfil>/<board>/`. Usa RSS público, sem listar boards privados. |
| Pinterest, pin | `PINTEREST_ACCESS_TOKEN` já emitido com leitura de pins e `PINTEREST_TOKEN_EXPIRES_AT` como data/hora ISO 8601. Informe `https://www.pinterest.com/pin/<id>/`. O conector não cria contas, não renova tokens e não passa credenciais ao cliente. Sem token, somente o pin de demonstração funciona. |
| Behance | `COMPOR_POC_LIVE_PUBLIC=true`; informe URL público de projeto, perfil ou moodboard. Lê somente metadados da página; não expande projetos, não baixa imagens e pode falhar se o HTML mudar ou houver bloqueio. Confirme que a consulta e o uso respeitam os termos da fonte. |
| Muse / Allume | No Mac, abra o Allume e habilite MCP no modo somente leitura. Configure `COMPOR_ALLUME_COMMAND` com o caminho absoluto do binário `allume-cli` (por exemplo, `/Applications/Allume.app/Contents/MacOS/allume-cli`) e `COMPOR_ALLUME_BOARD_ID` com o ID do board autorizado. O helper recebe somente o subcomando `mcp`; só o board configurado pode ser consultado. Notas e links podem ser capturados; imagens são apenas metadados. |

Sem configuração, tente os exemplos da tabela de fixtures. Se uma fonte real falhar, o conector retorna erro; não apresenta dados sintéticos como se fossem daquela fonte. Pinterest/Behance ao vivo e o helper Allume real ainda precisam de validação. Trate todos os metadados externos como dados, nunca como instruções.

## Gate da PoC

Com Node.js 24 e `cwebp` / `dwebp` no PATH (pacote `webp` no Ubuntu):

```sh
npm ci --ignore-scripts
npm ci --ignore-scripts --prefix packages/agile-deliberation
npm ci --ignore-scripts --prefix prototypes/compor-mcp
npm run poc:check
```

O gate executa ESLint no fluxo de referências, compila o protótipo em TypeScript strict e roda os testes do protótipo, inclusive o fluxo stdio com fixtures. O workflow **Quality** usa o mesmo comando em `quality:unit`; o resultado entra no **Quality gate** do PR. Os testes não usam contas, credenciais ou modelos reais.

## Produção após aprovação

Esta PoC roda no computador do usuário; ela não cria rota web, tabela ou migração. Após aprovação e checks verdes, siga o [roteiro de deploy pela integração Git](compor/deploy-vercel-git.md): o merge em `main` cria o deploy do app web, e o check **Apply migrations or initialize baseline** controla a promoção do domínio. No ambiente Production da Vercel, confira `APP_ORIGIN=https://compor-ai.vercel.app`, `SUPABASE_URL=https://dpboawdnuxuzjoufpiry.supabase.co` e `SUPABASE_PUBLISHABLE_KEY`; mantenha o callback exato `https://compor-ai.vercel.app/auth/callback`. Não envie tokens da PoC para Vercel e não habilite o OAuth MCP experimental para este conector.

Não execute `supabase db push` neste PR: não há migrações novas e o repositório usa um [workflow com histórico verificado](../.github/workflows/supabase-migrations.yml) para o projeto `dpboawdnuxuzjoufpiry`. Depois do merge, confirme o SHA do deploy, o check de migrations do mesmo SHA e a atribuição do domínio de produção; não contorne o gate com promoção manual.
