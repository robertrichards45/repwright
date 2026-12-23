"""A connection change never wipes what the person is typing (2026-12-22).

The startup health check (and every offline/online flip on gym Wi-Fi) called render(), which rebuilt the
screen. On Train for an event, choices made in the first second vanished and Save found an empty form.
Now an edited screen keeps its form; an untouched screen still re-renders so it shows the new connection state.
"""
import asyncio, os
from playwright.async_api import async_playwright, expect

BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
CHROMIUM = os.environ.get("REPWRIGHT_CHROMIUM")


async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=CHROMIUM)
        ctx = await browser.new_context(viewport={"width": 390, "height": 844}, service_workers="block")
        page = await ctx.new_page()
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        await page.goto(BASE + "/#event")
        await page.wait_for_function("()=>!!window.__rw?.state.S")
        await expect(page.locator("#eventForm")).to_be_visible()

        # Untouched screen: a connection change re-renders (the form element is replaced).
        await page.evaluate("()=>{window.__form=document.getElementById('eventForm');}")
        assert await page.evaluate("()=>viewHasUnsavedInput()") is False, "a fresh screen is not an edit"
        await page.evaluate("()=>redrawAfterConnectionChange()")
        assert await page.evaluate("()=>document.getElementById('eventForm')!==window.__form"), "untouched screen re-renders"

        # Edited screen: the same form element and every choice survive offline, online and a health check.
        await page.select_option("#evType", "half-marathon")
        await page.fill("#evDate", "2027-03-14")
        await page.evaluate("()=>{window.__form=document.getElementById('eventForm');}")
        await page.evaluate("()=>{dispatchEvent(new Event('offline'));}")
        await page.evaluate("()=>{dispatchEvent(new Event('online'));}")
        await page.evaluate("()=>redrawAfterConnectionChange()")
        assert await page.evaluate("()=>document.getElementById('eventForm')===window.__form"), "edited form was rebuilt"
        assert await page.input_value("#evType") == "half-marathon"
        assert await page.input_value("#evDate") == "2027-03-14"

        # Saving still works and shows the event, so nothing is left stuck.
        await page.locator("#eventForm button.btn.pri").click()
        await expect(page.locator("[aria-label='Event countdown'] h2")).to_have_text("Half marathon")
        assert not errors, errors
        await browser.close()
    print("PASS connection changes keep an edited form; untouched screens still refresh")


asyncio.run(main())
