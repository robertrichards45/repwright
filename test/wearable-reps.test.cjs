const test=require("node:test");
const assert=require("node:assert/strict");
const W=require("../public/wearable-reps");
const ctx={active:true,exerciseSupported:true,connected:true,motionAuthorized:true,motionCapability:"validated",sessionId:"s",setId:"set",exerciseId:"bench",captureId:"capture"};
const sample={...ctx,reps:12,confidence:0.95};
test("wearable defaults off and requires literal opt-in",()=>{
  assert.equal(W.settings({enabled:"true"}).enabled,false);
  assert.equal(W.proposal(sample,ctx,{}).reason,"disabled");
});
test("supported fresh rep proposal is review-only",()=>{
  assert.deepEqual(W.proposal(sample,ctx,{enabled:true}),{ok:true,reps:12,sessionId:"s",setId:"set",exerciseId:"bench",captureId:"capture",requiresConfirmation:true});
});
test("reject stale, disconnected, unsupported, unpermitted and low-confidence motion",()=>{
  for(const k of ["sessionId","setId","exerciseId","captureId"]) assert.equal(W.proposal({...sample,[k]:"old"},ctx,{enabled:true}).ok,false);
  for(const k of ["active","exerciseSupported","connected","motionAuthorized"]) assert.equal(W.proposal(sample,{...ctx,[k]:false},{enabled:true}).ok,false);
  for(const reps of [0,-1,1.5,201,Infinity]) assert.equal(W.proposal({...sample,reps},ctx,{enabled:true}).ok,false);
  for(const confidence of [0.89,NaN,1.1]) assert.equal(W.proposal({...sample,confidence},ctx,{enabled:true}).ok,false);
});

test("compatibility warnings are conditional and unknown is not unsupported",()=>{
  assert.deepEqual(W.compatibility(ctx),{code:"ready",available:true,message:null});
  assert.equal(W.compatibility({...ctx,motionCapability:"unsupported"}).code,"unsupported-device");
  assert.equal(W.compatibility({...ctx,motionCapability:undefined}).code,"unverified-device");
  assert.equal(W.compatibility({...ctx,exerciseSupported:false}).code,"unsupported-exercise");
  assert.equal(W.compatibility({...ctx,fitIssue:true}).code,"fit");
  assert.equal(W.compatibility({...ctx,signalQuality:"poor"}).code,"signal");
  assert.equal(W.compatibility({...ctx,motionAuthorized:false}).code,"permission");
  assert.equal(W.compatibility({...ctx,connected:false}).code,"disconnected");
  for(const patch of [{motionCapability:"unsupported"},{motionCapability:undefined},{fitIssue:true},{signalQuality:"poor"}]) {
    assert.equal(W.proposal(sample,{...ctx,...patch},{enabled:true}).ok,false);
  }
});

test("settings preview does not require an active exercise, but cannot authorize capture",()=>{
  const c={...ctx,exerciseSupported:undefined};
  assert.equal(W.compatibility(c,{preview:true}).available,true);
  assert.equal(W.compatibility(c).available,false);
  assert.equal(W.proposal(sample,c,{enabled:true}).ok,false);
  assert.equal(W.compatibility({...ctx,connected:undefined}).code,"disconnected");
});
