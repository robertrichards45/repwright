"""Chromium acceptance for the Learning Center, spotlight tutorials, contextual help, Coach's on-device app help and
the hands-free practice workout (onboarding directive 2026-12-19). Synthetic data, loopback server, no AI.

Checks that tutorials can be completed, skipped, resumed and reset and are remembered across reloads; that every
tour step on an ordinary install finds the control it describes; that the practice workout never writes workouts,
plans, records, food or the active workout; and that Coach answers "how do I…" with the verified guide offline."""
import asyncio, json, os
from playwright.async_api import async_playwright, expect
BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
CHROMIUM = os.environ.get("REPWRIGHT_CHROMIUM")

SNAPSHOT = """async () => {
  const kv = await RWDB.all('kv'), keep = kv.filter(([k]) => !['learnProgress','chat','coachDraft'].includes(k) && !/^diag|^incident|integrationLog/.test(k));
  return JSON.stringify({s:await RWDB.all('sessions'), p:await RWDB.all('programs'), m:await RWDB.all('meals'), kv:keep});
}"""

async def progress(page):
    return await page.evaluate("async () => (await RWDB.get('kv','learnProgress')) || null")

async def step_text(page):
    return await page.locator(".learn-card").inner_text()

async def next_step(page):
    await page.locator("#tourNext:not([disabled])").click()

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=CHROMIUM, args=["--disable-background-networking"])
        ctx = await browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
        await ctx.route("**/*", lambda r: r.continue_() if r.request.url.startswith(BASE + "/") else r.abort())
        page = await ctx.new_page(); page.set_default_timeout(8000)
        errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
        await page.goto(BASE); await page.wait_for_timeout(600)

        # Entry points: Today's welcome, More, Settings, Help & status.
        await expect(page.locator(".fp-welcome a[href='#learn']")).to_be_visible()
        await page.goto(BASE + "/#more"); await page.wait_for_timeout(300)
        await page.locator("[data-more-group] summary", has_text="Help").click()
        await expect(page.get_by_role("link", name="Learning Center: guides, tutorials & practice")).to_be_visible()
        assert await page.locator("#learnNew").count() == 0, "a brand-new install gets the welcome, not a new-guides notice"
        for r in ["settings", "help"]:
            await page.goto(BASE + "/#" + r); await page.wait_for_timeout(300)
            await expect(page.locator("main a[href='#learn']").first).to_be_visible()

        # Search and articles.
        await page.goto(BASE + "/#learn"); await page.wait_for_timeout(300)
        await expect(page.get_by_role("heading", name="Learning Center", exact=True)).to_be_visible()
        await page.get_by_label("Search guides").fill("barcode")
        await expect(page.locator("#learnResults a").first).to_contain_text("Scan a meal, barcode or label")
        await page.get_by_label("Search guides").fill("subscription")
        await page.locator("#learnResults a", has_text="Subscription").click()
        await expect(page.locator(".learn-article")).to_contain_text("Not available yet")
        await expect(page.locator(".learn-article")).to_contain_text("no paid subscription")
        await page.goto(BASE + "/#learn/apple-watch"); await page.wait_for_timeout(300)
        await expect(page.locator(".learn-article")).to_contain_text("Needs the installed iPhone app")
        assert "apple-watch" in (await progress(page))["read"], "opening a guide records it as read"

        # First-run tour: spotlight on real controls, five steps, completes and is remembered.
        await page.goto(BASE + "/#today"); await page.wait_for_timeout(300)
        await page.get_by_role("button", name="Take the 30-second tour").click()
        await expect(page.locator(".learn-card")).to_contain_text("STEP 1 OF 5")
        hole = await page.locator(".learn-hole").bounding_box()
        tab = await page.locator('#tabs a[href="#today"]').bounding_box()
        assert hole and tab and hole["x"] <= tab["x"] + 1 and hole["y"] <= tab["y"] + 1, (hole, tab)
        for n in range(2, 6):
            await next_step(page); await expect(page.locator(".learn-card")).to_contain_text(f"STEP {n} OF 5")
        await next_step(page); await expect(page.locator(".learn-spot")).to_have_count(0)
        assert (await progress(page))["tours"]["first-run"]["state"] == "done"

        # Skip part-way, resume at the same step after a reload, then reset.
        await page.goto(BASE + "/#learn"); await page.wait_for_timeout(300)
        await page.get_by_role("button", name="Start tutorial: Coach voice settings").click()
        await expect(page.locator(".learn-card")).to_contain_text("STEP 1 OF 5")
        await next_step(page); await expect(page.locator(".learn-card")).to_contain_text("STEP 2 OF 5")
        await page.keyboard.press("Escape"); await expect(page.locator(".learn-spot")).to_have_count(0)
        assert (await progress(page))["tours"]["voice-setup"] == {**(await progress(page))["tours"]["voice-setup"], "state": "skipped", "step": 1}
        await page.reload(); await page.goto(BASE + "/#learn"); await page.wait_for_timeout(500)
        await expect(page.locator(".learn-tour", has_text="Coach voice settings")).to_contain_text("Skipped at step 2")
        await page.get_by_role("button", name="Resume tutorial: Coach voice settings").click()
        await expect(page.locator(".learn-card")).to_contain_text("STEP 2 OF 5")
        await expect(page.locator(".learn-card")).to_contain_text("Workout voice")
        await page.locator("#tourSkip").click()
        await page.goto(BASE + "/#learn"); await page.wait_for_timeout(300)
        await page.get_by_role("button", name="Reset tutorial: Coach voice settings").click(); await page.wait_for_timeout(300)
        await expect(page.locator(".learn-tour", has_text="Coach voice settings")).to_contain_text("New")
        assert "voice-setup" not in (await progress(page))["tours"]
        # Repeat a finished tutorial; Reset all clears every tutorial.
        await page.get_by_role("button", name="Repeat tutorial: Quick tour").click()
        await expect(page.locator(".learn-card")).to_contain_text("STEP 1 OF 5"); await page.locator("#tourSkip").click()
        await page.goto(BASE + "/#learn"); await page.wait_for_timeout(300)
        await page.get_by_role("button", name="Reset all tutorials").click(); await page.wait_for_timeout(300)
        assert (await progress(page))["tours"] == {}

        # Seed a plan and a workout so every tour's controls exist, then check each step finds its target.
        await page.evaluate("""async () => { await RWDB.put('kv','state',{...(await RWDB.get('kv','state')), settings:{...((await RWDB.get('kv','state'))?.settings||{}), nutritionOn:true}}); }""")
        await page.reload(); await page.wait_for_timeout(500)
        await page.goto(BASE + "/#train"); await page.wait_for_timeout(300)
        await page.locator('[data-act="startEmpty"]').first.click(); await page.wait_for_timeout(500)
        tours = await page.evaluate("Object.keys(RWLearnKB.TOURS)")
        missing = []
        for tid in tours:
            await page.goto(BASE + "/#learn"); await page.wait_for_timeout(200)
            await page.evaluate("id => RWLearn.startTour(id, {from:0})", tid)
            total = len(await page.evaluate("id => RWLearnKB.TOURS[id].steps", tid))
            for n in range(total):
                await expect(page.locator(".learn-card")).to_contain_text(f"STEP {n + 1} OF {total}")
                await page.wait_for_timeout(150)
                if await page.locator(".learn-hole").is_hidden(): missing.append(f"{tid}:{n + 1}")
                if n < total - 1: await next_step(page)
            await page.locator("#tourSkip").click()
        # With an empty workout running there are no set rows yet, and Plans has no plan: those steps explain instead.
        allowed = {"train:2", "plan:2", "plan:3", "first-run:3"}
        assert set(missing) <= allowed, missing

        # Contextual help: a ? on complex screens opens the guide; none on a running workout.
        await page.goto(BASE + "/#train"); await page.wait_for_timeout(300)
        assert await page.locator(".learn-help").count() == 0, "no help button competes with a running workout"
        await page.evaluate("async () => { await RWDB.del('kv','active'); }"); await page.reload(); await page.wait_for_timeout(500)
        for r in ["plan", "fuel", "settings", "coach", "progress"]:
            await page.goto(BASE + "/#" + r); await page.wait_for_timeout(300)
            await expect(page.locator(".learn-help")).to_have_count(1)
        await page.goto(BASE + "/#fuel"); await page.wait_for_timeout(300)
        await page.locator(".learn-help").click()
        await expect(page.locator("#sheet")).to_contain_text("Log food and plan meals")
        await page.locator("#sheet a", has_text="Open full guide").click()
        assert page.url.endswith("#learn/nutrition"), page.url

        # Practice workout: real parsers, goals remembered, nothing else written.
        before = await page.evaluate(SNAPSHOT)
        await page.goto(BASE + "/#learn/practice"); await page.wait_for_timeout(400)
        await expect(page.locator(".learn-practice")).to_contain_text("PRACTICE ONLY")
        for state in ["Ready", "Listening", "Thinking", "Speaking", "Unavailable"]:
            await expect(page.locator(".learn-legend")).to_contain_text(state, ignore_case=True)
        for line in ["start warm-up for five minutes", "I did eight at one thirty-five", "confirm", "actually that was seven", "rest two minutes", "add 30 seconds",
                     "hold on", "I'm back", "make it 145", "make that permanent", "confirm", "add a set", "that felt too easy", "skip curls", "I'm done for today", "confirm"]:
            await page.get_by_label("Say or type to Coach").fill(line); await page.keyboard.press("Enter"); await page.wait_for_timeout(120)
        await expect(page.locator("#practiceCount")).to_have_text("12 of 12")
        await expect(page.locator(".learn-done")).to_contain_text("You're ready")
        assert await page.evaluate(SNAPSHOT) == before, "practice changed real data"
        lp = await progress(page)
        assert lp["practice"]["done"] is True and len(lp["practice"]["missions"]) == 12
        await page.reload(); await page.goto(BASE + "/#learn"); await page.wait_for_timeout(400)
        await expect(page.locator(".learn-feature")).to_contain_text("12 of 12")

        # Coach: "how do I…" gets the guide on this device, with links; workout commands don't.
        await page.goto(BASE + "/#coach"); await page.wait_for_timeout(300)
        await page.locator("#coachIn").fill("How do I scan my meal?"); await page.keyboard.press("Enter"); await page.wait_for_timeout(600)
        last = page.locator("#chat .msg.a").last
        await expect(last).to_contain_text("On-device answer")
        await expect(last).to_contain_text("Scan barcode")
        await last.get_by_role("link", name="Open Nutrition").click()
        assert page.url.endswith("#fuel"), page.url
        await page.goto(BASE + "/#coach"); await page.wait_for_timeout(300)
        await page.locator("#coachIn").fill("Why isn't Coach listening?"); await page.keyboard.press("Enter"); await page.wait_for_timeout(600)
        await expect(page.locator("#chat .msg.a").last).to_contain_text("Unmute microphone")
        assert await page.evaluate("async () => (await RWDB.all('sessions')).length") == 0

        # Existing installs (data, no Learning Center record) see one dismissible notice on More.
        await page.evaluate("async () => { await RWDB.del('kv','learnProgress'); await RWDB.put('programs','p1',{id:'p1',name:'Test plan',weeksTotal:4,blocks:[{name:'A',weeks:[1,2,3,4],days:[]}]}); }")
        await page.reload(); await page.goto(BASE + "/#more"); await page.wait_for_timeout(600)
        await expect(page.locator("#learnNew")).to_contain_text("New: the Learning Center")
        await page.get_by_role("button", name="Dismiss new guides notice").click()
        # The notice disappears immediately; wait for the write, not the DOM,
        # before simulating a restart and asserting that dismissal persisted.
        await page.wait_for_function("async()=>{const p=await RWDB.get('kv','learnProgress');return p?.newDismissed === RWLearnKB.KB_VERSION && p?.kbSeen === RWLearnKB.KB_VERSION;}")
        await page.reload(); await page.goto(BASE + "/#more"); await page.wait_for_timeout(600)
        await expect(page.locator("#learnNew")).to_have_count(0)

        # Larger text and a narrow phone: the Learning Center and a tutorial card stay inside the screen.
        await page.set_viewport_size({"width": 320, "height": 640})
        await page.evaluate("document.documentElement.style.setProperty('--ts','1.3')")
        for r in ["learn", "learn/practice", "learn/hands-free"]:
            await page.goto(BASE + "/#" + r); await page.wait_for_timeout(300)
            assert await page.evaluate("document.documentElement.scrollWidth <= innerWidth + 1"), r
        await page.evaluate("RWLearn.startTour('backup',{from:0})"); await page.wait_for_timeout(700)
        box = await page.locator(".learn-card").bounding_box()
        assert box["x"] >= 0 and box["x"] + box["width"] <= 321 and box["y"] >= 0 and box["y"] + box["height"] <= 641, box
        assert errors == [], errors
        await browser.close()
    print("learning_center_accept: PASS")

asyncio.run(main())
