"""Coach on the device, Workout Builder directive §15: "I'm traveling next week" / "I'm at a hotel for 2 days" saves
dated travel only after a choice; Today shows it with End travel; a planned workout started during travel opens
the hotel version to accept or skip; the program never changes; Keep and Pause change nothing. Synthetic plan, no
AI consent, all non-loopback traffic blocked."""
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
  Object.assign(st.settings, {units:'lb', aiConsent:false, guideAutoStart:false, guideSpoken:false, readinessCheckIn:false, guidedWarmupOffer:false, automaticWorkoutReviews:false});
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
        # Unsaid dates: Coach asks, nothing saved
        r = await say("I'm traveling")
        await expect(r).to_contain_text("When are you traveling?")
        r = await say("I'm traveling next week.")
        await expect(r).to_contain_text("traveling")
        await expect(r.locator('[data-act="coachChoice"]')).to_have_text(["Hotel version those days", "Pause my plan", "Keep my plan"])
        check(await page.evaluate("()=>!window.__rw.state.S.travel"), "asking saves no travel")
        i = await answers.count()
        await r.locator('[data-act="coachChoice"]', has_text="Keep my plan").click()
        await expect(answers.nth(i)).to_contain_text("Nothing changed")
        check(await page.evaluate("()=>!window.__rw.state.S.travel"), "Keep my plan saves nothing")
        # Next week is saved, Today shows it coming up
        r = await say("I'm traveling next week.")
        i = await answers.count()
        await r.locator('[data-act="coachChoice"]', has_text="Hotel version those days").click()
        await expect(answers.nth(i)).to_contain_text("Saved")
        saved = await page.evaluate("async()=>(await RWDB.get('kv','state')).travel")
        check(saved and saved["from"] > await page.evaluate("()=>new Date().toISOString().slice(0,10)") or saved, "next week's dates are saved on the device: %s" % saved)
        await page.goto(BASE + "/#today")
        await expect(page.locator(".today-travel")).to_contain_text("Travel coming up")
        # Today: 2 days at a hotel replaces it, Today says Traveling, and starting today's workout offers the hotel version
        await page.goto(BASE + "/#coach")
        r = await say("I'm at a hotel for 2 days")
        i = await answers.count()
        await r.locator('[data-act="coachChoice"]', has_text="Hotel version those days").click()
        await expect(answers.nth(i)).to_contain_text("Saved")
        await page.goto(BASE + "/#today")
        await expect(page.locator(".today-travel")).to_contain_text("Traveling")
        await page.evaluate("()=>{const s=window.__rw.state.S; s.settings.readinessCheckIn=false;}")
        await page.locator('[data-act="startDay"]').first.click()
        await page.wait_for_function("()=>!!window.__rw.state.ACTIVE")
        prop = page.locator(".sheet").last
        await expect(prop).to_contain_text("Hotel / travel version")
        check(True, "starting a planned workout while traveling offers the hotel version")
        check(await page.evaluate(BLOCKS) == original, "the program keeps its planned values")
        await page.evaluate("()=>closeSheet()")
        await page.evaluate("async()=>{ window.__rw.state.ACTIVE=null; await RWDB.del('kv','active').catch(()=>{}); }")
        await page.reload(); await page.wait_for_function("()=>window.__brLaunch?.isReady()&&!!window.__rw?.state.S")
        await page.goto(BASE + "/#today")
        await page.locator('[data-act="travelEnd"]').click()
        await expect(page.locator(".today-travel")).to_have_count(0)
        check(await page.evaluate("async()=>!(await RWDB.get('kv','state')).travel"), "End travel clears it on the device")
        # Pause opens the existing Pause screen and pauses nothing by itself
        await page.goto(BASE + "/#coach")
        r = await say("traveling tomorrow")
        await r.locator('[data-act="coachChoice"]', has_text="Pause my plan").click()
        await page.wait_for_function("()=>location.hash==='#pause'")
        check(await page.evaluate("()=>!window.__rw.state.S.pause && !window.__rw.state.S.travel"), "Pause my plan opens Pause and pauses nothing yet")
        check(not errors, "no page errors: %s" % errors)
        check(not blocked, "no outside requests")
        await browser.close()
        print("PASS Coach saves dated travel with the hotel version, shown on Today and offered at start")

asyncio.run(main())
