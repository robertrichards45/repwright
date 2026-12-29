"""Chromium acceptance for Coach modes (RW-10.01, RW-10.02): one tap sets related controls coherently, the choice
persists, a manual change shows Custom, and Quiet mutes the microphone. Synthetic data."""
import asyncio, os
from playwright.async_api import async_playwright, expect
BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
CHROMIUM = os.environ.get("REPWRIGHT_CHROMIUM")
STATE = "async () => { const s = (await RWDB.get('kv','state')).settings; return [s.guideQuiet, s.coachMicMuted, s.coachFrequency, s.coachIntensity]; }"
async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=CHROMIUM)
        ctx = await browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
        await ctx.route("**/*", lambda r: r.continue_() if r.request.url.startswith(BASE + "/") else r.abort())
        page = await ctx.new_page(); page.set_default_timeout(8000)
        errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
        await page.goto(BASE + "/#settings/all"); await page.wait_for_timeout(500)
        group = page.get_by_role("radiogroup", name="Coach mode")
        await expect(group.get_by_role("radio", name="Smart")).to_have_attribute("aria-checked", "true")
        expected = {"On demand": [True, False, "minimal", "normal"], "High energy": [False, False, "frequent", "high"],
                    "Quiet": [True, True, "minimal", "low"], "Smart": [False, False, "normal", "normal"]}
        for name, values in expected.items():
            await page.get_by_role("radiogroup", name="Coach mode").get_by_role("radio", name=name).click(); await page.wait_for_timeout(300)
            assert await page.evaluate(STATE) == values, (name, await page.evaluate(STATE))
            await page.reload(); await page.wait_for_timeout(400)
            await expect(page.get_by_role("radiogroup", name="Coach mode").get_by_role("radio", name=name)).to_have_attribute("aria-checked", "true")
            if name == "Quiet":
                assert await page.locator("#coachMicMuted").is_checked(), "Quiet must mute the microphone"
                await page.goto(BASE + "/#today"); await page.wait_for_timeout(300)
                assert "Microphone muted" in await page.locator("main").inner_text()
                await page.goto(BASE + "/#settings/all"); await page.wait_for_timeout(300)
        # A manual change to one control shows Custom and explains it.
        await page.locator("#coachIntensitySetting").select_option("high"); await page.wait_for_timeout(200)
        await page.reload(); await page.wait_for_timeout(400)
        assert await page.locator("[data-act=coachMode][aria-checked=true]").count() == 0
        assert "Custom" in await page.locator("#coachModeHelp").inner_text()
        assert not errors, errors
        await browser.close()
    print("PASS Chromium 390px: Smart, On demand, High energy and Quiet each set quiet/mic/frequency/intensity together and persist; Quiet mutes the mic; a manual change shows Custom")
asyncio.run(main())
