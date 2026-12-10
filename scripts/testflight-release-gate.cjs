"use strict";
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

function validateConfig(cfg) {
  const need = (ok, msg) => { if (!ok) throw Error(msg); };
  need(cfg?.name === "BeyondRep" && cfg?.ios?.bundleIdentifier === "com.robert.repwright", "Unexpected app identity");
  need(cfg.scheme === "repwright", "Unexpected URL scheme");
  need(typeof cfg.ios.buildNumber === "string" && /^[1-9]\d*$/.test(cfg.ios.buildNumber) && Number.isSafeInteger(Number(cfg.ios.buildNumber)), "Invalid checked-in build number");
  need(/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(cfg.version), "Invalid marketing version");
  const url = new URL(cfg.extra.appUrl);
  need(url.href === "https://repwright-production.up.railway.app/", "Unexpected deployed origin");
  const info = cfg.ios.infoPlist;
  need(info.CFBundleDisplayName === cfg.name && Array.isArray(info.WKAppBoundDomains) && info.WKAppBoundDomains.length === 1 && info.WKAppBoundDomains[0] === url.hostname, "App identity/origin mismatch");
  for (const key of ["NSCameraUsageDescription", "NSMicrophoneUsageDescription", "NSLocationWhenInUseUsageDescription", "NSPhotoLibraryUsageDescription"]) {
    need(typeof info[key] === "string" && info[key].trim(), "Missing " + key);
  }
  const names = cfg.plugins.map(p => Array.isArray(p) ? p[0] : p);
  need(new Set(names).size === names.length, "Duplicate native plugin configuration");
  const plugins = new Map(cfg.plugins.filter(Array.isArray));
  const health = plugins.get("@kingstinct/react-native-healthkit");
  need(health && typeof health.NSHealthShareUsageDescription === "string" && health.NSHealthShareUsageDescription.trim(), "Missing HealthKit configuration");
  need(plugins.has("expo-speech-recognition") && plugins.has("expo-audio"), "Missing native coaching dependencies");
  return { version: cfg.version, buildNumber: cfg.ios.buildNumber, bundleIdentifier: cfg.ios.bundleIdentifier };
}

function validateManifestDigest(manifest, cfg, sha, digest) {
  const info = validateConfig(cfg);
  const need = (ok, msg) => { if (!ok) throw Error(msg); };
  need(/^[0-9a-f]{40}$/.test(sha) && manifest.sourceCommit === sha, "Source commit mismatch");
  need(manifest.bundleIdentifier === info.bundleIdentifier && manifest.marketingVersion === info.version && manifest.buildNumber === info.buildNumber, "Manifest app/version mismatch");
  need(manifest.distribution === "internal-testflight-only", "Unexpected distribution policy");
  need(typeof digest === "string" && /^[0-9a-f]{64}$/.test(digest) && manifest.ipaSha256 === digest, "IPA hash mismatch");
}

function validateManifest(manifest, cfg, sha, bytes) {
  return validateManifestDigest(manifest, cfg, sha, crypto.createHash("sha256").update(bytes).digest("hex"));
}
function fileDigest(file) {
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  try {
    const before = fs.fstatSync(fd);
    if (!before.isFile() || before.size === 0 || before.nlink !== 1) throw Error("Expected nonempty standalone regular IPA");
    const hash = crypto.createHash("sha256"), buffer = Buffer.allocUnsafe(1024 * 1024);
    let total = 0, n;
    while ((n = fs.readSync(fd, buffer, 0, buffer.length, null)) > 0) {
      total += n;
      hash.update(buffer.subarray(0, n));
    }
    const after = fs.fstatSync(fd), current = fs.lstatSync(file);
    if (total !== before.size || after.size !== before.size || after.mtimeMs !== before.mtimeMs ||
        after.ctimeMs !== before.ctimeMs || !current.isFile() || current.ino !== after.ino || current.dev !== after.dev)
      throw Error("IPA changed during verification");
    return hash.digest("hex");
  } finally { fs.closeSync(fd); }
}
function promote(root, sha) {
  const cfg = JSON.parse(fs.readFileSync(path.join(root, "mobile/app.json"), "utf8")).expo;
  const pending = path.join(root, "build/testflight-quarantine");
  const ready = path.join(root, "build/testflight");
  for (const dir of [path.join(root, "build"), pending]) {
    if (!fs.lstatSync(dir).isDirectory()) throw Error("Unsafe artifact directory");
  }
  // lstat also detects a dangling symlink at the destination.
  try { fs.lstatSync(ready); throw Error("Verified artifact directory already exists"); }
  catch (error) { if (error.code !== "ENOENT") throw error; }
  const files = fs.readdirSync(pending).filter(f => f.endsWith(".ipa"));
  if (files.length !== 1) throw Error("Expected exactly one quarantined IPA");
  const ipa = path.join(pending, files[0]);
  const manifestPath = path.join(pending, "manifest.json");
  const manifestStat = fs.lstatSync(manifestPath);
  if (!manifestStat.isFile() || manifestStat.nlink !== 1 || manifestStat.size > 65536) throw Error("Unsafe build manifest");
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  validateManifestDigest(manifest, cfg, sha, fileDigest(ipa));
  // Same-volume directory rename makes the verified IPA visible to the publisher
  // only after all checks pass. Failures leave it outside the publishing glob.
  fs.renameSync(pending, ready);
}

module.exports = { validateConfig, validateManifest, fileDigest, promote };
if (require.main === module) {
  const root = path.resolve(process.argv[3] || ".");
  if (process.argv[2] === "config") {
    validateConfig(JSON.parse(fs.readFileSync(path.join(root, "mobile/app.json"), "utf8")).expo);
  } else if (process.argv[2] === "promote") {
    promote(root, process.argv[4]);
  } else throw Error("Expected config or promote");
  console.log("PASS: " + process.argv[2]);
}
