"use strict";
// Deleting cloud copies turns backup off. A refresh already under way used to switch it back on (seen on a busy machine).
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), vm = require("node:vm");
const src = fs.readFileSync(path.join(__dirname, "../public/cloud-backup.js"), "utf8");
const tick = () => new Promise(r => setTimeout(r, 5));
function phone() {
  let kv = {scope:"acct:a", on:true, at:1, sessions:1, print:"x"}, holdRead = null, holdGet = null; const posts = [];
  const win = {RWMemoryClient:{getState:() => ({account:{}, ownerScope:"acct:a", serverEnabled:true})}, navigator:{onLine:true}, addEventListener() {},
    RWDB:{get:async () => { const v = structuredClone(kv); if (holdRead) await holdRead; return v; }, put:async (_s, _k, v) => { kv = structuredClone(v); }},
    RWBackupIntegrity:{add:async v => ({integrity:{value:JSON.stringify(v)}})},
    fetch:async (_u, o = {}) => { if (!o.method && holdGet) await holdGet; if (o.method === "POST") posts.push(1);
      return {ok:true, json:async () => o.method === "DELETE" ? {ok:true} : o.method === "POST" ? {backups:[{id:"n"}], saved:{at:2, sessions:2}} : {enabled:true, signedIn:true, backups:[{id:"old"}]}}; }};
  vm.runInNewContext(src, {window:win, setTimeout, clearTimeout, console});
  let build = async () => ({integrity:{}, sessions:[1], programs:[]});
  win.RWCloudBackup.install({build:() => build(), workoutOpen:() => false, changed() {}});
  return {api:win.RWCloudBackup, posts, kv:() => kv, read:p => { holdRead = p; }, get:p => { holdGet = p; }, build:f => { build = f; }};
}
const gate = () => { let open; const p = new Promise(r => { open = r; }); return [p, open]; };
for (const where of ["read", "get"]) test(`a refresh waiting on its ${where} doesn't undo a delete`, async () => {
  const x = phone(); await x.api.refresh(); assert.equal(x.api.get().on, true);
  const [p, open] = gate(); x[where](p); const late = x.api.refresh(); await tick(); x[where](null);
  await x.api.removeAll(); open(); await late;
  assert.equal(x.api.get().on, false); assert.equal(x.api.get().backups.length === 0 || where === "read", true); assert.equal(x.kv().on, false);
});
test("nothing is uploaded once turning off has been chosen", async () => {
  const x = phone(); await x.api.refresh(); const [p, open] = gate(); x.build(async () => { await p; return {integrity:{}, sessions:[1, 2], programs:[]}; });
  const up = x.api.backupNow(); await tick(); await x.api.turnOff(); open(); await up;
  assert.equal(x.posts.length, 0); assert.equal(x.api.get().on, false);
});
