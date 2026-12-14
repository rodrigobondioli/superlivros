# Como um livro novo vira mente

Existem **dois caminhos**, com propósitos diferentes. Não são intercambiáveis.

## Caminho A — o usuário adiciona pelo app (self-service)

Já existe e funciona: Estante → adicionar livro → escolhe PDF/EPUB/DOCX → `extractFileText()` (pdf.js / mammoth / jszip, via CDN) → `POST /mente` no Worker → volta `dominio`, `tese`, `convoque`, `md`, `desc`, `cat` → entra em `userLib` e é mesclado em `BOOKS`/`MENTES`.

Também dá para disparar isso de dentro de uma conversa: o card "Livros que fortaleceriam a mesa" tem o botão **"já tenho o arquivo → sentar na mesa"**, que abre o modal preenchido e, quando a mente fica pronta, **senta ela na mesa aberta** (flag `sentarDepois`).

**Limite:** vive só no `localStorage` daquele navegador. Some se limpar os dados, não existe no celular, capa é gerada (`genCover`), trecho limitado a 7000 chars do começo do arquivo.

## Caminho B — ingestão permanente (entra no arquivo publicado)

É o que produz entrada de qualidade: capa real da página 1, trecho de três janelas do miolo, e dossiê escrito à mão lendo o livro.

**Pasta de entrada:** `Livros em PDF/_Entrada/` no Google Drive dele (`~/Library/CloudStorage/GoogleDrive-.../My Drive/03 - ESTUDOS : CURSOS/Livros em PDF`). Precisa estar conectada à sessão.

**Passos:**

1. **Extrair** — `ingest.py <pdf> <categoria>` gera três arquivos em `~/ing/out/`:
   - `<hash>.jpg` — capa da página 1 via `pdftoppm`, redimensionada para 320px de largura (o padrão das outras)
   - `<hash>.txt` — trecho de ~7000 chars, 3 janelas em 25%/50%/72% do livro, 2 páginas cada (mesmo algoritmo do `extract2.py` original)
   - `<hash>.pack.txt` — INÍCIO (índice/intro) + MEIO + FIM, ~27k chars, **para você ler e escrever o dossiê**

   `hash = md5(categoria + "/" + nomeDoArquivo)`. A categoria entra no hash, então **decida a categoria antes** — mudar depois obriga a recalcular.

2. **Ler o pack e escrever o dossiê.** Este é o passo que não se automatiza; é o que dá valor à estante. Siga exatamente o formato das mentes existentes:
   `**Domínio/lente:**` · `**Tese central:**` · `**Convoque para:**` · `**NÃO convoque para:**` · `**Frameworks/modelos:**` · `**Posições fortes:**` · `**Anti-padrões:**` · `**Passagens-âncora:**`

   O `NÃO convoque para` importa tanto quanto o resto — é o que evita a mente ser chamada para o problema errado.

3. **Inserir** — `insert.py index.html <pasta-assets> meta.json md.txt` acrescenta um objeto no fim de `BOOKS` e outro no fim de `MENTES`, por cirurgia de string (`s.index('];\n', i)`), sem reserializar nada. Aborta se o hash já existir.

   Campos do BOOK: `cat, titulo, autor, autor_norm, hash, has_cover, cover ("capas/<hash>.jpg"), file, desc, muda, ganchos[], txt` — o `insert.py` grava o JPG em `capas/` e põe só o caminho no BOOKS. **Não volte a pôr capa em base64 no index.html.**
   Campos da MENTE: `id (= hash do book), titulo, autor, dominio, tese, convoque, md`

4. **Arquivar** — copie a capa para `Livros em PDF/.capas/<hash>.jpg`, mova o PDF para a pasta da categoria com nome limpo (`Título - Autor.pdf`), e o original para `_Entrada/_processados/`.

5. **Verificar** — `node --check` no JS extraído + Playwright: busca acha o livro, gaveta abre, capa renderiza, contagens subiram.

6. **Indexar o texto (retrieval)** — depois do retrieval ligado, livro novo só usa o texto inteiro se for indexado: `python3 docs/scripts/trechos.py --pdfs "<pasta Livros em PDF>"` (só processa o que falta) e, no Terminal do Mac, `node docs/scripts/indexar.mjs` (só manda os trechos novos).

7. **Catálogo das pautas** — ao adicionar (ou tirar) livro, rode `python3 scripts/catalogo-pautas.py`. Ele regrava `data/catalogo-pautas.json` (hash, título, autor, categoria — é daí que o motor sorteia o livro do dia) e `data/catalogo-pautas-texto.ndjson` (o `txt`/ganchos/muda, usado só quando o livro não tem trechos no índice). Os dois arquivos vão no mesmo commit do `index.html`; o motor guarda o catálogo em cache por 6 horas, então um livro novo pode levar até isso pra entrar no sorteio.

**Ferramentas no Mac:** o `ingest.py` e o `trechos.py` precisam do poppler (`brew install poppler`: `pdftotext`, `pdfinfo`, `pdftoppm`) e o `ingest.py` do Pillow. Instalado em 14/12/2026; o Pillow roda num venv à parte (`python3 -m venv … && pip install pillow`).

**Antes de ingerir, cheque duplicata pelo arquivo também, não só pelo autor.** Compare tamanho e número de páginas com o PDF que já está na pasta da categoria: em 14/12/2026 o *Setting the Table* chegou de novo na `_Entrada`, idêntico (mesmos bytes) ao que já estava na estante, e foi só pro `_processados`.

**PDF que perde as ligaduras (fi, fl, ff).** Confira um trecho do `pdftotext`: se aparecer "nd" no lugar de "find" e "rst" no lugar de "first", o PDF codifica as ligaduras como letras do IPA e o poppler as descarta. O PyMuPDF lê essas letras, e aí basta trocar: ɹ→fi, ʃ→ff, ɽ→ffi, ɻ→fl, ʀ→ffl. Foi o caso do *Ogilvy on Advertising* completo: extraído com PyMuPDF + essa troca, aplicando os mesmos algoritmos do `ingest.py` (trecho) e do `trechos.py` (`limpa` + `corta`).

**Trocar um livro por uma versão melhor do PDF** (ex.: o *Ogilvy on Advertising*, 14/12/2026: a versão antiga era de um site de resumos, 240 páginas e 96 trechos; a nova tem 484 páginas e 242 trechos). Mantenha o mesmo `hash` (mesma categoria e mesmo nome de arquivo), pra posição de leitura, marcas e gosto da mesa continuarem ligados. Mova o PDF antigo pra `_to_delete/` e ponha o novo no lugar com o mesmo nome. No `index.html`, troque por substituição exata só o `txt` do BOOK e o `md` da MENTE (e os ganchos, se quiser), e sobrescreva `capas/<hash>.jpg`. No índice de busca, **apague os trechos antigos antes de mandar os novos**, senão os dois conjuntos se misturam na ordem do livro (mesmos ids `<hash>-<n>`). A tabela `busca` é FTS5 de conteúdo externo, então o apagamento passa por ela:
```
npx wrangler d1 execute superlivros-trechos --remote --command "CREATE TABLE IF NOT EXISTS traducao (r INTEGER PRIMARY KEY, txt TEXT, ts INTEGER); DELETE FROM traducao WHERE r IN (SELECT rowid FROM trechos WHERE livro='<hash>'); INSERT INTO busca(busca, rowid, livro, txt) SELECT 'delete', rowid, livro, txt FROM trechos WHERE livro='<hash>'; DELETE FROM trechos WHERE livro='<hash>';"
```
Depois, os trechos novos entram no fim do `.indice/trechos.ndjson` (nunca apague linhas dele: o `enviados.txt` é uma contagem de linhas) e o `node docs/scripts/indexar.mjs` manda só eles.

**Antes de ingerir, cheque duplicata por autor.** "O Mito do Empreendedor" foi recusado porque é a tradução de "The E-Myth Revisited", que já estava lá — e como a mesa deduplica por autor, a segunda entrada nunca seria convocada.

## Esquema do hash — inconsistência histórica

Os livros antigos não seguem uma regra só: `md5(cat + "/" + file)` bate em 188 dos 305 originais, `md5(file)` em 26, o resto veio de outros lotes. **Não tente derivar o hash de um livro existente** — leia do `BOOKS`. Para livro novo, use `md5(cat + "/" + file)`.
