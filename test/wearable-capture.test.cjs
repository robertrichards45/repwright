const test=require("node:test");
const assert=require("node:assert/strict");
const {createCaptureManager}=require("../public/wearable-capture");
const {createCalibrationRegistry}=require("../public/wearable-calibration");
const c={wrist:"left",orientation:"crown-right",projectionVersion:"synthetic-v1",device:{provider:"apple",model:"synthetic",firmware:"test",phoneOS:"test",adapterVersion:"test"},active:true,connected:true,motionCapability:"validated",motionAuthorized:true,exerciseSupported:true,sessionId:"session",setId:"set",exerciseId:"lift",captureId:"capture",workoutRevision:"rev",connectionEpoch:"epoch"};
const p={enabled:true};
const calibration={low:.2,high:.8,minCycleMs:400,maxCycleMs:4000,maxGapMs:300};
const calibrations=createCalibrationRegistry([{...c,calibration,evidence:"synthetic fixture",verifiedOn:"2026-12-15"}]);
function setup(){const m=createCaptureManager({calibrations});assert.equal(m.start(c,p,calibration).ok,true);return m;}
function fill(m){[0,.5,1,.5,0,.5,1,.5,0].forEach((value,i)=>assert.equal(m.sample({captureId:c.captureId,connectionEpoch:c.connectionEpoch,at:i*200,value},c,p).ok,true));}
test("capture review is explicit and correction is returned exactly once",()=>{
 const m=setup();fill(m);
 assert.equal(m.finish(c,p).reps,2);
 assert.equal(m.finish(c,p).requiresConfirmation,true);
 assert.equal(m.confirm(c,p,{captureId:c.captureId,reps:3}).ok,false);
 const r=m.confirm(c,p,{captureId:c.captureId,reps:3,explicit:true});
 assert.equal(r.reps,3);assert.equal(r.corrected,true);assert.equal(r.requiresVerifiedSave,true);
 assert.equal(m.confirm(c,p,{captureId:c.captureId,reps:3,explicit:true}).ok,false);
 assert.equal(m.start(c,p,calibration).ok,false);
});
test("context, permission, connection, and preference changes cancel pending capture or review",()=>{
 for(const patch of [{setId:"other"},{exerciseId:"other"},{workoutRevision:"new"},{connectionEpoch:"new"},{connected:false},{motionAuthorized:false},{active:false},{signalQuality:"poor"},{device:{...c.device,firmware:"new"}}]){
  const m=setup();fill(m);m.finish(c,p);
  assert.equal(m.update({...c,...patch},p).ok,false);assert.equal(m.status(),"idle");
 }
 const m=setup();assert.equal(m.update(c,{enabled:false}).ok,false);assert.equal(m.status(),"idle");
});
test("late packets cannot alter current capture; malformed stream cancels",()=>{
 const m=setup();assert.equal(m.sample({captureId:"old",connectionEpoch:c.connectionEpoch,at:0,value:1},c,p).reason,"stale-packet");
 assert.equal(m.status(),"capturing");fill(m);
 assert.equal(m.sample({captureId:c.captureId,connectionEpoch:c.connectionEpoch,at:1600,value:0},c,p).reason,"signal-unreliable");
 assert.equal(m.status(),"idle");
});
test("capture expiry, unsupported device and unknown calibration fail closed",()=>{
 let t=0;const m=createCaptureManager({clock:()=>t,maxCaptureMs:1000,calibrations});
 assert.equal(m.start(c,p,calibration).ok,true);t=1001;assert.equal(m.finish(c,p).reason,"expired");
 assert.equal(m.start({...c,captureId:"new",motionCapability:"unverified"},p,calibration).ok,false);
 assert.equal(m.start({...c,captureId:"new",wrist:"right"},p,{}).reason,"calibration-unavailable");
});

test("production capture cannot be enabled with arbitrary caller thresholds",()=>{
 const m=createCaptureManager();
 assert.equal(m.start(c,p,calibration).reason,"calibration-unavailable");
});
test("capture is cancelled if wrist, orientation or projection changes",()=>{
 for(const patch of [{wrist:"right"},{orientation:"crown-left"},{projectionVersion:"new"}]){
  const m=setup();fill(m);assert.equal(m.update({...c,...patch},p).ok,false);
 }
});
test("calibration lookup is exact and conflicting evidence fails closed",()=>{
 assert.deepEqual(calibrations.lookup(c),calibration);
 for(const patch of [{exerciseId:"other"},{wrist:"right"},{orientation:"crown-left"},{projectionVersion:"new"},{device:{...c.device,firmware:"new"}}])
  assert.equal(calibrations.lookup({...c,...patch}),null);
 const row={...c,calibration,evidence:"synthetic fixture",verifiedOn:"2026-12-15"};
 assert.equal(createCalibrationRegistry([row,row]).lookup(c),null);
 assert.equal(createCalibrationRegistry([{...row,evidence:""}]).lookup(c),null);
});
