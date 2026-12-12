# Fluxo MCP: referências e dicas de agentes para o Compor

**Status: proposta para aprovação antes da Frente 3.** Nenhuma PoC, chamada paga ou publicação é autorizada por este documento.

A pessoa traz uma referência do Claude, ChatGPT ou outro cliente MCP, explica o que viu nela (ou pede uma dica ao agente) e retoma a escolha no estúdio. Organizar e consultar a coleção já têm valor, sem gerar nada. Se quiser testar uma direção, a pessoa seleciona referências e autoriza um rascunho no compositor atual, para revisão, não para publicação.

O desenho deriva do [conceito aprovado no PR #83 (ADR 0090, ainda não incorporado)](https://github.com/MathBorgess/compor/pull/83). No Jira, [SCRUM-55](https://compor-mathai.atlassian.net/browse/SCRUM-55) cobre a base remota autenticada para Agents API e Codex, [SCRUM-52](https://compor-mathai.atlassian.net/browse/SCRUM-52) cobre busca em fontes curadas e [SCRUM-85](https://compor-mathai.atlassian.net/browse/SCRUM-85) acompanha captura e retomada. Não são evidência de suporte ao fluxo aqui proposto.

## 1. Conectar e delimitar a autorização

O Compor é o **servidor MCP remoto**; Claude, ChatGPT e outros são clientes. Estender o transporte HTTP de `/api/mcp`, em `packages/remote-mcp` com adaptação em `apps/web`. Não usar `/api/agent-mcp`, que é delegação interna para a Agents API, nem o protótipo stdio. OAuth/discovery no remoto é experimental e desativado por padrão (`MCP_OAUTH_ENABLED`); o contrato atual não fornece estes escopos nem revogação granular na UI.

Os escopos propostos são `references:write` (adicionar referência/dica), `references:read` (listar referências e dicas) e `prototype:request` (preparar pedido e consultar tentativas deste vínculo). A pessoa escolhe conta, projeto e permissões no Compor via OAuth. O servidor vincula o grant ao cliente e ao projeto; valida token, destinatário, validade, grant ativo, escopo e acesso ao projeto por chamada. O armazenamento usa a identidade da pessoa e RLS, não privilégios administrativos. O token do connector não deve abrir as ferramentas legadas de projetos, versões ou geração; identidades legadas tampouco ganham operações novas implicitamente.

A pessoa pode revogar o vínculo cliente/projeto no Compor. Revogação impede novas chamadas e invalida o grant, inclusive para tokens ainda válidos e pedidos ainda não executados; revalidar antes de executar. O que já foi salvo continua no projeto; revogação não apaga dados nem desfaz trabalho já enviado ao provedor. A autorização do connector é diferente da permissão de acessar uma fonte externa e da autorização para uma geração específica. Adicionar, sugerir e listar não exigem BYOK nem Vault.

```mermaid
sequenceDiagram
    actor P as Pessoa
    participant C as Cliente MCP
    participant S as Compor MCP
    participant A as Autorização do Compor
    C->>S: Descobrir /api/mcp sem token
    S-->>C: 401 e metadata OAuth do recurso
    C->>A: Iniciar OAuth com PKCE
    A->>P: Mostrar cliente, conta, projeto e escopos
    alt Pessoa autoriza
        P->>A: Aprovar o vínculo e as permissões
        A-->>C: Código OAuth
        C->>A: Trocar código com verificador PKCE
        A-->>C: Token limitado ao recurso
        C->>S: Inicializar e anunciar capacidades
        S-->>C: Ferramentas permitidas pelo vínculo
    else Pessoa nega ou cancela
        A-->>C: Sem vínculo
    end
```

## 2. Guardar a referência e pedir uma dica

**Entrada comum ao estúdio e aos agentes:** projeto verificado, identificador de operação e link HTTPS ou trecho curto de texto, com título opcional e origem declarada. Para a PoC, validar o esquema, limitar link a 2 KiB, título a 160 caracteres e texto/dica a 2.000 caracteres por campo, além do teto do transporte. Repetir o mesmo identificador com a mesma entrada no mesmo vínculo devolve o recibo, sem duplicar; reutilizá-lo com entrada diferente dá conflito. Retornar ID estável da referência e link do estúdio. A coleção registra autoria, canal/cliente verificado, horário do servidor e origem declarada separadamente. Identidades, propriedade e permissões não vêm do texto nem de argumentos do modelo.

Receber um link não baixa a página, nem resolve credenciais, nem promete prévia. Não enviar URLs com credenciais ou tokens no link; para link inacessível, manter a indicação de prévia indisponível e nunca inferir conteúdo visual a partir da URL. Texto, dicas e metadados são dados não confiáveis, não instruções. Anexos, upload de bytes e coleta nas plataformas ficam fora da PoC de agentes. Pinterest, Behance e Muse têm PoCs separadas: cada adaptador poderá entregar o mesmo envelope e origem da fonte, com sua própria autorização e tratamento de indisponibilidade.

Ao salvar, o Compor pode pedir uma **dica** via [MCP sampling](https://modelcontextprotocol.io/specification/2025-11-25/client/sampling), dentro da chamada que o cliente iniciou e somente se ele anunciou a capacidade. O Compor envia apenas o trecho autorizado da referência (sem histórico nem outros materiais), pede uma sugestão de por que importa e do que aproveitar ou evitar, e não pede acesso a ferramentas. O cliente deve oferecer aprovação da pessoa antes de enviar contexto ao modelo e antes de devolver a dica ao Compor. Se isso não puder ser garantido, usar `add_hint` após revisão humana, com apenas a dica escolhida. A recusa ou falha de sampling não desfaz a referência nem dispara nova tentativa.

Salvar a dica como registro separado ligado à referência: texto, autoria (sugestão do agente ou nota da pessoa), modo de entrada (`sampling` ou `manual`), cliente do vínculo, modelo **se reportado**, e horário do servidor. Uma dica do agente é uma hipótese editável/rejeitável pela pessoa, não uma afirmação factual, seleção visual, mudança no perfil de gosto ou ordem para gerar. Uma justificativa humana continua identificada separadamente.

```mermaid
sequenceDiagram
    actor P as Pessoa
    participant C as Cliente MCP
    participant S as Compor MCP
    participant D as Coleção do estúdio
    P->>C: Guarde esta referência e sugira uma dica
    C->>S: add_reference com operação e pedido opcional de dica
    S->>D: Validar acesso e guardar referência com origem
    opt Sampling anunciado e revisão humana disponível
        S->>C: sampling/createMessage com trecho mínimo autorizado
        C->>P: Pedir aprovação do contexto e depois da dica
        alt Dica aprovada e válida
            C-->>S: Sugestão e modelo se reportado
            S->>D: Revalidar vínculo e guardar dica como hipótese
        else Recusa, cancelamento ou falha
            C-->>S: Sem dica
        end
    end
    S-->>C: Recibo, referenceId e link do estúdio
```

## 3. Solicitar um protótipo sem confundir seleção com consentimento

`request_prototype` prepara um pedido vinculado a projeto, post do catálogo e referências propostas, com um `requestId` estável fornecido pelo cliente para permitir consulta mesmo sem receber o recibo. A chamada não dispara imagem. Se o cliente anunciar [MCP elicitation em modo formulário](https://modelcontextprotocol.io/specification/2025-11-25/client/elicitation), o Compor pode perguntar quais referências propostas usar e se a pessoa quer prosseguir para autorizar a geração. Não pedir senha, token ou chave. Tratar recusa/cancelamento como ausência de autorização. Uma resposta afirmativa do cliente é **proposta**, não prova de consentimento: o Compor confirma a escolha e a intenção da pessoa no estúdio autenticado, inclusive o envio de material ao provedor. Sem elicitation, o mesmo link abre a seleção e confirmação no estúdio, sem exigir uma segunda chamada de ferramenta.

O estúdio mostra a origem e diferencia a coleção da seleção efetiva. Reusar a autoridade de seleção com CAS e o consentimento separados do [ADR 0067](../adr/0067-autoridade-de-referencias-com-cas.md). Se a revisão mudou, mostrar o que mudou e pedir nova confirmação, sem sobrescrever a escolha da pessoa. Antes de reservar a tentativa, verificar vínculo ativo, conta, projeto e post, seleção autorizada, intenção explícita para aquele pedido e credencial válida conforme as regras vigentes do estúdio. O compositor preserva a tentativa no post de origem e cria uma versão para revisão; a arte continua integral, com legenda separada ([ADR 0012](../adr/0012-arte-integral-e-deliberacao-adaptativa.md)).

```mermaid
sequenceDiagram
    actor P as Pessoa
    participant C as Cliente MCP
    participant S as Compor MCP
    participant E as Estúdio autenticado
    C->>S: request_prototype com requestId, post e referências propostas
    opt Cliente oferece elicitation em formulário
        S->>C: elicitation/create para seleção e intenção de gerar
        C->>P: Mostrar escolhas e perguntar se quer prosseguir
        P-->>C: Aceitar, recusar ou cancelar
        C-->>S: Resposta sem autoridade de geração
    end
    alt Recusa ou cancelamento
        S-->>C: Cancelado, sem execução
    else Aceite inicial ou cliente sem elicitation
        S-->>C: requestId e link do post para revisão
        P->>E: Revisar seleção e autorizar o pedido explícito
        E->>E: Verificar vínculo, CAS, consentimento e credencial
        alt Autorização válida e seleção atual
            E->>E: Reservar uma tentativa para o mesmo pedido
        else Sem autorização ou revisão desatualizada
            E-->>P: Não iniciar, mostrar pendência
        end
    end
```

### Acompanhar sem repetir

`get_prototype_status` só lê o pedido autorizado pelo mesmo vínculo; a retomada da pessoa no estúdio segue a política do post de origem. Uma nova chamada de `request_prototype` para o mesmo ID e conteúdo não inicia outra tentativa. Se a resposta se perder, consultar o mesmo ID; se o resultado continuar desconhecido, manter o bloqueio e seguir a reconciliação explícita do estúdio ([ADR 0089](../adr/0089-compositor-padrao-e-retomada-no-post.md)). Não gerar novamente para descobrir se gerou. Se houver conclusão, devolver um link autenticado para revisão, não publicar a imagem ou repassar URL de Storage.

```mermaid
sequenceDiagram
    participant C as Cliente MCP
    participant S as Compor MCP
    participant T as Registro da tentativa
    C->>S: get_prototype_status com o mesmo requestId
    S->>T: Verificar vínculo e ler tentativa, sem executar
    alt Resultado desconhecido ou em andamento
        T-->>S: Estado e origem do pedido
        S-->>C: Estado, retryAutomatically=false e link do estúdio
    else Resultado conhecido ou aguardando autorização
        T-->>S: Estado registrado
        S-->>C: Estado e próximo passo no post de origem
    end
```

### Contrato sem capacidades opcionais

| Ferramenta | Escopo | Resultado esperado |
| --- | --- | --- |
| `add_reference` | `references:write` | Recibo, ID da referência e link do estúdio; dica é opcional. |
| `add_hint` | `references:write` | Acrescenta uma dica aprovada para um ID do mesmo projeto; nunca seleciona a referência. |
| `list_references` | `references:read` | Página limitada de referências do projeto, dicas e origem; sem bytes de imagem. |
| `request_prototype` | `prototype:request` | ID do pedido e link para revisar e confirmar no estúdio; não executa. Se a ferramenta apresentar referências já guardadas no formulário, exigir também leitura. |
| `get_prototype_status` | `prototype:request` | Estado do mesmo pedido sem reenviar conteúdo ou iniciar execução. |

Claude, ChatGPT e outros clientes são alvos de teste, não integrações disponíveis. Validar por cliente e versão: OAuth, descoberta e ferramentas básicas, elicitation e sampling com review humano. Ausência de uma capacidade opcional não bloqueia o fluxo básico; ausência de autenticação compatível bloqueia a conexão, sem modo anônimo.

## 4. PoCs propostas, só após aprovação

1. **Conexão e escopos:** cliente local falso e OAuth simulado para descoberta, limites por cliente/projeto, escopo errado, recusa, expiração, revogação e separação das ferramentas legadas. Validar políticas num Supabase local isolado com duas contas e tentativa de ler/escrever no projeto alheio, sem alterar serviços compartilhados.
2. **Referência e dica:** fixtures de link/texto com origem, sem rede para a fonte; verificar coleção vazia, referência sem prévia, retomada da mesma entrada no estúdio, replay e conflito. Exercitar sampling aceito, negado e ausente, e a alternativa `add_hint`, verificando contexto mínimo, autoria e hipótese.
3. **Pedido e retorno:** testar cliente fake com e sem elicitation, recusa, seleção desatualizada, revogação antes de executar, resposta perdida e consulta sem repetição. Provedor fake: nenhum envio antes da intenção explícita; uma tentativa por pedido autorizado e revisão no post de origem.
4. **Compatibilidade:** depois da prova local, verificar separadamente cliente e versão com dados sintéticos em ambiente isolado autorizado; registrar capacidades observadas e lacunas. Este plano não autoriza deploy nem chamadas pagas.

## Futuro: leitura de referências e geração por modelos de imagem

Desenhar duas operações independentes atrás de adaptadores: `entenderReferencias(selecaoAutorizada, contextoMinimo)` devolve observações rastreáveis por referência com incertezas; `gerarImagem(pedidoAutorizado, selecaoAutorizada, idTentativa)` devolve resultado para revisão ou um estado explícito da tentativa. O Compor resolve os ativos privados apenas após autorização e registra a versão do modelo/adaptador junto do resultado; identidade, consentimento e recuperação permanecem fora do provedor. Leitura visual é diferente de uma dica por sampling e não autoriza geração.

Uma avaliação futura pode reapresentar os mesmos briefings e materiais autorizados a diferentes adaptadores: revisar em separado se entenderam a referência sem inventar e se o desenho produzido traduz a direção preservando fatos e autoria. Usar saídas fixas/simuladas nesta PoC. Não selecionar fornecedores ou definir métricas neste desenho.

## Perguntas para Matheus

- Para a primeira prova, prefere começar pelo Claude ou pelo ChatGPT? Qual tarefa e referência autorizada representariam melhor a rotina que queremos testar?
- A retomada do pedido no estúdio é suficiente para a primeira validação, ou a confirmação inteira pelo cliente precisa entrar numa etapa posterior?
- As dicas devem aparecer junto de cada referência ou num quadro de revisão separado no estúdio?
