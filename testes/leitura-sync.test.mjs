// Rota POST /leitura/sync (onde parou, marcas e marcadores entre desktop e iPad).
//   node --test testes/leitura-sync.test.mjs
// D1 de verdade (SQLite do Node). Nao toca na rede nem em IA.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import worker from "../worker/worker.js";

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
globalThis.fetch = async (u) => { throw new Error("fetch inesperado: " + u); };
const db = new DatabaseSync(":memory:");
db.exec("CREATE TABLE IF NOT EXISTS state (id TEXT PRIMARY KEY, data TEXT, updated_at INTEGER)");
const env = { DB: d1(db) };
const ORIGEM = "https://superlivros.rodrigobondioli.com";
const COD = "abc123abc123abc123abc1";
const ctx = { waitUntil() {} };

async function sync(dados, op = {}) {
  const headers = { "Content-Type": "application/json", "CF-Connecting-IP": op.ip || "1.1.1.1" };
  if (op.origem !== null) headers.Origin = op.origem || ORIGEM;
  const res = await worker.fetch(new Request("https://motor.teste/leitura/sync", { method: "POST", headers, body: JSON.stringify({ cod: op.cod || COD, dados }) }), env, ctx);
  return { status: res.status, j: await res.json() };
}

test("sem Origin ou com codigo curto e barrado", async () => {
  assert.equal((await sync({}, { origem: null })).status, 403);
  assert.equal((await sync({}, { cod: "curto" })).status, 400);
  assert.equal((await sync({}, { cod: "TEM-HIFEN-abc123abc123" })).status, 400);
});

test("desktop manda, iPad recebe a posicao mais nova e as marcas", async () => {
  const desk = await sync({
    leitura: { L1: { i: 40, n: 100, f: 0.3, ts: 2000 }, L2: { i: 5, n: 50, f: 0, ts: 1000 } },
    marcas: { L1: [{ id: "m1", r: 7, txt: "frase", ts: 1500 }] },
    marcadores: { L1: [{ id: "b1", r: 9, ts: 1600 }] },
  });
  assert.equal(desk.status, 200);
  const ipad = await sync({ leitura: { L1: { i: 10, n: 100, f: 0, ts: 1500 }, L3: { i: 1, n: 9, f: 0, ts: 3000 } } }, { ip: "2.2.2.2" });
  assert.equal(ipad.status, 200);
  assert.equal(ipad.j.dados.leitura.L1.i, 40, "o iPad tinha uma posicao velha: vence a do desktop");
  assert.ok(ipad.j.dados.leitura.L2 && ipad.j.dados.leitura.L3, "livros so de um lado continuam");
  assert.equal(ipad.j.dados.marcas.L1.length, 1);
  assert.equal(ipad.j.dados.marcadores.L1[0].id, "b1");
});

test("marca apagada num aparelho nao volta pelo outro", async () => {
  // o iPad apagou m1; o desktop, que ainda nao soube, manda m1 de novo
  await sync({ apagados: { m1: 5000 }, marcas: {} }, { ip: "2.2.2.2" });
  const desk = await sync({ marcas: { L1: [{ id: "m1", r: 7, txt: "frase", ts: 1500 }, { id: "m2", r: 8, txt: "outra", ts: 5100 }] } });
  assert.deepEqual(desk.j.dados.marcas.L1.map((m) => m.id), ["m2"]);
  assert.ok(desk.j.dados.apagados.m1);
});

test("Lendo agora: vale a acao mais nova, tirar ou desfazer", async () => {
  await sync({ lendo_off: { L2: 6000 } });
  let r = await sync({ lendo_off: { L2: -7000 } }, { ip: "2.2.2.2" });
  assert.equal(r.j.dados.lendo_off.L2, -7000, "desfez depois de tirar");
  r = await sync({ lendo_off: { L2: 6000 } });
  assert.equal(r.j.dados.lendo_off.L2, -7000, "o desktop atrasado nao tira de novo");
});

test("codigos diferentes nao se misturam e lixo nao quebra", async () => {
  const outro = await sync({ leitura: { X: { i: 1, n: 2, ts: 9 } } }, { cod: "zzzzzzzzzzzzzzzzzzzz" });
  assert.deepEqual(Object.keys(outro.j.dados.leitura), ["X"]);
  const lixo = await sync({ leitura: [1, 2], marcas: { L9: "nao e lista" }, apagados: null, lendo_off: { a: "x" } });
  assert.equal(lixo.status, 200);
  assert.equal(lixo.j.dados.leitura.L1.i, 40);
});
