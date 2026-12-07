"""Chromium acceptance for one-tap Coach feedback (RW-P50.05). Synthetic data."""
import asyncio, os
from playwright.async_api import async_playwright, expect
BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
CHROMIUM = os.environ.get("REPWRIGHT_CHROMIUM")
FREQ = "async () => (await RWDB.get('kv','state')).settings.coachFrequency"
async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=CHROMIUM)
        ctx = await browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
        await ctx.route("**/*", lambda r: r.continue_() if r.request.url.startswith(BASE + "/") else r.abort())
        page = await ctx.new_page(); page.set_default_timeout(8000)
        errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
        await page.goto(BASE + "/#coach"); await page.wait_for_timeout(500)
        async def pick(label):
            await page.goto(BASE + "/#coach"); await page.wait_for_timeout(250)
            await page.locator("[data-act=coachFeedback]").click()
            await page.get_by_role("button", name=label, exact=True).click(); await page.wait_for_timeout(300)
        # Too much talking lowers encouragement one step, with undo; at the floor it suggests On demand.
        await pick("Too much talking")
        assert await page.evaluate(FREQ) == "minimal"
        await page.locator(".toast button").click(); await page.wait_for_timeout(300)
        assert await page.evaluate(FREQ) == "normal", "undo did not restore"
        await pick("Too much talking"); await pick("Too much talking")
        assert await page.evaluate(FREQ) == "minimal"
        assert "On demand" in await page.locator(".toast").inner_text()
        await pick("More encouragement")
        assert await page.evaluate(FREQ) == "normal"
        # Command, advice and voice problems open a report in the right category and change nothing else.
        for label, cat in [("Wrong command", "command"), ("Unhelpful advice", "guidance"), ("Voice quality", "audio")]:
            await pick(label)
            assert await page.locator("#rpCat").input_value() == cat, label
            await page.evaluate("() => document.querySelectorAll('.sheet-bg, #sheet').forEach(x => x.remove())")
        assert await page.evaluate(FREQ) == "normal"
        counts = await page.evaluate("async () => (await RWDB.get('kv','state')).coachFeedback")
        assert counts == {"talking": 3, "more": 1, "command": 1, "advice": 1, "voice": 1}, counts
        assert not errors, errors
        await browser.close()
    print("PASS Chromium 390px: Coach feedback — less talking lowers encouragement with undo (and suggests On demand at the floor), more raises it, command/advice/voice open the matching report category; counts stay local")
asyncio.run(main())
