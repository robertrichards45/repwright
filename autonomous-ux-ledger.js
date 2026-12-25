"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { normalizeUxReport } = require("./autonomous-ux-evaluator");

function atomicWrite(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(value, null, 2) + "\n", "utf8");
  fs.renameSync(temp, file);
}

function createAutonomousUxLedger(directory = "") {
  const file = directory ? path.join(directory, "autonomous-ux-ledger.json") : "";
  let state = { version: 1, campaigns: 0, sessions: 0, findings: 0, routed: 0, metrics: null, lastCampaign: null, history: [] };
  function load() {
    if (!file) return state;
    try { const parsed = JSON.parse(fs.readFileSync(file, "utf8")); if (parsed && typeof parsed === "object") state = { ...state, ...parsed }; } catch {}
    return state;
  }
  function save() { if (file) atomicWrite(file, state); }
  function record(raw) {
    const report = normalizeUxReport(raw);
    if (!report.ok) return report;
    load();
    state.campaigns += 1;
    state.sessions += report.sessions.length;
    state.findings += report.findings.length;
    state.metrics = report.metrics;
    state.lastCampaign = { id: report.campaignId, at: report.generatedAt, sessions: report.sessions.length, findings: report.findings.length };
    state.history.unshift({ ...state.lastCampaign, metrics: report.metrics });
    state.history = state.history.slice(0, 20);
    save();
    return { ok: true, report, ledger: publicState() };
  }
  function markRouted(count = 0) { load(); state.routed += Math.max(0, Math.min(100, Number(count) || 0)); save(); return publicState(); }
  function publicState() { load(); return { ...state, history: state.history.slice(0, 20), durable: Boolean(file) }; }
  return { record, markRouted, status: publicState };
}

module.exports = { createAutonomousUxLedger };
