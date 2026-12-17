"""Manual tempo (directive cb5d4492, Priority 4): a lift's tempo is set in the day editor, written the usual way
("3110" is saved as 3-1-1-0), refused when it can't be read, shown in the plan and carried into the started workout.
Synthetic plan, no AI, loopback only."""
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
  Object.assign(st.settings,{guideEffort:false,coachMicMuted:false,deviceVoiceFallback:true,deviceRoutineReadback:true,sound:false});
  st.voiceEngine='device';
  await RWDB.put('kv','state', st); }"""
ITEM = "async () => (await RWDB.get('programs','ps')).blocks[0].days[0].items[0]"
class Fail(Exception): pass
def check(cond, label):
    if not cond: raise Fail(label)
    print("  ok", label)
async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx = await browser.new_context(viewport={"width":390, "height":844}, is_mobile=True, has_touch=True, service_workers="block")
        async def loopback(r):
            if not r.request.url.startswith(BASE + "/") or r.request.method != "GET": return await r.abort()
            if r.request.url.endswith("/api/health"): return await r.fulfill(json={"ok":True, "ai":False, "passcode":False})
            return await r.continue_()
        await ctx.route("**/*", loopback)
        page = await ctx.new_page(); page.set_default_timeout(8000); errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
        await page.goto(BASE + "/#today"); await page.wait_for_function("()=>window.__brLaunch?.isReady()&&!!window.__rw?.state.S")
        await page.evaluate(SEED); await page.reload(); await page.wait_for_function("()=>window.__brLaunch?.isReady()&&!!window.__rw?.state.S")
        wk = await page.evaluate("async () => { const s=(await RWDB.get('kv','state')); const start=new Date(s.startDate+'T00:00'); return Math.floor((Date.now()-start)/(7*864e5))+1; }")
        dow = await page.evaluate("() => new Date().getDay()")
        await page.goto(f"{BASE}/#edit/{wk}:{dow}")
        tempo = page.locator('input[data-ed="0"][data-k="tempo"]')
        await tempo.fill("fast"); await page.locator("[data-act=edSave]").click()
        await expect(page.locator(".toast").last).to_contain_text("tempo")
        check("tempo" not in await page.evaluate(ITEM), "an unreadable tempo isn't saved")
        await tempo.fill("3110"); await page.locator("[data-act=edSave]").click(); await page.wait_for_timeout(800)
        check((await page.evaluate(ITEM)).get("tempo") == "3-1-1-0", "a compact tempo is saved as 3-1-1-0")
        await page.goto(f"{BASE}/#edit/{wk}:{dow}")
        await expect(page.locator('input[data-ed="0"][data-k="tempo"]')).to_have_value("3-1-1-0")
        await page.locator("[data-act=edCancel]").click()
        await page.goto(BASE + "/#today")
        await page.locator('button.today-start[data-act="startDay"]').click()
        await expect(page).to_have_url(BASE + "/#train")
        active = await page.evaluate("async () => (await RWDB.get('kv','active')).exercises[0].target")
        check(active.get("tempo") == "3-1-1-0", "the started workout carries the tempo")
        await expect(page.locator(".exc[id^=ex-]").first).to_contain_text("tempo 3-1-1-0")
        check(not errors, f"no page errors {errors}")
        await browser.close()
try: asyncio.run(main()); print("PASS manual tempo")
except Fail as e: print("FAIL:", e); sys.exit(1)
