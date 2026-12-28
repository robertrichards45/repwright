const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const src = fs.readFileSync(path.join(__dirname, "..", "mobile", "guided-native.ts"), "utf8");

test("mobile/guided-native.ts serializes cue audio-mode changes and guards against stale player cleanups", () => {
  // Serialized mode queue helper exists and drops stale duckOthers when superseded.
  assert.match(src, /let modeQueue = Promise\.resolve\(\);/);
  assert.match(src, /function queueCueMode\(/);
  assert.match(src, /mode\.interruptionMode === 'duckOthers' && \(owner !== playbackId \|\| !stopPlayer\)/);

  // The microphone never waits on this queue: a stuck audio-mode change must not keep the wake word off (the release's
  // wake tests cover a slow change); a cue that is still playing already stops a wake listen.
  const wakeStart = src.indexOf("export async function listenForCoachWake");
  const listenStart = src.indexOf("export async function listenOnce");
  const queueStart = src.indexOf("let modeQueue = Promise.resolve();");
  assert.ok(wakeStart > 0 && listenStart > wakeStart && queueStart > listenStart);
  assert.doesNotMatch(src.slice(wakeStart, queueStart), /await modeQueue/);

  // Both cue players ignore stale cleanups and route audio-mode transitions through queueCueMode.
  const fileStart = src.indexOf("export async function playCoachSoundFile");
  const cueStart = src.indexOf("export async function playGuidedCue");
  assert.ok(fileStart > queueStart && cueStart > fileStart);
  const fileSection = src.slice(fileStart, cueStart);
  assert.match(fileSection, /if \(stopPlayer !== cleanup\) return;/);
  assert.match(fileSection, /void queueCueMode\(\{[^}]*interruptionMode: 'mixWithOthers'/);
  assert.match(fileSection, /await queueCueMode\(\{[^}]*interruptionMode: 'duckOthers'/);

  const cueSection = src.slice(cueStart);
  assert.match(cueSection, /if \(stopPlayer !== cleanup\) return;/);
  assert.match(cueSection, /await file\.write\(base64, \{ encoding: 'base64' \}\);\s*if \(id !== playbackId \|\| stopListening\)/);
  assert.match(cueSection, /void queueCueMode\(\{[\s\S]*interruptionMode: 'mixWithOthers'/);
  assert.match(cueSection, /await queueCueMode\(\{[\s\S]*interruptionMode: 'duckOthers'/);
});

test("queueCueMode serialization skips superseded duckOthers without blocking subsequent restores", async () => {
  const calls = [];
  let releaseFirst;
  let playbackId = 1;
  let stopPlayer = () => {};
  let modeQueue = Promise.resolve();
  const setAudioModeAsync = async (mode) => {
    calls.push(mode.interruptionMode);
    if (calls.length === 1) await new Promise((r) => { releaseFirst = r; });
  };
  function queueCueMode(mode) {
    const owner = playbackId;
    const pending = modeQueue.then(async () => {
      if (mode.interruptionMode === "duckOthers" && (owner !== playbackId || !stopPlayer)) return;
      await setAudioModeAsync(mode);
    });
    modeQueue = pending.catch(() => {});
    return pending;
  }

  const p1 = queueCueMode({ interruptionMode: "mixWithOthers" });
  const p2 = queueCueMode({ interruptionMode: "duckOthers" });
  // Let p1 enter setAudioModeAsync, then supersede p2 before p1 resolves.
  await Promise.resolve();
  playbackId = 2;
  const p3 = queueCueMode({ interruptionMode: "duckOthers" });
  releaseFirst();
  await Promise.all([p1, p2, p3]);
  assert.deepEqual(calls, ["mixWithOthers", "duckOthers"]);
});
