"""Offline body measurement check-in settings and calendar cadence."""
import asyncio
import os
from datetime import datetime, timezone

from playwright.async_api import async_playwright, expect
from unfold import UNFOLD

BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")


async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx = await browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True, timezone_id="UTC")
        await ctx.add_init_script(UNFOLD)
        await ctx.route("**/*", lambda r: r.continue_() if r.request.url.startswith(BASE + "/") else r.abort())
        page = await ctx.new_page()
        errors = []
        page.on("pageerror", lambda err: errors.append(str(err)))

        async def set_day(day):
            await page.clock.set_fixed_time(datetime(2026, 12, day, 12, tzinfo=timezone.utc))

        await set_day(7)
        await page.goto(BASE + "/#body")
        await page.evaluate("()=>navigator.serviceWorker.ready")
        await page.reload()
        await ctx.set_offline(True)
        await page.reload()
        settings = page.get_by_role("region", name="Measurement check-in settings")
        due = page.get_by_role("region", name="Measurement check-in due")
        save = settings.get_by_role("button", name="Save check-in settings")
        cadence = settings.locator("#bodyReminderCadence")
        await page.wait_for_function("()=>{const d=document.querySelector('.body-more');if(d)d.open=true;return !!d}"); await expect(cadence).to_have_value("0")
        await cadence.select_option("7")
        await save.click()
        await expect(settings).to_contain_text("Next check-in: 2026-12-14")
        await page.goto(BASE + "/#today")
        await expect(due).to_have_count(0)

        await set_day(14)
        await page.reload()
        await expect(due).to_be_visible()
        await page.evaluate("()=>{window.originalReminderWrite=RWDB.compareAndPutBodyReminder;RWDB.compareAndPutBodyReminder=async()=>false}")
        await due.get_by_role("button", name="Skip this check-in").click()
        await expect(page.locator(".toast")).to_contain_text("changed in another tab")
        await expect(due).to_be_visible()
        await page.evaluate("()=>RWDB.compareAndPutBodyReminder=window.originalReminderWrite")
        await due.get_by_role("button", name="Skip this check-in").click()
        await expect(due).to_have_count(0)
        assert not (await page.evaluate("async()=>(await RWDB.get('kv','state'))?.body") or [])

        await set_day(21)
        await page.reload()
        await expect(due).to_be_visible()
        await due.get_by_role("link", name="Open measurements").click()
        await page.locator("#b_waist").fill("41")
        await page.get_by_role("button", name="Save measurements").click()
        await expect(page.locator(".toast")).to_contain_text("Measurements saved")
        await expect(settings).to_contain_text("Next check-in: 2026-12-28")
        await page.goto(BASE + "/#today")
        await expect(due).to_have_count(0)

        await page.goto(BASE + "/#body")
        await cadence.select_option("0")
        await save.click()
        await expect(page.locator(".toast")).to_contain_text("check-ins are off")
        await page.wait_for_function("()=>{const d=document.querySelector('.body-more');if(d)d.open=true;return !!d}"); await expect(cadence).to_have_value("0")
        await set_day(28)
        await page.goto(BASE + "/#today")
        await expect(due).to_have_count(0)
        assert not errors, errors
        await browser.close()

    print("PASS Chromium: offline optional measurement check-ins, conflict refusal, skip, logged measurement, and turning off")


asyncio.run(main())
