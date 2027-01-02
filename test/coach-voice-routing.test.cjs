const {test}=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs"),vm=require("node:vm");
const guided=require("../public/guided-coach");
const {previewCue,voiceFor}=require("../coach-voice");
const read=name=>fs.readFileSync(require.resolve("../public/"+name),"utf8");
const app=read("app.js"), session=read("guided-session.js");
function block(source,start,end){
  const i=source.indexOf(start),j=source.indexOf(end,i+1);
  assert.ok(i>=0&&j>i,start);
  return source.slice(i,j);
}
function routes(S){
  const ctx={S,state:()=>({S}),RWGuided:guided,window:{RW_NATIVE:{foregroundRest:true},
    RWNativeAudio:{active:true},RWCoachAudioSession:{restBrief(){}},
    get speechSynthesis(){throw Error("unexpected installed voice");}}};
  vm.runInNewContext(block(app,"function phoneRestEnabled","let restBriefHistory")+
    block(session,"const hasChosenCoachVoice=","function effortPhoneReadbackAllowed")+
    block(session,"function speakOnDevice(","async function speakChainedEffort"),ctx);
  return ctx;
}
for(const voiceStyle of Object.keys(guided.styleLabels)){
  test(voiceStyle+" keeps the chosen voice for previews, workout cues and rest",()=>{
    for(const voiceEngine of ["auto",...guided.voices]){
      const S={voiceStyle,voiceEngine,settings:{restVoice:true}};
      const selected=guided.preferredVoice(S);
      assert.equal(selected,voiceEngine==="auto"?guided.styleVoices[voiceStyle]:voiceEngine);
      assert.equal(previewCue(voiceStyle,voiceEngine).voice,selected);
      assert.equal(voiceFor(voiceStyle,voiceEngine),selected);
      const ctx=routes(S);
      assert.equal(ctx.phoneRestEnabled(),false);
      assert.equal(ctx.ownsForegroundRest(),false);
      for(const local of [true,false])assert.equal(ctx.speakOnDevice("cue",{},voiceStyle,local),false);
      S.settings.deviceRoutineReadback=true;
      assert.equal(ctx.phoneRestEnabled(),false);
      assert.equal(ctx.speakOnDevice("cue",{},voiceStyle,false),false);
    }
  });
}
test("legacy and consent selections stay protected, explicit device rest still works",()=>{
  const S={liveCoachVoice:"verse",settings:{restVoice:true}};
  const ctx=routes(S);
  assert.equal(ctx.phoneRestEnabled(),false);
  delete S.liveCoachVoice;
  Object.assign(S.settings,{aiConsent:true,aiConsentProvider:"openai"});
  assert.equal(ctx.phoneRestEnabled(),false);
  S.voiceEngine="device";
  assert.equal(ctx.ownsForegroundRest(),true);
  S.settings.restVoice=false;
  assert.equal(ctx.phoneRestEnabled(),false);
});
