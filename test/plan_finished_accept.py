"""Finishing a plan (directive cb5d4492, Priority 7: starting a subsequent program): after the last week the Plan screen
says the plan is finished and that workouts repeat the final week, and offers 'Build my next plan' and 'Run it again
from week 1'. Running it again moves week 1 to this Monday and keeps history. A plan still in progress shows nothing.
On-device, no AI, loopback only."""
import asyncio, os
from playwright.async_api import async_playwright, expect

BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
SEED = """async (weeksAgo) => {
  await RWDB.put('programs','pf',{id:'pf', name:'Four week base', weeksTotal:4, blocks:[{name:'Base', weeks:[1,2,3,4], days:[
    {dow:1, name:'Upper A', items:[{exId:'barbell-bench-press', ex:'Barbell bench press', kind:'main', sets:3, reps:'8', load:'', rest:120}]}]}]});
  await RWDB.put('sessions','old',{id:'old', name:'Upper A', start:Date.now()-20*864e5, end:Date.now()-20*864e5+3e6, programId:'pf',
    exercises:[{uid:'u', exId:'barbell-bench-press', name:'Barbell bench press', kind:'strength', sets:[{id:'z', t:'n', w:'185', u:'lb', r:'8', done:true}]}]});
  const st = (await RWDB.get('kv','state')) || JSON.parse(JSON.stringify(window.__rw.state.S));
  const d = new Date(); d.setDate(d.getDate() - ((d.getDay()+6)%7) - weeksAgo*7);
  Object.assign(st, {imported:true, activeProgramId:'pf', startDate:new Date(d - d.getTimezoneOffset()*60000).toISOString().slice(0,10), welcomeDismissed:true});
  Object.assign(st.settings, {aiConsent:false, guideAutoStart:false, readinessCheckIn:false});
  await RWDB.put('kv','state', st); }"""

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        errors = []
        for weeks_ago, finished in ((6, True), (2, False)):
            ctx = await browser.new_context(viewport={"width":390,"height":844}, service_workers="block")
            async def lb(r):
                if not r.request.url.startswith(BASE+"/"): return await r.abort()
                if r.request.url.endswith("/api/health"): return await r.fulfill(json={"ok":True,"ai":False,"passcode":False})
                return await r.continue_()
            await ctx.route("**/*", lb); page = await ctx.new_page(); page.on("pageerror", lambda e: errors.append(str(e)))
            await page.goto(BASE+"/#today"); await page.wait_for_function("()=>window.__brLaunch?.isReady()&&!!window.__rw?.state.S")
            await page.evaluate(SEED, weeks_ago); await page.reload(); await page.wait_for_function("()=>window.__brLaunch?.isReady()&&!!window.__rw?.state.S")
            await page.goto(BASE+"/#plan")
            card = page.locator(".plan-finished")
            if not finished:
                await expect(page.locator(".plan-overview")).to_be_visible(); await expect(card).to_have_count(0)
                print("  ok plan in progress: no finished card"); await ctx.close(); continue
            await expect(card).to_contain_text("You finished Four week base")
            await expect(card).to_contain_text("workouts repeat the final week")
            await expect(card.get_by_role("link", name="Build my next plan")).to_have_attribute("href", "#build")
            await card.get_by_role("button", name="Run it again from week 1").click()
            await expect(page.locator(".plan-finished")).to_have_count(0)
            monday = await page.evaluate("()=>{const d=new Date();d.setDate(d.getDate()-((d.getDay()+6)%7));return new Date(d-d.getTimezoneOffset()*60000).toISOString().slice(0,10)}")
            assert (await page.evaluate("async()=>(await RWDB.get('kv','state')).startDate")) == monday
            assert await page.evaluate("async()=>!!(await RWDB.get('sessions','old'))"), "history kept"
            await expect(page.locator("header")).to_contain_text("Week 1 of 4")
            print("  ok finished plan: card, then run again from week 1")
            await ctx.close()
        assert not errors, errors
        await browser.close()
    print("PASS finished plan: clear next steps; running it again keeps history")

asyncio.run(main())
