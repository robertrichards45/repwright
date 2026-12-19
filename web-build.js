// Automatic app updates: a content fingerprint of the web app's own files, reported by /api/health so an open
// copy of BeyondRep can tell, without a reload, that the deployed web app differs from the one it is running.
// Only the app's code, styles and pages count. Artwork, fonts, exercise images and vendor bundles are versioned
// or re-validated by the service worker separately, and a change there never needs a reload.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const APP_FILE = /^[a-z0-9][a-z0-9._-]*\.(?:js|mjs|css|html|webmanifest)$/i;

function webBuildFingerprint(publicDir) {
  const hash = crypto.createHash("sha256");
  let files = [];
  try { files = fs.readdirSync(publicDir, {withFileTypes:true}).filter(d => d.isFile() && APP_FILE.test(d.name)).map(d => d.name).sort(); }
  catch { return null; }
  if (!files.length) return null;
  for (const name of files) {
    let body;
    try { body = fs.readFileSync(path.join(publicDir, name)); } catch { return null; }
    hash.update(name).update("\0").update(String(body.length)).update("\0").update(body);
  }
  return hash.digest("hex").slice(0, 16);
}

// The oldest iPhone app (native shell) version this web app works with, from RW_MIN_NATIVE_VERSION. Unset or
// malformed means no requirement: the web app never asks for a native update it can't prove is needed.
function minNativeVersion(value = process.env.RW_MIN_NATIVE_VERSION) {
  const text = String(value || "").trim();
  return /^\d{1,4}(?:\.\d{1,4}){0,3}$/.test(text) ? text : null;
}

// The service worker as served: its cache name is the web build fingerprint and every app file in public/ is
// precached, so no developer bumps "const V" or edits the SHELL list by hand (and parallel branches stop
// conflicting on those lines). A change to any app file changes the fingerprint, so the worker's bytes change
// and browsers install the new version.
function appFiles(publicDir) {
  try { return fs.readdirSync(publicDir, {withFileTypes:true}).filter(d => d.isFile() && APP_FILE.test(d.name) && d.name !== "sw.js").map(d => d.name).sort(); }
  catch { return []; }
}
function stampServiceWorker(source, fingerprint, files) {
  if (typeof source !== "string" || !/^[0-9a-f]{8,64}$/.test(fingerprint || "")) return source;
  const named = source.replace(/const V = "[^"\n]*";/, `const V = "rw-${fingerprint}";`);
  return `self.RW_AUTO_SHELL = ${JSON.stringify(files || [])};\n` + named;
}

module.exports = {webBuildFingerprint, minNativeVersion, appFiles, stampServiceWorker, APP_FILE};
