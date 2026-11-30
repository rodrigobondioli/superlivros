// Marca-texto do leitor e secao "Marcacoes" da gaveta, com Playwright de verdade e o motor simulado.
//   node --test testes/marcas-front.test.mjs
// Seleciona trecho com Range de verdade, clica com page.click, confere visibilidade e posicao.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PAGINA = pathToFileURL(path.join(RAIZ, "index.html")).href;

async function pegaPlaywright() {
  const cands = [process.env.PW_MODULO, path.join(RAIZ, "node_modules/playwright")];
  const dev = path.join(os.homedir(), "Developer");
  try { for (const d of fs.readdirSync(dev)) cands.push(path.join(dev, d, "node_modules/playwright")); } catch (e) {}
  const erros = [];
  for (const c of cands.filter(Boolean)) {
    if (!fs.existsSync(path.join(c, "package.json"))) continue;
    try { const m = await import(pathToFileURL(path.join(c, "index.mjs")).href); const browser = await m.chromium.launch(); return { browser, de: c }; }
    catch (e) { erros.push(c + ": " + String(e.message || e).split("\n")[0]); }
  }
  throw new Error("Playwright nao encontrado ou sem Chromium instalado.\n" + erros.join("\n") + "\nRode: npm i -D playwright && npx playwright install chromium   (ou PW_MODULO=...)");
}

const N = 10, RS = Array.from({ length: N }, (_, k) => 700 + k * 2);
let hashComTexto = "";
async function instala(page) {
  await page.route(/\/ler\/(indice|pagina)$/, async (route) => {
    const r = route.request(); const b = JSON.parse(r.postData() || "{}");
    const ok = (obj, status) => route.fulfill({ status: status || 200, contentType: "application/json", headers: { "Access-Control-Allow-Origin": "*" }, body: JSON.stringify(obj) });
    if (r.url().endsWith("/indice")) return ok({ rs: b.livro === hashComTexto ? RS : [] });
    const i = RS.indexOf(b.r); if (i < 0) return ok({ error: "x" }, 404);
    return ok({ ingles: true, txt: `ORIGINAL ${i + 1}. The value of the work is in what you do with it.\n\nSecond paragraph of page ${i + 1} & <tags>.`, trad: b.traduzir ? `TRADUCAO ${i + 1}. O valor do trabalho está no que você faz com ele.\n\nSegundo parágrafo.` : "" });
  });
}
const caixa = (page, sel) => page.$eval(sel, (el) => { const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); return { visivel: cs.display !== "none" && cs.visibility !== "hidden" && (!!el.offsetParent || cs.position === "fixed") && r.height > 0 && r.width > 0, dentroDaTela: r.top >= 0 && r.left >= 0 && r.bottom <= innerHeight && r.right <= innerWidth, top: r.top, left: r.left, right: r.right, bottom: r.bottom, cx: r.left + r.width / 2 }; });
const visivel = async (page, sel) => (await page.$(sel)) ? (await caixa(page, sel)).visivel : false;
const naFrente = (page, sel) => page.$eval(sel, (el) => { const r = el.getBoundingClientRect(); const t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !!t && (t === el || el.contains(t)); });
const marcas = (page) => page.evaluate((h) => (JSON.parse(localStorage.getItem("slos_marcas") || "{}")[h] || []), hashComTexto);
/* seleciona `trecho` dentro do primeiro no de texto que o contem, no seletor dado; devolve o retangulo da selecao */
const seleciona = (page, sel, trecho) => page.evaluate(([sel, trecho]) => {
  const root = document.querySelector(sel); const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let n; while ((n = w.nextNode())) { const i = n.data.indexOf(trecho); if (i >= 0) { const rg = document.createRange(); rg.setStart(n, i); rg.setEnd(n, i + trecho.length); const s = getSelection(); s.removeAllRanges(); s.addRange(rg); const r = rg.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, cx: r.left + r.width / 2 }; } }
  throw new Error("trecho nao achado: " + trecho);
}, [sel, trecho]);
const esperaBotao = (page, id, on = true) => page.waitForFunction(([id, on]) => { const b = document.getElementById(id); return !!b && b.classList.contains("on") === on; }, [id, on], { timeout: 3000 });
const topo = (page) => page.evaluate(() => { const t = lrBlocoTopo(); return t ? t.i : null; });   // a linha de leitura do app

let browser, page, erros = [];
before(async () => {
  ({ browser } = await pegaPlaywright());
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await context.addInitScript(() => { Object.defineProperty(navigator, "clipboard", { value: { writeText: (t) => { window.__copiado = t; return Promise.resolve(); } }, configurable: true }); });
  page = await context.newPage();
  page.on("pageerror", (e) => erros.push(String(e)));
  page.on("console", (m) => { if (m.type() === "error" && !/ERR_FILE_NOT_FOUND|Failed to load resource/.test(m.text())) erros.push("console: " + m.text()); });
  await page.goto(PAGINA);
  await page.evaluate(() => { ["slos_marcas", "slos_leitura", "slos_lerfs", "slos_marcadores"].forEach((k) => localStorage.removeItem(k)); localStorage.setItem("slos_lerlang", "enpt"); });
  await page.reload();
  await page.waitForSelector(".bk");
  hashComTexto = await page.evaluate(() => BOOKS[0].hash);
  await instala(page);
  await page.evaluate(() => openBook(0));
  await page.click("#lrcta .lrabre");
  await page.waitForSelector('.lrbloco[data-i="0"] .lrcel.tr .lrtxt[data-lado="trad"]');
});
after(async () => { if (browser) await browser.close(); });

test("1. selecionar no original mostra '✎ marcar' em cima da selecao; clicar marca e limpa a selecao", async () => {
  assert.equal(await page.$eval('.lrbloco[data-i="0"] .lrcel.or .lrtxt', (e) => e.dataset.lado), "orig");
  assert.equal(await page.$eval('.lrbloco[data-i="0"] .lrcel.tr .lrtxt', (e) => e.dataset.lado), "trad");
  const r = await seleciona(page, '.lrbloco[data-i="0"] .lrcel.or .lrtxt', "value of the work");
  await esperaBotao(page, "lrmkbtn");
  const b = await caixa(page, "#lrmkbtn");
  assert.ok(b.visivel && b.dentroDaTela, "botao na tela: " + JSON.stringify(b));
  assert.ok(b.bottom <= r.top + 1 && r.top - b.bottom < 20, "logo acima da selecao: " + JSON.stringify([b, r]));
  assert.ok(Math.abs(b.cx - r.cx) < 2, "centralizado na selecao");
  assert.ok(await naFrente(page, "#lrmkbtn"));
  assert.equal(await page.$eval("#lrmkbtn", (e) => getComputedStyle(e).backgroundColor), "rgb(231, 249, 154)");
  await page.click("#lrmkbtn");
  assert.equal(await page.$eval('.lrbloco[data-i="0"] .lrcel.or mark', (e) => e.textContent), "value of the work");
  assert.equal(await page.evaluate(() => getSelection().toString()), "", "selecao limpa");
  assert.equal(await visivel(page, "#lrmkbtn"), false, "botao some");
  const m = await marcas(page);
  assert.equal(m.length, 1);
  assert.deepEqual({ r: m[0].r, pg: m[0].pg, lado: m[0].lado, txt: m[0].txt }, { r: RS[0], pg: 0, lado: "orig", txt: "value of the work" });
  assert.ok(m[0].id && m[0].ts);
  const bg = await page.$eval('.lrbloco[data-i="0"] .lrcel.or mark', (e) => getComputedStyle(e).backgroundColor);
  assert.equal(bg, "rgba(231, 249, 154, 0.26)");
  assert.equal(await page.$eval('.lrbloco[data-i="0"] .lrcel.or .lrtxt', (e) => e.innerHTML.includes("&amp; &lt;tags&gt;")), true, "o resto do texto continua escapado");
});

test("2. nao duplica a mesma marca; selecao curta ou entre as duas colunas nao mostra o botao", async () => {
  await seleciona(page, '.lrbloco[data-i="0"] .lrcel.or .lrtxt', "is in what");   // no de texto depois do <mark> tambem vale
  await esperaBotao(page, "lrmkbtn");
  await page.evaluate(() => getSelection().removeAllRanges());
  await esperaBotao(page, "lrmkbtn", false);
  // repete exatamente a mesma: seleciona o texto do <mark>
  await seleciona(page, '.lrbloco[data-i="0"] .lrcel.or mark', "value of the work");
  await esperaBotao(page, "lrmkbtn");
  await page.click("#lrmkbtn");
  assert.equal((await marcas(page)).length, 1, "a mesma marca nao duplica");
  await seleciona(page, '.lrbloco[data-i="0"] .lrcel.or .lrtxt', "is");
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(await visivel(page, "#lrmkbtn"), false, "2 caracteres nao vale");
  await page.evaluate(() => { const a = document.querySelector('.lrbloco[data-i="0"] .lrcel.or .lrtxt').lastChild, b = document.querySelector('.lrbloco[data-i="0"] .lrcel.tr .lrtxt').firstChild; const rg = document.createRange(); rg.setStart(a, 2); rg.setEnd(b, 5); const s = getSelection(); s.removeAllRanges(); s.addRange(rg); });
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(await visivel(page, "#lrmkbtn"), false, "pegando as duas colunas nao vale");
  await page.evaluate(() => getSelection().removeAllRanges());
});

test("3. marca na traducao; rolar pro fim e reabrir mantem as marcas", async () => {
  await seleciona(page, '.lrbloco[data-i="0"] .lrcel.tr .lrtxt', "valor do trabalho");
  await esperaBotao(page, "lrmkbtn");
  await page.click("#lrmkbtn");
  assert.equal(await page.$eval('.lrbloco[data-i="0"] .lrcel.tr mark', (e) => e.textContent), "valor do trabalho");
  assert.equal((await marcas(page)).filter((m) => m.lado === "trad").length, 1);
  await page.$eval("#lrscroll", (sc) => { sc.scrollTop = sc.scrollHeight; });   // rola pro fim
  await page.waitForFunction(() => document.querySelector('.lrbloco[data-i="9"] .lrtxt'));
  assert.equal(await page.$$eval('.lrbloco[data-i="9"] mark', (e) => e.length), 0, "no fim do livro, sem marcas");
  await page.keyboard.press("Escape");                     // fecha e reabre: o fluxo e montado de novo
  await page.click("#lrcta .lrabre");
  await page.waitForSelector('.lrbloco[data-i="0"] .lrcel.tr mark');
  await page.$eval("#lrscroll", (sc) => { sc.scrollTop = 0; });
  await page.waitForSelector(".lrparou", { state: "detached", timeout: 5000 });
  assert.deepEqual(await page.$$eval("#lr mark", (e) => e.map((x) => x.textContent)), ["value of the work", "valor do trabalho"]);
});

test("4. clicar numa marca mostra 'desmarcar' em cima dela; Esc fecha o botao e nao o leitor; clicar fora fecha", async () => {
  await page.click('.lrbloco[data-i="0"] .lrcel.or mark');
  await esperaBotao(page, "lrdesbtn");
  const d = await caixa(page, "#lrdesbtn"), mk = await caixa(page, '.lrbloco[data-i="0"] .lrcel.or mark');
  assert.ok(d.visivel && d.dentroDaTela && d.bottom <= mk.top + 1 && Math.abs(d.cx - mk.cx) < 2, "em cima da marca: " + JSON.stringify([d, mk]));
  assert.ok(await naFrente(page, "#lrdesbtn"));
  assert.equal(await visivel(page, "#lrmkbtn"), false);
  await page.keyboard.press("Escape");
  assert.equal(await visivel(page, "#lrdesbtn"), false, "Esc fechou o botao");
  assert.equal(await page.$eval("#lr", (e) => e.classList.contains("on")), true, "o leitor continua aberto");
  await page.click('.lrbloco[data-i="0"] .lrcel.or mark');
  await esperaBotao(page, "lrdesbtn");
  await page.mouse.click(640, 700);   // clique fora, no corpo do leitor
  assert.equal(await visivel(page, "#lrdesbtn"), false, "clicar fora fecha");
});

test("5. fechar o leitor re-renderiza a gaveta: secao 'Marcacoes · 2' fechada, abre com a lista, copiar e copiar todas", async () => {
  await page.keyboard.press("Escape");
  assert.equal(await page.$eval("#lr", (e) => e.classList.contains("on")), false);
  const h = await caixa(page, "#accMarcasHead");
  assert.ok(h.visivel, "cabecalho visivel");
  assert.match(await page.textContent("#accMarcasHead"), /Marcações · 2/);
  assert.equal(await page.$eval("#accMarcasBody", (e) => e.hidden), true, "fechada por padrao");
  const cons = await caixa(page, "#accConsHead");
  assert.ok(h.top > cons.top, "depois do Melhor conselho");
  await page.$eval("#accMarcasHead", (e) => e.scrollIntoView());
  await page.click("#accMarcasHead");
  assert.equal(await page.$eval("#accMarcasBody", (e) => e.hidden), false);
  const itens = await page.$$eval("#accMarcas .mkitem", (els) => els.map((e) => ({ tx: e.querySelector(".mktx").textContent, meta: e.querySelector(".mkmeta span").textContent })));
  assert.deepEqual(itens, [{ tx: "value of the work", meta: "10%" }, { tx: "valor do trabalho", meta: "10% · tradução" }]);
  const st = await page.$eval("#accMarcas .mktx", (e) => { const c = getComputedStyle(e); return { fam: c.fontFamily, borda: c.borderLeftColor, w: c.borderLeftWidth }; });
  assert.match(st.fam, /Georgia/); assert.equal(st.borda, "rgb(231, 249, 154)"); assert.equal(st.w, "3px");
  const titulo = await page.evaluate(() => BOOKS[0].titulo + ", " + BOOKS[0].autor);
  await page.click("#accMarcas .mkitem:nth-child(1) .mkmeta a:has-text('copiar')");
  assert.equal(await page.evaluate(() => window.__copiado), `“value of the work” — ${titulo} (10% do livro)`);
  const todas = await caixa(page, "#accMarcas .mkall a"); assert.ok(todas.visivel);
  await page.click("#accMarcas .mkall a");
  assert.equal(await page.evaluate(() => window.__copiado), `“value of the work” — ${titulo} (10% do livro)\n\n“valor do trabalho” — ${titulo} (10% do livro)`);
});

test("6. abrir no livro abre rolado ate o bloco da marca, com a marca em destaque por 2 s", async () => {
  await page.evaluate((h) => { const a = JSON.parse(localStorage.getItem("slos_leitura") || "{}"); a[h] = { i: 6, n: 10, ts: 1 }; localStorage.setItem("slos_leitura", JSON.stringify(a)); }, hashComTexto);
  const a = await caixa(page, "#accMarcas .mkitem:nth-child(1) .mkmeta a:has-text('abrir no livro')");
  assert.ok(a.visivel);
  await page.click("#accMarcas .mkitem:nth-child(1) .mkmeta a:has-text('abrir no livro')");
  await page.waitForFunction(() => document.getElementById("lr").classList.contains("on") && document.querySelector('.lrbloco[data-i="0"] mark.lrflash'));
  const vis = await page.evaluate(() => { const sc = lrScroll().getBoundingClientRect(), r = lrBlocoEl(0).getBoundingClientRect(); return r.top >= sc.top - 1 && r.top < sc.bottom; });
  assert.ok(vis, "abriu com o bloco da marca na tela");
  assert.equal(await page.textContent("#lrpct"), await page.evaluate(() => lrPct(lrBlocoTopo().i, 10) + "%"), "a % e a do ponto de leitura");
  assert.equal(await page.$eval('.lrbloco[data-i="0"] mark.lrflash', (e) => e.textContent), "value of the work", "a marca em destaque");
  await page.waitForFunction(() => !document.querySelector("mark.lrflash"), null, { timeout: 4000 });
});

test("7. desmarcar remove do leitor e a gaveta conta 1 ao fechar; apagar na gaveta zera e mostra o vazio", async () => {
  await page.waitForSelector('.lrbloco[data-i="0"] .lrcel.tr mark');
  await page.click('.lrbloco[data-i="0"] .lrcel.tr mark');
  await esperaBotao(page, "lrdesbtn");
  await page.click("#lrdesbtn");
  assert.equal(await page.$$eval('.lrbloco[data-i="0"] .lrcel.tr mark', (e) => e.length), 0, "sumiu da traducao");
  assert.equal(await page.$$eval('.lrbloco[data-i="0"] .lrcel.or mark', (e) => e.length), 1, "a do original fica");
  assert.equal(await visivel(page, "#lrdesbtn"), false);
  assert.equal((await marcas(page)).length, 1);
  await page.keyboard.press("Escape");
  assert.match(await page.textContent("#accMarcasHead"), /Marcações · 1/);
  await page.click("#accMarcas .mkmeta a:has-text('apagar')");
  assert.match(await page.textContent("#accMarcasHead"), /Marcações · 0/);
  assert.equal(await page.$eval("#accMarcasBody", (e) => e.hidden), false, "o acordeao continua aberto");
  assert.match(await page.textContent("#accMarcasBody"), /Nada marcado ainda\. No leitor, seleciona um trecho e aperta marcar\./);
  assert.deepEqual(await marcas(page), []);
  assert.equal(await page.evaluate((h) => h in JSON.parse(localStorage.getItem("slos_marcas") || "{}"), hashComTexto), false, "livro sem marca sai do objeto");
});

test("8. marca com espacos diferentes do texto (quebra de paragrafo) ainda acha, pela regex", async () => {
  await page.evaluate((h) => localStorage.setItem("slos_marcas", JSON.stringify({ [h]: [{ id: "mx1", r: 700, pg: 0, lado: "orig", txt: "with it. Second paragraph", ts: 1 }] })), hashComTexto);
  await page.click("#lrcta .lrabre");
  await page.waitForSelector('.lrbloco[data-i="0"] .lrcel.or mark');
  assert.equal(await page.$eval('.lrbloco[data-i="0"] .lrcel.or mark', (e) => e.textContent), "with it.\n\nSecond paragraph");
  assert.equal(await page.$eval('.lrbloco[data-i="0"] .lrcel.or mark', (e) => e.dataset.mk), "mx1");
  await page.keyboard.press("Escape");
});

test("8b. marca de um lado que nao aparece no idioma atual: 'abrir no livro' troca pra EN+PT", async () => {
  await page.evaluate((h) => { localStorage.setItem("slos_lerlang", "pt"); localStorage.setItem("slos_marcas", JSON.stringify({ [h]: [{ id: "mo1", r: 700, pg: 0, n: 10, lado: "orig", txt: "value of the work", ts: 1 }] })); }, hashComTexto);
  await page.evaluate(() => { marcasOpen = true; gavetaAtualiza(); });
  await page.click("#accMarcas .mkmeta a:has-text('abrir no livro')");
  await page.waitForSelector('.lrbloco[data-i="0"] .lrcel.or mark');
  assert.equal(await page.evaluate(() => localStorage.getItem("slos_lerlang")), "enpt");
  assert.equal(await page.$eval("#lrlang button.on", (e) => e.dataset.l), "enpt");
  assert.ok((await caixa(page, '.lrbloco[data-i="0"] .lrcel.or mark')).visivel, "a marca do original aparece");
  await page.keyboard.press("Escape");
});

test("9. slos_marcas no backup e nenhum erro na pagina", async () => {
  assert.ok((await page.evaluate(() => LS_KEYS)).includes("slos_marcas"));
  assert.deepEqual(erros, []);
});
