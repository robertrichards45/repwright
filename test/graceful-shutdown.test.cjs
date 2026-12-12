// Audit: the server finishes an in-flight request and exits 0 on SIGTERM (Railway redeploys), instead of being killed.
const test = require("node:test");
const assert = require("node:assert");
const {spawn} = require("node:child_process");
const {once} = require("node:events");
const path = require("node:path");

// Windows has no POSIX signals: child.kill("SIGTERM") terminates the process instead of delivering a
// signal Node can handle, so graceful stop can only be exercised on POSIX hosts.
const posix = process.platform !== "win32";

test("SIGTERM lets an open request finish, then the server exits cleanly", {skip:posix ? false : "Windows terminates on SIGTERM instead of delivering it; runs on Linux/macOS and CI"}, async () => {
  // Disjoint test range, outside Fetch’s blocked ports and typical ephemeral ports.
  const port = 19000 + Math.floor(Math.random() * 400);
  const child = spawn(process.execPath, [path.join(__dirname, "..", "server.js")], {env:{...process.env, PORT:String(port)}, stdio:["ignore", "pipe", "pipe"]});
  const exit = once(child, "exit");
  let out = ""; child.stdout.on("data", d => out += d);
  try {
    const base = `http://127.0.0.1:${port}`;
    for (let i = 0; i < 50 && !out.includes("BeyondRep on"); i++) await new Promise(r => setTimeout(r, 100));
    const inflight = fetch(base + "/");          // a full page response
    await new Promise(r => setTimeout(r, 5));
    child.kill("SIGTERM");
    const res = await inflight;
    assert.strictEqual(res.status, 200);
    await res.text();
    const [code] = await exit;
    assert.strictEqual(code, 0);
    assert.match(out, /stopping \(SIGTERM\)/);
    await assert.rejects(fetch(base + "/api/health"), "still accepting connections after stop");
  } finally { if (child.exitCode === null) child.kill(); }
});
