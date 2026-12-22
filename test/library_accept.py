"""Chromium acceptance for the exercise library audit (RW-P55.01/04): reference exercises with back/neck muscles
appear under the matching muscle filter, and plyometric reference moves appear under the Plyometrics pattern."""
import asyncio, os
from playwright.async_api import async_playwright, expect
BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
CHROMIUM = os.environ.get("REPWRIGHT_CHROMIUM")
async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=CHROMIUM)
        ctx = await browser.new_context(viewport={"width": 390, "height": 844})
        await ctx.route("**/*", lambda r: r.continue_() if r.request.url.startswith(BASE + "/") else r.abort())
        page = await ctx.new_page(); page.set_default_timeout(8000)
        errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
        # Wait for the app to finish launching: a render at the end of launch can close the filter panel opened below.
        await page.goto(BASE + "/#library"); await page.wait_for_function("() => window.__brLaunch?.isReady()"); await page.wait_for_timeout(500)
        await page.get_by_role("tab", name="Exercises", exact=True).click()
        safe = page.locator("#libSafe")
        if await safe.count() and await safe.is_checked(): await safe.uncheck()
        more = page.locator("details.lib-more")
        if await more.count() and not await more.evaluate("d => d.open"): await more.locator("summary").click()
        # A redraw can run in the same task as a toggle, before its queued
        # event is delivered. The new panel must preserve the live DOM state.
        await more.evaluate("d=>{d.open=false;d.dispatchEvent(new Event('toggle'));d.open=true;window.dispatchEvent(new HashChangeEvent('hashchange'));}")
        await expect(more).to_have_attribute("open", "")

        async def shown(muscle, pattern, q):
            # The muscle and pattern filters sit in the "More filters" panel: open it again if a redraw has closed it.
            if not await page.locator("#libM").is_visible():
                await page.locator("details.lib-more summary").click()
                await expect(page.locator("#libM")).to_be_visible()
            await page.select_option("#libM", muscle); await page.select_option("#libP", pattern)
            await page.locator("#libQ").fill(q); await page.wait_for_timeout(250)
            return await page.inner_text("main")
        assert "Alternating Renegade Row" in await shown("back", "all", "renegade"), "middle-back reference row missing from Back"
        assert "Axle Deadlift" in await shown("back", "all", "axle"), "lower-back reference lift missing from Back"
        assert "Isometric Neck Exercise" in await shown("traps", "all", "neck"), "neck reference missing from Traps"
        plyo = await page.eval_on_selector("#libP", "s => [...s.options].map(o => o.value).find(v => /plyo/.test(v))")
        assert plyo, "no plyometrics pattern option"
        assert "Alternate Leg Diagonal Bound" in await shown("all", plyo, "diagonal bound"), "plyometric reference missing from pattern"
        assert not errors, errors
        await browser.close()
    print("PASS Chromium 390px: library muscle filters include upper/lower-back and neck reference exercises; plyometric reference moves filter by pattern")
asyncio.run(main())
