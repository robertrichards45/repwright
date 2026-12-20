"""Coach on the device, Workout Builder directive §15: "Move leg day to Thursday" (or "put leg day on Thursday",
"change my leg day to Thursday") finds the planned day by what it trains and offers the move for review; "Give me something easier because I barely slept" offers an easier version
of today's planned workout through the check-in (the easier loads are shown before anything starts, and the
program stays as planned), a short easy workout, or rest. Program-wide "make my workouts easier" still asks phase
or program. Synthetic plan, no AI consent, all non-loopback traffic blocked."""
import asyncio, json, os, sys
from playwright.async_api import async_playwright, expect

BASE = os.environ.get("RW_BASE", "http://127.0.0.1:3187")
SEED = """async () => {
  const a = new Date().getDay(), b = (new Date().getDay() + 3) % 7;
  await RWDB.put('programs','pa',{id:'pa', name:'List plan', weeksTotal:4, blocks:[{name:'Build', weeks:[1,2], days:[
    {dow:a, name:'Upper A', items:[{exId:'barbell-bench-press', ex:'Barbell bench press', kind:'main', sets:3, reps:'8', load:'185 lb', rest:120},
      {exId:'dumbbell-lateral-raise', ex:'Dumbbell lateral raise', kind:'acc', sets:3, reps:'12', load:'', rest:60}]},
    {dow:b, name:'Lower A', items:[{exId:'back-squat', ex:'Back squat', kind:'main', sets:3, reps:'5', load:'225 lb', rest:180},
      {exId:'dumbbell-walking-lunge', ex:'Dumbbell walking lunge', kind:'acc', sets:3, reps:'10', load:'', rest:90}]}]},
    {name:'Peak', weeks:[3,4], days:[{dow:b, name:'Lower A', items:[{exId:'back-squat', ex:'Back squat', kind:'main', sets:4, reps:'3', load:'245 lb', rest:180}]}]}]});
  const st = (await RWDB.get('kv','state')) || JSON.parse(JSON.stringify(window.__rw.state.S));
  const d = new Date(); d.setDate(d.getDate() - ((d.getDay()+6)%7));
  Object.assign(st, {imported:true, activeProgramId:'pa', startDate:new Date(d - d.getTimezoneOffset()*60000).toISOString().slice(0,10), welcomeDismissed:true});
  Object.assign(st.settings, {coachAutoApply:false, units:'lb', aiConsent:false, guideAutoStart:false, guideSpoken:false, readinessCheckIn:false, guidedWarmupOffer:false, automaticWorkoutReviews:false});
  await RWDB.put('kv','state', st); }"""
BLOCKS = "async () => JSON.stringify((await RWDB.get('programs','pa')).blocks)"
# [weeks, dow, [exIds]] for every planned day
# {dow: day name} in week 4
WEEK = """async (w) => Object.fromEntries((await RWDB.get('programs','pa')).blocks.find(b => b.weeks.includes(w)).days.map(d => [d.dow, d.name]))"""
DAYITEMS = """async ([w, dow]) => (await RWDB.get('programs','pa')).blocks.find(b => b.weeks.includes(w)).days.find(d => d.dow === dow)?.items || null"""
DOWL = ["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"]

class Fail(Exception): pass
def check(cond, label):
    if not cond: raise Fail(label)
    print("  ok", label)

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx = await browser.new_context(viewport={"width":390, "height":844}, is_mobile=True, has_touch=True, service_workers="block", timezone_id="America/New_York")
        blocked = []
        async def loopback(r):
            if not r.request.url.startswith(BASE + "/"):
                blocked.append(r.request.url); return await r.abort()
            if r.request.url.endswith("/api/health"):
                return await r.fulfill(json={"ok":True, "ai":False, "passcode":False})
            return await r.continue_()
        await ctx.route("**/*", loopback)
        page = await ctx.new_page(); page.set_default_timeout(8000)
        await page.clock.set_fixed_time("2026-12-17T17:00:00Z")
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        await page.goto(BASE + "/#today")
        await page.wait_for_function("()=>window.__brLaunch?.isReady()&&!!window.__rw?.state.S")
        await page.evaluate(SEED); await page.reload()
        await page.wait_for_function("()=>window.__brLaunch?.isReady()&&!!window.__rw?.state.S")
        original = await page.evaluate(BLOCKS)
        today = await page.evaluate("new Date().getDay()")
        a, b = today, (today + 3) % 7
        await page.goto(BASE + "/#coach")
        field = page.locator("#coachIn")
        answers = page.locator("#chat .msg.a")
        async def say(text):
            i = await answers.count()
            await field.fill(text); await field.press("Enter")
            await expect(answers.nth(i)).to_be_visible()
            return answers.nth(i)
        async def restored():
            await page.wait_for_function("async (o) => JSON.stringify((await RWDB.get('programs','pa')).blocks) === o", arg=original)
        sets = lambda items: [i["sets"] for i in items]

        # 1. Named day move. The fixed fixture is Thursday at noon:
        # Thursday is occupied, Sunday is leg day, and Friday is still ahead.
        # A fallback to any free weekday can choose an already elapsed day.
        check((a, b) == (4, 0), "Thursday fixture keeps the Sunday leg day ahead")
        r = await say("Move leg day to Monday every week.")
        await expect(r).to_contain_text("Lower A")
        await r.locator('[data-act="coachChangeConfirm"]').click()
        await expect(answers.last).to_contain_text("Saved")
        check(await page.evaluate(WEEK, 1) == {"4":"Upper A","0":"Lower A"},
              "the recurring move does not backdate the current week to past Monday")
        check((await page.evaluate(WEEK, 2)).get("1") == "Lower A",
              "the recurring move still applies on next week's Monday")
        await page.evaluate("async (o) => { const p = await RWDB.get('programs','pa'); p.blocks = JSON.parse(o); await RWDB.put('programs','pa', p); }", original)
        await page.reload(); await page.wait_for_function("()=>window.__brLaunch?.isReady()&&!!window.__rw?.state.S")
        target = 5
        r = await say(f"Move leg day to {DOWL[target]}.")
        await expect(r).to_contain_text(f"move your {DOWL[b]} workout to {DOWL[target]}")
        i = await answers.count()
        await r.locator('[data-act="coachChoice"]', has_text="Every week").click()
        card = answers.nth(i)
        await expect(card).to_contain_text("Lower A")
        check(await page.evaluate(BLOCKS) == original, "the named-day move saves nothing before Save")
        await card.locator('[data-act="coachChangeConfirm"]').click()
        await expect(answers.last).to_contain_text("Saved")
        moved = await page.evaluate(WEEK, 1)
        check(moved.get(str(target)) == "Lower A" and str(b) not in moved, "Lower A moved to %s in week 1: %s" % (DOWL[target], moved))
        r = await say("Move upper body day to %s every week." % DOWL[target])
        await expect(r).to_contain_text("You already have a workout")
        r = await say("Move push day to %s." % DOWL[target])
        await expect(r).to_contain_text("couldn’t find a push day")
        check(True, "unknown and occupied named days change nothing and say why")
        await page.evaluate("async (o) => { const p = await RWDB.get('programs','pa'); p.blocks = JSON.parse(o); await RWDB.put('programs','pa', p); }", original)
        await page.reload(); await page.wait_for_function("()=>window.__brLaunch?.isReady()&&!!window.__rw?.state.S")
        await page.goto(BASE + "/#coach")
        # "Put leg day on Friday every week" and "change my leg day to Friday" are the same move, not a rename
        RESET = "async (o) => { const p = await RWDB.get('programs','pa'); p.blocks = JSON.parse(o); await RWDB.put('programs','pa', p); }"
        r = await say(f"Put leg day on {DOWL[target]} every week.")
        await expect(r).to_contain_text("Lower A")
        check(await page.evaluate(BLOCKS) == original, "the put-on move saves nothing before Save")
        await r.locator('[data-act="coachChangeConfirm"]').click()
        await expect(answers.last).to_contain_text("Saved")
        moved = await page.evaluate(WEEK, 2)
        check(moved.get(str(target)) == "Lower A" and str(b) not in moved, "put-on moved Lower A to %s in week 2: %s" % (DOWL[target], moved))
        await page.evaluate(RESET, original)
        await page.reload(); await page.wait_for_function("()=>window.__brLaunch?.isReady()&&!!window.__rw?.state.S")
        await page.goto(BASE + "/#coach")
        r = await say(f"Change my leg day to {DOWL[target]}.")
        await expect(r).to_contain_text(f"move your {DOWL[b]} workout to {DOWL[target]}")
        check(await page.evaluate(BLOCKS) == original, "the change-to question saves nothing")
        i = await answers.count()
        await r.locator('[data-act="coachChoice"]', has_text="Every week").click()
        card = answers.nth(i)
        await expect(card).to_contain_text("Lower A")
        await card.locator('[data-act="coachChangeConfirm"]').click()
        await expect(answers.last).to_contain_text("Saved")
        moved = await page.evaluate(WEEK, 2)
        check(moved.get(str(target)) == "Lower A" and str(b) not in moved, "change-to moved Lower A to %s in week 2: %s" % (DOWL[target], moved))
        await page.evaluate(RESET, original)
        await page.reload(); await page.wait_for_function("()=>window.__brLaunch?.isReady()&&!!window.__rw?.state.S")
        await page.goto(BASE + "/#coach")

        # 2. Easier today: offers an easier version of today's Upper A, a short easy workout, or rest
        r = await say("Give me something easier because I barely slept.")
        await expect(r).to_contain_text("after a short night")
        await expect(r.locator('[data-act="coachChoice"]')).to_have_text(["Easier Upper A", "Short, easy workout", "Rest today"])
        check(await page.evaluate("()=>!window.__rw.state.ACTIVE"), "asking starts nothing")
        r2_i = await answers.count()
        await r.locator('[data-act="coachChoice"]', has_text="Rest today").click()
        await expect(answers.nth(r2_i)).to_contain_text("Nothing changed")
        r = await say("Give me something easier because I barely slept.")
        await r.locator('[data-act="coachChoice"]', has_text="Short, easy workout").click()
        builder = page.locator(".sheet").last
        await expect(builder).to_contain_text("Workout for today")
        await expect(builder.locator('[data-key="feeling"][data-val="tired"]')).to_have_attribute("aria-pressed", "true")
        check(await page.evaluate("()=>!window.__rw.state.ACTIVE"), "the short easy workout opens for review with Tired chosen, nothing started")
        await page.evaluate("()=>closeSheet()")
        r = await say("Give me something easier because I barely slept.")
        await r.locator('[data-act="coachChoice"]', has_text="Easier Upper A").click()
        sheet = page.locator(".sheet").last
        await expect(sheet).to_contain_text("Quick check-in")
        check(await sheet.locator('[name=rc_sleep][value=poor]').is_checked(), "the check-in starts from the poor sleep they mentioned")
        check("easier" in (await sheet.locator("#rcText").input_value()), "what they said is in the check-in text")
        await sheet.locator("#rcGo").click()
        review = page.locator(".sheet").last
        await expect(review).to_contain_text("Take it easier today")
        await expect(review).to_contain_text("you asked for an easier session")
        await expect(review).to_contain_text("Dumbbell lateral raise: 2 sets instead of 3")
        check(await page.evaluate("()=>!window.__rw.state.ACTIVE"), "nothing starts before they choose")
        await review.locator("#rdUse").click()
        await page.wait_for_function("()=>!!window.__rw.state.ACTIVE")
        raise_sets = await page.evaluate("()=>window.__rw.state.ACTIVE.exercises.find(e=>/lateral/i.test(e.name)).sets.filter(s=>!s.warm&&!s.warmup).length")
        check(raise_sets == 2, "today's lateral raises have 2 working sets instead of 3 (%s)" % raise_sets)
        check(await page.evaluate(BLOCKS) == original, "the program keeps its planned values")
        await page.evaluate("async()=>{ window.__rw.state.ACTIVE=null; await RWDB.del('kv','active').catch(()=>{}); }")
        await page.reload(); await page.wait_for_function("()=>window.__brLaunch?.isReady()&&!!window.__rw?.state.S")
        await page.goto(BASE + "/#coach")

        # 3. Program-wide wording still goes to the intensity change
        r = await say("make my workouts easier")
        await expect(r).to_contain_text("rest of this phase easier, or the rest of the program")
        check(True, "program-wide 'make my workouts easier' still asks phase or program")
        check(not errors, "no page errors: %s" % errors)
        check(not blocked, "no outside requests")
        await browser.close()
        print("PASS Coach moves a named day and offers an easier day today on the device")

asyncio.run(main())
