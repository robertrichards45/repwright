"use strict";
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

function validateConfig(cfg) {
  const need = (ok, msg) => { if (!ok) throw Error(msg); };
  need(cfg?.name === "BeyondRep" && cfg?.ios?.bundleIdentifier === "com.robert.repwright", "Unexpected app identity");
  need(cfg.scheme === "repwright", "Unexpected URL scheme");
  need(/^[1-9]\d*$/.test(cfg.ios.buildNumber), "Invalid checked-in build number");
  need(/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(cfg.version), "Invalid marketing version");
  const url = new URL(cfg.extra.appUrl);
  need(url.href === "https://repwright-production.up.railway.app/", "Unexpected deployed origin");
  const info = cfg.ios.infoPlist;
  need(info.CFBundleDisplayName === cfg.name && info.WKAppBoundDomains.includes(url.hostname), "App identity/origin mismatch");
  for (const key of ["NSCameraUsageDescription", "NSMicrophoneUsageDescription", "NSLocationWhenInUseUsageDescription", "NSPhotoLibraryUsageDescription"]) {
    need(typeof info[key] === "string" && info[key].trim(), "Missing " + key);
  }
  const plugins = new Map(cfg.plugins.filter(Array.isArray));
  const health = plugins.get("@kingstinct/react-native-healthkit");
  need(health && typeof health.NSHealthShareUsageDescription === "string" && health.NSHealthShareUsageDescription.trim(), "Missing HealthKit configuration");
  need(plugins.has("expo-speech-recognition") && plugins.has("expo-audio"), "Missing native coaching dependencies");
  return { version: cfg.version, buildNumber: cfg.ios.buildNumber, bundleIdentifier: cfg.ios.bundleIdentifier };
}

function validateManifest(manifest, cfg, sha, bytes) {
  const info = validateConfig(cfg);
  const need = (ok, msg) => { if (!ok) throw Error(msg); };
  need(/^[0-9a-f]{40}$/.test(sha) && manifest.sourceCommit === sha, "Source commit mismatch");
  need(manifest.bundleIdentifier === info.bundleIdentifier && manifest.marketingVersion === info.version && manifest.buildNumber === info.buildNumber, "Manifest app/version mismatch");
  need(manifest.distribution === "internal-testflight-only", "Unexpected distribution policy");
  need(manifest.ipaSha256 === crypto.createHash("sha256").update(bytes).digest("hex"), "IPA hash mismatch");
}

function promote(root, sha) {
  const cfg = JSON.parse(fs.readFileSync(path.join(root, "mobile/app.json"), "utf8")).expo;
  const pending = path.join(root, "build/testflight-quarantine");
  const ready = path.join(root, "build/testflight");
  if (fs.existsSync(ready)) throw Error("Verified artifact directory already exists");
  const files = fs.readdirSync(pending).filter(f => f.endsWith(".ipa"));
  if (files.length !== 1) throw Error("Expected exactly one quarantined IPA");
  const ipa = path.join(pending, files[0]);
  const manifest = JSON.parse(fs.readFileSync(path.join(pending, "manifest.json"), "utf8"));
  validateManifest(manifest, cfg, sha, fs.readFileSync(ipa));
  // Same-volume directory rename makes the verified IPA visible to the publisher
  // only after all checks pass. Failures leave it outside the publishing glob.
  fs.renameSync(pending, ready);
}

module.exports = { validateConfig, validateManifest, promote };
if (require.main === module) {
  const root = path.resolve(process.argv[3] || ".");
  if (process.argv[2] === "config") {
    validateConfig(JSON.parse(fs.readFileSync(path.join(root, "mobile/app.json"), "utf8")).expo);
  } else if (process.argv[2] === "promote") {
    promote(root, process.argv[4]);
  } else throw Error("Expected config or promote");
  console.log("PASS: " + process.argv[2]);
}
