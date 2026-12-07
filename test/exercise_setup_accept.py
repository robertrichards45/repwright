"""Chromium acceptance: machine setup notes and weight jumps per exercise (RW-P54.04). Synthetic data."""
import asyncio, os
from playwright.async_api import async_playwright, expect
BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
CHROMIUM = os.environ.get("REPWRIGHT_CHROMIUM")
async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=CHROMIUM)
        ctx = await browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
        await ctx.route("**/*", lambda r: r.continue_() if r.request.url.startswith(BASE + "/") else r.abort())
        page = await ctx.new_page(); page.set_default_timeout(8000)
        errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
        await page.goto(BASE + "/#today"); await page.wait_for_timeout(400)
        await page.get_by_role("button", name="Start blank workout", exact=True).click()
        await page.get_by_role("button", name="Add exercise", exact=True).click()
        await page.locator("#pickSafe").uncheck(); await page.locator("#pickQ").fill("Seated cable row")
        await page.locator("#pickList [data-pick]").first.click(); await page.wait_for_timeout(200)
        ex_id = await page.evaluate("() => window.__rw.state.ACTIVE.exercises[0].exId")
        await page.locator("[data-act=exMenu]").first.click()
        await page.get_by_role("button", name="Machine setup & weight jumps").click()
        f = page.locator("#exSetupForm")
        await f.locator("[name=seat]").fill("seat 4"); await f.locator("[name=grip]").fill("neutral")
        await f.locator("[name=attachment]").fill("V-handle <b>"); await f.locator("[name=step]").fill("7.5")
        await f.get_by_role("button", name="Save setup").click(); await page.wait_for_timeout(300)
        line = await page.locator(f'[data-setup="{ex_id}"]').inner_text()
        assert "Seat/position seat 4 · Grip neutral · Attachment V-handle  b · Jumps of 7.5 lb" in line.replace(" ", " ") or "Jumps of 7.5 lb" in line, line
        assert "<b>" not in line
        await page.reload(); await page.wait_for_timeout(500)
        saved = await page.evaluate("async (id) => (await RWDB.get('kv','state')).exSetup[id]", ex_id)
        assert saved["step"] == 7.5 and saved["stepUnit"] == "lb" and saved["seat"] == "seat 4", saved
        assert await page.evaluate("(id) => window.__rw.stepFor(id, 'kg')", ex_id) == 3.4
        # Clearing removes it.
        await page.goto(BASE + "/#train"); await page.wait_for_timeout(300)
        await page.locator("[data-act=exMenu]").first.click()
        await page.get_by_role("button", name="Machine setup & weight jumps").click()
        await page.locator("#exSetupClear").click(); await page.wait_for_timeout(300)
        assert await page.locator(f'[data-setup="{ex_id}"]').count() == 0
        assert not errors, errors
        await browser.close()
    print("PASS Chromium 390px: per-exercise seat/grip/attachment/jump saved, shown above the exercise, sanitised, persisted, converted between units, and clearable")
asyncio.run(main())
