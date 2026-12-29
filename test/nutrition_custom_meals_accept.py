"""Chromium acceptance: custom meals in the Nutrition journal. Every food tool (Scan barcode included) is visible at
iPhone widths; Edit meals adds a named meal in a chosen position, renames a built-in meal, reorders, logs a food into
the added meal, and removing it keeps the food under Not sorted. Synthetic data, no AI provider, external hosts blocked."""
import asyncio, os
from playwright.async_api import async_playwright, expect
BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
CHROMIUM = os.environ.get("REPWRIGHT_CHROMIUM")
TODAY = "2026-12-28"

def ok(label): print("  ok", label)

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(**({"executable_path": CHROMIUM} if CHROMIUM else {}))
        for w in (320, 375, 390, 430):
            ctx = await browser.new_context(viewport={"width": w, "height": 844}, service_workers="block")
            await ctx.route("**/*", lambda r: r.abort() if not r.request.url.startswith(BASE + "/") else r.continue_())
            pg = await ctx.new_page(); await pg.goto(BASE + "/#fuel"); await pg.wait_for_timeout(500)
            hidden = await pg.evaluate("""() => { const row = document.querySelector('.fuel-tools'), rr = row.getBoundingClientRect();
              return [...row.querySelectorAll('.fp-tool')].filter(b => { const r = b.getBoundingClientRect(); return r.left < rr.left - 1 || r.right > rr.right + 1; }).map(b => b.textContent.trim()); }""")
            assert not hidden, f"{w}px: tools off-screen: {hidden}"
            bc = pg.get_by_role("button", name="Scan barcode"); await bc.scroll_into_view_if_needed(); await expect(bc).to_be_in_viewport(ratio=1)
            await ctx.close()
        ok("every food tool, Scan barcode included, is on screen at 320-430 px")

        ctx = await browser.new_context(viewport={"width": 390, "height": 844}, timezone_id="America/New_York", service_workers="block")
        async def route(r):
            url = r.request.url.split("?")[0]
            if not url.startswith(BASE + "/"): return await r.abort()
            if url.endswith("/api/health"): return await r.fulfill(json={"ok": True, "ai": False, "passcode": False})
            if r.request.method == "POST": return await r.abort()
            await r.continue_()
        await ctx.route("**/*", route)
        page = await ctx.new_page(); page.set_default_timeout(8000)
        errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
        await page.clock.install(time=f"{TODAY}T07:30:00-05:00")
        await page.goto(BASE + "/#fuel"); await page.wait_for_timeout(400)
        journal = page.locator(".fuel-journal")
        await journal.get_by_role("button", name="Edit meals: add, rename, reorder or remove").click()
        sh = page.locator("#sheet")
        await sh.get_by_label("New meal name").fill("Pre-breakfast")
        await sh.get_by_label("Goes").select_option("")
        await sh.get_by_role("button", name="Add meal").click()
        heads = journal.locator(".fuel-meal-head h3")
        await expect(heads.first).to_have_text("Pre-breakfast")
        ok("added Pre-breakfast as the first meal of the day")

        name = page.locator("#sheet").get_by_label("Name of Lunch")
        await name.fill("Midday"); await name.press("Enter")
        await expect(journal.get_by_role("heading", name="Midday", exact=True)).to_be_visible()
        await page.locator("#sheet").get_by_role("button", name="Move Snacks earlier").click()
        await expect(journal.locator(".fuel-meal-head h3")).to_have_text(["Pre-breakfast", "Breakfast", "Midday", "Snacks", "Dinner"])
        ok("renamed Lunch to Midday and moved Snacks before Dinner")
        await page.locator("#sheet").get_by_role("button", name="Done").click()

        # Log a food straight into the added meal.
        await journal.get_by_role("button", name="Add food to Pre-breakfast").click()
        await expect(page.locator(".fuel-adding")).to_contain_text("Adding to Pre-breakfast")
        await page.wait_for_function("()=>{const d=document.querySelector('.fuel-more');if(d)d.open=true;return !!d}"); await page.locator('[data-act="manualFood"]').first.click()
        sh = page.locator("#sheet")
        await sh.locator("#mf_name").fill("Black coffee"); await sh.locator("#mf_cal").fill("5")
        await sh.locator("#mf_protein").fill("0.3"); await sh.locator("#mf_carbs").fill("0"); await sh.locator("#mf_fat").fill("0")
        await sh.get_by_role("button", name="Save").click()
        pre = journal.locator(".fuel-meal").filter(has=page.get_by_role("heading", name="Pre-breakfast", exact=True))
        await expect(pre).to_contain_text("Black coffee")
        for _ in range(40):
            if await page.evaluate("async () => Object.values((await RWDB.get('kv','foodMeals'))?.days?.['%s']||{}).some(v => v.startsWith('c_'))" % TODAY): break
            await page.wait_for_timeout(100)
        await page.reload(); await page.wait_for_timeout(500)
        pre = journal.locator(".fuel-meal").filter(has=page.get_by_role("heading", name="Pre-breakfast", exact=True))
        await expect(pre).to_contain_text("Black coffee")
        ok("food logged while adding to Pre-breakfast lands there and survives a reload")

        await journal.get_by_role("button", name="Edit meals: add, rename, reorder or remove").click()
        await page.locator("#sheet").get_by_role("button", name="Remove Pre-breakfast").click()
        await expect(journal.get_by_role("heading", name="Pre-breakfast", exact=True)).to_have_count(0)
        await expect(journal.locator('.fuel-meal[data-meal="none"]')).to_contain_text("Black coffee")
        # The tester's layout: Breakfast, Miscellaneous, Protein shakes for the day, Dinner.
        sh = page.locator("#sheet")
        for label in ("Midday", "Snacks"):
            await sh.get_by_role("button", name=f"Remove {label}").click()
            await expect(journal.get_by_role("heading", name=label, exact=True)).to_have_count(0)
        await sh.get_by_label("New meal name").fill("Miscellaneous"); await sh.get_by_label("Goes").select_option(label="After Breakfast")
        await sh.get_by_role("button", name="Add meal").click()
        await expect(sh.get_by_label("Name of Miscellaneous")).to_be_visible()
        await sh.get_by_label("New meal name").fill("Protein shakes for the day"); await sh.get_by_label("Goes").select_option(label="After Miscellaneous")
        await sh.get_by_role("button", name="Add meal").click()
        await expect(journal.locator('.fuel-meal:not([data-meal="none"]) .fuel-meal-head h3')).to_have_text(["Breakfast", "Miscellaneous", "Protein shakes for the day", "Dinner"])
        ok("removing a meal keeps its food under Not sorted; the tester's Breakfast / Miscellaneous / Protein shakes / Dinner layout works")
        assert not errors, errors
        await browser.close()

asyncio.run(main())
