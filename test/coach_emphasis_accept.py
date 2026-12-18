"""Coach on the device, Workout Builder directive §15: "focus more on my shoulders" adds one set to each shoulder
exercise for the rest of the program through the plan review; "without making my workouts longer" takes a set from
another accessory or explains why it can't; a group missing from the plan is explained. Nothing saves before Save.
Synthetic plan, no AI consent, all non-loopback traffic blocked."""
import asyncio, json, os, sys
from playwright.async_api import async_playwright, expect

BASE = os.environ.get("RW_BASE", "http://127.0.0.1:3187")
SEED = """async () => {
  const a = (new Date().getDay() + 2) % 7, b = (new Date().getDay() + 4) % 7;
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
        original = await page.evaluate(BLOCKS)
        today = await page.evaluate("new Date().getDay()")
        a, b = (today + 2) % 7, (today + 4) % 7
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

        # Unsaid scope: Coach asks, then the rest of this phase gets one more working set and the next phase stays
        r = await say("Add more exercises for my arms without making my workouts longer.")
        await expect(r).to_contain_text("Your plan has no arm exercises")
        r = await say("More shoulder work without making my workouts longer")
        await expect(r).to_contain_text("no other accessory with sets to spare")
        check(await page.evaluate(BLOCKS) == original, "explained refusals change nothing")
        r = await say("I want to focus more on my shoulders.")
        await expect(r).to_contain_text("More shoulder work")
        await expect(r).to_contain_text("Dumbbell lateral raise")
        check(await page.evaluate(BLOCKS) == original, "nothing saves before Save")
        await r.locator('[data-act="coachChangeConfirm"]').click()
        await expect(answers.last).to_contain_text("Saved")
        for w in (1, 2):
            items = await page.evaluate(DAYITEMS, [w, a])
            lat = next(i for i in items if i["exId"] == "dumbbell-lateral-raise")
            bench = next(i for i in items if i["exId"] == "barbell-bench-press")
            check(lat["sets"] == 4 and bench["sets"] == 3, "week %d: lateral raise 4 sets, bench unchanged" % w)
        check(not errors, "no page errors: %s" % errors)
        check(not blocked, "no outside requests")
        await browser.close()
        print("PASS Coach adds sets for a muscle group through the plan review")

asyncio.run(main())
