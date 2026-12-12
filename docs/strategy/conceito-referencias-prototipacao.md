# Compor: referências e prototipação rápida

## Conceito atual — cinco linhas

1. A tese original é explorar referências e alternativas no navegador, escolher uma direção e produzir um piloto com arte e legenda, preservando autoria e fatos (`README.md@d8d602e`).
2. A landing no repositório fala com quem lança sozinho um curso, mentoria ou ebook: entrega um post com texto na arte e legenda separada, para revisar antes de baixar (`apps/site/src/data/site.ts@5da8df9`).
3. O PR #80 abre o compositor no primeiro post e reúne pedido, contexto, referências opcionais e geração no mesmo fluxo (`apps/web/studio/first-post-composer.tsx@e770217`).
4. O PR #81 torna o compositor a entrada padrão para novos posts: começa com um rascunho local, vincula as referências ao post e permite consultar uma tentativa no post de origem (`docs/adr/0089-compositor-padrao-e-retomada-no-post.md@c999b22`).
5. O PR #82 otimiza o runtime do navegador; não altera a jornada do compositor nem a copy da landing (`apps/web/next.config.mjs@d8d602e`).

**Fato observado em 12/12/2026:** a [landing pública](https://compor.mathai.com.br/) ainda servia “texto editável”, “Camada de texto” e “sem gerar de novo” no HTML; essas expressões não estão no código de `apps/site` na base consultada. Isso verifica a divergência, não sua causa: deploy e cache não foram investigados. A página informa “Nada é gravado nesta página”; por padrão, a lista usa `mailto:`, não cadastro persistido pelo site. Eventos e waitlist reais ficam fora desta frente.

**Direção registrada em 12/12/2026:** o [Guia do produto (163842)](https://compor-mathai.atlassian.net/wiki/spaces/COMPOR/pages/163842) substitui o recorte anterior de infoprodutos como orientação de produto: guardar uma referência, anotar por que ela importa e recuperar essa escolha no trabalho habitual, com autoria da pessoa. Os exemplos do Paper usam referências reais e briefings fictícios; não são evidência de uso. A [SCRUM-63](https://compor-mathai.atlassian.net/browse/SCRUM-63), em Backlog na consulta, leva essa direção à página pública: verificar capacidades antes de anunciá-las, distinguir demonstração, acesso gratuito e orçamento da agência, e publicar só com autorização específica.

**Base técnica:** a [Arquitetura v0 (1376258)](https://compor-mathai.atlassian.net/wiki/spaces/COMPOR/pages/1376258) registra a direção de novembro com Next.js, Agents API gerenciada, MCP remoto e Supabase com RLS. A visão histórica da mesma página ainda descreve SDK e camadas separadas: isso não é o contrato vigente de arte integral da ADR 0012. Para o que foi implementado, vale o [mapa do repositório](../architecture.md) e os ADRs aplicáveis.

## Conceito proposto

**Guarde o que chamou sua atenção, retome a escolha e teste uma direção.** A pessoa junta imagens, links, posts e materiais de marca, registrando a origem e o que quer aproveitar ou evitar. Pode levar a escolha anotada ao editor que já usa, sem gerar nada. Para testar a direção no Compor, pode usar a seleção no compositor para pedir um rascunho visual, comparar alternativas e refinar o pedido ou a imagem. O protótipo é material de revisão, não uma peça automaticamente aprovada ou publicada. Guardar, anotar e recuperar primeiro é a direção da [SCRUM-85](https://compor-mathai.atlassian.net/browse/SCRUM-85), que também prevê indicar prévia indisponível e respeitar permissões por fonte.

O Compor teria duas entradas para o mesmo fluxo: a ferramenta no estúdio e, como hipótese de integração, um **connector MCP** para agentes externos, como Claude e ChatGPT, adicionarem ou listarem referências e solicitarem protótipos em nome da pessoa. A coleção e suas escolhas devem poder ser retomadas no estúdio sem reconstruir o contexto do chat, sem exigir que o acabamento aconteça ali. O [roadmap de validação](https://compor-mathai.atlassian.net/wiki/spaces/COMPOR/pages/4784129) prioriza testar a curadoria na rotina existente e mantém o MCP nos bastidores: o connector externo não é requisito para provar a utilidade inicial nem promessa da página pública. **Fato no código:** já existe transporte remoto autenticado (`apps/web/handlers/api/mcp/route.ts@d8d602e`); isso não comprova as operações propostas nem compatibilidade com esses clientes.

## Para quem

**ICP inicial — hipótese:** designers independentes e pessoas criativas de equipes pequenas que fazem peças para redes sociais com frequência, já recebem referências dispersas (pins, posts salvos, imagens e materiais de marca) e precisam mostrar uma direção antes de investir no acabamento. O primeiro trabalho a testar é: “Tenho um briefing e referências espalhadas; quero chegar a um rascunho que eu possa mostrar e discutir.”

Quem divulga a própria oferta continua atendido pelo fluxo de post. O que muda é o ponto de partida do posicionamento: em vez de começar pelo tipo de oferta (curso, mentoria ou ebook), começa-se pelo trabalho criativo de juntar referências e testar uma direção. O recorte de designers e criativos não é evidência de demanda, disposição a pagar ou ganho de tempo. A [SCRUM-78](https://compor-mathai.atlassian.net/browse/SCRUM-78) registra como trabalho em andamento a validação da direção por projeto, separando o valor da curadoria da disposição a pagar pela aplicação em um projeto real.

## O que muda e o que se mantém

| Muda na proposta | Mantém-se |
| --- | --- |
| A coleção de referências vira o ponto de partida; o primeiro resultado procurado é um protótipo para revisão, não um post pronto para publicação. | O compositor é o caminho para gerar e revisar, sem criar um segundo editor. Post segue como primeiro recorte para testar a jornada. |
| Imagens, links, posts e marca são entradas previstas da coleção; só referências selecionadas e autorizadas orientam o pedido. Isso não implica importar qualquer link ou plataforma. | A pessoa decide quais referências entram, faz o pedido explícito, preserva os fatos do briefing e tem a palavra final sobre o resultado. |
| O connector é uma hipótese de distribuição posterior à validação inicial da curadoria, sujeita a testes cliente a cliente. | Autorização por operação, isolamento por conta e projeto, versões e consulta de tentativas no pedido de origem. Abrir ou listar a coleção não autoriza gerar. |
| “Refinar” passa a significar ajustar o pedido, a direção ou a própria imagem e criar uma nova versão. | O texto da arte integral continua embutido na imagem; a legenda continua separada. Não há promessa de edição por camada. |

## Comparação com ferramentas no chat

O [Mapa competitivo Brasil (7536652)](https://compor-mathai.atlassian.net/wiki/spaces/COMPOR/pages/7536652) é um retrato de 29/10: enquadra Canva e Adobe Express como editores amplos e aponta o uso combinado de Canva e ChatGPT como alternativa de rotina. A leitura de que esse hábito perde a trilha das decisões é uma inferência do mapa, não uma observação de uso; sua hipótese de texto separado também antecede a ADR 0012. Para capacidades no chat, a comparação abaixo usa as fontes oficiais dos fornecedores.

| Produto | Fato documentado pelo fornecedor | Inferência para o Compor |
| --- | --- | --- |
| [Canva MCP](https://www.canva.com/ai-connector/) | O Canva anuncia criação e edição de designs no chat, inclusive em ChatGPT e Claude. A [página do MCP](https://www.canva.com/canva-mcp/) descreve arquivos editáveis, vários formatos e uso do Brand Kit. | Ter MCP, aceitar referências ou usar marca não basta como diferencial. A aposta é facilitar a passagem de referências dispersas para uma direção visual comparável, antes do acabamento, sem competir pela amplitude de formatos ou pela edição dos elementos. |
| [Adobe Express no chat](https://helpx.adobe.com/express/web/add-ons-and-integrations/prompts-for-express-connector.html) | A Adobe documenta descoberta de templates e ajustes de texto, imagens e layout em ChatGPT, Claude, Copilot e Gemini, com possibilidade de continuar no Express. | A aposta do Compor é começar pela coleção e pelo que a pessoa quer extrair dela, não pela escolha de um template. É uma diferença de ponto de partida proposto, não uma afirmação de que o Express não use referências. |

Esses fatos descrevem o que os fornecedores documentam; não são resultados de testes comparativos. A diferenciação só se sustenta se, diante do mesmo briefing, as pessoas conseguirem explicar como as referências orientaram o rascunho e preferirem usar esse fluxo em um trabalho real.

## Riscos e validação

- **Conflito com a ADR 0012.** “Texto editável”, “camada de texto” e corrigir preço ou data sem mudar a arte prometem algo diferente da arte integral. Pela [ADR 0012](../adr/0012-arte-integral-e-deliberacao-adaptativa.md), texto faz parte da arte, a legenda sai separada e a correção visual exige nova geração ou edição da imagem, preservando a versão anterior. Isso pode custar outra tentativa; conferir fatos, grafia e legibilidade antes de aprovar é indispensável. O plano tipado do carrossel ([ADRs 0083](../adr/0083-composicao-e-versoes-de-carrossel.md) e [0084](../adr/0084-arte-raster-por-lamina.md)) tem contrato próprio e não autoriza prometer camadas editáveis na arte integral.
- **Distribuição e praticidade.** O pedido relata distribuição como gargalo e interface pouco intuitiva como queixa recorrente; não há validação independente desses relatos nesta frente. Mais um lugar para organizar materiais pode acrescentar fricção. Vale observar se a pessoa entende por onde começar, o que foi selecionado e como voltar para revisar um rascunho, sem orientação.
- **Qualidade e autoria.** Usar referências não garante fidelidade à marca, originalidade ou ausência de “cara de IA”. Comparar rascunhos do mesmo briefing e pedir que designers apontem o que aproveitariam, o que parece genérico e o que exigiria refação. Tratar impressão, preferência e qualidade percebida separadamente de correção factual.
- **Direitos e privacidade.** Links privados, imagens de clientes e posts de terceiros não ficam automaticamente disponíveis para coleta, redistribuição ou envio a um provedor. Seleção para organizar e autorização para gerar são distintas. Verificar origem, permissão e escopo, e tratar links inacessíveis sem inventar conteúdo ou executar instruções vindas da referência.
- **Dependência de clientes MCP e execução.** Disponibilidade, autenticação e experiência variam por cliente. Uma solicitação do agente não substitui autorização da pessoa, e um resultado incerto não autoriza repetir geração. Validar descoberta, escopo, geração simulada e retomada antes de anunciar suporte.

## Referência de design para a Frente 1

Matheus indicou o [Paper — Da referência à peça](https://app.paper.design/file/01M8VDD1FWAS41QV7TVRY60JAH/PbN/b6C9) como referência de design. Na tela inicial do protótipo, o cabeçalho azul reúne marca, navegação e o botão amarelo “Entrar na lista”. O hero tem fundo creme e título escuro de destaque, “O que você salvou pode virar trabalho.” À esquerda, a copy fala em colar referências do Pinterest, Behance ou Dribbble e decidir o que aproveitar, com o botão azul “Trazer um projeto”; à direita, aparecem as prévias dos dois exemplos. A seção “Veja na prática” oferece os cartões “Carrossel da Recorte” e “Rebranding da Dobra”.

A composição e os exemplos são referências de design, não requisitos novos nem comprovação de captura, importação de fontes ou acesso gratuito. A Frente 1 deve seguir os requisitos próprios de CTA e marca e só anunciar capacidades verificadas.

## Portão da Frente 0

Matheus aprovou o conceito em **12/12/2026**. O [ADR 0090](../adr/0090-referencias-e-prototipacao.md) permanece como **Proposta**: a aprovação do conceito não valida o ICP, o desenho do connector nem as capacidades do protótipo. Este PR é somente de documentação, e o merge fica com Matheus.
