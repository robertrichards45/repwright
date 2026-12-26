#!/usr/bin/env node
// Downloads the exercise illustrations listed in public/exercise-art.js from RepDB's free dataset, pinned to one
// commit, into public/exercise-art/<id>/. Runs on `npm install` (postinstall), so Railway and CI builds get the
// pictures without them living in git: RepDB's terms allow in-app use but forbid republishing the images as a dataset,
// and this repository is public.
//
// Frames: 1.webp = start pose, 2.webp = peak pose, 3.webp = start pose again (the app cycles 1 → 2 → 3).
// Single-pose entries ("still" in exercise-art.js) get 1.webp only.
//
// Files already present with the right size are kept, so repeat installs don't download again.
// A failed download never fails the install (the app then shows the written guide for that exercise), unless
// --strict is passed or RW_EXERCISE_ART_STRICT=1 is set (use that in release builds).
"use strict";
const fs = require("fs");
const path = require("path");
const https = require("https");

const root = path.join(__dirname, "..");
const outDir = path.join(root, "public", "exercise-art");
const strict = process.argv.includes("--strict") || process.env.RW_EXERCISE_ART_STRICT === "1";

function loadArt() {
  const sandbox = {};
  new Function("window", fs.readFileSync(path.join(root, "public", "exercise-art.js"), "utf8"))(sandbox);
  return sandbox.RW_EXERCISE_ART;
}

function get(url, redirects = 3) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, {headers: {"User-Agent": "beyondrep-build"}, timeout: 30000}, res => {
      if ([301, 302, 307, 308].includes(res.statusCode) && res.headers.location && redirects > 0) {
        res.resume();
        return resolve(get(new URL(res.headers.location, url).toString(), redirects - 1));
      }
      if (res.statusCode !== 200) { res.resume(); return reject(new Error(`HTTP ${res.statusCode} for ${url}`)); }
      const chunks = [];
      res.on("data", c => chunks.push(c));
      res.on("end", () => resolve(Buffer.concat(chunks)));
    });
    req.on("timeout", () => req.destroy(new Error(`timeout for ${url}`)));
    req.on("error", reject);
  });
}

// raw.githubusercontent.com answers bursts with 503/429 (CI runs saw over half of 195 fail at once), so a busy or
// throttled answer, a timeout or a dropped connection is tried again a few times with a growing pause. A 404 is not.
const pause = ms => new Promise(r => setTimeout(r, ms));
async function getWithRetry(url, tries = 5) {
  for (let attempt = 1; ; attempt++) {
    try { return await get(url); }
    catch (e) {
      const status = Number((/HTTP (\d{3})/.exec(e.message) || [])[1]);
      const retryable = !status || status === 429 || status >= 500;
      if (!retryable || attempt >= tries) throw e;
      await pause(1000 * 2 ** (attempt - 1) + Math.floor(Math.random() * 500));
    }
  }
}

const isWebp = b => b.length > 12 && b.subarray(0, 4).toString("latin1") === "RIFF" && b.subarray(8, 12).toString("latin1") === "WEBP";

async function main() {
  const art = loadArt();
  const {repo, commit} = art.source;
  if (!/^[a-z0-9-]+\/[a-z0-9-]+$/i.test(repo) || !/^[0-9a-f]{40}$/.test(commit)) throw new Error("bad source in exercise-art.js");
  const base = `https://raw.githubusercontent.com/${repo}/${commit}/images/flat/`;
  const still = new Set(art.still || []);
  const ids = [...new Set(Object.values(art.map))];
  let fetched = 0, kept = 0;
  const failed = [];

  // A few downloads at a time.
  const queue = ids.slice();
  async function worker() {
    for (let id; (id = queue.shift());) {
      if (!/^[a-z0-9-]+$/.test(id)) { failed.push(`${id} (bad id)`); continue; }
      const dir = path.join(outDir, id);
      const frames = still.has(id) ? [["main", 1]] : [["start", 1], ["peak", 2], ["start", 3]];
      try {
        const done = frames.every(([, n]) => { try { return isWebp(fs.readFileSync(path.join(dir, `${n}.webp`))); } catch { return false; } });
        if (done) { kept++; continue; }
        const bodies = {};
        for (const [pose] of frames) if (!bodies[pose]) {
          const b = await getWithRetry(`${base}${id}-${pose}.webp`);
          if (!isWebp(b)) throw new Error(`${id}-${pose}.webp is not WebP`);
          bodies[pose] = b;
        }
        fs.mkdirSync(dir, {recursive: true});
        for (const [pose, n] of frames) fs.writeFileSync(path.join(dir, `${n}.webp`), bodies[pose]);
        fetched++;
      } catch (e) { failed.push(`${id}: ${e.message}`); }
    }
  }
  await Promise.all(Array.from({length: 6}, worker));

  // Folders no longer in the map are removed, so a deploy never serves pictures the app doesn't use.
  try {
    const used = new Set(ids);
    for (const d of fs.readdirSync(outDir, {withFileTypes: true}))
      if (d.isDirectory() && !used.has(d.name)) fs.rmSync(path.join(outDir, d.name), {recursive: true, force: true});
  } catch {}

  console.log(`[exercise-art] ${ids.length} illustrations: ${fetched} downloaded, ${kept} already present, ${failed.length} failed`);
  if (failed.length) {
    console.warn(`[exercise-art] could not download:\n  ${failed.join("\n  ")}`);
    if (strict) process.exit(1);
  }
}

main().catch(e => {
  console.warn(`[exercise-art] skipped: ${e.message}`);
  if (strict) process.exit(1);
});
