// Leitor em scroll continuo (index.html), com Playwright de verdade e o motor (/ler/indice, /ler/pagina) simulado por page.route().
//   node --test testes/leitor-front.test.mjs
// Acha o Playwright como o pautas-front: PW_MODULO=..., ./node_modules ou qualquer projeto de ~/Developer.
// Testa visibilidade e posicao (getBoundingClientRect / elementFromPoint), nao so presenca no DOM.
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

/* ---------- motor simulado: 40 blocos de ~1.500 caracteres no livro em ingles, 6 no livro em portugues ---------- */
const N = 40, RS = Array.from({ length: N }, (_, k) => 900 + k * 3);
const RS_PT = Array.from({ length: 6 }, (_, k) => 5000 + k);
// livro em ingles que comeca num indice: os 4 primeiros blocos vem ingles:false (poucas palavras comuns), como no motor de verdade
const RS_IDX = Array.from({ length: 8 }, (_, k) => 7000 + k);
const INDICE = "Index\n\nAbundance, 12, 45-47\nBrand promise, 88\nCommunity manager, 101-109\nDelegation, 33\nEvangelists, 140, 152\nFeedback loops, 61\nGovernance, 201-215\nHiring, 77\n";
const FRASE_EN = "The value of the work is in what you do with it, and this is not a small thing at all. ";
const FRASE_PT = "O valor do trabalho está no que você faz com ele, e isso não é pouca coisa. ";
let motor;
function novoMotor(h) { return { en: h.en, pt: h.pt, idx: h.idx, chamadas: [], atrasoTrad: 120 }; }
async function instala(page) {
  await page.route(/\/ler\/(indice|pagina)$/, async (route) => {
    const r = route.request(); const u = new URL(r.url()); const b = JSON.parse(r.postData() || "{}");
    motor.chamadas.push([u.pathname.endsWith("/indice") ? "indice" : "pagina", b]);
    const ok = (obj, status) => route.fulfill({ status: status || 200, contentType: "application/json", headers: { "Access-Control-Allow-Origin": "*" }, body: JSON.stringify(obj) });
    if (u.pathname.endsWith("/indice")) return ok({ rs: b.livro === motor.en ? RS : b.livro === motor.pt ? RS_PT : b.livro === motor.idx ? RS_IDX : [] });
    const iIdx = RS_IDX.indexOf(b.r);
    if (iIdx >= 0) return ok(iIdx < 4 ? { txt: INDICE, ingles: false, trad: "" } : { txt: FRASE_EN.repeat(12), ingles: true, trad: b.traduzir ? FRASE_PT.repeat(12) : "" });
    const iPt = RS_PT.indexOf(b.r);
    if (iPt >= 0) return ok({ txt: `PT ${iPt + 1}. ` + FRASE_PT.repeat(12), ingles: false, trad: "" });
    const i = RS.indexOf(b.r); if (i < 0) return ok({ error: "x" }, 404);
    const out = { txt: `BLOCO ${i + 1}. ` + FRASE_EN.repeat(16) + `\n\nFim do bloco ${i + 1}.`, ingles: true, trad: "" };
    if (b.traduzir) { await new Promise((res) => setTimeout(res, motor.atrasoTrad)); out.trad = `TRADUCAO ${i + 1}. ` + FRASE_PT.repeat(18) + `\n\nFim da tradução ${i + 1}.`; }
    return ok(out);
  });
}
const caixa = (page, sel) => page.$eval(sel, (el) => { const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); return { visivel: cs.display !== "none" && cs.visibility !== "hidden" && (!!el.offsetParent || cs.position === "fixed") && r.height > 0 && r.width > 0, dentroDaTela: r.top >= 0 && r.left >= 0 && r.bottom <= innerHeight && r.right <= innerWidth, top: r.top, left: r.left, right: r.right, bottom: r.bottom, w: r.width, h: r.height }; });
const visivel = async (page, sel) => (await page.$(sel)) ? (await caixa(page, sel)).visivel : false;
const pedidos = (tipo, trad) => motor.chamadas.filter((c) => c[0] === tipo && (trad == null || !!c[1].traduzir === trad)).map((c) => RS.indexOf(c[1].r));
/* bloco no topo da area de leitura e quantos px dele ja passaram */
const topo = (page) => page.evaluate(() => { const t = lrBlocoTopo(); return t && { i: t.i, px: Math.round(t.f * t.el.offsetHeight) }; });   // a linha de leitura do app
const blocos = (page) => page.$$eval("#lrflow .lrbloco", (els) => els.map((e) => +e.dataset.i));
const naTela = (page) => page.evaluate(() => { const sc = document.getElementById("lrscroll").getBoundingClientRect(); return [...document.querySelectorAll("#lrflow .lrbloco")].filter((e) => { const r = e.getBoundingClientRect(); return r.bottom > sc.top && r.top < sc.bottom + 150; }).map((e) => +e.dataset.i); });
const rola = (page, y) => page.$eval("#lrscroll", (sc, y) => { sc.scrollTop = y; }, y);
const espera = (ms) => new Promise((r) => setTimeout(r, ms));

let browser, page, erros = [];
before(async () => {
  ({ browser } = await pegaPlaywright());
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  page = await context.newPage();
  page.on("pageerror", (e) => erros.push(String(e)));
  page.on("console", (m) => { if (m.type() === "error" && !/ERR_FILE_NOT_FOUND|Failed to load resource/.test(m.text())) erros.push("console: " + m.text()); });
  await page.goto(PAGINA);
  await page.evaluate(() => { ["slos_leitura", "slos_lerfs", "slos_lerlang", "slos_marcadores", "slos_marcas"].forEach((k) => localStorage.removeItem(k)); });
  await page.reload();
  await page.waitForSelector(".bk");
  const h = await page.evaluate(() => ({ en: BOOKS[0].hash, pt: BOOKS[1].hash, vazio: BOOKS[2].hash, idx: BOOKS[3].hash }));
  motor = novoMotor(h);
  await instala(page);
});
after(async () => { if (browser) await browser.close(); });

test("1. a gaveta tem 'Ler o livro' visivel; abre em tela cheia, sem anterior/proxima, com o seletor EN · PT · EN+PT (PT por padrao)", async () => {
  await page.evaluate(() => openBook(0));
  const b = await caixa(page, "#lrcta .lrabre");
  assert.ok(b.visivel && b.dentroDaTela);
  assert.match(await page.textContent("#lrcta"), /Ler o livro/);
  await page.click("#lrcta .lrabre");
  const lr = await caixa(page, "#lr");
  assert.ok(lr.visivel && lr.top === 0 && lr.w === 1280, "tela cheia");
  assert.equal(await page.$("#lrant"), null); assert.equal(await page.$("#lrprox"), null);
  await page.waitForFunction(() => !document.getElementById("lr").classList.contains("decidindo"));   // seletor so aparece depois de saber o idioma
  assert.equal(await visivel(page, "#lrptlab"), false, "livro ingles: sem etiqueta de livro em portugues");
  const seg = await caixa(page, "#lrlang"); assert.ok(seg.visivel && seg.dentroDaTela, "seletor na tela");
  assert.deepEqual(await page.$$eval("#lrlang button", (els) => els.map((e) => e.textContent)), ["EN", "PT", "EN+PT"]);
  assert.equal(await page.$eval("#lrlang button.on", (e) => e.textContent), "PT");
  const bm = await caixa(page, "#lrbmbtn"); assert.ok(bm.visivel && bm.dentroDaTela, "botao 🔖 na tela");
});

test("2. abre no bloco 1 + 3 seguintes; PT mostra o original esmaecido com 'traduzindo…' e depois a traducao; so traduz o que esta na tela", async () => {
  await page.waitForSelector('.lrbloco[data-i="0"] .lrcel.tr .lrpendlab');
  assert.match(await page.textContent('.lrbloco[data-i="0"] .lrcel.tr .lrpendlab'), /traduzindo/);
  assert.ok(Number(await page.$eval('.lrbloco[data-i="0"] .lrpend .lrtxt', (e) => getComputedStyle(e).opacity)) < 0.5, "original esmaecido");
  assert.equal(await visivel(page, '.lrbloco[data-i="0"] .lrcel.or'), false, "no PT a coluna do original some");
  await page.waitForSelector('.lrbloco[data-i="0"] .lrcel.tr .lrtxt[data-lado="trad"]');
  assert.match(await page.textContent('.lrbloco[data-i="0"] .lrcel.tr'), /^TRADUCAO 1\./);
  await espera(400);
  const carregados = await blocos(page);
  assert.ok(carregados.slice(0, 4).join() === "0,1,2,3", "bloco salvo + 3: " + carregados);
  const vistos = await naTela(page), traduzidos = pedidos("pagina", true);
  assert.ok(traduzidos.length >= 1 && traduzidos.every((i) => vistos.includes(i)), "so traduz bloco na tela: " + JSON.stringify({ traduzidos, vistos }));
  assert.ok(!traduzidos.includes(3), "o bloco 4, fora da tela, nao foi traduzido");
  const t = await caixa(page, '.lrbloco[data-i="0"] .lrcel.tr .lrtxt');
  assert.ok(t.w <= 720 && t.left > 200, "uma coluna limpa no centro: " + JSON.stringify(t));
  const st = await page.$eval('.lrbloco[data-i="0"] .lrcel.tr .lrtxt', (e) => getComputedStyle(e).fontFamily);
  assert.match(st, /Georgia/);
  assert.match(await page.textContent("#lrpct"), /^3%$/);
});

test("3. rolar ate o fim carrega mais blocos, sem rebuscar nenhum; a % do rodape acompanha", async () => {
  for (let k = 0; k < 6; k++) { await page.$eval("#lrscroll", (sc) => { sc.scrollTop = sc.scrollHeight; }); await espera(250); }
  const carregados = await blocos(page);
  assert.ok(carregados.length >= 10, "carregou mais: " + carregados.length);
  assert.deepEqual(carregados, [...carregados].sort((a, b) => a - b), "em ordem");
  assert.deepEqual(carregados, carregados.map((_, k) => k), "sem buraco");
  const orig = pedidos("pagina", false);
  assert.equal(new Set(orig).size, orig.length, "nenhum bloco pedido duas vezes");
  const tr = pedidos("pagina", true);
  assert.equal(new Set(tr).size, tr.length, "nenhuma traducao pedida duas vezes");
  assert.ok(tr.length < carregados.length, "nao traduziu tudo o que carregou");
  const t = await topo(page);
  assert.equal(await page.textContent("#lrpct"), Math.round((t.i + 1) / N * 100) + "%");
  assert.equal(await page.$eval("#lrfill", (e) => e.style.width), Math.round((t.i + 1) / N * 100) + "%");
  const bar = await caixa(page, "#lrbar"); assert.ok(bar.visivel && bar.dentroDaTela && bar.w > 900, "barra fina e larga");
});

test("4. EN, PT e EN+PT", async () => {
  await rola(page, 0); await espera(300);
  await page.click("#lrlang button[data-l='en']");
  assert.equal(await page.evaluate(() => localStorage.getItem("slos_lerlang")), "en");
  assert.equal(await visivel(page, '.lrbloco[data-i="0"] .lrcel.tr'), false);
  const or = await caixa(page, '.lrbloco[data-i="0"] .lrcel.or');
  assert.ok(or.visivel && or.w <= 720, "EN: so o original, uma coluna");
  const antes = pedidos("pagina", true).length;
  await rola(page, 3000); await espera(400);
  assert.equal(pedidos("pagina", true).length, antes, "no EN nao pede traducao");
  await rola(page, 0); await espera(200);
  await page.click("#lrlang button[data-l='enpt']");
  await page.waitForSelector('.lrbloco[data-i="1"] .lrcel.tr .lrtxt[data-lado="trad"]');
  const a = await caixa(page, '.lrbloco[data-i="0"] .lrcel.or'), b = await caixa(page, '.lrbloco[data-i="0"] .lrcel.tr');
  assert.ok(a.visivel && b.visivel && Math.abs(a.top - b.top) < 1 && b.left > a.right, "EN+PT: lado a lado, alinhados no bloco: " + JSON.stringify([a, b]));
  const b1o = await caixa(page, '.lrbloco[data-i="1"] .lrcel.or'), b1t = await caixa(page, '.lrbloco[data-i="1"] .lrcel.tr');
  assert.ok(Math.abs(b1o.top - b1t.top) < 1, "o bloco seguinte comeca na mesma linha nas duas colunas");
  await page.click("#lrlang button[data-l='pt']");
  assert.equal(await visivel(page, '.lrbloco[data-i="0"] .lrcel.or'), false);
  assert.ok(await visivel(page, '.lrbloco[data-i="0"] .lrcel.tr'));
  assert.equal(await page.$eval("#lrlang button.on", (e) => e.dataset.l), "pt");
});

test("5. fechar e reabrir volta no mesmo ponto, com 'voce parou aqui' por 3 s; o botao vira 'Continuar lendo · X%'", async () => {
  await page.$eval("#lrscroll", (sc) => { const el = document.querySelector('.lrbloco[data-i="5"]'); sc.scrollTop += el.getBoundingClientRect().top - sc.getBoundingClientRect().top - lrOff() + 137; });
  await espera(700);   // debounce de 500 ms
  const antes = await topo(page);
  assert.equal(antes.i, 5);
  const pos = await page.evaluate((h) => JSON.parse(localStorage.getItem("slos_leitura"))[h], motor.en);
  assert.equal(pos.i, 5); assert.equal(pos.n, N); assert.ok(pos.f > 0 && pos.f < 1, "guarda o deslocamento dentro do bloco: " + pos.f);
  await page.keyboard.press("Escape");
  assert.equal(await page.$eval("#lr", (e) => e.classList.contains("on")), false);
  assert.equal((await page.textContent("#lrcta .lrabre")).trim(), "📖 Continuar lendo · 15%");
  await page.click("#lrcta .lrabre");
  await page.waitForSelector(".lrparou");
  const depois = await topo(page);
  assert.equal(depois.i, 5);
  assert.ok(Math.abs(depois.px - antes.px) <= 4, "mesmo ponto dentro do bloco: " + JSON.stringify({ antes, depois }));
  const linha = await caixa(page, ".lrparou span");
  assert.ok(linha.visivel && linha.dentroDaTela, "linha 'voce parou aqui' na tela");
  assert.equal((await page.textContent(".lrparou span")).trim(), "você parou aqui");
  await page.waitForSelector(".lrparou", { state: "detached", timeout: 5000 });
});

test("6. reabriu no meio: carrega os blocos de cima sem a leitura pular", async () => {
  await page.waitForFunction(() => document.querySelector('#lrflow .lrbloco[data-i="2"] .lrtxt'));
  const carregados = await blocos(page);
  assert.ok(carregados[0] <= 2, "carregou os anteriores: " + carregados);
  const t = await topo(page);
  assert.equal(t.i, 5, "continua no mesmo bloco depois de carregar o que vem antes");
  await page.$eval("#lrscroll", (sc) => { sc.scrollTop = 0; });
  await espera(400);
  assert.equal((await blocos(page))[0], 0, "rolando pra cima chega no comeco");
});

test("7. clicar na barra pula pro ponto do livro", async () => {
  const bar = await caixa(page, "#lrbar");
  await page.mouse.click(bar.left + bar.w * 0.75, bar.top + bar.h / 2);
  await page.waitForFunction(() => { const t = lrBlocoTopo(); return t && t.i === 30 && t.el.querySelector(".lrtxt"); });
  assert.equal(await page.textContent("#lrpct"), "78%");
});

test("8. espaco rola o livro mesmo com o foco num botao do topo", async () => {
  await page.focus("#lrlang button[data-l='pt']");
  const y0 = await page.$eval("#lrscroll", (sc) => sc.scrollTop);
  await page.keyboard.press(" ");
  await espera(300);
  assert.ok((await page.$eval("#lrscroll", (sc) => sc.scrollTop)) > y0 + 200, "rolou");
  assert.equal(await page.$eval("#lrlang button.on", (e) => e.dataset.l), "pt", "nao apertou o botao focado");
});

test("9. marcador 🔖: salva no bloco do topo, aparece na margem, na gaveta, e abre no lugar certo; clicar no 🔖 da margem tira", async () => {
  const t = await topo(page);
  await page.click("#lrbmbtn");
  await page.waitForFunction(() => /Marcador salvo/.test((document.getElementById("slostoast") || {}).textContent || ""));
  const mk = await page.evaluate((h) => JSON.parse(localStorage.getItem("slos_marcadores"))[h], motor.en);
  assert.equal(mk.length, 1); assert.equal(mk[0].r, RS[t.i]); assert.equal(mk[0].pg, t.i);
  assert.match(mk[0].trecho, /^TRADUCAO \d+\./, "no PT guarda o comeco do que esta lendo"); assert.ok(mk[0].trecho.length <= 80);
  const margem = await caixa(page, `.lrbloco[data-i="${t.i}"] .lrbm`);
  assert.ok(margem.visivel && margem.left >= 0, "🔖 na margem: " + JSON.stringify(margem));
  await page.click("#lrbmbtn");
  assert.equal((await page.evaluate((h) => JSON.parse(localStorage.getItem("slos_marcadores"))[h], motor.en)).length, 1, "nao duplica");
  await rola(page, 0); await espera(700);
  await page.keyboard.press("Escape");
  const head = await caixa(page, "#accMarcadoresHead"), marc = await caixa(page, "#accMarcasHead");
  assert.ok(head.visivel && head.top < marc.top, "Marcadores antes de Marcacoes");
  assert.match(await page.textContent("#accMarcadoresHead"), /Marcadores · 1/);
  assert.equal(await page.$eval("#accMarcadoresBody", (e) => e.hidden), true, "fechada por padrao");
  await page.$eval("#accMarcadoresHead", (e) => e.scrollIntoView());
  await page.click("#accMarcadoresHead");
  const meta = await page.textContent("#accMarcadores .mkmeta span");
  assert.match(meta, new RegExp(new Date().toLocaleDateString("pt-BR").replace(/\//g, "\\/") + " · " + Math.round((t.i + 1) / N * 100) + "%"));
  assert.match(await page.textContent("#accMarcadores .mptx"), /^TRADUCAO/);
  await page.click("#accMarcadores .mptx");
  await page.waitForFunction((i) => { const t = document.getElementById("lrscroll") && lrBlocoTopo(); return t && t.i === i && t.el.querySelector(".lrtxt"); }, t.i);
  await page.click(`.lrbloco[data-i="${t.i}"] .lrbm`);
  assert.equal(await page.$(`.lrbloco[data-i="${t.i}"] .lrbm`), null, "saiu da margem");
  assert.equal(await page.evaluate((h) => h in JSON.parse(localStorage.getItem("slos_marcadores") || "{}"), motor.en), false);
  await page.keyboard.press("Escape");
  assert.match(await page.textContent("#accMarcadoresHead"), /Marcadores · 0/);
});

test("9b. botao '↪ marcador' no topo: some sem marcador; com 1 pula direto pro ponto exato; com varios abre a lista; a linha '🔖 marcador' mostra onde e", async () => {
  await page.evaluate((h) => { const o = JSON.parse(localStorage.getItem("slos_marcadores") || "{}"); delete o[h]; localStorage.setItem("slos_marcadores", JSON.stringify(o)); localStorage.setItem("slos_lerlang", "pt"); openBook(0); }, motor.en);
  await page.click("#lrcta .lrabre");
  await page.waitForFunction(() => lrPronto);
  assert.equal(await visivel(page, "#lrbmir"), false, "sem marcador, sem botao");
  const vaiE = async (i, f) => { await page.evaluate(([i, f]) => lrIrPara(i, f), [i, f]); await page.waitForFunction((i) => { const t = lrBlocoTopo(); return lrPronto && t && t.i === i && t.el.querySelector(".lrtxt"); }, i); await espera(250); };
  const linhaDe = (sel) => page.$eval(sel, (el) => Math.round(el.getBoundingClientRect().top - (document.getElementById("lrscroll").getBoundingClientRect().top + lrOff())));
  // marca no meio do bloco 12: guarda o ponto exato
  await vaiE(12, 0.4);
  await page.click("#lrbmbtn");
  const mk = (await page.evaluate((h) => JSON.parse(localStorage.getItem("slos_marcadores"))[h], motor.en))[0];
  assert.ok(mk.r === RS[12] && Math.abs(mk.f - 0.4) < 0.05, "ponto exato: " + JSON.stringify(mk));
  assert.ok(Math.abs(await linhaDe('.lrbloco[data-i="12"] .lrbm')) < 25, "🔖 da margem na altura da linha de leitura, nao no comeco do bloco");
  const b = await caixa(page, "#lrbmir");
  assert.ok(b.visivel && b.dentroDaTela && b.top < 60, "botao no topo: " + JSON.stringify(b));
  assert.match(await page.textContent("#lrbmir"), /↪\s*marcador/);
  // longe dali, 1 clique volta direto
  await vaiE(30, 0);
  await page.click("#lrbmir");
  await page.waitForFunction(() => { const t = lrBlocoTopo(); return lrPronto && t && t.i === 12 && t.el.querySelector(".lrtxt"); });
  assert.ok(Math.abs((await page.evaluate(() => lrBlocoTopo().f)) - mk.f) < 0.03, "caiu no ponto, nao no comeco do bloco");
  assert.equal(await visivel(page, "#lrbmmenu"), false, "com 1 marcador nao abre lista");
  const l = await caixa(page, '.lrbloco[data-i="12"] .lrparou');
  assert.ok(l.visivel && l.dentroDaTela, "linha do marcador na tela");
  assert.equal((await page.textContent('.lrbloco[data-i="12"] .lrparou')).trim(), "🔖 marcador");
  assert.ok(Math.abs(await linhaDe('.lrbloco[data-i="12"] .lrparou')) < 6, "a linha fica na linha de leitura");
  // segundo marcador: o botao mostra 2 e abre a lista na ordem do livro
  await vaiE(25, 0.1);
  await page.click("#lrbmbtn");
  assert.match(await page.textContent("#lrbmir"), /2/);
  await vaiE(3, 0);
  await page.click("#lrbmir");
  const m = await caixa(page, "#lrbmmenu");
  assert.ok(m.visivel && m.dentroDaTela, "lista na tela: " + JSON.stringify(m));
  const itens = await page.$$eval("#lrbmmenu button", (bs) => bs.map((b) => b.textContent));
  assert.equal(itens.length, 2);
  assert.match(itens[0], /^33%TRADUCAO 13\./); assert.match(itens[1], /^65%TRADUCAO 26\./);
  await page.keyboard.press("Escape");
  assert.equal(await visivel(page, "#lrbmmenu"), false, "Esc fecha a lista");
  assert.ok(await visivel(page, "#lr"), "e nao fecha o leitor");
  await page.click("#lrbmir");
  await page.click("#lrbmmenu button:nth-child(2)");
  await page.waitForFunction(() => { const t = lrBlocoTopo(); return lrPronto && t && t.i === 25 && t.el.querySelector(".lrtxt"); });
  assert.equal(await visivel(page, "#lrbmmenu"), false, "a lista fecha ao escolher");
  assert.equal((await page.textContent('.lrbloco[data-i="25"] .lrparou')).trim(), "🔖 marcador");
  // pela gaveta: "abrir no livro" tambem cai no ponto, com a linha
  await page.keyboard.press("Escape");
  if (!(await page.$eval("#accMarcadoresBody", (e) => !e.hidden))) { await page.$eval("#accMarcadoresHead", (e) => e.scrollIntoView()); await page.click("#accMarcadoresHead"); }
  await page.click('#accMarcadores .mpitem:first-child .mptx');
  await page.waitForFunction(() => { const t = lrBlocoTopo(); return lrPronto && t && t.i === 12 && t.el.querySelector(".lrtxt"); });
  assert.ok(Math.abs((await page.evaluate(() => lrBlocoTopo().f)) - mk.f) < 0.03, "gaveta: caiu no ponto");
  assert.equal((await page.textContent('.lrbloco[data-i="12"] .lrparou')).trim(), "🔖 marcador");
  // tirando os dois, o botao some
  await page.evaluate(() => { lrTiraMarcador(lrRs[12]); lrTiraMarcador(lrRs[25]); });
  assert.equal(await visivel(page, "#lrbmir"), false);
  await page.keyboard.press("Escape");
  await page.evaluate(() => closeSheet());
});

test("10. livro que ja e em portugues: no lugar do seletor, a etiqueta fixa 'livro em portugues', sem piscar; uma coluna so", async () => {
  await page.evaluate(() => openBook(1));
  // vigia o topo a cada quadro: o seletor nao pode aparecer nem por um instante enquanto carrega
  await page.evaluate(() => { window.__vi = []; window.__viFim = false; const vi = () => { const lr = document.getElementById("lr"), s = document.getElementById("lrlang"); if (lr && lr.classList.contains("on") && s) { const cs = getComputedStyle(s); if (cs.display !== "none" && cs.visibility !== "hidden") __vi.push(lr.className); } if (!window.__viFim) requestAnimationFrame(vi); }; requestAnimationFrame(vi); });
  await page.click("#lrcta .lrabre");
  await page.waitForFunction(() => document.getElementById("lr").classList.contains("ptlivro") && !document.getElementById("lr").classList.contains("decidindo"));
  await espera(150);
  assert.deepEqual(await page.evaluate(() => { window.__viFim = true; return __vi; }), [], "o seletor nao piscou");
  assert.equal(await visivel(page, "#lrlang"), false, "sem seletor");
  const et = await caixa(page, "#lrptlab");
  assert.ok(et.visivel && et.dentroDaTela && et.top < 60, "etiqueta no topo: " + JSON.stringify(et));
  assert.equal((await page.textContent("#lrptlab")).trim(), "livro em português");
  const or = await caixa(page, '.lrbloco[data-i="0"] .lrcel.or');
  assert.ok(or.visivel && or.w <= 720);
  assert.equal(await visivel(page, '.lrbloco[data-i="0"] .lrcel.tr'), false);
  assert.equal(pedidos("pagina", true).filter((i) => i < 0).length, 0, "nao pede traducao de livro em portugues");
  await page.keyboard.press("Escape");
});

test("10b. livro em ingles que abre num indice (blocos ingles:false sem palavra portuguesa): o seletor EN · PT · EN+PT fica", async () => {
  await page.evaluate(() => { localStorage.setItem("slos_lerlang", "pt"); openBook(3); });
  await page.click("#lrcta .lrabre");
  await page.waitForFunction(() => lrPronto && document.querySelectorAll('#lrflow .lrbloco .lrtxt').length >= 4);
  await espera(400);
  assert.equal(await page.evaluate(() => [lrLivroPT, document.getElementById("lr").classList.contains("ptlivro")].join()), "false,false");
  const s = await caixa(page, "#lrlang");
  assert.ok(s.visivel && s.dentroDaTela, "seletor continua na tela: " + JSON.stringify(s));
  assert.equal(await page.$eval("#lrlang button.on", (e) => e.textContent), "PT");
  await page.keyboard.press("Escape");
});

test("11. livro sem trechos: mensagem do PDF escaneado, sem seletor nem barra", async () => {
  await page.evaluate(() => openBook(2));
  await page.click("#lrcta .lrabre");
  await page.waitForFunction(() => /PDF escaneado/.test(document.getElementById("lrflow").textContent));
  assert.equal(await visivel(page, "#lrlang"), false);
  assert.equal(await visivel(page, "#lrbar"), false);
  await page.keyboard.press("Escape");
});

test("12. celular: EN+PT empilha por bloco; sem A-/A+; seletor e 🔖 na tela", async () => {
  await page.setViewportSize({ width: 375, height: 760 });
  await page.evaluate(() => { localStorage.setItem("slos_lerlang", "enpt"); openBook(0); });
  await page.click("#lrcta .lrabre");
  await page.waitForSelector('.lrbloco .lrcel.tr .lrtxt[data-lado="trad"]');
  assert.equal(await visivel(page, ".lrtop .lrb[aria-label='Letra maior']"), false);
  for (const sel of ["#lrlang", "#lrbmbtn", "#lrbar"]) { const c = await caixa(page, sel); assert.ok(c.visivel && c.dentroDaTela, sel + " na tela: " + JSON.stringify(c)); }
  const i = (await topo(page)).i;
  const o = await caixa(page, `.lrbloco[data-i="${i}"] .lrcel.or`), tr = await caixa(page, `.lrbloco[data-i="${i}"] .lrcel.tr`);
  assert.ok(tr.top >= o.bottom - 1 && Math.abs(tr.left - o.left) < 1, "traducao embaixo do original: " + JSON.stringify([o, tr]));
  assert.ok((await page.evaluate(() => document.getElementById("lr").scrollWidth)) <= 375, "nada vaza pro lado");
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.evaluate(() => localStorage.setItem("slos_lerlang", "pt"));
});

test("12b. fechar e reabrir 3 vezes nao faz a posicao escorregar", async () => {
  await page.evaluate(() => openBook(0));
  await page.click("#lrcta .lrabre");
  await page.waitForFunction(() => lrPronto);
  await page.$eval("#lrscroll", (sc) => { sc.scrollTop += 900; });
  await espera(700);
  const salvo = await page.evaluate((h) => JSON.parse(localStorage.getItem("slos_leitura"))[h], motor.en);
  for (let k = 0; k < 3; k++) {
    await page.keyboard.press("Escape");
    await page.click("#lrcta .lrabre");
    await page.waitForFunction(() => lrPronto);
    await espera(700);
  }
  await page.keyboard.press("Escape");
  const depois = await page.evaluate((h) => JSON.parse(localStorage.getItem("slos_leitura"))[h], motor.en);
  assert.equal(depois.i, salvo.i);
  assert.ok(Math.abs(depois.f - salvo.f) < 0.01, "mesma fracao: " + JSON.stringify({ salvo, depois }));
});

test("12c. abrir num bloco do meio poe o comeco dele na linha de leitura (computador e celular), e a posicao nao nasce torta", async () => {
  // antes: o bloco aberto era o primeiro do fluxo e ficava 37px acima da linha (o scrollTop nao fica negativo); o lrSegura preservava a fracao errada e a posicao salva herdava
  for (const [w, h] of [[1280, 800], [375, 760]]) {
    await page.setViewportSize({ width: w, height: h });
    await page.evaluate((hh) => { const a = JSON.parse(localStorage.getItem("slos_leitura") || "{}"); a[hh] = { i: 20, n: 40, f: 0, ts: Date.now() }; localStorage.setItem("slos_leitura", JSON.stringify(a)); localStorage.setItem("slos_lerlang", "pt"); openBook(0); }, motor.en);
    await page.click("#lrcta .lrabre");
    await page.waitForFunction(() => lrPronto && document.querySelector('.lrbloco[data-i="20"] .lrcel.tr .lrtxt[data-lado="trad"]') && document.querySelector('.lrbloco[data-i="17"] .lrtxt'));
    await espera(400);
    const d = await page.evaluate(() => { const sc = lrScroll().getBoundingClientRect(), b = lrBlocoEl(20).getBoundingClientRect(); return Math.round(b.top - (sc.top + lrOff())); });
    assert.ok(Math.abs(d) <= 2, w + "px: comeco do bloco na linha de leitura, nao " + d + "px fora");
    const t = await topo(page);
    assert.ok(t.i === 20 && t.px <= 2, w + "px: " + JSON.stringify(t));
    await page.keyboard.press("Escape");
    const p = await page.evaluate((hh) => JSON.parse(localStorage.getItem("slos_leitura"))[hh], motor.en);
    assert.ok(p.i === 20 && p.f < 0.02, w + "px: posicao salva sem escorregar: " + JSON.stringify(p));
    await page.evaluate(() => closeSheet());
  }
  await page.setViewportSize({ width: 1280, height: 800 });
});

test("12d. 'voce parou aqui' fica onde a pessoa lia (meio da tela), nao na primeira linha; e a tela volta igual", async () => {
  // caso real (30/11/2026, #100M Offers): ele lia no meio da tela e a linha apareceu no topo, a 12% do bloco, quando o trecho dele estava a 57%
  await page.evaluate(() => { localStorage.setItem("slos_lerlang", "pt"); openBook(0); });
  await page.click("#lrcta .lrabre");
  await page.waitForFunction(() => lrPronto);
  await page.evaluate(() => lrIrPara(14, 0.3));
  await page.waitForFunction(() => { const t = lrBlocoTopo(); return lrPronto && t && t.i === 14 && t.el.querySelector('.lrtxt[data-lado="trad"]'); });
  await espera(800);
  // onde esta, na tela, o comeco do bloco 15 antes de sair
  const yAntes = await page.$eval('.lrbloco[data-i="14"]', (e) => Math.round(e.getBoundingClientRect().top));
  await page.keyboard.press("Escape");
  await page.click("#lrcta .lrabre");
  await page.waitForSelector(".lrparou");
  await page.waitForFunction(() => document.querySelector('.lrbloco[data-i="14"] .lrtxt[data-lado="trad"]'));
  await espera(300);
  const tela = await page.evaluate(() => { const sc = lrScroll().getBoundingClientRect(), l = document.querySelector(".lrparou").getBoundingClientRect(); return { alt: sc.height, y: l.top - sc.top }; });
  assert.ok(tela.y > tela.alt * 0.3 && tela.y < tela.alt * 0.5, "a linha fica perto do meio da tela, nao no topo: " + JSON.stringify(tela));
  const yDepois = await page.$eval('.lrbloco[data-i="14"]', (e) => Math.round(e.getBoundingClientRect().top));
  assert.ok(Math.abs(yDepois - yAntes) <= 3, "a tela volta igual: " + JSON.stringify({ yAntes, yDepois }));
  await page.keyboard.press("Escape");
  await page.evaluate(() => closeSheet());
});

test("13. marcadores e leitura entram no backup; nenhum erro na pagina", async () => {
  const keys = await page.evaluate(() => LS_KEYS);
  for (const k of ["slos_marcadores", "slos_marcas", "slos_leitura"]) assert.ok(keys.includes(k), k);
  assert.deepEqual(erros, []);
});
