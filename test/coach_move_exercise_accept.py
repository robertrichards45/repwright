"""Universal editing: asking Coach to move one exercise to another day ("move lateral raises to Wednesday") asks which
weeks when the request doesn't say, carries the exercise's sets and reps with it, saves only through the review card,
keeps a day's only main lift in place, and can be undone. Synthetic plan, no AI consent, all non-loopback traffic
blocked."""
import asyncio, json, os, sys
from playwright.async_api import async_playwright, expect

BASE = os.environ.get("RW_BASE", "http://127.0.0.1:3187")
SEED = """async () => {
  const dow = new Date().getDay(), next = (dow + 1) % 7;
  await RWDB.put('programs','pa',{id:'pa', name:'List plan', weeksTotal:4, blocks:[{name:'Build', weeks:[1,2,3,4], days:[
    {dow, name:'Upper A', items:[{exId:'barbell-bench-press', ex:'Barbell bench press', kind:'main', sets:3, reps:'8', load:'185 lb', rest:120},
      {exId:'dumbbell-lateral-raise', ex:'Dumbbell lateral raise', kind:'acc', sets:3, reps:'12', load:'', rest:60}]},
    {dow:next, name:'Lower A', items:[{exId:'back-squat', ex:'Back squat', kind:'main', sets:3, reps:'5', load:'225 lb', rest:180},
      {exId:'dumbbell-walking-lunge', ex:'Dumbbell walking lunge', kind:'acc', sets:3, reps:'10', load:'', rest:90}]}]}]});
  const st = (await RWDB.get('kv','state')) || JSON.parse(JSON.stringify(window.__rw.state.S));
  const d = new Date(); d.setDate(d.getDate() - ((d.getDay()+6)%7));
  Object.assign(st, {imported:true, activeProgramId:'pa', startDate:new Date(d - d.getTimezoneOffset()*60000).toISOString().slice(0,10), welcomeDismissed:true});
  Object.assign(st.settings, {coachAutoApply:false, units:'lb', aiConsent:false, guideAutoStart:false, guideSpoken:false, readinessCheckIn:false, guidedWarmupOffer:false, automaticWorkoutReviews:false});
  await RWDB.put('kv','state', st); }"""
BLOCKS = "async () => JSON.stringify((await RWDB.get('programs','pa')).blocks)"
# [weeks, dow, [exIds]] for every planned day
DAYS = """async () => (await RWDB.get('programs','pa')).blocks.flatMap(b => b.days.map(d => [b.weeks, d.dow, d.items.map(i => i.exId)]))"""
ITEM = """async (id) => (await RWDB.get('programs','pa')).blocks.flatMap(b => b.days.flatMap(d => d.items)).find(i => i.exId === id) || null"""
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
        nxt = (today + 1) % 7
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

        # A bare weekday asks which weeks, then moves it with its sets and reps
        r = await say(f"Move lateral raises to {DOWL[nxt]}")
        await expect(r).to_contain_text("this week only, or every week")
        check(await page.evaluate(BLOCKS) == original, "nothing changes before the question is answered")
        await r.locator('[data-act="coachChoice"]', has_text="Every week").click()
        card = answers.last
        await expect(card.locator('[data-act="coachChangeConfirm"]')).to_be_visible()
        check(await page.evaluate(BLOCKS) == original, "nothing saves before Save")
        await card.locator('[data-act="coachChangeConfirm"]').click()
        await expect(answers.last).to_contain_text("Saved to your plan")
        days = await page.evaluate(DAYS)
        later = {d[1]: d[2] for d in days if 4 in d[0]}
        check("dumbbell-lateral-raise" in later[nxt] and "dumbbell-lateral-raise" not in later[today], f"lateral raises moved to {DOWL[nxt]} {later}")
        item = await page.evaluate(ITEM, "dumbbell-lateral-raise")
        check(item["sets"] == 3 and item["reps"] == "12", f"its sets and reps moved with it {item}")
        r = await say("undo that")
        await expect(r).to_contain_text("Undone.")
        await restored(); check(True, "undo put lateral raises back")

        # "To tomorrow" moves it for that one week only; on Sunday, tomorrow starts a new program week and is refused
        if today == 0:
            r = await say("Move lateral raises to tomorrow")
            await expect(r).to_contain_text("Tomorrow starts a new week")
            check(await page.evaluate(BLOCKS) == original, "a move across program weeks changes nothing")
        else:
            card = await say("Move lateral raises to tomorrow")
            await card.locator('[data-act="coachChangeConfirm"]').click()
            await expect(answers.last).to_contain_text("Saved to your plan")
            hits = [d for d in await page.evaluate(DAYS) if d[1] == nxt and "dumbbell-lateral-raise" in d[2]]
            check(len(hits) == 1 and len(hits[0][0]) == 1, f"only one week changed {hits}")
            r = await say("take that back")
            await expect(r).to_contain_text("Undone.")
            await restored(); check(True, "“take that back” restored the plan")

        # The only main lift stays on its day
        r = await say(f"Move barbell bench press to {DOWL[nxt]} every week")
        await expect(r).to_contain_text("main lift")
        check(await page.evaluate(BLOCKS) == original, "moving the only main lift changes nothing")

        # Cancel saves nothing
        card = await say(f"Move lateral raises to {DOWL[nxt]} this week")
        await card.locator('[data-act="coachChangeCancel"]').click()
        await expect(answers.last).to_contain_text("didn’t change anything")
        check(await page.evaluate(BLOCKS) == original, "Cancel saves nothing")
        check(not errors, f"no page errors {errors}")
        check(not blocked, f"no network outside the app {blocked}")
        await ctx.close(); await browser.close()
    print("coach_move_exercise_accept: PASS")

try:
    asyncio.run(main())
except Fail as e:
    print("FAIL", e); sys.exit(1)
