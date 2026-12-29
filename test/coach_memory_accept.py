"""Chromium acceptance for 'What Coach knows about me' (RW-P50.01/02/03/06). Synthetic data, external hosts blocked."""
import asyncio, os
from playwright.async_api import async_playwright, expect
BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
CHROMIUM = os.environ.get("REPWRIGHT_CHROMIUM")

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=CHROMIUM)
        context = await browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
        await context.route("**/*", lambda r: r.continue_() if r.request.url.startswith(BASE + "/") else r.abort())
        page = await context.new_page(); page.set_default_timeout(8000)
        errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
        await page.goto(BASE + "/#coachmemory")
        await expect(page.locator("h1")).to_have_text("What Coach knows about me")
        await page.locator("#memText").fill("I prefer machines over free weights")
        await page.locator("#memAdd button").click()
        await expect(page.locator(".li b").first).to_have_text("I prefer machines over free weights")
        await expect(page.locator(".li .small").first).to_contain_text("You added this")
        assert "machines over free weights" in await page.evaluate("coachSystem()")
        await page.locator("[data-act=memEdit]").first.click()
        await page.locator("#memEditText").fill("Prefers machines")
        await page.locator("#memEditSave").click()
        await expect(page.locator(".li b").first).to_have_text("Prefers machines")
        await page.locator("[data-act=memDel]").first.click()
        await expect(page.locator(".li b")).to_have_count(0)
        assert "Prefers machines" not in await page.evaluate("coachSystem()")
        await page.reload()
        await expect(page.locator(".li b")).to_have_count(0)

        # Coach phrases save only after confirmation.
        await page.goto(BASE + "/#today")
        await page.get_by_role("button", name="Start blank workout", exact=True).click()
        await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
        await page.locator("#guideStart").click()
        if await page.locator("#liveCoachText").count() == 0:
            await page.get_by_role("button", name="Talk to Coach").first.click()
        async def say(words):
            await page.locator("#liveCoachText").fill(words); await page.locator("#liveCoachSend").click()
        await say("I hate burpees")
        await expect(page.locator("#liveCoachStatus")).to_contain_text("Save “Dislikes burpees”")
        assert not await page.evaluate("async () => (await window.RWDB.get('kv','state')).coachMemory?.length")
        await page.locator("#liveCoachConfirm").click()
        await expect(page.locator("#liveCoachStatus")).to_contain_text("Saved")
        saved = await page.evaluate("async () => (await window.RWDB.get('kv','state')).coachMemory")
        assert saved[0]["text"] == "Dislikes burpees" and saved[0]["source"] == "coach", saved
        await say("less talking")
        await page.locator("#liveCoachConfirm").click()
        await expect(page.locator("#liveCoachStatus")).to_contain_text("talk less")
        assert await page.evaluate("async () => (await window.RWDB.get('kv','state')).settings.coachFrequency") == "minimal"
        await page.locator("#liveCoachClose").click()

        await page.goto(BASE + "/#coachmemory")
        await expect(page.locator(".li .small").first).to_contain_text("Coach conversation")
        await expect(page.locator("text=Minimal encouragement")).to_be_visible()
        await page.locator("[data-act=memReset]").click(); await page.locator("#memResetGo").click()
        await expect(page.locator(".li b")).to_have_count(0)
        assert not errors, errors
        await browser.close()
    print("PASS Chromium 390px: Coach memory add/edit/delete/reload, confirmed Coach saves, less talking, reset")
asyncio.run(main())
