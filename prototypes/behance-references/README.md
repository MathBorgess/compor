# PoC: referências do Behance

O código e os testes deste spike foram incorporados ao [conector PoC v0](../../docs/poc-v0.md). O texto abaixo preserva o recorte original.

**O que foi implementado.** `importBehanceReference(url, { fetchApi })` lê uma página HTML pública de projeto (`/gallery/<id>`), perfil (`/<perfil>` ou `/<perfil>/moodboards`) ou moodboard (`/moodboard/<id>`). Normaliza a navegação para `www.behance.net`, sem query ou fragmento, e não segue redirecionamentos. A leitura tem prazo de 5 s e limite de 1 MiB. O parser combina Open Graph e formatos de JSON embutido cobertos pelas fixtures. Retorna título, autoria quando disponível, URL de origem, capa e URLs de imagens, tags, áreas criativas e data de coleta. Só aceita URLs de prévia do CDN `mir-s3-cdn-cf.behance.net`, sem baixar as imagens, percorrer outros links ou executar scripts.

O resultado é apenas uma prévia de referência, sem autoridade para gerar ([ADR 0085](../../docs/adr/0085-busca-externa-com-aviso.md)). Não altera estúdio, persistência, seleção ou geração. Falhas distinguem URL inválida, página ausente, bloqueio/redirecionamento, HTML sem dados interpretáveis, tamanho excedido e indisponibilidade.

**Hipóteses e lacunas.** A afirmação de que a API pública do Behance não emite novas chaves é uma hipótese: não foi confirmada em documentação oficial. Termos de uso, `robots.txt`, formatos de páginas e comportamento do serviço ao vivo não foram verificados. As fixtures foram escritas à mão; não demonstram acesso, cobertura ou estabilidade no serviço real. Perfil ou moodboard só retorna material presente na própria página, sem expansão de projetos.

**Para um conector MCP.** A frente de desenho do fluxo precisa definir quando o Compor pede e registra autorização por pessoa, projeto e fonte, quais dicas do agente são solicitadas e como são associadas à escolha da pessoa, e como apresentar prévias e falhas. Selecionar ou visualizar não autoriza enviar material a um agente ou gerar; o fluxo precisa separar e validar essas autorizações. Confirmar acesso e direitos de uso da fonte antes de integrar.

```sh
npm run poc:check
```

Os testes também entram em `npm run quality:unit`; nenhuma fixture faz chamadas de rede.
