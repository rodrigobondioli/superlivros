# Superlivros — instruções do repo

"A estante que pensa": 307 livros viram 306 conselheiros de IA que sentam numa mesa e discutem o problema do usuário, discordando entre si.

Site estático sem build e sem framework. **Leia este arquivo inteiro antes de tocar em qualquer coisa** — este repo tem armadilhas que quebram o fluxo normal de edição.

---

## ⚠️ A regra que muda tudo: NÃO LEIA o index.html inteiro

`index.html` tem **10,5 MB em 1.256 linhas**. Quase tudo está em duas linhas:

| linha | conteúdo | tamanho |
|---|---|---|
| `const BOOKS = [...]` | 310 livros (capas são arquivos em `capas/<hash>.jpg`, não base64) | **~2,3 MB numa linha só** |
| `const MENTES = [...]` | 306 dossiês | **1,1 MB numa linha só** |

Ler o arquivo com Read estoura o contexto. Grep devolve a linha inteira e faz o mesmo estrago.

**Para inspecionar o código da aplicação, filtre as linhas gigantes:**

```bash
awk 'length($0)<3000' index.html | grep -n "nomeDaFuncao"
awk 'length($0)<3000' index.html | sed -n '1080,1100p'
```

**Para ler os dados, parseie — não leia:**

```bash
python3 -c "
import re,io,json
s=io.open('index.html',encoding='utf-8').read()
B=json.loads(re.search(r'const BOOKS = (\[.*?\]);\n', s, re.S).group(1))
M=json.loads(re.search(r'const MENTES = (\[.*?\]);\n', s, re.S).group(1))
print(len(B),len(M))
"
```

> **Nunca reescreva as duas linhas de dados.** Nenhuma operação deve reserializar `BOOKS` ou `MENTES` — isso reformata 10 MB e destrói o diff. Só se acrescenta item novo por cirurgia de string (ver `docs/pipeline-livros.md`).

## Editar: só por script de substituição exata

Edit/Write em arquivo de 10 MB com linhas de 9 MB é frágil. O fluxo que funciona é um script Python de substituições exatas, que **falha alto** se o alvo não for único:

```python
import io,sys
P=sys.argv[1]
s=io.open(P,encoding='utf-8').read()
def sub(old,new,label):
    global s
    n=s.count(old)
    if n!=1: print('FALHOU (%d): %s'%(n,label)); sys.exit(1)
    s=s.replace(old,new); print('ok:',label)

sub("""trecho exato atual""", """trecho novo""", 'o que isso faz')

io.open(P,'w',encoding='utf-8').write(s)
```

Rodar o script é tudo ou nada: se um alvo não casar exatamente uma vez, ele aborta sem gravar. Isso já evitou vários estragos — mantenha.

## Verificar antes de entregar — sempre os dois passos

**1. O JS ainda parseia:**
```bash
python3 -c "
import io,re
s=io.open('index.html',encoding='utf-8').read()
io.open('/tmp/chk.js','w',encoding='utf-8').write(re.findall(r'<script>(.*?)</script>',s,re.S)[0])
" && node --check /tmp/chk.js
```

**1b. Os testes automatizados:** `node --test testes/*.test.mjs` (motor das pautas com SQLite real e Gemini simulado; aba Pautas com Playwright achado em `~/Developer/*/node_modules` ou `PW_MODULO=`).

**2. Teste headless com Playwright.** Chromium em `/opt/pw-browsers/chromium` (ou o do sistema). Carregue `file://.../index.html`, monte o estado direto nas globais (`mesa`, `thread`, `projects`, `active`, `mesaLocked`), chame as funções e verifique o resultado. Sempre capture `pageerror`.

> **Lição cara, aprendida na marra:** testar que um elemento *existe no DOM* não prova nada. Um botão foi entregue "testado" e estava invisível na tela onde o usuário precisava dele, porque vivia dentro de uma `<section>` com `display:none`. **Teste visibilidade e posição**, não presença:
> ```js
> const r = el.getBoundingClientRect();
> ({ visivel: !!el.offsetParent && r.height>0, dentroDaTela: r.bottom<=innerHeight })
> ```
> E prefira `page.click(seletor)` de verdade a chamar a função por dentro.

## Publicar — quem publica é o Rodrigo

**Site** (a Hostinger publica sozinha a cada push em `main`; app Node `superlivros.rodrigobondioli.com`, servido pelo `server.js` sem dependências, que só entrega as páginas, `capas/` e `data/`):
```
cd ~/Developer/superlivros && git add -A && git commit -m "mensagem" && git push
```

**Motor** (Cloudflare Worker):
```
cd ~/Developer/superlivros && npx wrangler deploy
```

São dois comandos separados: mexeu em `index.html` → `git push`. Mexeu em `worker/worker.js` → `wrangler deploy`. Mexeu nos dois → os dois.

> Deixe o código pronto e **entregue os comandos**. Publicação em produção é decisão dele.

**Sempre `git --no-optional-locks`** em leitura (`status`, `diff`, `log`). Sem isso sobra um `.git/index.lock` que trava o git dele. Conserto: `rm -f .git/index.lock`.

---

## Mapa do repo

| arquivo | tamanho | o que é |
|---|---|---|
| `index.html` | 10,5 MB | **o site em produção** |
| `worker/worker.js` | 37 KB | **o motor** |
| `wrangler.toml` | — | deploy do motor: nome, `main`, compat date, bindings do D1, cron das pautas |
| `scripts/catalogo-pautas.py` | — | gera `data/catalogo-pautas.json` (+ `-texto.ndjson`) a partir de `BOOKS`; rodar ao mexer na estante |
| `data/` | 2,3 MB | catálogo publicado pelo site e lido pelo motor (pautas) |
| `testes/` | — | `node --test testes/*.test.mjs` — motor das pautas, Claude no motor e `/trechos` com SQLite real + Gemini/Anthropic simulados, e a aba com Playwright. `fumaca-gemini.mjs` (fora do `--test`, pago) chama as rotas de verdade |
| `classic.html` | 9,5 MB | interface antiga; tem o sync D1 funcionando e é a única que chama `/gen` |
| `os.html` | 223 KB | variante; chama só `/council` |

**Anatomia do `index.html`:** `<style>` (CSS) → `<body>` (markup) → as duas linhas de dados → ~700 linhas de JS da aplicação, que é o que se edita.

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

## Leitor (livro inteiro, scroll contínuo, EN · PT · EN+PT)

Botão lima "📖 Ler o livro" na gaveta (`lrCtaHTML`, logo abaixo do `bkhero`; vira "Continuar lendo · X%") abre `#lr` em tela cheia. Cada trecho do índice (~1.800 caracteres) é um **bloco**; o livro é um fluxo único de blocos dentro de `#lrscroll`.

**Motor**
- `POST /ler/indice {livro}` → `{rs}`: rowids na ordem do livro (`rowidsDoLivro`, a mesma consulta do `trechosPautas`). Sem `TRECHOS` ou livro escaneado → `rs: []` e a tela diz "PDF escaneado".
- `POST /ler/pagina {r, ant, traduzir}` → `{txt, ingles, trad, trad_erro?}`. Com `ant`, tira do começo a sobreposição com o anterior (`tiraSobreposicao`; nos dados reais acha 100% dos pares). Sem `ant` (primeiro bloco do livro), `cortaComeco` pula até a primeira frase inteira (nos primeiros 600 caracteres) se o bloco começa no meio de uma (minúscula; é o caso de 300 dos 329 livros); se já começa numa frase, fica.
- Só portão de origem, fora da `CUSTA`: ler é de graça. Tradução nova chama o Flash, grava na tabela `traducao` do banco `TRECHOS` (cache eterno por rowid), tem limite de 400/hora por IP (`rl`, chave `ler:<ip>`) e vai pro `log` como `/ler/traduz`.
- Rota desconhecida dá 404. Antes ela caía no sync de estado e **gravava o corpo em `state`** (linha `default`).

**Front**
- Abre no bloco salvo + 3. Um `IntersectionObserver` em cada sentinela (`#lrsentTop`, `#lrsentBot`, margem de 900px) carrega mais 3; em cima, segurando a posição. Bloco carregado nunca é rebuscado (`lrPag` por rowid + `lrVoando`).
- **Não quebre a âncora:** toda mudança de DOM passa por `lrSegura(fn)`, que mantém o ponto lido (fração `f` do bloco na linha de leitura) no mesmo lugar, mesmo se o próprio bloco mudar de altura (tradução chegou) ou se entrar bloco em cima. `#lrsentBot` tem `min-height:100vh` enquanto o livro continua: sem essa folga o navegador não consegue rolar até o ponto salvo nem compensar o que entra em cima (bug que já aconteceu). A mesma folga vale em cima: `lrFolgaTopo` dá ao `#lrsentTop` a altura da linha de leitura quando o fluxo começa num bloco do meio, pra que esse bloco possa descer até a linha. Sem ela o `scrollTop` (que não fica negativo) não alcança, o `lrSegura` preserva a fração errada e a posição salva nasce torta (teste 12c). No começo do livro a folga é zero, e some quando o carregamento de cima chega no bloco 1. No topo do começo do livro o `lrSegura` não compensa nada: o começo fica parado quando o bloco 1 cresce (a tradução chegou).
- Linha de leitura = **40% da altura** da área de leitura (`lrOff()`, `LR_FRAC`). É por ela que se salva (`slos_leitura {hash:{i,n,f,ts}}`, debounce de 500ms), se volta, se marca (🔖) e se mede a %. Mesma régua pra salvar e pra voltar: reabrir mostra a mesma tela, sem escorregar. **Não volte pro topo:** com a linha a 72px do topo, o "você parou aqui" caía na primeira linha da tela, acima de onde a pessoa lia (caso real do Rodrigo em 30/11/2026 no *#100M Offers*: salvo a 12% do bloco, lendo a 57%; teste 12d).
- Reabrir rola até o ponto e mostra por 3 s a linha lima "você parou aqui" (`top` em % do bloco).
- Idioma em `slos_lerlang`: `en` (só original), `pt` (só tradução, padrão) ou `enpt` (cada bloco é uma linha de grid, original | tradução; no celular empilha). Tradução só de bloco que está na tela: observer próprio + `lrNaTela` na hora de pedir, porque o observer pode estar um passo atrás. Enquanto não chega, PT mostra o original esmaecido com "traduzindo…". Livro em português → classe `ptlivro`: no lugar do seletor aparece a etiqueta fixa "livro em português" (`#lrptlab`), porque o arquivo é a edição brasileira e não há original em inglês (o motor só traduz EN→PT; é o caso do *#100M Offers*). Pra não piscar, `lrMonta` põe a classe `decidindo` (seletor e etiqueta com `visibility:hidden`, ocupando o lugar) e o `lrAbreEm` tira depois de decidir o idioma (teste 10 vigia cada quadro). A decisão (`lrPareceLivroPT`, nos blocos carregados ao abrir) exige **prova de português**: soma as mesmas palavras comuns do `emIngles` do motor e pede `pt >= 12` e `pt > 2×en`. Não basta "nenhum bloco veio `ingles:true`": índice, sumário e bibliografia de livro inglês também vêm `false` (poucas palavras comuns), e o seletor sumia (teste 10b). Calibrado nos 331 livros de `.indice/trechos.ndjson`: 0 posições de livro inglês viram PT, 91% das posições de livro português são reconhecidas. Nas outras o seletor aparece, sem estrago, porque o texto é o mesmo nos três modos.
- Rodapé: barra fina + "X%". Clicar pula (`lrIrPara`: rola se o bloco já está carregado, senão remonta o fluxo lá). Esc fecha. Setas, espaço e PageUp/Down rolam, mesmo com o foco num botão do topo.
- **Marcadores 🔖:** o botão 🔖 do topo salva o ponto da linha de leitura em `slos_marcadores {hash:[{id,r,pg,n,f,ts,trecho}]}` (no backup), um por bloco. `f` é a fração do bloco na linha de leitura; marcador antigo, sem `f`, vale o começo do bloco. Aparece um 🔖 na margem, na altura de `f`, e clicar nele remove. Na gaveta, acordeão "Marcadores · N" (`mpSecaoHTML`) antes de "Marcações".
- **Ir ao marcador:** botão "↪ marcador" no topo (`#lrbmir`, só "↪ N" no celular), escondido sem marcador (`lrBmAtualiza`, chamado em `lrMonta`, ao marcar e ao tirar). Com 1 marcador pula direto (`lrBmVai` → `lrIrPara(i, f, {bm:1})`); com vários abre a lista `#lrbmmenu` na ordem do livro ("X% trecho…"). Esc e clique fora fecham a lista antes do leitor, e as teclas de rolagem não valem dentro dela. Ao chegar, `lrMostraParou(i, f, '🔖 marcador')` mostra a linha lima por 3 s no ponto. O "abrir no livro" da gaveta (`mpAbrir`) passa `f` e `bm` pro `abrirLeitor` e cai no mesmo lugar, com a mesma linha (teste 9b).
- **Marca-texto:** com o leitor aberto (e só aí) escuta `selectionchange`. Seleção de 3+ caracteres dentro de **uma** `.lrtxt` (cada coluna tem `data-lado="orig"|"trad"`) mostra "✎ marcar" (`#lrmkbtn`, `mousedown` com `preventDefault`). Grava em `slos_marcas {hash:[{id, r, pg, n, lado, txt, ts}]}` sem duplicar. `mkPinta` pinta como `<mark data-mk>`: `txt` exato, senão regex com `\s+`; o resto passa por `esc`. Clicar numa marca → "desmarcar"; Esc fecha o botão antes do leitor. "abrir no livro" rola até o bloco com a marca piscando 2 s (`.lrflash`), e troca pra EN+PT se o lado da marca não aparece no idioma atual.
- Na gaveta, marcas e marcadores mostram a posição em % (não há mais página). Copiar: `“texto” — título, autor (X% do livro)`. Fechar o leitor e apagar chamam `gavetaAtualiza()`, que re-renderiza a gaveta guardando a rolagem e o que estava digitado.
- **Lendo agora** (primeira linha da Estante, antes de Favoritos e das categorias): sai de `slos_leitura`. Entra quem tem posição salva com `lrPct(i,n)` entre 1% e 97% (a mesma conta do "Continuar lendo"), `ts` mais recente primeiro, no máximo 8 (`lendoLista`), com scroll horizontal só na linha. 98%+ sai sozinho. O "×" do card (hover no desktop; sempre visível e pequeno no celular) e o link "tirar de Lendo agora" da gaveta (ao lado do Continuar lendo) gravam `slos_lendo_off {hash: ts}` e mostram o toast com desfazer (`toastDesfaz`). Se o `ts` da leitura ficar mais novo que o da saída, o livro volta. Só aparece com a busca vazia, categoria "Todas" e aba Todos (`lendoMostra`); sem livro em leitura não aparece nada. O card é o da estante (largura copiada da coluna da grade por `lendoLargura`, com `ResizeObserver`) com barra lima embaixo da capa e "X%". O clique é dividido: a capa (`.lendocapa`) abre direto o `abrirLeitor` na posição salva; o título e o autor (`.lendometa`) abrem a gaveta (`openBook`). Antes o card inteiro abria o leitor e não havia caminho até a gaveta pela linha. `lrFecha` chama `lendoAtualiza()`, que refaz só a linha `#lendo` (a rolagem da estante não pula).
- **iPad e toque** (14/12/2026): `A−/A+` só somem abaixo de 560px (iPad em retrato tem 744–834px). Com `pointer:coarse`, botões do topo têm 44px e a barra de progresso 34px. O "✎ marcar" vai **embaixo** da seleção no toque, porque em cima fica o menu nativo do iOS, e responde em `touchend` com `touchstart` em `preventDefault` (senão o toque apaga a seleção antes do clique). A lista de marcadores fecha em `pointerdown` (tocar no texto não gera `mousedown` no iOS). A posição é salva também em `visibilitychange`/`pagehide`, porque o Safari mata a aba sem aviso. Tema de leitura 🌗 (escuro, sépia, claro) em `slos_lertema`: só o `#lr` troca as variáveis de cor. Metas de tela cheia ao "Adicionar à Tela de Início" e `env(safe-area-inset-*)` no topo e no rodapé.
- Testes: `testes/leitor-motor.test.mjs`, `testes/leitor-front.test.mjs`, `testes/marcas-front.test.mjs`, `testes/lendo-front.test.mjs`.

## Estado do usuário

Tudo em `localStorage`, 13 chaves no backup (`LS_KEYS`) com prefixo `slos_`. Sem conta, sem servidor. Gravação passa por `lsSet()`, que avisa na tela se a cota estourar. Tem backup/restaurar em JSON na lateral.

**Sync do leitor entre aparelhos (14/12/2026)** — só o leitor sincroniza: `slos_leitura`, `slos_marcas`, `slos_marcadores`, `slos_lendo_off` e `slos_apagados` (`SYNC_KEYS`). Projetos, conversas e o resto continuam só no navegador. `POST /leitura/sync {cod, dados}` no motor junta e devolve (`juntaLeitor`): posição com `ts` mais novo; marcas e marcadores por união de `id`, tirando os `apagados` (marca ou marcador tirado grava `{id: ts}` em `slos_apagados` via `syncApagou`, senão o outro aparelho devolve); `lendo_off` pela ação mais nova em módulo (desfazer grava `-ts`). Sem conta: o código `slos_synccod` (24 letras/números) é a chave da linha em `leitura_sync` no D1. Liga em "⇅ sincronizar" na lateral e abre o link `…/#sync=<código>` no outro aparelho. Quando sincroniza: `lsSet` numa dessas chaves agenda (2,5 s), ao voltar ao app, ao sair (`keepalive`) e ao abrir um livro (`syncAntesDeAbrir` espera até 2,5 s se faz mais de 20 s, pra abrir onde o outro aparelho parou). Chave que mudou enquanto a resposta voltava não é sobrescrita: manda de novo. Limite de 600 por IP por hora. Testes: `testes/leitura-sync.test.mjs`. O `classic.html` segue com o sync antigo dele na raiz.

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

## Adicionar livro novo

Dois caminhos, propósitos diferentes — ver `docs/pipeline-livros.md`.

## Pendências conhecidas

1. `/ask` não aceita `images[]` — o front já manda, o Worker precisa do patch.
2. **Retrieval** — no plano gratuito, com busca por texto no D1 (FTS5), não Vectorize. Código pronto e testado, trechos extraídos; falta o Rodrigo ligar (`docs/plano-retrieval.md`, bloco "Estado"). **O Rodrigo não vai assinar Workers Paid** — não proponha nada que dependa dele.
3. Saída do modelo entra no DOM sem sanitização (é proposital para permitir `<b>`, mas é HTML livre).
4. Custo por turno cresce sem controle: `/council` remonta dossiês + histórico inteiros a cada turno, sem cache. **Cache de prompt do Claude não foi ligado** (out/2026): dá pra separar o prompt em blocos sem mudar o texto, mas a parte que se repete entre turnos é pequena, porque os trechos do retrieval (que mudam a cada pergunta) estão grudados em cada dossiê e o `@` (DIRECIONADO) entra antes do contexto. Pra valer a pena: no `councilPrompt`, mover os trechos e a linha DIRECIONADO pra depois dos dossiês (instruções + contexto + dossiês viram o bloco com `cache_control`; trechos + conversa vão no bloco seguinte). Isso muda a ordem do prompt, então passa pelo banco de teste antes. Leitura de cache no Sonnet 5.5/Opus 5.6 custa 5% da entrada.
5. ~~Não existe avaliação~~ → `docs/evals/` (ver "Banco de teste"). O baseline precisa ser rodado no Mac antes de ligar o retrieval.
6. `classic.html` (9,5 MB) — decidir se fica.
