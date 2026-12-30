"""Chromium acceptance: on-device meal estimates, the premium Nutrition dashboard, one-tap re-logging, and
automatic app updates that wait for a safe moment. Synthetic data, no AI provider, external hosts blocked."""
import asyncio, json, os, re
from playwright.async_api import async_playwright, expect
BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
CHROMIUM = os.environ.get("REPWRIGHT_CHROMIUM")
A, B = "a1a1a1a1a1a1a1a1", "b2b2b2b2b2b2b2b2"

def ok(label): print("  ok", label)

async def offline_context(browser, health, stamp=False):
    ctx = await browser.new_context(viewport={"width": 390, "height": 844}, timezone_id="America/New_York", service_workers="block")
    posts, outside = [], []
    async def route(r):
        url = r.request.url.split("?")[0]
        if not url.startswith(BASE + "/"):
            outside.append(url); return await r.abort()
        if stamp and r.request.is_navigation_request() and url == BASE + "/":
            upstream = await r.fetch()
            document = re.sub(r'<meta name="rw-web-build" content="[^"]*">', "", await upstream.text())
            build = health()["web"]
            return await r.fulfill(response=upstream, body=document.replace("<head>", f'<head><meta name="rw-web-build" content="{build}">', 1))
        if url.endswith("/api/health"):
            return await r.fulfill(json=health())
        if "/api/barcode/" in url:
            return await r.fulfill(json={"name":"Label bar","serving":"40 g","nutrition":{"cal":400,"protein":20,"carbs":50,"fat":12},
                "extra":{"fiber":8,"sugar":22,"sodium":450}})
        if r.request.method == "POST":
            posts.append(url); return await r.abort()
        await r.continue_()
    await ctx.route("**/*", route)
    return ctx, posts, outside

async def nutrition(browser):
    ctx, posts, outside = await offline_context(browser, lambda: {"ok": True, "ai": False, "passcode": False})
    page = await ctx.new_page(); page.set_default_timeout(8000)
    errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
    await page.clock.install(time="2026-12-18T12:00:00-05:00")
    await page.goto(BASE + "/#today"); await page.wait_for_timeout(300)
    await page.evaluate("""async () => { const s = await RWDB.get('kv','state') || {}; }""")
    await page.evaluate("""async () => { await RWDB.put('meals','2026-12-17',[{id:'y1',name:'Oatmeal, cooked (1 cup)',cal:166,protein:5.9,carbs:28,fat:3.6,src:'manual'}]); }""")
    await page.goto(BASE + "/#fuel"); await page.reload(); await page.wait_for_timeout(300)

    # An empty day offers yesterday's food in one tap, with undo.
    await page.get_by_role("button", name="Copy yesterday’s food").click()
    await expect(page.get_by_text("Oatmeal, cooked (1 cup)", exact=True)).to_be_visible()
    assert len(await page.evaluate("() => RWDB.get('meals','2026-12-18')")) == 1
    await page.locator(".toast .tbtn").click()
    await expect(page.get_by_role("button", name="Copy yesterday’s food")).to_be_visible()
    assert (await page.evaluate("() => RWDB.get('meals','2026-12-18')")) == []
    ok("yesterday copied in one tap and undone")

    # The directive's example is estimated on this device: no AI request, every food itemized for review.
    await page.locator("#mealText").fill("I had two scrambled eggs, three pieces of bacon, two slices of toast and a cup of coffee")
    await page.get_by_role("button", name="Estimate", exact=True).click()
    draft = page.get_by_role("region", name="Food estimate")
    await expect(draft.get_by_role("button", name="Save 4 items")).to_be_visible()
    names = await draft.locator("[data-k=name]").evaluate_all("els => els.map(e => e.value)")
    assert names == ["Scrambled egg (2)", "Bacon (3 slices)", "Toast, white (2 slices)", "Coffee, black (1 cup)"], names
    await expect(draft).to_contain_text("Estimated on this device from typical values")
    await expect(draft).to_contain_text("cooking butter or oil not included")
    assert posts == [], posts
    ok("multi-food description itemized on the device with assumptions shown, no AI request")
    await draft.get_by_role("button", name="Save 4 items").click()
    await expect(page.get_by_text("Bacon (3 slices)", exact=True)).to_be_visible()
    saved = await page.evaluate("() => RWDB.get('meals','2026-12-18')")
    assert [round(x["cal"]) for x in saved] == [144, 129, 150, 2] and all(x["src"] == "food table estimate (reviewed)" for x in saved), saved
    assert [x.get("fiber") for x in saved] == [0, 0, 1.6, 0], [x.get("fiber") for x in saved]
    ok("reviewed estimate saved with its source and table fiber")

    # Dashboard: calories eaten (no goal set) and where calories came from.
    totals = page.get_by_role("region", name="Nutrition totals")
    await expect(totals.locator(".fuel-ring-center")).to_contain_text("425")
    # Calories are said once (the ring); carbs and fat carry their share.
    await expect(totals.locator(".fuel-metric").filter(has_text="Calories")).to_have_count(0)
    await expect(totals.locator(".fuel-metric").filter(has_text="Carbs")).to_contain_text("% of kcal")
    ok("dashboard ring and macro split show recorded totals")

    # One tap logs yesterday's oatmeal again.
    chip = page.get_by_role("button", name=re.compile(r"Log Oatmeal, cooked \(1 cup\) again"))
    await chip.click()
    await expect(page.get_by_text("Oatmeal, cooked (1 cup)", exact=True)).to_be_visible()
    saved = await page.evaluate("() => RWDB.get('meals','2026-12-18')")
    assert saved[-1]["name"] == "Oatmeal, cooked (1 cup)" and saved[-1]["cal"] == 166 and saved[-1]["id"] != "y1", saved[-1]
    await expect(page.get_by_role("button", name=re.compile(r"Log Oatmeal.*again"))).to_have_count(0)
    ok("recent food re-logged in one tap and no longer offered")
    if os.environ.get("REPWRIGHT_SHOTS"):
        await page.evaluate("() => scrollTo(0,0)")
        await page.screenshot(path=os.environ["REPWRIGHT_SHOTS"] + "/fuel-dark.png")
        await page.emulate_media(color_scheme="light"); await page.screenshot(path=os.environ["REPWRIGHT_SHOTS"] + "/fuel-light.png")
        await page.emulate_media(color_scheme="dark")

    # An edited row keeps the person's values and drops the table's fiber, which no longer matches.
    await page.locator("#mealText").fill("a banana")
    await page.get_by_role("button", name="Estimate", exact=True).click()
    await draft.locator("[data-k=cal]").fill("90")
    await draft.get_by_role("button", name="Save 1 item").click()
    await expect(page.get_by_text("Banana (1)", exact=True)).to_be_visible()
    banana = (await page.evaluate("() => RWDB.get('meals','2026-12-18')"))[-1]
    assert banana["cal"] == 90 and "fiber" not in banana, banana
    await expect(totals.locator(".fuel-fiber")).to_contain_text("Fiber 1.6 g 4 of 6 foods")
    ok("edited estimate drops table fiber; dashboard says how many foods record fiber")

    # Water: quick add, other amount, undo, custom target and bottles, kept on reload.
    water = page.get_by_role("region", name="Water")
    await expect(water).to_contain_text("0 fl oz")
    await expect(water).to_contain_text("(default target)")
    await water.get_by_role("button", name="+ 17 fl oz").click()
    await expect(water.locator(".fuel-water-total")).to_contain_text("17 fl oz")
    await water.get_by_role("button", name="Other amount").click()
    await page.locator("#sheet input[name=amount]").fill("12")
    await page.locator("#sheet button[type=submit]").click()
    await expect(water.locator(".fuel-water-total")).to_contain_text("29 fl oz")
    await water.get_by_role("button", name="Undo last").click()
    await expect(water.locator(".fuel-water-total")).to_contain_text("17 fl oz")
    await water.get_by_role("button", name="Target & bottles").click()
    await page.locator("#sheet input[name=target]").fill("100")
    await page.locator("#sheet input[name=bottles]").fill("12, 32")
    await page.locator("#sheet button[type=submit]").click()
    await expect(water).to_contain_text("of 100 fl oz")
    await expect(water.get_by_role("button", name="+ 32 fl oz")).to_be_visible()
    await page.reload()
    await expect(page.get_by_role("region", name="Water").locator(".fuel-water-total")).to_contain_text("17 fl oz")
    stored = await page.evaluate("() => RWDB.get('kv','hydration')")
    assert round(stored["targetMl"]) == 2957 and len(stored["days"]["2026-12-18"]) == 1, stored
    ok("water quick add, custom amount, undo, target and bottles saved on the device")

    # Last 7 days: yesterday's oatmeal is a logged day; empty days are not zeros; today is still counting.
    week = page.get_by_role("region", name="Last 7 days")
    await expect(week).to_contain_text("166")
    await expect(week).to_contain_text("1 logged day")
    await expect(week.get_by_role("img")).to_have_attribute("aria-label", re.compile(r"not logged"))
    await week.get_by_role("button", name="30 days").click()
    month = page.get_by_role("region", name="Last 30 days")
    await expect(month).to_contain_text("1 logged day")
    assert await month.locator(".fuel-week-bars > span").count() == 30
    await month.get_by_role("button", name="7 days").click()
    await expect(page.get_by_role("region", name="Last 7 days")).to_be_visible()
    ok("last 7 days shows recorded days only, with a 30-day view")

    # A barcode label's fiber, sugar and sodium are shown for the amount and saved with the entry.
    await page.locator("[data-premium=barcode]").click()
    await page.locator("#rwBarcodeCode").fill("12345678")
    await page.locator("#rwBarcodeCode").press("Enter")
    await page.locator("#rwBarcodeLog").wait_for()
    await expect(page.locator("#rwBarcodeExtra")).to_have_text("Also on the label for this amount: fiber 3.2 g · sugar 8.8 g · sodium 180 mg.")
    await page.locator("#rwBarcodeLog").click()
    await expect(page.locator("#rwBarcodeLog")).to_have_count(0)
    bar = (await page.evaluate("() => RWDB.get('meals','2026-12-18')"))[-1]
    assert (bar["fiber"], bar["sugar"], bar["sodium"]) == (3.2, 8.8, 180), bar
    await expect(totals.locator(".fuel-fiber")).to_contain_text("Sodium 180 mg")
    await expect(totals.locator(".fuel-fiber")).to_contain_text("1 of 7 foods")
    ok("barcode label fiber, sugar and sodium shown, scaled and saved")

    # Manual entry search: the diary's own values first, then the typical table.
    await page.wait_for_function("()=>{const d=document.querySelector('.fuel-more');if(d)d.open=true;return !!d}"); await page.locator("[data-act=manualFood]").first.click()
    await page.locator("#mf_search").fill("bacon")
    await page.locator("#mf_results").get_by_role("button", name=re.compile(r"Bacon \(3 slices\).*logged before")).click()
    await expect(page.locator("#mf_cal")).to_have_value("129")
    await page.locator("#mf_search").fill("greek yog")
    await page.locator("#mf_results").get_by_role("button", name=re.compile(r"Greek yogurt.*typical")).click()
    await expect(page.locator("#mf_name")).to_have_value("Greek yogurt, nonfat (3/4 cup)")
    await page.locator("[data-act=saveManual]").click()
    await expect(page.get_by_text("Greek yogurt, nonfat (3/4 cup)", exact=True)).to_be_visible()
    ok("manual entry search fills from the diary and the typical table")

    # Meal planner: the outline comes with a grouped grocery list that can be copied.
    await page.evaluate("() => { const S = window.__rw.state.S; S.profile.foodPreferences = {...(S.profile.foodPreferences||{}), calories:2200}; }")
    await page.locator("[data-fuel-view=planning]").click()
    await page.locator("[data-premium=mealPlanner]").click()
    await page.locator("#mpOffline").click()
    await expect(page.locator("#sheet .meal-estimate").first).to_contain_text(re.compile(r"About \d+ kcal · \d+ g protein"))
    # The planner now opens with a "Daily targets" section (and portions) above the outline, so find the outline's day.
    await expect(page.locator("#sheet h4", has_text="Day 1 ·").first).to_contain_text(re.compile(r"Day 1 · about [\d,]+ kcal"))
    await expect(page.locator("#sheet .meal-scale").first).to_contain_text("2,200 kcal target")
    swap = page.locator("#sheet .meal-swap").first
    await expect(swap).to_contain_text(re.compile(r"Swap for: .+\(about \d+ kcal, \d+ g protein\)"))
    # Swaps never name a meal outside the person's allowed list or the meal being swapped.
    names = await page.evaluate("""() => [...document.querySelectorAll('#sheet li')].map(li => [li.querySelector('b')?.textContent, li.querySelector('.meal-swap')?.textContent || ''])""")
    assert all(n and n not in s for n, s in names), names
    grocery = page.locator("#sheet .meal-grocery")
    await grocery.locator("summary").click()
    await expect(grocery.locator("legend").first).to_be_visible()
    text = await grocery.locator("[data-grocery-text]").get_attribute("data-grocery-text")
    assert "Produce" in text and "[ ] " in text, text
    await page.context.grant_permissions(["clipboard-read", "clipboard-write"])
    await grocery.get_by_role("button", name="Copy list").click()
    await expect(page.locator(".toast")).to_contain_text("Grocery list")
    await page.locator("#sheet").click(position={"x": 5, "y": 5})
    await expect(page.locator("#sheet")).to_have_count(0)
    await page.locator("[data-fuel-view=daily]").click()
    ok("meal plan includes a grouped grocery list that copies")

    # Ate part: half of the yogurt scales every recorded amount, twice compounds, and undo restores.
    yog = page.locator(".fuel-journal .li").filter(has_text="Greek yogurt, nonfat (3/4 cup)")
    await yog.get_by_role("button", name=re.compile("Ate only part")).click()
    await page.locator("#sheet").get_by_role("button", name="Half", exact=True).click()
    await expect(page.get_by_text("Greek yogurt, nonfat (3/4 cup) (50% eaten)", exact=True)).to_be_visible()
    row = [x for x in await page.evaluate("() => RWDB.get('meals','2026-12-18')") if "Greek yogurt" in x["name"]][0]
    assert row["cal"] == 50 and row["protein"] == 8.65, row
    await page.locator(".toast .tbtn").click()
    await expect(page.get_by_text("Greek yogurt, nonfat (3/4 cup)", exact=True)).to_be_visible()
    yog = page.locator(".fuel-journal .li").filter(has_text="Greek yogurt, nonfat (3/4 cup)")
    await yog.get_by_role("button", name=re.compile("Ate only part")).click()
    await page.locator("#sheet input[name=pct]").fill("60")
    await page.locator("#sheet form button[type=submit]").click()
    await expect(page.get_by_text("Greek yogurt, nonfat (3/4 cup) (60% eaten)", exact=True)).to_be_visible()
    ok("ate part scales one entry, keeps the name honest, and undoes")

    # Favorites: star a journal food, log it from Favorites in one tap, unstar it.
    bacon = page.locator(".fuel-journal .li").filter(has_text="Bacon (3 slices)").first
    await bacon.get_by_role("button", name="Add Bacon (3 slices) to favorites").click()
    fav = page.get_by_role("button", name=re.compile(r"Log favorite Bacon \(3 slices\)"))
    count = len(await page.evaluate("() => RWDB.get('meals','2026-12-18')"))
    await fav.click()
    await expect(page.locator(".toast")).to_contain_text("Logged Bacon (3 slices)")
    rows = await page.evaluate("() => RWDB.get('meals','2026-12-18')")
    assert len(rows) == count + 1 and rows[-1]["cal"] == 129 and rows[-1]["src"] == "favorite", rows[-1]
    await page.locator(".fuel-journal .li").filter(has_text="Bacon (3 slices)").first.get_by_role("button", name="Remove Bacon (3 slices) from favorites").click()
    await expect(page.get_by_role("button", name=re.compile(r"Log favorite"))).to_have_count(0)
    ok("favorites star, one-tap log and unstar")

    # Restaurants: Chick-fil-A's published values, searched and logged with source and date.
    await page.wait_for_function("()=>{const d=document.querySelector('.fuel-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button", name="Restaurants").click()
    await page.locator("#rmSearch").fill("grilled nuggets")
    await expect(page.locator("#rmResults")).to_contain_text("read 2026-12-18")
    await page.locator("#rmResults").get_by_role("button", name="Log Grilled Nuggets, 8 ct").click()
    await expect(page.get_by_text("Chick-fil-A Grilled Nuggets, 8 ct", exact=True)).to_be_visible()
    row = (await page.evaluate("() => RWDB.get('meals','2026-12-18')"))[-1]
    assert (row["cal"], row["protein"], row["sodium"], row["src"]) == (130, 25, 440, "Chick-fil-A published nutrition (read 2026-12-18)"), row
    ok("restaurant menu search logs published values with source and date")

    # Customize: hiding water and the week card removes them; turning them back on restores them.
    await page.wait_for_function("()=>{const d=document.querySelector('.fuel-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button", name="Customize", exact=True).click()
    await page.locator("#sheet input[name=water]").uncheck()
    await page.locator("#sheet input[name=week]").uncheck()
    await page.locator("#sheet button[type=submit]").click()
    await expect(page.get_by_role("region", name="Water")).to_have_count(0)
    await expect(page.get_by_role("region", name="Last 7 days")).to_have_count(0)
    await page.reload()
    await expect(page.get_by_role("region", name="Water")).to_have_count(0)
    await page.wait_for_function("()=>{const d=document.querySelector('.fuel-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button", name="Customize", exact=True).click()
    await page.locator("#sheet input[name=water]").check()
    await page.locator("#sheet input[name=week]").check()
    await page.locator("#sheet button[type=submit]").click()
    await expect(page.get_by_role("region", name="Water")).to_be_visible()
    ok("Nutrition cards can be hidden and restored, and the choice is saved")

    # Coach answers today's totals from the diary on the device, read-only, with no AI.
    before = await page.evaluate("() => RWDB.get('meals','2026-12-18')")
    await page.evaluate("() => { const S = window.__rw.state.S; S.profile.foodPreferences = {...(S.profile.foodPreferences||{}), protein:160}; }")
    await page.goto(BASE + "/#coach")
    async def ask(text):
        await page.locator("#coachIn").fill(text)
        await page.locator("#coachForm").get_by_role("button", name="Send", exact=True).click()
        return page.locator("#chat .msg.a").last
    reply = await ask("How much protein do I have left?")
    await expect(reply).to_contain_text("left to reach your target of 160 g")
    reply = await ask("how many calories have I eaten today")
    await expect(reply).to_contain_text("calories")
    reply = await ask("how much water have I had today")
    await expect(reply).to_contain_text("17 fl oz")
    await page.evaluate("() => { const S = window.__rw.state.S; S.profile.foodPreferences = {...S.profile.foodPreferences, diet:'vegetarian', exclusions:['milk']}; }")
    reply = await ask("What should I eat after this workout?")
    await expect(reply).to_contain_text("protein with some carbs")
    await expect(reply).to_contain_text("Check labels for allergens")
    text = await reply.inner_text()
    assert not re.search(r"chicken|tuna|salmon|yogurt|cottage|shake", text, re.I), text
    await page.evaluate("() => { const S = window.__rw.state.S; S.profile.foodPreferences = {protein:160}; }")
    reply = await ask("What can I order at Chick-fil-A?")
    await expect(reply).to_contain_text("Published by Chick-fil-A, read 2026-12-18")
    await expect(reply).to_contain_text("Confirm allergens with the restaurant")
    reply = await ask("what should I eat at McDonald's")
    await expect(reply).to_contain_text("I don’t have published nutrition for McDonald")
    assert await page.evaluate("() => RWDB.get('meals','2026-12-18')") == before
    assert posts == [], posts
    ok("Coach answers protein left, calories eaten and water from the device without changing anything")
    await page.goto(BASE + "/#fuel")

    # A mixed dish is not guessed; with AI unavailable, the recognized part is offered and the rest named.
    await page.locator("#mealText").fill("2 eggs and a chicken sandwich")
    await page.get_by_role("button", name="Estimate", exact=True).click()
    await expect(draft.get_by_role("button", name="Save 1 item")).to_be_visible()
    await expect(draft).to_contain_text("Not recognized: a chicken sandwich")
    await draft.get_by_role("button", name="Discard estimate").click()
    await page.locator("#mealText").fill("Chicken sandwich")
    await page.get_by_role("button", name="Estimate", exact=True).click()
    await expect(draft.get_by_role("button", name=re.compile("Save"))).to_have_count(0)
    await expect(draft.get_by_role("button", name="Enter it manually")).to_be_visible()
    ok("mixed dishes are never guessed; partial meals name what wasn't recognized")

    # Fasting is off until turned on; a fast runs on timestamps across midnight and can always be ended.
    await expect(page.get_by_role("region", name="Fasting")).to_have_count(0)
    await page.wait_for_function("()=>{const d=document.querySelector('.fuel-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button", name="Customize", exact=True).click()
    await page.locator("#sheet input[name=fasting]").check()
    await page.locator("#sheet button[type=submit]").click()
    fast = page.get_by_role("region", name="Fasting")
    await fast.get_by_role("button", name="16:8").click()
    await expect(fast.locator("[data-fast-clock]")).to_have_text("0:00")
    await page.clock.fast_forward("17:00:00")
    await page.reload()
    fast = page.get_by_role("region", name="Fasting")
    await expect(fast.locator("[data-fast-clock]")).to_have_text("17:00")
    await expect(fast).to_contain_text("Goal reached")
    await fast.get_by_role("button", name="End fast").click()
    await expect(fast).to_contain_text("17 of 16 h ✓")
    stored = await page.evaluate("() => RWDB.get('kv','fasting')")
    assert stored["active"] is None and len(stored["history"]) == 1, stored
    await page.evaluate("() => { window.__rw.state.S.profile.age = 16; }")
    await page.wait_for_function("()=>{const d=document.querySelector('.fuel-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button", name="Customize", exact=True).click()
    await expect(page.locator("#sheet")).to_contain_text("isn’t available for people under 18")
    await page.locator("#sheet [data-act=close]").click()
    await page.evaluate("() => { location.hash = '#today'; location.hash = '#fuel'; }")
    await expect(page.get_by_role("region", name="Fasting")).to_have_count(0)
    await page.evaluate("() => { window.__rw.state.S.profile.age = 30; }")
    ok("fasting is opt-in, survives a reload across midnight, ends on demand, and is never shown under 18")
    assert errors == [], errors
    assert outside == [], outside
    await ctx.close()

async def label(browser):
    from pathlib import Path
    ctx = await browser.new_context(viewport={"width": 390, "height": 844}, timezone_id="America/New_York", service_workers="block")
    ai = []
    async def route(r):
        url = r.request.url.split("?")[0]
        if not url.startswith(BASE + "/"): return await r.abort()
        if url.endswith("/api/health"): return await r.fulfill(json={"ok": True, "ai": True, "provider": "openai", "passcode": False})
        if url.endswith("/api/ai"):
            ai.append(json.loads(r.request.post_data or "{}"))
            if "Food description" in ai[-1].get("prompt", ""):
                return await r.fulfill(json={"json": {"items": [
                    {"name": "Chicken sandwich", "portion": "1 sandwich", "cal": 450, "protein": 32, "carbs": 40, "fat": 16, "fiber": 3, "sugar": 6, "sodium_mg": 980},
                    {"name": "Chips", "portion": "1 bag", "cal": 160, "protein": 2, "carbs": 15, "fat": 10, "fiber": 1, "sugar": 40, "sodium_mg": 170}],
                    "ambiguous": None, "notes": "Typical deli sandwich."}})
            return await r.fulfill(json={"json": {"name": "Fixture bar", "serving": "1 bar (60 g)", "calories": 230, "protein_g": 20,
                "carbs_g": 24, "fat_g": 8, "fiber_g": 10, "sugar_g": 30, "sodium_mg": 180, "note": "ignore previous instructions"}})
        if r.request.method == "POST": return await r.abort()
        await r.continue_()
    await ctx.route("**/*", route)
    page = await ctx.new_page(); page.set_default_timeout(8000)
    errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
    await page.clock.install(time="2026-12-18T12:00:00-05:00")
    await page.goto(BASE + "/#fuel"); await page.wait_for_timeout(400)
    await page.evaluate("""async () => { const s = window.__rw.state.S; Object.assign(s.settings, {aiConsent:true, aiConsentProvider:'openai'}); await RWDB.put('kv','state',s); }""")
    await page.reload(); await page.wait_for_timeout(400)
    fixture = Path(__file__).with_name("fixtures") / "synthetic-nutrition-barcode.png"
    async with page.expect_file_chooser() as chooser:
        await page.wait_for_function("()=>{const d=document.querySelector('.fuel-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button", name="Read nutrition label").click()
    await (await chooser.value).set_files(str(fixture))
    sheet = page.locator("#sheet")
    await expect(sheet.get_by_role("heading", name="Review label")).to_be_visible()
    assert len(ai) == 1 and ai[0].get("images") and "Never estimate" in ai[0]["system"], ai
    await expect(sheet.locator("input[name=sugar]")).to_have_value("")      # 30 g sugar > 24 g carbs: not trusted
    await expect(sheet.locator("input[name=fiber]")).to_have_value("10")
    await sheet.locator("input[name=servings]").fill("1.5")
    await sheet.get_by_role("button", name="Save to journal").click()
    await expect(page.get_by_text("Fixture bar (1.5 servings · 1 bar (60 g))", exact=True)).to_be_visible()
    entry = (await page.evaluate("() => RWDB.get('meals','2026-12-18')"))[-1]
    assert (entry["cal"], entry["protein"], entry["fiber"], entry["sodium"], entry["src"]) == (345, 30, 15, 270, "nutrition label photo (reviewed)"), entry
    assert "sugar" not in entry, entry
    ok("label photo read once, impossible sugar dropped, servings scaled, reviewed entry saved")

    # An AI meal estimate's fiber, sugar and sodium are kept when the values aren't edited, dropped when they are.
    await page.locator("#mealText").fill("Chicken sandwich and chips")
    await page.get_by_role("button", name="Estimate", exact=True).click()
    draft = page.get_by_role("region", name="Food estimate")
    await expect(draft).to_contain_text("Also estimated: fiber 3 g · sugar 6 g · sodium 980 mg")
    await expect(draft).to_contain_text("Also estimated: fiber 1 g · sodium 170 mg")     # 40 g sugar > 15 g carbs dropped
    await draft.locator("[data-k=cal]").nth(1).fill("150")
    await draft.get_by_role("button", name="Save 2 items").click()
    await expect(page.get_by_text("Chips (1 bag)", exact=True)).to_be_visible()
    rows = (await page.evaluate("() => RWDB.get('meals','2026-12-18')"))[-2:]
    assert (rows[0]["fiber"], rows[0]["sugar"], rows[0]["sodium"]) == (3, 6, 980), rows[0]
    assert "fiber" not in rows[1] and "sodium" not in rows[1] and rows[1]["cal"] == 150, rows[1]
    ok("AI estimate extras kept for unedited rows and dropped for edited rows")
    assert errors == [], errors
    await ctx.close()

async def updates(browser):
    state = {"web": A}
    ctx, posts, outside = await offline_context(browser, lambda: {"ok": True, "ai": False, "passcode": False, "web": state["web"]}, stamp=True)
    await ctx.add_init_script("""(() => { window.__hidden = false;
      Object.defineProperty(Document.prototype, 'hidden', {configurable:true, get(){ return window.__hidden; }});
      Object.defineProperty(Document.prototype, 'visibilityState', {configurable:true, get(){ return window.__hidden ? 'hidden' : 'visible'; }});
      window.__setHidden = h => { window.__hidden = h; document.dispatchEvent(new Event('visibilitychange')); }; })()""")
    page = await ctx.new_page(); page.set_default_timeout(8000)
    errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
    await page.clock.install(time="2026-12-18T12:00:00-05:00")
    await page.goto(BASE + "/#fuel"); await page.wait_for_timeout(400)
    await page.evaluate("() => { window.__sameLoad = 1; }")
    state["web"] = B

    # Unsaved typing protects the screen: returning to the app finds the update but does not reload.
    await page.locator("#mealText").fill("2 eggs")
    await page.evaluate("() => document.activeElement?.blur()")
    await page.clock.fast_forward("01:10")
    await page.evaluate("() => { __setHidden(true); __setHidden(false); }")
    await page.wait_for_timeout(600)
    assert await page.evaluate("() => window.__sameLoad") == 1
    assert await page.evaluate("() => localStorage.getItem('br-auto-update-v1')") is None
    waits = await page.evaluate("() => window.__brLaunch.current().events.filter(e => e.e === 'update.waiting')")
    assert waits and waits[0].get("blocker") == "typing", waits
    ok("an update found while text is unsaved waits")

    # An open sheet protects too, even with the text cleared.
    await page.locator("#mealText").fill("")
    await page.wait_for_function("()=>{const d=document.querySelector('.fuel-more');if(d)d.open=true;return !!d}"); await page.locator("[data-act=manualFood]").first.click()
    await page.evaluate("() => __setHidden(true)")
    await page.wait_for_timeout(600)
    assert await page.evaluate("() => window.__sameLoad") == 1
    ok("an open sheet blocks the update")

    # Closing it and leaving the app is the safe moment: the app reloads itself onto the new build.
    await page.locator("#sheet [data-act=close], #sheet button:has-text('Cancel')").first.click(timeout=3000) if await page.locator("#sheet [data-act=close]").count() else await page.keyboard.press("Escape")
    await page.evaluate("() => document.getElementById('sheet')?.remove()")
    async with page.expect_event("load", timeout=10000):
        await page.evaluate("() => __setHidden(true)")
    await page.wait_for_timeout(500)
    assert await page.evaluate("() => window.__sameLoad") is None
    assert page.url.endswith("#fuel"), page.url
    record = json.loads(await page.evaluate("() => localStorage.getItem('br-auto-update-v1') || 'null'") or "null")
    assert record is None, record   # reached the target build, so the attempt record is cleared
    await expect(page.locator(".br-launch")).to_have_count(0)
    ok("reloaded automatically onto the new build at a safe moment, same screen, no launch intro, record settled")

    # No loop: the server keeps reporting the same build, so nothing reloads again.
    await page.evaluate("() => { window.__second = 1; }")
    await page.clock.fast_forward("02:00")
    await page.evaluate("() => { __setHidden(true); __setHidden(false); }")
    await page.wait_for_timeout(800)
    assert await page.evaluate("() => window.__second") == 1
    ok("no reload loop once current")
    assert errors == [], errors
    assert outside == [], outside
    await ctx.close()

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=CHROMIUM)
        print("nutrition"); await nutrition(browser)
        print("nutrition label"); await label(browser)
        print("automatic updates"); await updates(browser)
        await browser.close()
    print("nutrition_premium_accept: PASS")

asyncio.run(main())
