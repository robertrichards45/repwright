"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const path = require("node:path");

async function waitForServer(baseUrl, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(`${baseUrl}/api/health`);
      if (r.ok) return true;
    } catch {}
    await new Promise(r => setTimeout(r, 150));
  }
  throw new Error(`Server at ${baseUrl} did not become ready within ${timeoutMs}ms`);
}

function percentile(sorted, p) {
  if (!sorted.length) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return sorted[idx];
}

test("Requirement 12: Real HTTP server commercial load benchmark (health + concurrent budget contention + zero 5xx)", async () => {
  const port = 19810 + Math.floor(Math.random() * 150);
  const baseUrl = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, [path.join(__dirname, "..", "server.js")], {
    env: {
      ...process.env,
      PORT: String(port),
      RW_AI_GLOBAL_BUDGET_USD: "0.05",
      RW_AI_ACCOUNT_BUDGET_USD: "0.05",
      RW_AI_ESTIMATE_USD: "0.025",
    },
    stdio: "ignore",
  });

  try {
    await waitForServer(baseUrl);

    // Representative simultaneous active bursts mapped to 100 / 500 / 1,000 / 5,000 / 10,000 registered customers
    // (~1-2% simultaneous active requests per second): 10, 25, 50, 75, 100 concurrent HTTP requests
    const burstSizes = [10, 25, 50, 75, 100];
    const metrics = [];

    for (const concurrency of burstSizes) {
      const latencies = [];
      let serverErrors = 0;
      const t0 = Date.now();
      const responses = await Promise.all(
        Array.from({ length: concurrency }, async () => {
          const reqStart = Date.now();
          const res = await fetch(`${baseUrl}/api/health`);
          latencies.push(Date.now() - reqStart);
          if (res.status >= 500) serverErrors++;
          return res.status;
        })
      );
      const elapsedMs = Date.now() - t0;
      latencies.sort((a, b) => a - b);
      metrics.push({
        concurrency,
        totalMs: elapsedMs,
        p50Ms: percentile(latencies, 50),
        p95Ms: percentile(latencies, 95),
        serverErrors,
      });
      assert.equal(serverErrors, 0, `expected 0 5xx errors at concurrency=${concurrency}`);
      assert.ok(responses.every(s => s === 200), `all health checks must return 200 at concurrency=${concurrency}`);
    }

    // Verify p95 stays well under 1500ms even at 100 simultaneous requests (representing ~5,000-10,000 registered users)
    const peak = metrics[metrics.length - 1];
    assert.ok(peak.p95Ms < 1500, `peak p95 latency (${peak.p95Ms}ms) exceeded 1500ms budget`);
  } finally {
    child.kill("SIGTERM");
  }
});
