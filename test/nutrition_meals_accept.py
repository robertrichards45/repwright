"""Chromium acceptance: Nutrition journal by meal (Breakfast, Lunch, Dinner, Snacks), add to a chosen meal, move a
food between meals, the food detail sheet with servings and undo, live food search, and copying a past meal to today.
Synthetic data, no AI provider, external hosts blocked."""
import asyncio, os, re
from playwright.async_api import async_playwright, expect
BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
CHROMIUM = os.environ.get("REPWRIGHT_CHROMIUM")
TODAY, YESTERDAY = "2026-12-18", "2026-12-17"

def ok(label): print("  ok", label)

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(**({"executable_path": CHROMIUM} if CHROMIUM else {}))
        ctx = await browser.new_context(viewport={"width": 390, "height": 844}, timezone_id="America/New_York", service_workers="block")
        outside = []
        async def route(r):
            url = r.request.url.split("?")[0]
            if not url.startswith(BASE + "/"):
                outside.append(url); return await r.abort()
            if url.endswith("/api/health"):
                return await r.fulfill(json={"ok": True, "ai": False, "passcode": False})
            if r.request.method == "POST":
                return await r.abort()
            await r.continue_()
        await ctx.route("**/*", route)
        page = await ctx.new_page(); page.set_default_timeout(8000)
        errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
        await page.clock.install(time=f"{TODAY}T12:30:00-05:00")
        await page.goto(BASE + "/#today"); await page.wait_for_timeout(300)
        await page.evaluate(f"""async () => {{
          await RWDB.put('meals','{YESTERDAY}',[
            {{id:'y1',name:'Oatmeal, cooked (1 cup)',cal:166,protein:5.9,carbs:28,fat:3.6,src:'manual'}},
            {{id:'y2',name:'Banana (1 medium)',cal:105,protein:1.3,carbs:27,fat:0.4,fiber:3.1,src:'manual'}},
            {{id:'y3',name:'Salmon fillet (5 oz)',cal:290,protein:31,carbs:0,fat:18,src:'manual'}}]);
          await RWDB.put('meals','{TODAY}',[{{id:'t1',name:'Greek yogurt, nonfat (3/4 cup)',cal:100,protein:17,carbs:6,fat:0.7,src:'manual'}}]);
        }}""")
        await page.goto(BASE + "/#fuel"); await page.reload(); await page.wait_for_timeout(400)
        journal = page.locator(".fuel-journal")

        # Today shows all four meals; a food logged before meal sorting existed stays "Not sorted".
        for label in ("Breakfast", "Lunch", "Dinner", "Snacks", "Not sorted"):
            await expect(journal.get_by_role("heading", name=label, exact=True)).to_be_visible()
        await expect(journal.locator('.fuel-meal[data-meal="none"]')).to_contain_text("Greek yogurt")
        await page.wait_for_function(f"async () => (await RWDB.get('kv','foodMeals'))?.days?.['{TODAY}']?.t1 === ''")
        ok("journal grouped by meal; earlier food left unsorted and saved as such")
        # Yesterday's foods were sorted earlier (the store keeps today's first-sight record).
        await page.evaluate(f"""() => RWDB.updateFoodMeals(m => ({{...m, days:{{...m.days, '{YESTERDAY}':{{y1:'breakfast',y2:'breakfast',y3:'dinner'}}}}}}))""")
        await page.reload(); await page.wait_for_timeout(300)

        # Move it to Breakfast; the subtotal follows.
        await journal.get_by_role("button", name="Move Greek yogurt, nonfat (3/4 cup) to another meal").click()
        await page.locator("#sheet").get_by_role("button", name="Breakfast", exact=True).click()
        breakfast = journal.locator('.fuel-meal[data-meal="breakfast"]')
        await expect(breakfast).to_contain_text("Greek yogurt")
        await expect(breakfast.locator(".fuel-meal-head")).to_contain_text("100 kcal · 17 g protein")
        await expect(journal.locator('.fuel-meal[data-meal="none"]')).to_have_count(0)
        assert (await page.evaluate(f"async () => (await RWDB.get('kv','foodMeals')).days['{TODAY}'].t1")) == "breakfast"
        ok("food moved between meals, subtotal updated and saved")

        # Live search from the diary and the typical table; "+ Add" on Dinner sends the next food there.
        await journal.get_by_role("button", name="Add food to Dinner").click()
        await expect(page.locator(".fuel-adding")).to_contain_text("Adding to Dinner")
        await page.locator("#mealText").fill("salmon")
        suggestion = page.locator("#mealSuggest").get_by_role("button", name=re.compile(r"^Log Salmon fillet \(5 oz\), 290 calories, as logged before"))
        await suggestion.click()
        dinner = journal.locator('.fuel-meal[data-meal="dinner"]')
        await expect(dinner).to_contain_text("Salmon fillet (5 oz)")
        await expect(page.locator(".toast")).to_contain_text("Logged Salmon fillet")
        await expect(page.locator(".fuel-adding")).to_have_count(0)
        await page.locator("#mealText").fill("brown rice")
        typical = page.locator("#mealSuggest .fuel-suggest-item").filter(has_text="typical").first
        await expect(typical).to_be_visible()
        await typical.click()
        # Logged at 12:30 with no meal chosen: it goes to Lunch.
        await expect(journal.locator('.fuel-meal[data-meal="lunch"]')).to_contain_text(re.compile(r"rice", re.I))
        saved = await page.evaluate(f"() => RWDB.get('meals','{TODAY}')")
        rice = next(e for e in saved if "rice" in e["name"].lower())
        assert rice["src"] == "typical food table", rice
        ok("live search logs diary and typical foods; chosen meal used once, then time of day")

        # Each meal collapses and expands independently while keeping its subtotal visible.
        b_toggle = breakfast.locator(".fuel-meal-toggle")
        await expect(b_toggle).to_have_attribute("aria-expanded", "true")
        await b_toggle.click()
        await expect(b_toggle).to_have_attribute("aria-expanded", "false")
        await expect(breakfast.locator(".fuel-row")).to_be_hidden()
        await expect(breakfast.locator(".fuel-meal-head")).to_contain_text("100 kcal · 17 g protein")
        await expect(dinner.locator(".fuel-row").first).to_be_visible()
        await b_toggle.click()
        await expect(b_toggle).to_have_attribute("aria-expanded", "true")
        await expect(breakfast.locator(".fuel-row").first).to_be_visible()
        ok("meals collapse and expand independently without hiding subtotals or other meals")

        # Detail sheet: servings scale every recorded amount together, with undo.
        await journal.get_by_role("button", name="Details and servings for Salmon fillet (5 oz)").click()
        detail = page.locator("#sheet")
        await expect(detail.locator(".fuel-nf")).to_contain_text("290 kcal")
        await detail.get_by_role("button", name="More servings").click()
        await detail.get_by_role("button", name="More servings").click()
        await expect(detail.locator("output")).to_have_text("1.5")
        await expect(detail.locator(".fuel-nf")).to_contain_text("435 kcal")
        await expect(detail.locator(".fuel-nf")).to_contain_text("46.5 g")
        await expect(detail.locator(".fuel-nf")).to_contain_text("not recorded")
        await detail.get_by_role("button", name="Save servings").click()
        salmon_row = dinner.locator(".fuel-row").filter(has_text="Salmon fillet")
        await expect(salmon_row.locator(".num")).to_have_text("435")
        await expect(salmon_row).to_contain_text("1.5× serving")
        await page.locator(".toast .tbtn").click()
        await expect(salmon_row.locator(".num")).to_have_text("290")
        ok("detail sheet servings scale and undo restores")

        # A past day: copy its breakfast to today, keeping the meal.
        await page.get_by_role("button", name="Previous day").click()
        await expect(journal.get_by_role("button", name="Add food to Lunch")).to_have_count(0)
        await journal.get_by_role("button", name="Copy Breakfast to today").click()
        await expect(page.locator(".toast")).to_contain_text("Copied 2 foods to today")
        await page.get_by_role("button", name="Next day").click()
        breakfast = journal.locator('.fuel-meal[data-meal="breakfast"]')
        await expect(breakfast).to_contain_text("Oatmeal, cooked (1 cup)")
        await expect(breakfast).to_contain_text("Banana (1 medium)")
        today = await page.evaluate(f"() => RWDB.get('meals','{TODAY}')")
        banana = next(e for e in today if e["name"].startswith("Banana"))
        assert banana["fiber"] == 3.1 and banana["src"] == f"copied from {YESTERDAY}", banana
        ok("past meal copied to today into the same meal, all recorded values kept")

        # Fold a long Breakfast in place; it stays folded on another day and after reopening, and opens again in place
        # (owner, 2026-12-29). No sheet or new screen opens.
        toggle = breakfast.get_by_role("button", name="Breakfast", exact=True)
        foods = breakfast.locator("[id^=journal-meal-]")
        await expect(toggle).to_have_attribute("aria-expanded", "true")
        await toggle.click()
        await expect(toggle).to_have_attribute("aria-expanded", "false"); await expect(foods).to_be_hidden()
        await expect(page.locator("#sheet")).to_have_count(0)
        await page.get_by_role("button", name="Previous day").click()
        await expect(journal.locator('.fuel-meal[data-meal="breakfast"]').get_by_role("button", name="Breakfast", exact=True)).to_have_attribute("aria-expanded", "false")
        await page.get_by_role("button", name="Next day").click()
        await page.reload(); await page.wait_for_timeout(400)
        breakfast = journal.locator('.fuel-meal[data-meal="breakfast"]'); toggle = breakfast.get_by_role("button", name="Breakfast", exact=True)
        await expect(toggle).to_have_attribute("aria-expanded", "false")
        await expect(journal.locator('.fuel-meal[data-meal="lunch"]').get_by_role("button", name="Lunch", exact=True)).to_have_attribute("aria-expanded", "true")  # never folded, has food: open
        await toggle.click()
        await expect(toggle).to_have_attribute("aria-expanded", "true")
        await expect(breakfast).to_contain_text("Oatmeal, cooked (1 cup)")
        ok("a folded meal stays folded across days and after reopening; tapping it opens it in place")

        # (Backup coverage of meal sorting is checked by test/data-coverage.test.cjs.)
        assert not errors, errors
        assert not outside, outside
        ok("no page errors or outside requests")
        await browser.close()
    print("PASS Chromium 390px: journal by meal, add to a meal, move, live search, servings with undo, copy a past meal")

asyncio.run(main())
