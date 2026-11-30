// Linha "Lendo agora" no topo da Estante (index.html), com Playwright de verdade e o motor do leitor simulado por page.route().
//   node --test testes/lendo-front.test.mjs
// Acha o Playwright como os outros testes de front: PW_MODULO=..., ./node_modules ou qualquer projeto de ~/Developer.
// Testa visibilidade e posicao (getBoundingClientRect), nao so presenca no DOM.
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

/* motor do leitor simulado: todo livro tem 40 blocos */
const N = 40, RS = Array.from({ length: N }, (_, k) => 700 + k);
const FRASE = "The value of the work is in what you do with it, and this is not a small thing at all. ";
async function instala(page) {
  await page.route(/\/ler\/(indice|pagina)$/, async (route) => {
    const r = route.request(); const u = new URL(r.url()); const b = JSON.parse(r.postData() || "{}");
    const ok = (obj) => route.fulfill({ status: 200, contentType: "application/json", headers: { "Access-Control-Allow-Origin": "*" }, body: JSON.stringify(obj) });
    if (u.pathname.endsWith("/indice")) return ok({ rs: RS });
    const i = RS.indexOf(b.r);
    return ok({ txt: `BLOCO ${i + 1}. ` + FRASE.repeat(16), ingles: true, trad: b.traduzir ? `TRADUCAO ${i + 1}. ` + FRASE.repeat(16) : "" });
  });
}
const caixa = (page, sel) => page.$eval(sel, (el) => { const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); return { visivel: cs.display !== "none" && cs.visibility !== "hidden" && (!!el.offsetParent || cs.position === "fixed") && r.height > 0 && r.width > 0, dentroDaTela: r.top >= 0 && r.left >= 0 && r.bottom <= innerHeight && r.right <= innerWidth, top: r.top, left: r.left, right: r.right, bottom: r.bottom, w: r.width, h: r.height, opacidade: +cs.opacity }; });
const visivel = async (page, sel) => (await page.$(sel)) ? (await caixa(page, sel)).visivel : false;
const naLinha = (page) => page.$$eval("#lendo .bkwrap.lendo", (els) => els.map((e) => e.dataset.h));
const espera = (ms) => new Promise((r) => setTimeout(r, ms));
const card = (h) => `#lendo .bkwrap.lendo[data-h="${h}"]`;

let browser, page, erros = [], H, IDX;
before(async () => {
  ({ browser } = await pegaPlaywright());
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  page = await context.newPage();
  page.on("pageerror", (e) => erros.push(String(e)));
  page.on("console", (m) => { if (m.type() === "error" && !/ERR_FILE_NOT_FOUND|Failed to load resource/.test(m.text())) erros.push("console: " + m.text()); });
  await page.goto(PAGINA);
  // a = 50% (lido agora ha pouco), b = 99% (terminou), c = 25% mas tirado depois da ultima leitura, d = 20% (mais antigo), e = 0% (so abriu)
  ({ H, IDX } = await page.evaluate(() => {
    const ix = [0, 1, 2, 3, 4], h = ix.map((i) => BOOKS[i].hash), agora = Date.now();
    localStorage.clear();
    localStorage.setItem("slos_leitura", JSON.stringify({
      [h[0]]: { i: 19, n: 40, f: 0, ts: agora - 1000 },
      [h[1]]: { i: 98, n: 100, f: 0, ts: agora - 500 },
      [h[2]]: { i: 9, n: 40, f: 0, ts: agora - 5000 },
      [h[3]]: { i: 7, n: 40, f: 0, ts: agora - 3000 },
      [h[4]]: { i: 0, n: 300, f: 0, ts: agora - 100 },
    }));
    localStorage.setItem("slos_lendo_off", JSON.stringify({ [h[2]]: agora - 2000 }));
    return { H: { a: h[0], b: h[1], c: h[2], d: h[3], e: h[4] }, IDX: { a: 0, b: 1, c: 2, d: 3, e: 4 } };
  }));
  await page.reload();
  await page.waitForSelector(".bk");
  await instala(page);
});
after(async () => { if (browser) await browser.close(); });

test("1. a linha mostra so os livros certos (sem o de 99%, o tirado e o de 0%), mais recente primeiro, visivel no topo da estante", async () => {
  assert.deepEqual(await naLinha(page), [H.a, H.d]);
  assert.equal(await page.$eval("#grid", (g) => g.firstElementChild.id), "lendo", "primeira coisa da estante");
  assert.match((await page.textContent("#lendo .catrow")).replace(/\s+/g, " ").trim(), /^Lendo agora 2$/);
  const mesmoEstilo = await page.$eval("#lendo .catrow", (el) => { const o = document.querySelector("#grid > .catrow"); const a = getComputedStyle(el), b = getComputedStyle(o); return a.fontSize === b.fontSize && a.textTransform === b.textTransform && a.color === b.color; });
  assert.ok(mesmoEstilo, "titulo no estilo dos titulos de categoria");
  const t = await caixa(page, "#lendo .catrow"), c = await caixa(page, card(H.a)), cat = await caixa(page, "#grid > .catrow");
  assert.ok(t.visivel && t.dentroDaTela && c.visivel && c.dentroDaTela, "titulo e card na tela: " + JSON.stringify({ t, c }));
  assert.ok(c.top > t.top && cat.top > c.bottom, "linha antes das categorias");
  assert.ok(c.top < 400, "no topo: " + c.top);
  // card igual ao da estante: capa, titulo, autor
  const est = await page.$eval("#grid > .grid .bk", (el) => el.getBoundingClientRect().width);
  assert.ok(Math.abs(c.w - est) < 1, "mesma largura de card: " + JSON.stringify({ lendo: c.w, estante: est }));
  const tit = await page.evaluate((i) => BOOKS[i].titulo, IDX.a);
  assert.equal(await page.textContent(card(H.a) + " .bt"), tit);
  // barra lima embaixo da capa + "50%"
  const capa = await caixa(page, card(H.a) + " .cov"), barra = await caixa(page, card(H.a) + " .lendobar"), cheio = await caixa(page, card(H.a) + " .lendobar i");
  assert.ok(barra.visivel && barra.h <= 4 && Math.abs(barra.top - capa.bottom) < 1, "barra fina logo abaixo da capa: " + JSON.stringify({ capa, barra }));
  assert.ok(Math.abs(cheio.w / barra.w - 0.5) < 0.02, "barra em 50%");
  assert.equal(await page.$eval(card(H.a) + " .lendobar i", (e) => getComputedStyle(e).backgroundColor), await page.evaluate(() => { const d = document.createElement("i"); d.style.background = "var(--lime)"; document.body.appendChild(d); const c = getComputedStyle(d).backgroundColor; d.remove(); return c; }));
  assert.equal((await page.textContent(card(H.a) + " .lendopc")).trim(), "50%");
  assert.ok((await caixa(page, card(H.a) + " .lendopc")).visivel);
});

test("2. o × aparece no hover; tira o livro com o toast 'Tirei de Lendo agora', e o desfazer devolve", async () => {
  assert.equal((await caixa(page, card(H.a) + " .lendox")).opacidade, 0, "escondido sem hover");
  await page.hover(card(H.a) + " .bk"); await espera(250);
  const x = await caixa(page, card(H.a) + " .lendox");
  assert.ok(x.visivel && x.opacidade === 1 && x.dentroDaTela, "aparece no hover: " + JSON.stringify(x));
  await page.click(card(H.a) + " .lendox");
  assert.deepEqual(await naLinha(page), [H.d]);
  assert.equal(await visivel(page, "#lr.on"), false, "o × nao abre o leitor");
  assert.equal(await visivel(page, "#ov.on"), false, "nem a gaveta");
  assert.match(await page.textContent("#slostoast"), /Tirei de Lendo agora/);
  const off = await page.evaluate(() => JSON.parse(localStorage.getItem("slos_lendo_off")));
  assert.ok(off[H.a] > 0 && off[H.c] > 0, "grava em slos_lendo_off");
  const d = await caixa(page, "#slostoast .toastdesfaz");
  assert.ok(d.visivel && d.dentroDaTela, "desfazer na tela");
  await page.click("#slostoast .toastdesfaz");
  assert.deepEqual(await naLinha(page), [H.a, H.d], "desfazer devolve no mesmo lugar");
  assert.equal((await page.evaluate(() => JSON.parse(localStorage.getItem("slos_lendo_off"))))[H.a], undefined);
  await espera(300);
  assert.equal(await page.$eval("#slostoast", (t) => getComputedStyle(t).pointerEvents), "none", "toast some e nao pega clique");
});

test("3. clicar na capa abre direto o leitor na posicao salva (sem gaveta); ao fechar, o livro sobe pro primeiro lugar com a % nova", async () => {
  await page.click(card(H.d) + " .cov");
  await page.waitForFunction(() => lrPronto);
  assert.ok((await caixa(page, "#lr")).visivel, "leitor aberto");
  assert.equal(await visivel(page, "#ov.on"), false, "nao abriu a gaveta");
  await page.waitForFunction(() => { const t = lrBlocoTopo(); return t && t.el.querySelector(".lrtxt"); });
  assert.equal(await page.evaluate(() => lrBlocoTopo().i), 7, "posicao salva");
  await page.evaluate(() => lrIrPara(29, 0));
  await page.waitForFunction(() => { const t = lrBlocoTopo(); return t && t.i === 29 && t.el.querySelector(".lrtxt"); });
  await page.keyboard.press("Escape");
  assert.equal(await visivel(page, "#lr"), false, "leitor fechado");
  assert.deepEqual(await naLinha(page), [H.d, H.a], "subiu pro primeiro");
  assert.equal((await page.textContent(card(H.d) + " .lendopc")).trim(), "75%");
  const c = await caixa(page, card(H.d));
  assert.ok(c.visivel && c.dentroDaTela, "continua visivel no topo");
});

test("3b. no card, o titulo e o autor abrem a gaveta do livro (nao o leitor); a capa diz que continua a leitura", async () => {
  assert.match(await page.getAttribute(card(H.a) + " .lendocapa", "title"), /^Continuar lendo · 50%$/);
  assert.equal(await page.getAttribute(card(H.a) + " .lendometa", "title"), "Abrir a ficha do livro");
  const t = await caixa(page, card(H.a) + " .bt");
  assert.ok(t.visivel && t.dentroDaTela, "titulo na tela: " + JSON.stringify(t));
  await page.click(card(H.a) + " .bt");
  assert.ok(await visivel(page, "#ov.on"), "abriu a gaveta");
  assert.equal(await visivel(page, "#lr"), false, "nao abriu o leitor");
  assert.match(await page.textContent("#sheet"), new RegExp((await page.evaluate((i) => BOOKS[i].titulo, IDX.a)).slice(0, 20).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  const cta = await caixa(page, "#lrcta .lrabre");
  assert.ok(cta.visivel && cta.dentroDaTela, "o Continuar lendo esta na gaveta");
  await page.evaluate(() => closeSheet());
  // o autor tambem abre a gaveta
  await page.click(card(H.d) + " .ba");
  assert.ok(await visivel(page, "#ov.on"));
  assert.equal(await visivel(page, "#lr"), false);
  await page.evaluate(() => closeSheet());
});

test("4. gaveta: link 'tirar de Lendo agora' perto do Continuar lendo; some quando o livro sai e volta no desfazer", async () => {
  await page.evaluate((i) => openBook(i), IDX.a);
  const bt = await caixa(page, "#lrcta .lrabre"), lk = await caixa(page, "#lrcta .lendotira");
  assert.match(await page.textContent("#lrcta .lrabre"), /Continuar lendo · 50%/);
  assert.ok(lk.visivel && lk.dentroDaTela, "link na tela: " + JSON.stringify(lk));
  assert.ok(Math.abs((lk.top + lk.bottom) / 2 - (bt.top + bt.bottom) / 2) < 30 && lk.left - bt.right < 40, "perto do botao: " + JSON.stringify({ bt, lk }));
  assert.ok(lk.h < bt.h, "pequeno");
  await page.click("#lrcta .lendotira");
  assert.equal(await page.$("#lrcta .lendotira"), null, "some da gaveta");
  assert.match(await page.textContent("#slostoast"), /Tirei de Lendo agora/);
  assert.deepEqual(await naLinha(page), [H.d]);
  assert.ok((await caixa(page, "#lrcta .lrabre")).visivel, "o Continuar lendo continua");
  await page.click("#slostoast .toastdesfaz");
  assert.ok(await visivel(page, "#lrcta .lendotira"), "volta no desfazer");
  assert.deepEqual(await naLinha(page), [H.d, H.a]);
  // livro que nao esta na linha nao tem o link
  await page.evaluate((i) => openBook(i), IDX.b);
  assert.equal(await page.$("#lrcta .lendotira"), null, "livro terminado (99%) nao tem o link");
  await page.evaluate(() => closeSheet());
});

test("5. com a busca preenchida, outra categoria ou outra aba, a linha some; volta quando limpa", async () => {
  await page.fill("#search", "a");
  assert.equal(await visivel(page, "#lendo .catrow"), false, "busca preenchida");
  assert.equal(await page.$("#lendo"), null);
  await page.evaluate(() => clearSearch());
  assert.ok(await visivel(page, "#lendo .catrow"), "volta com a busca vazia");
  await page.evaluate(() => selGroup(0));
  assert.equal(await visivel(page, "#lendo .catrow"), false, "categoria que nao e Todas");
  await page.evaluate(() => selAll());
  assert.ok(await visivel(page, "#lendo .catrow"));
  await page.evaluate(() => setView("fav"));
  assert.equal(await visivel(page, "#lendo .catrow"), false, "aba Favoritos");
  await page.evaluate(() => setView("all"));
  assert.ok(await visivel(page, "#lendo .catrow"));
});

test("6. tirado volta pra linha se ler de novo depois; 98%+ sai sozinho; sem ninguem lendo a linha nao aparece", async () => {
  await page.evaluate((h) => { const a = JSON.parse(localStorage.getItem("slos_leitura")); a[h].ts = Date.now(); localStorage.setItem("slos_leitura", JSON.stringify(a)); renderGrid(); }, H.c);
  assert.deepEqual((await naLinha(page))[0], H.c, "voltou a ler: volta pra linha, em primeiro");
  await page.evaluate((h) => { const a = JSON.parse(localStorage.getItem("slos_leitura")); a[h] = { i: 38, n: 40, f: 0, ts: Date.now() }; localStorage.setItem("slos_leitura", JSON.stringify(a)); renderGrid(); }, H.c);
  assert.ok(!(await naLinha(page)).includes(H.c), "98% sai");
  await page.evaluate(() => { localStorage.setItem("slos_leitura", "{}"); renderGrid(); });
  assert.equal(await page.$("#lendo .catrow"), null, "sem estado vazio");
  assert.equal(await page.$eval("#grid > .catrow", (e) => getComputedStyle(e).marginTop), "2px", "a primeira categoria fica colada no topo");
});

test("7. no maximo 8 livros, com scroll horizontal so na linha", async () => {
  await page.evaluate(() => { const a = {}, agora = Date.now(); for (let k = 0; k < 11; k++) a[BOOKS[10 + k].hash] = { i: 10, n: 40, f: 0, ts: agora - k * 1000 }; localStorage.setItem("slos_leitura", JSON.stringify(a)); renderGrid(); });
  const l = await naLinha(page);
  assert.equal(l.length, 8);
  assert.deepEqual(l, await page.evaluate(() => [10, 11, 12, 13, 14, 15, 16, 17].map((i) => BOOKS[i].hash)), "os 8 mais recentes, em ordem");
  assert.match(await page.textContent("#lendo .catrow"), /8/);
  const s = await page.$eval("#lendo .lendostrip", (e) => ({ sw: e.scrollWidth, cw: e.clientWidth, ox: getComputedStyle(e).overflowX }));
  assert.ok(s.ox === "auto" && s.sw > s.cw, "rola na horizontal: " + JSON.stringify(s));
  const tops = await page.$$eval("#lendo .bkwrap.lendo", (els) => [...new Set(els.map((e) => Math.round(e.getBoundingClientRect().top)))]);
  assert.equal(tops.length, 1, "uma linha so");
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "a pagina nao ganhou scroll horizontal");
});

test("8. no celular o × fica sempre visivel e pequeno", async () => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.evaluate(() => { showView("estante"); renderGrid(); });
  const sel = "#lendo .bkwrap.lendo .lendox";
  const x = await caixa(page, sel);
  assert.ok(x.visivel && x.opacidade > 0.5 && x.w <= 22, "visivel sem hover e pequeno: " + JSON.stringify(x));
  const c = await caixa(page, "#lendo .bkwrap.lendo");
  assert.ok(c.visivel && c.left >= 0 && c.top < 812, "card na tela: " + JSON.stringify(c));
  await page.setViewportSize({ width: 1280, height: 800 });
});

test("9. slos_lendo_off entra no backup; nenhum erro na pagina", async () => {
  assert.ok((await page.evaluate(() => LS_KEYS)).includes("slos_lendo_off"));
  assert.deepEqual(erros, []);
});
