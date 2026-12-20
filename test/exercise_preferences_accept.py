"""Workout Builder preferences and schedule range (builder directive §9, §10, §16): an exercise kept out of
plans never appears in a built plan, favorites are reviewed and removed in one place, the exercise screen
toggles "Keep out of my plans", and the builder accepts 7 days a week and 10-minute sessions with every
session inside its time. Synthetic data, no network."""
import asyncio, os
from playwright.async_api import async_playwright, expect
BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")

ITEMS = """()=>[...document.querySelectorAll('.builder-phase .li .builder-ex>span')].map(s=>s.firstChild.textContent.trim())"""

async def profile(page, **p):
    await page.evaluate("""async p=>{const {S}=window.__rw.state;Object.assign(S.profile,{limits:[],avoid:'',noBodyweight:false,activities:[],onlyActivities:false,noWeights:false,maxCardioBlock:''},p);
      await RWDB.put('kv','state',S);}""", p)
    await page.goto(BASE + "/#today"); await page.goto(BASE + "/#build"); await page.wait_for_selector("#rwBuildCustomize")

async def build(page):
    await page.get_by_role("button", name="Build my program", exact=True).click()
    await expect(page.get_by_role("heading", name="Review your plan")).to_be_visible()

async def main():
    errors = []
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx = await browser.new_context(viewport={"width": 390, "height": 844})
        await ctx.route("**/*", lambda r: r.continue_() if r.request.url.startswith(BASE + "/") else r.abort())
        page = await ctx.new_page(); page.set_default_timeout(10000)
        page.on("pageerror", lambda e: errors.append(str(e)))
        await page.goto(BASE + "/"); await page.wait_for_function("()=>!!window.__rw?.state.S")
        gym = ["bb", "rk", "bn", "db", "cb", "mc", "pb", "lp"]

        # Baseline: a strength plan in a full gym uses the barbell bench press.
        await profile(page, goals=["strength"], experience="intermediate", daysPerWeek=3, sessionMin=60, equipment=gym)
        await build(page)
        baseline = await page.evaluate(ITEMS)
        assert "Barbell bench press" in baseline, baseline

        # Keep it out from the exercise screen; the builder summary and the next plan reflect it.
        await page.evaluate("()=>exDetail('barbell-bench-press')")
        keep = page.get_by_role("button", name="Keep out of my plans")
        await keep.click()
        await expect(page.get_by_role("button", name="Allow in my plans")).to_have_attribute("aria-pressed", "true")
        assert await page.evaluate("async()=>(await RWDB.get('kv','state')).avoidExercises") == ["barbell-bench-press"]
        await page.get_by_role("button", name="Close", exact=True).click()
        await page.goto(BASE + "/#today"); await page.goto(BASE + "/#build"); await page.wait_for_selector("#rwBuildCustomize")
        await page.locator("#rwBuildCustomize > summary").click()
        await expect(page.locator(".builder-prefs")).to_contain_text("1 kept out of plans")
        for _ in range(3):
            await build(page)
            names = await page.evaluate(ITEMS)
            assert names and "Barbell bench press" not in names, names
            await page.goto(BASE + "/#today"); await page.goto(BASE + "/#build"); await page.wait_for_selector("#rwBuildCustomize")

        # One place to review: remove the keep-out and a favorite.
        await page.evaluate("async()=>{const {S}=window.__rw.state;S.favorites=['pull-up'];await RWDB.put('kv','state',S);}")
        if not await page.locator("#rwBuildCustomize[open]").count(): await page.locator("#rwBuildCustomize > summary").click()
        await page.get_by_role("button", name="Review exercise preferences").click()
        prefs = page.get_by_role("dialog", name="Exercise preferences")
        await expect(prefs).to_contain_text("Favorites · 1")
        await expect(prefs).to_contain_text("Kept out of my plans · 1")
        await page.get_by_role("button", name="Allow Barbell bench press").click()
        await expect(page.get_by_role("dialog", name="Exercise preferences")).to_contain_text("Kept out of my plans · 0")
        await page.get_by_role("button", name="Remove Pull-up").click()
        await expect(page.get_by_role("dialog", name="Exercise preferences")).to_contain_text("Favorites · 0")
        state = await page.evaluate("async()=>{const s=await RWDB.get('kv','state');return [s.favorites,s.avoidExercises]}")
        assert state == [[], []], state
        await page.get_by_role("button", name="Done").click()

        # Library marks kept-out exercises.
        await page.evaluate("async()=>{const {S}=window.__rw.state;S.avoidExercises=['back-squat'];await RWDB.put('kv','state',S);}")
        await page.goto(BASE + "/#library"); await page.wait_for_timeout(300)
        await page.get_by_role("tab", name="Exercises", exact=True).click()
        if await page.locator("#libSafe").is_checked(): await page.locator("#libSafe").uncheck()
        await page.locator("#libQ").fill("back squat")
        await expect(page.locator('#libList .lib-item[data-ex="back-squat"]')).to_contain_text("Kept out of plans")

        # Seven days a week and ten-minute sessions.
        for days, minutes in ((7, 45), (3, 10), (7, 10)):
            await profile(page, goals=["general"], experience="returning", daysPerWeek=days, sessionMin=minutes, equipment=gym)
            await expect(page.locator("#rwBuildDays")).to_have_value(str(days))
            await expect(page.locator("#rwBuildMinutes")).to_have_value(str(minutes))
            await build(page)
            plan = await page.evaluate("""()=>[...document.querySelectorAll('.builder-phase')][0].querySelectorAll('.builder-session-title').length""")
            assert plan == days, (days, plan)
            times = await page.evaluate("""()=>[...[...document.querySelectorAll('.builder-phase')][0].querySelectorAll('[data-builder-session-estimate]')].map(s=>+(/\\d+/.exec(s.textContent)||[0])[0])""")
            assert len(times) == days and all(0 < t <= minutes for t in times), (days, minutes, times)
            await expect(page.locator(".builder-checks")).not_to_contain_text("Fix before saving")
            if minutes == 10:
                first = await page.evaluate("""()=>[...document.querySelectorAll('.builder-phase')][0].querySelector('.list').innerText""")
                assert first.count("Superset A") == 2, first
        await browser.close()
    assert not errors, errors
    print("PASS Workout Builder: keep-out exercises never planned, preferences reviewed in one place, library marks them, 7 days and 10-minute sessions fit with a superset")

asyncio.run(main())
