"use strict";
// Talk to Coach on the watch, server side: speech to text, one structured decision, safety without the AI.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {watchCoachTurn, parseDecision, cleanState, RED_FLAG} = require("../watch-coach");
const { featureSwitches } = require("../feature-switches");

const live = {workout:"Upper A", exercise:"Bench press", set:2, sets:4, reps:8, weight:185, unit:"lb", canLog:true, active:true, coach:"Max"};

test("a spoken set becomes one checked log_set action; numbers only when said", async () => {
  let seen;
  const complete = async payload => { seen = payload; return '{"action":"log_set","reps":6,"weight":175.3,"reply":"Nice work, keep the bar path tight."}'; };
  const r = await watchCoachTurn({text:"did six at one seventy five", state:live}, {complete});
  // The AI read 175.3; the person said 175, and 175 is what is logged (never the AI's rounding).
  assert.deepEqual(r.action, {type:"log_set", reps:6, weight:175});
  assert.equal(r.heard, "did six at one seventy five");
  assert.match(seen.system, /"exercise":"Bench press"/);
  assert.equal(seen.json, true);
  const plain = parseDecision('{"action":"log_set","reply":"Good set."}', cleanState(live));
  assert.deepEqual(plain.action, {type:"log_set"}, "no numbers said: the planned values are used");
});

test("the AI can't log, finish or skip without an active loggable set, or start a second workout", () => {
  const idle = cleanState({canStart:true, today:"Upper A"});
  assert.equal(parseDecision('{"action":"log_set","reps":8,"reply":"x"}', idle).action.type, "none");
  assert.equal(parseDecision('{"action":"finish","reply":"x"}', idle).action.type, "none");
  assert.equal(parseDecision('{"action":"start","reply":"Let\'s go."}', idle).action.type, "start");
  assert.equal(parseDecision('{"action":"start","reply":"x"}', cleanState(live)).action.type, "none");
  assert.equal(parseDecision('{"action":"log_set","reps":500,"weight":-4,"reply":"x"}', cleanState(live)).action.reps, undefined);
  assert.equal(parseDecision('{"action":"delete_everything","reply":"x"}', cleanState(live)).action.type, "none");
  assert.equal(parseDecision("not json", cleanState(live)).action.type, "none");
});

test("warning signs get the stop-and-call answer without the AI and never log a set", async () => {
  let called = false;
  const complete = async () => { called = true; return '{"action":"log_set","reply":"Keep going!"}'; };
  for (const words of ["my chest is tight", "I feel dizzy", "my left arm went numb", "my heart is pounding"]) {
    const r = await watchCoachTurn({text:words, state:live}, {complete});
    assert.equal(r.action.type, "none"); assert.match(r.reply, /911/); assert.equal(r.safety, true);
  }
  assert.equal(called, false);
  assert.ok(!RED_FLAG.test("done, that felt easy"));
});

test("audio is transcribed with the on-screen names as hints; bad audio is refused before any paid call", async () => {
  let form, url;
  const request = async (u, init) => { url = u; form = init.body; return {ok:true, json:async () => ({text:"log it"})}; };
  const usage = [];
  const r = await watchCoachTurn({audio:Buffer.from("fake m4a bytes").toString("base64"), state:live},
    {provider:{name:"openai", key:"k"}, request, complete:async () => '{"action":"log_set","reply":"Good."}', onUsage:e => usage.push(e)});
  assert.equal(url, "https://api.openai.com/v1/audio/transcriptions");
  assert.match(form.get("prompt"), /Bench press/);
  assert.equal(r.heard, "log it"); assert.equal(r.action.type, "log_set");
  assert.equal(usage[0].feature, "watch-transcribe"); assert.equal(usage[0].status, "completed");
  await assert.rejects(watchCoachTurn({audio:"not*base64", state:live}, {request:() => assert.fail("no call")}), /Invalid audio/);
  const quiet = await watchCoachTurn({text:"   ", state:live}, {complete:() => assert.fail("no call")});
  assert.equal(quiet.action.type, "none");
});

test("the watch voice route has its own kill switch", () => {
  const sw = featureSwitches({RW_DISABLED_FEATURES:"watch-voice"});
  assert.equal(sw.blocks("/api/watch-coach", {}), "watch-voice");
  assert.equal(featureSwitches({}).blocks("/api/watch-coach", {}), null);
});

test("a set is never logged with numbers the person didn't say (Dot's voice set-logging finding)", async () => {
  const turn = async (said, ai) => watchCoachTurn({text:said, state:live}, {complete: async () => JSON.stringify({action:"log_set", reply:"Nice.", ...ai})});
  // The AI changed the reps or the weight, or dropped a number that was said: nothing is logged, the person is asked again.
  for (const [said, ai] of [["got 6", {reps:8}], ["did 6 at 175", {reps:6, weight:165}], ["got 6", {}], ["6 at 175", {reps:6}],
                            ["did 6 at 175", {reps:6, weight:177}]]) {
    const r = await turn(said, ai);
    assert.equal(r.action.type, "none", `${said} → ${JSON.stringify(ai)}`);
    assert.match(r.reply, /nothing was logged/i);
  }
  // A spoken unit that isn't the set's unit is not saved as the wrong unit.
  const kilos = await turn("8 at 100 kilos", {reps:8, weight:100});
  assert.equal(kilos.action.type, "none");
  assert.match(kilos.reply, /That set is in lb, but I heard kg/);
  // Numbers that are said correctly still log, in digits or words; a set number or RIR isn't a load.
  for (const [said, ai, want] of [["got 6", {reps:6}, {reps:6}], ["one seventy five for five", {reps:5, weight:175}, {reps:5, weight:175}],
                                  ["that was set 2, 8 reps", {reps:8}, {reps:8}], ["225x5", {reps:5, weight:225}, {reps:5, weight:225}],
                                  ["done", {}, {}], ["eight reps, two RIR", {reps:8}, {reps:8}]]) {
    const r = await turn(said, ai);
    assert.deepEqual(r.action, {type:"log_set", ...want}, said);
  }
});

// Owner report 2026-12-22: every watch request failed with 502. The answer now has room (some models reason before
// the short JSON) and one retry when it comes back incomplete; failures carry the step and provider status for the log.
test("an incomplete answer is retried once, with a larger token limit, and works outside a workout", async () => {
  let calls = 0, seen;
  const complete = async payload => {
    seen = payload; calls++;
    if (calls === 1) throw Object.assign(new Error("The AI provider didn’t return a complete answer. Try a shorter request."), {status:502});
    return '{"action":"none","reply":"Rest days still count. Walk, stretch, and sleep well."}';
  };
  const r = await watchCoachTurn({text:"what should I do today", state:{canStart:false}}, {complete});
  assert.equal(calls, 2);
  assert.ok(seen.maxTokens >= 600);
  assert.match(seen.system, /during a workout or at any other time/);
  assert.equal(r.action.type, "none");
  assert.match(r.reply, /Rest days/);
});

test("a second incomplete answer, or a rate limit, fails with the step named; rate limits aren't retried", async () => {
  let calls = 0;
  const incomplete = async () => { calls++; throw Object.assign(new Error("didn’t return a complete answer"), {status:502}); };
  await assert.rejects(watchCoachTurn({text:"hi", state:{}}, {complete:incomplete}), e => e.stage === "answer-retry");
  assert.equal(calls, 2);
  calls = 0;
  const limited = async () => { calls++; throw Object.assign(new Error("rate-limited"), {status:429}); };
  await assert.rejects(watchCoachTurn({text:"hi", state:{}}, {complete:limited}), e => e.stage === "answer" && e.status === 429);
  assert.equal(calls, 1);
});

test("a transcription rejection carries the provider status and error code, never the audio", async () => {
  const request = async () => ({ok:false, status:400, json:async () => ({error:{code:"unsupported_format", message:"secret detail"}})});
  await assert.rejects(watchCoachTurn({audio:"AAAA", state:{}}, {provider:{key:"k"}, complete:async () => "{}", request}),
    e => e.stage === "transcribe" && e.providerStatus === 400 && e.providerCode === "unsupported_format" && e.status === 502 && !/secret/.test(JSON.stringify(e)));
});

test("the input message itself asks for JSON (OpenAI's JSON mode rejects requests whose messages don't say JSON)", async () => {
  let seen;
  await watchCoachTurn({text:"what's my workout today", state:{}}, {complete:async p => { seen = p; return '{"action":"none","reply":"Upper A."}'; }});
  assert.equal(seen.json, true);
  assert.match(seen.messages.map(m => m.content).join(" "), /JSON/);
  assert.match(seen.messages[0].content, /what's my workout today/);
});

// Owner 2026-12-23: talking to Coach on the watch shouldn't need the iPhone app open. The iPhone keeps a short plan
// summary on the watch; the watch sends it with the question, so the server's Coach can answer schedule questions.
test("schedule questions are answered from the plan summary the watch sends", async () => {
  let seen;
  const brief = "Today: Upper A: Bench press, Row, Overhead press\nThis week's plan: Upper A · Lower A · Upper B · Lower B (1 of 4 workouts done)";
  const r = await watchCoachTurn({text:"what's on the schedule for today", state:{canStart:true, today:"Upper A", brief}},
    {complete: async payload => { seen = payload; return '{"action":"none","reply":"Upper A: bench, rows and overhead press."}'; }});
  assert.match(seen.system, /Bench press, Row, Overhead press/);
  assert.match(seen.system, /answered from brief/);
  assert.equal(r.action.type, "none");
  assert.match(r.reply, /Upper A/);
  const s = cleanState({brief:"x".repeat(2000)});
  assert.equal(s.brief.length, 700);
});

// Owner report 2026-12-23: "What's on the schedule for today?" waited on a sleeping iPhone app and then failed with
// "Coach did not confirm a reply". Questions are answered on the watch; only what the AI marks phone:true goes to the
// iPhone's full Coach (with the watch reply as the fallback).
test("only requests the AI marks phone:true go to the iPhone; questions are answered on the watch", async () => {
  const brief = "Today: Upper A: Bench press, Row\nThis week's plan: Upper A · Lower A";
  const ask = async (text, raw) => { let seen; const r = await watchCoachTurn({text, state:{brief}}, {complete: async p => { seen = p; return raw; }}); return {r, seen}; };
  const schedule = await ask("what's on the schedule for today", '{"action":"none","phone":false,"reply":"Upper A: bench press and rows."}');
  assert.equal(schedule.r.phone, undefined, "answered on the watch");
  assert.match(schedule.seen.system, /set "phone": true/);
  assert.match(schedule.seen.system, /Answer everything else yourself with phone false/);
  const swap = await ask("swap bench for incline dumbbell press", '{"action":"none","phone":true,"reply":"Do that swap on your iPhone."}');
  assert.equal(swap.r.phone, true);
  assert.match(swap.r.reply, /iPhone/, "the fallback if the iPhone can't answer");
  // phone only rides with "none": a workout control is always done on the watch.
  const r = parseDecision('{"action":"pause","phone":true,"reply":"Paused."}', {active:true});
  assert.equal(r.action.type, "pause"); assert.equal(r.phone, undefined);
});

test("the server voices watch answers unless they're handed to the iPhone; older watch builds keep the old rule", () => {
  const server = fs.readFileSync(path.join(__dirname, "..", "server.js"), "utf8");
  assert.match(server, /const phoneAnswers = body\.phone === true && \(result\.action\?\.type \|\| "none"\) === "none" && !result\.safety && result\.checked == null &&\s*\(body\.route !== "ai" \|\| result\.phone === true\);/);
  const swift = fs.readFileSync(path.join(__dirname, "..", "mobile", "targets", "watch", "VoiceCoach.swift"), "utf8");
  assert.match(swift, /body\["route"\] = "ai"/);
  assert.match(swift, /json\["phone"\] as\? Bool == true, json\["safety"\] as\? Bool != true,/);
});

// Owner report 2026-12-23: "what's the plan for today" came back as only "Legs B". Watch answers were capped at 140
// characters with no lists, so the exercises didn't fit. A workout's exercises are now read out by name.
test("asked what's in a workout, the watch names its exercises from the plan summary", async () => {
  const brief = "Today: Legs B: Back squat, Romanian deadlift, Leg press, Walking lunge, Lying leg curl, Standing calf raise\nThis week's plan: Upper A · Legs A · Upper B · Legs B (3 of 4 workouts done)";
  let seen;
  const long = "Legs B today: back squat, Romanian deadlift, leg press, walking lunge, lying leg curl and standing calf raise. About 55 minutes, and it's your last one this week.";
  const r = await watchCoachTurn({text:"what's the plan for today", state:{brief, today:"Legs B", canStart:true}},
    {complete: async p => { seen = p; return JSON.stringify({action:"none", phone:false, reply:long}); }});
  assert.match(seen.system, /name its exercises from brief in order/);
  assert.match(seen.system, /Never answer with only the workout's name when brief lists its exercises/);
  assert.equal(r.reply, long, "a full exercise list isn't cut off");
  assert.ok(parseDecision(JSON.stringify({action:"none", reply:"x".repeat(500)}), {}).reply.length <= 360);
});

// Owner report 2026-12-23: on a rest day the watch said today was "Legs B". The watch sends the next workout's name
// as "today"; with a plan summary it is left out, and the summary says today is a rest day.
test("on a rest day, Coach is told today has no workout and isn't handed the next workout as today's", async () => {
  const brief = "Today (Wednesday): rest day, no workout planned. Next workout tomorrow: Legs B: Back squat, Leg press\nThis week's plan: Upper A · Legs A · Upper B · Legs B (3 of 4 workouts done)";
  let seen;
  await watchCoachTurn({text:"what's on the schedule for today", state:{brief, today:"Legs B"}},
    {complete: async p => { seen = p; return JSON.stringify({action:"none", phone:false, reply:"Rest day today. Legs B is tomorrow."}); }});
  assert.match(seen.system, /When it says today is a rest day, today has no workout/);
  assert.match(seen.system, /Never call the next workout today's/);
  assert.doesNotMatch(seen.system, /"today":"Legs B"/, "the next workout's name isn't passed as today");
  // During a workout, or with no summary, the watch's own name stays.
  await watchCoachTurn({text:"how many sets left", state:{today:"Legs B", active:true, workout:"Legs B", brief:"Now: Legs B"}},
    {complete: async p => { seen = p; return JSON.stringify({action:"none", reply:"Two more."}); }});
  assert.match(seen.system, /"today":"Legs B"/);
});

// Owner report 2026-12-23: the watch's Coach voice glitched. It started after 0.2 s of audio, so the watch's bursty
// connection ran it dry mid-sentence. It now waits for 0.75 s and pauses cleanly to refill instead of stuttering.
test("the watch voice keeps a cushion and pauses to refill instead of stuttering", () => {
  const swift = require("fs").readFileSync(require("path").join(__dirname, "../mobile/targets/watch/VoiceCoach.swift"), "utf8").replace(/\r\n/g, "\n");
  assert.match(swift, /headStart = 36_000, piece = 12_000, refill = 24_000/);
  assert.match(swift, /if self\.scheduled == 0, !self\.ended, !self\.stopped, !self\.refilling \{ self\.refilling = true; self\.node\?\.pause\(\) \}/);
  assert.match(swift, /ended = true\n\s*resumeIfRefilling\(\)\n\s*finishIfDone\(\)/);
});

test("a running comparison on Watch requests missing history from the phone without logging a set", async () => {
  const { coachingPrinciples } = require("../public/coach-proactive");
  let prompt;
  const reply = await watchCoachTurn({text:"I'm stuck on my usual five K. Compare my last two times.",state:live},{
    complete:async payload=>{
      prompt = payload.system;
      return JSON.stringify({action:"none",phone:true,reply:"I’ll check your running history on the phone."});
    }
  });
  for (const rule of Object.values(coachingPrinciples)) assert.ok(prompt.includes(rule),rule);
  assert.doesNotMatch(prompt,/BeyondRep strength coach/);
  assert.match(prompt,/140 characters/);
  assert.equal(reply.action.type,"none");
  assert.equal(reply.phone,true);
});
