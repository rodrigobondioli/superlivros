// Servidor do site na Hostinger (App web em Node.js). Sem dependências.
// Serve só o que o site usa: as três páginas, as capas e o catálogo em data/.
// O resto do repo (docs, worker, testes, CLAUDE.md…) não sai para a internet.
// Rodar local: node server.js  →  http://localhost:8080
"use strict";
const http = require("http");
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");

const RAIZ = __dirname;
const PORTA = Number(process.env.PORT) || 8080;
const PAGINAS = new Set(["index.html", "classic.html", "os.html"]);
const PASTAS = new Set(["capas", "data"]);

const TIPOS = {
  ".html": "text/html; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".ndjson": "application/x-ndjson; charset=utf-8",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
};
const COMPRIMIVEL = new Set([".html", ".json", ".ndjson", ".svg"]);

// Mesmo cache que o vercel.json dava às capas; páginas e dados sempre revalidam.
const CACHE_CAPAS = "public, max-age=2592000, stale-while-revalidate=86400";
const CACHE_PADRAO = "public, max-age=0, must-revalidate";

// Versões comprimidas guardadas em memória (o index.html tem ~4 MB).
const comprimidos = new Map();

function resolver(urlPath) {
  let p;
  try { p = decodeURIComponent(urlPath.split("?")[0]); } catch { return null; }
  if (p === "/" || p === "") return "index.html";
  p = path.posix.normalize(p).replace(/^\/+/, "");
  if (p.startsWith("..") || p.split("/").some((s) => s.startsWith("."))) return null;
  const partes = p.split("/");
  if (partes.length === 1) {
    if (PAGINAS.has(p)) return p;
    if (PAGINAS.has(p + ".html")) return p + ".html";
    return null;
  }
  return PASTAS.has(partes[0]) ? p : null;
}

function comprimido(arquivo, stat, codificacao) {
  const chave = arquivo + "|" + codificacao;
  const guardado = comprimidos.get(chave);
  if (guardado && guardado.mtime === stat.mtimeMs) return guardado.buf;
  const bruto = fs.readFileSync(arquivo);
  const buf = codificacao === "br"
    ? zlib.brotliCompressSync(bruto, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 9 } })
    : zlib.gzipSync(bruto, { level: 9 });
  comprimidos.set(chave, { mtime: stat.mtimeMs, buf });
  return buf;
}

function responder(req, res, status, corpo, cabecalhos) {
  res.writeHead(status, cabecalhos);
  res.end(req.method === "HEAD" ? undefined : corpo);
}

const servidor = http.createServer((req, res) => {
  const base = {
    "Strict-Transport-Security": "max-age=63072000",
    "X-Content-Type-Options": "nosniff",
    "Access-Control-Allow-Origin": "*",
  };
  if (req.method !== "GET" && req.method !== "HEAD") {
    return responder(req, res, 405, "Método não permitido", { ...base, Allow: "GET, HEAD" });
  }
  const rel = resolver(req.url || "/");
  const arquivo = rel && path.join(RAIZ, rel);
  let stat;
  try { stat = arquivo && fs.statSync(arquivo); } catch { stat = null; }
  if (!stat || !stat.isFile()) {
    return responder(req, res, 404, "Não encontrado", { ...base, "Content-Type": "text/plain; charset=utf-8" });
  }

  const ext = path.extname(arquivo).toLowerCase();
  const etag = `W/"${stat.size.toString(16)}-${Math.floor(stat.mtimeMs).toString(16)}"`;
  const cab = {
    ...base,
    "Content-Type": TIPOS[ext] || "application/octet-stream",
    "Cache-Control": rel.startsWith("capas/") ? CACHE_CAPAS : CACHE_PADRAO,
    "Last-Modified": stat.mtime.toUTCString(),
    ETag: etag,
  };
  if (req.headers["if-none-match"] === etag) return responder(req, res, 304, undefined, cab);

  if (COMPRIMIVEL.has(ext)) {
    cab.Vary = "Accept-Encoding";
    const aceita = String(req.headers["accept-encoding"] || "");
    const cod = /\bbr\b/.test(aceita) ? "br" : /\bgzip\b/.test(aceita) ? "gzip" : null;
    if (cod) {
      const buf = comprimido(arquivo, stat, cod);
      return responder(req, res, 200, buf, { ...cab, "Content-Encoding": cod, "Content-Length": buf.length });
    }
  }
  cab["Content-Length"] = stat.size;
  res.writeHead(200, cab);
  if (req.method === "HEAD") return res.end();
  fs.createReadStream(arquivo).pipe(res);
});

servidor.listen(PORTA, () => console.log(`Superlivros no ar na porta ${PORTA}`));
