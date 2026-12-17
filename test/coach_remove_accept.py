"""Coach removes exercises in plain words (owner report 2026-12-16): with a workout open, "get rid of the lunges",
"take lunges out of today" and "skip back squats today" each reach a review for the open workout (never a generic
"what should change" reply or silence); a plan day said by name ("remove lateral raises from Upper A") reaches a plan
review. Nothing changes until accepted. On-device, no AI, no network."""
import asyncio, json, os, sys
from playwright.async_api import async_playwright, expect

BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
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


ACTIVE_SEED = """async()=>{const now=Date.now();await RWDB.put('kv','active',{id:'wa',name:'Lower A',programId:'pa',wk:1,dow:new Date().getDay(),start:now-120e3,swaps:[],
 exercises:[{uid:'a1',exId:'back-squat',name:'Back squat',kind:'strength',role:'main',target:{sets:3,reps:'5',rest:150},sets:[1,2,3].map(n=>({id:'as'+n,t:'n',w:'',u:'lb',r:'',done:false}))},
 {uid:'a2',exId:'dumbbell-walking-lunge',name:'Dumbbell walking lunge',kind:'strength',target:{sets:3,reps:'10',rest:90},sets:[1,2,3].map(n=>({id:'al'+n,t:'n',w:'',u:'lb',r:'',done:false}))}]});}"""
SKIPPED = "()=>JSON.stringify((window.__rw.state.ACTIVE?.exercises||[]).filter(e=>e.skipped).map(e=>e.name))"

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx = await browser.new_context(viewport={"width":390,"height":844}, is_mobile=True, has_touch=True, service_workers="block")
        async def lb(r):
            if not r.request.url.startswith(BASE+"/"): return await r.abort()
            if r.request.url.endswith("/api/health"): return await r.fulfill(json={"ok":True,"ai":False,"passcode":False})
            return await r.continue_()
        await ctx.route("**/*", lb); page = await ctx.new_page(); page.set_default_timeout(8000)
        errors=[]; page.on("pageerror", lambda e: errors.append(str(e)))
        await page.goto(BASE+"/#today"); await page.wait_for_function("()=>window.__brLaunch?.isReady()&&!!window.__rw?.state.S")
        await page.evaluate(SEED); await page.evaluate(ACTIVE_SEED); await page.reload(); await page.wait_for_function("()=>window.__brLaunch?.isReady()&&!!window.__rw?.state.S")
        await page.goto(BASE+"/#coach"); await expect(page.locator("#coachIn")).to_be_visible()
        async def say(q):
            n = await page.locator("#chat .msg.a").count()
            await page.locator("#coachIn").fill(q); await page.locator("#coachIn").press("Enter")
            await expect(page.locator("#chat .msg.a").nth(n)).to_be_visible(); await page.wait_for_timeout(300)
            return (await page.locator("#chat .msg.a").last.inner_text()).replace("\n"," ")
        async def dismiss():
            if await page.locator("[data-act=propAccept]").count(): await page.keyboard.press("Escape"); await page.wait_for_timeout(300)
        for q in ["get rid of the lunges", "remove lunges from today's workout", "take lunges out of today", "I don't want to do lunges today"]:
            r = await say(q)
            check("Dumbbell walking lunge" in r and "What should change" not in r, f"“{q}” reviews the open workout")
            check(await page.locator("[data-act=propAccept]").count() > 0, f"“{q}” shows the review")
            check(await page.evaluate(SKIPPED) == "[]", f"“{q}” changes nothing before Accept")
            await dismiss()
        r = await say("skip back squats today")
        check("Back squat" in r, "a main lift named by the person can come out")
        await dismiss()
        r = await say("remove curls today")
        check("isn’t in the workout" in r, "an exercise not in the open workout gets a clear answer")
        await say("get rid of the lunges")
        await page.locator("[data-act=propAccept]").first.click(); await page.wait_for_timeout(800)
        check(await page.evaluate(SKIPPED) == '["Dumbbell walking lunge"]', "Accept takes the exercise out of the open workout")
        before = await page.evaluate(BLOCKS)
        r = await say("remove lateral raises from Upper A")
        check("Dumbbell lateral raise" in r, "a plan day said by name reaches a plan review")
        check(await page.evaluate(BLOCKS) == before, "the plan is unchanged before confirming")
        await page.locator("[data-act=coachChangeConfirm]").last.click(); await page.wait_for_timeout(700)
        check("dumbbell-lateral-raise" not in await page.evaluate(BLOCKS), "confirmed removal is saved to the plan")
        r = await say("remove curls from Pull B")
        check("couldn’t find a day called" in r and "Upper A" in r, "an unknown day name lists the plan's days")
        check(not errors, "no page errors")
        await browser.close()

try: asyncio.run(main()); print("coach remove accept: pass")
except Fail as e: print("FAIL:", e); sys.exit(1)
