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
        await expect(pg.locator("h1")).to_have_text("Train for an event")
        date = (datetime.date.today() + datetime.timedelta(weeks=12)).isoformat()
        await pg.select_option("#evType", "half-marathon"); await pg.fill("#evDate", date)
        await pg.fill("#evKm", "5"); await pg.fill("#evMin", "27.5")
        await pg.locator("#eventForm button.btn.pri").click()
        await expect(pg.locator("[aria-label='Event countdown'] h2")).to_have_text("Half marathon")
        await expect(pg.locator("[aria-label='Event countdown']")).to_contain_text("Week 1 of 12")
        await expect(pg.locator("[aria-label='Event countdown']")).to_contain_text("Predicted finish")
        assert await pg.locator("[aria-label='Program timeline'] .li").count() == 12
        await expect(pg.locator("[aria-label='Program timeline']")).to_contain_text("taper")
        await expect(pg.locator("[aria-label='Program timeline']")).to_contain_text("baseline test")
        saved = await pg.evaluate("async () => (await window.RWDB.get('kv','state')).eventGoal")
        assert saved["event"] == "half-marathon" and saved["date"] == date, saved
        await pg.reload(); await expect(pg.locator("[aria-label='Event countdown'] h2")).to_have_text("Half marathon")
        await pg.select_option("#evType", "usmc-pft"); await pg.locator("#eventForm button.btn.pri").click()
        await expect(pg.locator("[aria-label='Event countdown']")).to_contain_text("official")
        await pg.locator("#evClear").click()
        await expect(pg.locator("[aria-label='Event countdown']")).to_have_count(0)
        assert not errors, errors
        await b.close()
    print("PASS Chromium 390px: event plan with countdown, prediction, 12-week timeline with taper and baseline, military standard note, persistence, removal")
asyncio.run(main())
