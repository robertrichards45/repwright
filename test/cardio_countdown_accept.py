"""Chromium acceptance for spoken interval countdowns and cumulative distance (RW-18.02, RW-18.03). Synthetic data."""
import asyncio, os
from playwright.async_api import async_playwright, expect
BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
CHROMIUM = os.environ.get("REPWRIGHT_CHROMIUM")
SPEECH = """window.__said = []; Object.defineProperty(window, 'speechSynthesis', {configurable:true, value:{
  speaking:false, speak(u) { window.__said.push(u.text); }, cancel() {}, getVoices() { return []; } }});"""

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=CHROMIUM)
        ctx = await browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
        await ctx.route("**/*", lambda r: r.continue_() if r.request.url.startswith(BASE + "/") else r.abort())
        await ctx.add_init_script(SPEECH)
        page = await ctx.new_page(); page.set_default_timeout(8000)
        errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
        await page.clock.install()
        await page.goto(BASE + "/#today"); await page.clock.run_for(800)
        await page.evaluate("""async () => { await RWDB.put('kv','active',{id:'w', name:'Cardio', start:Date.now(), swaps:[],
          exercises:[{uid:'bike', exId:'spin-bike-intervals', name:'Spin bike — intervals', kind:'cardio',
            target:{sets:2, reps:'30 s hard', rest:60}, sets:[{id:'first', t:'n'}, {id:'second', t:'n'}]}]}); }""")
        await page.reload(); await page.clock.run_for(800)
        await page.goto(BASE + "/#train"); await page.clock.run_for(400)
        await page.get_by_label("Starting machine reading (optional)").fill("0 km")
        await page.get_by_role("button",name="Save starting reading").click()
        await expect(page.get_by_text("Starting reading saved.",exact=True)).to_be_visible()
        assert (await page.evaluate("()=>RWDB.get('kv','active')"))["exercises"][0]["odometerStart"]=="0 km"
        await page.locator('[data-act=startIntervals]').first.click()
        timer = await page.evaluate("() => window.__rw.state.ACTIVE.interval")
        assert timer and not timer.get("steady"), timer
        work, rec = timer["work"], timer["recovery"]
        for _ in range(work + rec + 2):
            await page.clock.run_for(1000)
        said = await page.evaluate("() => window.__said")
        assert said[:6] == ["3", "2", "1", "3", "2", "1"], (said, work, rec)

        # Switching the countdown off in Settings silences it; the choice persists.
        await page.goto(BASE + "/#settings"); await page.clock.run_for(300)
        box = page.get_by_label("Count down the last 3 seconds of cardio intervals out loud")
        await box.uncheck(); await page.clock.run_for(300)
        await page.goto(BASE + "/#train"); await page.clock.run_for(300)
        before = len(await page.evaluate("() => window.__said"))
        for _ in range(work + 2): await page.clock.run_for(1000)
        assert len(await page.evaluate("() => window.__said")) == before
        assert (await page.evaluate("async () => (await RWDB.get('kv','state')).settings.intervalCountdown")) is False

        # RW-18.02: cumulative machine readings are never added up anywhere they are shown.
        await page.evaluate("""async () => { const t = Date.now() - 86400000;
          await RWDB.put('sessions','c1',{id:'c1',name:'Bike',start:t,end:t+20*60e3,setCount:3,volumeLb:0,exercises:[{uid:'b',exId:'spin-bike-intervals',
            name:'Spin bike — intervals',kind:'cardio',distanceMode:'cumulative',target:{sets:3,reps:'30 s hard'},
            sets:[{id:'1',t:'n',min:'1.5',dist:'0.3 mi',done:true,interval:{work:30,recovery:60}},{id:'2',t:'n',min:'1.5',dist:'0.6 mi',done:true,interval:{work:30,recovery:60}},
                  {id:'3',t:'n',min:'1.5',dist:'0.9 mi',done:true,interval:{work:30,recovery:60}}]}],prs:[]}); }""")
        await page.reload(); await page.clock.run_for(600)
        await page.wait_for_function("() => window.__rw?.state.SESS.some(s => s.id === 'c1')")
        share = await page.evaluate("() => sessionText(window.__rw.state.SESS.find(s => s.id === 'c1'))")
        assert "Final logged cumulative distance: 0.9 mi" in share and "1.8" not in share, share
        await page.goto(BASE + "/#session/c1"); await page.clock.run_for(400)
        assert "1.8" not in await page.locator("main").inner_text()
        # An optional starting reading is a local, explicitly saved correction.
        await expect(page.get_by_text("Final logged cumulative distance: 0.9 mi (starting reading unknown)",exact=True)).to_be_visible()
        await page.get_by_text("Cardio distance settings",exact=True).click()
        reading=page.get_by_label("Starting machine reading (optional)")
        save=page.get_by_role("button",name="Save starting reading")
        await reading.fill("0.3")
        await save.click()
        await expect(page.get_by_role("status").filter(has_text="Enter a starting reading")).to_be_visible()
        await reading.fill("0.3 mi")
        await save.click()
        await expect(page.get_by_text("Distance covered from starting reading: 0.6 mi",exact=True)).to_be_visible()
        await expect(reading).to_have_value("0.3 mi")
        before=await page.evaluate("()=>RWDB.get('sessions','c1')")
        assert [x["dist"] for x in before["exercises"][0]["sets"]]==["0.3 mi","0.6 mi","0.9 mi"]
        assert (await page.evaluate("()=>exportSetsCsv()")).count("0.3 mi")>=4
        # A later record change must not be replaced by an older form.
        await page.evaluate("""async()=>{const row=await RWDB.get('sessions','c1');row.workoutNote='newer workout note';await RWDB.put('sessions','c1',row);}""")
        await reading.fill("0 mi")
        await save.click()
        await expect(page.get_by_text("This workout changed. Reopen it before editing the starting reading.",exact=True)).to_be_visible()
        assert (await page.evaluate("()=>RWDB.get('sessions','c1')"))["workoutNote"]=="newer workout note"
        await page.reload(); await page.clock.run_for(600)
        await page.get_by_text("Cardio distance settings",exact=True).click()
        await reading.fill("")
        await save.click()
        await expect(page.get_by_text("Final logged cumulative distance: 0.9 mi (starting reading unknown)",exact=True)).to_be_visible()
        assert "odometerStart" not in (await page.evaluate("()=>RWDB.get('sessions','c1')"))["exercises"][0]
        coach = await page.evaluate("() => coachSystem('bike')")
        assert "Never add it across rounds" in coach and "1.8 mi" not in coach
        assert not errors, errors
        await browser.close()
    print(f"PASS Chromium: {work}s/{rec}s intervals say 3-2-1 before each phase change; switch in Settings silences it and persists; cumulative readings preserve raw values and calculate distance only from a confirmed start")

asyncio.run(main())
