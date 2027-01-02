const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs");
test("previous exercise feedback choices no longer trigger mid-workout questions",()=>{
 const src=fs.readFileSync("public/guided-session.js","utf8");
 const options=Function("canListen",src.slice(src.indexOf("function savedGuidanceOptions"),src.indexOf("function autoStart({restored"))+";return savedGuidanceOptions")(()=>true);
 const old={guideSpoken:true,guideEffort:true,guideEachSetFeedback:true,guideHeartRate:true};
 const defaults=options(old);
 assert.equal(defaults.askEffort,false);assert.equal(defaults.askEachSet,false);
 assert.equal(defaults.spoken,true);assert.equal(defaults.askHeartRate,true);
 assert.equal(options({...old,midWorkoutFeedback:true}).askEffort,true);
});
test("native speech and clips mix with music while maintaining wake protection",async()=>{
 const src=fs.readFileSync("mobile/guided-native.ts","utf8");
 const js=require("node:module").stripTypeScriptTypes(src.slice(src.indexOf("export function playCoachClip")).replaceAll("export function","function"));
 const args=[],guard=[];
 const api=Function("audioPlay","audioSpeak","playNativeClip",js+";return {playCoachClip,speakCoachText}")(
 (...a)=>args.push(a.at(-1)),(...a)=>args.push(a.at(-1)),(fn,g)=>{guard.push(g);return fn()});
 await api.playCoachClip("fixture");await api.speakCoachText("rest","voice",1,1,1);
 assert.deepEqual(args,[false,false]);assert.deepEqual(guard,[true,true]);
});
test("Coach feedback requests use one review, verified save and reversible settings",async()=>{
  const U=require("../public/coach-unified-tools.js");
  const src=fs.readFileSync("public/app.js","utf8");
  const code=src.slice(src.indexOf("async function coachSettingsChange("),src.indexOf("// \"today\", \"yesterday\"",src.indexOf("async function coachSettingsChange(")));
  const S={settings:{guideEffort:true,guideEachSetFeedback:true}};
  let state=structuredClone(S),commit;
  const db={get:async()=>structuredClone(state),compareAndPutSettings:async writes=>{
    for(const w of writes) assert.equal(w.expected,JSON.stringify(state.settings[w.key]??null));
    for(const w of writes) state.settings[w.key]=w.value;
    return {saved:true};
  }};
  const api=Function("RWCoachUnifiedTools","RWDB","S","coachSettingNow","coachSettingShowAny","offerCoachChange","$",
    code+";return {coachSettingsChange,coachSettingsWrite}")(U,db,S,key=>S.settings[key],(_,v)=>String(v),(_,review,save)=>{commit=save},()=>true);
  async function request(changes) {
    const result=U.validateToolCall("beyondrep_settings",{changes:Object.entries(changes).map(([key,value])=>({key,value}))});
    assert.equal(result.ok,true);
    return api.coachSettingsChange(result.call);
  }
  assert.equal((await request({guideEffort:true})).pending,true);
  assert.equal(state.settings.midWorkoutFeedback,undefined);
  const first=await commit();
  assert.equal(first.ok,true);
  assert.equal(S.settings.midWorkoutFeedback,true);
  assert.equal(S.settings.guideEachSetFeedback,false);
  assert.equal(S.settings.guideAutoStart,undefined,"feedback must not enable automatic coaching");
  assert.equal((await api.coachSettingsWrite(first.undo.writes)).ok,true);
  assert.equal(S.settings.midWorkoutFeedback,null);
  assert.equal(S.settings.guideEachSetFeedback,true);
  assert.equal((await request({guideEachSetFeedback:true})).pending,true);
  assert.equal((await commit()).ok,true);
  assert.equal(S.settings.midWorkoutFeedback,true);
  assert.equal(S.settings.guideEffort,true);
  assert.equal(S.settings.guideEachSetFeedback,true);
  assert.equal((await request({midWorkoutFeedback:false})).pending,true);
  assert.equal((await commit()).ok,true);
  assert.equal(S.settings.guideEffort,false);
  assert.equal(S.settings.guideEachSetFeedback,false);
  assert.equal((await request({guideEffort:false,guideEachSetFeedback:true})).ok,false);
});

test("new workouts start Guided Coach only with an explicit auto-start setting",()=>{
 const src=fs.readFileSync("public/guided-session.js","utf8");
 const settings={};
 const enabled=Function("state",src.slice(src.indexOf("function autoStartEnabled()"),src.indexOf("function savedGuidanceOptions"))+";return autoStartEnabled")(()=>({S:{settings}}));
 assert.equal(enabled(),false);
 Object.assign(settings,{guideEffort:true,guideEachSetFeedback:true,guideSpoken:true});
 assert.equal(enabled(),false,"legacy effort preferences are not permission to start Coach");
 settings.guideAutoStart=true;
 assert.equal(enabled(),true);
 settings.guideAutoStart=false;
 assert.equal(enabled(),false);
});
