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

module.exports = {webBuildFingerprint, minNativeVersion, APP_FILE};
