---
status: recorded
---

# Miniaturas privadas do catálogo

No catálogo, os cartões passam a consultar imagens quando entram na área visível, em vez de carregar a arte integral na montagem. A prioridade continua sendo o rascunho ou original já disponível neste navegador. Para uma versão remota com vínculo canônico, `GET /api/images?thumbnail=1&…` retorna um WebP de até 640 px por lado, sem ampliar o original. A opção se aplica à leitura de PNG sem partes; não altera uploads, leituras integrais ou JPEGs do carrossel.

A rota valida a mesma identidade, versão, propriedade e acesso ao Storage antes de ler e redimensionar. A resposta não é armazenada em cache, e o WebP não é gravado como arte da versão. O servidor ainda lê o PNG inteiro para cada miniatura solicitada; a economia de bytes da miniatura é na transferência para o navegador. A arte integral continua disponível no editor, sem alteração ao [ADR 0012](0012-arte-integral-e-deliberacao-adaptativa.md) ou ao vínculo do [ADR 0077](0077-imagem-canonica-da-versao.md).
