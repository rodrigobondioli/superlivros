// Teste do leitor no index.html, com Playwright de verdade e o motor (/ler/indice, /ler/pagina) simulado por page.route().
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

/* ---------- motor simulado ---------- */
const N = 10, RS = Array.from({ length: N }, (_, k) => 500 + k * 3);   // rowids fora de sequencia simples, como no indice
let motor;
function novoMotor(hashComTexto) { return { hash: hashComTexto, chamadas: [], falhaTrad: false, atrasoTrad: 250 }; }
async function instala(page) {
  await page.route(/\/ler\/(indice|pagina)$/, async (route) => {
    const r = route.request(); const u = new URL(r.url()); const b = JSON.parse(r.postData() || "{}");
    motor.chamadas.push([u.pathname, b]);
    const ok = (obj, status) => route.fulfill({ status: status || 200, contentType: "application/json", headers: { "Access-Control-Allow-Origin": "*" }, body: JSON.stringify(obj) });
    if (u.pathname.endsWith("/indice")) return ok({ rs: b.livro === motor.hash ? RS : [] });
    const i = RS.indexOf(b.r);
    if (i < 0) return ok({ error: "trecho_desconhecido" }, 404);
    const out = { txt: `ORIGINAL ${i + 1}. The value of the work is in what you do with it.\n\nSecond paragraph of page ${i + 1}. <b>no html</b>`, ingles: true, trad: "" };
    if (b.traduzir) {
      await new Promise((res) => setTimeout(res, motor.atrasoTrad));
      if (motor.falhaTrad) out.trad_erro = "tempo_esgotado"; else out.trad = `TRADUCAO ${i + 1}. O valor do trabalho está no que você faz com ele.\n\nSegundo parágrafo.`;
    }
    return ok(out);
  });
}
const caixa = (page, sel) => page.$eval(sel, (el) => { const r = el.getBoundingClientRect(); return { visivel: (!!el.offsetParent || getComputedStyle(el).position === "fixed" && getComputedStyle(el).display !== "none") && r.height > 0 && r.width > 0, dentroDaTela: r.top >= 0 && r.left >= 0 && r.bottom <= innerHeight && r.right <= innerWidth, top: r.top, left: r.left, right: r.right, bottom: r.bottom, w: r.width }; });
const naFrente = (page, sel) => page.$eval(sel, (el) => { const r = el.getBoundingClientRect(); const x = r.left + r.width / 2, y = r.top + Math.min(r.height / 2, 20); const t = document.elementFromPoint(x, y); return !!t && (t === el || el.contains(t)); });
const paginas = () => motor.chamadas.filter((c) => c[0].endsWith("/pagina")).map((c) => [RS.indexOf(c[1].r) + 1, !!c[1].traduzir]);

let browser, context, page, erros = [], hash, hashVazio;
before(async () => {
  ({ browser } = await pegaPlaywright());
  context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  page = await context.newPage();
  page.on("pageerror", (e) => erros.push(String(e)));
  page.on("console", (m) => { if (m.type() === "error" && !/ERR_FILE_NOT_FOUND|Failed to load resource/.test(m.text())) erros.push("console: " + m.text()); });
  await page.goto(PAGINA);
  await page.evaluate(() => { localStorage.removeItem("slos_leitura"); localStorage.removeItem("slos_lerfs"); localStorage.removeItem("slos_lertrad"); });
  await page.reload();
  await page.waitForSelector(".bk");
  [hash, hashVazio] = await page.evaluate(() => [BOOKS[0].hash, BOOKS[1].hash]);
  motor = novoMotor(hash);
  await instala(page);
});
after(async () => { if (browser) await browser.close(); });

test("1. a gaveta do livro tem o botao 'Ler o livro', visivel logo abaixo da capa", async () => {
  await page.evaluate(() => openBook(0));
  await page.waitForSelector("#lrcta .lrabre");
  const b = await caixa(page, "#lrcta .lrabre"), hero = await caixa(page, ".bkhero");
  assert.ok(b.visivel && b.dentroDaTela, "botao na tela: " + JSON.stringify(b));
  assert.ok(b.top >= hero.bottom && b.top - hero.bottom < 40, "logo abaixo do bkhero");
  assert.ok(await naFrente(page, "#lrcta .lrabre"), "nada por cima do botao");
  assert.match(await page.textContent("#lrcta"), /Ler o livro/);
  assert.equal(await page.$eval("#lrcta .lrabre", (e) => getComputedStyle(e).backgroundColor), "rgb(231, 249, 154)", "lima");
});

test("2. abre em tela cheia por cima da gaveta: original na hora, depois a traducao; ja pre-carrega a proxima", async () => {
  await page.click("#lrcta .lrabre");
  const lr = await caixa(page, "#lr");
  assert.ok(lr.visivel && lr.top === 0 && lr.left === 0 && lr.w === 1280, "tela cheia: " + JSON.stringify(lr));
  await page.waitForSelector("#lrorig .lrtxt");
  assert.match(await page.textContent("#lrorig"), /^ORIGINAL 1\./);
  assert.match(await page.textContent("#lrtrad"), /Traduzindo/, "enquanto traduz, avisa");
  assert.equal(await page.$eval("#lrorig .lrtxt", (e) => e.innerHTML.includes("&lt;b&gt;")), true, "texto do livro entra como texto");
  await page.waitForSelector("#lrtrad .lrtxt");
  assert.match(await page.textContent("#lrtrad"), /^TRADUCAO 1\./);
  const or = await caixa(page, "#lrcolor"), tr = await caixa(page, "#lrcoltr");
  assert.ok(or.visivel && tr.visivel && Math.abs(or.top - tr.top) < 2 && tr.left >= or.right - 1, "duas colunas lado a lado: " + JSON.stringify([or, tr]));
  assert.ok(await naFrente(page, "#lrorig .lrtxt") && await naFrente(page, "#lrtrad .lrtxt"), "o leitor fica por cima da gaveta");
  const st = await page.$eval("#lrtrad .lrtxt", (e) => { const c = getComputedStyle(e); return { fam: c.fontFamily, ws: c.whiteSpace, fs: c.fontSize, lh: parseFloat(c.lineHeight) / parseFloat(c.fontSize) }; });
  assert.match(st.fam, /Georgia/); assert.equal(st.ws, "pre-line"); assert.equal(st.fs, "19px"); assert.ok(Math.abs(st.lh - 1.72) < 0.02);
  assert.equal(await page.textContent("#lrpag"), "pág. 1 de 10 · 10%");
  assert.equal(await page.$eval("#lrant", (e) => e.disabled), true);
  for (const sel of ["#lrant", "#lrprox", "#lrbar", "#lrtradbtn", ".lrtop .lrb[aria-label='Fechar']"]) {
    const c = await caixa(page, sel); assert.ok(c.visivel && c.dentroDaTela, sel + " na tela: " + JSON.stringify(c));
  }
  await page.waitForFunction(() => document.querySelectorAll("#lr").length && true);
  await new Promise((r) => setTimeout(r, 400));
  assert.deepEqual(paginas(), [[1, false], [1, true], [2, true]], "original, traducao, e a proxima ja com traducao");
});

test("3. seta pra direita vai pra proxima, que ja veio pronta; posicao salva", async () => {
  const antes = paginas().length;
  await page.keyboard.press("ArrowRight");
  await page.waitForFunction(() => /^ORIGINAL 2\./.test(document.getElementById("lrorig").textContent));
  assert.match(await page.textContent("#lrtrad"), /^TRADUCAO 2\./, "traducao na hora, do pre-carregamento");
  assert.equal(await page.textContent("#lrpag"), "pág. 2 de 10 · 20%");
  assert.equal(await page.$eval("#lrfill", (e) => e.style.width), "20%");
  await new Promise((r) => setTimeout(r, 400));
  assert.deepEqual(paginas().slice(antes), [[3, true]], "so pre-carregou a 3");
  const pos = await page.evaluate((h) => JSON.parse(localStorage.getItem("slos_leitura"))[h], hash);
  assert.equal(pos.i, 1); assert.equal(pos.n, 10);
  await page.keyboard.press("ArrowLeft");
  await page.waitForFunction(() => /^ORIGINAL 1\./.test(document.getElementById("lrorig").textContent));
  await page.click("#lrprox");
  await page.waitForFunction(() => /^ORIGINAL 2\./.test(document.getElementById("lrorig").textContent));
});

test("4. A+ / A- mudam a letra (14 a 28) e salvam", async () => {
  await page.click(".lrtop .lrb[aria-label='Letra maior']");
  assert.equal(await page.$eval("#lrorig .lrtxt", (e) => getComputedStyle(e).fontSize), "21px");
  assert.equal(await page.evaluate(() => localStorage.getItem("slos_lerfs")), "21");
  for (let k = 0; k < 10; k++) await page.click(".lrtop .lrb[aria-label='Letra maior']");
  assert.equal(await page.evaluate(() => localStorage.getItem("slos_lerfs")), "28", "teto 28");
  for (let k = 0; k < 10; k++) await page.click(".lrtop .lrb[aria-label='Letra menor']");
  assert.equal(await page.evaluate(() => localStorage.getItem("slos_lerfs")), "14", "piso 14");
  await page.evaluate(() => { localStorage.setItem("slos_lerfs", "19"); document.getElementById("lr").style.setProperty("--lrfs", "19px"); });
});

test("5. clicar na barra pula pro ponto do livro", async () => {
  const bar = await caixa(page, "#lrbar");
  await page.mouse.click(bar.left + bar.w * 0.75, (bar.top + bar.bottom) / 2);
  await page.waitForFunction(() => /^ORIGINAL 8\./.test(document.getElementById("lrorig").textContent));
  assert.equal(await page.textContent("#lrpag"), "pág. 8 de 10 · 80%");
  await page.waitForSelector("#lrtrad .lrtxt");
});

test("6. traducao que falha mostra o motivo e 'tentar de novo' funciona", async () => {
  motor.falhaTrad = true;
  await page.mouse.click(1, 1);   // nada
  await page.click("#lrprox");    // pag 9 (o pre-carregamento ja tinha vindo com traducao ok antes de ligar a falha?)
  await page.waitForFunction(() => /^ORIGINAL 9\./.test(document.getElementById("lrorig").textContent));
  await page.click("#lrprox");    // pag 10: pre-carregada ja com a falha
  await page.waitForFunction(() => /^ORIGINAL 10\./.test(document.getElementById("lrorig").textContent));
  await page.waitForFunction(() => /não veio/.test(document.getElementById("lrtrad").textContent), null, { timeout: 5000 });
  assert.match(await page.textContent("#lrtrad"), /demorou demais/);
  const a = await caixa(page, "#lrtrad .lrmsg a"); assert.ok(a.visivel && a.dentroDaTela);
  motor.falhaTrad = false;
  await page.click("#lrtrad .lrmsg a");
  assert.match(await page.textContent("#lrtrad"), /Traduzindo/);
  await page.waitForSelector("#lrtrad .lrtxt");
  assert.match(await page.textContent("#lrtrad"), /^TRADUCAO 10\./);
  assert.equal(await page.$eval("#lrprox", (e) => e.disabled), true, "ultima pagina: sem proxima");
});

test("7. desligar a Traducao deixa uma coluna so, e lembra", async () => {
  await page.click("#lrtradbtn");
  assert.equal(await page.evaluate(() => localStorage.getItem("slos_lertrad")), "0");
  const tr = await page.$eval("#lrcoltr", (e) => !!e.offsetParent);
  assert.equal(tr, false, "coluna da traducao some");
  const or = await caixa(page, "#lrcolor");
  assert.ok(or.visivel && or.left > 100 && 1280 - or.right > 100, "original centralizado: " + JSON.stringify(or));
  await page.click("#lrtradbtn");
  assert.equal(await page.evaluate(() => localStorage.getItem("slos_lertrad")), "1");
  await page.waitForSelector("#lrtrad .lrtxt");
});

test("8. Esc fecha e a gaveta mostra 'Continuar lendo' com a pagina e o percentual", async () => {
  await page.keyboard.press("Escape");
  assert.equal(await page.$eval("#lr", (e) => getComputedStyle(e).display !== "none" && e.getBoundingClientRect().height > 0), false, "leitor fechado");
  assert.ok((await caixa(page, "#sheet")).visivel, "a gaveta continua aberta embaixo");
  assert.match(await page.textContent("#lrcta"), /Continuar lendo/);
  assert.match(await page.textContent("#lrcta"), /parou na pág\. 10 de 10 · 100%/);
  const p = await caixa(page, "#lrcta .lrpos"); assert.ok(p.visivel && p.dentroDaTela);
  // reabrir volta na pagina salva, sem pedir o indice de novo
  const nIdx = motor.chamadas.filter((c) => c[0].endsWith("/indice")).length;
  await page.click("#lrcta .lrabre");
  await page.waitForFunction(() => /^ORIGINAL 10\./.test(document.getElementById("lrorig").textContent));
  assert.equal(motor.chamadas.filter((c) => c[0].endsWith("/indice")).length, nIdx, "indice em cache");
  await page.click(".lrtop .lrb[aria-label='Fechar']");
});

test("9. livro sem trechos no indice: mensagem do PDF escaneado", async () => {
  await page.evaluate(() => openBook(1));
  await page.click("#lrcta .lrabre");
  await page.waitForFunction(() => /PDF escaneado/.test(document.getElementById("lrorig").textContent));
  assert.ok((await caixa(page, "#lrorig .lrmsg")).dentroDaTela);
  assert.equal(await page.textContent("#lrpag"), "");
  assert.equal(await page.$eval("#lrcoltr", (e) => !!e.offsetParent), false, "sem coluna de traducao");
  await page.keyboard.press("Escape");
  assert.match(await page.textContent("#lrcta"), /Ler o livro/, "nao virou 'continuar'");
});

test("10. celular: uma coluna, abas Original | Traducao, sem A-/A+", async () => {
  await page.setViewportSize({ width: 375, height: 760 });
  await page.evaluate(() => openBook(0));
  await page.click("#lrcta .lrabre");
  await page.waitForSelector("#lrtrad .lrtxt");
  assert.equal(await page.$eval(".lrtop .lrb[aria-label='Letra maior']", (e) => !!e.offsetParent), false, "A+ escondido");
  const abas = await caixa(page, ".lrabas"); assert.ok(abas.visivel && abas.dentroDaTela, "abas na tela");
  assert.equal(await page.$eval("#lrcolor", (e) => !!e.offsetParent), false, "abre na aba Traducao");
  const tr = await caixa(page, "#lrcoltr"); assert.ok(tr.visivel && tr.w > 360, "traducao ocupa a largura: " + JSON.stringify(tr));
  await page.click(".lrabas button[data-a='orig']");
  assert.equal(await page.$eval("#lrcoltr", (e) => !!e.offsetParent), false);
  assert.ok((await caixa(page, "#lrcolor")).visivel);
  for (const sel of ["#lrant", "#lrprox", "#lrtradbtn"]) { const c = await caixa(page, sel); assert.ok(c.visivel && c.dentroDaTela, sel + " na tela do celular: " + JSON.stringify(c)); }
  const larg = await page.evaluate(() => document.getElementById("lr").scrollWidth);
  assert.ok(larg <= 375, "nada vaza pro lado: " + larg);
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 1280, height: 800 });
});

test("11. leitura e marcas entram no backup; nenhum erro na pagina", async () => {
  const keys = await page.evaluate(() => LS_KEYS);
  assert.ok(keys.includes("slos_leitura") && keys.includes("slos_marcas"));
  assert.deepEqual(erros, []);
});
