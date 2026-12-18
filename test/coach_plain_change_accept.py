"""Coach plan changes in plain words (owner priority, 2026-12-15): a replacement named with its day ("face pulls on
Upper A") and a vague one ("something easier on my knees") both reach a reviewable proposal instead of asking for an
exact name; nothing saves until confirmed. On-device, no AI, no network."""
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
        await page.evaluate(SEED); await page.reload(); await page.wait_for_function("()=>window.__brLaunch?.isReady()&&!!window.__rw?.state.S")
        await page.goto(BASE+"/#coach"); await expect(page.locator("#coachIn")).to_be_visible()
        async def say(q):
            n = await page.locator("#chat .msg.a").count()
            await page.locator("#coachIn").fill(q); await page.locator("#coachIn").press("Enter")
            await expect(page.locator("#chat .msg.a").nth(n)).to_be_visible(); await page.wait_for_timeout(300)
            return (await page.locator("#chat .msg.a").last.inner_text()).replace("\n"," ")
        before = await page.evaluate(BLOCKS)
        await say("Replace lateral raises with face pulls on Upper A")
        r = await say("All future workouts")
        check("Face pull" in r and "Dumbbell lateral raise" in r, "a day named after the new exercise doesn't stop the swap")
        check(await page.evaluate(BLOCKS) == before, "nothing saved before confirming")
        await page.locator("[data-act=coachChangeConfirm]").last.click(); await page.wait_for_timeout(700)
        check("face-pull" in await page.evaluate(BLOCKS), "confirmed swap is saved")
        await say("Swap the walking lunges for something easier on my knees")
        r = await say("All future workouts")
        check("Replace Dumbbell walking lunge with" in r, "a vague 'something easier on my knees' gets a concrete substitute for review")
        picked = await page.evaluate("()=>{const t=[...document.querySelectorAll('#chat .msg.a')].at(-1).innerText;const m=/with (.+?) in 1 planned/.exec(t);return m&&m[1]}")
        flags = await page.evaluate("(n)=>RW.EX_RAW.find(r=>r[0]===n)?.[6]||''", picked)
        check(picked and "K" not in flags, f"the substitute isn't tagged as knee-stressing ({picked})")
        check(not errors, f"no page errors {errors}")
        await browser.close()
        print("PASS Coach plan changes in plain words: day-qualified and vague replacements reach a reviewable proposal")
asyncio.run(main())
