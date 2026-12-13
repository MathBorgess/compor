# PoC: referências do Muse (Allume)

O código e os testes deste spike foram incorporados ao [conector PoC v0](../../docs/poc-v0.md). O texto abaixo preserva o recorte original.

**Contexto.** O Muse passou a se chamar Allume. Segundo a [documentação pública](https://allume.com/mcp-setup), o app de Mac inclui um servidor MCP local (`allume-cli mcp`, stdio), desligado por padrão. Com o MCP ligado, a leitura é o modo padrão e alcança todos os workspaces e boards locais, sem permissão por board. O app precisa estar aberto. Não há OAuth nem endpoint HTTPS, e só existe para macOS.

**O que foi implementado.** `connectAllume({ command, args })` abre o helper como processo filho e fala MCP por stdio (JSON-RPC delimitado por linha), com prazo de 5 s por chamada e limite de 16 MiB por mensagem. O cliente só chama `list_workspaces`, `search`, `board_content` e `card_content`. Qualquer outra ferramenta é recusada, mesmo com o Allume em leitura e escrita.

`importMuseBoard({ client, consent, boardId })` exige um consentimento `read_only` do Compor para o mesmo board antes de chamar o helper. Lê os cards e devolve candidatos só de prévia (`usage: 'preview_only'`, `generationAuthority: false`):

- **imagem:** ID do card, título e tipo, sem bytes;
- **link:** só HTTPS sem credenciais e sem fragmento. Links do Pinterest e do Behance vêm marcados para os adaptadores dessas fontes;
- **nota:** texto limitado a 2.000 caracteres e marcado como não confiável (dado, não instrução).

PDFs, boards aninhados e cards inválidos são contados em `skipped`. O resultado indica `writeToolsVisible` quando o Allume expõe ferramentas de escrita, para o Compor sugerir o modo somente leitura.

`loadApprovedImage(...)` lê os bytes de um card de imagem só depois que a pessoa o selecionou. Confere o tamanho (10 MiB) e os magic bytes PNG/JPEG/WebP, e devolve buffer e SHA-256. O buffer deve seguir para `sanitize_and_stage_image({ raw_buffer })` de `prototypes/compor-mcp`, que remove metadados e converte para WebP. Esta PoC não faz staging.

As falhas são distintas: consentimento ausente, ID inválido, helper não instalado, Allume fechado, MCP desligado, servidor incompatível, board inexistente, resposta ilegível, tamanho excedido, indisponibilidade, card não aprovado e mídia não suportada.

**Hipóteses e lacunas.** Só os nomes das ferramentas vêm da documentação. Os argumentos (`board_id`/`board`/`id`, `card_id`, `contents: 'raw'`) são descobertos pelo `inputSchema` do `tools/list`, mas os candidatos são palpites. O formato do resultado (JSON com `cards`, tipos `image`/`url`/`note`, `mime_type`, `body`) e o retorno de imagem como conteúdo MCP `image` em base64 também não foram verificados. O helper de verdade não foi executado: os testes usam um servidor falso (`test/fixtures/fake-allume.mjs`) e dados sintéticos. Antes de integrar, inspecionar o catálogo real no Mac com `npx @modelcontextprotocol/inspector "/Applications/Allume.app/Contents/MacOS/allume-cli" mcp` e ajustar o mapeamento. O app web não é alterado: o contrato de exploração aceita só pins do Pinterest.

**Para o fluxo MCP.** O Allume é um servidor stdio local. O Compor web, remoto, não consegue chamá-lo. A ponte tem de rodar na máquina da pessoa: o protótipo stdio local ou um cliente MCP, como o Claude Desktop, que lê o board e entrega o mesmo envelope ao `add_reference` do Compor. A autorização tem duas camadas. O "Enable MCP" do Allume abre tudo. O Compor registra, por pessoa e projeto, qual board ela autorizou e quais imagens selecionou. Ler ou selecionar não autoriza enviar a um agente nem gerar ([ADR 0085](../../docs/adr/0085-busca-externa-com-aviso.md)).

```sh
npm run poc:check
```

Os testes também entram em `npm run quality:unit`. Nenhum teste chama a rede ou o Allume real.
