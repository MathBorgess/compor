# Ensaio isolado da busca nos pins salvos

A primeira parte da [SCRUM-90](https://compor-mathai.atlassian.net/browse/SCRUM-90) testa se uma intenção visual recupera referências melhores que uma palavra. O laboratório não inicia o planejador de propostas ou a geração. A pergunta sobre a influência causal de um pin escolhido exige outro ensaio.

## Resultado e evidência

O estúdio adotou a variante CLIP com intenção visual para triagem local, conforme o [ADR 0112](../../../docs/adr/0112-triagem-visual-pinterest.md). O [serviço do estúdio](../../pinterest-clip/README.md) usa os mesmos pesos com até 32 prévias, corte experimental e refinamento por seleção. Este laboratório preserva a comparação independente entre os métodos.

Em 23/12/2026, a primeira leitura da conta Business retornou coleções vazias. Após a curadoria, a API entregou **24 pins reais em três pastas públicas**. No [ensaio da Compor Business](BUSINESS.md), o CLIP com a descrição de aceleração atlética encontrou cinco ações esportivas nos cinco primeiros resultados, incluindo três corridas. O CLIP com “Nike” sozinho não encontrou corrida entre os cinco primeiros. As notas vieram dos agentes antes da consulta. Ainda falta validar a relevância com pessoas e a abstenção em pedidos sem resposta.

A API negou a leitura pessoal com código 6410. O Pinterest confirmou o recebimento do pedido adicional. O [ADR 0111](../../../docs/adr/0111-pinterest-conectado-e-busca-isolada.md) registra a diferença entre as contas.

- No [ensaio esportivo](SPORTS.md), usar a intenção de aceleração levou uma dupla de corredores sem termos comuns ao segundo lugar. O ranking híbrido a deixou fora dos cinco primeiros. Um pedido sintético é insuficiente para fixar os pesos.
- No [controle de formas e cores](CONTROL.md), o idioma alterou os resultados e a busca visual devolveu falsos positivos para uma consulta sem correspondência. Nenhum limiar de abstenção foi calibrado.

## Preparação e reprodução dos controles

A partir da raiz, com as dependências de `apps/web` instaladas, Node 24, Python 3.12 e o Chromium do Playwright disponível, use um diretório de trabalho privado fora do repositório. A instalação de dependências e a preparação inicial dos pesos usam rede. A inferência roda em CPU, com os arquivos e hashes fixados em [clip_local.py](clip_local.py). O modelo é [CLIP ViT-B/32 quantizado](https://huggingface.co/Xenova/clip-vit-base-patch32/tree/6b7c523703ae26e39be4b03774966f8571c7f523).

```sh
LAB="$(mktemp -d)"
python3.12 -m venv "$LAB/venv"
PY="$LAB/venv/bin/python"
MODEL_DIRECTORY="$LAB/clip"
"$PY" -m pip install -r scripts/evals/pinterest/requirements.txt
"$PY" -B scripts/evals/pinterest/clip_local.py prepare "$MODEL_DIRECTORY"
export BROWSER_EXECUTABLE_PATH="$(cd apps/web && node -p "require('playwright-core').chromium.executablePath()")"
node --test scripts/evals/pinterest/live.test.mjs
(
  cd scripts/evals/pinterest
  "$PY" -B -m unittest -v test_retrieval
  "$PY" -B control.py "$MODEL_DIRECTORY"
  "$PY" -B sports_control.py "$MODEL_DIRECTORY"
)
```

Esses comandos usam fixtures. A bateria com pesos é explícita e separada de `quality:unit`. A interface de revisão pode ser exercitada pelo teste de navegador com respostas simuladas.

## Execução com a conta autorizada

Usar apenas em máquina local confiável, sob a finalidade aprovada pelo Pinterest e pela pessoa. A conta precisa ter pastas públicas legíveis e pins de imagem compatíveis. A conexão não pede escopos secretos. A ausência de acesso não aciona raspagem, RSS, catálogo público, troca de conta ou conversão para Business.

1. Cadastrar `http://localhost:3000/api/studio/pinterest/callback` no aplicativo. Deixar a porta 3000 disponível. Configurar `PINTEREST_CLIENT_ID` no ambiente. O administrador pode fornecer o segredo uma vez no campo local ou por `PINTEREST_CLIENT_SECRET` em ambiente protegido. Não passar o segredo como argumento, salvar no repositório ou repassá-lo a quem está avaliando.
2. Executar `node scripts/evals/pinterest/live.mjs "$PY" "$MODEL_DIRECTORY"` na raiz. Abrir [a página local](http://localhost:3000/) e conferir a conta exibida pelo Pinterest antes da autorização. O servidor só escuta em loopback, exige estado e cookie do navegador, aceita uma troca e encerra o processo. O prazo para conectar é de dez minutos.
3. Se houver prévias, classificar a amostra em ordem aleatória, antes de ver rankings. Para a interpretação de “Nike” como aceleração atlética, a escala é 0 para nenhuma relação, 1 para relação parcial e 2 para relação clara. Conferir a origem se necessário. Comparar os métodos e usar **Encerrar e limpar**. Os votos permanecem na página. Sem positivos, a tabela distingue falsa correspondência de abstenção. Fechar a aba descarta o estado de revisão, que também expira após 15 minutos.

O processo não usa o login do Compor nem cria rota de diagnóstico no Next. O [adaptador compartilhado](../../../apps/web/lib/pinterest-api.ts) recebe a credencial de leitura. Somente o processo de avaliação pede a descrição e o texto alternativo. O processo Python lê em memória os bytes das prévias, os títulos e as legendas por entrada padrão. Não recebe credenciais, identificadores ou URLs como campos adicionais. O terminal imprime apenas etapa, status, cobertura e métricas agregadas. A revisão visual mostra links para a origem e carrega imagens diretamente do CDN. O programa não grava pins, rótulos, vetores ou capturas. O navegador e os provedores têm políticas próprias de cache e registro.

## O que as métricas representam

A [amostragem](sample.mjs) consulta até duas páginas de pastas e quatro páginas de pins, com até 12 itens por página. Alterna pastas antes de continuar a paginação de cada uma. Usa apenas as pastas públicas da conta, sem filtrar por termo. Retira duplicatas por identificador ou URL da prévia. Uma mesma fotografia com outra URL e outro ID ainda pode repetir. O relatório distingue páginas não consultadas, itens incompatíveis, duplicatas, prévias obtidas e imagens decodificadas. Não infere o tamanho total da biblioteca.

Cada consulta usa os mesmos candidatos. [retrieval.py](retrieval.py) compara texto literal, expansão fixa de termos visuais, similaridade entre texto e imagem pelo CLIP e fusão recíproca de posições com constante 10. O caso “Nike” também compara o CLIP literal com o CLIP que recebe a descrição fixa em inglês de [evaluate.py](evaluate.py). A descrição simula uma hipótese do agente. Não há modelo formulando hipóteses nesta etapa.

- **Recuperação do item de origem** usa títulos únicos com três ou mais termos distintos após normalização. Exclui todos os títulos da busca por texto. O alvo é o pin de origem. Acompanhamos nDCG@5, Recall@10 e presença entre os cinco, inclusive no recorte sem termos comuns entre título e legenda do alvo. A latência p50/p95 mede a consulta após codificar as imagens. O tempo total de inferência inclui preparar o modelo e os vetores. Sem consultas válidas não existe estimativa.
- **Relevância para o pedido** usa títulos e legendas na parte textual. As notas da pessoa só aparecem na revisão local. Recuperar o título de origem é um indicador auxiliar e não substitui esse julgamento.

Uma decisão de produto ainda precisa de uma reserva cega por intenção e família visual, com negativos independentes, fotos de várias pastas, consultas em português e inglês e limites pré-definidos de custo, latência, ganho e abstenção. A contribuição para a direção exige a comparação de propostas com o pin escolhido, sem ele e com um pin trocado.

## Verificação do estúdio

Os testes `apps/web/test/pinterest-{api,route,curation}.test.mjs` verificam o contrato, o estado de acesso e a seleção entre pastas. O teste de integração é optativo, exige uma pilha Supabase local isolada que já esteja em execução, confere as versões do esquema e cria duas contas e dois projetos de teste. O Pinterest e seu CDN são simulados. O teste não inicia nem encerra a VM.

```sh
(
  cd apps/web
  COMPOR_PINTEREST_LOCAL_E2E=true COMPOR_PINTEREST_SUPABASE_DIR="$LOCAL_STACK" \
    node --import tsx --test test/pinterest-local-e2e.test.mjs
)
```

`LOCAL_STACK` deve indicar a raiz da pilha dedicada que contém `supabase/config.toml`. A validação de integração em 23/12/2026 cobriu autorização simulada, seleção, isolamento entre projetos e sessões, desconexão e logout.
