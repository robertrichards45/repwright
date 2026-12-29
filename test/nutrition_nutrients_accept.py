"""Chromium acceptance: optional nutrients on the Nutrition screen (Customize), manual entry, correction, servings and
barcode. Synthetic data, no AI provider, external hosts blocked."""
import asyncio, os
from playwright.async_api import async_playwright, expect
BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
CHROMIUM = os.environ.get("REPWRIGHT_CHROMIUM")
SHOTS = os.environ.get("REPWRIGHT_SHOTS")
DAY = "2026-12-18"
def ok(label): print("  ok", label)

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=CHROMIUM)
        ctx = await browser.new_context(viewport={"width": 390, "height": 844}, timezone_id="America/New_York", service_workers="block")
        outside = []
        async def route(r):
            url = r.request.url
            if not url.startswith(BASE + "/"): outside.append(url); return await r.abort()
            if url.split("?")[0].endswith("/api/health"): return await r.fulfill(json={"ok": True, "ai": False, "passcode": False})
            if "/api/barcode/" in url:
                return await r.fulfill(json={"name": "Label bar", "serving": "40 g", "nutrition": {"cal": 400, "protein": 20, "carbs": 50, "fat": 12},
                    "extra": {"fiber": 8, "potassium": 350}})
            await r.continue_()
        await ctx.route("**/*", route)
        page = await ctx.new_page(); page.set_default_timeout(8000)
        errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
        await page.clock.install(time=DAY + "T12:00:00-05:00")
        shot = lambda name: page.screenshot(path=f"{SHOTS}/{name}.png") if SHOTS else asyncio.sleep(0)
        await page.goto(BASE + "/#today"); await page.wait_for_timeout(400)
        await page.evaluate("""day => RWDB.put('meals', day, [{id:'a', name:'Oat bowl', cal:300, protein:10, carbs:50, fat:6, fiber:8, sodium:120, src:'manual'}])""", DAY)
        await page.goto(BASE + "/#fuel"); await page.reload()
        totals = page.locator(".fuel-fiber")
        meals = lambda: page.evaluate("day => RWDB.get('meals', day)", DAY)

        # Default: exactly as before, on the screen and in manual entry.
        await expect(totals).to_have_text("Fiber 8 g all foodsSodium 120 mg all foods")
        await page.wait_for_function("()=>{const d=document.querySelector('.fuel-more');if(d)d.open=true;return !!d}"); await page.locator("[data-act=manualFood]").first.click()
        await expect(page.locator("#mf_fat")).to_be_visible()
        await expect(page.locator("#mf_potassium, #mf_fiber")).to_have_count(0)
        await page.keyboard.press("Escape"); await page.reload()
        ok("the default view and manual entry are unchanged")

        # Pick potassium: saved, shown, and honest about foods that don't list it.
        async def customize(): await page.wait_for_function("()=>{const d=document.querySelector('.fuel-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button", name="Customize", exact=True).click()
        await customize()
        await expect(page.get_by_label("Fiber (g)", exact=True)).to_be_checked()
        await expect(page.get_by_label("Potassium (mg)", exact=True)).not_to_be_checked()
        await page.get_by_label("Potassium (mg)", exact=True).scroll_into_view_if_needed(); await shot("customize")
        await page.get_by_label("Potassium (mg)", exact=True).check()
        await page.locator("#sheet button[type=submit]").click()
        await expect(totals).to_contain_text("Potassium not listed for today’s foods")
        await page.reload()
        await expect(totals).to_contain_text("Potassium")
        ok("potassium can be turned on and stays on after a reload")

        # A common food brings its USDA value.
        await page.locator("#mealText").fill("1 banana")
        await page.get_by_role("button", name="Estimate", exact=True).click()
        draft = page.get_by_role("region", name="Food estimate")
        await expect(draft).to_contain_text("potassium 422 mg")
        await draft.get_by_role("button", name="Save 1 item").click()
        await expect(totals).to_contain_text("Potassium 422 mg 1 of 2 foods")
        ok("an estimated banana adds 422 mg and says 1 of 2 foods list it")

        # Typed by hand, then corrected.
        await page.wait_for_function("()=>{const d=document.querySelector('.fuel-more');if(d)d.open=true;return !!d}"); await page.locator("[data-act=manualFood]").first.click()
        await page.locator("#mf_name").fill("Coconut water"); await page.locator("#mf_cal").fill("45")
        await page.locator("#mf_potassium").fill("99999"); await page.locator("[data-act=saveManual]").click()
        assert len(await meals()) == 2, "an impossible amount isn't saved"
        await page.locator("#mf_potassium").fill("400"); await page.locator("[data-act=saveManual]").click()
        await expect(totals).to_contain_text("Potassium 822 mg 2 of 3 foods")
        await page.locator(".fuel-row", has_text="Coconut water").locator("[data-act=editManualFood]").click()
        await page.locator("#sheet input[name=potassium]").fill("600")
        await page.get_by_role("button", name="Save correction").click()
        await expect(totals).to_contain_text("Potassium 1,022 mg")
        ok("potassium can be typed in and corrected")

        # Servings scale it with everything else.
        await page.locator(".fuel-row", has_text="Banana").locator("[data-act=foodDetail]").click()
        await expect(page.locator("#sheet .fuel-nf")).to_contain_text("Potassium422 mg"); await shot("detail")
        for _ in range(4): await page.get_by_role("button", name="More servings").click()
        await page.get_by_role("button", name="Save servings").click()
        await expect(totals).to_contain_text("Potassium 1,444 mg")
        ok("changing servings scales potassium")
        await page.evaluate("() => scrollTo(0, 0)"); await page.wait_for_timeout(300); await shot("totals")
        overflow = await page.evaluate("() => document.documentElement.scrollWidth - innerWidth")
        assert overflow <= 0, overflow

        # Turning it off hides it without deleting anything; turning it back on restores the total.
        await customize(); await page.get_by_label("Potassium (mg)", exact=True).uncheck(); await page.locator("#sheet button[type=submit]").click()
        await expect(totals).not_to_contain_text("Potassium")
        assert sum(f.get("potassium", 0) for f in await meals()) == 1444, await meals()
        await customize(); await page.get_by_label("Potassium (mg)", exact=True).check(); await page.locator("#sheet button[type=submit]").click()
        await expect(totals).to_contain_text("Potassium 1,444 mg")
        ok("turning a nutrient off keeps its recorded values")
        assert errors == [], errors
        assert outside == [], outside
        await browser.close()
    print("nutrition_nutrients_accept: PASS")

asyncio.run(main())
