"""Coach on the device, Workout Builder directive §15/§16: "I don't want to do lateral raises anymore" offers a
same-pattern replacement in the current plan (through the plan review), keeping it out of new plans only, or never
mind. Only a choice saves the kept-out preference; the plan changes only on Save. Synthetic plan, no AI consent, all
non-loopback traffic blocked."""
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
        AVOID = "async()=>JSON.stringify((await RWDB.get('kv','state')).avoidExercises||[])"
        r = await say("I don't want to do lateral raises anymore.")
        await expect(r).to_contain_text("no more Dumbbell lateral raise")
        choices = r.locator('[data-act="coachChoice"]')
        await expect(choices).to_have_count(3)
        use = (await choices.first.inner_text()).strip()
        check(use.startswith("Use ") and use.endswith(" instead"), "offers a replacement: %s" % use)
        sub = use[4:-8]
        check(await page.evaluate(AVOID) == "[]", "asking saves nothing")
        i = await answers.count()
        await r.locator('[data-act="coachChoice"]', has_text="Never mind").click()
        await expect(answers.nth(i)).to_contain_text("nothing changed")
        check(await page.evaluate(AVOID) == "[]" and await page.evaluate(BLOCKS) == original, "Never mind changes nothing")

        r = await say("I don't want to do lateral raises anymore.")
        i = await answers.count()
        await r.locator('[data-act="coachChoice"]', has_text="Use ").click()
        card = answers.nth(i)
        await expect(card).to_contain_text("Replace Dumbbell lateral raise with " + sub)
        check("dumbbell-lateral-raise" in await page.evaluate(AVOID), "the kept-out preference is saved")
        check(await page.evaluate(BLOCKS) == original, "the plan is unchanged before Save")
        await card.locator('[data-act="coachChangeConfirm"]').click()
        await expect(answers.last).to_contain_text("Saved")
        after = await page.evaluate(BLOCKS)
        check("dumbbell-lateral-raise" not in after and sub in after, "the plan uses %s instead" % sub)

        r = await say("no more burpees")
        await expect(r).to_contain_text("no more Burpee")
        i = await answers.count()
        await r.locator('[data-act="coachChoice"]', has_text="Keep it out of my plans").click()
        await expect(answers.nth(i)).to_contain_text("Saved")
        check("burpee" in await page.evaluate(AVOID), "an exercise not in the plan is kept out of new plans")
        r = await say("I don't want to do that exercise anymore")
        await expect(r).to_contain_text("Which exercise?")
        check(not errors, "no page errors: %s" % errors)
        check(not blocked, "no outside requests")
        await browser.close()
        print("PASS Coach keeps an exercise out for good and replaces it in the plan after review")

asyncio.run(main())
