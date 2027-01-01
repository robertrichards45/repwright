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