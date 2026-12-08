"""Chromium acceptance for the nutrition audit (RW-P57.01, RW-P57.05). Synthetic data, external hosts blocked."""
import asyncio, os
from playwright.async_api import async_playwright, expect
BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
CHROMIUM = os.environ.get("REPWRIGHT_CHROMIUM")

async def manual(page, **v):
    await page.locator("[data-act=manualFood]").first.click()
    for k, val in v.items():
        await page.locator(f"#mf_{k}").fill(val)
    await page.locator("[data-act=saveManual]").click()
    await page.wait_for_timeout(250)

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=CHROMIUM)
        ctx = await browser.new_context(viewport={"width": 390, "height": 844}, timezone_id="America/New_York", accept_downloads=True)
        await ctx.route("**/*", lambda r: r.continue_() if r.request.url.startswith(BASE + "/") else r.abort())
        page = await ctx.new_page(); page.set_default_timeout(8000)
        errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
        await page.clock.install(time="2026-12-09T23:58:00-05:00")  # explicit offset: the test machine may run in UTC
        await page.goto(BASE + "/#fuel"); await page.wait_for_timeout(500)

        # Typed amounts: thousands separators and units parse; negatives become 0; blank calories come from macros.
        await manual(page, name="Big pasta", cal="1,200 kcal", protein="40", carbs="-5", fat="20")
        await manual(page, name="Shake", cal="", protein="30", carbs="10", fat="5")
        day1 = await page.evaluate("async () => (await RWDB.get('meals','2026-12-09'))")
        assert [(f["name"], f["cal"], f["carbs"]) for f in day1] == [("Big pasta", 1200, 0), ("Shake", 205, 10)], day1
        main_text = await page.inner_text("main")
        assert "10 g carbs" in main_text and "25 g fat" in main_text, main_text[:400]

        # Delete with undo.
        await page.locator("[data-act=delFood]").nth(1).click()
        await page.wait_for_timeout(200)
        assert len(await page.evaluate("async () => (await RWDB.get('meals','2026-12-09'))")) == 1
        await page.get_by_role("button", name="Undo").click(); await page.wait_for_timeout(300)
        assert [f["name"] for f in await page.evaluate("async () => (await RWDB.get('meals','2026-12-09'))")] == ["Big pasta", "Shake"]

        # Left open past midnight: the next entry goes to the new day, which shows as Today.
        await page.clock.fast_forward("00:05:00")
        await page.goto(BASE + "/#today"); await page.goto(BASE + "/#fuel"); await page.wait_for_timeout(400)
        await expect(page.locator("main")).to_contain_text("Today")
        await manual(page, name="Oats", cal="300", protein="10", carbs="50", fat="6")
        assert [f["name"] for f in (await page.evaluate("async () => (await RWDB.get('meals','2026-12-10'))") or [])] == ["Oats"]
        assert len(await page.evaluate("async () => (await RWDB.get('meals','2026-12-09'))")) == 2

        # Looking back at yesterday stays on yesterday (does not jump to today on re-render).
        await page.locator('[data-act=fuelDay][data-d="-1"]').click(); await page.wait_for_timeout(200)
        await page.goto(BASE + "/#today"); await page.goto(BASE + "/#fuel"); await page.wait_for_timeout(300)
        await expect(page.locator("main")).to_contain_text("Big pasta")

        # Food CSV: BeyondRep name, no NaN even for entries missing macros.
        await page.evaluate("async () => { await RWDB.put('meals','2026-12-08',[{id:'x',name:'Old entry',cal:100,src:'manual'}]); }")
        await page.reload(); await page.wait_for_timeout(500)
        await page.goto(BASE + "/#connect"); await page.wait_for_timeout(300)
        button = page.locator("[data-act=exportFood]").first
        assert await button.count(), "no food export button"
        async with page.expect_download() as dl:
            await button.click()
        d = await dl.value
        assert d.suggested_filename.startswith("beyondrep-food-"), d.suggested_filename
        text = open(await d.path()).read()
        assert "NaN" not in text and "Old entry,100,0,0,0" in text, text
        assert not errors, errors
        await browser.close()
    print("PASS Chromium 390px: food amounts parse (1,200 kcal, negatives), calories from macros, carb/fat totals, delete undo, past-midnight logging goes to the new day, food CSV named BeyondRep without NaN")

asyncio.run(main())
