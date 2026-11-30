// Audiobook do leitor (index.html): speechSynthesis simulado por addInitScript e o motor (/ler/indice, /ler/pagina) por page.route().
//   node --test testes/audio-front.test.mjs
// Acha o Playwright como os outros testes de front: PW_MODULO=..., ./node_modules ou qualquer projeto de ~/Developer.
// Testa visibilidade e posicao (getBoundingClientRect), inclusive do destaque da frase, nao so presenca no DOM.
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

/* speechSynthesis de mentira: guarda o que foi falado; a fala so termina quando o teste chama __tts.fim() */
function simulaVoz() {
  const VOZES = [
    { name: "Joana", lang: "pt-PT", voiceURI: "joana" },
    { name: "Felipe", lang: "pt-BR", voiceURI: "felipe" },
    { name: "Luciana (Enhanced)", lang: "pt-BR", voiceURI: "luciana-enh" },
    { name: "Samantha", lang: "en-US", voiceURI: "samantha" },
    { name: "Ava (Premium)", lang: "en-US", voiceURI: "ava-prem" },
    { name: "Thomas", lang: "fr-FR", voiceURI: "thomas" },
  ];
  const ouv = [];
  const t = window.__tts = { vozes: VOZES.slice(), falas: [], atual: null, cancels: 0,
    fim() { const u = t.atual; if (!u) return false; t.atual = null; u.onend && u.onend({}); return true; },
    trocaVozes(v) { t.vozes = v; ouv.forEach((f) => f()); } };
  class Utt { constructor(text) { this.text = text; this.lang = ""; this.voice = null; this.rate = 1; this.onend = null; this.onerror = null; this.onstart = null; } }
  const synth = {
    getVoices: () => t.vozes.slice(),
    speak(u) { t.falas.push({ text: u.text, lang: u.lang, voz: u.voice && u.voice.voiceURI, rate: u.rate }); t.atual = u; setTimeout(() => u.onstart && u.onstart({}), 0); },
    cancel() { t.cancels++; const u = t.atual; t.atual = null; if (u && u.onerror) u.onerror({ error: "interrupted" }); },
    pause() {}, resume() {},
    get speaking() { return !!t.atual; }, get pending() { return false; }, get paused() { return false; },
    addEventListener(tipo, f) { if (tipo === "voiceschanged") ouv.push(f); },
  };
  Object.defineProperty(window, "speechSynthesis", { value: synth, configurable: true });
  Object.defineProperty(window, "SpeechSynthesisUtterance", { value: Utt, configurable: true });
}

/* motor: 40 blocos; cada bloco tem 4 frases no original e 4 na traducao */
const N = 40, RS = Array.from({ length: N }, (_, k) => 300 + k);
const orig = (i) => `BLOCO ${i + 1} começa aqui. The second sentence of block ${i + 1} is here. The third one is a bit longer, so that the text wraps across lines in the reader. Last sentence of block ${i + 1}.`;
const trad = (i) => `TRADUCAO ${i + 1} começa aqui. A segunda frase do bloco ${i + 1} está aqui. A terceira é um pouco maior, pra que o texto quebre em mais de uma linha no leitor. Última frase do bloco ${i + 1}.`;
let traduzidos = [];
async function instala(page) {
  await page.route(/\/ler\/(indice|pagina)$/, async (route) => {
    const r = route.request(); const u = new URL(r.url()); const b = JSON.parse(r.postData() || "{}");
    const ok = (obj) => route.fulfill({ status: 200, contentType: "application/json", headers: { "Access-Control-Allow-Origin": "*" }, body: JSON.stringify(obj) });
    if (u.pathname.endsWith("/indice")) return ok({ rs: RS });
    const i = RS.indexOf(b.r);
    if (b.traduzir) { traduzidos.push(i); await new Promise((res) => setTimeout(res, 150)); }
    return ok({ txt: orig(i), ingles: true, trad: b.traduzir ? trad(i) : "" });
  });
}
const caixa = (page, sel) => page.$eval(sel, (el) => { const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); return { visivel: cs.display !== "none" && cs.visibility !== "hidden" && (!!el.offsetParent || cs.position === "fixed") && r.height > 0 && r.width > 0, dentroDaTela: r.top >= 0 && r.left >= 0 && r.bottom <= innerHeight && r.right <= innerWidth, top: r.top, left: r.left, right: r.right, bottom: r.bottom, w: r.width, h: r.height }; });
const visivel = async (page, sel) => (await page.$(sel)) ? (await caixa(page, sel)).visivel : false;
const espera = (ms) => new Promise((r) => setTimeout(r, ms));
const falas = (page) => page.evaluate(() => __tts.falas);
const ultima = async (page) => (await falas(page)).at(-1);
const fim = (page) => page.evaluate(() => __tts.fim());
const esperaFalas = (page, n) => page.waitForFunction((n) => __tts.falas.length >= n, n);
/* o destaque atual: texto, se esta dentro da coluna visivel e onde fica em relacao a linha de leitura */
const destaque = (page) => page.evaluate(() => {
  const h = CSS.highlights.get("lrfala"); if (!h) return null;
  const rg = [...h][0]; const r = rg.getClientRects()[0]; const sc = document.getElementById("lrscroll").getBoundingClientRect();
  const cel = rg.startContainer.parentElement.closest(".lrtxt"); const bl = cel && cel.closest(".lrbloco");
  return { txt: rg.toString(), lado: cel && cel.dataset.lado, bloco: bl ? +bl.dataset.i : null, colunaVisivel: !!(cel && cel.offsetParent), daLinha: Math.round(r.top - (sc.top + 72)), naTela: r.top >= sc.top && r.bottom <= sc.bottom };
});
const esperaDestaqueNaLinha = (page) => page.waitForFunction(() => { const h = CSS.highlights.get("lrfala"); if (!h) return false; const r = [...h][0].getClientRects()[0]; const sc = document.getElementById("lrscroll").getBoundingClientRect(); return r && Math.abs(r.top - (sc.top + 72)) < 6; });

let browser, page, erros = [], H;
before(async () => {
  ({ browser } = await pegaPlaywright());
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await context.addInitScript(simulaVoz);
  page = await context.newPage();
  page.on("pageerror", (e) => erros.push(String(e)));
  page.on("console", (m) => { if (m.type() === "error" && !/ERR_FILE_NOT_FOUND|Failed to load resource/.test(m.text())) erros.push("console: " + m.text()); });
  await page.goto(PAGINA);
  H = await page.evaluate(() => { localStorage.clear(); const h = BOOKS[0].hash; localStorage.setItem("slos_leitura", JSON.stringify({ [h]: { i: 5, n: 40, f: 0, ts: Date.now() } })); return h; });
  await page.reload();
  await page.waitForSelector(".bk");
  await instala(page);
  await page.evaluate(() => abrirLeitor(0));
  await page.waitForFunction(() => lrPronto && document.querySelector('.lrbloco[data-i="5"] .lrtxt[data-lado="trad"]'));
});
after(async () => { if (browser) await browser.close(); });

test("1. botao ▶ visivel no topo; o menu lista so vozes em portugues (Enhanced primeiro) e velocidade de 0.8x a 1.6x", async () => {
  const b = await caixa(page, "#lrau");
  assert.ok(b.visivel && b.dentroDaTela && b.top < 60, "no topo: " + JSON.stringify(b));
  assert.equal(await page.textContent("#lrau"), "▶");
  await page.click("#lraumenu");
  const m = await caixa(page, "#aumenu");
  assert.ok(m.visivel && m.dentroDaTela, "menu na tela: " + JSON.stringify(m));
  const vozes = await page.$$eval("#auvoz option", (os) => os.map((o) => o.value));
  assert.deepEqual(vozes, ["luciana-enh", "felipe", "joana"], "so pt, Enhanced primeiro, pt-BR antes de pt-PT");
  const r = await page.$eval("#auvel", (e) => ({ min: e.min, max: e.max, step: e.step, v: e.value }));
  assert.deepEqual(r, { min: "0.8", max: "1.6", step: "0.1", v: "1" });
  await page.keyboard.press("Escape");
  assert.equal(await visivel(page, "#aumenu"), false, "Esc fecha o menu");
  assert.ok(await visivel(page, "#lr"), "e nao fecha o leitor");
});

test("2. play le a primeira frase do bloco da linha de leitura (traducao, em pt, com a voz Enhanced) e destaca ela na linha", async () => {
  await page.click("#lrau");
  await esperaFalas(page, 1);
  const f = await ultima(page);
  assert.equal(f.text, "TRADUCAO 6 começa aqui.");
  assert.deepEqual([f.lang, f.voz, f.rate], ["pt-BR", "luciana-enh", 1]);
  assert.equal(await page.textContent("#lrau"), "❚❚");
  await esperaDestaqueNaLinha(page);
  const d = await destaque(page);
  assert.equal(d.txt, "TRADUCAO 6 começa aqui.");
  assert.ok(d.bloco === 5 && d.lado === "trad" && d.colunaVisivel && d.naTela, JSON.stringify(d));
});

test("3. ao terminar a frase, avanca pra proxima, move o destaque e rola pra manter ela na linha", async () => {
  await fim(page); await esperaFalas(page, 2);
  assert.equal((await ultima(page)).text, "A segunda frase do bloco 6 está aqui.");
  await fim(page); await esperaFalas(page, 3);
  assert.match((await ultima(page)).text, /^A terceira é um pouco maior/);
  await esperaDestaqueNaLinha(page);
  const d = await destaque(page);
  assert.match(d.txt, /^A terceira é um pouco maior.*no leitor\.$/);
  assert.ok(d.naTela && Math.abs(d.daLinha) < 6, JSON.stringify(d));
});

test("4. segue pro bloco seguinte (carregando a traducao) e a posicao salva acompanha", async () => {
  await fim(page); await esperaFalas(page, 4);
  assert.equal((await ultima(page)).text, "Última frase do bloco 6.");
  await fim(page); await esperaFalas(page, 5);
  assert.equal((await ultima(page)).text, "TRADUCAO 7 começa aqui.");
  await esperaDestaqueNaLinha(page);
  assert.equal((await destaque(page)).bloco, 6);
  await espera(800);
  const p = await page.evaluate((h) => JSON.parse(localStorage.getItem("slos_leitura"))[h], H);
  assert.equal(p.i, 6, "posicao salva no bloco que esta sendo lido: " + JSON.stringify(p));
});

test("5. espaco pausa (cancela a fala, ▶) e retoma na mesma frase", async () => {
  const antes = (await falas(page)).length, c0 = await page.evaluate(() => __tts.cancels);
  await page.keyboard.press(" ");
  assert.equal(await page.textContent("#lrau"), "▶");
  assert.ok(await page.evaluate((c0) => __tts.cancels > c0 && !speechSynthesis.speaking, c0), "parou a voz");
  assert.equal((await destaque(page)).txt, "TRADUCAO 7 começa aqui.", "destaque fica onde parou");
  await espera(200);
  assert.equal((await falas(page)).length, antes, "nada falado durante a pausa");
  const y = await page.$eval("#lrscroll", (s) => s.scrollTop);
  await page.keyboard.press(" ");
  await esperaFalas(page, antes + 1);
  assert.equal((await ultima(page)).text, "TRADUCAO 7 começa aqui.", "retoma a mesma frase");
  assert.equal(await page.textContent("#lrau"), "❚❚");
  assert.ok(Math.abs((await page.$eval("#lrscroll", (s) => s.scrollTop)) - y) < 10, "espaco nao rolou a pagina");
  // clicar no botao tambem pausa e retoma, e o espaco com o foco nele nao dispara duas vezes
  await page.click("#lrau");
  assert.equal(await page.textContent("#lrau"), "▶");
  await page.keyboard.press(" ");
  await esperaFalas(page, antes + 2);
  assert.equal(await page.textContent("#lrau"), "❚❚");
  await espera(150);
  assert.equal((await falas(page)).length, antes + 2, "uma fala so");
});

test("6. trocar voz e velocidade no menu grava no localStorage e vale ja na frase atual", async () => {
  await page.click("#lraumenu");
  const n = (await falas(page)).length;
  await page.selectOption("#auvoz", "felipe");
  await esperaFalas(page, n + 1);
  assert.equal((await ultima(page)).voz, "felipe");
  await page.$eval("#auvel", (e) => { e.value = "1.4"; e.dispatchEvent(new Event("input", { bubbles: true })); e.dispatchEvent(new Event("change", { bubbles: true })); });
  await esperaFalas(page, n + 2);
  const f = await ultima(page);
  assert.deepEqual([f.rate, f.text], [1.4, "TRADUCAO 7 começa aqui."]);
  assert.match(await page.textContent("#auvelv"), /1\.4x/);
  assert.deepEqual(await page.evaluate(() => [JSON.parse(localStorage.getItem("slos_audiovoz")).pt, localStorage.getItem("slos_audiovel")]), ["felipe", "1.4"]);
  await page.mouse.click(640, 500);
  assert.equal(await visivel(page, "#aumenu"), false, "clique fora fecha o menu");
});

test("7. trocar de idioma para; em EN le o original com voz em ingles (Premium primeiro)", async () => {
  const c0 = await page.evaluate(() => __tts.cancels);
  await page.click('#lrlang button[data-l="en"]');
  assert.equal(await page.textContent("#lrau"), "▶");
  assert.ok(await page.evaluate((c0) => __tts.cancels > c0 && !speechSynthesis.speaking && !CSS.highlights.get("lrfala"), c0), "parou e tirou o destaque");
  await page.click("#lraumenu");
  assert.deepEqual(await page.$$eval("#auvoz option", (os) => os.map((o) => o.value)), ["ava-prem", "samantha"]);
  await page.keyboard.press("Escape");
  const n = (await falas(page)).length;
  await page.click("#lrau");
  await esperaFalas(page, n + 1);
  const f = await ultima(page);
  assert.match(f.text, /^(BLOCO \d+ começa aqui\.|The second|The third|Last sentence)/);
  assert.deepEqual([f.lang, f.voz, f.rate], ["en-US", "ava-prem", 1.4]);
  await esperaDestaqueNaLinha(page);
  const d = await destaque(page);
  assert.ok(d.lado === "orig" && d.colunaVisivel && d.txt === f.text, JSON.stringify(d));
});

test("8. em EN+PT pergunta qual lado; le o escolhido e lembra da escolha", async () => {
  await page.click('#lrlang button[data-l="enpt"]');
  await page.evaluate(() => localStorage.removeItem("slos_audiolado"));
  const n = (await falas(page)).length;
  await page.click("#lrau");
  const m = await caixa(page, "#aumenu");
  assert.ok(m.visivel && m.dentroDaTela, "abriu a pergunta");
  assert.match(await page.textContent("#aumenu"), /Ler qual lado\?/);
  assert.equal((await falas(page)).length, n, "nao falou antes de escolher");
  await page.click('#aumenu button[data-lado="trad"]');
  await esperaFalas(page, n + 1);
  const f = await ultima(page);
  assert.ok(/^(TRADUCAO|A segunda|A terceira|Última)/.test(f.text) && f.lang === "pt-BR" && f.voz === "felipe", JSON.stringify(f));
  assert.equal(await visivel(page, "#aumenu"), false);
  assert.equal(await page.evaluate(() => localStorage.getItem("slos_audiolado")), "trad");
  await esperaDestaqueNaLinha(page);
  assert.equal((await destaque(page)).lado, "trad");
  await page.click("#lrau"); // pausa
  await page.evaluate(() => auPara());
  await page.click("#lrau");
  await esperaFalas(page, n + 2);
  assert.equal(await visivel(page, "#aumenu"), false, "ja sabe o lado, nao pergunta de novo");
});

test("9. fechar o leitor para a voz; trocar de livro tambem", async () => {
  assert.ok(await page.evaluate(() => speechSynthesis.speaking));
  await page.keyboard.press("Escape");
  assert.equal(await visivel(page, "#lr"), false);
  assert.ok(await page.evaluate(() => !speechSynthesis.speaking && !auAt && !CSS.highlights.get("lrfala")));
  await page.evaluate(() => { localStorage.setItem("slos_lerlang", "pt"); abrirLeitor(0); });
  await page.waitForFunction(() => lrPronto && document.querySelector(".lrtxt[data-lado='trad']"));
  await page.click("#lrau"); await page.waitForFunction(() => speechSynthesis.speaking);
  await page.evaluate(() => abrirLeitor(1));
  assert.ok(await page.evaluate(() => !speechSynthesis.speaking && !auAt), "outro livro: parou");
});

test("10. sem voz no idioma, o botao some (e volta quando a voz aparece)", async () => {
  await page.waitForFunction(() => lrPronto);
  assert.ok(await visivel(page, "#lrau"), "PT com voz pt");
  await page.evaluate(() => __tts.trocaVozes(__tts.vozes.filter((v) => !v.lang.startsWith("pt"))));
  assert.equal(await visivel(page, "#lrau"), false, "PT sem voz pt: some");
  await page.click('#lrlang button[data-l="en"]');
  assert.ok(await visivel(page, "#lrau"), "EN com voz en: aparece");
  await page.evaluate(() => __tts.trocaVozes([]));
  assert.equal(await visivel(page, "#lrau"), false, "sem voz nenhuma: some");
  await page.evaluate(() => __tts.trocaVozes([{ name: "Luciana (Enhanced)", lang: "pt-BR", voiceURI: "luciana-enh" }]));
  await page.click('#lrlang button[data-l="pt"]');
  assert.ok(await visivel(page, "#lrau"), "voz chegou depois (voiceschanged): aparece");
});

test("11. sem audio ativo o espaco continua rolando o livro; nenhum erro na pagina", async () => {
  await page.evaluate(() => document.getElementById("lrbmbtn").focus());
  const y = await page.$eval("#lrscroll", (s) => s.scrollTop);
  await page.keyboard.press(" ");
  await espera(400);
  assert.ok((await page.$eval("#lrscroll", (s) => s.scrollTop)) > y + 100, "rolou");
  assert.deepEqual(erros, []);
});
