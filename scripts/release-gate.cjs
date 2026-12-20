"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { SHIPPED_BUNDLE_ID } = require("../subscription-verifier");
const { CODEX_AUDIT_FINDINGS } = require("../repair-agent");

function evaluateReleaseGate({
  repoRoot = path.resolve(__dirname, ".."),
  runTests = false,
} = {}) {
  const failures = [];
  const warnings = [];

  const appJson = JSON.parse(fs.readFileSync(path.join(repoRoot, "mobile", "app.json"), "utf8"));
  const iosBundleId = appJson?.expo?.ios?.bundleIdentifier;
  const appVersion = appJson?.expo?.version;

  if (iosBundleId !== SHIPPED_BUNDLE_ID) {
    failures.push(`Bundle ID mismatch: mobile/app.json=${iosBundleId} vs subscription-verifier=${SHIPPED_BUNDLE_ID}`);
  }
  if (!appVersion) {
    failures.push("Missing expo.version in mobile/app.json");
  }

  // Check Codex audit code-level critical blockers
  const unverifiedCriticalCode = CODEX_AUDIT_FINDINGS.filter(
    f => f.severity === "critical" && !f.verified && !["AC-003"].includes(f.id)
  );
  if (unverifiedCriticalCode.length) {
    failures.push(`Unverified critical code blockers: ${unverifiedCriticalCode.map(f => f.id).join(", ")}`);
  }

  // Surface external/infra/device gates honestly without hiding them
  for (const f of CODEX_AUDIT_FINDINGS.filter(x => !x.verified)) {
    warnings.push(`${f.id} (${f.owner}): ${f.title}`);
  }

  // Verify iOS bridge source checks
  try {
    execFileSync(process.execPath, [path.join(repoRoot, "scripts", "check-ios-bridge.cjs")], {
      cwd: repoRoot,
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch (err) {
    failures.push(`check-ios-bridge failed: ${err.message}`);
  }

  if (runTests) {
    try {
      execFileSync(process.platform === "win32" ? "npm.cmd" : "npm", ["test"], {
        cwd: repoRoot,
        stdio: ["ignore", "pipe", "pipe"],
      });
    } catch (err) {
      failures.push(`npm test failed: ${err.message}`);
    }
  }

  return {
    ok: failures.length === 0,
    appVersion,
    bundleId: iosBundleId,
    failures,
    externalAndDeviceGates: warnings,
  };
}

if (require.main === module) {
  const runTests = process.argv.includes("--with-tests");
  const res = evaluateReleaseGate({ runTests });
  console.log(JSON.stringify(res, null, 2));
  if (!res.ok) process.exit(1);
}

module.exports = { evaluateReleaseGate };
