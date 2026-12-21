"""Chromium acceptance for the exercise library audit (RW-P55.01/04): reference exercises with back/neck muscles
appear under the matching muscle filter, and plyometric reference moves appear under the Plyometrics pattern."""
import asyncio, os, re
from playwright.async_api import async_playwright, expect
BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
CHROMIUM = os.environ.get("REPWRIGHT_CHROMIUM")
async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=CHROMIUM)
        ctx = await browser.new_context(service_workers="block", viewport={"width": 390, "height": 844})
        await ctx.route("**/*", lambda r: r.continue_() if r.request.url.startswith(BASE + "/") else r.abort())
        page = await ctx.new_page(); page.set_default_timeout(8000)
        errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
        await page.goto(BASE + "/#library")
        await page.get_by_role("tab", name="Exercises", exact=True).click()
        safe = page.locator("#libSafe")
        if await safe.count() and await safe.is_checked(): await safe.uncheck()
        more = page.locator("details.lib-more")
        async def open_filters():
            await expect(more).to_be_visible()
            if not await more.evaluate("d => d.open"):
                await more.locator("summary").click()
            await expect(page.locator("#libM")).to_be_visible()

        async def shown(muscle, pattern, q, exercise):
            # Rerendering on a filter change can close the collapsed filter panel.
            await open_filters()
            await page.locator("#libM").select_option(muscle)
            await open_filters()
            await page.locator("#libP").select_option(pattern)
            await page.locator("#libQ").fill(q)
            await expect(page.locator("#libList").get_by_role("button", name=re.compile("^" + re.escape(exercise) + r"\b")).first).to_be_visible()

        await shown("back", "all", "renegade", "Alternating Renegade Row")
        await shown("back", "all", "axle", "Axle Deadlift")
        await shown("traps", "all", "neck", "Isometric Neck Exercise - Front And Back")
        await open_filters()
        plyo = await page.eval_on_selector("#libP", "s => [...s.options].map(o => o.value).find(v => /plyo/.test(v))")
        assert plyo, "no plyometrics pattern option"
        await shown("all", plyo, "diagonal bound", "Alternate Leg Diagonal Bound")
        assert not errors, errors
        await browser.close()
    print("PASS Chromium 390px: library muscle filters include upper/lower-back and neck reference exercises; plyometric reference moves filter by pattern")
asyncio.run(main())
