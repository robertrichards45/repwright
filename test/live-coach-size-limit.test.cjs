"use strict";
// Live voice is refused when instructions and tools pass 16,384 tokens, which a normal training history used to do.
const test = require("node:test"), assert = require("node:assert/strict");
const { startCoachCall } = require("../live-coach");
const pieces = t => (String(t).match(/[A-Za-z]{1,8}|\d{1,3}|[^\sA-Za-z\d]{1,2}/g) || []).length;
async function session(context, extra = {}) {
  let s;
  await startCoachCall({ name: "openai", key: "k" }, { sdp: "v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n", context, changes: true, setCapture: true, unifiedTools: true, ...extra },
    async (_, req) => { s = JSON.parse(req.body.get("session")); return new Response("v=0\r\n", { status: 201 }); });
  return s;
}
const total = s => pieces(s.instructions) + Math.ceil(pieces(JSON.stringify(s.tools)) * 0.83);
const history = n => Array.from({ length: n }, (_, i) => `2026-12-${String(i % 28 + 1).padStart(2, "0")} Bench press 185x8, 190x6, 195x5 RPE 8.5; note ${i}`);

test("a long history is shortened to whole lines and the call still fits", async () => {
  const lines = history(400), s = await session(lines.join("\n"));
  assert.ok(total(s) < 16000, String(total(s)));
  assert.ok(s.instructions.includes(lines[0]), "the first, most important lines stay");
  assert.match(s.instructions, /Shortened to fit: use beyondrep_read for the rest/);
  assert.ok(s.tools.some(t => t.name === "beyondrep_read"), "the tool that fetches the rest is there");
  assert.doesNotMatch(s.instructions, /\u0000/);
});
test("one long record is cut, not dropped; a restart's earlier turns still fit", async () => {
  const recent = Array.from({ length: 10 }, (_, i) => ({ role: i % 2 ? "assistant" : "user", content: `turn ${i} `.repeat(80) }));
  const s = await session(history(400).join(" | "), { recent });
  assert.ok(total(s) < 16000, String(total(s)));
  assert.ok(s.instructions.split("Bench press").length > 10);
  assert.match(s.instructions, /Earlier in this conversation/);
});
test("a short context is passed through untouched, including replacement patterns", async () => {
  const s = await session("Two sets left. $& costs $1");
  assert.match(s.instructions, /Two sets left\. \$& costs \$1/);
  assert.doesNotMatch(s.instructions, /Shortened to fit/);
});
