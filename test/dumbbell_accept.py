"""Chromium acceptance for dumbbell weight basis (RW-P54.03). Synthetic data, external hosts blocked."""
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
        await page.goto(BASE)
        await page.get_by_role("button", name="Start blank workout", exact=True).click()
        async def add(name, pick):
            await page.get_by_role("button", name="Add exercise", exact=True).click()
            await page.locator("#pickSafe").uncheck()
            await page.locator("#pickQ").fill(name)
            await page.locator(f'#pickList [data-pick="{pick}"]').click()
        ids = await page.evaluate("() => RW.EX_RAW.map(r => r[0]).filter(n => ['Dumbbell bench press','Suitcase carry (one dumbbell)','Barbell bench press'].includes(n)).map(n => [n, n.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')])")
        ids = dict(ids)
        for n in ["Dumbbell bench press", "Suitcase carry (one dumbbell)", "Barbell bench press"]:
            await add(n, ids[n])
        basis = await page.evaluate("async () => (await window.RWDB.get('kv','active')).exercises.map(e => [e.name, e.loadBasis ?? null])")
        assert basis == [["Dumbbell bench press","each"],["Suitcase carry (one dumbbell)",None],["Barbell bench press",None]], basis
        button = page.locator("[data-act=loadBasis]")
        await expect(button).to_have_count(1)
        await expect(button).to_contain_text("EACH")
        await button.click()
        await expect(page.locator("[data-act=loadBasis]")).to_contain_text("TOTAL")
        assert await page.evaluate("async () => (await window.RWDB.get('kv','state')).loadBasis") == {ids["Dumbbell bench press"]: "total"}
        assert not errors, errors
        await browser.close()
    print("PASS Chromium 390px: dumbbell exercises show EACH, single-dumbbell and barbell do not, toggle to TOTAL is saved")
asyncio.run(main())
