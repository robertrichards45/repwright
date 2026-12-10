// RW-06.01 natural-language variants, RW-08.03 false activations, RW-09.03 quiet/mute phrasings.
const test = require("node:test");
const assert = require("node:assert");
const G = require("../public/guided-coach.js");

const cases = {
  "did 8 at 135": {type:"set", reps:8, load:135, unit:null},
  "log 135 for 8": {type:"set", reps:8, load:135, unit:null},
  "8 reps at 135 pounds": {type:"set", reps:8, load:135, unit:"lb"},
  "I did 8 reps at 60 kg": {type:"set", reps:8, load:60, unit:"kg"},
  "undo that": {type:"undo_last_set"},
  "scratch that last set": {type:"undo_last_set"},
  "too heavy": {type:"effort", easy:false},
  "that was too light": {type:"effort", easy:true},
  "my shoulder hurts": {type:"record_effort", value:"pain"},
  "that hurt": {type:"record_effort", value:"pain"},
  "pain in my knee": {type:"record_effort", value:"pain"},
  "give me 30 more seconds": {type:"extend_rest_timer", seconds:30},
  "2 more minutes": {type:"extend_rest_timer", seconds:120},
  "be quiet": {type:"pause_coach"},
  "mute": {type:"mute_coach_mic"},
  "stop listening": {type:"mute_coach_mic"},
  "yes": {type:"confirm"}, "yeah": {type:"confirm"}, "go ahead": {type:"confirm"},
  "no": {type:"cancel"}, "nope": {type:"cancel"}, "leave it": {type:"cancel"},
  "hey coach, did 8 at 135": {type:"set", reps:8, load:135},
  "ok coach undo that": {type:"undo_last_set"},
};

test("everyday phrasings map to the same commands", () => {
  for (const [text, want] of Object.entries(cases)) {
    const got = G.parse(text);
    for (const [k, v] of Object.entries(want)) assert.deepStrictEqual(got[k], v, `${text} → ${k}`);
  }
});

test("false activations are ignored, not sent to the AI", () => {
  for (const text of ["", "um", "uhh", "hmm", "hey coach", "ok coach", "coach", "Hey coach."]) {
    assert.strictEqual(G.parse(text).type, "ignore", JSON.stringify(text));
  }
});

test("real questions still reach the coach, and pain questions are not logged as pain", () => {
  for (const text of ["does squatting hurt my knees", "what should I eat for dinner", "how many sets left"]) {
    assert.strictEqual(G.parse(text).type, "question", text);
  }
});

test("out-of-range values are rejected rather than guessed", () => {
  assert.strictEqual(G.parse("give me 20 more minutes").type, "invalid_rest");
  assert.notStrictEqual(G.parse("did 500 at 135").type, "set");
  assert.notStrictEqual(G.parse("did 8 at 5000").type, "set");
});


test("native wake detection uses the exact renamed Coach phrase, final high-confidence recognition only", async () => {
  const {coachWakeMatches:match} = await import("../mobile/coach-wake.ts");
  const examples = [
    ["Coach","Hey Coach",true,.99,true],["Steve","hey steve!",true,.92,true],
    ["Jerome","Hey Jerome",true,.85,true],["Jaquan","hey jaquan",true,.91,true],
    ["Steve","Hey Coach",true,.95,false],["Coach","coach",true,.98,false],
    ["Coach","hey coach what is my workout",true,.99,false],
    ["Coach","I said hey coach",true,.99,false],["Coach","Hey coach",false,.98,false],
    ["Coach","hey coach",true,.60,false],["Coach","hey coach",true,-1,false],
    ["Coach","hey coach",true,NaN,false],["Coach","hey coach",true,1.1,false],
    ["Coach","hey coat",true,.99,false],["","hey coach",true,.99,true],
    ["Coach!","hey coach",true,.99,false]
  ];
  for (const [name,words,final,confidence,want] of examples)
    assert.strictEqual(match(name,words,final,confidence),want,JSON.stringify([name,words,final,confidence]));
});

test("app-wide wake bridge rejects stale events and yields to microphone, guide and modal ownership", () => {
  const source = require("node:fs").readFileSync(require("node:path").join(__dirname,"../public/app.js"),"utf8");
  const start=source.indexOf("let coachWakeLease=");
  const end=source.indexOf("let fpObs =",start);
  assert.ok(start>=0&&end>start);
  const make = new Function("name", `
    let appLoaded=true,nativeGuidedCaptureId=null,now=1000000,opens=0,modal=false,busy=false;
    const events={},calls=[],statusNode={textContent:""};
    const window={RW_NATIVE:{coachWake:true},addEventListener:(n,cb)=>events[n]=cb};
    const document={hidden:false,activeElement:null,getElementById:()=>statusNode,querySelector:()=>modal?{}:null,addEventListener:(n,cb)=>events[n]=cb};
    const S={settings:{coachName:name,coachWakeEnabled:true,coachMicMuted:false}};
    const cnameOf=()=>S.settings.coachName;
    const Date={now:()=>now},guide={wakeAvailable:()=>!busy};
    const native=m=>{calls.push(m);return true;},toast=()=>{},liveCoach=()=>{opens++;modal=true;};
    ${source.slice(start,end)}
    return {calls,S,window,document,statusNode,sync:syncCoachWake,ev:detail=>events["rw-coach-wake-result"]({detail}),
      modal:v=>modal=v,busy:v=>busy=v,advance:()=>now+=3000,opens:()=>opens};
  `);
  const x=make("Steve");x.sync();
  const first=x.calls.at(-1);
  assert.strictEqual(first.name,"Steve");assert.strictEqual(first.enabled,true);
  x.sync();assert.strictEqual(x.calls.length,1);
  assert.match(x.statusNode.textContent,/Paused or starting/);
  x.ev({id:"stale",state:"listening"});assert.match(x.statusNode.textContent,/Paused or starting/);
  x.ev({id:first.id,state:"listening"});assert.match(x.statusNode.textContent,/Listening for/);assert.strictEqual(x.opens(),0);
  x.ev({id:first.id,state:"paused"});assert.match(x.statusNode.textContent,/Paused or starting/);
  x.ev({id:first.id,state:"other"});assert.strictEqual(x.opens(),0);
  x.ev({id:"stale"});assert.strictEqual(x.opens(),0);
  x.ev({id:first.id});assert.strictEqual(x.opens(),1);
  x.ev({id:first.id});assert.strictEqual(x.opens(),1);
  x.advance();x.modal(false);x.S.settings.coachName="Jerome";x.sync();
  assert.strictEqual(x.calls.at(-1).name,"Jerome");
  x.S.settings.coachMicMuted=true;x.sync();assert.strictEqual(x.calls.at(-1).enabled,false);
  x.S.settings.coachMicMuted=false;x.busy(true);x.sync();assert.strictEqual(x.calls.at(-1).enabled,false);
  x.busy(false);x.sync();x.document.activeElement={matches:()=>true};x.sync();assert.strictEqual(x.calls.at(-1).enabled,false);
  x.document.activeElement=null;x.sync();x.document.hidden=true;x.sync();assert.strictEqual(x.calls.at(-1).enabled,false);
});
