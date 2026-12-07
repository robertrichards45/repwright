"""Chromium acceptance for spoken corrections of the last logged set (RW-P54.03): weight with each/total
conversion on per-hand dumbbell work, reps, and unit mismatch. Typed into the Coach panel; synthetic data."""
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
        await page.goto(BASE)
        await page.get_by_role("button", name="Start blank workout", exact=True).click()
        await page.get_by_role("button", name="Add exercise", exact=True).click()
        await page.locator("#pickSafe").uncheck()
        await page.locator("#pickQ").fill("Dumbbell bench press")
        await page.locator('#pickList [data-pick="dumbbell-bench-press"]').first.click()
        await page.wait_for_timeout(200)
        await page.locator('input[data-ei="0"][data-si="0"][data-in="w"]').fill("60")
        await page.locator('input[data-ei="0"][data-si="0"][data-in="r"]').fill("10")
        await page.locator('[data-act=doneSet][data-ei="0"][data-si="0"]').click()
        await page.wait_for_timeout(200)
        skip = page.get_by_role("button", name="Skip", exact=True)
        if await skip.count(): await skip.first.click()

        await page.get_by_role("button", name="Guided Coach", exact=True).click()
        if await page.locator("#guideStart").count(): await page.locator("#guideStart").click()
        if await page.locator("#liveCoachText").count() == 0:
            await page.get_by_role("button", name="Talk to Coach").first.click()
        async def say(words):
            await page.locator("#liveCoachText").fill(words)
            await page.locator("#liveCoachSend").click()
            await page.wait_for_timeout(300)
        first = lambda: page.evaluate("async () => (await RWDB.get('kv','active')).exercises[0].sets[0]")

        # "130 pounds total" on a per-hand dumbbell exercise is stored as 65 each, after confirmation.
        await say("that was 130 pounds total")
        await expect(page.locator("#liveCoachStatus")).to_contain_text("Set the weight to 130 pounds total")
        assert (await first())["w"] == "60", "nothing changes before Confirm"
        await page.locator("#liveCoachConfirm").click(); await page.wait_for_timeout(300)
        z = await first()
        assert z["w"] == "65" and z["u"] == "lb" and z["done"] is True, z

        # Reps correction.
        await say("make that eight reps")
        await page.locator("#liveCoachConfirm").click(); await page.wait_for_timeout(300)
        assert (await first())["r"] == "8"

        # Cancel leaves the set unchanged; a different unit is refused.
        await say("make that 70 pounds")
        await page.locator("#liveCoachCancel").click(); await page.wait_for_timeout(200)
        assert (await first())["w"] == "65"
        await say("make that 30 kg")
        await expect(page.locator("#liveCoachStatus")).to_contain_text("current unit")
        assert (await first())["w"] == "65"
        assert not errors, errors
        await browser.close()
    print("PASS Chromium 390px: spoken corrections — '130 pounds total' on per-hand dumbbells saves 65 each after Confirm, reps correction, Cancel keeps the set, other units refused")

asyncio.run(main())
