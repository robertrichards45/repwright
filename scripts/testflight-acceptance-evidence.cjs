"use strict";
// Local evidence bookkeeping only. No upload, release authorization or network.
const fs = require("node:fs");
const ids = (prefix, n) => Array.from({length:n},(_,i)=>prefix+String(i+1).padStart(2,"0"));
const INITIAL = [...ids("A",10), ...ids("B",15)];
const UPGRADE = [...INITIAL, ...ids("C",7)];
const AUTO = [...UPGRADE, "C08"];
// First TestFlight install on a phone that has the Sideloadly build with real data (Gate M in
// docs/testflight-device-acceptance.md). The Sideloadly build has no signed manifest, so there is no prior manifest.
const MIGRATION = [...INITIAL, ...ids("M",10)];
const PHASES = Object.freeze({initial:Object.freeze(INITIAL), migration:Object.freeze(MIGRATION), upgrade:Object.freeze(UPGRADE), automatic:Object.freeze(AUTO)});
const STATUSES = new Set(["PASS","FAIL","BLOCKED","NOT RUN"]);
const KEYS = ["sourceCommit","bundleIdentifier","marketingVersion","buildNumber","ipaSha256","distribution"];
const assert=(ok,msg)=>{if(!ok)throw Error(msg);};
const object=(x)=>x && typeof x==="object" && !Array.isArray(x);
const sameKeys=(x,keys)=>object(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
function buildComponents(value) {
  assert(typeof value === "string" && /^[1-9]\d*(?:\.(?:0|[1-9]\d?)){0,2}$/.test(value), "Invalid build number");
  const parts = value.split(".").map(Number);
  assert(Number.isSafeInteger(parts[0]) && (parts.length === 1 || parts[0] <= 9999), "Invalid build number");
  return [parts[0], parts[1] || 0, parts[2] || 0];
}
function manifestIdentity(m){
  assert(object(m),"Missing build manifest");
  assert(typeof m.sourceCommit==="string"&&/^[0-9a-f]{40}$/.test(m.sourceCommit),"Invalid source commit");
  assert(m.bundleIdentifier==="com.robert.repwright","Unexpected bundle identifier");
  assert(typeof m.marketingVersion==="string"&&/^\d+\.\d+\.\d+$/.test(m.marketingVersion),"Invalid marketing version");
  buildComponents(m.buildNumber);
  assert(typeof m.ipaSha256==="string"&&/^[0-9a-f]{64}$/.test(m.ipaSha256),"Invalid IPA hash");
  assert(m.distribution==="internal-testflight-only","Unexpected distribution");
  return Object.fromEntries(KEYS.map(k=>[k,m[k]]));
}
function scope(phase, candidate, prior){
  assert(Object.hasOwn(PHASES,phase),"Unknown acceptance phase");
  const build=manifestIdentity(candidate);
  if(phase==="initial"||phase==="migration"){
    assert(prior==null,"Initial install has no prior manifest");
    return {build,previousBuild:null};
  }
  const previousBuild=manifestIdentity(prior);
  const current = buildComponents(build.buildNumber), previous = buildComponents(previousBuild.buildNumber);
  const difference = current.map((n,i)=>n-previous[i]).find(n=>n!==0);
  assert(difference > 0,"Upgrade must use a higher build number");
  assert(build.ipaSha256!==previousBuild.ipaSha256,"Upgrade artifact must differ");
  return {build,previousBuild};
}
function start(phase,candidate,prior=null){
  const identity=scope(phase,candidate,prior);
  return {schemaVersion:1,phase,...identity,device:{model:"",iosVersion:""},observedAt:null,lockedScreenHandsFree:"NOT RUN",
    results:Object.fromEntries(PHASES[phase].map(id=>[id,{status:"NOT RUN",evidence:null}]))};
}
function isoDate(x){
  return typeof x==="string"&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(x)&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString()===x.replace(/Z$/,x.includes(".")?"Z":".000Z");
}
function compareIdentity(actual,expected){
  return sameKeys(actual,KEYS)&&KEYS.every(k=>actual[k]===expected[k]);
}
function assess(record,candidate,prior=null){
  assert(sameKeys(record,["schemaVersion","phase","build","previousBuild","device","observedAt","lockedScreenHandsFree","results"])&&record.schemaVersion===1,"Unknown acceptance record schema");
  const {build,previousBuild}=scope(record.phase,candidate,prior);
  assert(compareIdentity(record.build,build),"Evidence does not match candidate manifest");
  assert(previousBuild===null?record.previousBuild===null:compareIdentity(record.previousBuild,previousBuild),"Evidence does not match prior manifest");
  const expected=PHASES[record.phase];
  assert(sameKeys(record.results,expected),"Missing or unexpected scenario IDs");
  assert(sameKeys(record.device,["model","iosVersion"]),"Unexpected device record fields");
  const counts={"PASS":0,"FAIL":0,"BLOCKED":0,"NOT RUN":0};
  for(const id of expected){
    const result=record.results[id];
    assert(sameKeys(result,["status","evidence"])&&STATUSES.has(result.status),"Invalid scenario result "+id);
    assert(result.status==="NOT RUN"?result.evidence===null:typeof result.evidence==="string"&&/^OBS-[A-Z0-9-]{1,40}$/.test(result.evidence),"Observation ID required for "+id);
    counts[result.status]++;
  }
  assert(["PASS","FAIL","BLOCKED","NOT RUN"].includes(record.lockedScreenHandsFree),"Unknown locked-screen observation status");
  if(counts["NOT RUN"]!==expected.length || record.lockedScreenHandsFree!=="NOT RUN"){
    assert(typeof record.device.model==="string"&&/^iPhone(?: [A-Za-z0-9]+){1,5}$/.test(record.device.model),"Record a non-identifying iPhone model");
    assert(typeof record.device.iosVersion==="string"&&/^\d+\.\d+(?:\.\d+)?$/.test(record.device.iosVersion),"Record the iOS version");
    assert(isoDate(record.observedAt),"Record a valid UTC observation timestamp");
  } else {
    assert(record.observedAt===null,"Untested record must not claim an observation date");
  }
  if(record.lockedScreenHandsFree==="PASS") assert(record.results.B09.status==="PASS","Locked-screen claim requires B09 observation");
  const incomplete=expected.filter(id=>record.results[id].status!=="PASS");
  return {phase:record.phase,buildNumber:build.buildNumber,counts,incomplete,allRecordedScenariosPassed:incomplete.length===0,
    lockedScreenHandsFreeRecorded:record.lockedScreenHandsFree==="PASS",
    eligibleForOwnerReview:incomplete.length===0,releaseAuthorized:false,
    limitation:"Self-reported observation record only; does not independently verify device results or authorize distribution."};
}
module.exports={start,assess,manifestIdentity,PHASES};
if(require.main===module){
  const args=process.argv.slice(2);
  const read=p=>JSON.parse(fs.readFileSync(p,"utf8"));
  if(args[0]==="init"&&(args.length===3||args.length===4)) console.log(JSON.stringify(start(args[1],read(args[2]),args[3]?read(args[3]):null),null,2));
  else if(args[0]==="assess"&&(args.length===3||args.length===4)){
    const report=assess(read(args[1]),read(args[2]),args[3]?read(args[3]):null);
    console.log(JSON.stringify(report,null,2));
    if(!report.allRecordedScenariosPassed) process.exitCode=2;
  }else throw Error("Usage: init PHASE CANDIDATE_MANIFEST [PRIOR_MANIFEST] | assess RECORD CANDIDATE_MANIFEST [PRIOR_MANIFEST]");
}
