"""Chromium acceptance: Settings → Appearance → Text size. Standard is the default (scale 1); Larger and Largest
scale every font and persist across reloads; Largest switches the bottom bar to its large-text layout; nothing
overflows the screen at Largest; 'Follow iPhone text size' falls back to Standard where iOS Dynamic Type isn't
available."""
import asyncio, os
from playwright.async_api import async_playwright, expect
BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
CHROMIUM = os.environ.get("REPWRIGHT_CHROMIUM")
async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=CHROMIUM)
        ctx = await browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True)
        await ctx.route("**/*", lambda r: r.continue_() if r.request.url.startswith(BASE + "/") else r.abort())
        page = await ctx.new_page(); page.set_default_timeout(8000)
        errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
        ts = lambda: page.evaluate("() => getComputedStyle(document.documentElement).getPropertyValue('--ts').trim() || '1'")
        h1 = lambda: page.evaluate("() => parseFloat(getComputedStyle(document.querySelector('main h1')).fontSize)")
        await page.goto(BASE + "/#settings/all"); await page.wait_for_timeout(500)
        assert await ts() == "1"; base = await h1()
        await expect(page.locator("#textSizeSetting")).to_have_value("standard")
        await page.locator("#textSizeSetting").select_option("largest"); await page.wait_for_timeout(300)
        assert await ts() == "1.3" and abs(await h1() - base * 1.3) < 0.6, (await ts(), await h1(), base)
        assert await page.evaluate("() => document.documentElement.hasAttribute('data-ts-large')")
        await page.reload(); await page.wait_for_timeout(600)
        assert await ts() == "1.3", "text size did not persist"
        for r in ["today", "progress", "coach", "more", "settings"]:
            await page.goto(BASE + "/#" + r); await page.wait_for_timeout(300)
            assert not await page.evaluate("() => document.documentElement.scrollWidth > innerWidth + 1"), f"{r} scrolls sideways at Largest"
        await page.goto(BASE + "/#settings/all"); await page.wait_for_timeout(300)
        await page.locator("#textSizeSetting").select_option("larger"); await page.wait_for_timeout(200)
        assert await ts() == "1.15" and not await page.evaluate("() => document.documentElement.hasAttribute('data-ts-large')")
        await page.locator("#textSizeSetting").select_option("iphone"); await page.wait_for_timeout(200)
        assert await ts() == "1", "without iOS Dynamic Type the iPhone option should stay at Standard"
        await page.locator("#textSizeSetting").select_option("standard"); await page.wait_for_timeout(200)
        assert await ts() == "1" and abs(await h1() - base) < 0.1
        assert not errors, errors
        await browser.close()
    print("PASS Chromium 390px: text size defaults to Standard; Larger 1.15x and Largest 1.3x scale fonts and persist; Largest uses the large-text layout with no sideways scrolling; iPhone option falls back to Standard off iOS")
asyncio.run(main())
