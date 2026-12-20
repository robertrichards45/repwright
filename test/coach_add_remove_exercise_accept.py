"""Universal editing: asking Coach to add or remove one exercise ("add 3 sets of 15 face pulls to tomorrow's workout",
"add face pulls to Wednesday", "add face pulls after back squat on Wednesday", "remove lunges") saves only through the review card, asks which workouts when the
request doesn't say, keeps a day's only main lift, and can be undone. Synthetic plan, no AI consent, all non-loopback
traffic blocked."""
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

        # A day must be named for an addition
        r = await say("Add face pulls to my plan")
        await expect(r).to_contain_text("Which day should I add")
        check(await page.evaluate(BLOCKS) == original, "adding with no day asks which day and changes nothing")

        # Tomorrow only, with sets and reps, through the review card
        card = await say("Add 3 sets of 15 face pulls to tomorrow's workout")
        await expect(card).to_contain_text("Face pull")
        check(await page.evaluate(BLOCKS) == original, "nothing saves before Save")
        await card.locator('[data-act="coachChangeConfirm"]').click()
        await expect(answers.last).to_contain_text("Saved to your plan")
        days = await page.evaluate(DAYS)
        hits = [d for d in days if "face-pull-cable" in d[2]]
        check(len(hits) == 1 and hits[0][1] == nxt and len(hits[0][0]) == 1, f"face pulls were added to tomorrow's workout only {hits}")
        item = await page.evaluate(ITEM, "face-pull-cable")
        check(item["sets"] == 3 and item["reps"] == "15" and item["kind"] == "acc", f"the added exercise has the asked sets and reps {item}")
        check(all(d[2][:2] == ["barbell-bench-press", "dumbbell-lateral-raise"] for d in days if d[1] == today), "today's workout is unchanged")
        r = await say("undo that")
        await expect(r).to_contain_text("Undone.")
        await restored(); check(True, "undo removed the added exercise")

        # A bare weekday asks once, then saves for every one of that weekday
        r = await say(f"Add face pulls to {DOWL[nxt]}")
        await expect(r).to_contain_text(f"every {DOWL[nxt]}")
        await r.locator('[data-act="coachChoice"]', has_text=f"Every {DOWL[nxt]}").click()
        card = answers.last
        await expect(card.locator('[data-act="coachChangeConfirm"]')).to_be_visible()
        await card.locator('[data-act="coachChangeConfirm"]').click()
        await expect(answers.last).to_contain_text("Saved to your plan")
        days = await page.evaluate(DAYS)
        later = [d for d in days if d[1] == nxt and 4 in d[0]]
        check(later and "face-pull-cable" in later[0][2], "every later weekday got face pulls")
        check(not any("face-pull-cable" in d[2] for d in days if d[1] != nxt), "no other weekday changed")
        r = await say("take that back")
        await expect(r).to_contain_text("Undone.")
        await restored(); check(True, "“take that back” removed it again")

        # "Add face pulls after back squat on <day> every week" puts it right after the squat in every one of that weekday
        card = await say(f"Add face pulls after back squat on {DOWL[nxt]} every week")
        await expect(card).to_contain_text("after Back squat")
        await expect(card.locator('[data-act="coachChangeConfirm"]')).to_be_visible()
        check(await page.evaluate(BLOCKS) == original, "the placed add saves nothing before Save")
        await card.locator('[data-act="coachChangeConfirm"]').click()
        await expect(answers.last).to_contain_text("Saved to your plan")
        days = await page.evaluate(DAYS)
        later = [d for d in days if d[1] == nxt and 4 in d[0]]
        check(later and later[0][2][:3] == ["back-squat", "face-pull-cable", "dumbbell-walking-lunge"], f"face pulls come right after the back squat {later}")
        r = await say("undo that")
        await expect(r).to_contain_text("Undone.")
        await restored(); check(True, "undo removed the placed face pulls")
        r = await say(f"Add face pulls after deadlifts on {DOWL[nxt]}")
        await expect(r).to_contain_text("in your plan to put")
        check(await page.evaluate(BLOCKS) == original, "an anchor that isn't planned changes nothing")
        # "Add face pulls to every workout" adds it to each planned day through one review with undo
        card = await say("Add face pulls to every workout")
        await expect(card.locator('[data-act="coachChangeConfirm"]')).to_be_visible()
        check(await page.evaluate(BLOCKS) == original, "the every-workout review saves nothing")
        await card.locator('[data-act="coachChangeConfirm"]').click()
        await expect(answers.last).to_contain_text("Saved to your plan")
        await page.wait_for_function("async () => (await RWDB.get('programs','pa')).blocks.every(b => b.days.every(d => d.items.some(i => i.exId === 'face-pull-cable')))")
        check(True, "every planned day has face pulls")
        r = await say("undo that")
        await expect(r).to_contain_text("Undone.")
        await restored(); check(True, "undo took face pulls out of every day")
        # "Superset bench with lateral raises every week" pairs them in the Upper day, then "stop supersetting" takes them apart
        card = await say("superset bench with lateral raises every week")
        await expect(card).to_contain_text("Superset Barbell bench press with Dumbbell lateral raise")
        check(await page.evaluate(BLOCKS) == original, "the superset review saves nothing")
        await card.locator('[data-act="coachChangeConfirm"]').click()
        await expect(answers.last).to_contain_text("Saved to your plan")
        upper = await page.evaluate("async () => (await RWDB.get('programs','pa')).blocks.flatMap(b => b.days.filter(d => d.name === 'Upper A').map(d => d.items.map(i => [i.exId, i.group || '', i.rest])))")
        check(all(d == [["barbell-bench-press", "A", 0], ["dumbbell-lateral-raise", "A", 120]] for d in upper), f"bench and lateral raises are superset A with 2 minutes after the pair {upper}")
        r = await say("undo that")
        await expect(r).to_contain_text("Undone.")
        await restored(); check(True, "undo took the superset apart")
        r = await say("stop supersetting bench and lateral raises every week")
        await expect(r).to_contain_text("aren’t a superset")
        check(await page.evaluate(BLOCKS) == original, "taking apart lifts that aren't a superset changes nothing")
        # "Swap the order of back squat and lunges every week": the two trade places in the Lower day
        card = await say("swap the order of back squat and lunges every week")
        await expect(card).to_contain_text("Swap the order of Back squat and Dumbbell walking lunge")
        await card.locator('[data-act="coachChangeConfirm"]').click()
        await expect(answers.last).to_contain_text("Saved to your plan")
        lower = await page.evaluate("async () => (await RWDB.get('programs','pa')).blocks.flatMap(b => b.days.filter(d => d.name === 'Lower A').map(d => d.items.map(i => i.exId)))")
        check(all(d[:2] == ["dumbbell-walking-lunge", "back-squat"] for d in lower), f"lunges now come before the back squat {lower}")
        r = await say("undo that")
        await expect(r).to_contain_text("Undone.")
        await restored(); check(True, "undo put the back squat first again")

        # Removal asks which workouts, then removes it from all future workouts
        r = await say("Remove lunges")
        await expect(r).to_contain_text("Should I remove Dumbbell walking lunge")
        await r.locator('[data-act="coachChoice"]', has_text="All future workouts").click()
        card = answers.last
        await expect(card.locator('[data-act="coachChangeConfirm"]')).to_be_visible()
        await card.locator('[data-act="coachChangeConfirm"]').click()
        await expect(answers.last).to_contain_text("Saved to your plan")
        days = await page.evaluate(DAYS)
        check(not any("dumbbell-walking-lunge" in d[2] for d in days if 4 in d[0]), "lunges are gone from future workouts")
        check(all("back-squat" in d[2] for d in days if d[1] == nxt), "the main lift stayed")
        r = await say("undo that")
        await expect(r).to_contain_text("Undone.")
        await restored(); check(True, "undo put lunges back")

        # "This <today's weekday>" means today's workout, not next week's
        card = await say(f"Add face pulls to this {DOWL[today]}")
        await card.locator('[data-act="coachChangeConfirm"]').click()
        await expect(answers.last).to_contain_text("Saved to your plan")
        hits = [d for d in await page.evaluate(DAYS) if "face-pull-cable" in d[2]]
        check(len(hits) == 1 and hits[0][1] == today and hits[0][0] == [1], f"“this {DOWL[today]}” changed today's workout in week 1 {hits}")
        r = await say("undo that")
        await expect(r).to_contain_text("Undone.")
        await restored(); check(True, "undo removed it from today")

        # A day's only main lift is kept
        r = await say("Remove barbell bench press from my plan")
        await expect(r).to_contain_text("main lift")
        check(await page.locator('#chat .msg.a').last.locator('[data-act="coachChangeConfirm"]').count() == 0, "no review card for removing the only main lift")
        check(await page.evaluate(BLOCKS) == original, "removing the only main lift changes nothing")

        # A Cancel on the review card saves nothing
        card = await say("Add face pulls to tomorrow's workout")
        await card.locator('[data-act="coachChangeCancel"]').click()
        await expect(answers.last).to_contain_text("didn’t change anything")
        check(await page.evaluate(BLOCKS) == original, "Cancel saves nothing")
        check(not errors, f"no page errors {errors}")
        check(not blocked, f"no network outside the app {blocked}")
        await ctx.close(); await browser.close()
    print("coach_add_remove_exercise_accept: PASS")

try:
    asyncio.run(main())
except Fail as e:
    print("FAIL", e); sys.exit(1)
