# Superlivros: Motor (Worker), rotas, provedores, pautas, como uma conversa funciona e banco de teste

## O motor

`broad-heart-33a0.rodrigobondioli.workers.dev` · Gemini (`gemini-3.8-flash`, `gemini-3.1-pro-preview`) + Claude (`claude-sonnet-5-5`, `claude-opus-5-6`) · D1 `superlivros-db` no binding `DB` · `GEMINI_API_KEY`, `ANTHROPIC_API_KEY`, `INDEX_KEY` e `DINORA_KEY` como Secrets (não vão no `wrangler.toml`, sobrevivem a deploy).

**Quem responde cada rota** (`docs/claude-no-motor-prompt.md`): o Claude entra só onde o texto é o produto.

| rota | Claude (padrão) | Gemini equivalente |
|---|---|---|
| `/council` | Sonnet 5.5, esforço `medium`, espera 80 s | Flash |
| `/council` com ⚡ (`pro: true`) | Opus 5.6, esforço `high`, espera 140 s | Pro (→ Flash) |
| `/verdict` | Opus 5.6, esforço `medium`, espera 90 s | Pro (→ Flash) |
| pautas (candidatas e crítico) | Sonnet 5.5, esforço `medium`, espera 70 s | Flash |
| todo o resto, inclusive `termosDeBusca` | — | Gemini, como antes |

- **`askIA(env, rota, …)` é o único ponto que escolhe o provedor.** Interruptor por rota no `wrangler.toml`, `[vars]`: `IA_COUNCIL`, `IA_VERDICT`, `IA_PAUTAS` = `"claude"` ou `"gemini"`. Trocar a palavra exige `wrangler deploy`. Sem `ANTHROPIC_API_KEY`, tudo vai pro Gemini.
- **Fallback:** rede, tempo esgotado, 429, 5xx, 401/403, chave mal configurada (400 citando API key ou workspace), crédito esgotado e recusa dos filtros de segurança refazem a chamada no Gemini equivalente e devolvem `caiu` (a tela avisa "o Claude não respondeu agora"). `muito_longo`, `parse` e outros 400 **não** caem: é bug nosso e tem que aparecer. Antes disso a própria API já tenta outro Claude em recusa (`fallbacks: "default"`).
- `askClaudeModel` tem o mesmo contrato do `askGeminiModel`. O Claude não tem `responseMimeType`: o prompt ganha no fim "Responda apenas com o JSON pedido…" e o parse tira cercas e pega o primeiro `{…}`. O pensamento adaptativo conta no `max_tokens`, por isso o Claude recebe o dobro do teto do Gemini (mínimo 16.000).
- **A chave precisa ser de um workspace.** Chave da organização sem workspace devolve 400 ("not scoped to a workspace"). Ou crie a chave dentro de um workspace no Console, ou guarde o ID dele no secret `ANTHROPIC_WORKSPACE_ID` (vai no cabeçalho `anthropic-workspace-id`).
- **Banco de teste sem deploy:** cabeçalho `X-IA: claude|gemini` + `X-Index-Key` (o mesmo segredo do `/indexar`) força o provedor. Sem a chave certa, é ignorado.
- A tela espera 130 s no conselho (230 s com ⚡): o tempo do Claude mais a refeita no Gemini.

Rotas: `/council` `/brief` `/mente` `/cast` `/orient` `/verdict` `/ask` `/librarian` `/gen` + GET/POST na raiz (estado no D1). Pautas: `GET /pautas?dias=14`, `POST /pautas/filtro`, `POST /pautas/gerar` (cobrada), `POST /pautas/status`, mais o handler `scheduled` (cron diário). Dinorá: `POST /trechos` (ver abaixo). Leitor: `POST /ler/indice`, `POST /ler/pagina` (ver "Leitor").

**`POST /trechos` — material bruto pra Dinorá** (app.heydinora.com, servidor a servidor). Nenhuma IA escreve: só devolve trechos.
- Acesso: cabeçalho `X-Dinora-Key` = secret `DINORA_KEY` (sem ou errada → 403). Pula o portão de origem (vem sem `Origin`), mantém `BODY_MAX`, grava no `log` com rota `/trechos` e tem limite próprio de **300 por dia** na `rl` (chave `dinora`, janela diária UTC → 429).
- Modo tema: `{ "tema": "...", "cats": [...]?, "n": 12 }`. `termosDeBusca` (uma chamada curta no Flash, como o `/cast`) + bm25 na `busca`; `n` é o total de trechos, no máximo 3 por livro; `cats` filtra pelo `catalogoPautas`. Busca primeiro só `rowid`+`livro` e depois o texto dos escolhidos, pra caber nos 10 ms de CPU.
- Modo livro: `{ "livro": "<hash>" }` ou `{ "sorteio": true, "cats": [...]?, "evitar": ["<hash>"] }`. Reusa `trechosPautas` → `resumoPautas` (livro escaneado vem do resumo, `fonte: "resumo"`) e `sorteiaLivro`. Hash fora do catálogo → 404.
- Saída: `{ modo, termos, livros: [{ hash, titulo, autor, cat, fonte, trechos }] }`, cada trecho com no máximo 1200 caracteres. Sem índice, sem catálogo ou busca vazia: `livros: []` com 200.

- **A citação (`quote`) só existe no `/council`.** `/ask` devolve só `resposta`.
- Portão em todas as rotas: allowlist de origem (curl sem `Origin` → 403), 150 chamadas por IP por hora no D1 (→ 429), corpo acima de 3 MB (→ 413). Se o D1 cair, o limite é ignorado e o conselho continua respondendo.
- Tabelas do D1: `state` (sync), `rl` (limite), `log` (uma linha por chamada cobrada: rota, IP, bytes, latência, status, modelo, `tok_in`/`tok_out` nas chamadas do Claude), `pautas` (as 5 do dia) e `config` (`pautas_cats_off`). Fora `state`, todas se criam sozinhas no `ensureSchema`.
- **`maxOutputTokens`:** 3072 por padrão, **8192 no `/council`** (no Claude, `max_tokens` = dobro, mínimo 16.000). Resposta cortada devolve `muito_longo` (lê o `finishReason` do Gemini ou o `stop_reason` do Claude), não um `parse` genérico.

**Ler o log do D1 exige terminal interativo** — o `wrangler` num shell não interativo pede `CLOUDFLARE_API_TOKEN`. Peça ao Rodrigo:
```
npx wrangler d1 execute superlivros-db --remote --command "SELECT datetime(ts/1000,'unixepoch','-3 hours') h, rota, status, ms FROM log ORDER BY ts DESC LIMIT 10"
```

**Gasto do mês por modelo** (tokens do Claude; as linhas do Gemini aparecem com `tok_in` vazio):
```
npx wrangler d1 execute superlivros-db --remote --command "SELECT modelo, COUNT(*) n, SUM(tok_in) tin, SUM(tok_out) tout FROM log WHERE ts > strftime('%s','now','start of month')*1000 GROUP BY modelo"
```
Conta, com os preços conferidos em platform.claude.com/docs/en/about-claude/pricing em **11/10/2026** (US$ por milhão de tokens):
- `claude-sonnet-5-5`: entrada 2, saída 10 → **US$ = (tin × 2 + tout × 10) / 1.000.000**
- `claude-opus-5-6` (e `claude-opus-5-5`, usado até 21/12/2026, mesmo preço): entrada 4, saída 20 → **US$ = (tin × 4 + tout × 20) / 1.000.000**
- `tout` já inclui o pensamento (é cobrado como saída). Cache não está ligado (ver Pendências), então `tin` é tudo preço cheio.

## Pautas (aba + cron)

Todo dia às 6h de São Paulo (`crons = ["0 9 * * *"]`) o `scheduled` sorteia **1 livro** das categorias ligadas e extrai **5 pautas neutras** em duas chamadas no Flash (15 candidatas → o crítico escolhe 5). Espec completa em `docs/pautas-prompt-claude-code.md`. O que morde:

- **O motor não conhece a estante.** Ele baixa `data/catalogo-pautas.json` do site (cache de 6h). Mexeu em `BOOKS` → `python3 scripts/catalogo-pautas.py` e commita `data/`. Livro adicionado pelo app (só no `localStorage`) nunca entra no sorteio.
- **Trechos:** rowids pelo índice (`livro:"<hash>"`), ordenados pelo número do id, fora dos 4% iniciais e 6% finais, 14 espalhados. Sem trecho (escaneado) → `data/catalogo-pautas-texto.ndjson`, lido por busca de texto na linha do livro, **sem parsear os 2 MB** — o plano gratuito dá 10 ms de CPU por chamada. Sem nada → sorteia outro.
- **Idempotente:** se já há pautas `origem='cron'` no dia, o cron não faz nada. Gera manual não bloqueia o cron. Tudo desligado → nada gerado, `log` com `cron:pautas` e status 204.
- `config.pautas_cats_off` guarda as categorias **desligadas**: categoria nova nasce ligada.
- No front, texto do modelo entra só por `textContent` (ao contrário do conselho). Copiar manda `gancho + insight + "— livro, autor"`. Descartada some da lista mas fica no banco.
- **Ler o log do cron** (terminal interativo): `... FROM log WHERE rota='cron:pautas'`.

## Como uma conversa funciona

`startFromOpening()` → `convene()` chama `/cast` e monta a mesa → cartão do curador + barra de confirmação → `startDebate()` trava a mesa e chama `/orient` (cartão de caminhos) → `sendReply()` → `callCouncil()` chama `/council`.

**Dentro de um projeto, a mesa já está sentada:** o projeto não guarda mesa própria; `mesaDoProjeto()` pega a da conversa mais recente e o `newSubject()` a herda (`mesaHerdada`). O botão vira "Perguntar à mesa" e `startFromOpening()` manda a pergunta direto pro `callCouncil()`, sem `/cast`, sem cartão do curador e sem `/orient`. "montar uma mesa nova" (`descartarHerdada`) volta ao fluxo normal. Projeto sem conversa ainda monta do zero.

Pontos que já morderam:
- `selectProject()` chama `newSubject()`, que **zera a thread**. Clicar num projeto no meio de uma conversa avulsa apaga ela.
- A mesa **deduplica por autor**, não por livro. Vários autores têm 2-3 livros na estante; oferecer o mesmo autor duas vezes cria uma mente que nunca fala. Filtre por `norm(autor)`.
- A linha "a mesa tá pensando" é anexada fora da `thread` — **qualquer `renderThread()` apaga ela**.
- `callCouncil` tem timeout de 90s com `AbortController`, tenta no máximo 2 vezes, e distingue timeout de erro real na mensagem.

**A mesa aprende** (`aprenderMesa()` em `startDebate`): compara a mesa que o curador montou (`castIds`) com a que o usuário abriu. Quem ele tirou soma em `tira`, quem ele chamou soma em `chama` — no `localStorage.slos_gosto` (peso 1) e no projeto ativo `ap.gosto` (peso 2). Só vai pro `/cast` quem soma 2 ou mais (`gostoParaCast()`). O cartão do curador mostra o que levou em conta, com "esquecer". Mesa herdada e fixos (📌) não ensinam nada.

**Troca por assunto:** o `/council` devolve `deriva` (tema novo que ninguém da mesa cobre) e `deriva_ids` (livros parecidos, quando o retrieval está ligado; sem ele o front usa `rankMentes`). Vira um cartão `role:'deriva'` com até 3 mentes pra chamar ou "deixa assim". Cartão usado fica `done:true` (não some da thread), pra não oferecer o mesmo tema de novo. Mensagem com @ não gera cartão.

## Banco de teste — rode antes e depois de mexer no motor

`node docs/evals/rodar.mjs <rotulo> [--ia claude|gemini]` roda os 18 casos de `docs/evals/perguntas.json` contra o motor publicado (~US$ 1,50, ~6 min) e grava `docs/evals/<rotulo>/resultados.json`. `node docs/evals/comparar.mjs <a> <b>` gera um HTML lado a lado. Mede acerto da curadoria contra a mesa que o Rodrigo realmente usou (casos `real`), citações literais (a frase existe no dossiê/trechos) e tempo. `--ia` força o provedor do conselho pelo `X-IA` (lê a chave de `.indice/chave`); com Claude a rodada fica em torno de US$ 2,50 (o conselho no Sonnet sai ~US$ 0,07 por caso, a curadoria segue no Gemini). **O VM do Cowork não alcança o `workers.dev`** — isso roda no Terminal do Mac.
