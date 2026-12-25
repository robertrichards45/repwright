"use strict";

const PROJECT_ID = /^[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?$/;

function finiteEnv(env, name, fallback) {
  const value = Number(env[name]);
  return Number.isFinite(value) && value >= 0 ? value : fallback;
}

function normalizeProjectId(value = "") {
  const id = String(value || "").trim().toLowerCase();
  if (!PROJECT_ID.test(id)) throw new Error("Invalid autonomous project id.");
  return id;
}

function createAutonomousProjectScope(env = process.env) {
  const id = normalizeProjectId(env.RW_AUTONOMOUS_PROJECT_ID || env.RW_PROJECT_ID || "beyondrep");
  const prefix = id.toUpperCase().replace(/-/g, "_");
  const repository = String(
    env[`RW_${prefix}_REPOSITORY`] || env.RW_AUTONOMOUS_REPOSITORY || env.GITHUB_REPOSITORY ||
    (id === "beyondrep" ? "robertrichards45/repwright" : "")
  ).trim();
  const repairToken = String(
    env[`RW_${prefix}_REPAIR_DISPATCH_TOKEN`] ||
    (id === "beyondrep" ? (env.RW_REPAIR_DISPATCH_TOKEN || env.GITHUB_TOKEN || "") : "")
  ).trim();
  const dailyBudgetUsd = finiteEnv(env, `RW_${prefix}_AUTONOMOUS_DAILY_USD`, id === "beyondrep" ? finiteEnv(env, "RW_AUTONOMOUS_COACH_DAILY_USD", 2) : 2);
  const maxDailyDispatches = Math.max(1, Math.floor(finiteEnv(env, `RW_${prefix}_MAX_DAILY_REPAIR_DISPATCHES`, id === "beyondrep" ? 10 : 10)));
  return Object.freeze({
    id,
    envPrefix: prefix,
    repository,
    repairToken,
    dailyBudgetUsd,
    maxDailyDispatches,
    ledgerRelativePath: id === "beyondrep" ? "repair-pipeline.json" : `${id}/repair-pipeline.json`,
  });
}

module.exports = { createAutonomousProjectScope, normalizeProjectId };
