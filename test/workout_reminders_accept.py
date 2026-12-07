"""Opt-in foreground reminders, overnight windows and persisted snooze, without scheduling push."""
import asyncio, os
from datetime import datetime, timezone
from playwright.async_api import async_playwright, expect

BASE=os.environ.get("REPWRIGHT_TEST_URL","http://127.0.0.1:3187").rstrip("/")


async def main():
    async with async_playwright() as pw:
        b=await pw.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx=await b.new_context(viewport={"width":390,"height":844},is_mobile=True,has_touch=True,timezone_id="UTC")
        await ctx.route("**/*",lambda r:r.continue_() if r.request.url.startswith(BASE+"/") else r.abort())
        page=await ctx.new_page()
        errors=[]
        page.on("pageerror",lambda e: errors.append(str(e)))
        await page.clock.set_fixed_time(datetime(2026,12,7,23,50,tzinfo=timezone.utc))
        await page.goto(BASE+"/#today")
        await page.evaluate("()=>navigator.serviceWorker.ready")
        await page.reload()
        await ctx.set_offline(True)
        await page.reload()
        card=page.get_by_role("region",name="Workout reminder",exact=True)
        await expect(card).to_have_count(0)
        await page.goto(BASE+"/#settings")
        config=page.get_by_role("region",name="Workout reminder settings")
        await config.locator("#workoutReminderEnabled").check()
        await config.locator("#workoutReminderMode").select_option("custom")
        await config.locator('[data-workout-reminder-day="1"]').check()
        await config.locator("#workoutReminderStart").fill("22:00")
        await config.locator("#workoutReminderEnd").fill("02:00")
        await config.locator("#workoutReminderSnooze").select_option("15")
        await config.locator("#workoutReminderMax").select_option("1")
        await config.get_by_role("button",name="Save workout reminders").click()
        await expect(page.locator(".toast")).to_contain_text("settings saved")
        await page.goto(BASE+"/#today")
        await expect(card).to_be_visible()
        await card.get_by_role("button",name="Snooze 15 min").click()
        await expect(card).to_have_count(0)
        await page.clock.set_fixed_time(datetime(2026,12,8,0,6,tzinfo=timezone.utc))
        await page.reload()
        await expect(card).to_be_visible()
        await expect(card.get_by_role("button",name="Snooze 15 min")).to_have_count(0)
        await card.get_by_role("button",name="Skip this window").click()
        await expect(card).to_have_count(0)
        await page.reload()
        await expect(card).to_have_count(0)
        assert await page.evaluate("()=>RWDB.all('sessions')")==[]
        assert not errors, errors
        await b.close()
    print("PASS Chromium: optional foreground workout reminder, local overnight window, reload-safe snooze, and skip")


asyncio.run(main())
