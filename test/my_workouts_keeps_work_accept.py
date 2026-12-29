"""My workouts builder used while training (tester report 2026-12-29: "My workout that I was logging got wiped out and
erased because I opened my music app to change a song"; owner: "he was building his work out while he was working out,
and as soon as he hit save, it was like OK your workout's done ... maybe there's two save buttons"). An unsaved workout
is kept on the device as it's typed and when the app goes to the background, so a restart picks it up (Today and
Workouts offer it); each save button says what it does; "Save and log as done" records the filled-in sets as today's
finished workout (with Undo); "Save workout" logs nothing. Also: the warm-up card folds once a working set is logged.
Synthetic data on this device only; external hosts blocked."""
import asyncio, os, re
from playwright.async_api import async_playwright, expect
BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
READY = "()=>window.__brLaunch?.isReady?.()!==false && !!window.RWMyWorkouts"


async def build(page, name):
    await page.goto(BASE + "/#workouts"); await page.wait_for_function(READY, timeout=45000); await page.wait_for_timeout(400)
    await page.locator(".my-workouts").get_by_role("link", name="New workout").click()
    await page.get_by_label("Workout name").fill(name)
    await page.get_by_role("button", name="Add exercises").click()
    sh = page.locator("#sheet")
    await sh.locator("#pickQ").fill("leg press")
    box = sh.locator("#pickSafe")
    if await box.count() and await box.is_checked(): await box.uncheck()
    await sh.locator("[data-pick]").filter(has_text=re.compile("^Leg press", re.I)).first.click()
    await sh.locator("#pickDone").click()
    await expect(page.locator(".myw-ex .myw-set")).to_have_count(3)


weight = lambda page, i: page.get_by_role("textbox", name=re.compile(f"^Weight for set {i} of"))
reps = lambda page, i: page.get_by_role("textbox", name=re.compile(f"^Reps for set {i} of"))


async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx = await browser.new_context(viewport={"width": 390, "height": 844}, service_workers="block")
        await ctx.route("**/*", lambda r: r.abort() if not r.request.url.startswith(BASE + "/") else r.continue_())
        page = await ctx.new_page(); page.set_default_timeout(8000)
        errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
        sessions = lambda: page.evaluate("async()=>(await RWDB.all('sessions')).length")

        # 0. Less scrolling (owner, 2026-12-29): several exercises in one visit to the picker, and Add/Save stay on screen.
        await page.goto(BASE + "/#workouts"); await page.wait_for_function(READY, timeout=45000); await page.wait_for_timeout(400)
        await page.locator(".my-workouts").get_by_role("link", name="New workout").click()
        await page.get_by_label("Workout name").fill("Many")
        await page.get_by_role("button", name="Add exercises").click()
        sh = page.locator("#sheet")
        box = sh.locator("#pickSafe")
        if await box.count() and await box.is_checked(): await box.uncheck()
        for q, pat in [("leg press", "^Leg press"), ("bench press", "^Barbell bench press"), ("lat pulldown", "^Lat pulldown")]:
            await sh.locator("#pickQ").fill(q)
            await sh.locator("[data-pick]").filter(has_text=re.compile(pat, re.I)).first.click()
        await expect(sh.locator("#pickDone")).to_have_text("Done (3)")
        await sh.locator("#pickDone").click()
        await expect(page.locator(".myw-ex")).to_have_count(3)
        await page.evaluate("()=>scrollTo(0,0)"); await page.wait_for_timeout(200)
        bar = await page.locator(".myw-bar").bounding_box()
        assert bar and bar["y"] + bar["height"] <= 844 and bar["y"] > 400, bar
        print("  ok three exercises added in one visit to the picker; Add exercises and Save stay pinned on screen")
        await page.goto(BASE + "/#workouts"); await page.wait_for_timeout(300)
        await page.locator(".myw-resume").get_by_role("button", name="Discard").click()

        # 1. Typing sets, then the app goes to the background and iOS closes it: nothing is lost.
        await build(page, "Gym legs")
        for i, (w, r) in enumerate([("180", "10"), ("200", "8")], 1):
            await weight(page, i).fill(w); await reps(page, i).fill(r)
        await page.evaluate("()=>{Object.defineProperty(document,'visibilityState',{value:'hidden',configurable:true});document.dispatchEvent(new Event('visibilitychange'));}")
        await page.goto(BASE + "/#today"); await page.reload(); await page.wait_for_function(READY, timeout=45000); await page.wait_for_timeout(600)
        resume = page.locator(".myw-resume")
        await expect(resume).to_contain_text("Unsaved workout: Gym legs")
        await resume.get_by_role("link", name="Keep building").click()
        await expect(page.locator(".myw-restored")).to_contain_text("Picked up where you left off")
        assert await page.get_by_label("Workout name").input_value() == "Gym legs"
        assert [await weight(page, 1).input_value(), await reps(page, 1).input_value(), await weight(page, 2).input_value(), await reps(page, 2).input_value()] == ["180", "10", "200", "8"]
        print("  ok an unsaved workout survives the app closing; Today offers it and every typed set comes back")
        # Typing then removing a set within the keep-delay: the kept copy matches the screen (Codex P1 on #1323).
        await weight(page, 3).fill("300"); await reps(page, 3).fill("6")
        await page.get_by_role("button", name="Remove set 1", exact=True).click()
        await page.wait_for_timeout(700)
        kept = await page.evaluate("()=>JSON.parse(localStorage.getItem('rw_myw_draft_v1')).draft.exercises[0].rows.map(r=>[r.w,r.r])")
        assert kept == [["200", "8"], ["300", "6"]], kept
        assert [await weight(page, 1).input_value(), await reps(page, 1).input_value()] == ["200", "8"]
        await page.locator(".toast button", has_text="Undo").click()
        await expect(page.locator(".myw-ex .myw-set")).to_have_count(3)

        # 2. Each button says what it does; Save and log as done records the filled-in sets as today's workout.
        await expect(page.locator(".myw-save-help")).to_contain_text("nothing is logged")
        before = await sessions()
        await page.get_by_role("button", name="Save and log as done").click()
        await page.wait_for_function("()=>location.hash.startsWith('#session/')", timeout=8000)
        assert await sessions() == before + 1
        logged = await page.evaluate("async()=>{const id=location.hash.split('/')[1];const s=await RWDB.get('sessions',id);return s.exercises.map(e=>[e.name,e.sets.map(z=>[String(z.w),String(z.r),z.done])]);}")
        assert len(logged) == 1 and logged[0][0].startswith("Leg press") and logged[0][1] == [["180", "10", True], ["200", "8", True], ["300", "6", True]], logged
        saved = await page.evaluate("()=>JSON.parse(localStorage.getItem('rw_myw_draft_v1')||'null')")
        assert saved is None, saved
        await page.locator(".toast button", has_text="Undo").click()
        await page.wait_for_function(f"async()=>(await RWDB.all('sessions')).length==={before}", timeout=8000)
        print("  ok Save and log as done logs only the filled-in sets as today's workout, clears the kept copy, and Undo removes it")

        # 3. Save workout keeps it for later and logs nothing; a discarded draft is gone.
        await build(page, "Later legs")
        await reps(page, 1).fill("12"); await page.wait_for_timeout(500)
        await page.get_by_role("button", name="Save workout", exact=True).click()
        await expect(page.locator(".toast")).to_contain_text("to use later")
        assert await sessions() == before
        await build(page, "Scrap this")
        await reps(page, 1).fill("5"); await page.wait_for_timeout(500)
        await page.goto(BASE + "/#workouts"); await page.wait_for_timeout(400)
        await page.locator(".myw-resume").get_by_role("button", name="Discard").click()
        await expect(page.locator(".myw-resume")).to_have_count(0)
        # Without a reload the discarded workout was still open in memory: New workout must open blank (Codex P2).
        await page.locator(".my-workouts").get_by_role("link", name="New workout").click()
        assert await page.get_by_label("Workout name").input_value() == ""
        await expect(page.locator(".myw-ex")).to_have_count(0)
        print("  ok Save workout logs nothing; Discard drops an unsaved workout")

        # 4. A workout they built gets no warm-up in front of them: one closed line of ideas, which they can turn off.
        await page.goto(BASE + "/#workouts"); await page.wait_for_timeout(400)
        await page.locator(".my-workouts").get_by_role("link", name=re.compile("Later legs")).first.click()
        await page.get_by_role("button", name="Save and start").click()
        await page.wait_for_function("()=>location.hash.startsWith('#train')", timeout=8000); await page.wait_for_timeout(600)
        folded = page.locator("[data-phase-folded=warmup]")
        if await folded.count():
            assert await folded.get_attribute("open") is None, "the warm-up ideas start closed in an own workout"
            await expect(folded.locator(":scope > summary")).to_have_text("Warm-up ideas (optional)")
            assert not await page.locator("[data-phase-card=warmup]").first.is_visible()
            await folded.locator(":scope > summary").click()
            await folded.get_by_role("button", name="Don’t suggest warm-ups in my own workouts").click()
            await expect(page.locator("[data-phase-folded=warmup]")).to_have_count(0)
            assert await page.evaluate("async()=>(await RWDB.get('kv','state')).settings.ownWorkoutWarmup") is False
            await page.locator(".toast button", has_text="Undo").click()
            await expect(page.locator("[data-phase-folded=warmup]")).to_have_count(1)
            print("  ok an own workout shows only a closed line of warm-up ideas, which can be turned off (and back on)")
        else:
            print("  (no warm-up suggestion for this workout)")
        assert not errors, errors
        await ctx.close(); await browser.close()
    print("PASS my_workouts_keeps_work_accept")

asyncio.run(main())
