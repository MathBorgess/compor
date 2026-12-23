# ADR 0114 — Prazo compartilhado da curadoria com CLIP

**23/12/2026 · Implementação local da [SCRUM-90](https://compor-mathai.atlassian.net/browse/SCRUM-90).** Matheus pediu investigar e corrigir o 503 sob carga no [PR 183](https://github.com/MathBorgess/compor/pull/183). Na [reprodução](../quality/scrum-90-pinterest.md#refinamento-sob-carga), o CLIP interrompeu um lote válido ao atingir oito segundos de execução. Ainda havia tempo disponível no limite de 21 segundos da operação.

## Decisão

O [curador no Next](../../apps/web/lib/pinterest-curator.ts) calcula o prazo antes de consultar as pastas. Reserva o último segundo dos 21 para receber e validar o resultado, ordenar e responder. Se os 20 segundos já passaram após baixar as prévias, dispensa o envio. O navegador não escolhe esse prazo.

Na única chamada local a `POST /rank`, o servidor envia `X-Compor-Deadline-Ms` com o instante de vencimento em milissegundos Unix. Os processos compartilham o relógio do mesmo host. O [processo Python](../../scripts/pinterest-clip/worker.py) aceita um único valor de 13 dígitos, desconta a espera na fila e converte o restante uma vez para um prazo monotônico, limitado a 20 segundos. Chamadas antigas sem cabeçalho mantêm oito segundos. Um cabeçalho inválido resulta em 400.

O processo verifica o prazo antes de iniciar cada imagem e frase e ao terminar o cálculo. Um prazo vencido resulta em 503, sem repetição automática nem entrega de uma classificação interrompida. Um cálculo individual já iniciado pode terminar depois do prazo. O limite externo do Next permanece ativo.

## Consequências

Esta decisão substitui o cronômetro independente de oito segundos do processo local para chamadas do estúdio. Preserva o prazo total e os limites de dados do [ADR 0113](0113-triagem-visual-pinterest.md). O processo continua atendendo um lote por vez. A espera de um segundo pedido pode aumentar durante um cálculo longo. Desativamos a espera ativa entre operadores da CPU no ONNX Runtime para reduzir a disputa por CPU. Pesos, amostragem, escolhas, escores e corte de relevância seguem as mesmas regras.

O teste de integração informa apenas etapa, duração e resultado do transporte local. O registro original continha só o status da rota e a duração da jornada inteira. A reprodução comprovou um mecanismo de falha sob carga, sem identificar retrospectivamente a exceção daquela execução.
