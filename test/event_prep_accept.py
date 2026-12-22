"""Chromium acceptance for Train for an event (Workout Builder directive priorities 1, 2, 7). Synthetic data, external hosts blocked."""
import asyncio, datetime, os
from playwright.async_api import async_playwright, expect
BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx = await b.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
        await ctx.route("**/*", lambda r: r.continue_() if r.request.url.startswith(BASE + "/") else r.abort())
        pg = await ctx.new_page(); pg.set_default_timeout(10000); errors = []
        pg.on("pageerror", lambda e: errors.append(str(e)))
        await pg.goto(BASE + "/#event")
        await pg.wait_for_function("window.RWDB && window.RWEventPrep && window.__rw?.state.S")
        await pg.evaluate("""async () => {
          const day = 864e5, now = Date.now();
          for (let i = 1; i <= 4; i++) {
            const t = now - i * 7 * day;
            await RWDB.put('sessions', 'run' + i, {id:'run' + i, name:'Run', start:t, end:t + 30 * 60e3, setCount:1, volumeLb:0, source:'repwright',
              exercises:[{exId:'outdoor-run', name:'Outdoor run', kind:'cardio', sets:[{t:'n', min:'27', dist:'5 km', done:true}]}]});
          }
          const t = now - 2 * day;
          await RWDB.put('sessions', 'hard', {id:'hard', name:'Tempo', start:t, end:t + 70 * 60e3, setCount:1, volumeLb:0, source:'repwright',
            exercises:[{exId:'outdoor-run', name:'Tempo run', kind:'cardio', sets:[{t:'n', min:'70', hr:'160', dist:'12 km', done:true}]}]});
          const s = window.__rw.state.S; await RWDB.put('kv', 'state', {...s, profile:{...s.profile, age:40}});
        }""")
        await pg.reload()
        await expect(pg.locator("h1")).to_have_text("Train for an event")
        date = (datetime.date.today() + datetime.timedelta(weeks=12)).isoformat()
        await pg.select_option("#evType", "half-marathon"); await pg.fill("#evDate", date)
        await expect(pg.locator("#evUseLog")).to_be_visible()
        await pg.locator("#evUseLog").click()
        assert await pg.input_value("#evKm") in ("5","3.11") and await pg.input_value("#evMin") == "27", "log values"
        await pg.locator("#eventForm button.btn.pri").click()
        await expect(pg.locator("[aria-label='Event countdown'] h2")).to_have_text("Half marathon")
        await expect(pg.locator("[aria-label='Event countdown']")).to_contain_text("Week 1 of 12")
        await expect(pg.locator("[aria-label='Event countdown']")).to_contain_text("Predicted finish")
        assert await pg.locator("[aria-label='Program timeline'] .li").count() == 12
        tw = pg.locator("[aria-label=\"This week's targets\"]")
        await expect(tw).to_contain_text("Based on your last")
        sched = pg.locator("[aria-label=\"This week's schedule\"] .li")
        assert await sched.count() == 7
        await expect(pg.locator("[aria-label=\"This week's schedule\"]")).to_contain_text("Long")
        await expect(tw).to_contain_text("sessions")
        await tw.locator("summary", has_text="Your paces").click()
        await expect(tw).to_contain_text("Easy runs:"); await expect(tw).to_contain_text("Threshold intervals:")
        await expect(tw).to_contain_text("From your 3.1 mi in 27:00")
        await expect(pg.locator("[aria-label='Weekly run history']")).to_contain_text("1 session")
        await expect(pg.locator("[aria-label='Event countdown']")).to_contain_text("Record a test result")
        hz = pg.locator("[aria-label='Heart-rate zones']")
        await expect(hz).to_contain_text("70 min with heart rate logged"); await expect(hz).to_contain_text("Only 0% of your timed cardio was easy")
        await expect(pg.locator("[aria-label='Program timeline']")).to_contain_text("taper")
        await expect(pg.locator("[aria-label='Program timeline']")).to_contain_text("baseline test")
        saved = await pg.evaluate("async () => (await window.RWDB.get('kv','state')).eventGoal")
        ctx_line = await pg.evaluate("()=>coachSystem('how is my race prep going?')")
        assert "Event goal: Half marathon" in ctx_line and "days away" in ctx_line and "week 1 of 12" in ctx_line, ctx_line[-1200:]
        assert saved["event"] == "half-marathon" and saved["date"] == date, saved
        await pg.locator("#evBuild").click()
        banner = pg.locator("[aria-label='Event program setup']")
        await expect(banner).to_contain_text("Build around your Half marathon?")
        await banner.locator("[data-premium='applyFitnessSetup']").click()
        await expect(banner).to_have_count(0)
        assert await pg.input_value("#rwBuildGoal") == "conditioning"
        assert await pg.input_value("#rwBuildEvent") == date
        assert await pg.input_value("#rwBuildWeeks") == "12", await pg.input_value("#rwBuildWeeks")
        assert "Prepare for Half marathon" in await pg.input_value("#rwBuildOutcome")
        assert len(await pg.evaluate("async()=>(await RWDB.all('programs'))")) == 0  # nothing saved
        await pg.goto(BASE + "/#progress")
        cw = pg.locator("[aria-label='Weekly cardio distance']")
        await expect(cw).to_contain_text("Running"); await expect(cw).to_contain_text("best week")
        await pg.goto(BASE + "/#today")
        today = pg.locator("[aria-label='Event countdown on Today']")
        await expect(today).to_contain_text("Half marathon"); await expect(today).to_contain_text("days to go"); await expect(today).to_contain_text("this week")
        assert ("Run today" in await today.inner_text()) or ("No run planned today" in await today.inner_text())
        await pg.goto(BASE + "/#event")
        await pg.reload(); await expect(pg.locator("[aria-label='Event countdown'] h2")).to_have_text("Half marathon")
        await pg.select_option("#evType", "usmc-pft"); await pg.locator("#eventForm button.btn.pri").click()
        await expect(pg.locator("[aria-label='Event countdown']")).to_contain_text("official", timeout=20000)  # CI runs ~40 browser tests back to back
        await pg.locator("#evClear").click()
        await expect(pg.locator("[aria-label='Event countdown']")).to_have_count(0)
        await pg.goto(BASE + "/#today"); await expect(pg.locator("[aria-label='Today']").or_(pg.locator("h1")).first).to_be_visible()
        await expect(pg.locator("[aria-label='Event countdown on Today']")).to_have_count(0)
        assert not errors, errors
        await b.close()
    print("PASS Chromium 390px: event plan with countdown, prediction, 12-week timeline with taper and baseline, military standard note, persistence, removal, weekly targets from logged runs, 8-week history, test-result link, Today countdown shown and removed, Progress weekly cardio, zone minutes and easy-share warning, pace guide, Builder prefilled from event without saving, Coach sees the event, weekly run schedule and today run line")
asyncio.run(main())
