"""Universal editing: asking Coach to copy a whole planned day ("copy my Tuesday workout to Wednesday") asks which
weeks when the request doesn't say, keeps the original day, copies every exercise, refuses to put a second workout on a
busy day, saves only through the review card, and can be undone. Synthetic plan, no AI consent, all non-loopback
traffic blocked."""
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

        # A copy that doesn't say which weeks asks first, then copies the whole day and keeps the original
        r = await say(f"Copy my {DOWL[a]} workout to {DOWL[c]}")
        await expect(r).to_contain_text("this week only, or every week")
        check(await page.evaluate(BLOCKS) == original, "nothing changes before the question is answered")
        await r.locator('[data-act="coachChoice"]', has_text="Every week").click()
        card = answers.last
        await expect(card.locator('[data-act="coachChangeConfirm"]')).to_be_visible()
        await expect(card).to_contain_text("stays as it is")
        check(await page.evaluate(BLOCKS) == original, "nothing saves before Save")
        await card.locator('[data-act="coachChangeConfirm"]').click()
        await expect(answers.last).to_contain_text("Saved to your plan")
        week4 = await page.evaluate(WEEK, 4)
        check(week4.get(str(c)) == "Upper A" and week4.get(str(a)) == "Upper A", f"Upper A is on {DOWL[a]} and {DOWL[c]} {week4}")
        copied, kept = await page.evaluate(DAYITEMS, [4, c]), await page.evaluate(DAYITEMS, [4, a])
        check(copied == kept and len(copied) == 2, f"every exercise was copied {copied}")
        r = await say("undo that")
        await expect(r).to_contain_text("Undone.")
        await restored(); check(True, "undo took the copy away")

        # One week only leaves the other weeks alone
        card = await say(f"Repeat {DOWL[a]}'s workout on {DOWL[c]} next week")
        await card.locator('[data-act="coachChangeConfirm"]').click()
        await expect(answers.last).to_contain_text("Saved to your plan")
        week1, week2, week3 = await page.evaluate(WEEK, 1), await page.evaluate(WEEK, 2), await page.evaluate(WEEK, 3)
        check(week2.get(str(c)) == "Upper A" and str(c) not in week1 and str(c) not in week3, f"only week 2 got the copy {week1} {week2} {week3}")
        r = await say("take that back")
        await expect(r).to_contain_text("Undone.")
        await restored(); check(True, "“take that back” restored the plan")

        # A day that already has a workout isn't doubled up
        r = await say(f"Copy my {DOWL[a]} workout to {DOWL[b]} every week")
        await expect(r).to_contain_text("already has Lower A")
        check(await page.evaluate(BLOCKS) == original, "copying onto a busy day changes nothing")

        # Cancel saves nothing
        r = await say(f"Copy my {DOWL[a]} workout to {DOWL[c]} every week")
        await answers.last.locator('[data-act="coachChangeCancel"]').click()
        await expect(answers.last).to_contain_text("didn’t change anything")
        check(await page.evaluate(BLOCKS) == original, "Cancel saves nothing")
        check(not errors, f"no page errors {errors}")
        check(not blocked, f"no network outside the app {blocked}")
        await ctx.close(); await browser.close()
    print("coach_copy_day_accept: PASS")

try:
    asyncio.run(main())
except Fail as e:
    print("FAIL", e); sys.exit(1)
