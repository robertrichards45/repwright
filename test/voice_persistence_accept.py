"""Chromium acceptance for Coach voice setting persistence (RW-VOICE.23). Every voice control keeps its value across
reloads, reaches the live Coach sheet, and survives a backup restore. Synthetic data, external hosts blocked."""
import asyncio, json, os
from playwright.async_api import async_playwright, expect
BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
CHROMIUM = os.environ.get("REPWRIGHT_CHROMIUM")
SELECTS = ["coachStyleSetting", "coachVoiceSetting", "coachIntensitySetting", "coachFrequencySetting"]
CHECKS = ["coachAdultLanguage", "coachMicMuted", "deviceVoiceFallback"]

async def read_controls(page):
    vals = {}
    for s in SELECTS:
        if await page.locator(f"#{s}").count(): vals[s] = await page.locator(f"#{s}").input_value()
    for c in CHECKS:
        if await page.locator(f"#{c}").count(): vals[c] = await page.locator(f"#{c}").is_checked()
    vals["coachNameSetting"] = await page.locator("#coachNameSetting").input_value()
    return vals

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=CHROMIUM)
        ctx = await browser.new_context(viewport={"width": 390, "height": 844}, accept_downloads=True)
        await ctx.route("**/*", lambda r: r.continue_() if r.request.url.startswith(BASE + "/") else r.abort())
        page = await ctx.new_page(); page.set_default_timeout(8000)
        errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
        await page.goto(BASE + "/#settings/coach"); await page.wait_for_timeout(600)
        defaults = await read_controls(page)

        # Change every control to a value different from its default.
        for s in SELECTS:
            if s not in defaults: continue
            opts = await page.eval_on_selector(f"#{s}", "el => [...el.options].map(o => o.value)")
            choice = next(v for v in reversed(opts) if v != defaults[s])
            await page.select_option(f"#{s}", choice); await page.wait_for_timeout(120)
        for c in CHECKS:
            if c not in defaults: continue
            box = page.locator(f"#{c}")
            if await box.is_disabled(): continue
            await box.set_checked(not defaults[c]); await page.wait_for_timeout(120)
            dlg = page.locator("#sheet")
            if await dlg.count():   # adult language may ask to confirm
                confirm = dlg.get_by_role("button").filter(has_text="Turn on")
                if await confirm.count(): await confirm.first.click()
                else: await page.evaluate("() => document.getElementById('sheet')?.remove()")
        await page.locator("#coachNameSetting").fill("Marcus"); await page.locator("#coachNameSetting").blur()
        await page.wait_for_timeout(400)
        chosen = await read_controls(page)
        changed = [k for k in chosen if chosen[k] != defaults.get(k)]
        assert len(changed) >= 6, (defaults, chosen)

        # 1. Reload: every control shows the saved value.
        await page.reload(); await page.goto(BASE + "/#settings/coach"); await page.wait_for_timeout(600)
        assert await read_controls(page) == chosen, (await read_controls(page), chosen)

        # 2. The custom name reaches Today and the Coach page; the live sheet opens with the chosen delivery style.
        await page.goto(BASE + "/#today"); await page.wait_for_timeout(300)
        await expect(page.locator(".fp-coach")).to_contain_text("Marcus")
        await page.goto(BASE + "/#coach"); await page.wait_for_timeout(300)
        await expect(page.get_by_role("button", name="Talk to Marcus")).to_be_visible()
        await page.get_by_role("button", name="Talk to Marcus").click(); await page.wait_for_timeout(400)
        await expect(page.locator("#sheet h3")).to_contain_text("Talk to Marcus")
        assert await page.locator("#liveCoachDelivery").get_attribute("data-style") == chosen["coachStyleSetting"]
        await expect(page.locator("#liveCoachStyle")).to_have_count(0)
        await page.evaluate("() => document.getElementById('sheet')?.remove()")

        # 3. Backup and restore with preferences into a fresh install keeps the voice settings.
        await page.goto(BASE + "/#settings/all"); await page.wait_for_timeout(300)
        await page.evaluate("()=>{window.__rw.state.S.settings.liveVoiceConsent=true;}")
        async with page.expect_download() as dl:
            await page.locator("[data-act=backup]").first.click()
        path = await (await dl.value).path()
        assert {"aiPass","liveVoiceConsent"}.isdisjoint(json.load(open(path))["state"]["settings"])
        fresh = await browser.new_context(viewport={"width": 390, "height": 844})
        await fresh.route("**/*", lambda r: r.continue_() if r.request.url.startswith(BASE + "/") else r.abort())
        p2 = await fresh.new_page(); p2.set_default_timeout(8000)
        p2.on("pageerror", lambda e: errors.append(str(e)))
        await p2.goto(BASE + "/#settings/all"); await p2.wait_for_timeout(500)
        await p2.locator("#restore").set_input_files(path)
        await p2.locator("#restorePreferences").check()
        await p2.locator("#restoreConfirm").click(); await p2.wait_for_timeout(700)
        await p2.reload(); await p2.goto(BASE + "/#settings/coach"); await p2.wait_for_timeout(600)
        restored = await read_controls(p2)
        assert restored == chosen, (restored, chosen)
        assert not errors, errors
        await browser.close()
    print("PASS Chromium 390px: Coach name, delivery style, voice, intensity, frequency, adult language, mic and device-voice settings persist across reload, reach Today/Coach/live sheet, and survive backup restore")

asyncio.run(main())
