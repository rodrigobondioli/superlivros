// Rotas do leitor: POST /ler/indice e POST /ler/pagina (livro inteiro, pagina a pagina, traducao em cache).
//   node --test testes/leitor-motor.test.mjs
// D1 de verdade (SQLite do Node, com FTS5) e Gemini simulado so pra traducao. Nao toca na rede.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import worker from "../worker/worker.js";

const ORIGEM = "https://superlivros.rodrigobondioli.com";

function d1(db) {
  const stmt = (sql, params) => ({
    bind: (...p) => stmt(sql, p),
    async first(col) { const row = db.prepare(sql).get(...params); if (row == null) return null; return col ? row[col] : row; },
    async all() {
      if (/^\s*(select|with|pragma)/i.test(sql)) return { success: true, results: db.prepare(sql).all(...params), meta: {} };
      const r = db.prepare(sql).run(...params);
      return { success: true, results: [], meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } };
    },
    async run() { return this.all(); },
  });
  return { prepare: (sql) => stmt(sql, []), async batch(xs) { const out = []; for (const s of xs) out.push(await s.all()); return out; } };
}

/* ---------- um livro em ingles cortado em trechos que se sobrepoem, como a carga do indice ---------- */
const FRASES = Array.from({ length: 60 }, (_, k) => `Sentence number ${k} says that the value of the work is in what you do with it, and this is not a small thing. `);
const LIVRO_EN = FRASES.join("");
const TAM = 900, SOBRE = 200;
const PEDACOS = [];
for (let ini = 0; ini < LIVRO_EN.length; ini += TAM - SOBRE) { PEDACOS.push(LIVRO_EN.slice(ini, ini + TAM)); if (ini + TAM >= LIVRO_EN.length) break; }
const PT = "Este livro diz que o valor do trabalho está no que você faz com ele, e isso não é pouca coisa. Para quem lê em português, não há o que traduzir. ".repeat(4);

const db = new DatabaseSync(":memory:"), dbT = new DatabaseSync(":memory:");
dbT.exec("CREATE TABLE IF NOT EXISTS trechos (id TEXT, livro TEXT, txt TEXT)");
dbT.exec("CREATE VIRTUAL TABLE IF NOT EXISTS busca USING fts5(livro, txt, content='trechos', content_rowid='rowid', tokenize='porter unicode61 remove_diacritics 2')");
dbT.exec("CREATE TRIGGER IF NOT EXISTS trechos_ai AFTER INSERT ON trechos BEGIN INSERT INTO busca(rowid, livro, txt) VALUES (new.rowid, new.livro, new.txt); END");
const ins = dbT.prepare("INSERT INTO trechos (id, livro, txt) VALUES (?,?,?)");
// carga fora de ordem de proposito (subiu em paralelo): o rowid nao segue o livro, o numero do id segue
const ordemCarga = PEDACOS.map((_, k) => k).sort((a, b) => ((a * 7) % PEDACOS.length) - ((b * 7) % PEDACOS.length));
const rowidDo = {};
for (const k of ordemCarga) { const r = ins.run(`enlivro1-${k}`, "enlivro1", PEDACOS[k]); rowidDo[k] = Number(r.lastInsertRowid); }
ins.run("ptlivro2-0", "ptlivro2", PT);
for (let k = 0; k < 5; k++) ins.run(`outro3-${k}`, "outro3", "Some other book entirely, with the and of. " + k);

const sim = { chamadas: 0, falha: null };
globalThis.fetch = async (url, init) => {
  const u = String(url);
  if (u.includes("generativelanguage.googleapis.com")) {
    sim.chamadas++;
    if (sim.falha === "rede") throw new TypeError("fetch failed");
    if (sim.falha === "500") return new Response(JSON.stringify({ error: { message: "boom" } }), { status: 500 });
    const prompt = JSON.parse(init.body).contents[0].parts[0].text;
    const trecho = prompt.split("<<<\n")[1].split("\n>>>")[0];
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ t: "TRADUZIDO: " + trecho.slice(0, 40) }) }] }, finishReason: "STOP" }] }), { status: 200 });
  }
  if (u.includes("api.anthropic.com")) throw new Error("o leitor nunca pode chamar o Claude");
  throw new Error("fetch inesperado: " + u);
};

const BASE = { DB: d1(db), TRECHOS: d1(dbT), GEMINI_API_KEY: "g" };
let env = { ...BASE };
let pend = [];
const ctx = { waitUntil(p) { pend.push(p); } };
async function chama(rota, body, headers = { Origin: ORIGEM }) {
  const corpo = JSON.stringify(body);
  const r = await worker.fetch(new Request("https://motor.teste" + rota, { method: "POST", headers: { "Content-Type": "application/json", "Content-Length": String(corpo.length), "CF-Connecting-IP": "1.2.3.4", ...headers }, body: corpo }), env, ctx);
  const j = await r.json().catch(() => ({}));
  await Promise.all(pend); pend = [];
  return { status: r.status, j };
}
const logTraduz = () => { try { return db.prepare("SELECT rota, status, modelo FROM log WHERE rota LIKE '/ler%' ORDER BY id").all().map((x) => ({ ...x })); } catch (e) { return []; } };
beforeEach(() => {
  env = { ...BASE }; sim.chamadas = 0; sim.falha = null; pend = [];
  try { db.exec("DELETE FROM log"); db.exec("DELETE FROM rl"); } catch (e) {}
  try { dbT.exec("DELETE FROM traducao"); } catch (e) {}
});

test("1. sem Origin (ou de origem estranha): 403 nas duas rotas, sem chamar nada", async () => {
  assert.equal((await chama("/ler/indice", { livro: "enlivro1" }, {})).status, 403);
  assert.equal((await chama("/ler/pagina", { r: 1, traduzir: true }, {})).status, 403);
  assert.equal((await chama("/ler/pagina", { r: 1, traduzir: true }, { Origin: "https://malandro.com" })).status, 403);
  assert.equal(sim.chamadas, 0);
});

test("2. indice: rowids na ordem do livro (pelo numero do id), so do livro pedido; sem TRECHOS, lista vazia", async () => {
  const r = await chama("/ler/indice", { livro: "enlivro1" });
  assert.equal(r.status, 200);
  assert.deepEqual(r.j.rs, PEDACOS.map((_, k) => rowidDo[k]));
  assert.notDeepEqual(r.j.rs, [...r.j.rs].sort((a, b) => a - b), "o teste so vale se a carga estiver fora de ordem");
  assert.deepEqual((await chama("/ler/indice", { livro: "naoexiste9" })).j.rs, []);
  delete env.TRECHOS;
  const v = await chama("/ler/indice", { livro: "enlivro1" });
  assert.equal(v.status, 200); assert.deepEqual(v.j.rs, []);
  assert.equal(sim.chamadas, 0, "o indice nao custa nada");
});

test("3. paginas em sequencia remontam o livro sem repetir a sobreposicao", async () => {
  const rs = (await chama("/ler/indice", { livro: "enlivro1" })).j.rs;
  let montado = "";
  for (let i = 0; i < rs.length; i++) {
    const p = await chama("/ler/pagina", { r: rs[i], ant: i ? rs[i - 1] : 0, traduzir: false });
    assert.equal(p.status, 200);
    assert.equal(p.j.ingles, true);
    assert.equal(p.j.trad, "");
    montado += p.j.txt;
  }
  assert.equal(montado, LIVRO_EN, "o texto inteiro, uma vez so");
  assert.equal(sim.chamadas, 0, "traduzir:false nao chama o Flash");
  assert.deepEqual(logTraduz(), [], "ler sem traduzir nao vai pro log");
});

test("4. traducao: primeira vez chama o Flash e grava; segunda vem do cache (Flash 1x, log 1x)", async () => {
  const rs = (await chama("/ler/indice", { livro: "enlivro1" })).j.rs;
  const a = await chama("/ler/pagina", { r: rs[2], ant: rs[1], traduzir: true });
  assert.equal(a.status, 200);
  assert.match(a.j.trad, /^TRADUZIDO: /);
  assert.ok(!a.j.trad_erro);
  const b = await chama("/ler/pagina", { r: rs[2], ant: rs[1], traduzir: true });
  assert.equal(b.j.trad, a.j.trad);
  assert.equal(b.j.txt, a.j.txt);
  assert.equal(sim.chamadas, 1, "Flash chamado uma vez so");
  assert.deepEqual(logTraduz(), [{ rota: "/ler/traduz", status: 200, modelo: "gemini-3.8-flash" }], "so a traducao nova vai pro log");
  const row = dbT.prepare("SELECT r, txt FROM traducao").all();
  assert.equal(row.length, 1); assert.equal(row[0].r, rs[2]);
});

test("5. livro em portugues nao traduz", async () => {
  const rs = (await chama("/ler/indice", { livro: "ptlivro2" })).j.rs;
  assert.equal(rs.length, 1);
  const p = await chama("/ler/pagina", { r: rs[0], traduzir: true });
  assert.equal(p.j.ingles, false);
  assert.equal(p.j.trad, "");
  assert.ok(!p.j.trad_erro);
  assert.equal(p.j.txt, PT);
  assert.equal(sim.chamadas, 0);
});

test("6. falha do Gemini: devolve o original com trad_erro, nao grava, e tenta de novo na proxima", async () => {
  const rs = (await chama("/ler/indice", { livro: "enlivro1" })).j.rs;
  sim.falha = "500";
  let p = await chama("/ler/pagina", { r: rs[3], ant: rs[2], traduzir: true });
  assert.equal(p.status, 200);
  assert.ok(p.j.txt.length > 100, "o original vem assim mesmo");
  assert.equal(p.j.trad, ""); assert.equal(p.j.trad_erro, "gemini_error");
  sim.falha = "rede";
  p = await chama("/ler/pagina", { r: rs[3], ant: rs[2], traduzir: true });
  assert.equal(p.j.trad_erro, "rede");
  assert.equal(dbT.prepare("SELECT COUNT(*) n FROM traducao").get().n, 0, "falha nao grava");
  sim.falha = null;
  p = await chama("/ler/pagina", { r: rs[3], ant: rs[2], traduzir: true });
  assert.match(p.j.trad, /^TRADUZIDO/); assert.ok(!p.j.trad_erro);
  assert.equal(sim.chamadas, 3);
  assert.deepEqual(logTraduz().map((x) => x.status), [500, 502, 200]);
});

test("7. limite de 400 traducoes por hora por IP; cache nao conta", async () => {
  const rs = (await chama("/ler/indice", { livro: "enlivro1" })).j.rs;
  await chama("/ler/pagina", { r: rs[0], traduzir: true });            // vai pro cache
  const agora = Math.floor(Date.now() / 1000);
  db.exec(`INSERT OR REPLACE INTO rl (ip,n,janela) VALUES ('ler:1.2.3.4', 400, ${agora - (agora % 3600)})`);
  const p = await chama("/ler/pagina", { r: rs[1], ant: rs[0], traduzir: true });
  assert.equal(p.status, 200); assert.equal(p.j.trad_erro, "limite"); assert.ok(p.j.txt);
  const c = await chama("/ler/pagina", { r: rs[0], traduzir: true });
  assert.match(c.j.trad, /^TRADUZIDO/, "o que ja esta no cache continua vindo");
  assert.equal(sim.chamadas, 1);
});

test("8. pagina invalida ou inexistente", async () => {
  assert.equal((await chama("/ler/pagina", {})).status, 400);
  assert.equal((await chama("/ler/pagina", { r: 999999 })).status, 404);
});

test("9. rota desconhecida da 404 e nao grava nada no banco (antes caia no sync e gravava em state)", async () => {
  db.exec("CREATE TABLE IF NOT EXISTS state (id TEXT PRIMARY KEY, data TEXT, updated_at INTEGER)");
  const r = await chama("/rota-que-nao-existe", { livro: "x" });
  assert.equal(r.status, 404);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM state").get().n, 0);
});

test("10. primeiro bloco (sem anterior) que comeca no meio da frase pula ate a primeira frase inteira", async () => {
  const ins2 = dbT.prepare("INSERT INTO trechos (id, livro, txt) VALUES (?,?,?)");
  const r1 = Number(ins2.run("cortado4-0", "cortado4", "of the chapter that came before. The real start of the book is here, and the work goes on with the and of.").lastInsertRowid);
  const r2 = Number(ins2.run("inteiro5-0", "inteiro5", "Chapter One. The book starts clean with the and of it.").lastInsertRowid);
  const r3 = Number(ins2.run("semponto6-0", "semponto6", "and nothing here has a full stop in the first part " + "x ".repeat(350) + ". The end.").lastInsertRowid);
  assert.equal((await chama("/ler/pagina", { r: r1 })).j.txt, "The real start of the book is here, and the work goes on with the and of.");
  assert.equal((await chama("/ler/pagina", { r: r2 })).j.txt, "Chapter One. The book starts clean with the and of it.", "ja comeca numa frase: fica");
  assert.match((await chama("/ler/pagina", { r: r3 })).j.txt, /^and nothing/, "sem frase nos 600 primeiros: fica como esta");
});
