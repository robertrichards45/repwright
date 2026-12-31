"use strict";
// The Apple Music guard (mobile/music-native.ts), run as written with a fake native module and clock.
// Owner report 2026-12-29: Apple Music stopped the instant the microphone started again.
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), vm = require("node:vm");
const source = require("node:module").stripTypeScriptTypes(fs.readFileSync(path.join(__dirname, "..", "mobile", "music-native.ts"), "utf8"))
  .replace(/^import .*\n/gm, "").replace(/\bexport (?=(?:async )?function|const)/g, "");
function harness(states) {
  const commands = [], timers = [], reports = [];
  const music = {command:async (action) => { commands.push(action); return action === "status" ? {ok:true, state:states.shift()} : {ok:true, state:"playing"}; }};
  const ctx = {requireOptionalNativeModule:() => music, setTimeout:(fn, ms) => timers.push({fn, ms})};
  const api = vm.runInNewContext(source + ";({appleMusicState,guardAppleMusicAcrossMicStart,onMusicGuard,nativeMusicCommand})", ctx);
  api.onMusicGuard(d => reports.push(d));
  const run = async () => { for (const t of timers.splice(0)) await t.fn(); };
  return {api, commands, timers, reports, run};
}
test("a pause within a second of microphone start is reported once and stays paused, even from AirPods", async () => {
  const h = harness(["paused"]);
  h.api.guardAppleMusicAcrossMicStart("playing", () => true, "wake");
  assert.equal(h.timers[0].ms, 1000);
  await h.run();
  assert.equal(h.commands.join(), "status");
  assert.equal(JSON.stringify(h.reports), JSON.stringify([{where:"wake", resumed:false}]));
});
test("nothing happens when music wasn't playing, is still playing, was stopped, or the app went to the background", async () => {
  for (const [before, after, wanted] of [["paused", "paused", true], [null, "paused", true], ["playing", "playing", true], ["playing", "stopped", true], ["playing", "paused", false]]) {
    const h = harness([after]);
    h.api.guardAppleMusicAcrossMicStart(before, () => wanted, "listen");
    await h.run();
    assert.ok(!h.commands.includes("resume"), `${before} → ${after} (in front: ${wanted})`);
    assert.equal(h.reports.length, 0);
  }
});
test("Apple Music's state is read only through the status command", async () => {
  const h = harness(["playing"]);
  assert.equal(await h.api.appleMusicState(), "playing");
  assert.equal(h.commands.join(), "status");
});
test("a pause or stop the person asks for in the app during that second is never undone (Codex P2 on #1320)", async () => {
  for (const action of ["pause", "stop"]) {
    const h = harness(["paused"]);
    h.api.guardAppleMusicAcrossMicStart("playing", () => true, "wake");
    await h.api.nativeMusicCommand({action}, () => true);
    await h.run();
    assert.ok(!h.commands.slice(1).includes("resume"), action);
    assert.equal(h.reports.length, 0, action);
  }
});

test("a deliberate resume still works, while a delayed pause during dictation is respected",async()=>{
  const h=harness(["paused"]);
  h.api.guardAppleMusicAcrossMicStart("playing",()=>true,"listen");
  await h.run();
  assert.deepEqual(h.commands,["status"]);
  assert.equal(h.reports[0].resumed,false);
  assert.equal((await h.api.nativeMusicCommand({action:"resume"},()=>true)).ok,true);
  assert.deepEqual(h.commands,["status","resume"]);
});
