"use strict";
// Talk to Coach on the watch, server side: speech to text, one structured decision, safety without the AI.
const test = require("node:test");
const assert = require("node:assert/strict");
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
