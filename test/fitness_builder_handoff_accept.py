"""Reviewed fitness setup preloads an editable builder draft only after acceptance."""
import asyncio
import os
from datetime import datetime, timezone

from playwright.async_api import async_playwright, expect

BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")


async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx = await browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True, timezone_id="UTC")
        requests = []
        async def route(r):
            requests.append(r.request.url)
            if r.request.url.startswith(BASE + "/"):
                await r.continue_()
            else:
                await r.abort()
        await ctx.route("**/*", route)
        page = await ctx.new_page()
        errors = []
        page.on("pageerror", lambda err: errors.append(str(err)))
        await page.clock.set_fixed_time(datetime(2026, 12, 7, 12, tzinfo=timezone.utc))
        await page.goto(BASE + "/#fitnesstests")
        await page.evaluate("()=>navigator.serviceWorker.ready")
        await page.reload()
        await ctx.set_offline(True)
        await page.reload()
        g = page.get_by_role("region", name="Fitness test preparation")
        await g.get_by_role("button", name="Create custom test").click()
        await g.locator("#ftName").fill("Practice assessment")
        await g.locator('[data-ft-key="label"]').fill("Push-up")
        await g.locator('[data-ft-key="protocol"]').fill("One minute")
        await g.locator('[data-ft-key="minimum"]').fill("25")
        await g.locator("#ftConfirmRules").check()
        await g.get_by_role("button", name="Save confirmed rules").click()
        await g.get_by_role("button", name="Open", exact=True).click()
        await g.locator("#ftTargetDate").fill("2026-12-31")
        await g.get_by_role("button", name="Review a training setup").click()
        form = g.get_by_role("region", name="Fitness training setup")
        await form.locator("#ftIntakeAge").fill("35")
        await form.locator("#ftIntakeSafety").select_option("no-reported-restrictions")
        await form.locator("#ftIntakeExperience").select_option("beginner")
        await form.locator("#ftIntakeDays").fill("7")
        await form.locator("#ftIntakeMinutes").fill("38")
        await form.locator('[data-intake-equipment="db"]').check()
        await form.locator('[data-intake-equipment="pool"]').check()
        await form.get_by_role("button", name="Review setup").click()
        timeline = form.get_by_role("region", name="Preparation timeline")
        await expect(timeline).to_contain_text("24 days until the selected date")
        await expect(timeline).to_contain_text("Baseline review")
        await expect(timeline).to_contain_text("Practice review")
        await expect(timeline).to_contain_text("Push-up: No comparable result")
        assert await page.evaluate("()=>RWDB.all('programs')") == []
        await form.get_by_role("button", name="Take setup to program builder").click()
        banner = page.get_by_role("region", name="Fitness test setup import")
        await expect(banner).to_contain_text("6 sessions per week, 35 minutes per session")
        await expect(banner).to_contain_text("Not copied to the equipment list: pool")
        await expect(page.locator("#rwBuildOutcome")).not_to_have_value("Prepare for Practice assessment")
        await banner.get_by_role("button", name="Use reviewed setup").click()
        await expect(banner).to_have_count(0)
        await expect(page.locator("#rwBuildOutcome")).to_have_value("Prepare for Practice assessment")
        await expect(page.locator("#rwBuildDays")).to_have_value("6")
        await expect(page.locator("#rwBuildMinutes")).to_have_value("35")
        await expect(page.locator("#rwBuildEvent")).to_have_value("2026-12-31")
        await expect(page.locator('[data-rw-gear="db"],[data-rw-gear][value="db"]').first).to_be_checked()
        assert await page.evaluate("()=>RWDB.all('programs')") == []
        assert not any("/api/ai" in url for url in requests)
        assert not errors, errors
        await browser.close()
    print("PASS Chromium: offline fitness setup handoff, explicit preview, editable inputs and no saved plan or AI request")


asyncio.run(main())
