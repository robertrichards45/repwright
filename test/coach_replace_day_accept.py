"""Universal editing: asking Coach to replace one day's workout with another's ("replace Thursday with Monday's
workout", "make Thursday the same as Monday") asks which weeks when the request doesn't say, puts a copy of the first
day in place of the second, keeps the first day, changes only the weeks asked for, saves only through the review
card, and can be undone. Synthetic plan, no AI consent, all non-loopback traffic blocked."""
import asyncio, json, os, sys
from playwright.async_api import async_playwright, expect

BASE = os.environ.get("RW_BASE", "http://127.0.0.1:3187")
SEED = """async () => {
  const a = (new Date().getDay() + 2) % 7, b = (new Date().getDay() + 4) % 7;
  await RWDB.put('programs','pa',{id:'pa', name:'List plan', weeksTotal:4, blocks:[{name:'Build', weeks:[1,2,3,4], days:[
    {dow:a, name:'Upper A', items:[{exId:'barbell-bench-press', ex:'Barbell bench press', kind:'main', sets:3, reps:'8', load:'185 lb', rest:120},
      {exId:'dumbbell-lateral-raise', ex:'Dumbbell lateral raise', kind:'acc', sets:3, reps:'12', load:'', rest:60}]},
    {dow:b, name:'Lower A', items:[{exId:'back-squat', ex:'Back squat', kind:'main', sets:3, reps:'5', load:'225 lb', rest:180},
      {exId:'dumbbell-walking-lunge', ex:'Dumbbell walking lunge', kind:'acc', sets:3, reps:'10', load:'', rest:90}]}]}]});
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
        a, b, c = (today + 2) % 7, (today + 4) % 7, (today + 3) % 7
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

        names = lambda items: [i["exId"] for i in items]
        upper = names(await page.evaluate(DAYITEMS, [4, a]))

        # Every week: the Lower A day becomes a copy of Upper A, and Upper A stays
        card = await say(f"Replace my {DOWL[b]} workout with my {DOWL[a]} workout every week")
        await expect(card).to_contain_text("is replaced by a copy")
        check(await page.evaluate(BLOCKS) == original, "nothing saves before Save")
        await card.locator('[data-act="coachChangeConfirm"]').click()
        await expect(answers.last).to_contain_text("Saved to your plan")
        week4 = await page.evaluate(WEEK, 4)
        check(week4.get(str(b)) == "Upper A" and week4.get(str(a)) == "Upper A" and "Lower A" not in week4.values(), f"Upper A replaced Lower A {week4}")
        check(names(await page.evaluate(DAYITEMS, [4, b])) == upper, "every exercise was copied")
        r = await say("undo that")
        await expect(r).to_contain_text("Undone.")
        await restored(); check(True, "undo brought Lower A back")

        # Next week only
        card = await say(f"Make {DOWL[b]} the same as {DOWL[a]} next week")
        await card.locator('[data-act="coachChangeConfirm"]').click()
        await expect(answers.last).to_contain_text("Saved to your plan")
        w1, w2, w3 = [await page.evaluate(WEEK, w) for w in (1, 2, 3)]
        check(w2.get(str(b)) == "Upper A" and w1.get(str(b)) == "Lower A" and w3.get(str(b)) == "Lower A", f"only week 2 changed {w1} {w2} {w3}")
        r = await say("undo that")
        await expect(r).to_contain_text("Undone.")
        await restored(); check(True, "undo put week 2 back")

        # Unsaid weeks: Coach asks, and Cancel saves nothing
        r = await say(f"replace {DOWL[b]} with {DOWL[a]}")
        await expect(r).to_contain_text("this week only, or every week")
        i = await answers.count()
        await r.locator('[data-act="coachChoice"]', has_text="Every week").click()
        card = answers.nth(i)
        await card.locator('[data-act="coachChangeCancel"]').click()
        await expect(answers.last).to_contain_text("didn’t change anything")
        check(await page.evaluate(BLOCKS) == original, "Cancel saves nothing")
        check(not errors, f"no page errors {errors}")
        check(not blocked, f"no network outside the app {blocked}")
        await ctx.close(); await browser.close()
    print("coach_replace_day_accept: PASS")

try:
    asyncio.run(main())
except Fail as e:
    print("FAIL", e); sys.exit(1)
