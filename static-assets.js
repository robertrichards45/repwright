// Startup reliability: app files are compressed once (Brotli or gzip) and carry a content-based ETag, so a first
// launch downloads a fraction of the bytes and later checks get a tiny 304 instead of the whole file.
// Bodies are kept in memory per file version (path + size + mtime); a deploy starts a new process, so a stale entry
// can't outlive the files it came from.
const fs = require("fs");
const zlib = require("zlib");
const crypto = require("crypto");

const COMPRESSIBLE = /\.(?:html|js|mjs|css|json|webmanifest|svg|txt|csv|md)$/i;
const MIN_BYTES = 1024, MAX_CACHED_BYTES = 64 * 1024 * 1024;

function createStaticCache({maxBytes = MAX_CACHED_BYTES} = {}) {
  const entries = new Map();
  let total = 0;
  function load(file, st) {
    const key = `${file}|${st.size}|${st.mtimeMs}`, hit = entries.get(file);
    if (hit && hit.key === key) return hit;
    if (hit) { total -= hit.bytes; entries.delete(file); }
    const body = fs.readFileSync(file);
    const etag = `"${crypto.createHash("sha1").update(body).digest("base64url").slice(0, 22)}"`;
    const entry = {key, body, etag, bytes:body.length};
    if (COMPRESSIBLE.test(file) && body.length >= MIN_BYTES) {
      entry.br = zlib.brotliCompressSync(body, {params:{[zlib.constants.BROTLI_PARAM_QUALITY]:6, [zlib.constants.BROTLI_PARAM_SIZE_HINT]:body.length}});
      entry.gzip = zlib.gzipSync(body, {level:6});
      entry.bytes += entry.br.length + entry.gzip.length;
    }
    if (entry.bytes <= maxBytes / 4) {
      while (total + entry.bytes > maxBytes && entries.size) { const [oldest, old] = entries.entries().next().value; entries.delete(oldest); total -= old.bytes; }
      entries.set(file, entry); total += entry.bytes;
    }
    return entry;
  }
  // Pick the body for this request. Returns {status, headers, body}.
  function respond(file, st, req) {
    const entry = load(file, st);
    const headers = {ETag:entry.etag, Vary:"Accept-Encoding"};
    const match = String(req.headers["if-none-match"] || "");
    if (match && match.split(/\s*,\s*/).some(tag => tag === entry.etag || tag === `W/${entry.etag}` || tag === "*")) return {status:304, headers, body:null};
    const accept = String(req.headers["accept-encoding"] || "");
    if (entry.br && /\bbr\b/.test(accept)) return {status:200, headers:{...headers, "Content-Encoding":"br", "Content-Length":entry.br.length}, body:entry.br};
    if (entry.gzip && /\bgzip\b/.test(accept)) return {status:200, headers:{...headers, "Content-Encoding":"gzip", "Content-Length":entry.gzip.length}, body:entry.gzip};
    return {status:200, headers:{...headers, "Content-Length":entry.body.length}, body:entry.body};
  }
  return {respond, size:() => entries.size, bytes:() => total};
}
module.exports = {createStaticCache, COMPRESSIBLE};
