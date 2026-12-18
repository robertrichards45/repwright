const assert = require("node:assert/strict");
const test = require("node:test");
const I = require("../public/coach-intent");

const LIFTING = {active:true, resting:false, units:"lb", current:"Barbell bench press", exercises:["Barbell bench press","Dumbbell walking lunge","Cable row"]};
const RESTING = {...LIFTING, resting:true};
const PAUSED = {...LIFTING, resting:false, restPaused:true};
const intent = (text, ctx = LIFTING) => I.classify(text, ctx)?.intent ?? null;
const canon = (text, ctx = LIFTING) => I.classify(text, ctx)?.canonical ?? null;

test("spoken numbers become digits", () => {
  assert.equal(I.normalize("one hundred thirty five pounds for eight"), "135 pounds for 8");
  assert.equal(I.normalize("a hundred and five"), "105");
  assert.equal(I.normalize("Okay coach, can you add forty-five seconds please"), "add 45 seconds");
});

test("many ways to take a break resolve to one break intent", () => {
  for (const s of ["Pause my workout", "Give me a minute", "I need a water break", "Hold on for a second", "Let me catch my breath",
    "Stop the timer for a minute", "hang on", "one sec", "gimme a sec coach", "I need a breather", "bathroom break", "BRB",
    "wait one minute", "Can we take a quick break?", "just a moment please"])
    assert.equal(intent(s), "break_start", s);
  assert.equal(canon("Give me a minute", RESTING), "pause my rest timer", "with rest running a break pauses it");
  assert.equal(I.classify("hold on", LIFTING).action, "break");
});

test("coming back resumes what was paused, or ends rest when ready", () => {
  for (const s of ["I'm back", "ok I'm ready", "let's go", "let's keep going", "resume", "all set", "back to it", "good to go"]) {
    assert.equal(canon(s, PAUSED), "resume my rest timer", s);
    assert.equal(canon(s, RESTING), "skip rest", s);
  }
  assert.equal(I.classify("I'm back", {...LIFTING, onBreak:true}).action, "break_end");
});

test("rest timer paraphrases", () => {
  for (const s of ["skip the rest", "I don't need rest", "end my rest", "done resting", "cut the rest", "forget the timer", "rest is over"])
    assert.equal(canon(s, RESTING), "skip rest", s);
  assert.equal(canon("skip the rest", LIFTING), null, "nothing to skip");
  for (const [s, n] of [["give me 30 more seconds", 30], ["I need a little more time", 30], ["another minute", 60],
    ["can I get an extra 45 seconds", 45], ["extend it by a minute and a half", 90], ["more rest please", 30]])
    assert.equal(canon(s, RESTING), `add ${n} seconds to my rest`, s);
  for (const s of ["how much rest is left", "how long do I have left", "how much time left", "when does my rest end"])
    assert.equal(intent(s, RESTING), "rest_left", s);
  assert.equal(canon("start a two minute timer"), "start rest for 120 seconds");
  assert.equal(canon("rest for 90"), null, "a bare number is not a duration");
});

test("a finished set in everyday words", () => {
  for (const [s, c] of [["I did 8 at 135", "log 8 reps at 135 lb"], ["got eight at one thirty five", "log 8 reps at 135 lb"],
    ["8 reps with 135", "log 8 reps at 135 lb"], ["135 for 8", "log 8 reps at 135 lb"], ["I did one hundred thirty five pounds for eight reps", "log 8 reps at 135 lb"],
    ["knocked out 10 at 60 kg", "log 10 reps at 60 kg"], ["did 225 x 5", "log 5 reps at 225 lb"]])
    assert.equal(canon(s), c, s);
  for (const s of ["I got 8", "did 10", "managed 6 reps", "only got 5", "I hit 12 that time", "that was 7"])
    assert.match(canon(s), /^I did \d+$/, s);
  assert.equal(canon("8", LIFTING), null, "a bare number alone is not a set");
  assert.equal(canon("I did 8", RESTING), null, "a rep count during rest is left to the existing rest-aware handlers");
});

test("weight changes", () => {
  for (const [s, c] of [["throw another 10 on", "add 10 pounds"], ["bump it up 5", "add 5 pounds"], ["go up 5 pounds", "add 5 pounds"],
    ["take 20 off", "take 20 pounds off"], ["drop it 10 pounds", "take 10 pounds off"], ["strip off 5 kg", "take 5 kg off"]])
    assert.equal(canon(s), c, s);
  for (const [s, c] of [["set it to 200", "change the weight to 200"], ["let's use 185", "change the weight to 185"],
    ["put the bar at 225", "change the weight to 225"], ["go with 100 kg", "change the weight to 100 kg"]])
    assert.equal(canon(s), c, s);
  for (const s of ["that was way too heavy", "it's crushing me", "I barely got that", "too much weight"]) assert.equal(canon(s), "that was too heavy", s);
  for (const s of ["that felt light", "too easy", "I had more in the tank", "piece of cake"]) assert.equal(canon(s), "that was easy", s);
  assert.equal(canon("make it heavier"), "make it heavier");
  assert.equal(canon("add 5 pounds each side"), null, "per-side loading stays a question");
});

test("navigation, finishing and corrections", () => {
  for (const s of ["what's next", "what now", "what am I doing next", "now what"]) assert.equal(intent(s), "next_info", s);
  for (const s of ["I'm all done", "that's it for today", "let's call it a day", "wrap it up", "end the session", "I'm all done for today"])
    assert.equal(canon(s), "finish my workout", s);
  for (const s of ["done with this", "I'm finished with bench", "move on", "let's move on", "on to the next one"])
    assert.equal(canon(s), "I'm done with Barbell bench press", s);
  assert.equal(canon("I'm done with lunges"), "I'm done with Dumbbell walking lunge");
  for (const s of ["skip lunges", "I don't want to do lunges today", "let's skip the lunges", "pass on lunges"])
    assert.equal(canon(s), "skip Dumbbell walking lunge", s);
  for (const s of ["scratch that", "take that back", "oops", "I didn't mean that"]) assert.equal(canon(s), "undo that", s);
  for (const s of ["actually it was 9", "no I meant 9", "sorry that was 9 reps"]) assert.equal(canon(s), "that was 9 reps", s);
});

test("never takes over questions, plan edits, safety or unclear words", () => {
  for (const s of ["my shoulder hurts", "I feel dizzy", "chest feels tight", "why do we pause between reps", "how do I do a squat",
    "make bench 4 sets of 8 every week", "swap lunges for split squats", "what's my squat PR", "tell me a joke", "", "8",
    "should I take a break from training this week", "Why does a longer warmup affect oxygen uptake?", "Done",
    "I'm done with this set", "I'm done for today?", "I'm done with my workout and skip my next set", "how long should I rest between sets"])
    assert.equal(I.classify(s, LIFTING), null, s);
});

// Held-out phrasings written after the rules, to check that the layer generalizes rather than memorizes.
test("held-out phrasings", () => {
  const cases = [
    ["yo hold up a sec", LIFTING, "break_start"], ["need to grab some water real quick", LIFTING, null],
    ["give me one moment", LIFTING, "break_start"], ["alright I'm back now", PAUSED, "break_end"],
    ["could you add another 20 seconds", RESTING, "rest_more"], ["banged out 12 with 50 pounds", LIFTING, "log_set"],
    ["slap on 10 more pounds", LIFTING, "weight_up"], ["knock off 5", LIFTING, "weight_down"],
    ["that one was brutal", LIFTING, null], ["ok what do I do now", LIFTING, "next_info"],
    ["I'm through with rows", LIFTING, "finish_exercise"], ["let's ditch the lunges", LIFTING, "skip_exercise"],
    ["I'm good to go", RESTING, "rest_skip"], ["time out", LIFTING, "break_start"],
  ];
  let right = 0;
  for (const [s, ctx, want] of cases) if (intent(s, ctx) === want) right++;
  assert.ok(right / cases.length >= 0.85, `held-out accuracy ${right}/${cases.length}`);
});

test("this/that means the lift you're on", () => {
  assert.equal(canon("Change this to 15 reps"), "change Barbell bench press to 15 reps");
  assert.equal(canon("make it 4 sets"), "change Barbell bench press to 4 sets");
  assert.equal(canon("Remove that exercise"), "skip Barbell bench press");
  assert.equal(canon("Use 30 pounds instead"), "change the weight to 30");
});

test("found in the first real-AI run: undo paraphrases, rest words, time limits", () => {
  for (const s of ["Actually, go back to what I was doing before.", "put it back", "change it back", "revert that", "back to how it was"])
    assert.equal(canon(s), "undo that", s);
  assert.equal(canon("give me another minute of rest"), "start rest for 60 seconds");
  assert.equal(canon("give me another minute of rest", RESTING), "add 60 seconds to my rest");
  for (const [s, n] of [["I'm running behind. Get me out of here in 20 minutes.", 20], ["I need to be done in 25 minutes", 25], ["I've only got 30 minutes", 30]])
    assert.equal(canon(s), `I only have ${n} minutes`, s);
});

test("a set with its effort: reps in reserve from everyday words or RPE", () => {
  const ctx = {...LIFTING, exercises:["Barbell bench press","Seated cable row","Dumbbell curl"]};
  for (const [q, rir] of [["I got eight at 180, but I probably could have done two more.", 2], ["8 at 180, 2 in the tank", 2],
    ["that was 8 at 180 rpe 8", 2], ["8 reps at 180 with 3 in reserve", 3], ["180 for 8, had a couple more", 2], ["did 8 at 180 with 0 left in the tank", 0]]) {
    const hit = I.classify(q, ctx);
    assert.equal(hit?.intent, "log_set", q); assert.equal(hit.rir, rir, q);
    assert.match(hit.canonical, new RegExp(`^log 8 reps at 180 lb, it felt (?:hard|about right|easy), ${rir} reps? in reserve$`), q);
  }
  assert.equal(I.classify("got 8 at 180", ctx).rir, undefined);
  assert.equal(I.classify("could I have done 2 more?", ctx), null);
});

test("'everything after rows' is never 'rows'; cardio blocks are added for today", () => {
  const ctx = {...LIFTING, exercises:["Barbell bench press","Seated cable row","Dumbbell curl"]};
  for (const q of ["cut whatever's left after rows, I'm cooked", "drop everything after rows", "skip the rest after rows", "I'm done after rows"]) {
    const hit = I.classify(q, ctx);
    assert.equal(hit?.intent, "skip_after", q); assert.equal(hit.exercise, "Seated cable row", q);
  }
  assert.equal(I.classify("drop curls", ctx).intent, "skip_exercise");
  for (const [q, min, machine] of [["add 10 minutes on the bike at the end", 10, "bike"], ["finish with ten minutes of rowing", 10, "rowing"],
    ["add 5 minutes of cardio", 5, "cardio"], ["throw in 15 minutes on the treadmill", 15, "treadmill"]]) {
    const hit = I.classify(q, ctx);
    assert.equal(hit?.intent, "add_cardio", q); assert.equal(hit.minutes, min, q); assert.equal(hit.machine, machine, q);
  }
  assert.equal(I.classify("add 10 minutes on the bike", {...ctx, active:false}), null);
});

test("navigation and order: 'skip ahead to' goes there, 'flip X and Y' reorders, neither removes a lift", () => {
  const ctx = {...LIFTING, exercises:["Barbell bench press","Seated cable row","Dumbbell curl"]};
  for (const q of ["skip ahead to curls", "jump to curls", "go to curls", "skip to the curls"]) {
    const hit = I.classify(q, ctx); assert.equal(hit?.intent, "switch_to", q); assert.equal(hit.exercise, "Dumbbell curl", q);
  }
  assert.deepEqual(I.classify("flip the order of rows and curls", ctx)?.intent, "reorder");
  assert.equal(I.classify("do curls before rows", ctx)?.before, true);
  assert.equal(I.classify("swap curls for hammer curls", ctx), null, "a swap names a new exercise; that's not reordering");
  assert.equal(I.classify("make that permanent", ctx)?.intent, "make_permanent");
  assert.equal(I.classify("make that permanent too", ctx)?.intent, "make_permanent");
  assert.equal(I.classify("keep today's weight the same", ctx)?.intent, "keep_today");
  assert.equal(I.classify("make it four sets", {...ctx, focus:"Dumbbell curl"}).exercise, "Dumbbell curl");
  assert.equal(I.classify("make this four sets", {...ctx, focus:"Dumbbell curl"}).exercise, "Barbell bench press");
});

test("redesigning today: focus, recovery, keep-first-N, more of a muscle, harder; 'chest' alone is not a symptom", () => {
  const ctx = {...LIFTING, exercises:["Barbell bench press","Seated cable row","Dumbbell curl"]};
  const c = q => I.classify(q, ctx);
  assert.equal(c("make today an upper-body workout")?.focus, "upper");
  assert.equal(c("replace today's workout with cardio")?.focus, "conditioning");
  assert.equal(c("let's just do legs instead")?.focus, "lower");
  assert.equal(c("make this a recovery workout")?.recovery, true);
  assert.equal(c("give me something different today")?.intent, "redesign");
  assert.equal(c("keep the first two exercises and change everything else")?.keep, 2);
  assert.equal(c("add more chest work")?.group, "chest");
  assert.equal(c("I want to focus more on my chest")?.group, "chest");
  assert.equal(c("make it harder")?.intent, "harder");
  assert.equal(c("add lateral raises")?.intent, "add_exercise");
  for (const q of ["my chest feels tight", "chest pain", "my chest hurts"]) assert.equal(c(q), null, q);
  assert.equal(c("what's an upper body workout?"), null);
});

test("plan and schedule words work without a workout; questions about other things stay unread", () => {
  const ctx = {active:false, resting:false, units:"lb", current:null, exercises:[]};
  const c = q => I.classify(q, ctx);
  assert.equal(c("what does my week look like")?.span, "week");
  assert.equal(c("what's my workout tomorrow")?.day, "tomorrow");
  assert.equal(c("what am I doing on friday")?.day, "friday");
  assert.equal(c("when is my next workout")?.span, "next");
  assert.equal(c("skip leg day this week")?.kind, "leg");
  assert.equal(c("skip my workout on friday")?.day, "friday");
  assert.equal(c("I missed yesterday's workout, reschedule it")?.intent, "missed");
  assert.equal(c("change my split to push pull legs")?.split, "push pull legs");
  assert.equal(c("what does a deload week look like"), null);
  assert.equal(c("make today an upper-body workout"), null, "redesign needs a running workout");
});
