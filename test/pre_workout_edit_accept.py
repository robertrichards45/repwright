"""Pre-workout editing: from Today, the athlete edits today's planned workout before starting it. The change applies to
today only (other weeks keep the plan), Save returns to Today, Cancel changes nothing, and Start workout uses the edit.
Synthetic plan, no AI consent, all non-loopback traffic blocked."""
import asyncio, os, sys
from playwright.async_api import async_playwright, expect

BASE = os.environ.get("RW_BASE", "http://127.0.0.1:3187")
SEED = """async () => {
  const dow = new Date().getDay();
  await RWDB.put('programs','pw',{id:'pw', name:'Pre-workout plan', weeksTotal:4, blocks:[{name:'Build', weeks:[1,2,3,4], days:[{dow, name:'Lower A', items:[
    {exId:'back-squat', ex:'Back squat', kind:'main', sets:3, reps:'5', load:'225 lb', rest:150},
    {exId:'romanian-deadlift-barbell', ex:'Romanian deadlift (barbell)', kind:'acc', sets:3, reps:'8', load:'', rest:90}]}]}]});
  const st = (await RWDB.get('kv','state')) || JSON.parse(JSON.stringify(window.__rw.state.S));
  const d = new Date(); d.setDate(d.getDate() - ((d.getDay()+6)%7));
  Object.assign(st, {imported:true, activeProgramId:'pw', startDate:new Date(d - d.getTimezoneOffset()*60000).toISOString().slice(0,10), welcomeDismissed:true});
  Object.assign(st.settings, {units:'lb', aiConsent:false, guideAutoStart:false, guideSpoken:false, readinessCheckIn:false, guidedWarmupOffer:false, automaticWorkoutReviews:false});
  await RWDB.put('kv','state', st); }"""
PLAN = "async () => (await RWDB.get('programs','pw')).blocks.map(b => ({weeks:b.weeks, items:b.days[0].items.map(i => ({sets:i.sets, reps:i.reps, rows:i.setTargets?.rows?.map(r => [r.t, r.r, r.w]) || null}))}))"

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
        original = await page.evaluate(PLAN)

        # A goal-transition preview reads real completed history without writing a plan.
        await page.evaluate("""async()=>{
          const state=await RWDB.get('kv','state');
          state.profile={...state.profile,equipment:Object.keys(RW.EQUIP),limits:[],limitNotes:'',avoid:''};
          await RWDB.put('kv','state',state);
          const start=Date.now()-8*86400000;
          await RWDB.put('sessions','transition-proof',{id:'transition-proof',name:'Prior squat',start,end:start+1800000,
            exercises:[{uid:'lift',exId:'back-squat',kind:'strength',loadBasis:'',
              sets:[{id:'recorded',t:'n',w:'165',u:'lb',r:'8',done:true},
                    {id:'unfinished',t:'n',w:'400',u:'lb',r:'8',done:false}]}]});
        }""")
        await page.goto(BASE + "/#coach")
        await page.reload()
        await page.locator("#coachIn").fill("Preview a strength transition from my saved workout history")
        await page.locator("#coachIn").press("Enter")
        answer=page.locator("#chat .msg.a").last
        await expect(answer).to_contain_text("Goal-change preview")
        await expect(answer).to_contain_text("Back squat: estimated")
        await expect(answer).to_contain_text("1 saved entry")
        await expect(answer).to_contain_text("Romanian deadlift (barbell): no comparable saved evidence")
        check(await page.evaluate(PLAN) == original, "goal preview leaves the saved plan unchanged")
        check(await page.evaluate("async()=>!!(await RWDB.get('sessions','transition-proof'))"), "history remains available")
        await page.goto(BASE + "/#today")

        # Cancel from the pre-workout editor changes nothing and returns to Today
        edit = page.get_by_role("link", name="Edit today’s workout before starting")
        await edit.click()
        await expect(page.locator("main h1")).to_have_text("Edit today’s workout")
        check(await page.locator("#edScope").count() == 0, "no phase-wide scope choice when editing today")
        await page.locator('input[data-ed="0"][data-k="reps"]').fill("3")
        await page.locator("[data-act=edCancel]").click()
        await page.wait_for_function("()=>location.hash==='#today'")
        check(await page.evaluate(PLAN) == original, "Cancel saved nothing")

        # Edit today: fewer reps on the squat and a heavier last set, then save
        await edit.click()
        await page.locator('input[data-ed="0"][data-k="reps"]').fill("3")
        await page.locator('details[data-plan-sets="0"] summary').click()
        await page.get_by_label("Back squat Set 3 weight in pounds").fill("245")
        await page.locator("[data-act=edSave]").click()
        await expect(page.locator(".toast")).to_contain_text("Saved for today’s workout")
        await page.wait_for_function("()=>location.hash==='#today'")
        stored = await page.evaluate(PLAN)
        wk = await page.evaluate("() => window.__rw.state.S && Math.floor((Date.now()-new Date(window.__rw.state.S.startDate+'T00:00'))/(7*864e5))+1")
        today = [b for b in stored if wk in b["weeks"]]
        check(len(today) == 1 and today[0]["weeks"] == [wk], "only today's week was split off")
        squat = today[0]["items"][0]
        check(squat["reps"] == "3" and squat["rows"] == [["n","3","225"], ["n","3","225"], ["n","3","245"]], "today's squat saved with the new reps and heavier last set")
        check(all(b["items"] == original[0]["items"] for b in stored if wk not in b["weeks"]), "other weeks keep the original plan")

        # Start workout uses the edit
        await page.locator('button.today-start[data-act="startDay"]').click()
        # Train is published only after the IndexedDB start transaction succeeds.
        # Wait for that synchronous UI signal before independently reading the save.
        await expect(page).to_have_url(BASE + "/#train")
        active = await page.evaluate("async () => (await RWDB.get('kv','active')).exercises.map(e => ({id:e.exId, sets:e.sets.map(z => [z.t, z.r, z.w])}))")
        check(active[0]["id"] == "back-squat" and active[0]["sets"] == [["n","3","225"], ["n","3","225"], ["n","3","245"]], "the started workout uses today's edit")
        check(len(active[1]["sets"]) == 3, "the untouched lift keeps its sets")
        check(not errors, f"no page errors {errors}")
        check(not blocked, f"no network outside the app {blocked}")
        await ctx.close(); await browser.close()
    print("pre_workout_edit_accept: PASS")

try:
    asyncio.run(main())
except Fail as e:
    print("FAIL", e); sys.exit(1)
