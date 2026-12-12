"""Universal editing: individual planned sets are one shared format for the manual day editor and typed Coach.
Manual edit → Coach sees it and edits another set → the editor shows Coach's change → starting the workout uses
exactly those sets. Synthetic plan, no AI consent, all non-loopback traffic blocked."""
import asyncio, os, sys
from playwright.async_api import async_playwright, expect

BASE = os.environ.get("RW_BASE", "http://127.0.0.1:3187")
SEED = """async () => {
  const dow = new Date().getDay();
  await RWDB.put('programs','ps',{id:'ps', name:'Per-set plan', weeksTotal:4, blocks:[{name:'Build', weeks:[1,2,3,4], days:[{dow, name:'Upper A', items:[
    {exId:'barbell-bench-press', ex:'Barbell bench press', kind:'main', sets:3, reps:'8', load:'185 lb', rest:120},
    {exId:'barbell-bent-over-row', ex:'Barbell bent-over row', kind:'acc', sets:3, reps:'10', load:'', rest:90}]}]}]});
  const st = (await RWDB.get('kv','state')) || JSON.parse(JSON.stringify(window.__rw.state.S));
  const d = new Date(); d.setDate(d.getDate() - ((d.getDay()+6)%7));
  Object.assign(st, {imported:true, activeProgramId:'ps', startDate:new Date(d - d.getTimezoneOffset()*60000).toISOString().slice(0,10), welcomeDismissed:true});
  Object.assign(st.settings, {units:'lb', aiConsent:false, guideAutoStart:false, guideSpoken:false, readinessCheckIn:false, guidedWarmupOffer:false, automaticWorkoutReviews:false});
  await RWDB.put('kv','state', st); }"""
BENCH = "async () => (await RWDB.get('programs','ps')).blocks.map(b => ({weeks:b.weeks, item:b.days[0].items[0]}))"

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

        # 1. Manual: change only set 2's reps and add a warm-up, in the day editor
        wk = await page.evaluate("async () => { const s=(await RWDB.get('kv','state')); const start=new Date(s.startDate+'T00:00'); return Math.floor((Date.now()-start)/(7*864e5))+1; }")
        dow = await page.evaluate("() => new Date().getDay()")
        await page.goto(f"{BASE}/#edit/{wk}:{dow}")
        sets = page.locator('details[data-plan-sets="0"]')
        await sets.locator("summary").click()
        await page.get_by_label("Barbell bench press Set 2 reps").fill("10")
        await sets.get_by_role("button", name="Add warm-up").click()
        await page.get_by_label("Barbell bench press Warm-up 1 reps").fill("8")
        await page.get_by_label("Barbell bench press Warm-up 1 weight in pounds").fill("95")
        check(await page.locator('input[data-ed="0"][data-k="sets"]').is_disabled(), "the set count follows the individual sets")
        check(await page.locator('details[data-plan-sets="1"]').count() == 1, "every lift offers individual sets")
        await page.locator("[data-act=edSave]").click()
        await expect(page.locator(".toast")).to_contain_text("Saved")
        stored = await page.evaluate(BENCH)
        rows = stored[0]["item"]["setTargets"]["rows"]
        check([(r["t"], r["r"], r["w"]) for r in rows] == [("w","8","95"), ("n","8","185"), ("n","10","185"), ("n","8","185")], "manual per-set edit saved exactly")
        check(stored[0]["item"]["sets"] == 4, "saved set count matches the rows")
        await page.goto(BASE + "/#plan")
        await expect(page.locator("main")).to_contain_text("Warm-up 1: 95 lb × 8 reps")

        # 2. Typed Coach reads the manual rows and changes another set through the reviewed plan write
        await page.goto(BASE + "/#coach")
        field = page.locator("#coachIn")
        async def say(text):
            answers = page.locator("#chat .msg.a")
            i = await answers.count()
            await field.fill(text); await field.press("Enter")
            await expect(answers.nth(i)).to_be_visible()
            return answers.nth(i)
        before = await page.evaluate(BENCH)
        card = await say("Make the third set of barbell bench press 195 lb today")
        await expect(card).to_contain_text("Set 3: 185 lb × 8 reps")
        await expect(card).to_contain_text("Set 3: 195 lb × 8 reps")
        check(await page.evaluate(BENCH) == before, "a proposal changes nothing before confirmation")
        await card.locator('[data-act="coachChangeConfirm"]').click()
        await expect(page.locator("#chat .msg.a").last).to_contain_text("Saved to your plan")
        stored = await page.evaluate(BENCH)
        today = next(b for b in stored if wk in b["weeks"])
        check([r["w"] for r in today["item"]["setTargets"]["rows"]] == ["95", "185", "185", "195"], "Coach kept the manual rows and changed only set 3")
        check([r["r"] for r in today["item"]["setTargets"]["rows"]] == ["8", "8", "10", "8"], "manual reps survived the Coach edit")
        others = [b for b in stored if wk not in b["weeks"]]
        check(all(b["item"]["setTargets"]["rows"][3]["w"] == "185" for b in others), "today-only Coach change left other weeks alone")

        # 3. A request without a scope asks first; the answer applies it
        ask = await say("Remove the first warm-up set of barbell bench press")
        await expect(ask).to_contain_text("today’s planned workout only")
        await page.locator('[data-act="coachChoice"]', has_text="Today only").click()
        card = page.locator("#chat .msg.a").last
        await expect(card.locator('[data-act="coachChangeConfirm"]')).to_be_visible()
        await card.locator('[data-act="coachChangeConfirm"]').click()
        await expect(page.locator("#chat .msg.a").last).to_contain_text("Saved to your plan")
        today = next(b for b in await page.evaluate(BENCH) if wk in b["weeks"])
        check([r["t"] for r in today["item"]["setTargets"]["rows"]] == ["n", "n", "n"], "warm-up removed after the scope answer")

        # 4. The manual editor shows Coach's change
        await page.goto(f"{BASE}/#edit/{wk}:{dow}")
        await page.locator('details[data-plan-sets="0"]').wait_for()
        await expect(page.get_by_label("Barbell bench press Set 3 weight in pounds")).to_have_value("195")
        await expect(page.get_by_label("Barbell bench press Set 2 reps")).to_have_value("10")
        await page.locator("[data-act=edCancel]").click()

        # 5. Starting today's workout uses exactly these sets
        await page.goto(BASE + "/#today")
        await page.locator('button.today-start[data-act="startDay"]').click()
        # Train is published only after the IndexedDB start transaction commits.
        # Wait for that UI signal before checking the persisted set rows.
        await expect(page).to_have_url(BASE + "/#train")
        active = await page.evaluate("async () => (await RWDB.get('kv','active')).exercises.map(e => ({id:e.exId, sets:e.sets.map(z => [z.t, z.r, z.w])}))")
        bench = next(e for e in active if e["id"] == "barbell-bench-press")
        check(bench["sets"] == [["n","8","185"], ["n","10","185"], ["n","8","195"]], "the started workout uses the revised per-set plan")
        row = next(e for e in active if e["id"] == "barbell-bent-over-row")
        check(len(row["sets"]) == 3 and all(s[0] == "n" for s in row["sets"]), "an untouched lift keeps its normal sets")
        check(not errors, f"no page errors {errors}")
        check(not blocked, f"no network outside the app {blocked}")
        await ctx.close(); await browser.close()
    print("plan_set_targets_accept: PASS")

try:
    asyncio.run(main())
except Fail as e:
    print("FAIL", e); sys.exit(1)
