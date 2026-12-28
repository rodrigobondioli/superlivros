# Superlivros — instruções do repo

"A estante que pensa": 307 livros viram 306 conselheiros de IA que sentam numa mesa e discutem o problema do usuário, discordando entre si.

Site estático sem build e sem framework. **Leia este arquivo inteiro antes de tocar em qualquer coisa** — este repo tem armadilhas que quebram o fluxo normal de edição.

---

## Leia antes de mexer

Obrigatório quando a tarefa tocar o assunto. Mudança no comportamento atualiza o arquivo do assunto.

| Assunto | Arquivo |
|---|---|
| Motor (Worker), rotas, provedores, pautas, como uma conversa funciona e banco de teste | `docs/claude-motor.md` |
| Leitor, marcadores, marca-texto e "Lendo agora" | `docs/claude-leitor.md` |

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

## Estado do usuário

Tudo em `localStorage`, 13 chaves no backup (`LS_KEYS`) com prefixo `slos_`. Sem conta, sem servidor. Gravação passa por `lsSet()`, que avisa na tela se a cota estourar. Tem backup/restaurar em JSON na lateral.

**Sync do leitor entre aparelhos (14/12/2026)** — só o leitor sincroniza: `slos_leitura`, `slos_marcas`, `slos_marcadores`, `slos_lendo_off` e `slos_apagados` (`SYNC_KEYS`). Projetos, conversas e o resto continuam só no navegador. `POST /leitura/sync {cod, dados}` no motor junta e devolve (`juntaLeitor`): posição com `ts` mais novo; marcas e marcadores por união de `id`, tirando os `apagados` (marca ou marcador tirado grava `{id: ts}` em `slos_apagados` via `syncApagou`, senão o outro aparelho devolve); `lendo_off` pela ação mais nova em módulo (desfazer grava `-ts`). Sem conta: o código `slos_synccod` (24 letras/números) é a chave da linha em `leitura_sync` no D1. Liga em "⇅ sincronizar" na lateral e abre o link `…/#sync=<código>` no outro aparelho. Quando sincroniza: `lsSet` numa dessas chaves agenda (2,5 s), ao voltar ao app, ao sair (`keepalive`) e ao abrir um livro (`syncAntesDeAbrir` espera até 2,5 s se faz mais de 20 s, pra abrir onde o outro aparelho parou). Chave que mudou enquanto a resposta voltava não é sobrescrita: manda de novo. Limite de 600 por IP por hora. Testes: `testes/leitura-sync.test.mjs`. O `classic.html` segue com o sync antigo dele na raiz.

## Adicionar livro novo

Dois caminhos, propósitos diferentes — ver `docs/pipeline-livros.md`.

## Pendências conhecidas

1. `/ask` não aceita `images[]` — o front já manda, o Worker precisa do patch.
2. **Retrieval** — no plano gratuito, com busca por texto no D1 (FTS5), não Vectorize. Código pronto e testado, trechos extraídos; falta o Rodrigo ligar (`docs/plano-retrieval.md`, bloco "Estado"). **O Rodrigo não vai assinar Workers Paid** — não proponha nada que dependa dele.
3. Saída do modelo entra no DOM sem sanitização (é proposital para permitir `<b>`, mas é HTML livre).
4. Custo por turno cresce sem controle: `/council` remonta dossiês + histórico inteiros a cada turno, sem cache. **Cache de prompt do Claude não foi ligado** (out/2026): dá pra separar o prompt em blocos sem mudar o texto, mas a parte que se repete entre turnos é pequena, porque os trechos do retrieval (que mudam a cada pergunta) estão grudados em cada dossiê e o `@` (DIRECIONADO) entra antes do contexto. Pra valer a pena: no `councilPrompt`, mover os trechos e a linha DIRECIONADO pra depois dos dossiês (instruções + contexto + dossiês viram o bloco com `cache_control`; trechos + conversa vão no bloco seguinte). Isso muda a ordem do prompt, então passa pelo banco de teste antes. Leitura de cache no Sonnet 5.5/Opus 5.6 custa 5% da entrada.
5. ~~Não existe avaliação~~ → `docs/evals/` (ver "Banco de teste"). O baseline precisa ser rodado no Mac antes de ligar o retrieval.
6. `classic.html` (9,5 MB) — decidir se fica.
