const assert = require("node:assert/strict");
const test = require("node:test");
const {readFileSync} = require("node:fs");
const {runInNewContext} = require("node:vm");
const RWGuided = require("../public/guided-coach");
const {guidedSpeech} = require("../coach-voice");

test("named phase completion is distinct from a working set or logged result", () => {
  assert.deepEqual(RWGuided.parse("OK Coach, I finished my warm-up"),{type:"workout_phase_finished",phase:"warmup"});
  assert.deepEqual(RWGuided.parse("I’m done with my cooldown"),{type:"workout_phase_finished",phase:"cooldown"});
  assert.deepEqual(RWGuided.parse("cool-down is done"),{type:"workout_phase_finished",phase:"cooldown"});
  assert.notEqual(RWGuided.parse("I finished my last set").type,"workout_phase_finished");
  assert.notEqual(RWGuided.parse("Did I finish my warm-up?").type,"workout_phase_finished");
});

test("explicit set commands accept weight and reps transcribed as number words", () => {
  assert.deepEqual(RWGuided.parse("I did eight at one hundred thirty-five pounds"),
    {type:"set",reps:8,load:135,unit:"lb",bodyweight:false});
  assert.deepEqual(RWGuided.parse("did twenty-five reps at forty-six kilograms each"),
    {type:"set",reps:25,load:46,unit:"kg",bodyweight:false,basis:"each"});
  assert.deepEqual(RWGuided.parse("make that a hundred and five pounds total"),
    {type:"update_set_load",value:"105",unit:"lb",basis:"total"});
  for (const text of ["I did eight at one hundred and pounds","I did eight at one thirty five pounds",
    "I did one hundred five at thirty pounds","did eight at 2001 pounds"]) {
    assert.deepEqual(RWGuided.parse(text),{type:"invalid_workout_number"});
  }
  for (const text of ["I thought about lifting one hundred forty pounds","I did eight at one hundred",
    "did I do eight at one hundred pounds?"]) {
    assert.equal(RWGuided.parse(text).type,"question");
  }
});

test("timed logging requires a finished numbered set and explicit whole seconds",()=>{
  assert.deepEqual(RWGuided.parse("Set 2 done: 45 seconds"),{type:"numbered_timed_set",ordinal:2,seconds:45});
  assert.deepEqual(RWGuided.parse("Hey Coach, second set done: forty-five seconds."),{type:"numbered_timed_set",ordinal:2,seconds:45});
  assert.deepEqual(RWGuided.parse("Set two finished: 60 secs"),{type:"numbered_timed_set",ordinal:2,seconds:60});
  for(const text of ["First set done: 0 seconds", "Set 0 done: 45 seconds", "Set 80 done: 45 seconds",
    "Set 2 done: 45.5 seconds", "Set 2 done: 7201 seconds", "Set 2 done: 1 minute",
    "Set 2 done: 45 seconds and start rest", "Set 2 done: 45 seconds?", "Set 2 done: 45 seconds at 135 pounds"]){
    assert.deepEqual(RWGuided.parse(text),{type:"invalid_numbered_timed_set"},text);
  }
  assert.equal(RWGuided.parse("What did I log for set 2?").type,"question");
  assert.equal(RWGuided.parse("Set 2 done: 8 reps at 135 pounds").type,"set");
  assert.equal(RWGuided.parse("Log duration 45 seconds").type,"record_duration");
});

test("equipment readback recognizes only recorded or confirmed scope",()=>{
  assert.deepEqual(RWGuided.parse("What equipment is confirmed for this workout?"),{type:"get_workout_equipment",scope:"workout"});
  assert.deepEqual(RWGuided.parse("What equipment is saved in my fitness profile?"),{type:"get_workout_equipment",scope:"profile"});
  assert.deepEqual(RWGuided.parse("Which saved gym is selected for this workout?"),{type:"get_workout_equipment",scope:"gym"});
  assert.deepEqual(RWGuided.parse("What gym am I set up for today?"),{type:"get_workout_equipment",scope:"gym"});
  assert.equal(RWGuided.parse("What gym am I at right now?").type,"question");
  assert.equal(RWGuided.parse("What equipment do I need for this workout?").type,"question");
  assert.equal(RWGuided.parse("I am at a hotel gym today").type,"workout_equipment_location");
});

test("private profile readback is explicit and does not reinterpret advice or changes",()=>{
  assert.deepEqual(RWGuided.parse("What training restrictions are saved?"),{type:"get_saved_training_restrictions"});
  assert.deepEqual(RWGuided.parse("What equipment do I have for this workout?"),{type:"get_workout_equipment",scope:"workout",privateRead:true});
  for(const text of ["What training restrictions should I set?", "What training restrictions are saved for Jamie?",
    "Show my saved training restrictions and share them", "What equipment do I need for this workout?"]){
    const intent=RWGuided.parse(text);
    assert.notEqual(intent.type,"get_saved_training_restrictions",text);
    assert.notEqual(intent.privateRead,true,text);
  }
});

test("saved physical readback only recognizes explicit self questions",()=>{
  assert.deepEqual(RWGuided.parse("Hey Coach, how old am I?"),{type:"get_saved_physical_field",field:"age"});
  assert.deepEqual(RWGuided.parse("What’s my body fat percentage?"),{type:"get_saved_physical_field",field:"bodyFatPct"});
  for(const text of ["What is my birthday?", "How old is my son?", "How old will I be?",
    "What is my age and height?", "Update my weight", "How much do I weigh? Tell my Coach."])
    assert.notEqual(RWGuided.parse(text).type,"get_saved_physical_field",text);
});

test("literal check-ins recognize a finished set without treating gym chatter as a log", () => {
  assert.deepEqual(RWGuided.parse("OK Coach, I finished my set. I did six"), {
    type:"set", reps:6, load:null, unit:null, bodyweight:false,
  });
  assert.equal(RWGuided.parse("I did six at 135 pounds").load, 135);
  assert.equal(RWGuided.parse("Did you finish six sets?").type, "question");
  assert.equal(RWGuided.parse("What’s next?").type, "next");
  assert.equal(RWGuided.parse("confirm weight").type, "confirm");
  assert.equal(RWGuided.parse("I did ten minutes").minutes, 10);
  assert.deepEqual(RWGuided.parse("Hey Coach, give me another thirty seconds."),{type:"extend_rest_timer",seconds:30});
  assert.deepEqual(RWGuided.parse("Start rest for one minute"),{type:"start_rest_timer",seconds:60});
  assert.equal(RWGuided.parse("What did I lift last time?").type,"get_exercise_history");
  for(const phrase of ["What did I lift last time on dumbbell bench press?",
    "How much did I lift on dumbbell bench press last time?"])
    assert.deepEqual(RWGuided.parse(phrase),{type:"get_exercise_history",exercise:"dumbbell bench press"});

  assert.equal(RWGuided.parse("I told him to skip this exercise").type,"question");
  assert.equal(RWGuided.parse("Add another set").type,"add_set");
  assert.equal(RWGuided.parse("finish workout").type,"finish_workout");
  for(const phrase of ["I'm done for today", "I’m done with my workout.", "I am done with my workout"])
    assert.equal(RWGuided.parse(phrase).type,"finish_workout",phrase);
  for(const phrase of ["Done", "I’m done with this set", "I’m done with this exercise",
      "I'm done with my warm-up", "I'm done for today?", "I'm done with my workout and skip the next set"])
    assert.notEqual(RWGuided.parse(phrase).type,"finish_workout",phrase);
});

test("workout coach honors the saved voice ahead of the legacy Live Coach choice", () => {
  assert.equal(RWGuided.preferredVoice({voiceEngine:"cedar",liveCoachVoice:"coral"}), "cedar");
  assert.equal(RWGuided.preferredVoice({liveCoachVoice:"coral"}), "coral");
  assert.equal(RWGuided.preferredVoice({voiceEngine:"device",liveCoachVoice:"coral"}), "marin");
});

test("weight coaching limits increments and holds increases when clear reps slow", () => {
  const set = {w:"225", u:"lb", r:"6", rpe:"7"};
  const reps = [0.5, 0.55, 0.89, 0.95].map(ascent => ({ascent}));
  const camera = RWGuided.cameraEvidence({reps, trackedPct:90});
  assert.equal(camera.slowing, true);
  assert.equal(RWGuided.cameraEvidence({reps, trackedPct:65}), null);
  assert.equal(RWGuided.loadProposal(set,true,camera), null);
  assert.deepEqual(RWGuided.loadProposal(set,false,camera), {weight:215, unit:"lb", step:10});
  assert.deepEqual(RWGuided.loadProposal({...set,w:"100"},true,null), {weight:105,unit:"lb",step:5});
  assert.equal(RWGuided.loadProposal({...set,w:"10"},true,null), null);
});

test("an explicit saved Guided workout starts once using saved options without changing auto-start", () => {
  const settings={guideAutoStart:false,guideSpoken:false,guideQuiet:true,guideEffort:false,guideHeartRate:true,guideConfirmationMic:true};
  const workout={id:"explicit",start:Date.now(),exercises:[]};
  const state={ACTIVE:workout,S:{settings,voiceEngine:"cedar"},SERVER:{online:false},restEnd:0};
  const window={RW_NATIVE:{guidedCoach:true},addEventListener() {}};
  const document={hidden:false,addEventListener() {},querySelector:()=>null};
  const native=[], saved=[];
  let cues=0;
  runInNewContext(readFileSync(require.resolve("../public/guided-session.js"),"utf8"),{window,document,RWGuided,setTimeout,clearTimeout});
  const guide=window.RWGuidedSession.install({state:()=>state,currentSet:()=>{cues++;return null;},
    native:message=>native.push(message),saveState:()=>saved.push(true),render(){},esc:x=>x});
  guide.autoStart();
  assert.ok(!guide.enabled());
  assert.equal(guide.startRequested(null),false);
  assert.equal(guide.startRequested({...workout}),false,"a matching but stale workout object cannot start");
  document.hidden=true;
  assert.equal(guide.startRequested(workout),false);
  document.hidden=false;
  const before=JSON.stringify(state.S);
  assert.equal(guide.startRequested(workout),true);
  assert.equal(guide.startRequested(workout),false,"the same workout cannot open a second session");
  assert.equal(guide.enabled(),true);
  assert.equal(guide.autoStartEnabled(),false);
  assert.equal(cues,0,"saved quiet is intact and no startup cue opens a mic");
  assert.deepEqual(native,[]);
  assert.deepEqual(saved,[]);
  assert.equal(JSON.stringify(state.S),before);
  workout.guidanceOff=true;
  guide.stop();
  assert.equal(guide.startRequested(workout),false,"an explicitly ended workout is not restarted");
  state.ACTIVE={id:"next-workout",start:workout.start+1,exercises:[]};
  assert.equal(guide.startRequested(workout),false);
  assert.equal(guide.startRequested(state.ACTIVE),true,"ending an old workout does not disable new workouts");
});

test("guided check-in requires confirmation, uses the active set, and saves an accepted load for the next workout", async () => {
  const S = {settings:{units:"lb"},voiceStyle:"intense",voiceEngine:"cedar"};
  const z = {id:"set-1", t:"n", w:"100", r:"", u:"lb"};
  const next = {id:"set-2", t:"n", w:"100", r:"", u:"lb"};
  const e = {uid:"exercise-1", exId:"bench", name:"Bench press", kind:"strength", target:{reps:"6–8"}, sets:[z,next]};
  const ACTIVE = {id:"workout",programId:"p",exercises:[e]};
  const state = {S, ACTIVE, SERVER:{online:false}, restEnd:0};
  const ui = new Map();
  const nodes = {querySelector(selector) {
    if (!ui.has(selector)) ui.set(selector, {checked:false});
    return ui.get(selector);
  }};
  const events={window:new Map(),document:new Map()};
  const bind=(type,name,cb)=>events[type].set(name,[...(events[type].get(name)||[]),cb]);
  const emit=(type,name,event={})=>events[type].get(name)?.forEach(cb=>cb(event));
  const window = {location:{hash:"#train"},addEventListener:(name,cb)=>bind("window",name,cb)};
  const document = {hidden:false, addEventListener:(name,cb)=>bind("document",name,cb), querySelector:() => null};
  runInNewContext(readFileSync(require.resolve("../public/guided-session.js"), "utf8"), {window,document,RWGuided,clearTimeout,URL});
  const guide = window.RWGuidedSession.install({
    state:() => state,
    currentSet:() => z.done ? {e, ei:0, si:1} : {e, ei:0, si:0},
    setNumber:(_,i) => i+1,
    previousLoad:() => 100,
    actionTarget:(_,next) => next.e.sets[next.si].id,
    dispatchAction:async ({type,target,values}) => {
      assert.equal(type,"log_set");
      const set = e.sets.find(item => item.id === target);
      Object.assign(set,values,{done:true,at:Date.now(),rpe:"7"});
      return {ok:true};
    },
    saveState:async () => {}, render() {}, sheet:() => nodes, closeSheet() {}, toast() {}, esc:x=>x, native() {},
  });
  guide.open();
  ui.get("#guideStart").onclick();
  assert.equal(S.voiceStyle, "intense");
  assert.equal(S.voiceEngine, "cedar");
  guide.reviewCamera(e, z, {trackedPct:90,reps:[.5,.55,.89,.95].map(ascent => ({ascent}))});
  assert.match(guide.controls(), /slowed down/);
  await guide.submit("too hard");
  await guide.submit("confirm weight");
  assert.equal(S.guidedLoads, undefined);
  await guide.submit("I did six");
  assert.equal(z.done, undefined);
  const release = guide.holdConversation();
  await guide.submit("confirm set");
  assert.equal(z.done,undefined);
  assert.match(guide.controls(),/workout will continue/);
  release();
  assert.match(guide.controls(),/Coach is ready/);
  await guide.submit("confirm set");
  assert.equal(z.done, true);
  assert.equal(z.r, "6");
  assert.match(guide.controls(), /About right/);
  for(const interruption of ["route","pagehide","hidden"]){
    await guide.submit("too hard");
    assert.match(guide.controls(),/Confirm to save/);
    assert.equal(S.guidedLoads,undefined);
    if(interruption==="route"){
      window.location.hash="#today";
      emit("window","hashchange",{oldURL:"https://fixture.test/#train"});
      window.location.hash="#train";
      emit("window","hashchange",{oldURL:"https://fixture.test/#today"});
    }else if(interruption==="pagehide"){
      emit("window","pagehide");
    }else{
      document.hidden=true;
      emit("document","visibilitychange");
      document.hidden=false;
      emit("document","visibilitychange");
    }
    await guide.submit("confirm weight");
    assert.equal(S.guidedLoads,undefined,interruption+" must not save the old suggested weight");
  }
  await guide.submit("too hard");
  await guide.submit("confirm weight");
  assert.equal(S.guidedLoads.p.bench.weight, 95);
  const later = {programId:"p", exercises:[{exId:"bench",kind:"strength",sets:[{t:"n",w:""},{t:"w",w:""}]}]};
  guide.applySaved(later,S.guidedLoads,"lb");
  assert.equal(later.exercises[0].sets[0].w,"95");
  assert.equal(later.exercises[0].sets[1].w,"");
  assert.equal(next.w,"100");
  guide.forgetLoad(e);
  assert.equal(S.guidedLoads.p.bench, undefined);
});

test("guided speech generates the actual cue with the selected coaching tone", async () => {
  const provider = {key:"fixture"};
  // The legacy MP3 voice path, named explicitly: the default is now the Realtime voice (model-lifecycle.js).
  const result = await guidedSpeech(provider,"intense","cedar","Rest is over. Bench press, set two.", async (url, req) => {
    assert.equal(url, "https://api.openai.com/v1/audio/speech");
    const body = JSON.parse(req.body);
    assert.equal(body.input,"Rest is over. Bench press, set two.");
    assert.equal(body.voice,"cedar");
    assert.match(body.instructions,/project hard and loud/i);
    return new Response("ID3 mock audio data");
  }, {model:"gpt-4o-mini-tts"});
  assert.equal(result.toString(),"ID3 mock audio data");
  assert.equal(await guidedSpeech(provider,"calm","unknown","Test",() => assert.fail("Unexpected request")),null);
});

test("heart-rate dictation accepts common number formats and ignores unrelated speech", () => {
  for (const phrase of ["148", "148 BPM", "My heart rate is one hundred and forty-eight", "one forty-eight", "one four eight"]) {
    assert.equal(RWGuided.parseHeartRate(phrase), 148);
  }
  for (const phrase of ["I did 148 reps", "148 to 150", "0", "301 bpm", "one hundred and", "skip"]) {
    assert.equal(RWGuided.parseHeartRate(phrase), null);
  }
});

test("completed cardio distance requires one positive unit-tagged reading and explicit meaning", () => {
  assert.deepEqual(RWGuided.parseCompletedCardioDistance("Record round distance point eight miles"),
    {mode:"round",distance:"0.8",unit:"mi"});
  assert.deepEqual(RWGuided.parseCompletedCardioDistance("Log cumulative distance one point two kilometers."),
    {mode:"cumulative",distance:"1.2",unit:"km"});
  for(const phrase of ["record round distance -0.8 miles", "record cumulative distance 0 miles",
    "record round distance 0.8", "record round distance about point eight miles",
    "record round distance 0.8 miles and heart rate 148"]) {
    assert.deepEqual(RWGuided.parseCompletedCardioDistance(phrase),{invalid:true},phrase);
  }
  assert.equal(RWGuided.parseCompletedCardioDistance("I went point eight miles"),null);
  assert.deepEqual(RWGuided.parseCompletedCardioDistance("Record round distance point eight miles for this interval"),
    {mode:"round",distance:"0.8",unit:"mi",recovery:true});
  assert.deepEqual(RWGuided.parseCompletedCardioDistance("Record round distance point eight miles for interval two"),{invalid:true});
  assert.deepEqual(RWGuided.parseCompletedCardioDistance("Record round distance point eight miles for this interval and my pulse is 150"),{invalid:true});
});

test("cardio heart rate accepts a complete answer without salvaging ambiguous number words", () => {
  for (const phrase of ["It was 148 bpm", "That was one forty-eight", "My pulse was a hundred and forty-eight beats per minute",
      "My heart rate was at 148 BPM", "My pulse is at one forty-eight"]) {
    assert.equal(RWGuided.parseHeartRate(phrase), 148, phrase);
  }
  assert.deepEqual(RWGuided.parse("Record my heart rate as a hundred and forty-eight BPM"),
    {type:"record_heart_rate",value:"148"});
  for (const phrase of ["one hundred one four eight", "two hundred and one four eight",
      "one forty zero", "one hundred and zero", "it was 148 then 155", "my pulse was -148",
      "is my pulse 148", "it was about 148", "my heart rate was at about 148",
      "my pulse was at -148", "my heart rate was at 148 and I did point three miles", "my heart rate was at 148 then 155"]) {
    assert.equal(RWGuided.parseHeartRate(phrase), null, phrase);
  }
  assert.deepEqual(RWGuided.parse("Start rest for forty-five seconds"),{type:"start_rest_timer",seconds:45});
  assert.deepEqual(RWGuided.parse("Start rest for it was forty-five seconds"),{type:"invalid_rest"});
});

test("cardio distance dictation preserves explicit machine-total and per-round intent", () => {
  for (const phrase of ["Record total distance as 1.2 miles", "Log cumulative distance as 1.2 miles", "Record running total distance as 1.2 miles"]) {
    assert.deepEqual(RWGuided.parse(phrase),{type:"record_distance",value:"1.2",unit:"mi",mode:"cumulative"},phrase);
  }
  for (const phrase of ["Log round distance .3 km", "Log per-round distance .3 km", "Log per round distance .3 km"]) {
    assert.deepEqual(RWGuided.parse(phrase),{type:"record_distance",value:"0.3",unit:"km",mode:"round"},phrase);
  }
  assert.deepEqual(RWGuided.parse("Log distance .3 km"),{type:"record_distance",value:"0.3",unit:"km",mode:""});
  for (const phrase of ["Log cumulative distance as 1.2", "Log cumulative round distance as 1.2 miles",
    "Log per-round distance between 0.3 and 0.5 km"]) {
    assert.equal(RWGuided.parse(phrase).type,"question",phrase);
  }
});

test("cardio prompts play before dictation and a reading only updates the prompted set", async () => {
  const listeners = new Map(), controls = new Map(), messages = [], played = [];
  const input = {value:""};
  const window = {
    RW_NATIVE:{guidedCoach:true}, addEventListener:(event, fn) => listeners.set(event, fn),
    SpeechSynthesisUtterance: class { constructor(text) { this.text = text; } },
    speechSynthesis:{getVoices:()=>[{name:"Installed",lang:"en-US",localService:true}],speak(cue) { played.push(cue.text); cue.onend(); }},
  };
  const document = {hidden:false, addEventListener() {}, querySelector:selector => selector.startsWith('input') ? input : null};
  runInNewContext(readFileSync(require.resolve("../public/guided-session.js"), "utf8"), {
    window, document, RWGuided, AbortController, setTimeout, clearTimeout,
  });
  const first = {id:"first"}, second = {id:"second"}, exercise = {name:"Bike",kind:"cardio", sets:[first, second]};
  const ACTIVE = {id:"workout", exercises:[exercise]};
  const S = {settings:{}};
  let writes = 0;
  const guide = window.RWGuidedSession.install({
    state:() => ({S, ACTIVE, SERVER:{online:false},restEnd:0}), currentSet:() => ({e:exercise, si:1}),
    sheet:() => ({querySelector(selector) {
      if (!controls.has(selector)) controls.set(selector, {checked:["#guideHeartRate","#guideSpoken"].includes(selector)});
      return controls.get(selector);
    }}),
    closeSheet() {}, render() {}, saveState() {}, esc:x=>x,
    native(message) {
      if (message.type === "guidedListen") assert.ok(played.length, "dictation opens only after the prompt");
      messages.push(message);
    },
    savePromptAnswer:async (target,value) => { target.set.hr = value; writes++; return {ok:true}; },
  });
  guide.open();
  controls.get("#guideStart").onclick();
  await guide.askHeartRate(exercise, first, () => true);
  assert.match(played[0], /average heart rate/);
  const receive = listeners.get("rw-guided-result");
  receive({detail:{id:messages.at(-1).id, text:"It was 148 beats per minute"}});
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(first.hr, "148");
  assert.equal(second.hr, undefined);
  assert.equal(input.value, "148");
  await guide.askHeartRate(exercise, second, () => true);
  const expired = messages.at(-1).id;
  guide.clearHeartRate();
  assert.equal(messages.at(-1).type, "guidedStop");
  receive({detail:{id:expired, text:"169"}});
  assert.equal(second.hr, undefined);
  await guide.askHeartRate(exercise, second, () => true);
  receive({detail:{id:messages.at(-1).id, text:"skip"}});
  assert.equal(second.hr, undefined);
  assert.equal(writes, 1);
  const panel = guide.holdConversation();
  await guide.askHeartRate(exercise,second,() => true);
  const expiredFeedback = panel.feedback();
  guide.clearHeartRate();
  await guide.askHeartRate(exercise,second,() => true);
  const activeFeedback = panel.feedback();
  assert.notEqual(activeFeedback.key,expiredFeedback.key);
  const signal = new AbortController().signal;
  assert.match((await panel.answerFeedback(expiredFeedback.key,"165",signal)).text,/expired/);
  assert.equal(second.hr,undefined);
  assert.match((await panel.answerFeedback(activeFeedback.key,"one hundred one four eight",signal)).text,/heart rate as a number/);
  assert.equal(second.hr,undefined);
  assert.equal(writes,1);
  assert.equal(panel.feedback().key,activeFeedback.key);
  assert.match((await panel.answerFeedback(activeFeedback.key,"151 bpm",signal)).text,/Saved 151 bpm/);
  assert.equal(second.hr,"151");
  assert.equal(panel.feedback(),null);
  assert.equal(writes,2);
  const third = {id:"third"};
  exercise.sets.push(third);
  await guide.askHeartRate(exercise,third,() => true);
  const mute = await panel.answerFeedback(panel.feedback().key,"stop listening",signal);
  assert.equal(mute.muted,true);
  assert.equal(S.settings.coachMicMuted,true);
  assert.equal(third.hr,undefined);
  panel();
  guide.setMicMuted(false);
  guide.clearHeartRate();
  const quietPanel = guide.holdConversation();
  await guide.askHeartRate(exercise,third,() => true);
  const reads = played.length, captures = messages.filter(message=>message.type === "guidedListen").length;
  quietPanel({quietHandoff:true});
  await new Promise(resolve=>setImmediate(resolve));
  assert.match(guide.controls(), /average heart rate/);
  assert.equal(played.length,reads,"closing Live Coach does not read the deferred prompt");
  assert.equal(messages.filter(message=>message.type === "guidedListen").length,captures);
  await guide.submit("142 bpm");
  assert.equal(third.hr,"142","the exact pending check-in remains writable");

  const lateCue = guide.holdConversation();
  guide.nextCue(true);
  lateCue({quietHandoff:true});
  assert.match(guide.controls(), /Next up, Bike/);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(played.length,reads,"an old rest cue stays visible instead of grabbing audio during handoff");
});

test("exercise feedback interprets an early cardio stop and motivation names the current exercise", () => {
  const result = RWGuided.parseFeedback('I stopped four minutes early because it felt too hard.');
  assert.equal(result.earlyMinutes, 4);
  assert.equal(result.effort, 'hard');
  assert.equal(result.stoppedEarly, true);
  assert.equal(RWGuided.parseFeedback('I stopped at 16 minutes').actualMinutes, 16);
  assert.match(RWGuided.exerciseEncouragement('intense', 1, {name:'Elliptical',kind:'cardio'}), /Elliptical.*rhythm/);
  assert.match(RWGuided.exerciseEncouragement('calm', 0, {name:'Bench press',kind:'strength'}), /Bench press.*rep controlled/);
});

test("opt-in set questions still work during rest and after the full exercise", async () => {
  const settings = new Map(), listeners = new Map(), prompts = [], messages = [], answers = [];
  const window = {
    RWCoachActions:require("../public/coach-actions.js"), RW_NATIVE:{guidedCoach:true}, addEventListener:(type, fn) => listeners.set(type, fn),
    SpeechSynthesisUtterance: class { constructor(text) { this.text = text; } },
    speechSynthesis:{getVoices:()=>[{lang:"en-US",localService:true}],speak(cue) { prompts.push(cue.text); cue.onend(); }},
  };
  const document = {hidden:false, addEventListener() {}, querySelector:() => null};
  runInNewContext(readFileSync(require.resolve("../public/guided-session.js"), "utf8"), {
    window, document, RWGuided, AbortController, setTimeout, clearTimeout, navigator:{language:"en-US"},
  });
  const first = {id:'first',done:true,at:Date.now()}, second = {id:'second',done:false};
  const exercise = {name:'Bench press',kind:'strength',sets:[first,second]};
  const ACTIVE = {id:'workout',exercises:[exercise]}, S = {settings:{}};
  let restEnd = Date.now() + 60000;
  const guide = window.RWGuidedSession.install({
    state:() => ({ACTIVE,S,SERVER:{online:false},restEnd}), currentSet:() => ({e:exercise,si:1}),
    lastLoggedSet:() => ({set:second.done ? second : first}),
    setNumber:() => 2, sheet:() => ({querySelector(selector) {
      if (!settings.has(selector)) settings.set(selector,{checked:['#guideEffort','#guideSpoken','#guideEachSetFeedback'].includes(selector)});
      return settings.get(selector);
    }}),
    native:message => messages.push(message), closeSheet() {}, render() {}, saveState() {}, esc:x=>x,
    savePromptAnswer:async ({exercise:e,set},text) => { answers.push({e,set,text}); return {ok:true}; },
  });
  guide.open();
  settings.get('#guideStart').onclick();
  guide.afterSet(first,exercise);
  await new Promise(resolve => setImmediate(resolve));
  assert.match(prompts.at(-1), /that set feel/);
  const receive = listeners.get('rw-guided-result');
  const id = messages.at(-1).id;
  restEnd = 0;
  guide.nextCue(true);
  receive({detail:{id,text:'Too hard.'}});
  assert.equal(answers[0].set, first);
  second.done = true;
  second.at = first.at + 1;
  guide.afterSet(second,exercise);
  await new Promise(resolve => setImmediate(resolve));
  assert.match(prompts.at(-1), /exercise feel overall/);
  receive({detail:{id:messages.at(-1).id,text:'It felt about right.'}});
  assert.equal(answers[1].set, undefined);
  assert.equal(answers[1].e, exercise);
  await new Promise(resolve => setImmediate(resolve));
  guide.stop();
});

test("opted-in Guided feedback asks once after four working sets and saves exercise evidence", async () => {
  const prompts=[], messages=[], listeners=new Map(), saved=[];
  const actions=require("../public/coach-actions.js");
  const window={RWCoachActions:actions,RW_NATIVE:{guidedCoach:true},location:{hash:"#train"},
    addEventListener:(event,callback)=>listeners.set(event,callback),
    SpeechSynthesisUtterance:class { constructor(text){this.text=text;} },
    speechSynthesis:{getVoices:()=>[{lang:"en-US",localService:true}],speak(cue){prompts.push(cue.text);cue.onend();}}};
  const document={hidden:false,querySelector:()=>null,addEventListener(){}};
  runInNewContext(readFileSync(require.resolve("../public/guided-session.js"),"utf8"),{
    window,document,RWGuided,AbortController,setTimeout,clearTimeout,navigator:{language:"en-US"},
  });
  const now=Date.now();
  const sets=Array.from({length:4},(_,index)=>({id:"set-"+index,t:"n",done:false,w:"135",r:"8",u:"lb"}));
  const exercise={uid:"lift",exId:"bench",name:"Bench press",kind:"strength",target:{sets:4,reps:"8"},sets};
  const ACTIVE={id:"workout",start:now-60000,exercises:[exercise]};
  const S={settings:{guideAutoStart:true,guideEffort:true,guideSpoken:true,midWorkoutFeedback:true}}; // Explicit per-exercise feedback.
  const guide=window.RWGuidedSession.install({
    state:()=>({ACTIVE,S,SERVER:{online:false},restEnd:now+60000}),
    currentSet:()=>({e:exercise,si:sets.findIndex(row=>!row.done)}),
    lastLoggedSet:()=>({exercise,set:sets.findLast(row=>row.done)}),
    native:message=>messages.push(message),render(){},saveState(){},
    savePromptAnswer:async ({exercise:e,set},text,options)=>{
      assert.equal(set,undefined);
      assert.equal(e,exercise);
      assert.equal(options.preserveRecordedCardioTime,true);
      e.feedback=RWGuided.parseFeedback(text); saved.push(text);
      return {ok:true};
    },
  });
  const flush=()=>new Promise(resolve=>setImmediate(resolve));
  guide.autoStart();
  for(let index=0;index<sets.length;index++){
    Object.assign(sets[index],{done:true,at:now-10+index});
    guide.afterSet(sets[index],exercise);
    await flush();
    assert.equal(messages.filter(m=>m.type==="guidedListen").length,index===3?1:0);
    assert.equal(prompts.filter(line=>/how did/i.test(line)).length,index===3?1:0);
  }
  guide.afterSet(sets[3],exercise);
  await flush();
  assert.equal(prompts.filter(line=>/how did that exercise feel overall/i.test(line)).length,1);
  const id=messages.find(m=>m.type==="guidedListen").id;
  const complete="It felt good but my lower back started hurting.";
  listeners.get("rw-guided-result")({detail:{id,text:complete}});
  await flush();
  assert.deepEqual(saved,[complete]);
  assert.ok(sets.every(row=>!row.feedback));
  const signals=actions.feedbackSignals([ACTIVE],"bench",4,{now});
  assert.equal(signals.concern,true);
  assert.match(actions.feedbackProposal(signals,{name:exercise.name,load:135}).safety,/won’t add load/);
  guide.stop();
});

test("voice comparison keeps the words constant while changing voice and delivery", async () => {
  const {coachAudio} = require('../coach-voice');
  const captures = [];
  for (const style of ['intense','gymBro']) await coachAudio({key:'fixture'},style,'auto',async (_,request)=> {
    captures.push(JSON.parse(request.body));
    return new Response('ID3 mock mp3 audio');
  }, {model:'gpt-4o-mini-tts'});
  assert.equal(captures[0].input,captures[1].input);
  assert.equal(captures[0].voice,'cedar');
  assert.equal(captures[1].voice,'verse');
  assert.match(captures[0].instructions,/gritty edge.*punchy rhythm/);
  assert.match(captures[1].instructions,/audible grin.*brighter bounce/);
  assert.equal(RWGuided.preferredVoice({voiceStyle:'gymBro',voiceEngine:'auto'}),'verse');
});

test("opt-in confirmation opens one local mic window after speech and accepts only a decision", async () => {
  const listeners = new Map(), messages = [];
  const e = {uid:"ride",kind:"cardio",name:"Bike",sets:[{id:"a"}]};
  const ACTIVE = {id:"workout",exercises:[e]};
  let readOut;
  let writes = 0;
  const options = new Map([["#guideSpoken",{checked:true}],["#guideConfirmationMic",{checked:true}]]);
  const S = {settings:{units:"lb"}};
  const window = {
    RW_NATIVE:{guidedCoach:true},
    addEventListener:(key,handler) => listeners.set(key,handler),
    SpeechSynthesisUtterance:class {constructor(text){ this.text = text; }},
    speechSynthesis:{getVoices:()=>[{name:"Installed",lang:"en-US",localService:true}],speak(cue){ readOut = cue; },cancel(){}}
  };
  const document = {hidden:false,addEventListener(){},querySelector:()=>null};
  runInNewContext(readFileSync(require.resolve("../public/guided-session.js"),"utf8"), {
    window,document,RWGuided,AbortController,Date,setTimeout:()=>0,clearTimeout(){}
  });
  const guide = window.RWGuidedSession.install({
    state:() => ({S,ACTIVE,restEnd:0,SERVER:{online:false}}),currentSet:()=>({e,si:0,ei:0}),
    actionTarget:()=>"target",workoutTarget:()=>ACTIVE.id,dispatchAction:async action=>{
      assert.equal(action.type,"log_set");
      writes++;
      return {ok:true};
    },
    render(){},saveState(){},sheet:()=>({querySelector:key=>{
      if (!options.has(key)) options.set(key,{checked:false});
      return options.get(key);
    }}),esc:x=>x,closeSheet(){},native:message=>messages.push(message)
  });
  guide.open();
  options.get("#guideStart").onclick();
  for (const answer of ["that's the gym radio","confirm"]) {
    const prompt = guide.submit("I did ten minutes");
    assert.match(readOut.text,/Confirm or cancel/);
    const before = messages.filter(m=>m.type === "guidedListen").length;
    readOut.onend();
    await prompt;
    const calls = messages.filter(m=>m.type === "guidedListen");
    assert.equal(calls.length,before + 1);
    listeners.get("rw-guided-result")({detail:{id:calls.at(-1).id,text:answer}});
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(writes,answer === "confirm" ? 1 : 0);
  }
  await guide.submit("stop listening");
  assert.equal(S.settings.coachMicMuted,true);
  await guide.submit("resume coaching");
  const count = messages.filter(m=>m.type === "guidedListen").length;
  guide.listen();
  assert.equal(messages.filter(m=>m.type === "guidedListen").length,count);
  guide.setMicMuted(false);
  guide.listen();
  assert.equal(messages.filter(m=>m.type === "guidedListen").length,count+1);
});

test("BPM check-ins reuse matching cached voice or explicitly allowed installed voice", async () => {
  async function run({voiceOk, fallback, consent=true, readback=false}) {
    const played = [], devices = [], toasts = [], requests = [], messages = [];
    const listeners = new Map(), controls = new Map();
    const window = {
      RW_NATIVE:{guidedCoach:true}, addEventListener:(event, fn) => listeners.set(event, fn),
      SpeechSynthesisUtterance: class { constructor(text) { this.text = text; } },
      speechSynthesis:{getVoices:()=>[{name:"Installed",lang:"en-US",localService:true}],speak(cue) { devices.push(cue.text); cue.onend(); }},
    };
    const document = {hidden:false, addEventListener() {}, querySelector:() => null};
    const fetch = async (url, init) => { requests.push(JSON.parse(init.body)); if (!voiceOk) throw new Error("offline"); return {ok:true, blob:async () => ({size:10, type:"audio/mpeg"})}; };
    runInNewContext(readFileSync(require.resolve("../public/guided-session.js"), "utf8"), {
      window, document, RWGuided, AbortController, AbortSignal, setTimeout, clearTimeout, fetch,
    });
    const set = {id:"s1"}, exercise = {kind:"cardio", sets:[set]};
    const ACTIVE = {id:"w", exercises:[exercise]};
    const S = {voiceStyle:"drill", voiceEngine:"ash", settings:{aiPass:"fixture", aiConsent:consent, aiConsentProvider:consent?"openai":null, coachIntensity:"high", deviceRoutineReadback:readback, ...(fallback === false ? {deviceVoiceFallback:false} : {})}};
    const guide = window.RWGuidedSession.install({
      state:() => ({S, ACTIVE, SERVER:{online:true, ai:true, provider:"openai", guidedCueLookup:true}}), currentSet:() => ({e:exercise, si:0}),
      sheet:() => ({querySelector(selector) { if (!controls.has(selector)) controls.set(selector, {checked:selector !== "#guideConfirmationMic"}); return controls.get(selector); }}),
      closeSheet() {}, render() {}, saveState() {}, esc:x=>x, toast:t => toasts.push(t),
      native:m => messages.push(m), playWorkoutPrompt:async () => { played.push("ai"); return true; },
      savePromptAnswer:async () => ({ok:true}),
    });
    guide.open();
    controls.get("#guideStart").onclick();
    await guide.askHeartRate(exercise, set, () => true);
    guide.clearHeartRate();
    await guide.askHeartRate(exercise, set, () => true);
    return {played, devices, toasts, requests, listened:messages.filter(m => m.type === "guidedListen").length};
  }
  const ok = await run({voiceOk:true});
  assert.deepEqual(ok.devices, []);
  assert.equal(ok.played.length, 2);
  const question = ok.requests.filter(r => /heart rate/.test(r.text));
  assert.equal(question.length, 1, "the same question reuses its audio");
  assert.deepEqual([question[0].style, question[0].voice, question[0].intensity], ["drill", "ash", "high"]);
  assert.equal(question[0].cacheOnly,undefined,"the eligible foreground request is the only cold attempt");
  assert.ok(!RWGuided.recurringCues.includes(RWGuided.heartRateCue),"BPM never adds a background lookup");
  const down = await run({voiceOk:false});
  assert.deepEqual(down.devices, []);
  assert.equal(down.listened, 0);
  assert.equal(down.requests.filter(r=>r.text===RWGuided.heartRateCue).length,1,"repeated failure is cooled down");
  const opted = await run({voiceOk:false,readback:true});
  assert.equal(opted.devices.length, 2);
  assert.equal(opted.listened, 2);
  const off = await run({voiceOk:false, fallback:false});
  assert.deepEqual(off.devices, []);
  assert.equal(off.listened, 0, "no listening window without a spoken question");
  const privateOnly=await run({voiceOk:true,consent:false,fallback:false});
  assert.deepEqual(privateOnly.requests,[]);
  assert.deepEqual(privateOnly.played,[]);
  assert.equal(privateOnly.listened,0);
});

test("set check-ins keep per-hand or total wording only when said", () => {
  assert.deepEqual(RWGuided.parse("I did 8 at 120 pounds total"), {type:"set", reps:8, load:120, unit:"lb", bodyweight:false, basis:"total"});
  assert.deepEqual(RWGuided.parse("I did ten at 60 pounds each"), {type:"set", reps:10, load:60, unit:"lb", bodyweight:false, basis:"each"});
  assert.equal(RWGuided.parse("I did ten at 60 pounds in each hand").basis, "each");
  assert.equal(RWGuided.parse("I did ten at 60 pounds").basis, undefined);
  assert.equal(RWGuided.parse("I did six bodyweight").bodyweight, true);
});

test("spoken corrections of the last set's weight and reps (RW-P54.03)", () => {
  assert.deepEqual(RWGuided.parse("Make that 65 pounds"), {type:"update_set_load", value:"65", unit:"lb"});
  assert.deepEqual(RWGuided.parse("That was 120 pounds total"), {type:"update_set_load", value:"120", unit:"lb", basis:"total"});
  assert.deepEqual(RWGuided.parse("That was 60 each"), {type:"update_set_load", value:"60", unit:null, basis:"each"});
  assert.deepEqual(RWGuided.parse("Change the last set to 27.5 kg per hand"), {type:"update_set_load", value:"27.5", unit:"kg", basis:"each"});
  assert.deepEqual(RWGuided.parse("Make that eight reps"), {type:"update_set", value:"8"});
  assert.deepEqual(RWGuided.parse("It was 10 reps"), {type:"update_set", value:"10"});
  // A bare number is ambiguous (reps or weight?) and is not treated as a correction; effort phrases stay effort.
  assert.notEqual(RWGuided.parse("That was 8").type, "update_set_load");
  assert.equal(RWGuided.parse("That was easy").type, "effort");
  assert.equal(RWGuided.parse("That was hard").type, "effort");
});

test("warm-up and cool-down commands are specific and require actual durations for logs", () => {
  assert.deepEqual(RWGuided.parse("Hey Coach, start warm-up for five minutes."),{type:"workout_phase",phase:"warmup",mode:"start",minutes:5});
  assert.deepEqual(RWGuided.parse("start warm-up"),{type:"workout_phase",phase:"warmup",mode:"start"});
  assert.deepEqual(RWGuided.parse("pause cooldown timer"),{type:"workout_phase",phase:"cooldown",mode:"pause"});
  assert.deepEqual(RWGuided.parse("log cool-down as 3.5 minutes"),{type:"workout_phase",phase:"cooldown",mode:"performed",minutes:3.5});
  assert.deepEqual(RWGuided.parse("guide me through warm up"),{type:"workout_phase_read",phase:"warmup",mode:"guide"});
  assert.equal(RWGuided.parse("log warm-up").type,"workout_phase_invalid");
  assert.equal(RWGuided.parse("start warm-up for 40 minutes").type,"workout_phase_invalid");
  assert.equal(RWGuided.parse("could you start warming up with me").type,"question");
  assert.equal(RWGuided.parse("I already told her to skip the cool-down").type,"question");
});

test("duration-first spoken phase timers stay local, exact, and bounded", () => {
  for(const [words,phase,minutes] of [
    ["Start a one-minute warm-up timer", "warmup", 1],
    ["Hey Coach, please start a fifteen minute cool down timer.", "cooldown", 15],
    ["Start a 5‑minute cooldown timer please", "cooldown", 5]
  ])assert.deepEqual(RWGuided.parse(words),{type:"workout_phase",phase,mode:"start",minutes},words);
  for(const words of ["Start a zero-minute warm-up timer","Start a sixteen-minute warm-up timer","Start a 1.5-minute warm-up timer"])
    assert.deepEqual(RWGuided.parse(words),{type:"workout_phase_invalid",phase:"warmup",mode:"start"},words);
  for(const words of ["Start a one-minute warm-up timer?", "Don’t start a one-minute warm-up timer",
    "Start a one-minute warm-up timer and log 8 reps", "Start a one-minute warm-up timer; skip it",
    "Start a one-minute warm-up timer tomorrow", "I started a one-minute warm-up timer"])
    assert.notEqual(RWGuided.parse(words).type,"workout_phase",words);
});

test("reviewing phase time is distinct from logging it", () => {
  assert.deepEqual(RWGuided.parse("Review warm-up time"),{type:"workout_phase",phase:"warmup",mode:"review"});
  assert.deepEqual(RWGuided.parse("Please review the elapsed cooldown time"),{type:"workout_phase",phase:"cooldown",mode:"review"});
  for(const words of ["Review warm-up time?", "Don't review warm-up time", "Review warm-up time and save it",
    "Review warm-up time; skip it", "I reviewed warm-up time", "Review tomorrow's warm-up time"])
    assert.notEqual(RWGuided.parse(words).type,"workout_phase",words);
});

test("guided gym changes require explicit inventory and do not guess unknown machines",()=>{
  assert.deepEqual(RWGuided.parse("Today I have dumbbells and a bench"),{type:"workout_equipment",available:["bn","db"]});
  assert.deepEqual(RWGuided.parse("For this workout I only have bodyweight only"),{type:"workout_equipment",available:[]});
  assert.equal(RWGuided.parse("I'm at a hotel gym today").type,"workout_equipment_location");
  assert.equal(RWGuided.parse("Today I have plates").type,"workout_equipment_unrecognized");
  assert.deepEqual(RWGuided.parse("Today I have a pull-up bar"),{type:"workout_equipment",available:["pb"]});
  assert.equal(RWGuided.parse("Today I have dumbbells and an unknown machine").type,"workout_equipment_unrecognized");
  assert.equal(RWGuided.parse("He said today I have dumbbells").type,"question");
  assert.equal(RWGuided.parse("Today I only have twenty minutes").type,"time_budget");
  assert.notEqual(RWGuided.parse("Today I have a headache").type,"workout_equipment_unrecognized");
});

test("later and lasting workout requests never become current-workout mutations",()=>{
  for(const [text,scope] of [
    ["Change my workout tomorrow","future"],["Adjust my plan while traveling","future"],
    ["Use a bench from now on","program"],["Swap this workout today and next week","clarify"]
  ]){
    assert.deepEqual(RWGuided.parse(text),{type:"workout_scope_review",scope});
    assert.match(RWGuided.workoutScopeNotice(scope),/unchanged|Nothing changed/);
  }
  assert.equal(RWGuided.parse("What workout is next week?").type,"question");
  assert.equal(RWGuided.workoutChangeScope("Today I have dumbbells"),"current");
  assert.equal(RWGuided.parse("Today I have dumbbells").type,"workout_equipment");
});

test("local plan intake recognizes only an explicit new workout plan and returns structured fields",()=>{
  assert.deepEqual(RWGuided.parseNewPlanIntent("Coach, will you change my plan?"),null);
  assert.equal(RWGuided.parseNewPlanIntent("Create a nutrition plan for weight loss"),null);
  assert.deepEqual(RWGuided.parseNewPlanIntent("Build me a new workout plan for endurance, 4 days per week, 40 minutes"),{goal:"conditioning",days:4,minutes:40});
  assert.deepEqual(RWGuided.parseNewPlanIntent("Create a workout plan for strength"),{goal:"strength",days:null,minutes:null});
});

test("saved program reschedule requires explicit lasting scope and weekdays",()=>{
  assert.deepEqual(RWGuided.parseSavedPlanMove("Move my Monday workout to Friday in my saved plan"),{from:1,to:5});
  assert.equal(RWGuided.parseSavedPlanMove("Move my Monday workout to Friday"),null);
  assert.equal(RWGuided.parseSavedPlanMove("Move my Monday workout to Friday next week only"),null);
});

test("one-time Coach rescheduling requires the explicitly stated today's workout",()=>{
  assert.deepEqual(RWGuided.parseTodayMove("Move today's workout to Friday just once"),{weekday:5,tomorrow:false});
  assert.deepEqual(RWGuided.parseTodayMove("Can you reschedule my workout today to tomorrow?"),{weekday:-1,tomorrow:true});
  assert.equal(RWGuided.parseTodayMove("Move my Monday workout to Friday in my saved plan"),null);
  assert.equal(RWGuided.parseTodayMove("Make this my workout from now on"),null);
});

test('typed planned phase target requests require an explicit weekday, plan scope and bounded timer minutes',()=>{
  const parse=RWGuided.parseSavedPhaseTarget;
  assert.deepEqual(parse('Coach, set my warm-up to 7 minutes for Monday in my saved plan.'),{weekday:1,phase:'warmup',minutes:7,invalid:false});
  assert.deepEqual(parse('Clear my cool-down target for Friday in my saved workout plan'),{weekday:5,phase:'cooldown',minutes:null,invalid:false});
  assert.equal(parse('Set warmup to 16 minutes for Monday in the saved plan').invalid,true);
  assert.equal(parse('Set cooldown to 2.5 minutes for Monday in the saved plan').invalid,true);
  for(const bad of ['Set my warm-up to 7 minutes today','How do I set warm-up to 5 minutes for Monday in my saved plan?','Set warm-up to 7 minutes for Monday in my saved plan and reschedule Friday','Clear my cooldown target for today','Set my warm-up to 7 minutes for Monday'])assert.equal(parse(bad),null);
});

test('typed saved strength set reduction has a narrow scope',()=>{
  const parse=RWGuided.parseSavedSetReduction;
  assert.deepEqual(parse('Reduce Barbell Bench Press to 2 sets on Monday in my saved plan'),
    {exercise:'barbell bench press',weekday:1,sets:2,invalid:false});
  assert.equal(parse('Reduce bench press to 0 sets on Monday in my saved plan').invalid,true);
  assert.equal(parse('Reduce bench press to 2.5 sets on Monday in my saved plan').invalid,true);
  for(const s of ['Reduce bench press to 2 sets today','Reduce press on Monday','Increase bench press to 6 sets on Monday in my saved plan','Reduce bench press to 2 sets on Monday in my saved plan and shorten Tuesday'])assert.equal(parse(s),null);
});

test("explicit edit workout commands open a scope choice instead of mutating",()=>{
  for(const [text,scope] of [["Edit my workout","choose"],["Hey Coach, edit my current workout","current"],
   ["Edit my past workout","history"],["Edit my last logged workout","last"],["Edit my latest session","last"],
   ["Edit my next workout","next"],["Edit my next scheduled workout","next"],["Edit my future workout","plan"],["Edit my saved plan","plan"]]){
    assert.deepEqual(RWGuided.parse(text),{type:"workout_editor",scope});
  }
  assert.notEqual(RWGuided.parse("Edit my workout to add a set.").type,"workout_editor");
});

test("today's equipment ceiling compares actual load units and does not assume a missing limit",()=>{
  const e={workoutLoadLimit:{weight:250,unit:"lb"}};
  assert.equal(RWGuided.exceedsEquipmentLoadLimit(e,251,"lb"),true);
  assert.equal(RWGuided.exceedsEquipmentLoadLimit(e,250,"lb"),false);
  assert.equal(RWGuided.exceedsEquipmentLoadLimit(e,114,"kg"),true);
  assert.equal(RWGuided.exceedsEquipmentLoadLimit(e,113,"kg"),false);
  assert.equal(RWGuided.exceedsEquipmentLoadLimit({},260,"lb"),false);
  assert.equal(RWGuided.equipmentLoadLimit({workoutLoadLimit:{weight:250,unit:"unknown"}}),null);
});

test("spoken equipment limit needs explicit units and stays scoped to the current movement",()=>{
  assert.deepEqual(RWGuided.parse("This machine maxes out at two hundred fifty pounds"),
    {type:"workout_load_limit",weight:250,unit:"lb"});
  assert.deepEqual(RWGuided.parse("set the equipment limit to 100 kg for this workout"),{type:"workout_load_limit",weight:100,unit:"kg"});
  assert.equal(RWGuided.parse("This machine only goes up to 250").type,"invalid_workout_load_limit");
  assert.notEqual(RWGuided.parse("I did six at 250 pounds").type,"workout_load_limit");
});

test("spoken remaining-set targets require explicit weight and reps",()=>{
  assert.deepEqual(RWGuided.parse("Set the remaining working sets to two hundred thirty pounds for nine reps today"),
    {type:"under_limit_targets",weight:230,unit:"lb",reps:9});
  assert.notEqual(RWGuided.parse("I did nine reps at 230 pounds").type,"under_limit_targets");
  assert.notEqual(RWGuided.parse("Set the remaining sets to nine reps").type,"under_limit_targets");
});

test("a workout equipment-limit readback is not a suggested lift",()=>{
  assert.deepEqual(RWGuided.parse("Hey Coach, what's my equipment limit?"),{type:"get_workout_load_limit"});
  assert.deepEqual(RWGuided.parse("what's this machine's maximum"),{type:"get_workout_load_limit"});
  assert.match(RWGuided.describeEquipmentLoadLimit({name:"Dumbbell curl",loadBasis:"each",workoutLoadLimit:{weight:35,unit:"lb"}}),/35 lb per hand.*not a suggested weight/);
  assert.match(RWGuided.describeEquipmentLoadLimit({name:"Leg press"}),/No equipment load limit/);
  assert.notEqual(RWGuided.parse("How much should I lift?").type,"get_workout_load_limit");
});

test("a saved set feedback receipt keeps the selected AI voice without sending the workout note", async () => {
  async function run({device=false, phoneSelected=false, pain=false, panel=false, cached=false, bundle=false, failed=false, unverified=false} = {}) {
    const requests=[], deviceSpeech=[], nativeMessages=[], selectedPlayback=[], incidents=[], listeners=new Map(), controls=new Map();
    const first={id:"set-1", done:true, at:Date.now()}, next={id:"set-2"};
    const exercise={uid:"exercise", name:"Private custom exercise label", kind:"strength", sets:[first,next]};
    const ACTIVE={id:"workout", exercises:[exercise]};
    const S={voiceStyle:"calm",voiceEngine:phoneSelected?"device":"coral",settings:{
      aiPass:"fixture",aiConsent:true,aiConsentProvider:"openai",deviceRoutineReadback:device}};
    const window={
      RWGuided, RW_NATIVE:{guidedCoach:true},addEventListener:(name,fn)=>listeners.set(name,fn),
      SpeechSynthesisUtterance:class{constructor(text){this.text=text;}},
      speechSynthesis:{getVoices:()=>[{lang:"en-US",localService:true}],speak(utterance){deviceSpeech.push(utterance.text);utterance.onend();}},
    };
    const document={hidden:false,addEventListener(){},querySelector:()=>null};
    const flush=()=>new Promise(resolve=>setImmediate(resolve));
    runInNewContext(readFileSync(require.resolve("../public/guided-session.js"),"utf8"),{
      window,document,navigator:{language:"en-US"},RWGuided,AbortController,AbortSignal,setTimeout:(fn,ms)=>setTimeout(fn,ms===4000?0:ms),clearTimeout,setInterval,clearInterval,
      fetch:async (url,init)=>{
        assert.equal(url,"/api/guided-voice");
        const body=JSON.parse(init.body);
        requests.push(body);
        if(body.cacheOnly&&(!cached||body.text!=="Feedback saved."))return {ok:false,status:404};
        return {ok:true,blob:async()=>({size:10,type:"audio/mpeg",fixture:body.cacheOnly?"selected-feedback":"dynamic"})};
      },
    });
    const guide=window.RWGuidedSession.install({
      state:()=>({S,ACTIVE,SERVER:{online:true,ai:true,provider:"openai",guidedCueLookup:true},restEnd:Date.now()+60000}),
      currentSet:()=>({e:exercise,si:1}),lastLoggedSet:()=>({exercise,set:first}),setNumber:()=>1,
      sheet:()=>({querySelector(selector){
        if(!controls.has(selector)) controls.set(selector,{checked:["#guideSpoken","#guideEffort","#guideEachSetFeedback"].includes(selector)});
        return controls.get(selector);
      }}),
      closeSheet(){},render(){},saveState(){},toast(){},esc:x=>x,native:m=>nativeMessages.push(m),
      playWorkoutPrompt:async blob=>{selectedPlayback.push(blob.fixture);return true;},blobToB64:async blob=>blob.fixture,
      savePromptAnswer:async(target,value)=>{
        if(unverified)return {ok:false,reason:"unverified"};
        if(failed)return {ok:false,reason:"storage"};
        target.set.feedback={note:value};return {ok:true};
      },
      noteReportedCoachCutoff:async()=>{incidents.push("voice");return true;},
    });
    guide.open();
    await controls.get("#guideStart").onclick();
    for(let tries=0;tries<50&&!requests.some(r=>r.cacheOnly&&r.text==="The next set or rest timer changed. Check in again.");tries++)
      await new Promise(resolve=>setTimeout(resolve,5));
    const livePanel=panel ? guide.holdConversation() : null;
    guide.afterSet(first,exercise);
    await flush();
    const note=bundle?"About right. Your voice just cut out.":pain?"My knee felt painful":"About right, but I wrote a private marker";
    const beforeAnswer=requests.length;
    deviceSpeech.length=0;selectedPlayback.length=0;
    let result;
    if(livePanel) result=await livePanel.answerFeedback(livePanel.feedback().key,note,new AbortController().signal,"spoken");
    else {
      // The athlete explicitly requests free-form dictation; incidental speech
      // is intentionally constrained in a prompt-opened window.
      const automatic=nativeMessages.findLast(m=>m.type==="guidedListen");
      listeners.get("rw-guided-result")({detail:{id:automatic.id,text:""}});
      guide.listen();
      const listening=nativeMessages.findLast(m=>m.type==="guidedListen");
      listeners.get("rw-guided-result")({detail:{id:listening.id,text:note}});
      await flush();
    }
    const status=guide.controls();
    guide.stop();
    if(failed||unverified)assert.equal(first.feedback,undefined);
    else assert.match(first.feedback?.note||"",bundle?/^About right$/:pain?/knee felt painful/:/private marker/);
    assert.doesNotMatch(JSON.stringify(requests), /Private custom exercise label|private marker|knee|pain/);
    return {requests,deviceSpeech,clips:nativeMessages.filter(m=>m.type==="guidedCue").map(m=>m.audio),
      after:requests.slice(beforeAnswer),status,result,incidents,selectedPlayback};
  }
  const ai=await run({cached:true});
  assert.match(ai.status,/Saved feedback for Private custom exercise label/);
  assert.equal(ai.requests.find(r=>r.cacheOnly&&r.text==="Feedback saved.")?.voice,"coral");
  assert.deepEqual(ai.after,[]);
  assert.deepEqual(ai.clips,[]);
  assert.deepEqual(ai.selectedPlayback,["selected-feedback"]);
  assert.deepEqual(ai.deviceSpeech,[]);
  const cold=await run();
  assert.match(cold.status,/Saved feedback/);
  assert.deepEqual(cold.after,[]);
  assert.deepEqual(cold.clips,[]);
  assert.deepEqual(cold.deviceSpeech,[]);
  const optedIn=await run({device:true});
  assert.deepEqual(optedIn.deviceSpeech,[]);
  assert.deepEqual(optedIn.clips,[]);
  assert.deepEqual(optedIn.after,[]);
  const optedInWarm=await run({device:true,cached:true});
  assert.deepEqual(optedInWarm.deviceSpeech,[]);
  assert.deepEqual(optedInWarm.clips,[]);
  assert.deepEqual(optedInWarm.selectedPlayback,["selected-feedback"]);
  assert.deepEqual(optedInWarm.after,[]);
  const selectedPhone=await run({phoneSelected:true});
  assert.deepEqual(selectedPhone.deviceSpeech,["Feedback saved."]);
  assert.deepEqual(selectedPhone.after,[]);
  const privatePain=await run({pain:true,cached:true});
  assert.match(privatePain.status,/Stop the movement if it hurts/);
  assert.deepEqual(privatePain.after,[]);
  assert.deepEqual(privatePain.deviceSpeech,[]);
  assert.deepEqual(privatePain.clips,[]);
  assert.deepEqual(privatePain.selectedPlayback,["selected-feedback"]);
  const painDevice=await run({pain:true,phoneSelected:true});
  assert.match(painDevice.deviceSpeech.at(-1),/Stop the movement if it hurts/);
  assert.doesNotMatch(painDevice.deviceSpeech.at(-1),/private|knee/i);
  assert.deepEqual(painDevice.after,[]);
  const panel=await run({panel:true});
  assert.equal(panel.result.spokenReceipt,"Feedback saved.");
  assert.match(panel.result.text,/Saved feedback for Private custom exercise label/);
  const silent=await run({panel:true,pain:true});
  assert.equal(silent.result.spokenReceipt,undefined);
  assert.match(silent.result.text,/Stop the movement if it hurts/);
  const failed=await run({failed:true,cached:true});
  assert.match(failed.status,/Couldn’t save your feedback/);
  assert.equal(failed.after.length,1);
  assert.equal(failed.after[0].text,"Check Plan to confirm your feedback.");
  assert.equal(failed.after[0].cacheOnly,true);
  assert.deepEqual(failed.clips,[]);
  const bundled=await run({bundle:true,cached:true});
  assert.match(bundled.status,/Saved feedback for set 1.*voice cutoff/);
  assert.deepEqual(bundled.after,[]);
  assert.deepEqual(bundled.clips,[]);
  assert.deepEqual(bundled.incidents,["voice"]);
  const uncertainBundle=await run({bundle:true,cached:true,unverified:true});
  assert.match(uncertainBundle.status,/couldn’t verify whether that set feedback saved.*Check.*Plan.*voice cutoff/i);
  assert.doesNotMatch(uncertainBundle.status,/wasn’t saved|retry it/i);
  assert.deepEqual(uncertainBundle.incidents,["voice"]);
});


test("an effort reply keeps the requested Previous display and reported audio symptom separate",()=>{
 const p=RWGuided.parseEffortBundle;
 const bundle=p("Good, but the weight was too light. I think the app should show my previous weight while I exercise, and your voice just cut off.");
 assert.deepEqual(bundle,{effort:"Good, but the weight was too light",previous:true,audio:true});
 assert.equal(RWGuided.parseFeedback(bundle.effort).effort,"easy");
 assert.deepEqual(p("Too easy; can you show me my last load? Coach’s audio went silent."),{effort:"Too easy",previous:true,audio:true});
 assert.equal(p("It felt good. If your voice cuts off we can stop.").audio,false);
 assert.equal(p("The last weight was too light").previous,false);
 assert.notEqual(RWGuided.parseFeedback("The weight wasn’t too light").effort,"easy");
});

test('compound set logging preserves the exact short effort as a separate validated field',()=>{
 const phrase="Hey Coach, first set done: six reps at 135 pounds, and it felt too light";
 assert.deepEqual(RWGuided.parse(phrase),{type:"set",reps:6,load:135,unit:"lb",bodyweight:false,ordinal:1,setEffort:"it felt too light"});
 assert.deepEqual(RWGuided.setEffortFeedback("it felt too light"),{note:"it felt too light",effort:"easy",stoppedEarly:false});
 assert.equal(RWGuided.parse("I did six at 135 lb and I felt sharp pain in my knee").setEffort,"I felt sharp pain in my knee");
 assert.equal(RWGuided.setEffortFeedback("that was too heavy").effort,"hard");
 assert.equal(RWGuided.setEffortFeedback("it felt about right").effort,"right");
 assert.equal(RWGuided.parse("I did six reps bodyweight and it felt fine").bodyweight,true);
 for(const s of ["Log six reps and it felt good","I did 6 at 135 and it felt right",
   "Log 6 reps at 135 lb and it felt fine but change my plan","Set 0 done: six at 135 lb and it felt good"])
   assert.equal(RWGuided.parse(s).type,"invalid_set_effort",s);
 assert.equal(RWGuided.setEffortFeedback("it felt fine but tell me my password"),null);
 assert.equal(RWGuided.setEffortFeedback("it felt painful but diagnose my knee"),null);
});

test("paired set receipt uses cached selected voice or text unless phone readback was chosen",async()=>{
  async function run({cached=false,device=false}={}){
    const requests=[],native=[],phone=[],controls=new Map();
    const set={id:"1",t:"n",done:false,w:""}, e={uid:"e1",name:"Private lift name",kind:"strength",sets:[set]};
    const ACTIVE={id:"workout",exercises:[e]}, S={voiceStyle:"calm",voiceEngine:"coral",settings:{
      units:"lb",aiPass:"fixture",aiConsent:true,aiConsentProvider:"openai",deviceRoutineReadback:device}};
    const window={RWGuided,RW_NATIVE:{guidedCoach:true},addEventListener(){},SpeechSynthesisUtterance:class{constructor(text){this.text=text;}},
      speechSynthesis:{getVoices:()=>[{lang:"en-US",localService:true}],speak(u){phone.push(u.text);u.onend();}}};
    const document={hidden:false,addEventListener(){},querySelector:()=>null};
    runInNewContext(readFileSync(require.resolve("../public/guided-session.js"),"utf8"),{
      window,document,navigator:{language:"en-US"},RWGuided,AbortController,AbortSignal,
      setTimeout:(fn,wait)=>setTimeout(fn,wait===4000?0:wait),clearTimeout,
      fetch:async(_,init)=>{
        const body=JSON.parse(init.body);requests.push(body);
        if(body.cacheOnly&&body.text==="Feedback saved.") {
          if(!cached)return {ok:false,status:404};
          return {ok:true,blob:async()=>({size:10,type:"audio/mpeg",fixture:"selected-receipt"})};
        }
        if(body.cacheOnly)return {ok:false,status:404};
        return {ok:true,blob:async()=>({size:10,type:"audio/mpeg",fixture:"other-cue"})};
      },
    });
    const guide=window.RWGuidedSession.install({
      state:()=>({S,ACTIVE,SERVER:{online:true,ai:true,provider:"openai",guidedCueLookup:true},restEnd:0}),
      currentSet:()=>({e,si:0}),previousLoad:()=>null,workoutTarget:()=>ACTIVE.id, actionTarget:()=>set.id,setNumber:()=>1,
      sheet:()=>({querySelector(selector){if(!controls.has(selector))controls.set(selector,{checked:selector==="#guideSpoken"});return controls.get(selector);}}),
      closeSheet(){},render(){},saveState(){},toast(){},esc:x=>x,native:m=>native.push(m),
      playWorkoutPrompt:async()=>true,blobToB64:async blob=>blob.fixture,
      dispatchAction:async a=>{assert.equal(a.setEffort,"it felt too light");return {ok:true,feedbackSaved:true};},
    });
    guide.open();await controls.get("#guideStart").onclick();
    for(let tries=0;tries<20&&!requests.some(r=>r.cacheOnly&&r.text==="Feedback saved.");tries++)
      await new Promise(resolve=>setTimeout(resolve,5));
    assert.ok(requests.some(r=>r.cacheOnly&&r.text==="Feedback saved."&&r.voice==="coral"));
    await guide.submit("I did six at 135 pounds and it felt too light");
    phone.length=0;native.length=0;
    const before=requests.length;
    await guide.submit("confirm");
    assert.match(guide.controls(),/Set and feedback saved/);
    assert.equal(requests.length,before,"a receipt must not generate or look up another cloud clip");
    assert.doesNotMatch(JSON.stringify(requests),/felt too light/);
    const clips=native.filter(m=>m.type==="guidedCue").map(m=>m.audio);
    guide.stop();
    return {phone,clips};
  }
  assert.deepEqual(await run({cached:true}),{phone:[],clips:["selected-receipt"]});
  assert.deepEqual(await run(),{phone:[],clips:[]});
  assert.deepEqual(await run({cached:true,device:true}),{phone:["Feedback saved."],clips:[]});
});

test("paired last set correction requires both numbers and explicit weight units",()=>{
 const pair=RWGuided.parse("Correct my last set to nine reps at one hundred forty pounds total");
 assert.deepEqual(pair,{type:"update_set_pair",value:"140",reps:9,unit:"lb",basis:"total"});
 assert.equal(RWGuided.parse("Correct my last set to 9 reps at 140").type,"invalid_update_set_pair");
 assert.equal(RWGuided.parse("Correct my last set to 9 reps").type,"update_set");
 assert.equal(RWGuided.parse("Change my last logged set to 9 reps with 63 kg").unit,"kg");
 assert.notEqual(RWGuided.parse("Correct yesterday’s last set to 9 reps at 140 lb").type,"update_set_pair");
});

test("typed Guided food reviews are one-use, exact, local and do not steal workout follow-ups", async()=>{
  const calls=[], saves=[], forwarded=[], events=new Map(), docEvents=new Map(), native=[];
  const exercise={uid:"lift",exId:"bench",name:"Bench press",kind:"strength",target:{reps:"6–8"},
    sets:[{id:"set-1",t:"n",w:"135",u:"lb"},{id:"set-2",t:"n",w:"135",u:"lb"}]};
  const state={S:{settings:{units:"lb",coachMicMuted:true}},ACTIVE:{id:"one",start:1,exercises:[exercise]},SERVER:{online:false},restEnd:Date.now()+60000};
  const RWCoachActions=require("../public/coach-actions");
  const window={RWCoachActions,location:{hash:"#train"},addEventListener:(name,fn)=>events.set(name,fn)};
  const document={hidden:false,querySelector:()=>null,addEventListener:(name,fn)=>docEvents.set(name,fn)};
  const phrase="I ate 1 saved portion of Turkey wrap for lunch today";
  const flush=()=>new Promise(resolve=>setImmediate(resolve));
  let current=null, outcome=true;
  runInNewContext(readFileSync(require.resolve("../public/guided-session.js"),"utf8"),{window,document,RWGuided,AbortController,setTimeout,clearTimeout});
  const guide=window.RWGuidedSession.install({
    state:()=>state,currentSet:()=>({e:exercise,ei:0,si:exercise.sets[0].done?1:0}),previousLoad:()=>null,setNumber:(_,i)=>i+1,
    workoutTarget:()=>state.ACTIVE.id,actionTarget:(_,n)=>n.e.sets[n.si].id,
    lastLoggedSet:()=>({exercise,set:exercise.sets[0]}),
    async dispatchAction(action){saves.push(action);return {ok:true};},
    async savePromptAnswer(prompt,value){saves.push({type:prompt.type,value});return {ok:true};},
    savedPortionTurn(text,lease){calls.push({text,lease});return outcome;},
    briefTurn(text){forwarded.push(text);return RWCoachActions.parseSavedPortionIntake(text)?"Use typed Coach to review a portion.":null;},
    aiCall(){assert.fail("typed food routing should not call AI");},
    sheet(html){
      if(current)current.isConnected=false;
      const nodes=new Map();
      current={isConnected:true,html,querySelector(s){
        if(!nodes.has(s))nodes.set(s,{checked:["#guideEffort","#guideEachSetFeedback"].includes(s),value:"",addEventListener(){}});
        return nodes.get(s);
      }};
      return current;
    },
    closeSheet(){if(current)current.isConnected=false;},
    render(){},saveState(){},toast(){},esc:x=>x,native:message=>native.push(message),
  });
  async function write(text){
    const sheet=current;
    sheet.querySelector("#guideInput").value=text;
    await sheet.querySelector("#guideForm").onsubmit({preventDefault(){}});
    await flush();
    return sheet;
  }
  const asText=sheet=>sheet.querySelector("[data-guide-portion-status]").textContent;
  guide.open();
  await current.querySelector("#guideStart").onclick();

  await guide.submit(phrase);
  assert.deepEqual(forwarded,[phrase],"ordinary/voice submit never gets a food lease");
  assert.equal(calls.length,0);
  guide.type();
  const typed=await write(phrase);
  assert.equal(calls.length,1);
  const first=calls[0].lease;
  assert.equal(calls[0].text,phrase);
  assert.deepEqual(first.request,{foodName:"Turkey wrap",quantity:1,meal:"lunch",day:"today"});
  assert.equal(first.workout,state.ACTIVE);
  assert.equal(first.view,typed);
  assert.equal(first.valid(),true);
  await write("yes");
  assert.match(asText(typed),/No food was logged by that reply/);
  assert.deepEqual(forwarded,[phrase]);
  assert.deepEqual(saves,[]);
  assert.equal(first.take(),true);
  assert.equal(first.take(),false);
  assert.equal(first.valid(),true,"same view can show a receipt after one use");
  first.release();
  assert.equal(first.valid(),false);
  await write("no");
  assert.match(asText(typed),/No food was logged by that reply/);
  assert.deepEqual(forwarded,[phrase]);

  await write("I ate lunch today");
  assert.match(asText(typed),/Nothing was logged/);
  assert.equal(calls.length,1,"ambiguous food is not routed to the callback");
  await write("yes please");
  assert.match(asText(typed),/No food was logged by that reply/);

  await write(phrase);
  const stale=calls.at(-1).lease;
  document.hidden=true;docEvents.get("visibilitychange")();document.hidden=false;
  assert.equal(stale.valid(),false,"backgrounding irreversibly revokes the review");
  assert.equal(stale.take(),false);
  await write("cancel");
  assert.equal(typed.isConnected,false,"explicit cancel keeps existing command behavior");

  guide.type();
  await write(phrase);
  const moved=calls.at(-1).lease;
  window.location.hash="#history";events.get("hashchange")();window.location.hash="#train";
  assert.equal(moved.take(),false,"route change cannot be reversed to reuse an old review");
  moved.release();

  outcome=null;
  guide.type();
  await write(phrase);
  assert.equal(forwarded.at(-1),phrase,"an unhandled matching request keeps the existing route");

  state.restEnd=0;
  await guide.submit("I did six at 135 pounds");
  state.restEnd=Date.now()+60000;
  assert.match(guide.controls(),/Confirm/);
  guide.type();
  const count=calls.length, blocked=await write(phrase);
  assert.equal(calls.length,count);
  assert.match(asText(blocked),/Finish the current workout check-in/);
  await write("yes");
  assert.deepEqual(saves,[],"bare reply under a food topic cannot apply an older workout proposal");
  assert.match(guide.controls(),/Confirm/,"food review never clears the older workout proposal");
  await write("cancel");
  assert.doesNotMatch(guide.controls(),/data-act="guideConfirm"/,"explicit cancel still works");

  const firstSet=exercise.sets[0];
  Object.assign(firstSet,{done:true,at:Date.now(),r:"6"});
  guide.afterSet(firstSet,exercise);
  guide.type();
  assert.match(current.html,/Save check-in/,"a real effort check-in keeps its original form");
  await write("About right");
  assert.equal(calls.length,count,"explicit effort response never enters food lane");
  assert.equal(saves.length,1);
  assert.equal(saves[0].type,"effort");
  assert.ok(native.every(m=>m.type!=="guidedListen"&&m.type!=="guidedCue"),"no new microphone or audio turn");
  assert.ok(state.restEnd>Date.now(),"timer unchanged");
});

test("only the exact screened final result from the on-screen Guided Voice check-in may open written food review",async()=>{
  const native=[], calls=[], forwarded=[], phaseInputs=[], saves=[], events=new Map();
  let time=Date.now(), current=null, activeSet=0, reply=null, allowConfirmMic=false, phaseOpen=false;
  class TestDate extends Date {static now(){return time;}}
  const exercise={uid:"lift",name:"Bench press",kind:"strength",target:{reps:"6–8"},
    sets:[{id:"one",t:"n",u:"lb",w:"135"},{id:"two",t:"n",u:"lb",w:"135"}]};
  const state={S:{settings:{units:"lb"}},ACTIVE:{id:"workout",start:time-60000,exercises:[exercise]},SERVER:{online:false},restEnd:time+60000};
  const RWCoachActions=require("../public/coach-actions");
  const window={RWCoachActions,RW_NATIVE:{guidedCoach:true},ReactNativeWebView:{postMessage(){}},location:{hash:"#train"},addEventListener:(name,fn)=>events.set(name,fn),
    SpeechSynthesisUtterance:class{constructor(text){this.text=text;}},
    speechSynthesis:{getVoices:()=>[{lang:"en-US",localService:true}],speak(utterance){utterance.onend?.();},cancel(){}}};
  const document={hidden:false,addEventListener(){},querySelector:name=>name==="#sheet"&&current?.isConnected?current:null};
  const flush=()=>new Promise(resolve=>setImmediate(resolve));
  const phrase=(name="Turkey wrap")=>`I ate 1 saved portion of ${name} for lunch today`;
  runInNewContext(readFileSync(require.resolve("../public/guided-session.js"),"utf8"),{window,document,RWGuided,Date:TestDate,AbortController,setTimeout,clearTimeout});
  const guide=window.RWGuidedSession.install({
    state:()=>state,currentSet:()=>({e:exercise,ei:0,si:activeSet}),lastLoggedSet:()=>({exercise,set:exercise.sets[0]}),
    actionTarget:(_,n)=>n.e.sets[n.si].id,workoutTarget:()=>state.ACTIVE.id,setNumber:(_,i)=>i+1,previousLoad:()=>null,
    async dispatchAction(action){saves.push(action);return {ok:true};},
    async savePromptAnswer(prompt,value){saves.push({type:prompt.type,value});return {ok:true};},
    briefTurn(text){forwarded.push(text);return reply||(RWCoachActions.parseSavedPortionIntake(text)?"Use written Coach to review a portion.":null);},
    captureAuthoredPhaseStep(focused){
      if(!phaseOpen||focused!==true)return null;
      return async (text,authorized)=>{
        assert.equal(authorized(),true);
        phaseInputs.push(text);
        return "No phase step changed. Nothing was recorded.";
      };
    },
    savedPortionTurn(text,lease){calls.push({text,lease});return true;},
    aiCall(){assert.fail("manual saved portions must not ask a provider");},
    sheet(html){
      if(current)current.isConnected=false;
      const nodes=new Map();
      current={isConnected:true,html,querySelector(s){
        if(!nodes.has(s))nodes.set(s,{checked:["#guideEffort","#guideSpoken","#guideHeartRate","#guideEachSetFeedback"].includes(s)||
          (s==="#guideConfirmationMic"&&allowConfirmMic),value:"",addEventListener(){}});
        return nodes.get(s);
      }};
      return current;
    },
    closeSheet(){if(current)current.isConnected=false;},
    render(){},saveState(){},toast(){},esc:x=>x,native:message=>native.push(message),
  });
  const capture=()=>native.findLast(m=>m.type==="guidedListen")?.id;
  const deliver=async(id,text,detail={})=>{events.get("rw-guided-result")({detail:{id,text,...detail}});await flush();};
  async function start(){guide.open();await current.querySelector("#guideStart").onclick();}
  await start();
  guide.listen();
  const first=capture();
  assert.ok(first);
  const before=native.length;
  await deliver(first+1,phrase());
  assert.equal(calls.length,0,"wrong native ID does not consume the real explicit tap");
  await deliver(first,phrase());
  assert.equal(calls.length,1);
  const accepted=calls[0].lease;
  assert.equal(calls[0].text,phrase());
  assert.equal(accepted.request.foodName,"Turkey wrap");
  assert.equal(accepted.view,current);
  assert.match(current.html,/Coach check-in/);
  assert.equal(current.querySelector("#guideInput").value,"","spoken food stays out of the writable command input");
  assert.equal(accepted.valid(),true);
  assert.deepEqual(forwarded,[],"private voice result never enters ordinary submit");
  assert.equal(native.length,before,"opening the written review did not start or stop any audio");
  assert.deepEqual(saves,[],"opening a written review is not a write");
  await deliver(first,phrase("Apple"));
  assert.equal(calls.length,1,"matching native ID is consumed once");
  assert.equal(accepted.take(),true);
  assert.equal(accepted.take(),false);
  accepted.release();current.isConnected=false;

  guide.listen();
  await deliver(capture(),phrase());
  assert.equal(calls.length,1,"existing duplicate-utterance suppression retained");
  assert.match(guide.controls(),/sounded like my own voice/);

  reply=phrase("Eggs");
  await guide.submit("what is my workout");
  reply=null;
  guide.listen();
  await deliver(capture(),phrase("Eggs"));
  assert.equal(calls.length,1,"coach echo cannot produce a food draft");
  assert.match(guide.controls(),/sounded like my own voice/);

  events.get("rw-guided-wake")();
  await deliver(capture(),phrase("Chicken"));
  assert.equal(calls.length,1,"Siri/native wake is not the onscreen button");
  assert.equal(forwarded.at(-1),phrase("Chicken"));
  const wakeCapture=capture();
  guide.listenForPhaseGuide();
  assert.equal(capture(),wakeCapture,"a missing phase owner cannot start a generic microphone turn");
  phaseOpen=true;
  guide.listenForPhaseGuide();
  assert.notEqual(capture(),wakeCapture,"the active phase owns a fresh scoped capture");
  await deliver(capture(),phrase("Oats"));
  assert.equal(calls.length,1,"phase-guide mic is not authorized for food");
  assert.deepEqual(phaseInputs,[phrase("Oats")]);
  assert.equal(forwarded.at(-1),phrase("Chicken"),"the scoped phase response cannot enter generic Coach submit");
  assert.match(guide.controls(),/No phase step changed/);
  phaseOpen=false;

  guide.listen();
  const stale=capture();
  window.location.hash="#history";events.get("hashchange")();window.location.hash="#train";
  await deliver(stale,phrase("Milk"));
  assert.equal(calls.length,1,"leaving and returning to Train does not restore the old mic scope");
  guide.listen();
  const staleWorkout=capture();
  state.ACTIVE={...state.ACTIVE};
  await deliver(staleWorkout,phrase("Rice"));
  assert.equal(calls.length,1,"a replaced workout snapshot cannot inherit the old mic scope");
  guide.listen();
  const staleSet=capture();
  activeSet=1;
  await deliver(staleSet,phrase("Soup"));
  assert.equal(calls.length,1,"a different next set invalidates the result");
  activeSet=0;
  guide.listen();
  const expired=capture();
  time+=18001;
  await deliver(expired,phrase("Cheese"));
  assert.equal(calls.length,1,"late result after the listen deadline stays out");
  guide.listen();
  await deliver(capture(),"I ate lunch today");
  assert.equal(calls.length,1,"unsupported or ambiguous speech still gives only the written direction");
  guide.listen();
  await deliver(capture(),phrase("Beef"),{notice:"device reported a partial result"});
  assert.equal(calls.length,1,"a native notice plus text is not a confirmed final result");

  state.restEnd=0;
  await guide.submit("I did six at 135 pounds");
  assert.match(guide.controls(),/data-act="guideConfirm"/);
  guide.listen();
  await deliver(capture(),phrase("Pasta"));
  assert.equal(calls.length,1,"existing workout confirmation is not displaced by food");
  assert.match(guide.controls(),/data-act="guideConfirm"/);
  await guide.submit("cancel");
  assert.doesNotMatch(guide.controls(),/data-act="guideConfirm"/);

  allowConfirmMic=true;
  await start();
  const oldConfirmation=capture();
  await guide.submit("I did six at 135 pounds");
  const confirmation=capture();
  assert.notEqual(confirmation,oldConfirmation,"the existing automatic confirmation mic really opened");
  await deliver(confirmation,phrase("Beans"));
  assert.equal(calls.length,1,"an automatic confirmation prompt is not a food review");
  assert.deepEqual(saves,[]);
  await guide.submit("cancel");

  Object.assign(exercise.sets[0],{done:true,at:time,r:"6"});
  activeSet=1;state.restEnd=time+60000;
  const oldEffort=capture();
  guide.afterSet(exercise.sets[0],exercise);
  await flush();
  const effortAuto=capture();
  assert.notEqual(effortAuto,oldEffort,"the existing automatic effort mic really opened");
  await deliver(effortAuto,phrase("Banana"));
  assert.equal(calls.length,1,"automatic effort prompt cannot become a food review");
  assert.deepEqual(saves,[],"food speech did not confirm any set or become a raw effort note");
  guide.listen();
  await deliver(capture(),phrase("Tuna"));
  assert.equal(calls.length,1,"even manual check-in stays in the explicit effort follow-up context");
  const oldHeart=capture();
  await guide.askHeartRate(exercise,exercise.sets[0],()=>true);
  const heartRate=capture();
  assert.notEqual(heartRate,oldHeart,"the existing BPM mic really opened");
  await deliver(heartRate,phrase("Orange"));
  assert.equal(calls.length,1,"an automatic BPM prompt is not a food review");
  assert.deepEqual(saves,[]);
  guide.stop();
});

test("an exact compound set separates the next busy station from the athlete’s paired effort",()=>{
  assert.deepEqual(RWGuided.parse("First set done: eight reps at 135 pounds; it felt good, but the next machine is occupied"),
    {type:"set",reps:8,load:135,unit:"lb",bodyweight:false,ordinal:1,setEffort:"it felt good",nextStationBusy:true});
  assert.deepEqual(RWGuided.parse("I did 7 at 135 pounds, and it felt about right; the next station is busy"),
    {type:"set",reps:7,load:135,unit:"lb",bodyweight:false,setEffort:"it felt about right",nextStationBusy:true});
  assert.deepEqual(RWGuided.parse("Hey Coach, I did six at twenty kilograms per hand, it felt easy; my next machine's taken."),
    {type:"set",reps:6,load:20,unit:"kg",basis:"each",bodyweight:false,setEffort:"it felt easy",nextStationBusy:true});
  const pain=RWGuided.parse("I did six at 135 lb and I felt sharp pain in my knee; the next station is in use");
  assert.equal(pain.nextStationBusy,true);
  assert.equal(pain.setEffort,"I felt sharp pain in my knee");
  assert.equal(RWGuided.setEffortFeedback(pain.setEffort).effort,"pain");
  const bodyweight=RWGuided.parse("I did six reps bodyweight and it felt fine; the next machine is busy");
  assert.equal(bodyweight.nextStationBusy,true);
  assert.equal(bodyweight.bodyweight,true);
  assert.equal(bodyweight.load,null);
  assert.equal(bodyweight.unit,null);
  assert.equal(RWGuided.setEffortFeedback("it felt good, but the next station is busy"),null,"direct feedback remains exact");
});

test("incomplete or multiple set-and-station reports never guess a load, effort or destination",()=>{
  for(const text of [
    "I did 7 at 135, and it felt about right; the next station is busy",
    "First set done: eight reps at 135; it felt good, but the next machine is occupied",
    "I did six at eight eight pounds and it felt good; the next machine is taken",
    "I did 7 reps at 135 lb; the next station is busy",
    "I did seven reps at 135 lb and seven at 140 lb; it felt good; the next station is busy",
    "I did 12 cumulative reps at 135 lb; it felt good; the next station is busy",
    "I did 7 at 135 lb, actually make that 145 lb; it felt good; the next station is busy",
    "Set 0 done: eight reps at 135 lb; it felt good; the next station is busy",
    "I did 7 at 135 lb, it felt good; the next station is busy; the next machine is taken",
    "I did 7 at 135 lb, it felt good; the next station is busy or the leg press is free",
    "I did 7 at 135 lb, it felt great; the next two machines are occupied",
    "I did 7 at 135 lb, it felt great; the next station might be busy"
  ])assert.deepEqual(RWGuided.parse(text),{type:"invalid_set_effort"},text);
  for(const text of [
    "the next station is busy",
    "the next machine is occupied",
    "Can you help; the next station is busy",
    "Correct my last set to 8 reps at 135 pounds; it felt good; the next station is busy",
    "I did 7 at 135 lb, it felt good; the next station is busy?",
    "I did 7 at 135 lb, it felt good; that station is busy"
  ])assert.equal(RWGuided.parse(text).nextStationBusy,undefined,text);
});

test("rest timer skip is an explicit scoped command, never a generic stop", () => {
  for(const text of ["Skip rest","Skip this rest","End my rest now","Cancel my rest timer","Stop the current rest timer please",
    "Hey Coach, could you please skip the rest timer?","Coach, end the rest period","Stop this rest timer"])
    assert.deepEqual(RWGuided.parse(text),{type:"skip_rest_timer"},text);
  for(const text of ["Stop","Cancel","Skip","Skip the rest","Skip the rest of my workout","Do not stop the rest timer",
    "I didn't skip rest","If it's done, cancel the rest timer","Should I skip rest?","Skip rest and move to leg press",
    "Stop the timer","Skip cardio recovery","End the cooldown timer","Finish workout","Skip the warm-up timer"])
    assert.notEqual(RWGuided.parse(text).type,"skip_rest_timer",text);
});

test("rest timer readback stays separate from general clocks and other workout phases", () => {
  for(const text of ["How much rest is left?","How much rest time do I have remaining?","How much time is left on the rest timer?",
    "How long is my rest left?","What's left on my rest timer?","Okay Coach, check my rest timer please",
    "How long left on the rest timer?","Show the current rest timer"])
    assert.deepEqual(RWGuided.parse(text),{type:"get_rest_timer"},text);
  for(const text of ["How much time is left?","How much time is left on the cool-down timer?","How much recovery is left in this interval?",
    "How much is left on my timer?","Show my warm-up timer","If it's running, check my rest timer","Don't check my rest timer",
    "How much rest should I take?","How much rest is left and cancel it"])
    assert.notEqual(RWGuided.parse(text).type,"get_rest_timer",text);
});

test("asking what follows this movement is distinct from current set, edits and confirmations",()=>{
  for(const input of [
    "What exercise comes after this one?", "What comes after this cardio block?",
    "What’s the next exercise after this one?", "Which movement follows this exercise?",
    "Hey Coach, please what exercise comes after this one",
    "Coach: What is next after the current cardio block?", "What cardio comes after this?",
    "What's the next movement after this exercise?",
  ]) {
    assert.equal(RWGuided.nextMovementQuestion(input),true,input);
    assert.equal(RWGuided.parse(input).type,"question",input);
  }
  for(const input of [
    "What’s next?", "Next set", "What comes after this one?", "What's the next exercise?", "Next exercise please",
    "What's my next scheduled workout?", "What's the next exercise after lunch?",
    "Replace the exercise after this one", "Skip this activity and tell me what comes next",
    "What exercise comes after this one and change it", "What exercise comes after this one? Also log 8 reps",
    "What comes after this cardio block for tomorrow?", "Please confirm", "Yes, do it", "don't change what comes after this exercise",
    "What comes after this cardio block?\nCancel",null,{},
  ]) assert.equal(RWGuided.nextMovementQuestion(input),false,String(input));
  assert.equal(RWGuided.parse("What’s next?").type,"next");
  assert.equal(RWGuided.parse("next set").type,"next");
});

test("a plain explicit numbered lifting set keeps its ordinal and precise load",()=>{
  assert.deepEqual(RWGuided.parse("Second set done: seven reps at 135 pounds"),
    {type:"set",ordinal:2,reps:7,load:135,unit:"lb",bodyweight:false});
  assert.deepEqual(RWGuided.parse("Hey Coach, first set done: eight reps at one hundred thirty-five pounds."),
    {type:"set",ordinal:1,reps:8,load:135,unit:"lb",bodyweight:false});
  assert.deepEqual(RWGuided.parse("Set 12 complete: 9 reps at 22.5 kilograms each"),
    {type:"set",ordinal:12,reps:9,load:22.5,unit:"kg",basis:"each",bodyweight:false});
  assert.deepEqual(RWGuided.parse("Third set finished six reps bodyweight"),
    {type:"set",ordinal:3,reps:6,load:null,unit:null,bodyweight:true});
  const paired=RWGuided.parse("Second set done: seven reps at 135 pounds, and it felt about right");
  assert.equal(paired.ordinal,2);
  assert.equal(paired.setEffort,"it felt about right");
});

test("numbered set shorthand cannot infer an unresolved load, question or second action",()=>{
  for(const text of [
    "Second set", "Second set done", "Second set done: seven reps",
    "Second set done: seven reps at 135", "Set 0 done: seven reps at 135 lb",
    "Second set doneseven reps at 135 lb", "I think second set done: seven reps at 135 lb",
    "Should I do the second set at 135 lb?", "Second set done: seven reps at 135 lb?",
    "Second set done: seven reps at 135 lb\nConfirm", "Set 2 complete: 6 minutes",
    "Second set done: start rest for thirty seconds", "Second set done: correct my last set to seven reps",
    "Second set done: seven reps at 135 lb and nine reps at 140 lb",
    "Second set done: seven reps at 135 lb; the next station is busy"
  ])assert.notEqual(RWGuided.parse(text).type,"set",text);
});

test("incomplete numbered working sets request local clarification only for explicit numeric slots",()=>{
  for(const text of [
    "Second set done: seven reps", "Set 2 complete: seven reps at 135", "Set 2 complete: seven reps at",
    "Hey Coach, second set done: eight eight reps at 135 pounds.", "Second set done: 0 reps bodyweight",
    "Second set done: seven reps at eight eight pounds", "Second set done: 101 reps at 135 pounds"
  ])assert.deepEqual(RWGuided.parse(text),{type:"incomplete_numbered_set",ordinal:2},text);
  for(const text of [
    "Second set done", "Set 2 complete: a nice effort", "Second set done: seven",
    "Second set done: and reps", "If second set is done: seven reps at 135",
    "Second set done: seven reps at 135?", "Second set done: seven reps at 135\nconfirm",
    "Second set done: seven reps and go home", "Second set done: seven reps at 135 pounds and change my workout",
    "Second set done: seven minutes", "Second set done: skip rest", "Second set done: correct my last set",
    "Set 0 done: seven reps", "set 100 done: seven reps",
    "Second set done: seven reps at 135, and it felt about right",
    "Second set done: seven reps at 135; the next station is busy",
  ])assert.notEqual(RWGuided.parse(text).type,"incomplete_numbered_set",text);
  assert.equal(RWGuided.parse("Second set done: seven reps at 135 pounds").type,"set");
  assert.equal(RWGuided.parse("Second set done: seven reps at 135, and it felt about right").type,"invalid_set_effort");
});

test("explicit paired cardio metrics keep BPM, distance units and measurement meaning local",()=>{
  assert.deepEqual(RWGuided.parse("Record heart rate 148 BPM and round distance 0.3 miles"),
    {type:"record_cardio_metric_pair",bpm:"148",distance:"0.3",unit:"mi",mode:"round"});
  assert.deepEqual(RWGuided.parse("Hey Coach, log my heart rate one forty-eight beats per minute and cumulative distance one point zero three kilometers"),
    {type:"record_cardio_metric_pair",bpm:"148",distance:"1.03",unit:"km",mode:"cumulative"});
  assert.deepEqual(RWGuided.parse("Record heart rate 155 BPM, and total distance .45 km"),
    {type:"record_cardio_metric_pair",bpm:"155",distance:"0.45",unit:"km",mode:"cumulative"});
  for (const words of [
    "Record heart rate 148 BPM and round distance 0.3",
    "Record heart rate 148 BPM and distance 0.3 miles",
    "Record heart rate 148 and round distance 0.3 miles",
    "Record heart rate 301 BPM and round distance 0.3 miles",
    "Record heart rate 148 BPM and round distance -0.3 miles",
    "Record heart rate 148 BPM and round distance point fourteen miles",
    "Record heart rate 148 BPM and round distance 0.3 miles tomorrow",
    "Record heart rate 148 BPM and round distance 0.3 miles?"
  ]) assert.deepEqual(RWGuided.parse(words),{type:"invalid_cardio_metric_pair"},words);
  assert.deepEqual(RWGuided.parse("Record heart rate 148 BPM"),{type:"record_heart_rate",value:"148"});
  assert.deepEqual(RWGuided.parse("Record total distance 0.3 miles"),
    {type:"record_distance",value:"0.3",unit:"mi",mode:"cumulative"});
});

test("explicit same-weight reports preserve only a bounded actual repetition count",()=>{
  for(const [text,reps] of [
    ["Same weight, ten reps",10],
    ["I did ten reps at the same weight",10],
    ["Log the same weight for ten reps",10],
    ["Hey Coach, same weight: twenty-five reps.",25],
    ["Log same weight for 1 rep",1],
    ["I did one hundred reps at the same weight",100],
  ])assert.deepEqual(RWGuided.parse(text),{type:"repeat_same_load",reps},text);
  for(const text of [
    "Log the same weight", "Log same weight for", "Log same weight for reps",
    "I did reps at the same weight", "Same weight, reps", "Same weight, ten",
    "Log the same weight for ten", "Same weight, zero reps",
    "I did 10.5 reps at the same weight", "Same weight, -3 reps",
    "Log the same weight for 101 reps", "Same weight, eight eight reps",
  ])assert.deepEqual(RWGuided.parse(text),{type:"invalid_repeat_same_load"},text);
});

test("same-weight logging does not hijack advice, other set families or bare replies",()=>{
  for(const text of [
    "Same weight", "Yes", "Confirm", "Same weight, ten reps?",
    "Could I do ten reps at the same weight?", "Should I use the same weight for ten reps?",
    "I will do ten reps at the same weight", "I might do ten reps at the same weight",
    "If I did ten reps at the same weight", "Next set: same weight, ten reps",
    "Log the same weight for my next set", "Change my last set to ten reps at the same weight",
    "Same weight, ten reps and lower the next set", "Same weight, ten reps\nconfirm",
    "I did ten reps at 135 pounds", "Second set done: ten reps at 135 pounds",
    "I did ten reps at 135 pounds and it felt good", "Log warm-up for ten minutes", "Get my rest timer",
  ])assert.ok(!["repeat_same_load","invalid_repeat_same_load"].includes(RWGuided.parse(text).type),text);
});

test("reps in reserve accepts only an explicit bounded report, preserving zero",()=>{
  for(const [text,reps] of [
    ["RIR 3",3], ["RIR: 0",0], ["RIR: ten.",10], ["three reps in reserve",3],
    ["three more in the tank",3], ["I had 3 reps in reserve",3], ["I had one rep in reserve.",1],
    ["I had zero more in the tank!",0], ["10 reps in reserve",10],
  ])assert.equal(RWGuided.parseRepsInReserve(text),reps,text);
});

test("reps in reserve never infers from estimates, earlier sets or other feedback",()=>{
  for(const text of [
    "Hard", "Too easy", "I had about three reps in reserve", "maybe 3 reps in reserve",
    "RIR 2-3", "RIR 2 or 3", "RIR 2.5", "RIR -1", "RIR 11", "eleven reps in reserve",
    "Could I do three reps in reserve?", "I had 3 reps in reserve?", "I might have had three reps in reserve",
    "I had 3 reps in reserve last week", "On the last set yesterday I had 3 reps in reserve",
    "I will have 3 reps in reserve", "I want three more in the tank next set",
    "I had 3 reps in reserve, it hurt", "3 reps in reserve and log my set",
    "RIR 3\nConfirm", "3 reps", "three more", false, 0, null
  ])assert.equal(RWGuided.parseRepsInReserve(text),null,String(text));
});

test("workout phase receipt questions do not perform or log a phase",()=>{
  for(const [q,phase] of [["Did you save my warm-up?","warmup"],["Did the timer record the cool-down?","cooldown"],
    ["Was my cooldown logged?","cooldown"]])
    assert.deepEqual(RWGuided.parse(q),{type:"workout_phase_receipt",phase},q);
  assert.equal(RWGuided.parse("I finished my warm-up").type,"workout_phase_finished");
  assert.equal(RWGuided.parse("Log my warm-up for 5 minutes").type,"workout_phase");
  assert.notEqual(RWGuided.parse("Did you save my warm-up; log the set").type,"workout_phase_receipt");
});
test("ordinary countdown questions are read only and keep named rest commands separate",()=>{
  for(const q of ["How much time is left?","How long is left?","Hey Coach, what’s left on this timer?",
    "How much time do I have remaining on the current timer?","Please how much time is left?"])
    assert.equal(RWGuided.parse(q).type,"get_workout_countdown",q);
  for(const q of ["How much time is left until tomorrow?", "How long is left in my workout?",
    "How long is left; pause workout", "How much time is left and stop the timer", "Stop the timer"])
    assert.notEqual(RWGuided.parse(q).type,"get_workout_countdown",q);
  assert.equal(RWGuided.parse("How much rest is left?").type,"get_rest_timer");
});
test("pause and resume recognize only an explicitly named lifting rest",()=>{
  for(const [input,type] of [
    ["Pause my rest timer","pause_rest_timer"], ["Resume rest","resume_rest_timer"],
    ["Hey Coach, could you please pause the current rest timer?","pause_rest_timer"],
    ["Coach: pause the between-set rest period","pause_rest_timer"],
    ["Resume my lifting rest timer now please","resume_rest_timer"],
    ["Unpause this rest timer","resume_rest_timer"],
  ])assert.deepEqual(RWGuided.parse(input),{type},input);

  for(const input of [
    "Pause", "Resume", "Pause the timer", "Resume the workout", "Pause my training program",
    "Resume my program", "Pause this cardio recovery timer", "Pause my warm-up rest timer",
    "Resume my cool-down timer", "Resume my interval rest", "Pause the rest of my workout",
    "Pause rest after the next set", "Pause rest and move on", "Do not pause rest", "If I ask later pause rest",
    "Should I pause my rest?", "Restart rest", "Pause rest\nConfirm",
  ])assert.ok(!["pause_rest_timer","resume_rest_timer"].includes(RWGuided.parse(input).type),input);
  assert.equal(RWGuided.parse("pause coaching").type,"pause_coach");
  assert.equal(RWGuided.parse("resume coaching").type,"resume_coach");
  assert.equal(RWGuided.parse("skip the rest timer").type,"skip_rest_timer");
  assert.equal(RWGuided.parse("how much rest is left?").type,"get_rest_timer");
});

test("pausing and resuming cardio requires an explicit interval tracker command",()=>{
  for(const [input,type] of [
    ["Pause cardio intervals","pause_cardio_interval"],
    ["Resume cardio intervals","resume_cardio_interval"],
    ["Coach, pause this interval timer","pause_cardio_interval"],
    ["Hey Coach, could you please resume the cardio interval timer?","resume_cardio_interval"],
    ["Unpause the current interval timer now please","resume_cardio_interval"],
  ])assert.deepEqual(RWGuided.parse(input),{type},input);
  for(const input of [
    "Pause", "Resume", "Pause the timer", "Resume my bike", "Pause cardio", "Pause the interval",
    "Pause intervals after the next round", "Pause my cardio intervals and move ahead",
    "Can I pause my intervals?", "Should I pause cardio intervals?", "Do not pause cardio intervals",
    "Pause the warm-up interval timer", "Resume my cooldown timer", "Pause my training program",
    "Resume my bike intervals", "Resume my spin bike intervals", "Pause my rowing machine interval timer",
    "Stop my bike intervals", "Restart the interval timer", "Pause cardio intervals\nconfirm",
  ])assert.ok(!["pause_cardio_interval","resume_cardio_interval"].includes(RWGuided.parse(input).type),input);
  assert.equal(RWGuided.parse("Pause my rest timer").type,"pause_rest_timer");
  assert.equal(RWGuided.parse("Resume rest").type,"resume_rest_timer");
  assert.equal(RWGuided.parse("Skip the rest timer").type,"skip_rest_timer");
  assert.equal(RWGuided.parse("Pause coaching").type,"pause_coach");
});

test("same-set effort and reps in reserve parse as an exact structured pair",()=>{
 for(const [words,effort,rir] of [
   ["This set felt hard, and I had two reps left","hard",2],
   ["About right, 2 reps in reserve","right",2],
   ["I had zero reps left and that set felt too hard","hard",0],
   ["My last set was too easy; RIR: ten!","easy",10],
   ["I had one more in the tank, this set felt just right.","right",1],
 ]) assert.deepEqual(RWGuided.parseSetEffortRir(words),{effort,rir},words);
 for(const words of [
   "This set felt hard and I had 11 reps left","About right, I had 2.5 reps in reserve",
   "This set felt hard and I had reps left","This set felt easy and I had about 2 reps in reserve",
   "This set felt hard and I had two reps left and log my workout",
   "This set felt hard, RIR 2, RIR 3","This set felt hard, RIR -1",
 ]) assert.deepEqual(RWGuided.parseSetEffortRir(words),{invalid:true},words);
 for(const words of [
   "This set felt painful, I had two reps left","My knee hurts and I had three reps in reserve",
   "This set felt hard","RIR: 2","I had two reps left",
   "Did this set feel hard, with two reps in reserve?","This set felt hard, I had two reps left?",
   "The first set felt hard and I had two reps left on the second set","These sets felt hard, RIR 2",
   "That set felt hard yesterday and I had two reps left","This set felt hard and I might have two reps left",
   "This set felt hard and I will have two reps left next set","This set felt hard\nand I had two reps left",
   "I worked in the yard and had two hours left",null,{},
 ]) assert.equal(RWGuided.parseSetEffortRir(words),null,String(words));
 assert.equal(RWGuided.parseRepsInReserve("RIR: 2"),2);
 assert.equal(RWGuided.parseRepsInReserve("This set felt hard, RIR 2"),null);
 assert.equal(RWGuided.parseFeedback("This set felt hard").effort,"hard");
});

test("a complete new set can combine exact measured fields, category and reserve without raw text",()=>{
 const cases=[
   ["First set done: eight reps at 135 pounds, this set felt hard, and I had two reps left",
    {type:"set",reps:8,load:135,unit:"lb",bodyweight:false,ordinal:1,setEffort:"This set felt hard",setRir:2}],
   ["I did 10 reps bodyweight; about right, 2 reps in reserve",
    {type:"set",reps:10,load:null,unit:null,bodyweight:true,setEffort:"This set felt about right",setRir:2}],
   ["Hey Coach, Set 4 finished: six reps at 24 kilograms each, I had zero reps left and that set felt too hard",
    {type:"set",reps:6,load:24,unit:"kg",bodyweight:false,basis:"each",ordinal:4,setEffort:"This set felt hard",setRir:0}],
   ["I did eight at one hundred and thirty-five pounds total, this set felt easy and RIR: ten",
    {type:"set",reps:8,load:135,unit:"lb",bodyweight:false,basis:"total",setEffort:"This set felt easy",setRir:10}],
 ];
 for(const [text,expected] of cases)assert.deepEqual(RWGuided.parse(text),expected,text);
});

test("an attempted new set effort and reserve report cannot silently save half the facts",()=>{
 for(const text of [
   "First set done: eight reps at 135, this set felt hard, and I had two reps left",
   "First set done: eight reps, this set felt hard, and I had two reps left",
   "First set done: eight reps at 135 pounds, this set felt hard, and I had eleven reps left",
   "First set done: eight reps at 135 pounds, this set felt hard, and I had 2.5 reps left",
   "First set done: eight reps at 135 pounds, this set felt hard, and I had two reps left?",
   "First set done: eight reps at 135 pounds, this set felt hard,\nand I had two reps left",
   "First set done: eight reps at 135 pounds, this set felt hard, and I had two reps left and skip this exercise",
   "I did eight reps at 135 pounds, this set felt hard and I might have two reps left",
   "I did eight reps at 135 pounds, my last set felt hard and I had two reps left",
   "I did eight reps at 135 pounds and seven reps at 145 pounds, this set felt hard and I had two reps left",
   "I did eight reps at 135 pounds, this set felt hard and I had two reps left; the next station is busy",
 ]) assert.deepEqual(RWGuided.parse(text),{type:"invalid_set_effort_rir"},text);
 for(const text of [
   "8 reps at 135 pounds, this set felt hard, and I had two reps left",
   "I will do eight reps at 135 pounds; it should feel hard and I will have two reps left",
   "I did 8 reps at 135 pounds, this set felt pain, and I had two reps left",
   "This set felt hard and I had 2 reps left",
 ]) assert.notEqual(RWGuided.parse(text).type,"set",text);
 const pain=RWGuided.parse("I did 8 reps at 135 pounds and it felt sharp pain");
 const previouslySupported=RWGuided.parse("I did 8 reps at 135 pounds and it felt hard");
 assert.equal(previouslySupported.setEffort,"it felt hard");
 assert.equal(pain.setRir,undefined);
 assert.equal(pain.setEffort,"it felt sharp pain");
 assert.equal(RWGuided.parseRepsInReserve("RIR: 2"),2);
});

for(const muted of [true,false]){
  test(muted?"written check-ins stay silent in Quiet":"written check-ins in On-demand use the selected voice",async()=>{
    const requests=[],cues=[],phone=[],dialogs=new Map();
    const set={id:"one",t:"n",done:false,w:"",r:"",u:"lb"};
    const exercise={uid:"bench",kind:"strength",name:"Barbell bench press",sets:[set]};
    const ACTIVE={id:"quiet-fixture",start:1700000000000,exercises:[exercise]};
    const S={voiceStyle:"calm",voiceEngine:"coral",settings:{guideQuiet:true,coachMicMuted:muted,guideSpoken:true,
      aiConsent:true,aiConsentProvider:"openai",guidedWarmupOffer:false}};
    const window={RWGuided,RW_NATIVE:{guidedCoach:true}, addEventListener(){},
      SpeechSynthesisUtterance:class{constructor(text){this.text=text;}},
      speechSynthesis:{getVoices:()=>[{name:"Installed",lang:"en-US",localService:true}],
        speak(utterance){phone.push(utterance.text);utterance.onend();},cancel(){}}};
    const document={hidden:false,addEventListener(){},querySelector:()=>null};
    runInNewContext(readFileSync(require.resolve("../public/guided-session.js"),"utf8"),{
      window,document,navigator:{language:"en-US"},RWGuided,AbortController,AbortSignal,setTimeout,clearTimeout,
      fetch:async(url,init)=>{
        requests.push({url,...JSON.parse(init.body)});
        return {ok:true,blob:async()=>({size:20,type:"audio/mpeg",fixture:"selected-coral"})};
      }
    });
    const guide=window.RWGuidedSession.install({
      state:()=>({S,ACTIVE,restEnd:0,restPaused:false,SERVER:{online:true,ai:true,provider:"openai",guidedCueLookup:false}}),
      currentSet:()=>({e:exercise,si:0}),setNumber:()=>1,render(){},esc:String,closeSheet(){},toast(){},
      sheet:()=>({querySelector(selector){
        if(!dialogs.has(selector))dialogs.set(selector,{value:"",addEventListener(){}});
        return dialogs.get(selector);
      }}),
      native:message=>cues.push(message),
      blobToB64:async blob=>blob.fixture,
      dispatchAction:()=>assert.fail("a written next-set question cannot write a workout"),
      aiCall:()=>assert.fail("a written next-set question cannot call text AI"),
    });
    assert.equal(guide.startRequested(ACTIVE),true);
    assert.deepEqual(requests,[],"both modes hold unsolicited speech");
    guide.type();
    dialogs.get("#guideInput").value="What’s next?";
    await dialogs.get("#guideForm").onsubmit({preventDefault(){}});
    await new Promise(setImmediate);
    assert.match(guide.controls(),/Next up, Barbell bench press, set 1/,"written answer still appears");
    assert.deepEqual(phone,[],"never fall back to the phone voice here");
    assert.deepEqual(cues.filter(m=>m.type==="guidedListen"),[],"a written answer never starts the mic");
    if(muted){
      assert.deepEqual(requests,[],"Quiet must not contact speech synthesis");
      assert.deepEqual(cues.filter(m=>m.type==="guidedCue"),[]);
    }else{
      assert.deepEqual(requests.map(({url,voice,style})=>({url,voice,style})),[
        {url:"/api/guided-voice",voice:"coral",style:"calm"}
      ]);
      assert.deepEqual(cues.filter(m=>m.type==="guidedCue").map(m=>m.audio),["selected-coral"]);
    }
  });
}

test("explicit numbered measured set and one rest preserve exact existing set fields",()=>{
  assert.deepEqual(RWGuided.parse("First set done: eight reps at 135 pounds, then rest for seventy-five seconds."),
    {type:"log_set_with_rest",ordinal:1,reps:8,load:135,unit:"lb",bodyweight:false,restSeconds:75});
  assert.deepEqual(RWGuided.parse("Hey Coach, set 2 finished: ten reps at 32.5 kilograms each; then rest for 300 seconds"),
    {type:"log_set_with_rest",ordinal:2,reps:10,load:32.5,unit:"kg",bodyweight:false,basis:"each",restSeconds:300});
  assert.deepEqual(RWGuided.parse("Third set complete: 12 reps bodyweight and then rest for 5 seconds"),
    {...RWGuided.parse("I did 12 reps bodyweight"),type:"log_set_with_rest",ordinal:3,restSeconds:5});
  assert.deepEqual(RWGuided.parse("Set 2 done: 7 reps at 135 lb and rest for 90 seconds"),
    {type:"log_set_with_rest",ordinal:2,reps:7,load:135,unit:"lb",bodyweight:false,restSeconds:90});
});
test("malformed set and rest mixtures never degrade to a timed set, partial log, or rest",()=>{
  for(const words of [
    "First set done: eight reps at 135, then rest for 75 seconds",
    "First set done: eight reps, then rest for 75 seconds",
    "First set done: 45 seconds, then rest for 75 seconds",
    "I did eight at 135 pounds, then rest for 75 seconds",
    "Set 49 done: eight at 135 lb, then rest for 75 seconds",
    "First set done: eight at 135 lb, then rest for four seconds",
    "First set done: eight at 135 lb, then rest for 301 seconds",
    "First set done: eight at 135 lb, then rest for 75.0 seconds",
    "First set done: eight at 135 lb, then rest for 1 minute",
    "First set done: eight at 135 lb, then rest for 75 seconds and finish my workout",
    "First set done: eight at 135 lb, then rest for 75 seconds?",
    "First set done: eight at 135 lb,\nthen rest for 75 seconds",
    "First set done: eight at 135 lb, then start rest for 75 seconds",
  ])assert.deepEqual(RWGuided.parse(words),{type:"invalid_set_with_rest"},words);
  assert.equal(RWGuided.parse("First set done: eight at 135 lb").type,"set");
  assert.equal(RWGuided.parse("First set done: 45 seconds").type,"numbered_timed_set");
  assert.equal(RWGuided.parse("Rest for 75 seconds").type,"start_rest_timer");
});

test("timed hold cues describe only exact prescribed durations in seconds",()=>{
  const fmt=RWGuided.describeTimedStrengthTarget;
  assert.equal(fmt({reps:"30 sec",sec:44}),"Aim for 30 seconds.");
  assert.equal(fmt({reps:"1 SECOND"}),"Aim for 1 second.");
  assert.equal(fmt({reps:"2 minutes"}),"Aim for 120 seconds.");
  assert.equal(fmt("30s"),"Aim for 30 seconds.");
  assert.equal(fmt({seconds:60}),"Aim for 60 seconds.");
  assert.equal(fmt({seconds:"7200",reps:"120 min"}),"Aim for 7200 seconds.");
  for(const target of [
    30,"30",{reps:30},{reps:"30"},{sec:30},{reps:"15–30 sec"},{reps:"30 sec if able"},
    {reps:"30.5 sec"},{reps:"30.0 sec"},{reps:"0 sec"},{reps:"7201 s"},{reps:"121 min"},
    {reps:"1:30"},{reps:"30 sec\nthen rest"},{seconds:40,reps:"30 sec"},{seconds:40,reps:"30–40 sec"},
    {seconds:3.5},{seconds:"40.0"},{seconds:true},{seconds:Infinity},undefined,null,
  ])assert.equal(fmt(target),"This is a timed hold. Log the actual seconds you held.",JSON.stringify(target));
});

test("only a standalone present body symptom is unscoped pain",()=>{
  for(const words of ["My knee hurts", "My left shoulder hurts right now.", "my wrist is hurting",
    "Hey Coach, my back hurts!", "OK Coach: my lower back is aching now", "Coach, my right elbow is in pain."])
    assert.equal(RWGuided.isUnscopedPresentPain(words),true,words);
  for(const words of [
    "This set felt painful", "The last set hurt", "That hurt", "My knee hurt during the set",
    "My knee hurts on set 2", "First set done: 8 reps at 135 pounds, and my knee hurts",
    "Does my knee hurt?", "My knee hurts?", "If my knee hurts", "When my knee hurts, what should I do?",
    "My workout hurts", "My bank account hurts", "My back hurts and stop the timer", "My knee hurts. Log it.",
    "My knee hurts\n", "I feel pain in my knee", "My left shoulder wasn’t hurting", "My wrists hurt",null
  ])assert.equal(RWGuided.isUnscopedPresentPain(words),false,String(words));
  assert.deepEqual(RWGuided.parse("My knee hurts"),{type:"record_effort",value:"pain"},
    "existing deliberate scoped feedback still uses the existing parser behavior");
});

function recoveredIntervalBpm({legacy=false,advance=false,result={}}={}){
  const now=Date.now(), clockId="round-clock-positive", set={id:"round-row",done:false};
  const exercise={uid:"bike-lane",exId:"spin-bike-intervals",kind:"cardio",sets:[set]};
  const ACTIVE={id:"draft-workout",start:now-120000,exercises:[exercise]};
  const deadline=now+10000, duration={work:25,recovery:30};
  ACTIVE.interval={...duration,exercise:exercise.uid,exId:exercise.exId,sets:[set.id],index:0,phase:"recovery",end:deadline,
    ...(legacy?{}:{clockId})};
  const proof={bpm:146,captured:now-5000,started:ACTIVE.start,workoutId:ACTIVE.id,exerciseId:exercise.uid,exId:exercise.exId,
    setId:set.id,row:0,round:0,deadline,...duration,effort:"",...(legacy?{}:{clockId})};
  let stored=JSON.stringify([proof]);
  const window={addEventListener(){},sessionStorage:{getItem:()=>stored,setItem:(_,v)=>{stored=v;},removeItem:()=>{stored=null;}}};
  const document={addEventListener(){}};
  runInNewContext(readFileSync(require.resolve("../public/guided-session.js"),"utf8"),{window,document,RWGuided,setTimeout,clearTimeout});
  const guide=window.RWGuidedSession.install({state:()=>({ACTIVE,S:{settings:{}}})});
  const read=()=>guide.unsavedIntervalHeartRate(ACTIVE,exercise,set);
  assert.equal(read(),null,"a running interval is not recovery proof");
  if(advance){
    const running=ACTIVE.interval;
    ACTIVE.interval={...running,end:0,pausedMs:8000};
    assert.equal(read(),null,"a valid pause does not make the round reviewable yet");
    ACTIVE.interval={...running,end:deadline+20000};
    assert.equal(read(),null,"same-ID resume remains incomplete");
  }
  delete ACTIVE.interval;
  Object.assign(set,{done:true,at:deadline+(advance?20000:0),interval:duration,
    ...(legacy?{}:{intervalClockId:clockId,intervalClockRound:0}),...result});
  return read();
}
test("spoken BPM draft proof accepts the same naturally finished clock after pause and resume",()=>{
  assert.equal(recoveredIntervalBpm({advance:true}),146);
  assert.equal(recoveredIntervalBpm({legacy:true}),146,"old drafts can still match their exact original deadline");
});
test("spoken BPM draft proof rejects replacements, the wrong round, and shifted legacy deadlines",()=>{
  assert.equal(recoveredIntervalBpm({result:{intervalClockId:"replacement-clock"}}),null);
  assert.equal(recoveredIntervalBpm({result:{intervalClockRound:1}}),null);
  assert.equal(recoveredIntervalBpm({result:{intervalClockRound:undefined}}),null);
  assert.equal(recoveredIntervalBpm({legacy:true,advance:true}),null);
});

function exactPairedStrength(){
  const row=id=>({id,t:"n",done:false});
  return [
    {uid:"before",kind:"strength",sets:[row("initial")]},
    {uid:"a",group:"A",kind:"strength",sets:[row("a1"),row("a2")]},
    {uid:"b",group:"A",kind:"strength",sets:[row("b1"),row("b2")]},
    {uid:"after",kind:"strength",sets:[row("later")]},
  ];
}
test("Guided paired set uses exact A1/B1/A2/B2 prefix without rewriting rows",()=>{
  const exercises=exactPairedStrength(), order=[{ei:1,si:0},{ei:2,si:0},{ei:1,si:1},{ei:2,si:1}];
  for(const [i,next] of order.entries()){
    const snapshot=JSON.stringify(exercises);
    assert.deepEqual(RWGuided.resolvePairedGuidedSet(exercises,1),next);
    assert.deepEqual(RWGuided.resolvePairedGuidedSets(exercises,1),order.slice(i,i+2));
    assert.equal(JSON.stringify(exercises),snapshot);
    Object.assign(exercises[next.ei].sets[next.si],{done:true,at:1000+i});
  }
  assert.equal(RWGuided.resolvePairedGuidedSet(exercises,2),null);
  assert.deepEqual(RWGuided.resolvePairedGuidedSets(exercises,2),[]);
  assert.equal(RWGuided.resolvePairedGuidedSet(exercises,0),null);
});
test("Guided paired set fails closed for legacy ambiguity or unsupported pair structure",()=>{
  for(const mutate of [
    x=>x[2].sets[0].done=true,
    x=>Object.assign(x[1].sets[1],{done:true,at:1000}),
    x=>{Object.assign(x[1].sets[0],{done:true,at:1001});Object.assign(x[2].sets[0],{done:true,at:1000});},
    x=>{for(const i of [1,2])Object.assign(x[i].sets[0],{done:true,at:1000});},
    x=>x[1].sets[0].at=1000,
    x=>x[2].sets.pop(),
    x=>x[2].sets[0].t="w",
    x=>x[2].sets[0].side="L",
    x=>x[2].sets[0].sec="30",
    x=>x[2].uid=x[1].uid,
    x=>x[3].sets[0].id=x[1].sets[0].id,
    x=>x[2].skipped="busy",
    x=>x[2].timed=true,
    x=>x[2].assisted=true,
    x=>x[2].sides=true,
    x=>x[2].kind="carry", // cardio is a circuit station since 2026-12-28
    x=>x[3].group="A",
    x=>[x[2],x[3]]=[x[3],x[2]],
  ]){
    const exercises=exactPairedStrength();
    mutate(exercises);
    assert.equal(RWGuided.resolvePairedGuidedSet(exercises,1),null,String(mutate));
    assert.equal(RWGuided.resolvePairedGuidedSets(exercises,1),null,String(mutate));
  }
});

test("unsupported explicit set plus rest action is not a general question", () => {
  for(const text of [
    "I did 8 reps at 135 pounds; skip the rest timer",
    "I did 8 reps at 135 pounds, and skip the rest timer",
    "Second set done: 8 reps at 135 pounds; skip the rest timer",
    "Skip the rest timer and log 8 reps at 135 pounds",
    "Set 2 done: 8 reps at 135 pounds, then pause the rest timer",
    "Resume rest and then set 2 done: 8 reps at 135 pounds"
  ]) assert.deepEqual(RWGuided.parse(text),{type:"invalid_set_with_rest",separateActions:true},text);
  assert.equal(RWGuided.parse("Second set done: 7 reps at 135 pounds, then rest for 90 seconds").type,"log_set_with_rest");
  assert.equal(RWGuided.parse("Skip the rest timer").type,"skip_rest_timer");
  assert.equal(RWGuided.parse("I did 8 reps at 135 pounds").type,"set");
});

test("numbered set, supported effort and explicit RIR combine with one measured rest",()=>{
  assert.deepEqual(
    RWGuided.parse("Second set done: 7 reps at 135 pounds, this set felt hard, and I had zero reps left, then rest for 90 seconds"),
    {type:"log_set_with_rest",reps:7,load:135,unit:"lb",bodyweight:false,ordinal:2,setEffort:"This set felt hard",setRir:0,restSeconds:90}
  );
  for(const [head,effort,rir] of [
    ["Third set complete: 12 reps bodyweight, this set felt easy, and I had five reps left","This set felt easy",5],
    ["Set 4 finished: eight at 25 kilograms each, I had two reps left and this set felt about right","This set felt about right",2],
  ]){
    const existing=RWGuided.parse(head);
    assert.deepEqual(RWGuided.parse(head+"; then rest for forty-five seconds"),
      {...existing,type:"log_set_with_rest",setEffort:effort,setRir:rir,restSeconds:45});
  }
});
test("compound feedback and rest never produce a partial numbered set",()=>{
  for(const text of [
    "Second set done: 7 reps at 135 pounds, this set felt hard, then rest for 90 seconds",
    "Second set done: 7 reps at 135 pounds, I had two reps left, then rest for 90 seconds",
    "Second set done: 7 reps at 135 pounds, this set felt painful, and I had two reps left, then rest for 90 seconds",
    "Second set done: 7 reps at 135 pounds, this set felt hard, and I had eleven reps left, then rest for 90 seconds",
    "Second set done: 7 reps at 135 pounds, the last set felt hard, and I had two reps left, then rest for 90 seconds",
    "Second set done: 7 reps at 135, this set felt hard, and I had two reps left, then rest for 90 seconds",
    "I did 7 reps at 135 pounds, this set felt hard, and I had two reps left, then rest for 90 seconds",
    "Second set done: 7 reps at 135 pounds, this set felt hard, and I had two reps left, then rest for 301 seconds",
    "Second set done: 7 reps at 135 pounds, this set felt hard, and I had two reps left, then rest for 90 seconds and finish workout",
  ])assert.equal(RWGuided.parse(text).type,"invalid_set_with_rest",text);
});

test("assisted set results accept exact digit and dictated word forms without unscoped meanings", () => {
  const p=RWGuided.parseAssistedSetResult;
  const expected={ordinal:1,values:{r:"8",w:"40",u:"lb"}};
  assert.deepEqual(p("Set 1 done: 8 reps with 40 pounds of assistance"),expected);
  assert.deepEqual(p("first set done, eight reps with forty pounds of assistance"),expected);
  assert.deepEqual(p("Hey Coach, second set complete: twelve reps with twenty-five kilograms of assistance."),
    {ordinal:2,values:{r:"12",w:"25",u:"kg"}});
  assert.deepEqual(p("Set 48 finished: one hundred and one reps with 40.25 pounds of assistance"),
    {ordinal:48,values:{r:"101",w:"40.25",u:"lb"}});
  for (const invalid of [
    "Set 1 done: 8 reps with 40 pounds assistance", "Set 1 done: 8 reps with 40 pounds of assist",
    "Set 1 done: 8 reps with 40 pounds of assistance and rest for 30 seconds",
    "Set 1 done: 8 reps with 40 pounds of assistance?",
    "Set 1 done: 8 reps with forty and ten pounds of assistance",
    "Set 1 done: eight reps with zero pounds of assistance",
    "Set 1 done: 201 reps with 40 pounds of assistance", "Set 1 done: 8.0 reps with 40 pounds of assistance",
    "Set 1 done: eight reps with 2000.01 pounds of assistance",
    "Set 49 done: 8 reps with 40 pounds of assistance",
    "I did eight reps with forty pounds of assistance", "last set done, eight reps with forty pounds of assistance",
    "first set done, eight reps with forty pounds of assistance\n",
  ]) assert.deepEqual(p(invalid),{},invalid);
  for(const unrelated of ["What is machine assistance?", "I did eight reps at forty pounds", "Start warm-up", "Set a reminder to ask about assistance"])
    assert.equal(p(unrelated),null,unrelated);
});

test("an explicit past-round BPM phrase keeps its exact round and reading",()=>{
  assert.deepEqual(RWGuided.parseEarlierIntervalBpm("Log 151 as my heart rate for interval 2"),{bpm:151,round:2});
  assert.deepEqual(RWGuided.parseEarlierIntervalBpm("Log 151 as my heart rate for interval 2 of Spin bike"),{bpm:151,round:2,name:"spin bike"});
  assert.deepEqual(RWGuided.parseEarlierIntervalBpm("Record my pulse as one fifty-one BPM for round two."),{bpm:151,round:2});
  assert.deepEqual(RWGuided.parseEarlierIntervalBpm("Log 301 as my heart rate for interval 2"),{bpm:null,round:2});
  assert.deepEqual(RWGuided.parseEarlierIntervalBpm("Log 151 as my heart rate for interval 0"),{bpm:151,round:null});
  for(const text of [
    "Should I log 151 as my heart rate for interval 2?",
    "My heart rate was 151",
    "Log 151 as my heart rate for the previous interval",
    "Log -151 as my heart rate for interval 2",
    "Log 151 as my heart rate for interval 2 and finish",
  ]){
    const parsed=RWGuided.parseEarlierIntervalBpm(text);
    assert.ok(!parsed||!parsed.bpm||!parsed.round,text);
  }
});


test("spoken numbered unilateral set accepts explicit side, actual data and units only",()=>{
  assert.deepEqual(RWGuided.parseSpokenNumberedSide("Log set one left, eight reps at thirty-five pounds"),
    {side:"left",canonical:"log set 1 left: 8 reps at 35 lb"});
  assert.deepEqual(RWGuided.parseSpokenNumberedSide("Log set 2 right: 7 reps at 12.5 kilograms each."),
    {side:"right",canonical:"log set 2 right: 7 reps at 12.5 kg each"});
  for(const text of ["Log set 2 right: 7 reps at 12.555 kilograms",
    "Log set 2 right: 7 reps at 12","Log set 2 right: 7 reps at 12 pounds and finish",
    "Log set one both sides, eight reps at thirty-five pounds","Should I log set 2 right?"]){
    const parsed=RWGuided.parseSpokenNumberedSide(text);
    assert.ok(!parsed||parsed.invalid,text);
  }
});


test("exact spoken AMRAP accepts an optional ordinal but requires measured reps and units",()=>{
  assert.deepEqual(RWGuided.parseSpokenAmrap("AMRAP set two done: twelve reps at one hundred and thirty-five pounds"),
    {number:2,reps:12,weight:135,unit:"lb",basis:null});
  assert.deepEqual(RWGuided.parseSpokenAmrap("AMRAP set done: 12 reps at 135 pounds"),
    {number:null,reps:12,weight:135,unit:"lb",basis:null});
  for(const text of ["AMRAP set two done twelve reps at 135", "AMRAP set 2 done: 0 reps at 135 pounds",
    "AMRAP set 2 done: 12 reps at 15.555 kilograms","AMRAP set 2 done: 12 reps at 135 pounds and finish"]){
    assert.equal(RWGuided.parseSpokenAmrap(text)?.invalid,true,text);
  }
});


test("named workout countdown reads are scoped and never approve another action",()=>{
  const G=require("../public/guided-coach.js");
  for(const [text,timerScope] of [["How much time is left on my warm-up timer?","warmup"],
    ["How long is left on the cool down timer?","cooldown"],["What’s remaining on this cardio countdown?","cardio"]]){
    assert.deepEqual(G.parse(text),{type:"get_workout_countdown",timerScope});
  }
  for(const text of ["How much time is left on my warm-up timer; skip it",
    "How much time is left on my cardio timer and stop it",
    "How much time is left until my cardio timer tomorrow"])
    assert.notEqual(G.parse(text).type,"get_workout_countdown");
});
test("phase timer completion requests are exact reads, not activity reports",()=>{
  const G=require("../public/guided-coach.js");
  for(const [words,timerScope] of [["Did my warm-up timer finish?","warmup"],
    ["Has the cool-down timer ended?","cooldown"],["Is this warmup timer done?","warmup"]])
    assert.deepEqual(G.parse(words),{type:"get_workout_countdown",timerScope,completionCheck:true});
  for(const words of ["Did my warm-up timer finish and log it?", "Did my warm-up timer finish; log it","I finished the warm-up"])
    assert.notEqual(G.parse(words).type,"get_workout_countdown");
});
test("exact unnumbered wake reports require actual reps, load and explicit unit",()=>{
  const G=require("../public/guided-coach.js");
  const expected={type:"set",reps:8,load:135,unit:"lb",bodyweight:false};
  for(const phrase of ["I did 8 reps at 135 pounds","8 reps at 135 pounds","eight reps at one hundred and thirty-five pounds",
    "I got 8 reps at 135 pounds","I got eight reps with one hundred and thirty-five pounds",
    "eight reps with one hundred thirty-five pounds"])
    assert.deepEqual(G.parseExactUnnumberedWakeSet(phrase),expected,phrase);
  assert.deepEqual(G.parseExactUnnumberedWakeSet("I did eight reps at 62.5 kilograms."),{...expected,load:62.5,unit:"kg"});
  for(const phrase of ["I got eight reps at 35 pounds each","eight reps with thirty-five pounds per hand","8 reps at 35 lb per dumbbell"])
    assert.deepEqual(G.parseExactUnnumberedWakeSet(phrase),{...expected,load:35,basis:"each"},phrase);
  for(const phrase of ["8 reps at 135 pounds?","I plan to do 8 reps at 135 pounds","I did 8 reps at 135 pounds last week",
    "8 reps at the same weight","8 reps at 135 pounds and it was hard","8 reps at 135","8 reps at bodyweight",
    "I got eight reps with 135 pounds?","I got eight reps with 135 pounds yesterday",
    "I got eight reps with 135 pounds then rest","I got eight reps with 135",
    "0 reps at 135 pounds","8 reps at 0 pounds","8 reps at 135 pounds total","8 reps at 135 pounds each?","8 reps at 135 pounds each then rest","8 reps at 135 pounds then rest"])
    assert.equal(G.parseExactUnnumberedWakeSet(phrase),null,phrase);
});


test("generic-looking spoken gym locations need an explicit temporary scope",()=>{
  const parse=RWGuided.temporarySpokenGymLocation;
  assert.deepEqual(parse("I’m at Travel Gym today"),{label:"travel gym"});
  assert.deepEqual(parse("Hey Coach, I am at the Hotel Gym for this workout only."),{label:"hotel gym"});
  for(const text of ["I’m at Travel Gym Annex today","I’m at Travel Gym today and going forward",
    "I'm at Travel Gym today?","I’m at Home Gym","I’m at a different gym today"])
    assert.deepEqual(parse(text),{label:null},text);
  assert.equal(parse("I’m at Holiday Gym today"),null);
});

test("a disconnected Guided mic bridge allows immediate retry without a phantom capture or write", async () => {
  const messages=[], listeners=new Map(), timers=new Map();
  let sequence=0, reachable=false, audioReady=true, writes=0;
  const workout={id:"bridge-fixture",exercises:[{uid:"lift",name:"Bench press",kind:"strength",sets:[{id:"set",t:"n",done:false}]}]};
  const window={RW_NATIVE:{guidedCoach:true,platform:"ios",coachWake:true},location:{hash:"#train"},
    addEventListener:(name,fn)=>listeners.set(name,fn)};
  const document={hidden:false,addEventListener(){},querySelector:()=>null};
  runInNewContext(readFileSync(require.resolve("../public/guided-session.js"),"utf8"),{
    window,document,RWGuided,AbortController,navigator:{language:"en-US"},
    setTimeout(fn,ms){timers.set(++sequence,{fn,ms});return sequence;},clearTimeout(id){timers.delete(id);}
  });
  const options=new Map();
  const S={settings:{coachWakeEnabled:true,guideSpoken:false,units:"lb"}};
  const guide=window.RWGuidedSession.install({
    state:()=>({ACTIVE:workout,S,SERVER:{online:false},restEnd:0}),currentSet:()=>({e:workout.exercises[0],si:0}),setNumber:()=>1,
    workoutTarget:value=>value?.id,restHandoffAudioReady:()=>audioReady,
    sheet:()=>({querySelector(selector){if(!options.has(selector))options.set(selector,{checked:false});return options.get(selector);}}),
    closeSheet(){},render(){},saveState(){},toast(){},esc:x=>x,
    native(message){messages.push(message);return message.type!=="guidedListen"||reachable;},
    completeSet(){writes++;}
  });
  guide.open(); await options.get("#guideStart").onclick();
  const start=messages.length;
  assert.equal(guide.listenFromNativeWake(),false);
  assert.match(guide.controls(),/Couldn’t reach the iPhone microphone/);
  const first=messages.slice(start).find(m=>m.type==="guidedListen");
  assert.equal(first.source,"wake");
  assert.equal([...timers.values()].some(t=>t.ms===18000),false);
  assert.equal(messages.slice(start).some(m=>m.type==="guidedStop"),false);
  reachable=true;
  assert.equal(guide.listenFromNativeWake(),true);
  const second=messages.findLast(m=>m.type==="guidedListen");
  assert.equal(second.source,"wake");
  assert.notEqual(second.id,first.id);
  listeners.get("rw-guided-result")({detail:{id:first.id,text:"eight reps at 135 pounds"}});
  assert.equal(writes,0);
  assert.equal(workout.exercises[0].sets[0].done,false);

  // A brief no-speech callback may try once automatically. If that post
  // fails, do not replace the precise bridge error with a generic hint.
  listeners.get("rw-guided-result")({detail:{id:second.id,notice:"I didn’t hear a clear command. Check in again or type it."}});
  assert.match(guide.controls(),/Trying the microphone once more/);
  const retry=[...timers.entries()].find(([,timer])=>timer.ms===700);
  assert.ok(retry);
  timers.delete(retry[0]);
  reachable=false;
  retry[1].fn();
  assert.match(guide.controls(),/Couldn’t reach the iPhone microphone/);
  assert.equal([...timers.values()].some(t=>t.ms===18000),false);
  reachable=true;
  assert.equal(guide.listenFromNativeWake(),true);
  const third=messages.findLast(m=>m.type==="guidedListen");
  assert.notEqual(third.id,second.id);
  listeners.get("rw-guided-result")({detail:{id:third.id,notice:"I didn’t hear a clear command. Check in again or type it."}});
  assert.match(guide.controls(),/Trying the microphone once more/);
  const cancelled=[...timers.entries()].find(([,timer])=>timer.ms===700);
  assert.ok(cancelled);
  timers.delete(cancelled[0]);
  const beforeCancel=messages.length;
  audioReady=false;
  cancelled[1].fn();
  assert.match(guide.controls(),/Mic off/);
  assert.doesNotMatch(guide.controls(),/Trying the microphone once more/);
  assert.equal(messages.length,beforeCancel,"an audio owner change never starts or stops a microphone");
  assert.equal(writes,0);
  guide.stop();
});

test("remove from this workout resolves one untouched exact exercise without mutating any workout data",()=>{
  const named={uid:"bike",kind:"cardio",name:"Stationary bike",sets:[{id:"r1",done:false}]};
  const recorded={uid:"bench",kind:"strength",name:"Bench press",sets:[{id:"s1",done:true,r:"8",w:"125"}]};
  const workout={id:"sample",programId:"keep",exercises:[recorded,named]};
  const before=JSON.stringify(workout);
  assert.equal(RWGuided.activeRemovalName("Remove stationary bike from this workout."),"stationary bike");
  for(const phrase of ["Remove stationary bike from my program","Remove stationary bike from yesterday's workout","Remove stationary bike from this workout?","Remove stationary bike from this workout and bench"])assert.equal(RWGuided.activeRemovalName(phrase),null);
  assert.deepEqual(RWGuided.exactActiveRemoval(workout,"Stationary Bike"),{index:1,exercise:named});
  assert.equal(RWGuided.exactActiveRemoval(workout,"bike"),null);
  assert.equal(RWGuided.exactActiveRemoval(workout,"Bench press"),null);
  assert.equal(RWGuided.exactActiveRemoval({...workout,restEnd:123},"stationary bike"),null);
  assert.equal(RWGuided.exactActiveRemoval({...workout,phaseTimer:{}},"stationary bike"),null);
  assert.equal(RWGuided.exactActiveRemoval({...workout,exercises:[...workout.exercises,{...named,uid:"extra"}]},"stationary bike"),null);
  assert.equal(RWGuided.exactActiveRemoval({...workout,exercises:[recorded,{...named,sets:[{done:false,dist:"2"}]}]},"stationary bike"),null);
  assert.equal(RWGuided.exactActiveRemoval({...workout,exercises:[named]},"stationary bike"),null);
  assert.equal(JSON.stringify(workout),before);
});

test("Guided remove writer requires the exact visible review and verifies durable readback before updating Plan",async()=>{
  const source=readFileSync(require.resolve("../public/app.js"),"utf8");
  const start=source.indexOf("async function dispatchGuidedAction(action)");
  const end=source.indexOf("  const workout=ACTIVE, ordinaryNext=nextOpenSet();",start);
  assert.ok(start>=0&&end>start);
  const dispatch=runInNewContext(source.slice(start,end)+"}\n dispatchGuidedAction", {
    ACTIVE:{id:"sample",programId:"keep",exercises:[
      {uid:"bench",kind:"strength",name:"Bench press",sets:[{id:"s1",done:true,r:"8"}]},
      {uid:"bike",kind:"cardio",name:"Stationary bike",sets:[{id:"r1",done:false}]}
    ]},
    RWGuided, route:()=>"train", document:{hidden:false,querySelectorAll:()=>[]}, localActiveWrites:false, guidedWrite:false, restEnd:0,
    pausedLiftingRestMs:()=>0, finishingWorkout:false, workoutPhaseWrite:false,equipmentTodayWrite:false,phaseGuideController:null,pendingIntervalSave:false,timerMedia:null,
    pendingSetFeedbackDrafts:()=>[], guide:{pendingExerciseFeedbackDrafts:()=>[]},
    guidedWorkoutKey:w=>JSON.stringify(w),sameJson:(a,b)=>JSON.stringify(a)===JSON.stringify(b),
    render:()=>{},queueOtherWindowRefresh:()=>{refreshes++;},
    RWDB:{guardsActiveWriteLease:true, async compareAndPutActive(expected,next,{lease}){
      if(!lease()||JSON.stringify(durable)!==expected)return false;
      writes++;durable=JSON.parse(JSON.stringify(next));return true;
    },async get(){return staleRead?null:durable;}}
  });
  let durable={id:"sample",programId:"keep",exercises:[
    {uid:"bench",kind:"strength",name:"Bench press",sets:[{id:"s1",done:true,r:"8"}]},
    {uid:"bike",kind:"cardio",name:"Stationary bike",sets:[{id:"r1",done:false}]}
  ]}, writes=0,refreshes=0,staleRead=true;
  const before=JSON.stringify(durable);
  const action={type:"apply_exact_active_removal",name:"stationary bike",exercise:"bike",target:before};
  assert.equal((await dispatch(action)).ok,false);
  assert.equal(writes,0);
  durable.note="newer peer edit";
  assert.equal((await dispatch({...action,guidedReviewVisible:()=>true})).ok,false);
  assert.equal(writes,0);
  durable=JSON.parse(before);
  assert.match((await dispatch({...action,guidedReviewVisible:()=>true})).message,/couldn’t verify/);
  assert.equal(refreshes,1);
  assert.equal(writes,1);
  assert.deepEqual(durable.exercises,[JSON.parse(before).exercises[0]]);
  assert.equal(durable.programId,"keep");
  durable=JSON.parse(before);staleRead=false;
  assert.equal((await dispatch({...action,guidedReviewVisible:()=>true})).ok,true);
  assert.equal((await dispatch({...action,guidedReviewVisible:()=>true})).ok,false);
  assert.equal(writes,2);
});

for(const withFile of [false,true])test("owned Guided Shortcut confirms only a completed exact exercise removal review "+(withFile?"with unchanged file":"without music"),async()=>{
  const listeners=new Map(),options=new Map(),captures=[],speech=[],writes=[];
  const workout={id:"voice-removal",start:1,exercises:[
    {uid:"keep",name:"Bench press",kind:"strength",sets:[{id:"set-a",done:true}]},
    {uid:"remove",name:"Dumbbell curl",kind:"strength",sets:[{id:"set-b",done:false}]}
  ]};
  const S={settings:{guideSpoken:true,guideConfirmationMic:true,deviceRoutineReadback:true},voiceEngine:"device"};
  let speakOk=true,restEnd=0,offset=0,epoch=0,playing=true,selected=true;
  class Clock extends Date{static now(){return Date.now()+offset;}}
  const window={RW_NATIVE:{guidedCoach:true,platform:"ios"},ReactNativeWebView:{postMessage(){}},location:{hash:"#train"},
    addEventListener:(name,fn)=>listeners.set(name,fn),SpeechSynthesisUtterance:class{constructor(text){this.text=text;}},
    speechSynthesis:{getVoices:()=>[{localService:true,lang:"en-US"}],cancel(){},speak(u){
      speech.push(u.text);
      queueMicrotask(()=>speakOk?u.onend?.():u.onerror?.());
    }}};
  const document={hidden:false,addEventListener(){},querySelector:()=>null};
  runInNewContext(readFileSync(require.resolve("../public/guided-session.js"),"utf8"),{window,document,RWGuided,AbortController,
    navigator:{language:"en-US"},Date:Clock,setTimeout,clearTimeout,setInterval,clearInterval});
  const guide=window.RWGuidedSession.install({
    state:()=>({ACTIVE:workout,S,SERVER:{online:false},restEnd}),
    currentSet:()=>({e:workout.exercises[1],si:0}),setNumber:()=>1,workoutTarget:w=>JSON.stringify(w),lastLoggedSet:()=>null,
    captureActiveRemovalFileMusic:()=>{const own=epoch;return withFile?()=>S.voiceEngine==="device"&&playing&&selected&&own===epoch:null;},
    activeRemovalVoiceLabel:(_,__,file)=>!restEnd&&(!withFile||file?.()===true),optionalWorkoutCueAudioReady:()=>!withFile,
    sheet:()=>({querySelector(k){if(!options.has(k))options.set(k,{checked:["#guideSpoken","#guideConfirmationMic"].includes(k)});return options.get(k);}}),
    closeSheet(){},render(){},saveState(){},toast(){},esc:x=>x,
    native(m){if(m.type==="guidedListen")captures.push(m.id);return true;},
    dispatchAction(action){assert.equal(action.guidedReviewVisible(),true);writes.push(action);return {ok:true,message:"Removed."};}
  });
  const flush=()=>new Promise(r=>setImmediate(r));
  guide.open();await options.get("#guideStart").onclick();await flush();
  async function shortcut(text,notice){
    offset+=text.startsWith("Remove ")?16000:2100;
    const count=captures.length;
    listeners.get("rw-guided-wake")();
    assert.equal(captures.length,count+1);
    const id=captures.at(-1);
    listeners.get("rw-guided-result")({detail:{id,text,...(notice?{notice}:{})}});
    await flush();await flush();
    return id;
  }
  const request="Remove Dumbbell curl from this workout", confirm="confirm this exercise removal";
  await guide.submit(request);
  await shortcut(confirm);
  assert.equal(writes.length,0,"a typed review cannot be confirmed by native Shortcut");
  speakOk=false;
  await shortcut(request);
  await shortcut(confirm);
  assert.equal(writes.length,0,"failed local speech cannot arm voice approval");
  speakOk=true;
  await shortcut(request);
  assert.match(speech.at(-1),/confirm, followed by the words this exercise removal/);
  await shortcut("yes");
  assert.equal(writes.length,0);
  await shortcut(confirm);
  assert.equal(writes.length,0,"ambiguous reply retires the spoken review");
  await shortcut(request);
  await shortcut(confirm,"Voice check-in was interrupted.");
  assert.equal(writes.length,0);
  await shortcut(request);
  listeners.get("rw-private-physical-readback-revoke")();
  await shortcut(confirm);
  assert.equal(writes.length,0,"peer edit revokes the lease");
  if(withFile){
    for(const revoke of [()=>{epoch++;},()=>{playing=false;},()=>{selected=false;},()=>{S.voiceEngine="another";}]){
      await shortcut(request);
      revoke();
      const count=captures.length;
      listeners.get("rw-guided-wake")();
      assert.equal(captures.length,count,"revoked file cannot start a confirmation capture");
      assert.equal(writes.length,0);
      playing=true;selected=true;S.voiceEngine="device";
    }
  }
  await shortcut(request);
  const approved=await shortcut(confirm);
  assert.equal(writes.length,1);
  assert.equal(writes[0].spokenActiveRemoval,true);
  assert.equal(writes[0].activeRemovalFileLease?.()??false,withFile);
  assert.match(speech.at(-1),/Removed the exercise/);
  listeners.get("rw-guided-result")({detail:{id:approved,text:confirm}});
  await shortcut(confirm);
  assert.equal(writes.length,1,"replay cannot repeat approval");
  guide.stop();
});

test("durable opt-out and foreground lease gate spoken removal in the real DB writer",async()=>{
  const fs=require("node:fs"),fixture={};
  let row={id:"exact"}, saved, writes=0;
  const database={transaction(){
    const tx={objectStore(){return {
      get(key){const request={result:key==="active"?row:saved};queueMicrotask(()=>request.onsuccess?.());return request;},
      put(value){writes++;row=value;const request={};queueMicrotask(()=>request.onsuccess?.());return request;}
    };}};
    setImmediate(()=>tx.oncomplete?.());
    return tx;
  }};
  const indexedDB={open(){const request={result:database};queueMicrotask(()=>request.onsuccess?.());return request;}};
  new Function("window","BroadcastChannel","indexedDB",fs.readFileSync(require.resolve("../public/db.js"),"utf8"))(fixture,undefined,indexedDB);
  const write=(lease,policy=true)=>fixture.RWDB.compareAndPutActive(JSON.stringify({id:"exact"}),{id:"exact",removed:true},
    {lease,requireSpokenActiveRemovalPolicy:policy});
  const opted={guideSpoken:true,guideConfirmationMic:true,deviceRoutineReadback:true};
  for(const change of [{guideConfirmationMic:false},{deviceRoutineReadback:false},{deviceVoiceFallback:false},{coachMicMuted:true}]){
    saved={settings:{...opted,...change}};assert.equal(await write(()=>true),false);
  }
  saved={settings:opted};
  assert.equal(await write(()=>false),false);
  assert.equal(writes,0);
  assert.equal(await write(()=>true,"local-file"),false);
  saved.voiceEngine="device";
  assert.equal(await write(()=>true,"local-file"),true);
  assert.equal(writes,1);
  const round=(lease,policy=true)=>fixture.RWDB.compareAndPutActive(JSON.stringify({id:"exact"}),{id:"exact",addedRound:true},
    {lease,requireDeviceSpokenWorkoutApproval:policy});
  row={id:"exact"};
  for(const change of [{guideConfirmationMic:false},{deviceRoutineReadback:false},{deviceVoiceFallback:false},{coachMicMuted:true},{guideQuiet:true}]){
    saved={voiceEngine:"device",settings:{...opted,...change}};assert.equal(await round(()=>true),false);
  }
  saved={voiceEngine:"coral",settings:opted};assert.equal(await round(()=>true),false);
  saved={voiceEngine:"device",settings:opted};
  assert.equal(await round(()=>false),false);
  assert.equal(await round(()=>true,"local-file"),false);
  assert.equal(writes,1);
  assert.equal(await round(()=>true),true);
  assert.equal(writes,2);
});

test("wake can review an exact completed set with an explicit leading completion phrase",()=>{
  const parse=RWGuided.parseExactUnnumberedWakeSet;
  const phrase="I finished my set, I did eight reps at 135 pounds";
  assert.deepEqual(parse(phrase,{allowCompletedSetLead:true}),{type:"set",reps:8,load:135,unit:"lb",bodyweight:false});
  assert.equal(parse(phrase),null,"the practice parser stays unchanged");
  for(const text of [phrase+"?",phrase+" yesterday",phrase+" then rest",phrase+" and it was hard",
                     "I finished my set, I plan to do eight reps at 135 pounds",
                     "I finished my set, I did eight reps at 135",
                     "I finished the set, I did eight reps at 135 pounds"])
    assert.equal(parse(text,{allowCompletedSetLead:true}),null,text);
});

test("a successful phase chime does not authorize device fallback over observed workout music",async()=>{
  const source=readFileSync(require.resolve("../public/guided-session.js"),"utf8");
  const start=source.indexOf("    function capturePhaseTimerHandoff"),end=source.indexOf("    function captureNaturalRestHandoff",start);
  assert.ok(start>=0&&end>start);
  for(const [phase,engine,observed,exactFile,wantSpeech] of [
    ["warmup","coral",true,false,false],["cooldown","coral",true,false,false],
    ["warmup","device",true,true,true],["cooldown","device",true,true,true],["warmup","coral",false,false,true]
  ]){
    const spoken=[], written=[], now=Date.now(), row={}, workout={phaseTimer:{phase}},
      next=phase==="warmup"?{e:{sets:[row]},si:0}:null, S={voiceEngine:engine,settings:{guideSpoken:true,deviceRoutineReadback:true}};
    const capture=runInNewContext("let naturalRestHandoffAudio;\n"+source.slice(start,end)+"\ncapturePhaseTimerHandoff",{
      state:()=>({ACTIVE:workout,S}),session:{spoken:true},routeEpoch:1,currentSet:()=>next,
      enabled:()=>true,resting:()=>false,currentPrompt:()=>null,document:{hidden:false,querySelector:()=>null},
      window:{location:{hash:"#train"}},phaseCueVisitStarted:now-100,describe:()=>"Next up, Bench press.",
      api:{captureDeviceVoiceOverLocalMusic:()=>exactFile?()=>true:null,warmupHandoffAudioReady:()=>true,
        cueExerciseName:()=>"Bench press",workoutMusicObservedPlaying:()=>observed},
      status:line=>written.push(line),nativeRoutineCueUntil:0,request:null,audio:null,steadyHandoffAudio:null,clipKey:()=>null,
      selectedEffortCacheAllowed:()=>false,clipCache:new Map(),restPhoneReadbackEnabled:()=>true,
      AbortController,setInterval,clearInterval,speakOnDevice:async text=>{spoken.push(text);return true;}
    });
    capture(()=>true,now)();
    await new Promise(setImmediate);
    assert.match(written[0],/timer’s up/);
    assert.equal(spoken.length,wantSpeech?1:0,[phase,engine,observed,exactFile].join("/"));
  }
});

test("future weight-only decoder requires one bounded word quantity and exact unit",()=>{
  const parse=RWGuided.parseExactSpokenWeightWords;
  assert.equal(parse("one hundred and thirty-five lb"),"135 lb");
  assert.equal(parse("eighty-five kg"),"85 kg");
  for(const bad of ["135 lb","zero lb","one hundred and lb","two hundred or fifty lb","fifty","fifty lb and eight reps","fifty kg today","fifty lb or sixty lb"])
    assert.equal(parse(bad),null,bad);
});


test("paired round preview proves two equal members and preserves the next exact row",()=>{
  const row=id=>({id,t:"n",done:false,w:"",u:"lb"});
  const a={uid:"a",group:"g",kind:"strength",target:{sets:2},sets:[row("a1"),row("a2")]};
  const b={uid:"b",group:"g",kind:"strength",target:{sets:"2"},sets:[row("b1"),row("b2")]};
  const other={uid:"other",kind:"strength",sets:[row("other1")]};
  const members=[{ei:1,uid:"a"},{ei:2,uid:"b"}], exercises=[other,a,b];
  Object.assign(a.sets[0],{done:true,at:100});
  Object.assign(b.sets[0],{done:true,at:200});
  const snapshot=JSON.stringify(exercises);
  assert.deepEqual(RWGuided.pairedRoundAddition(exercises,2),
    {group:"g",members,rounds:2,after:3,next:{exercise:"a",set:"a2"}});
  assert.equal(JSON.stringify(exercises),snapshot);
  Object.assign(a.sets[1],{done:true,at:300});
  Object.assign(b.sets[1],{done:true,at:400});
  assert.deepEqual(RWGuided.pairedRoundAddition(exercises,1),
    {group:"g",members,rounds:2,after:3,next:null});
  b.target.sets=1;
  assert.equal(RWGuided.pairedRoundAddition(exercises,1),null,"mismatched saved target");
  b.target.sets=2;
  assert.equal(RWGuided.pairedRoundAddition(exercises,0),null,"not a pair member");
  b.sets[0].id="a1";
  assert.equal(RWGuided.pairedRoundAddition(exercises,1),null,"duplicate row identity");
});

test("paired round preview fails closed for malformed, unsafe and full pairs",()=>{
  const member=(uid,len)=>({uid,kind:"strength",group:"g",target:{sets:len},
    sets:Array.from({length:len},(_,i)=>({id:uid+i,t:"n",done:false}))});
  assert.equal(RWGuided.pairedRoundAddition([member("a",100),member("b",100)],0),null);
  assert.equal(RWGuided.pairedRoundAddition([member("a",3),member("b",2)],0),null);
  assert.equal(RWGuided.pairedRoundAddition([member("a",2),{...member("b",2),sides:true}],0),null);
  assert.equal(RWGuided.pairedRoundAddition([member("a",2),{...member("b",2),feedback:{effort:"pain"}}],0),null);
  assert.equal(RWGuided.pairedRoundAddition([member("a",2),member("b",2),member("c",2)],0),null);
});

test("everyday workout phrasings map to the exact commands (AI Coach directive, logging)", () => {
  for (const [input, want] of [
    ["log 5 reps at 225", {type:"set", reps:5, load:225}], ["Log 225 for 5", {type:"set", reps:5, load:225}],
    ["I only got six", {type:"set", reps:6}], ["got 8", {type:"set", reps:8}],
    ["Actually that was 12, not 10", {type:"update_set", value:"12"}], ["actually 12 reps", {type:"update_set", value:"12"}],
    ["undo that last set", {type:"undo_last_set"}], ["Undo my last set", {type:"undo_last_set"}],
  ]) {
    const got = RWGuided.parse(input);
    for (const [k, v] of Object.entries(want)) assert.equal(got[k], v, `${input}: ${k}`);
  }
  // Deliberately unmapped: which timer, or the rest of the workout.
  for (const input of ["Skip the timer", "Pause the timer", "Skip the rest"]) assert.ok(!/rest_timer$/.test(RWGuided.parse(input).type), input);
});

test("weight steps for the current lift (voice and typed)", () => {
  for (const [input, delta, unit] of [["add five pounds",5,"lb"],["Put another five pounds on there",5,"lb"],["take 10 pounds off",-10,"lb"],
    ["Hey coach, add 2.5 kg",2.5,"kg"],["drop five",-5,null],["add ten more pounds",10,"lb"]])
    assert.deepEqual(RWGuided.parse(input), {type:"adjust_open_load", delta, unit}, input);
  for (const input of ["add five pounds each side","add a set","add five minutes of cardio","add 5 reps"])
    assert.notEqual(RWGuided.parse(input).type, "adjust_open_load", input);
});

test("everyday timer phrasing starts a rest of the stated length",()=>{
  for(const [words,seconds] of [["Start a 2 minute timer",120],["set a timer for 90 seconds",90],["Start a two-minute timer",120],
    ["start a rest timer for 2 minutes",120],["rest 2 minutes",120],["start a 90 second rest",90]])
    assert.deepEqual(RWGuided.parse(words),{type:"start_rest_timer",seconds},words);
  assert.equal(RWGuided.parse("start a 10 minute timer").type,"invalid_rest");
  assert.equal(RWGuided.parse("start a timer").type,"question");
});

test("history of one lift in everyday words names the lift",()=>{
  for(const [words,exercise] of [["What did I squat last time?","squat"],["how much did I bench last week","bench"],
    ["What weight did I use on bench press last time","bench press"],["last time on deadlifts","deadlifts"]])
    assert.deepEqual(RWGuided.parse(words),{type:"get_exercise_history",exercise},words);
  assert.deepEqual(RWGuided.parse("what did I lift last time"),{type:"get_exercise_history"});
});

test("a bare rep count logs the next set like 'I did N'",()=>{
  assert.deepEqual(RWGuided.parse("8 reps"),RWGuided.parse("I did 8"));
  assert.deepEqual(RWGuided.parse("twelve reps"),RWGuided.parse("I did twelve"));
  assert.equal(RWGuided.parse("more reps").type,"question");
});

test("everyday answers to 'how did that feel?' map to effort; requests and vague words don't (owner report 2026-12-22)", () => {
  const G = require("../public/guided-coach.js");
  const cases = {"felt great":"right","heavy":"hard","light":"easy","solid":"right","brutal":"hard","challenging":"right",
    "that was rough":"hard","two more in the tank":"right","I could have done 2 more":"right","one more in the tank":"hard",
    "could have done 5 more":"easy","0 left":"hard","felt strong":"right","it was tough":"hard","really heavy today":"hard",
    "alright":"right","not bad":"right","good":"right","too easy":"easy"};
  for (const [text, effort] of Object.entries(cases)) {
    assert.strictEqual(G.parseFeedback(text).effort, effort, text);
    if (!["good","too easy","it was tough"].includes(text)) assert.ok(G.everydayEffort(text), text);
  }
  for (const text of ["meh","swap to dumbbells","I want a heavier weight","great job coach can you add a set","skip"]) {
    assert.strictEqual(G.everydayEffort(text), false, text);
  }
  assert.ok(G.recurringCues.includes("Feedback skipped.") && G.recurringCues.includes("I didn’t catch how it felt. Nothing was saved."));
});
