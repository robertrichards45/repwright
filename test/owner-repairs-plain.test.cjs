// The owner's Repairs screen speaks plainly: four groups, one sentence each, buttons only where he must act.
const test = require("node:test");
const assert = require("node:assert/strict");
const { plainRepairsHtml } = require("../public/owner-command-center.js");

const job = (id, state, extra = {}) => ({ id, label: "Problem " + id, state, ...extra });

test("repairs are grouped by what the owner has to do", () => {
  const html = plainRepairsHtml([
    job("a", "awaiting_owner_approval"), job("b", "pr_opened", { prNumber: 9 }), job("c", "failed"),
    job("d", "monitoring"), job("e", "historical_only"), job("f", "repair_dispatched", { dispatchReceipt: { status: "started" } }),
  ], [], true);
  const group = id => (html.split(`id="rp-${id}"`)[1] || "").split('class="rp-group')[0];
  assert.match(html, /2 things need you/);
  assert.match(group("needs"), /Problem a[\s\S]*Fix it[\s\S]*Skip/);
  assert.match(group("stuck"), /Problem c[\s\S]*couldn't fix[\s\S]*Try again/i);
  assert.match(group("working"), /Problem b[\s\S]*goes live by itself\. · fix #9/);
  assert.match(group("working"), /Problem f[\s\S]*Claude is working on a fix/);
  assert.doesNotMatch(group("working"), /<button/);
  assert.match(group("done"), /Problem d[\s\S]*Fixed/);
  assert.doesNotMatch(html, /Problem e/);
  assert.match(html, /id="ownerQuickReportForm"/);
  assert.doesNotMatch(html, /isn't set up on the server/);
});

test("calm when nothing needs the owner, and says so when repairs can't start", () => {
  const html = plainRepairsHtml([job("x", "deployed")], [], false);
  assert.match(html, /Nothing needs you right now/);
  assert.match(html, /isn't set up on the server/);
  assert.match(plainRepairsHtml([], [], true), /No problems reported yet/);
});

test("support reports awaiting review show under Needs you", () => {
  const html = plainRepairsHtml([], [{ receivedId: "r1" }], true);
  assert.match(html, /1 thing needs you/);
  assert.match(html, /A user reported a problem[\s\S]*data-oc-tab="support"/);
});

test("code-review findings say they won't start on their own and offer Fix it", () => {
  const html = plainRepairsHtml([{ id: "AC-003", label: "AI spend controls", state: "detected", source: "independent_audit", priority: "critical" }], [], true);
  const audit = html.split('id="rp-audit"')[1] || "";
  assert.match(audit, /AI spend controls[\s\S]*Important[\s\S]*won't start until you tap Fix it/);
  assert.match(audit, /data-owner-dev-act="send_to_agent"[^>]*>Fix it</);
  assert.doesNotMatch(html, /id="rp-working"/);
});

test("a repair only says Claude is working once Claude has actually started", () => {
  const html = plainRepairsHtml([
    job("w", "issue_created", { dispatchReceipt: { status: "accepted_unverified" } }),
    job("x", "repair_dispatched", { dispatchReceipt: { status: "failed" } }),
    job("y", "awaiting_owner_approval", { requiresAttention: false }),
  ], [], true);
  const group = id => (html.split(`id="rp-${id}"`)[1] || "").split('class="rp-group')[0];
  assert.match(group("working"), /Problem w[\s\S]*Waiting for it to start/);
  assert.match(group("stuck"), /Problem x[\s\S]*couldn't start/);
  assert.match(group("working"), /Problem y/);
  assert.doesNotMatch(html, /id="rp-needs"/);
});

test("Try again uses an agent that can run, and old sends with no fix can be retried", () => {
  const now = Date.UTC(2026, 11, 29, 20);
  const codexOnly = [{ id: "codex", authorized: true }, { id: "claude", authorized: false }];
  const html = plainRepairsHtml([
    { id: "s", label: "Problem s", state: "failed", agent: "claude" },
    { id: "t", label: "Problem t", state: "issue_created", agent: "codex", updatedAt: now - 7 * 3600e3 },
    { id: "u", label: "Problem u", state: "issue_created", agent: "codex", updatedAt: now - 3600e3 },
  ], [], true, codexOnly, now);
  assert.doesNotMatch(html, /data-owner-dev-agent="claude"/);
  const stuck = (html.split('id="rp-stuck"')[1] || "").split('class="rp-group')[0];
  assert.match(stuck, /Problem t[\s\S]*Sent to Codex, but nothing has happened since[\s\S]*Try again/);
  const working = (html.split('id="rp-working"')[1] || "").split('class="rp-group')[0];
  assert.match(working, /Problem u[\s\S]*Sent to Codex\. Waiting for it to start/);
  assert.match(plainRepairsHtml([{ id: "v", label: "Problem v", state: "failed" }], [], true, null), /data-owner-dev-agent="claude"/);
});
