"""Chromium acceptance: on-device meal estimates, the premium Nutrition dashboard, one-tap re-logging, and
automatic app updates that wait for a safe moment. Synthetic data, no AI provider, external hosts blocked."""
import asyncio, json, os, re
from playwright.async_api import async_playwright, expect
BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
CHROMIUM = os.environ.get("REPWRIGHT_CHROMIUM")
A, B = "a1a1a1a1a1a1a1a1", "b2b2b2b2b2b2b2b2"

def ok(label): print("  ok", label)

async def offline_context(browser, health):
    ctx = await browser.new_context(viewport={"width": 390, "height": 844}, timezone_id="America/New_York", service_workers="block")
    posts, outside = [], []
    async def route(r):
        url = r.request.url.split("?")[0]
        if not url.startswith(BASE + "/"):
            outside.append(url); return await r.abort()
        if url.endswith("/api/health"):
            return await r.fulfill(json=health())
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
    ok("reviewed estimate saved with its source")

    # Dashboard: calories eaten (no goal set) and where calories came from.
    totals = page.get_by_role("region", name="Nutrition totals")
    await expect(totals.locator(".fuel-ring-center")).to_contain_text("425")
    await expect(totals.get_by_role("img", name=re.compile(r"Calories from protein \d+%"))).to_be_visible()
    await expect(totals.locator(".fuel-metric").filter(has_text="Calories")).to_contain_text("425")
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
    assert errors == [], errors
    assert outside == [], outside
    await ctx.close()

async def updates(browser):
    state = {"web": A}
    ctx, posts, outside = await offline_context(browser, lambda: {"ok": True, "ai": False, "passcode": False, "web": state["web"]})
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
    await page.locator("[data-act=manualFood]").first.click()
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
        print("automatic updates"); await updates(browser)
        await browser.close()
    print("nutrition_premium_accept: PASS")

asyncio.run(main())
