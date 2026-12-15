---
status: implementação local
---

# Agrupar o salvamento automático da direção de campanha

Na direção de campanha do [ADR 0098](0098-direcao-criativa-de-campanha.md), a gravação a cada tecla revalidava e regravava o registro inteiro, inclusive os arquivos de referência em base64. A interface continua refletindo a digitação imediatamente, mas grava só o estado mais recente após 300 ms sem digitar.

Uma mudança explícita (adicionar/remover uma referência ou marcar a autorização do exemplo) grava imediatamente junto com a digitação pendente. Antes de conferir o resumo, importar um arquivo, gerar, salvar uma revisão, aprovar, recusar ou fechar a direção, a fila aguarda a gravação das entradas pendentes. Ao desmontar a tela, a gravação pendente é iniciada mesmo sem o botão Fechar. Isso não garante gravação se o navegador encerrar a página antes que a transação termine.

Muda apenas o momento das gravações de digitação. Cada gravação ainda incrementa a revisão armazenada em um e exige a revisão esperada. Permanecem a validação, a separação por conta e projeto, o tratamento de erros de armazenamento e a retomada por ID da tentativa de geração.
