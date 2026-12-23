"""Second beta-readiness pass (owner, 2026-12-23: "Fix them"), at the iPhone Duo's closed size.

Guards the smaller things the new-tester walkthroughs noticed:
- an older beginner with bands, a spin bike, and knee/impact limits got pike push-ups, doorway rows and slider curls,
  and the spin bike they listed never appeared (now the warm-up and cool-down use it)
- the builder showed every optional question to a first-time beginner (now folded under "More about you")
- two checkboxes were both labelled "Resistance bands" (activity vs equipment)
- the exercise tools row ran off the screen with nothing to show there was more
- the Coach screen highlighted the More tab
No page errors anywhere."""
import asyncio, os
from playwright.async_api import async_playwright, expect

BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx = await browser.new_context(viewport={"width":466,"height":678}, is_mobile=True, has_touch=True, service_workers="block",
                                        timezone_id="America/New_York")
        page = await ctx.new_page(); errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        await page.clock.install(time="2026-12-22T23:00:00Z")
        await page.goto(BASE + "/"); await page.wait_for_timeout(1500)
        skip = page.get_by_role("button", name="Skip", exact=True)
        if await skip.count() and await skip.first.is_visible(): await skip.first.click()
        await page.wait_for_function("()=>!!window.__rw?.state.S")

        # Coach isn't a tab, so no tab claims it.
        await page.goto(BASE + "/#coach"); await page.wait_for_timeout(800)
        assert await page.locator("#tabs [aria-current]").count() == 0, "no tab highlighted on Coach"
        await page.goto(BASE + "/#more"); await page.wait_for_timeout(500)
        await expect(page.locator('#tabs a[href="#more"]')).to_have_attribute("aria-current", "page")
        print("  ok Coach highlights no tab; More still highlights More")

        await page.goto(BASE + "/#build"); await page.wait_for_timeout(1200)
        cf = page.get_by_role("button", name="Customize first")
        if await cf.count(): await cf.first.click(); await page.wait_for_timeout(600)
        more = page.locator("#rwBuildMoreAbout")
        await expect(more).to_be_visible()
        assert await page.locator("#rwBuildExperience").input_value() == "new"
        assert not await more.evaluate("d=>d.open"), "optional questions start folded for a new beginner"
        await expect(page.locator("#rwBuildRestrictions")).to_be_visible()
        assert await page.get_by_label("Resistance bands", exact=True).count() == 1, "one 'Resistance bands' checkbox (equipment)"
        assert await page.get_by_label("Resistance band workouts", exact=True).count() == 1
        await more.locator("summary").click()
        assert await more.evaluate("d=>d.open")
        await page.get_by_label("Experience").select_option(label="Intermediate")
        await page.wait_for_timeout(300)
        print("  ok builder: optional questions folded for a beginner, exclusions visible, one 'Resistance bands'")

        # The older beginner from the walkthrough.
        await page.get_by_label("Experience").select_option(label="Beginner")
        await page.get_by_label("Primary goal").select_option(label="General health and fitness")
        await page.get_by_label("Sessions per week").select_option(label="2")
        await page.get_by_label("Time per session").select_option(label="30 min")
        for _ in range(30):
            checked = page.locator("[data-rw-gear]:checked")
            if not await checked.count(): break
            await checked.first.uncheck(); await page.wait_for_timeout(100)
        await page.get_by_label("Resistance bands", exact=True).check()
        await page.get_by_label("Exercise / spin bike", exact=True).check()
        await page.get_by_label("Avoid knee-stress tags", exact=True).check()
        await page.get_by_label("Avoid impact", exact=True).check()
        await page.get_by_role("button", name="Build my program").click(); await page.wait_for_timeout(2500)
        await page.get_by_role("button", name="Save & start plan").click(); await page.wait_for_timeout(2000)
        saved = await page.evaluate("""async()=>{const st=await RWDB.get('kv','state');const p=await RWDB.get('programs',st.activeProgramId);
          return p.blocks.flatMap(b=>b.days.map(d=>({warm:d.phaseActivities?.warmup||null,cool:d.phaseActivities?.cooldown||null,ex:d.items.map(i=>i.ex)})))}""")
        names = [n for d in saved for n in d["ex"]]
        for bad in ("Pike push-up", "Doorway row", "Towel doorway row", "Slider leg curl"):
            assert bad not in names, f"{bad} isn't in this plan: {names}"
        assert any(n.startswith("Band ") for n in names), names
        assert all(d["warm"] == "spin-bike-steady" and d["cool"] == "spin-bike-steady" for d in saved), saved
        print("  ok older beginner: band work, no pike/doorway/slider, spin bike warm-up and cool-down")

        # A workout's tools row: an arrow shows there's more and scrolls to it.
        await page.locator("[data-act=startDay]").first.click(); await page.wait_for_timeout(1500)
        sk = page.locator("#sheet").get_by_role("button", name="Skip", exact=True)
        if await sk.count(): await sk.click()
        await page.wait_for_timeout(1000)
        await expect(page.get_by_role("button", name="More exercise tools").first).to_be_visible()
        row = page.locator('.exc>.row:has(>[data-act="exerciseFeedback"])').first
        # The arrow that belongs to this row (hidden arrows leave the accessibility tree, so don't re-query by name).
        arrow = row.locator("xpath=following-sibling::button[contains(@class,'tools-more')][1]")
        await expect(arrow).to_be_visible()
        before = await row.evaluate("r=>r.scrollLeft")
        for _ in range(6):
            if not await arrow.is_visible(): break
            await arrow.click(); await page.wait_for_timeout(500)
        assert await row.evaluate("r=>r.scrollLeft") > before, "the arrow scrolls the row"
        assert not await arrow.is_visible(), "the arrow hides at the end of the row"
        last = row.locator(":scope>*").last
        box, view = await last.bounding_box(), page.viewport_size
        assert box and box["x"] + box["width"] <= view["width"] + 1, "the last tool is reachable on screen"
        print("  ok tools row: arrow shows more, scrolls to the end, then hides")

        # Dumbbells and a bench: real rows, not a doorway row, in every phase of a 4-day plan.
        await page.goto(BASE + "/#build"); await page.wait_for_timeout(1200)
        cf = page.get_by_role("button", name="Customize first")
        if await cf.count(): await cf.first.click(); await page.wait_for_timeout(600)
        await page.get_by_label("Experience").select_option(label="Intermediate")
        await page.get_by_label("Primary goal").select_option(label="Build muscle")
        await page.get_by_label("Sessions per week").select_option(label="4")
        await page.get_by_label("Time per session").select_option(label="45 min")
        for _ in range(30):
            checked = page.locator("[data-rw-gear]:checked")
            if not await checked.count(): break
            await checked.first.uncheck(); await page.wait_for_timeout(100)
        for lim in ("Avoid knee-stress tags", "Avoid impact"):
            box = page.get_by_label(lim, exact=True)
            if await box.is_checked(): await box.uncheck()
        await page.get_by_label("Dumbbells", exact=True).check()
        await page.get_by_label("Adjustable bench", exact=True).check()
        await page.get_by_role("button", name="Build my program").click(); await page.wait_for_timeout(2500)
        preview = await page.evaluate("()=>document.body.innerText")
        assert "Doorway row" not in preview and "doorway row" not in preview.lower(), "no doorway rows with dumbbells"
        assert "row" in preview.lower()
        print("  ok dumbbells and a bench: real rows, no doorway rows")

        assert not errors, errors
        await browser.close()
    print("PASS Chromium: beta polish — older-beginner plan, simpler builder, clear tools row, Coach tab state")

asyncio.run(main())
