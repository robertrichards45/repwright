"""Opt-in foreground reminders, overnight windows and persisted snooze, without scheduling push."""
import asyncio, os
from datetime import datetime, timezone, timedelta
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
        await expect(card).to_contain_text("Ready to move? This is your workout window.")
        await card.get_by_role("button",name="Snooze 15 min").click()
        await expect(card).to_have_count(0)
        # Changing wording alone must not reset today's snooze or the release window.
        await page.goto(BASE+"/#settings")
        tone=config.get_by_label("Reminder tone")
        await expect(tone).to_have_value("coach")
        await tone.select_option("gentle")
        await expect(config.locator("#workoutReminderTonePreview")).to_contain_text("Your workout window is open if you feel ready.")
        await config.get_by_role("button",name="Save workout reminders").click()
        await expect(page.locator(".toast")).to_contain_text("settings saved")
        await page.goto(BASE+"/#today")
        await expect(card).to_have_count(0)
        await page.clock.set_fixed_time(datetime(2026,12,8,0,6,tzinfo=timezone.utc))
        await page.reload()
        await expect(card).to_be_visible()
        await expect(card).to_contain_text("Your workout window is open if you feel ready.")
        await expect(card.get_by_role("button",name="Snooze 15 min")).to_have_count(0)
        await card.get_by_role("button",name="Skip this window").click()
        await expect(card).to_have_count(0)
        await page.reload()
        await expect(card).to_have_count(0)
        # A rotation changes this local card only, not the plan or any workout log.
        before=await page.evaluate("async()=>[await RWDB.all('programs'),await RWDB.get('kv','state')]")
        await page.goto(BASE+"/#settings")
        await config.locator("#workoutReminderMode").select_option("rotation")
        anchor=config.get_by_label("First day of the rotation")
        await expect(anchor).to_be_visible()
        await anchor.fill("2026-12-08")
        pattern=config.get_by_label("Rotation pattern")
        await pattern.fill("train, broken")
        await config.get_by_role("button",name="Save workout reminders").click()
        await expect(page.locator(".toast")).to_contain_text("using both train and rest")
        assert await page.evaluate("async()=>(await RWDB.get('kv','workoutReminders')).settings.mode")=="custom"
        await pattern.fill("Train, Rest, Train, Rest, Rest")
        await config.get_by_role("button",name="Save workout reminders").click()
        await expect(page.locator(".toast")).to_contain_text("settings saved")
        await page.reload()
        await expect(pattern).to_have_value("train, rest, train, rest, rest")
        await page.goto(BASE+"/#today")
        await expect(card).to_have_count(0) # 00:06 belongs to the earlier (pre-anchor) opening date.
        await page.clock.set_fixed_time(datetime(2026,12,8,22,15,tzinfo=timezone.utc))
        await page.reload()
        await expect(card).to_be_visible()
        await page.clock.set_fixed_time(datetime(2026,12,9,1,15,tzinfo=timezone.utc))
        await page.reload()
        await expect(card).to_be_visible()
        await page.clock.set_fixed_time(datetime(2026,12,9,22,15,tzinfo=timezone.utc))
        await page.reload()
        await expect(card).to_have_count(0)
        await page.goto(BASE+"/#settings")
        await config.get_by_label("Pause workout reminders through").fill("2026-12-10")
        await config.get_by_role("button",name="Save workout reminders").click()
        await expect(page.locator(".toast")).to_contain_text("settings saved")
        await page.goto(BASE+"/#today")
        for day,hour,visible in [(10,22,False),(11,1,False),(13,22,True)]:
            await page.clock.set_fixed_time(datetime(2026,12,day,hour,15,tzinfo=timezone.utc))
            await page.reload()
            if visible:
                await expect(card).to_be_visible()
            else:
                await expect(card).to_have_count(0)
        # A full 18-week cycle can be entered with compact blocks and reopens without truncation.
        await page.goto(BASE+"/#settings")
        await config.get_by_label("Pause workout reminders through").fill("")
        await pattern.fill("train x4, rest x121, train")
        await config.get_by_role("button",name="Save workout reminders").click()
        await expect(page.locator(".toast")).to_contain_text("settings saved")
        await page.reload()
        assert (await pattern.input_value()).split(", ").count("rest")==121
        await expect(config.get_by_text("126 days saved in this cycle.",exact=False)).to_be_visible()
        await page.goto(BASE+"/#today")
        origin=datetime(2026,12,8,22,15,tzinfo=timezone.utc)
        for offset,visible in [(4,False),(124,False),(125,True),(126,True)]:
            await page.clock.set_fixed_time(origin+timedelta(days=offset))
            await page.reload()
            if visible: await expect(card).to_be_visible()
            else: await expect(card).to_have_count(0)
        assert before==await page.evaluate("async()=>[await RWDB.all('programs'),await RWDB.get('kv','state')]")
        assert await page.evaluate("()=>RWDB.all('sessions')")==[]
        assert not errors, errors
        await b.close()
    print("PASS Chromium: optional foreground workout reminder, local overnight window, reload-safe snooze, skip, repeating rotations, and a temporary pause")


asyncio.run(main())
