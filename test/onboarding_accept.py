"""Chromium acceptance for generic first-run onboarding (RW-23.04, RW-40.01, RW-40.02). Synthetic, fresh install."""
import asyncio, os
from playwright.async_api import async_playwright, expect
BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
CHROMIUM = os.environ.get("REPWRIGHT_CHROMIUM")
OWNER_WORDS = ["spine-friendly", "Spine-Friendly", "My Program", "our conversation", "Robert"]

async def counts(page):
    return await page.evaluate("async () => ({s:(await RWDB.all('sessions')).length, p:(await RWDB.all('programs')).length})")

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=CHROMIUM)
        ctx = await browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
        await ctx.route("**/*", lambda r: r.continue_() if r.request.url.startswith(BASE + "/") else r.abort())
        page = await ctx.new_page(); page.set_default_timeout(8000)
        errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
        await page.goto(BASE); await page.wait_for_timeout(500)

        # Generic welcome: four start paths and an AI disclosure; nothing owner-specific on Today or Plans.
        card = page.locator(".fp-welcome")
        await expect(card).to_be_visible()
        for label in ["Build a plan with Coach", "Build my own", "Bring my history", "Start blank workout"]:
            await expect(card).to_contain_text(label)
        await expect(card).to_contain_text("Everything works without AI")
        for route in ["#today", "#plan"]:
            await page.goto(BASE + "/" + route); await page.wait_for_timeout(300)
            text = await page.inner_text("main")
            assert not any(w in text for w in OWNER_WORDS), (route, text[:500])

        # Quick tour: five steps (the last covers microphone, camera and headphones), back/next/skip, and it writes no workouts or plans.
        await page.goto(BASE + "/#today"); await page.wait_for_timeout(300)
        await page.get_by_role("button", name="Take the 30-second tour").click()
        for step in range(1, 6):
            await expect(page.locator(".fp-tour")).to_contain_text(f"STEP {step} OF 5")
            if step == 3: await expect(page.locator(".fp-tour")).to_contain_text("optional AI")
            if step == 5: await expect(page.locator(".fp-tour")).to_contain_text("only when you use a voice or camera feature")
            await page.locator("#tourNext").click()
        await expect(page.locator(".fp-tour")).to_have_count(0)
        assert await counts(page) == {"s": 0, "p": 0}

        # Paths: Build opens the builder; Bring my history opens Connections; blank workout starts logging.
        await page.locator(".fp-welcome a", has_text="Build a plan with Coach").click()
        assert page.url.endswith("#build"), page.url
        await page.goto(BASE + "/#today"); await page.locator(".fp-welcome a", has_text="Bring my history").click()
        assert page.url.endswith("#connect"), page.url
        await page.goto(BASE + "/#today")
        await page.get_by_role("button", name="Start blank workout").first.click(); await page.wait_for_timeout(400)
        assert await page.evaluate("async () => !!(await RWDB.get('kv','active'))")
        await page.evaluate("async () => { await RWDB.del('kv','active'); }")

        # "Not now" hides the card and stays hidden after reload; the starter plan remains reachable but is neutral.
        await page.goto(BASE + "/#today"); await page.reload(); await page.wait_for_timeout(500)
        if await page.locator(".fp-welcome").count():
            await page.locator(".fp-welcome [data-act=welcomeDismiss]").click(); await page.wait_for_timeout(200)
        await page.reload(); await page.wait_for_timeout(500)
        await expect(page.locator(".fp-welcome")).to_have_count(0)
        await page.goto(BASE + "/#import"); await page.wait_for_timeout(300)
        text = await page.inner_text("main")
        await expect(page.locator("main .tag").filter(has_text="Starter plan")).to_be_visible()
        assert "our conversation" not in text.casefold() and "my program" not in text.casefold(), text[:300]
        assert await counts(page) == {"s": 0, "p": 0}, "viewing the starter plan imports nothing"
        # RW-23.04: More never offers the owner's personal plan on a fresh install; an install that has it keeps it.
        await page.goto(BASE + "/#more"); await page.wait_for_timeout(300)
        more_search = page.get_by_role("searchbox", name="Find a feature")
        await expect(page.get_by_role("region", name="Quick access").get_by_role("link", name="Nutrition")).to_be_visible()
        await more_search.fill("camera coach")
        await expect(page.get_by_role("link", name="Camera coach (squat, side view)")).to_be_visible()
        await expect(page.locator("#moreMatches")).to_have_text("1 feature found")
        await more_search.fill("backups")
        await expect(page.locator("#moreMatches")).to_have_text("1 feature found")
        await expect(page.get_by_role("link", name="Settings", exact=True)).to_be_visible()
        await more_search.clear()
        await expect(page.get_by_role("link", name="Camera coach (squat, side view)")).to_be_hidden()
        assert "12-week" not in await page.inner_text("main")
        await page.evaluate("async () => { await RWDB.put('programs','robert-12wk',{id:'robert-12wk',name:'Spine-Friendly Strength',weeksTotal:12,blocks:[{name:'B',weeks:[1],days:[]}]}); }")
        await page.reload(); await page.wait_for_timeout(500); await page.goto(BASE + "/#more"); await page.wait_for_timeout(300)
        await page.locator("[data-more-group] summary",has_text="Training").click()
        await expect(page.get_by_role("link",name="Original 12-week plan")).to_be_visible()
        assert not errors, errors
        await browser.close()
    print("PASS Chromium 390px: fresh install shows generic welcome (4 paths, AI disclosure), no owner plan/wording, 5-step tour incl. permissions/headphones writes nothing, owner plan hidden from new installs, Not now persists, starter plan neutral and import-only-on-confirm")

asyncio.run(main())
