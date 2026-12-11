"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {start,assess,PHASES}=require("./testflight-acceptance-evidence.cjs");
const build={sourceCommit:"a".repeat(40),bundleIdentifier:"com.robert.repwright",marketingVersion:"1.5.1",buildNumber:"1001",ipaSha256:"b".repeat(64),distribution:"internal-testflight-only"};
const next={...build,buildNumber:"1002",ipaSha256:"c".repeat(64)};
function passed(phase="initial",m=build,p=null){
  const record=start(phase,m,p);
  record.device={model:"iPhone 16 Pro Max",iosVersion:"27.3"};
  record.observedAt="2026-12-10T02:00:00Z";
  for(const id of Object.keys(record.results))record.results[id]={status:"PASS",evidence:"OBS-"+id};
  return record;
}
test("initial record contains 25 untested scenarios",()=>{const r=start("initial",build);const s=assess(r,build);assert.equal(s.counts["NOT RUN"],25);assert.equal(s.eligibleForOwnerReview,false);});
test("manual upgrade excludes first automatic update",()=>{const r=start("upgrade",next,build);assert.equal(Object.keys(r.results).length,32);assert.equal(r.results.C08,undefined);});
test("automatic update has separate C08 scenario",()=>assert.equal(Object.keys(start("automatic",next,build).results).length,33));
test("complete record never authorizes release",()=>{const s=assess(passed(),build);assert.equal(s.allRecordedScenariosPassed,true);assert.equal(s.releaseAuthorized,false);});
test("locked screen not inferred from all other passes",()=>assert.equal(assess(passed(),build).lockedScreenHandsFreeRecorded,false));
test("explicit locked-screen observation",()=>{const r=passed();r.lockedScreenHandsFree="PASS";assert.equal(assess(r,build).lockedScreenHandsFreeRecorded,true);});
test("locked screen claim cannot bypass B09",()=>{const r=passed();r.lockedScreenHandsFree="PASS";r.results.B09={status:"FAIL",evidence:"OBS-B09"};assert.throws(()=>assess(r,build));});
test("failure and blocked tests remain incomplete",()=>{const r=passed();r.results.B01={status:"FAIL",evidence:"OBS-B01"};r.results.B02={status:"BLOCKED",evidence:"OBS-B02"};const s=assess(r,build);assert.deepEqual(s.incomplete,["B01","B02"]);});
test("reject mismatched source commit",()=>assert.throws(()=>assess(passed(),{...build,sourceCommit:"d".repeat(40)})));
test("reject mismatched artifact hash",()=>assert.throws(()=>assess(passed(),{...build,ipaSha256:"d".repeat(64)})));
test("reject missing test",()=>{const r=passed();delete r.results.A01;assert.throws(()=>assess(r,build));});
test("reject extra test",()=>{const r=passed();r.results.Z01={status:"PASS",evidence:"OBS-Z01"};assert.throws(()=>assess(r,build));});
test("reject pass without observation",()=>{const r=passed();r.results.A01.evidence=null;assert.throws(()=>assess(r,build));});
test("reject free-text evidence or secret-like record fields",()=>{const r=passed();r.results.A01.evidence="personal data";assert.throws(()=>assess(r,build));r.results.A01.evidence="OBS-A01";r.email="test@example.com";assert.throws(()=>assess(r,build));});
test("reject timestamp impossible date",()=>{const r=passed();r.observedAt="2026-02-30T00:00:00Z";assert.throws(()=>assess(r,build));});
test("reject missing device metadata",()=>{const r=passed();r.device.iosVersion="";assert.throws(()=>assess(r,build));});
test("reject downgrade and same artifact",()=>{assert.throws(()=>start("upgrade",build,next));assert.throws(()=>start("upgrade",{...build,buildNumber:"1002"},build));});
test("reject missing prior manifest",()=>assert.throws(()=>start("upgrade",next)));
test("reject wrong previous manifest at assessment",()=>assert.throws(()=>assess(passed("upgrade",next,build),next,{...build,sourceCommit:"e".repeat(40)})));
test("reject unknown phase and public manifest",()=>{assert.throws(()=>start("other",build));assert.throws(()=>start("initial",{...build,distribution:"public"}));});
test("initial cannot supply a prior manifest",()=>assert.throws(()=>start("initial",next,build)));
test("upgrade record remains advisory",()=>assert.equal(assess(passed("upgrade",next,build),next,build).releaseAuthorized,false));

test("GitHub dotted build numbers compare each component and accept legacy builds",()=>{
  const candidate={...next,buildNumber:"1001.1.1"};
  assert.equal(start("upgrade",candidate,build).build.buildNumber,"1001.1.1");
  assert.throws(()=>start("upgrade",{...candidate,buildNumber:"1001.0.9"},candidate));
  assert.throws(()=>start("initial",{...candidate,buildNumber:"1001.01.1"}));
});
