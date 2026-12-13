"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const {readFileSync} = require("node:fs");
const {stripTypeScriptTypes} = require("node:module");
const {runInNewContext} = require("node:vm");

const source = stripTypeScriptTypes(readFileSync(
  require("node:path").join(__dirname, "../mobile/guided-native.ts"), "utf8"))
  .replace(/^import .*;$/gm, "").replace(/^export (?=(async )?function )/gm, "");

function fixture({granted=true}={}) {
  const listeners = new Map(), timeouts = new Set(), calls = [], outputs = [];
  const AppState = {currentState:"active"};
  const recognition = {
    supportsOnDeviceRecognition:()=>true,
    requestPermissionsAsync:async()=>({granted}),
    addListener(name, fn) {
      if(!listeners.has(name))listeners.set(name,new Set());
      listeners.get(name).add(fn);
      return {remove:()=>listeners.get(name).delete(fn)};
    },
    start:opts=>calls.push(opts), abort:()=>calls.push("abort")
  };
  const controls = runInNewContext(source + "\n({listenOnce,stopGuidedNative})", {
    AppState, recognition,
    setTimeout(fn){timeouts.add(fn);return fn;},
    clearTimeout(fn){timeouts.delete(fn);}
  });
  const emit=(name, value)=>[...(listeners.get(name)??[])].forEach(fn=>fn(value));
  const go=()=>controls.listenOnce(
    val=>outputs.push(val.text??val.notice),true,()=>outputs.push("ready"));
  return {go,emit,calls,outputs,listeners,controls,AppState,timeouts};
}
const spoken = {isFinal:true,results:[{transcript:"8 reps at 100 pounds",confidence:0.99}]};

test("a real recognizer start is reported once and results stay separate",async()=>{
  const f=fixture();
  await f.go();
  assert.equal(f.calls.length,1);
  assert.equal(f.calls[0].requiresOnDeviceRecognition,true);
  assert.equal(f.calls[0].iosVoiceProcessingEnabled,false);
  assert.deepEqual(f.outputs,[]);
  f.emit("start");f.emit("start");
  assert.deepEqual(f.outputs,["ready"]);
  f.emit("result",spoken);f.emit("start");
  assert.deepEqual(f.outputs,["ready","8 reps at 100 pounds"]);
  assert.equal(f.listeners.get("start").size,0);
  assert.equal(f.timeouts.size,0);
});
test("denial, interruption, or explicit stop cannot show late readiness",async()=>{
  const denied=fixture({granted:false});await denied.go();denied.emit("start");
  assert.equal(denied.calls.length,0);
  assert.match(denied.outputs[0],/Allow microphone/);
  for (const cause of ["error","stop","background"]) {
    const f=fixture();await f.go();
    const late=[...f.listeners.get("start")][0];
    if(cause==="error") f.emit("error");
    if(cause==="stop") f.controls.stopGuidedNative();
    if(cause==="background") f.AppState.currentState="background";
    late();
    assert.ok(!f.outputs.includes("ready"));
    f.controls.stopGuidedNative();
    assert.equal(f.listeners.get("start").size,0);
    assert.equal(f.timeouts.size,0);
  }
});
