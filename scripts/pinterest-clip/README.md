# Triagem visual do Pinterest no estúdio

O estúdio pode comparar prévias da conta conectada com o pedido do post. O processo Python executa CLIP ViT-B/32 quantizado em CPU, com o mesmo [pré-processamento e pesos verificados](../evals/pinterest/clip_local.py) do ensaio isolado. O Next e o processo CLIP precisam compartilhar a interface `127.0.0.1`. A publicação normal na Vercel não inicia o processo Python.

## Executar em desenvolvimento

Na raiz, com Node 24, Python 3.12 e o estúdio já configurado, prepare o ambiente uma vez em um diretório privado fora do repositório. A instalação e o preparo dos pesos usam rede. As consultas ao modelo são locais.

```sh
LAB="$(mktemp -d)"
python3.12 -m venv "$LAB/venv"
PY="$LAB/venv/bin/python"
MODEL_DIRECTORY="$LAB/clip"
"$PY" -m pip install -r scripts/evals/pinterest/requirements.txt
"$PY" -B scripts/evals/pinterest/clip_local.py prepare "$MODEL_DIRECTORY"
```

Configure o OAuth de leitura conforme o [ADR 0112](../../docs/adr/0112-pinterest-conectado-e-busca-isolada.md). No desenvolvimento com a porta 3000, use `APP_ORIGIN=http://localhost:3000` e o retorno cadastrado `http://localhost:3000/api/studio/pinterest/callback`. A autorização da conta e a permissão do aplicativo devem cobrir a finalidade do teste. Não use o avaliador isolado na mesma porta.

No mesmo terminal, inicie o processo e o Next com um segredo exclusivo desta execução. O exemplo retira as variáveis de autenticação do Pinterest do ambiente do processo CLIP. A porta local padrão é 8787. Se precisar trocar, configure `PINTEREST_CLIP_PORT` para ambos. Não use `NEXT_PUBLIC_` para o token.

```sh
(
  set -e
  export PINTEREST_CLIP_TOKEN="$(node -p "require('node:crypto').randomBytes(32).toString('hex')")"
  export PINTEREST_CLIP_PORT="${PINTEREST_CLIP_PORT:-8787}"
  (
    unset PINTEREST_CLIENT_ID PINTEREST_CLIENT_SECRET PINTEREST_COOKIE_KEY
    exec "$PY" -B scripts/pinterest-clip/worker.py "$MODEL_DIRECTORY"
  ) &
  clip_pid=$!
  trap 'kill "$clip_pid" 2>/dev/null || true' EXIT
  npm --prefix apps/web run dev -- --hostname localhost --port 3000
)
```

Em **+ Referências → Pinterest**, conecte a conta e volte ao painel. Confirme ou ajuste o pedido e use **Buscar por imagem**. Para refinar sem escrever, marque até seis imagens e escolha **Mais como estes**. **Selecionados** mostra as escolhas feitas no painel. Fechar o painel descarta a seleção. A operação não gera um post.

- Sem token de 32 a 256 caracteres ASCII visíveis ou com porta inválida, o servidor não oferece a busca visual. A configuração não testa se o processo está ativo. Se o processo falhar, o painel informa indisponibilidade e mantém a leitura manual.
- O processo atende uma inferência por vez em `POST /rank`, com autorização Bearer e corpo de até 16 MiB. Não publique essa porta. O corpo contém até 32 prévias em base64 e textos de comparação. Até seis posições opcionais identificam as escolhas dentro desse lote. O processo devolve escores, sem gravar imagens ou vetores. O Next restringe o que chega ao navegador. Ver [ADR 0113](../../docs/adr/0113-triagem-visual-pinterest.md).
- Reinicie o processo CLIP ao atualizar o estúdio. O Next envia o prazo absoluto em `X-Compor-Deadline-Ms`. Leitura das pastas e prévias, espera na fila e cálculo compartilham até 20 segundos. O segundo final dos 21 fica reservado para a resposta. Sem esse cabeçalho, o processo conserva os oito segundos da versão anterior. Ver [ADR 0114](../../docs/adr/0114-prazo-compartilhado-clip.md).
- O painel trabalha com uma amostra de pins de pastas públicas. Havendo muitas pastas, abra a pasta de interesse antes de pesquisar. Uma escolha que saiu da amostra ou não pôde ser lida exige revisar a seleção.

## Verificar

Os testes do processo usam imagens sintéticas. A variável do diretório habilita também o caso com pesos reais. `npm run quality:unit` inclui as regressões de prazo e fila com relógio controlado e dois clientes HTTP, sem depender de pesos ou de carga física da máquina.

```sh
CLIP_TEST_MODEL_DIRECTORY="$MODEL_DIRECTORY" "$PY" -B -m unittest discover -s scripts/pinterest-clip -v
export BROWSER_EXECUTABLE_PATH="$(cd apps/web && node -p "require('playwright-core').chromium.executablePath()")"
(
  cd apps/web
  node --import tsx --test test/pinterest-*.test.mjs
)
```

O [teste de integração optativo](../evals/pinterest/README.md#verificação-do-estúdio) exige uma pilha Supabase local isolada em execução, Chromium e o processo CLIP ativo com o mesmo token e porta. Para testar com o exemplo acima, substitua somente o comando `npm --prefix apps/web run dev ...` pelo bloco a seguir, depois de definir `LOCAL_STACK` e `BROWSER_EXECUTABLE_PATH`. São criados dois usuários e dois projetos de teste. O transporte do Pinterest e as prévias são simulados. O processo e os pesos do CLIP são reais.

```sh
(
  cd apps/web
  COMPOR_PINTEREST_LOCAL_E2E=true COMPOR_PINTEREST_SUPABASE_DIR="$LOCAL_STACK" \
    COMPOR_PINTEREST_CLIP_E2E=true CLIP_TEST_PYTHON="$PY" \
    node --import tsx --test test/pinterest-local-e2e.test.mjs
)
```

A [evidência de qualidade](../../docs/quality/scrum-90-pinterest.md) distingue esse teste da leitura dos pins reais da conta Business.
