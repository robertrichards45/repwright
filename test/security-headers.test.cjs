// Audit: security headers on pages, files and API replies; only GET/HEAD for app files; no private files served.
const test = require("node:test");
const assert = require("node:assert");
const {spawn} = require("node:child_process");
const path = require("node:path");

test("security headers, method gate and private files", async () => {
  // Disjoint test range, outside Fetch’s blocked ports and typical ephemeral ports.
  const port = 19500 + Math.floor(Math.random() * 400);
  const child = spawn(process.execPath, [path.join(__dirname, "..", "server.js")], {env:{...process.env, PORT:String(port)}, stdio:["ignore", "pipe", "ignore"]});
  let out = ""; child.stdout.on("data", d => out += d);
  try {
    for (let i = 0; i < 50 && !out.includes("BeyondRep on"); i++) await new Promise(r => setTimeout(r, 100));
    const base = `http://127.0.0.1:${port}`;
    for (const p of ["/", "/app.js", "/fonts/fonts.css", "/api/health", "/api/nope"]) {
      const r = await fetch(base + p);
      assert.strictEqual(r.headers.get("x-frame-options"), "SAMEORIGIN", p);
      assert.match(r.headers.get("content-security-policy") || "", /frame-ancestors 'self'/, p);
      if (p !== "/api/health" && p !== "/api/nope") {
        const csp = r.headers.get("content-security-policy");
        assert.match(csp, /script-src 'self' 'wasm-unsafe-eval'(;|$)/, p);
        assert.doesNotMatch(csp, /script-src[^;]*'unsafe-inline'/, "inline script must stay blocked");
        assert.match(csp, /connect-src 'self'/); assert.match(csp, /object-src 'none'/);
      }
      assert.strictEqual(r.headers.get("referrer-policy"), "no-referrer", p);
      assert.strictEqual(r.headers.get("x-content-type-options"), "nosniff", p);
      assert.match(r.headers.get("permissions-policy") || "", /camera=\(self\).*payment=\(\)/, p);
      assert.match(r.headers.get("strict-transport-security") || "", /max-age=\d+/, p);
      await r.arrayBuffer();
    }
    const del = await fetch(base + "/index.html", {method:"DELETE"});
    assert.strictEqual(del.status, 405); assert.strictEqual(del.headers.get("allow"), "GET, HEAD");
    for (const p of ["/server.js", "/package.json", "/.git/config", "/..%2f..%2fserver.js"]) {
      const r = await fetch(base + p); const body = await r.text();
      assert.ok(!/require\(|"dependencies"|\[core\]/.test(body), `private file content served for ${p}`);
    }
  } finally { child.kill(); }
});
