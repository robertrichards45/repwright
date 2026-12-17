"""Manual editing (directive cb5d4492, Priority 4): moving a planned workout onto a day that already has one swaps the two
days. The day list says so before saving, both workouts keep their exercises, other phases are untouched, and Edit
history can undo it. On-device, no AI, loopback only."""
import asyncio, os, json
from playwright.async_api import async_playwright, expect

BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
SEED = """async () => {
  await RWDB.put('programs','ps',{id:'ps', name:'Swap plan', weeksTotal:4, blocks:[{name:'Build', weeks:[1,2], days:[
    {dow:1, name:'Upper A', items:[{exId:'barbell-bench-press', ex:'Barbell bench press', kind:'main', sets:3, reps:'8', load:'185 lb', rest:120}]},
    {dow:4, name:'Lower A', items:[{exId:'back-squat', ex:'Back squat', kind:'main', sets:3, reps:'5', load:'225 lb', rest:180}]}]},
    {name:'Peak', weeks:[3,4], days:[{dow:1, name:'Upper P', items:[{exId:'barbell-bench-press', ex:'Barbell bench press', kind:'main', sets:4, reps:'3', load:'', rest:180}]}]}]});
  const st = (await RWDB.get('kv','state')) || JSON.parse(JSON.stringify(window.__rw.state.S));
  const d = new Date(); d.setDate(d.getDate() - ((d.getDay()+6)%7));
  Object.assign(st, {imported:true, activeProgramId:'ps', startDate:new Date(d - d.getTimezoneOffset()*60000).toISOString().slice(0,10), welcomeDismissed:true});
  Object.assign(st.settings, {aiConsent:false, guideAutoStart:false, readinessCheckIn:false});
  await RWDB.put('kv','state', st); }"""
DAYS = "async () => (await RWDB.get('programs','ps')).blocks.map(b => b.days.map(d => [d.dow, d.name, d.items[0].exId]))"

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx = await browser.new_context(viewport={"width":390,"height":844}, service_workers="block")
        async def lb(r):
            if not r.request.url.startswith(BASE+"/"): return await r.abort()
            if r.request.url.endswith("/api/health"): return await r.fulfill(json={"ok":True,"ai":False,"passcode":False})
            return await r.continue_()
        await ctx.route("**/*", lb); page = await ctx.new_page(); errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
        await page.goto(BASE+"/#today"); await page.wait_for_function("()=>window.__brLaunch?.isReady()&&!!window.__rw?.state.S")
        await page.evaluate(SEED); await page.reload(); await page.wait_for_function("()=>window.__brLaunch?.isReady()&&!!window.__rw?.state.S")
        await page.goto(BASE+"/#edit/1:1")
        thursday = page.locator("#ed_dow option[value='4']")
        await expect(thursday).to_have_text("Thursday · swaps with Lower A")
        await page.locator("#ed_dow").select_option("4")
        await page.locator("[data-act=edSave]").click(); await page.wait_for_timeout(800)
        days = await page.evaluate(DAYS)
        assert sorted(days[0]) == [[1, "Lower A", "back-squat"], [4, "Upper A", "barbell-bench-press"]], days
        assert days[1] == [[1, "Upper P", "barbell-bench-press"]], "the later phase is unchanged"
        hist = await page.evaluate("async () => JSON.stringify((await RWDB.get('programs','ps')).revisions || [])")
        assert "swapped with Lower A" in hist, hist[:400]
        assert not errors, errors
        await browser.close()
    print("PASS plan day swap: moving onto a taken day swaps the two workouts")

asyncio.run(main())
