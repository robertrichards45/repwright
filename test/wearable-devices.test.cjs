const test=require("node:test");
const assert=require("node:assert/strict");
const W=require("../public/wearable-devices");
const R=require("../public/wearable-reps");
const device={provider:"garmin",model:"synthetic model",firmware:"1.0",phoneOS:"iOS-test",adapterVersion:"test-1"};
const evidence={...device,evidence:"synthetic test fixture only",verifiedOn:"2026-12-15",capabilities:{motion:"validated",heartRate:"validated",haptics:"unsupported"}};
test("production defaults to unknown, even if adapter asserts validation",()=>{
 const c=W.connectionContext({...device,connected:true,permissions:{motion:true},motionCapability:"validated"});
 assert.equal(c.motionCapability,"unverified");
 assert.equal(R.compatibility(c).available,false);
});
test("validation requires exact model firmware phone OS and adapter version",()=>{
 const r=W.registry([evidence]);
 assert.equal(r.lookup(device).motion,"validated");
 assert.equal(r.lookup(device).haptics,"unsupported");
 for(const k of ["model","firmware","phoneOS","adapterVersion"])assert.equal(r.lookup({...device,[k]:"different"}).motion,"unverified");
 assert.equal(W.registry([evidence,evidence]).lookup(device).motion,"unverified");
 assert.equal(W.registry([{...evidence,evidence:null}]).lookup(device).motion,"unverified");
});
test("connection permissions remain separate from verified capabilities",()=>{
 const r=W.registry([evidence]);
 const c=W.connectionContext({...device,connected:true,permissions:{motion:false}},r);
 assert.equal(c.motionCapability,"validated");
 assert.equal(R.compatibility(c).code,"permission");
 assert.equal(W.connectionContext({...device,connected:false},r).connected,false);
 assert.equal(W.connectionContext({provider:"garmin",connected:true},r).connected,false);
});
test("notice only repeats after meaningful state change",()=>{
 const t=W.createNoticeTracker();
 const warning=R.compatibility({connected:true,motionCapability:"unsupported"});
 const state={enabled:true,deviceKey:"one",warning};
 assert.equal(t.update(state),warning.message);
 assert.equal(t.update(state),null);
 assert.equal(t.update({...state,deviceKey:"two"}),warning.message);
 assert.equal(t.update({...state,enabled:false}),null);
 assert.equal(t.update(state),warning.message);
 assert.equal(t.update({...state,warning:{available:true}}),null);
 assert.equal(t.update(state),warning.message);
});
