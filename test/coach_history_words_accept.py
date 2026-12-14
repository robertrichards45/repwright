"""Historical corrections: Coach understands everyday ways of fixing a logged workout ("yesterday's bench was 215 not
205", "I did 6 reps on my last set of bench yesterday", "change yesterday's bench set 2 to 7 reps", "delete the last set of bench
from yesterday", "remove bench from yesterday's workout", "yesterday's workout took 45 minutes",
"yesterday's workout was actually 6 days ago", "change yesterday's bench to incline bench press", "I did one more set of
bench yesterday, 6 reps at 205", "add squats to yesterday's workout, 3 sets of 5 at 225"). It restates the
record and the change before saving, saves only on yes, changes only that workout, and "undo that" puts it back. When
every set had the same weight, the new weight applies to all of them and the reps stay. Synthetic records, no AI
consent, all non-loopback traffic blocked."""
import asyncio, json, os, sys
from playwright.async_api import async_playwright, expect

BASE = os.environ.get("RW_BASE", "http://127.0.0.1:3187")
SEED = """async () => {
  const at = (daysAgo, h = 18) => { const d = new Date(); d.setDate(d.getDate() - daysAgo); d.setHours(h, 0, 0, 0); return d.getTime(); };
  const bench = (id, daysAgo, w) => ({id, source:'repwright', name:'Upper A', start:at(daysAgo), end:at(daysAgo) + 3600e3, volumeLb:w * 24, prs:[],
    exercises:[{uid:'b' + id, exId:'barbell-bench-press', name:'Barbell bench press', kind:'strength', target:{sets:3, reps:'6-8'},
      sets:[1,2,3].map(k => ({id:id + k, t:'n', w:String(w), u:'lb', r:'8', rpe:'7', done:true}))},
      {uid:'c' + id, exId:'treadmill-run', name:'Treadmill run', kind:'cardio', target:{sets:1, reps:'20 min'}, sets:[{id:id + 'c', t:'n', min:'20', dist:'2.8 mi', done:true}]}]});
  await RWDB.put('sessions', 'y', bench('y', 1, 205));
  await RWDB.put('sessions', 'o', bench('o', 4, 200));
  const st = (await RWDB.get('kv','state')) || JSON.parse(JSON.stringify(window.__rw.state.S));
  Object.assign(st, {imported:true, welcomeDismissed:true});
  Object.assign(st.settings, {units:'lb', aiConsent:false, guideAutoStart:false, guideSpoken:false, readinessCheckIn:false, guidedWarmupOffer:false, automaticWorkoutReviews:false});
  await RWDB.put('kv','state', st); }"""
SETS = "async () => (await RWDB.get('sessions','y')).exercises[0].sets.map(s => [s.w, s.r])"
OLD = "async () => JSON.stringify(await RWDB.get('sessions','o'))"

class Fail(Exception): pass
def check(cond, label):
    if not cond: raise Fail(label)
    print("  ok", label)

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx = await browser.new_context(viewport={"width":390, "height":844}, is_mobile=True, has_touch=True, service_workers="block")
        blocked = []
        async def loopback(r):
            if not r.request.url.startswith(BASE + "/"):
                blocked.append(r.request.url); return await r.abort()
            if r.request.url.endswith("/api/health"):
                return await r.fulfill(json={"ok":True, "ai":False, "passcode":False})
            return await r.continue_()
        await ctx.route("**/*", loopback)
        page = await ctx.new_page(); page.set_default_timeout(8000)
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        await page.goto(BASE + "/#today")
        await page.wait_for_function("()=>window.__brLaunch?.isReady()&&!!window.__rw?.state.S")
        await page.evaluate(SEED); await page.reload()
        await page.wait_for_function("()=>window.__brLaunch?.isReady()&&!!window.__rw?.state.S")
        older = await page.evaluate(OLD)
        await page.goto(BASE + "/#coach")
        field = page.locator("#coachIn")
        answers = page.locator("#chat .msg.a")
        async def say(text):
            i = await answers.count()
            await field.fill(text); await field.press("Enter")
            await expect(answers.nth(i)).to_be_visible()
            return answers.nth(i)
        original = [["205", "8"]] * 3

        # Same weight on every set: the new weight is for all of them, and the reps stay
        r = await say("yesterday's bench was 215 not 205")
        await expect(r).to_contain_text("All 3 sets were logged at 205 pounds")
        check(await page.evaluate(SETS) == original, "nothing saves before yes")
        r = await say("yes")
        await expect(r).to_contain_text("Corrected and saved")
        check(await page.evaluate(SETS) == [["215", "8"]] * 3, "all three sets now show 215 with the same reps")
        vol = await page.evaluate("async () => (await RWDB.get('sessions','y')).volumeLb")
        check(vol == 215 * 24, f"volume recalculated {vol}")
        r = await say("undo that")
        await expect(r).to_contain_text("Undone.")
        check(await page.evaluate(SETS) == original, "undo put 205 back on every set")

        # One set named in everyday words
        r = await say("I actually did 6 reps on my last set of bench yesterday")
        await expect(r).to_contain_text("for set 3")
        r = await say("yes")
        await expect(r).to_contain_text("Corrected and saved")
        check(await page.evaluate(SETS) == [["205", "8"], ["205", "8"], ["205", "6"]], "only set 3 changed")
        r = await say("undo that")
        await expect(r).to_contain_text("Undone.")
        check(await page.evaluate(SETS) == original, "undo put set 3 back")

        # Set number after the exercise, then no
        r = await say("change yesterday's bench set 2 to 7 reps")
        await expect(r).to_contain_text("for set 2")
        r = await say("no")
        await expect(r).to_contain_text("didn’t change anything")
        check(await page.evaluate(SETS) == original, "no saves nothing")
        # A set done but never logged: added after the logged sets on yes, volume recalculated, undo takes it out
        r = await say("I did one more set of bench yesterday, 6 reps at 205")
        await expect(r).to_contain_text("I’ll add a set of 205 lb × 6 after them")
        check(await page.evaluate(SETS) == original, "nothing added before yes")
        r = await say("yes")
        await expect(r).to_contain_text("Added and saved")
        check(await page.evaluate(SETS) == original + [["205", "6"]], "one finished set added after the logged ones")
        vol = await page.evaluate("async () => (await RWDB.get('sessions','y')).volumeLb")
        check(vol == 205 * 30, f"volume recalculated with the added set {vol}")
        check(await page.evaluate(OLD) == older, "the older workout didn't change")
        r = await say("undo that")
        await expect(r).to_contain_text("The set I added is gone")
        check(await page.evaluate(SETS) == original, "undo took the added set out")
        vol = await page.evaluate("async () => (await RWDB.get('sessions','y')).volumeLb")
        check(vol == 205 * 24, f"volume back after undo {vol}")
        # The same, written the way a log writes it: "185x10"
        r = await say("add a set of 185x10 to bench yesterday")
        await expect(r).to_contain_text("I’ll add a set of 185 lb × 10 after them")
        r = await say("yes")
        await expect(r).to_contain_text("Added and saved")
        check(await page.evaluate(SETS) == original + [["185", "10"]], "the 185 × 10 set was added")
        r = await say("undo that")
        await expect(r).to_contain_text("The set I added is gone")
        check(await page.evaluate(SETS) == original, "undo took it out")
        # The day between the lift and the sets: "I also did bench yesterday, 1 set of 6 at 185"
        r = await say("I also did bench yesterday, 1 set of 6 at 185")
        await expect(r).to_contain_text("I’ll add a set of 185 lb × 6 after them")
        r = await say("yes")
        check(await page.evaluate(SETS) == original + [["185", "6"]], "the 185 × 6 set was added")
        r = await say("undo that")
        await expect(r).to_contain_text("The set I added is gone")
        check(await page.evaluate(SETS) == original, "undo took the 185 × 6 set out")
        r = await say("add a set of 8 to yesterday's bench")
        await expect(r).to_contain_text("Tell me the weight too")
        check(await page.evaluate(SETS) == original, "a set with no weight isn't guessed")

        # A whole exercise done but never logged: added after the logged ones on yes, undo takes it out
        EXS = "async () => (await RWDB.get('sessions','y')).exercises.map(e => [e.exId, e.sets.map(z => [z.w, z.r, z.done])])"
        before_ex = await page.evaluate(EXS)
        r = await say("add squats to yesterday's workout, 3 sets of 5 at 225")
        await expect(r).to_contain_text("I’ll add Back squat after them: 3 sets of 225 lb × 5")
        check(await page.evaluate(EXS) == before_ex, "nothing added before yes")
        r = await say("yes")
        await expect(r).to_contain_text("Added and saved")
        check(await page.evaluate(EXS) == before_ex + [["back-squat", [["225", "5", True]] * 3]], "back squat added with three finished sets")
        vol = await page.evaluate("async () => (await RWDB.get('sessions','y')).volumeLb")
        check(vol == 205 * 24 + 225 * 15, f"volume includes the added squats {vol}")
        r = await say("undo that")
        await expect(r).to_contain_text("Back squat is gone from that workout again")
        check(await page.evaluate(EXS) == before_ex, "undo took the squats out")
        check(await page.evaluate(OLD) == older, "the older workout didn't change")

        # A bodyweight lift that hangs from a bar needs no weight
        r = await say("add pull-ups to yesterday's workout, 3 sets of 8")
        await expect(r).to_contain_text("I’ll add Pull-up after them: 3 sets of 8 reps")
        r = await say("no")
        check(await page.evaluate(EXS) == before_ex, "no saves nothing")

        # Logged in the wrong unit: the numbers stay, only the unit changes on yes, undo puts pounds back
        BENCH_U = "async () => (await RWDB.get('sessions','y')).exercises.filter(e => /bench/.test(e.exId)).flatMap(e => e.sets.map(z => z.u))"
        r = await say("yesterday's bench was kilos not pounds")
        await expect(r).to_contain_text("so 205 lb × 8 becomes 205 kg × 8")
        check(set(await page.evaluate(BENCH_U)) == {"lb"}, "nothing changes before yes")
        r = await say("yes")
        await expect(r).to_contain_text("now show kg with the same numbers")
        check(set(await page.evaluate(BENCH_U)) == {"kg"}, "every bench set now shows kg")
        check(await page.evaluate(SETS) == original, "weights and reps kept as logged")
        vol = await page.evaluate("async () => (await RWDB.get('sessions','y')).volumeLb")
        check(abs(vol - 205 * 24 * 2.20462) < 5, f"volume recalculated in pounds from kilograms {vol}")
        check(await page.evaluate(OLD) == older, "the older workout didn't change")
        r = await say("undo that")
        await expect(r).to_contain_text("Those sets are back in lb")
        check(set(await page.evaluate(BENCH_U)) == {"lb"}, "undo put pounds back")
        vol = await page.evaluate("async () => (await RWDB.get('sessions','y')).volumeLb")
        check(vol == 205 * 24, f"volume back after undo {vol}")
        # Extra sets logged by mistake: the last ones are removed on yes, undo puts them back
        r = await say("I only did 2 sets of bench yesterday")
        await expect(r).to_contain_text("I’ll remove the last one (205 lb × 8), so 2 sets stay")
        check(await page.evaluate(SETS) == original, "nothing removed before yes")
        r = await say("yes")
        await expect(r).to_contain_text("now has 2 logged sets")
        check(await page.evaluate(SETS) == [["205", "8"]] * 2, "only the last set is gone")
        vol = await page.evaluate("async () => (await RWDB.get('sessions','y')).volumeLb")
        check(vol == 205 * 16, f"volume recalculated without the extra set {vol}")
        r = await say("undo that")
        await expect(r).to_contain_text("That set is back in your history")
        check(await page.evaluate(SETS) == original, "undo put the set back")
        # Renaming a past workout changes only its name; undo puts the old name back
        NAME = "async () => (await RWDB.get('sessions','y')).name"
        r = await say("rename yesterday's workout to Push Day")
        await expect(r).to_contain_text("I’ll rename it “Push Day”")
        check(await page.evaluate(NAME) == "Upper A", "name unchanged before yes")
        r = await say("yes")
        await expect(r).to_contain_text("now called “Push Day”")
        check(await page.evaluate(NAME) == "Push Day", "workout renamed")
        check(await page.evaluate(SETS) == original, "sets unchanged by the rename")
        r = await say("undo that")
        await expect(r).to_contain_text("called “Upper A” again")
        check(await page.evaluate(NAME) == "Upper A", "undo put the old name back")
        # A wrong start time: the workout moves within its day and keeps its length; undo puts the old time back
        START = "async () => { const s = await RWDB.get('sessions','y'); const d = new Date(s.start); return [d.getHours(), d.getMinutes(), s.end - s.start, d.toDateString()]; }"
        before_start = await page.evaluate(START)
        r = await say("I started yesterday's workout at 6:30 am")
        await expect(r).to_contain_text("move its set times with it, so it keeps its length")
        check(await page.evaluate(START) == before_start, "start unchanged before yes")
        r = await say("yes")
        await expect(r).to_contain_text("now starts at")
        after_start = await page.evaluate(START)
        check(after_start[:2] == [6, 30] and after_start[2:] == before_start[2:], f"start moved to 6:30, same day and length {after_start}")
        check(await page.evaluate(SETS) == original, "sets unchanged by the start time")
        r = await say("undo that")
        await expect(r).to_contain_text("starts at")
        check(await page.evaluate(START) == before_start, "undo put the old start back")
        # "All my sets were 10 reps": every set gets the new reps and keeps its weight; undo puts the logged reps back
        r = await say("all my bench sets yesterday were 10 reps not 8")
        await expect(r).to_contain_text("I’ll change every set to 10 reps and keep the weights")
        check(await page.evaluate(SETS) == original, "nothing changed before yes")
        r = await say("yes")
        await expect(r).to_contain_text("are now 10 reps, with the same weights")
        check(await page.evaluate(SETS) == [["205", "10"]] * 3, "every set now shows 10 reps at 205")
        vol = await page.evaluate("async () => (await RWDB.get('sessions','y')).volumeLb")
        check(vol == 205 * 30, f"volume recalculated with the new reps {vol}")
        r = await say("undo that")
        await expect(r).to_contain_text("Those sets are back to 205 lb × 8")
        check(await page.evaluate(SETS) == original, "undo put the logged reps back")
        # A bare number is read from the log: well above the reps it is the weight
        r = await say("all 3 sets of bench yesterday were 185")
        await expect(r).to_contain_text("I’ll change every set to 185 lb and keep the reps")
        r = await say("yes")
        await expect(r).to_contain_text("are now 185 lb, with the same reps")
        check(await page.evaluate(SETS) == [["185", "8"]] * 3, "every set now shows 185 lb with the logged reps")
        vol = await page.evaluate("async () => (await RWDB.get('sessions','y')).volumeLb")
        check(vol == 185 * 24, f"volume recalculated with the new weight {vol}")
        r = await say("undo that")
        await expect(r).to_contain_text("Those sets are back to 205 lb × 8")
        check(await page.evaluate(SETS) == original, "undo put the logged weights back")
        r = await say("all my bench sets yesterday were 60")
        await expect(r).to_contain_text("Is 60 the weight or the reps?")
        check(await page.evaluate(SETS) == original, "an unclear number changes nothing")
        # A note for the whole workout goes in its workout notes, shown in History
        NOTE = "async () => { const s = await RWDB.get('sessions','y'); return [Object.hasOwn(s, 'workoutNote'), s.workoutNote || '', s.exercises[0].feedback || null]; }"
        before_note = await page.evaluate(NOTE)
        r = await say("Add a note to yesterday's workout: Shoulder felt tight.")
        await expect(r).to_contain_text("I’ll add “Shoulder felt tight.” to its workout notes")
        check(await page.evaluate(NOTE) == before_note, "nothing saved before yes")
        r = await say("yes")
        await expect(r).to_contain_text("Added and saved")
        check(await page.evaluate(NOTE) == [True, "Shoulder felt tight.", before_note[2]], "the note is saved on the workout, not an exercise")
        r = await say("undo that")
        await expect(r).to_contain_text("That workout has no notes again")
        check(await page.evaluate(NOTE) == before_note, "undo removed the note")
        # A working set that was really a warm-up: it stops counting toward volume, and undo makes it a working set again
        TYPES = "async () => (await RWDB.get('sessions','y')).exercises[0].sets.map(s => s.t)"
        before_types = await page.evaluate(TYPES)
        r = await say("my first bench set yesterday was a warm up")
        await expect(r).to_contain_text("as a warm-up, so 2 working sets stay")
        check(await page.evaluate(TYPES) == before_types, "nothing marked before yes")
        r = await say("yes")
        await expect(r).to_contain_text("is now a warm-up")
        check(await page.evaluate(TYPES) == ["w"] + before_types[1:], "only the first set is now a warm-up")
        check(await page.evaluate(SETS) == original, "the weights and reps stay as logged")
        vol = await page.evaluate("async () => (await RWDB.get('sessions','y')).volumeLb")
        check(vol == 205 * 16, f"volume leaves out the warm-up {vol}")
        r = await say("undo that")
        await expect(r).to_contain_text("Undone.")
        check(await page.evaluate(TYPES) == before_types, "undo made it a working set again")
        # A warm-up that should have counted becomes a working set again, with undo
        r = await say("my first bench set yesterday was a warm up")
        r = await say("yes")
        await expect(r).to_contain_text("is now a warm-up")
        r = await say("the warm up set of bench yesterday was actually a working set")
        await expect(r).to_contain_text("I’ll count the warm-up (205 lb × 8) as a working set")
        check(await page.evaluate(TYPES) == ["w"] + before_types[1:], "nothing changed before yes")
        r = await say("yes")
        await expect(r).to_contain_text("now counts as a working set")
        check(await page.evaluate(TYPES) == before_types, "the set is a working set again")
        vol = await page.evaluate("async () => (await RWDB.get('sessions','y')).volumeLb")
        check(vol == 205 * 24, f"volume counts it again {vol}")
        r = await say("undo that")
        await expect(r).to_contain_text("Undone.")
        check(await page.evaluate(TYPES) == ["w"] + before_types[1:], "undo made it a warm-up again")
        r = await say("my first bench set yesterday wasn't a warm up")
        r = await say("yes")
        await expect(r).to_contain_text("now counts as a working set")
        check(await page.evaluate(TYPES) == before_types and await page.evaluate(SETS) == original, "the workout is back as logged")
        # How hard one set felt: only that set's effort changes, and undo clears it
        RPES = "async () => (await RWDB.get('sessions','y')).exercises[0].sets.map(s => s.rpe ?? '')"
        before_rpes = await page.evaluate(RPES)
        r = await say("my last bench set yesterday was rpe 9")
        await expect(r).to_contain_text("I’ll record RPE 9 for set 3")
        check(await page.evaluate(RPES) == before_rpes, "nothing saved before yes")
        r = await say("yes")
        await expect(r).to_contain_text("now shows RPE 9")
        check(await page.evaluate(RPES) == before_rpes[:2] + ["9"], "only the last set has the new effort")
        check(await page.evaluate(SETS) == original, "the weights and reps stay as logged")
        r = await say("undo that")
        await expect(r).to_contain_text("Undone.")
        check(await page.evaluate(RPES) == before_rpes, "undo put the effort back")
        # A set that was really a drop set is marked as one, with undo
        r = await say("the last set of bench yesterday was a drop set")
        await expect(r).to_contain_text("I’ll mark set 3 (205 lb × 8) as a drop set")
        check(await page.evaluate(TYPES) == before_types, "nothing changed before yes")
        r = await say("yes")
        await expect(r).to_contain_text("is now marked as a drop set")
        check(await page.evaluate(TYPES) == before_types[:2] + ["d"], "only the last set is a drop set")
        check(await page.evaluate(SETS) == original, "the weights and reps stay as logged")
        r = await say("undo that")
        await expect(r).to_contain_text("Undone.")
        check(await page.evaluate(TYPES) == before_types, "undo made it a working set again")
        # Every set given in full, in order: each set gets its own weight and reps, with undo
        r = await say("my bench sets yesterday were 205x8, 215x6, 225x4")
        await expect(r).to_contain_text("I’ll change it to 205 lb × 8, 215 lb × 6, 225 lb × 4")
        check(await page.evaluate(SETS) == original, "nothing changed before yes")
        r = await say("yes")
        await expect(r).to_contain_text("is now 205 lb × 8, 215 lb × 6, 225 lb × 4")
        check(await page.evaluate(SETS) == [["205", "8"], ["215", "6"], ["225", "4"]], "each set has its own numbers")
        r = await say("undo that")
        await expect(r).to_contain_text("Undone.")
        check(await page.evaluate(SETS) == original, "undo put the sets back")
        # A set named after the lift and day: "bench yesterday set 2 should be 210"
        r = await say("bench yesterday set 2 should be 210")
        await expect(r).to_contain_text("8 reps at 210 pounds")
        check(await page.evaluate(SETS) == original, "nothing changed before yes")
        r = await say("yes")
        check(await page.evaluate(SETS) == [["205", "8"], ["210", "8"], ["205", "8"]], "only set 2 changed")
        r = await say("undo that")
        await expect(r).to_contain_text("Undone.")
        check(await page.evaluate(SETS) == original, "undo put set 2 back")
        # Gym shorthand: two plates on a barbell is 225 lb
        r = await say("bench yesterday set 2 was 2 plates")
        await expect(r).to_contain_text("8 reps at 225 pounds")
        r = await say("yes")
        check(await page.evaluate(SETS) == [["205", "8"], ["225", "8"], ["205", "8"]], "2 plates became 225 on set 2")
        r = await say("undo that")
        await expect(r).to_contain_text("Undone.")
        check(await page.evaluate(SETS) == original, "undo put the plates set back")
        # Everyday wording: "I only got 6 on my last set"
        r = await say("I only got 6 on my last set of bench yesterday")
        await expect(r).to_contain_text("6 reps at 205 pounds")
        r = await say("yes")
        check(await page.evaluate(SETS) == [["205", "8"], ["205", "8"], ["205", "6"]], "the last set became 6 reps")
        r = await say("undo that")
        await expect(r).to_contain_text("Undone.")
        check(await page.evaluate(SETS) == original, "undo put the last set back")
        # A run of sets: only the last two change
        r = await say("the last two sets of bench yesterday were 6 reps")
        await expect(r).to_contain_text("change sets 2 and 3 to 6 reps")
        check(await page.evaluate(SETS) == original, "nothing changed before yes")
        r = await say("yes")
        await expect(r).to_contain_text("Sets 2 and 3 of Barbell bench press are now 6 reps")
        check(await page.evaluate(SETS) == [["205", "8"], ["205", "6"], ["205", "6"]], "only sets 2 and 3 changed")
        r = await say("undo that")
        await expect(r).to_contain_text("Undone.")
        check(await page.evaluate(SETS) == original, "undo put sets 2 and 3 back")
        # A whole workout is deleted in History, where it can be seen first
        r = await say("delete yesterday's workout")
        await expect(r).to_contain_text("open it in History")
        check(await page.evaluate("async () => !!(await RWDB.get('sessions','y'))"), "the workout is still there")

        # A logged set that shouldn't be there: removed on yes, records and volume recalculated, undo puts it back
        r = await say("delete the last set of bench from yesterday")
        await expect(r).to_contain_text("I’ll remove that set")
        check(await page.evaluate(SETS) == original, "nothing removed before yes")
        r = await say("yes")
        await expect(r).to_contain_text("Removed and saved")
        check(await page.evaluate(SETS) == [["205", "8"], ["205", "8"]], "only the last set is gone")
        vol = await page.evaluate("async () => (await RWDB.get('sessions','y')).volumeLb")
        check(vol == 205 * 16, f"volume recalculated {vol}")
        r = await say("undo that")
        await expect(r).to_contain_text("Undone.")
        check(await page.evaluate(SETS) == original, "undo put the set back")
        vol = await page.evaluate("async () => (await RWDB.get('sessions','y')).volumeLb")
        check(vol == 205 * 24, f"volume back after undo {vol}")

        # A whole exercise logged by mistake
        EXIDS = "async () => (await RWDB.get('sessions','y')).exercises.map(e => e.exId)"
        r = await say("remove bench from yesterday's workout")
        await expect(r).to_contain_text("I’ll remove it from the record")
        check(await page.evaluate(EXIDS) == ["barbell-bench-press", "treadmill-run"], "nothing removed before yes")
        r = await say("yes")
        await expect(r).to_contain_text("Removed and saved")
        check(await page.evaluate(EXIDS) == ["treadmill-run"], "only bench is gone from that workout")
        vol = await page.evaluate("async () => (await RWDB.get('sessions','y')).volumeLb")
        check(vol == 0, f"volume recalculated without bench {vol}")
        r = await say("undo that")
        await expect(r).to_contain_text("Undone.")
        await expect(r).to_contain_text("back in that workout")
        check(await page.evaluate(EXIDS) == ["barbell-bench-press", "treadmill-run"] and await page.evaluate(SETS) == original, "undo put bench and its sets back")
        vol = await page.evaluate("async () => (await RWDB.get('sessions','y')).volumeLb")
        check(vol == 205 * 24, f"volume back after undo {vol}")
        r = await say("remove the treadmill run from yesterday's workout")
        await expect(r).to_contain_text("Open that workout in History")
        check(await page.evaluate(EXIDS) == ["barbell-bench-press", "treadmill-run"], "a cardio entry isn't removed from Coach")
        # One cardio exercise's time, said the everyday way. The saved chat keeps the latest 200 messages,
        # so start a new chat here to keep every answer countable.
        await page.locator("[data-act=clearChat]").click()
        await expect(answers).to_have_count(0)
        RUN = "async () => { const s = (await RWDB.get('sessions','y')).exercises[1].sets[0]; return [s.min, s.dist]; }"
        r = await say("my run yesterday was 25 minutes")
        await expect(r).to_contain_text("change time from 20 min to 25 min")
        check(await page.evaluate(RUN) == ["20", "2.8 mi"], "nothing changed before yes")
        r = await say("yes")
        await expect(r).to_contain_text("time 25 min")
        check(await page.evaluate(RUN) == ["25", "2.8 mi"], "only the run's time changed")
        check(await page.evaluate(SETS) == original, "bench stayed as logged")
        r = await say("undo that")
        await expect(r).to_contain_text("Undone.")
        check(await page.evaluate(RUN) == ["20", "2.8 mi"], "undo put the run's time back")
        r = await say("my bench yesterday was 25 minutes")
        await expect(r).to_contain_text("no time to change")
        check(await page.evaluate(SETS) == original, "bench has no time to change")
        # The whole workout's recorded time
        LENGTH = "async () => { const s = await RWDB.get('sessions','y'); return (s.end - s.start) / 60000; }"
        r = await say("yesterday's workout took 45 minutes")
        await expect(r).to_contain_text("It shows 1 hr. I’ll change it to 45 min")
        check(await page.evaluate(LENGTH) == 60, "nothing changed before yes")
        r = await say("yes")
        await expect(r).to_contain_text("Changed and saved")
        check(await page.evaluate(LENGTH) == 45, "the workout now shows 45 minutes")
        check(await page.evaluate(SETS) == original, "the sets didn't change")
        r = await say("undo that")
        await expect(r).to_contain_text("Undone.")
        check(await page.evaluate(LENGTH) == 60, "undo put the hour back")
        # The whole workout's date
        START = "async () => (await RWDB.get('sessions','y')).start"
        before = await page.evaluate(START)
        r = await say("yesterday's workout was actually 6 days ago")
        await expect(r).to_contain_text("at the same time of day")
        check(await page.evaluate(START) == before, "nothing moved before yes")
        r = await say("yes")
        await expect(r).to_contain_text("Moved and saved")
        moved = await page.evaluate(START)
        check(round((before - moved) / 864e5) == 5, f"the workout moved back five days {moved}")
        check(await page.evaluate(SETS) == original, "the sets moved with it unchanged")
        r = await say("undo that")
        await expect(r).to_contain_text("Undone.")
        check(await page.evaluate(START) == before, "undo put the workout back on its day")
        r = await say("move yesterday's workout to 2 days ago")
        await expect(r).to_contain_text("I’ll move it to")
        r = await say("no")
        check(await page.evaluate(START) == before, "no leaves the date alone")
        # The wrong exercise was logged
        r = await say("change yesterday's bench to incline bench press")
        await expect(r).to_contain_text("keep the weights and reps as logged")
        check(await page.evaluate(EXIDS) == ["barbell-bench-press", "treadmill-run"], "nothing changed before yes")
        r = await say("yes")
        await expect(r).to_contain_text("Changed and saved")
        check(await page.evaluate(EXIDS) == ["incline-barbell-bench-press", "treadmill-run"], "the workout now shows incline bench")
        check(await page.evaluate(SETS) == original, "the weights and reps stayed as logged")
        r = await say("undo that")
        await expect(r).to_contain_text("Undone.")
        check(await page.evaluate(EXIDS) == ["barbell-bench-press", "treadmill-run"], "undo put barbell bench back")
        r = await say("change yesterday's bench to dumbbell bench press")
        await expect(r).to_contain_text("record weight differently")
        check(await page.evaluate(EXIDS) == ["barbell-bench-press", "treadmill-run"], "a barbell weight isn't relabeled as dumbbells")
        # Other equipment for the same lift names the matching exercise, and a weight that would change meaning still goes to History
        r = await say("yesterday's bench was on the smith machine")
        await expect(r).to_contain_text("I’ll change it to Smith machine bench press")
        check(await page.evaluate(EXIDS) == ["barbell-bench-press", "treadmill-run"], "nothing changed before yes")
        r = await say("yes")
        await expect(r).to_contain_text("Changed and saved")
        check(await page.evaluate(EXIDS) == ["smith-machine-bench-press", "treadmill-run"], "the workout now shows the Smith machine bench press")
        check(await page.evaluate(SETS) == original, "the weights and reps stayed as logged")
        r = await say("undo that")
        await expect(r).to_contain_text("Undone.")
        check(await page.evaluate(EXIDS) == ["barbell-bench-press", "treadmill-run"], "undo put barbell bench back")
        r = await say("I used dumbbells for bench yesterday")
        await expect(r).to_contain_text("record weight differently")
        check(await page.evaluate(EXIDS) == ["barbell-bench-press", "treadmill-run"], "a barbell weight isn't relabeled as dumbbells")
        for other in ("assisted pull-up machine", "front plank"):
            r = await say(f"change yesterday's bench to {other}")
            await expect(r).to_contain_text("timed, assisted or per-side sets")
            check(await page.evaluate(EXIDS) == ["barbell-bench-press", "treadmill-run"], f"bench isn't relabeled as {other}")
        check(await page.evaluate(OLD) == older, "the older workout was never touched")
        check(not errors, f"no page errors {errors}")
        check(not blocked, f"no network outside the app {blocked}")
        await ctx.close(); await browser.close()
    print("coach_history_words_accept: PASS")

try:
    asyncio.run(main())
except Fail as e:
    print("FAIL", e); sys.exit(1)
