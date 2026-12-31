"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs"), vm = require("node:vm");
const {stripTypeScriptTypes} = require("node:module");
const read = name => fs.readFileSync(require("node:path").join(__dirname,"..",name),"utf8");
const {createAudioSessionCoordinator:create} = require("../public/coach-audio-session");
const clock = () => create({dictatingTimeoutMs:0,speakingTimeoutMs:0});
test("a call retires both playback and its lease immediately, even before the call ends",()=>{
  const audio=clock(), old=audio.acquire("coach","speaking_cue");
  audio.beginSpeaking("coach",old);
  audio.handleInterruption("call");
  assert.equal(audio.snapshot().isSpeaking,false);
  assert.equal(audio.release("coach",old).ok,false);
  assert.equal(audio.acquire("wake","wake_listening").ok,false);
  assert.equal(audio.snapshot().state,"interrupted");
  assert.equal(audio.recover().recovered,true);
  assert.ok(audio.snapshot().canTriggerWake);
});
test("dictation takes over a spoken cue without inheriting duck or blocking wake",()=>{
  const audio=clock(), old=audio.acquire("coach","speaking_cue");
  audio.beginSpeaking("coach",old);
  const mic=audio.acquire("mic","dictating");
  assert.equal(audio.snapshot().musicDucked,false);
  assert.equal(audio.snapshot().isSpeaking,false);
  assert.equal(audio.endSpeaking("coach",old),false);
  assert.ok(audio.release("mic",mic).ok);
  assert.equal(audio.snapshot().metrics.restoreCount,1);
});
test("an interrupted call immediately followed by another cannot strand the session",()=>{
  const audio=create({now:()=>1000});
  for(let i=0;i<2;i++){ audio.handleInterruption("call");audio.recover();assert.equal(audio.snapshot().state,"idle"); }
});
test("a rejected rest clip is reported as a failure instead of acknowledging dispatch",async()=>{
  const js=stripTypeScriptTypes(read("mobile/guided-native.ts")).replace(/^import .*$/gm,"").replace(/\bexport /g,"");
  const play=vm.runInNewContext(js+";playCoachSoundFile",{nativeAudioAvailable:true,audioPlayFile:async()=>false, Date, setTimeout});
  assert.equal(await play("/Library/Sounds/coach-rest-123.caf"),false);
});
test("the native owner fences speech delegates, keeps the mixed session, and yields to a call",()=>{
  const swift=read("mobile/modules/beyondrep-music/ios/BeyondRepMusicModule.swift").split("final class CoachAudio:")[1];
  assert.equal((swift.match(/utterance === /g)||[]).length,2);
  assert.equal((swift.match(/setActive\(false/g)||[]).length,1);
  assert.match(swift,/if !interrupted \{[^}]*setActive\(false, options: \.notifyOthersOnDeactivation\)/);
  assert.match(swift,/guard !interrupted else/);
  assert.match(swift,/guard begin\(duck:/);
});
test("the Watch mixes while recording and a late download or completion can't clear another turn",()=>{
  const swift=read("mobile/targets/watch/VoiceCoach.swift");
  assert.doesNotMatch(swift,/setCategory\(\.record,/);
  assert.match(swift,/\.playAndRecord, mode: \.default, options: \[\.mixWithOthers\]/);
  assert.match(swift,/guard mine == self.generation else \{ return \}\s*guard self.phase == .answered/);
  assert.match(swift,/guard self.player === player else/);
});
test("only the matching foreground rest gets a banner without OS audio, locked delivery keeps its sound",async()=>{
  const ts=read("mobile/App.tsx");
  const schedule=ts.slice(ts.indexOf("function restLine("),ts.indexOf("// Workout reminders as phone notifications"));
  const handler=ts.slice(ts.indexOf("Notifications.setNotificationHandler("),ts.indexOf("// What Coach says when rest is over"));
  const AppState={currentState:"active"};
  let show, num=0, plays=0;
  const Notifications={
    getPermissionsAsync:async()=>({granted:true}), setNotificationHandler:f=>show=f.handleNotification,
    scheduleNotificationAsync:async()=>"rest-"+(++num),cancelScheduledNotificationAsync:async()=>{},
    SchedulableTriggerInputTypes:{TIME_INTERVAL:1}
  };
  const scheduleRest=vm.runInNewContext(stripTypeScriptTypes(schedule+handler)+";scheduleRest",{
    Notifications,AppState,renderCoachSound:async()=>null,playCoachSoundFile:async()=>{plays++;return true;}
  });
  const notify=(identifier,kind="rest")=>show({request:{identifier,content:{data:{kind}}}});
  await scheduleRest(15,"squat",true,true);
  assert.equal((await notify("rest-1")).shouldPlaySound,false);
  assert.equal((await notify("meal","meal")).shouldPlaySound,true);
  AppState.currentState="background";
  assert.equal((await notify("rest-1")).shouldPlaySound,true);
  AppState.currentState="active";
  await scheduleRest(15,"squat",false,false);
  assert.equal((await notify("rest-2")).shouldPlaySound,true);
  assert.equal(plays,0);
});
test("a long rest line is acknowledged while it plays, well inside the notification handler's three seconds",async()=>{
  const js=stripTypeScriptTypes(read("mobile/guided-native.ts")).replace(/^import .*$/gm,"").replace(/\bexport /g,"");
  const play=audioPlayFile=>vm.runInNewContext(js+";playCoachSoundFile",{nativeAudioAvailable:true,audioPlayFile, Date, setTimeout})("/Library/Sounds/coach-rest-123.caf");
  let finish; const clip=new Promise(resolve=>{finish=resolve;}), began=Date.now();
  const answer=await Promise.race([play(()=>clip),new Promise(r=>setTimeout(()=>r("timed out"),2500))]);
  finish(true);
  assert.equal(answer,true);
  assert.ok(Date.now()-began<1500);
  assert.equal(await play(async()=>{throw Error("no route");}),false,"a clip that can't start still falls back to the phone's sound");
});

test("CoachAudio picks the enhanced voice, drops duckOthers before notifying other apps, and settles before re-arming", () => {
  const full = read("mobile/modules/beyondrep-music/ios/BeyondRepMusicModule.swift");
  assert.match(full, /\bstatic func coachVoice\(\)/);
  const coachAudio = full.split("final class CoachAudio:")[1];
  assert.match(coachAudio, /BeyondRepMusicModule\.coachVoice\(\)/);
  const finishBody = coachAudio.slice(coachAudio.indexOf("private func finish("), coachAudio.indexOf("func audioPlayerDidFinishPlaying("));
  const dropIdx = finishBody.indexOf("ensure(duck: false, activate: false)");
  const notifyIdx = finishBody.indexOf("setActive(false, options: .notifyOthersOnDeactivation)");
  assert.ok(dropIdx > 0 && notifyIdx > dropIdx, "must drop .duckOthers before notifyOthersOnDeactivation");
  assert.match(finishBody, /DispatchQueue\.main\.asyncAfter\(deadline:\s*\.now\(\)\s*\+\s*0\.35\)/);
  assert.match(finishBody, /!self\.interrupted,\s*!self\.busy,\s*!self\.ducked/);
});

test("wake mic waits for post-speech unduck settle and prepares the shared audio session before restarting", () => {
  const guided = read("mobile/guided-native.ts");
  assert.match(guided, /const POST_SPEECH_WAKE_COOLDOWN_MS = 2200;/);
  assert.match(guided, /wakeNextAt = Math\.max\(wakeNextAt, Date\.now\(\) \+ POST_SPEECH_WAKE_COOLDOWN_MS\);/);
  assert.match(guided, /import \{[^}]*\baudioPrepare\b[^}]*\} from '\.\/music-native';/);
  const wakeBody = guided.slice(guided.indexOf("export async function listenForCoachWake("), guided.indexOf("export function stopGuidedPlayback("));
  const prepareIdx = wakeBody.indexOf("await audioPrepare()");
  const startIdx = wakeBody.indexOf("recognition.start(");
  assert.ok(prepareIdx > 0 && startIdx > prepareIdx, "listenForCoachWake must await audioPrepare() before recognition.start()");
});
