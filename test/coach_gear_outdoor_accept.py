"""Coach on the device, Workout Builder directive §15: "I only have dumbbells today" offers today's planned workout
started with a dumbbells-only version to accept or skip (or a short Workout for today with that equipment);
"I don't want to work out outside" keeps outdoor exercises out of new plans and replaces the plan's outdoor run with
indoor cardio through the plan review. Nothing changes before a choice or Save. Synthetic plan, no AI consent, all
non-loopback traffic blocked."""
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

        # Unsaid scope: Coach asks, then the rest of this phase gets one more working set and the next phase stays
        # 1. Equipment today
        r = await say("I only have dumbbells today.")
        await expect(r).to_contain_text("only dumbbells today")
        await expect(r.locator('[data-act="coachChoice"]')).to_have_text(["Upper A with only that", "Short workout with it", "Never mind"])
        await r.locator('[data-act="coachChoice"]', has_text="Short workout with it").click()
        sheet = page.locator(".sheet").last
        await expect(sheet).to_contain_text("Workout for today")
        await expect(sheet.locator('[data-key="where"][data-val="said"]')).to_have_attribute("aria-pressed", "true")
        await page.evaluate("()=>closeSheet()")
        check(await page.evaluate("()=>!window.__rw.state.ACTIVE"), "the short workout opens for review; nothing started")
        await page.evaluate("()=>{window.__rw.state.S.settings.readinessCheckIn=false;}")
        r = await say("I only have dumbbells today.")
        await r.locator('[data-act="coachChoice"]', has_text="Upper A with only that").click()
        await page.wait_for_function("()=>!!window.__rw.state.ACTIVE")
        prop = page.locator(".sheet").last
        await expect(prop).to_contain_text("Different gym today")
        await expect(prop).to_contain_text("Barbell bench press")
        check(await page.evaluate(BLOCKS) == original, "the program keeps its planned values")
        await page.evaluate("()=>closeSheet()")
        await page.evaluate("async()=>{ window.__rw.state.ACTIVE=null; await RWDB.del('kv','active').catch(()=>{}); const st=await RWDB.get('kv','state'); delete st.gearToday; await RWDB.put('kv','state',st); }")
        # 2. Outdoors: put an outdoor run in Lower A, then ask
        await page.evaluate("async()=>{ const p=await RWDB.get('programs','pa'); p.blocks.forEach(b=>b.days.forEach(d=>{ if(/Lower/.test(d.name)) d.items.push({exId:'outdoor-run', ex:'Outdoor run', kind:'cardio', sets:1, reps:'20 min', load:'', rest:0}); })); await RWDB.put('programs','pa',p); }")
        await page.reload(); await page.wait_for_function("()=>window.__brLaunch?.isReady()&&!!window.__rw?.state.S")
        await page.goto(BASE + "/#coach")
        with_run = await page.evaluate(BLOCKS)
        r = await say("I don't want to work out outside.")
        await expect(r).to_contain_text("indoors only")
        await expect(r).to_contain_text("Your current plan has Outdoor run")
        i = await answers.count()
        await r.locator('[data-act="coachChoice"]', has_text="Use indoor cardio instead").click()
        card = answers.nth(i)
        await expect(card).to_contain_text("Indoor cardio instead of outdoor")
        avoid = await page.evaluate("async()=>(await RWDB.get('kv','state')).avoidExercises||[]")
        check("outdoor-run" in avoid and "outdoor-cycling" in avoid, "outdoor exercises are kept out of new plans")
        check(await page.evaluate(BLOCKS) == with_run, "the plan is unchanged before Save")
        await card.locator('[data-act="coachChangeConfirm"]').click()
        await expect(answers.last).to_contain_text("Saved")
        check("outdoor-run" not in await page.evaluate(BLOCKS), "the outdoor run is replaced with indoor cardio")
        check(not errors, "no page errors: %s" % errors)
        check(not blocked, "no outside requests")
        await browser.close()
        print("PASS Coach handles equipment for today and indoors-only on the device")

asyncio.run(main())
