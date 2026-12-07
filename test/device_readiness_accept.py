"""Read-only microphone diagnostic and accurate platform capability labels."""
import asyncio
import os

from playwright.async_api import async_playwright, expect

BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")


async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        normal = await browser.new_context(viewport={"width": 390, "height": 844})
        await normal.route("**/*", lambda r:r.continue_() if r.request.url.startswith(BASE + "/") else r.abort())
        web = await normal.new_page()
        await web.goto(BASE + "/#help")
        await expect(web.get_by_role("region",name="Device voice check")).to_contain_text("This browser can type check-ins")
        assert not await web.get_by_role("button",name="Test microphone").count()
        await web.get_by_role("button",name="Play a short audio test").click()
        await expect(web.locator("#deviceToneStatus")).to_contain_text("Test tone finished")
        await web.goto(BASE + "/#connect")
        await expect(web.locator("main")).to_contain_text("Needs the native iPhone app")

        ctx = await browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
        requested = []
        async def route(r):
            requested.append(r.request.url)
            if r.request.url.startswith(BASE + "/"):
                await r.continue_()
            else:
                await r.abort()
        await ctx.route("**/*", route)
        await ctx.add_init_script("""window.RW_NATIVE={platform:'ios',guidedCoach:true,heartRateImport:true,version:'fixture'};
            window.bridge=[]; window.ReactNativeWebView={postMessage:m=>window.bridge.push(JSON.parse(m))};""")
        page = await ctx.new_page()
        errors = []
        page.on("pageerror", lambda err: errors.append(str(err)))
        await page.goto(BASE + "/#help")
        region=page.get_by_role("region",name="Device voice check")
        button=region.get_by_role("button",name="Test microphone")
        await expect(button).to_be_enabled()
        assert not await page.evaluate("()=>window.bridge.some(x=>x.type==='guidedListen')")
        await button.click()
        await expect(region.locator("#deviceMicStatus")).to_contain_text("Say “Coach check” once")
        assert await page.evaluate("()=>window.bridge.some(x=>x.type==='guidedListen')")
        await page.evaluate("""()=>{const m=window.bridge.findLast(x=>x.type==='guidedListen');
            dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id:m.id,text:'Coach check.'}}));}""")
        await expect(region.locator("#deviceMicStatus")).to_contain_text("Microphone check passed")
        await expect(button).to_be_enabled()
        assert await page.evaluate("()=>window.bridge.some(x=>x.type==='guidedStop')")
        assert await page.evaluate("()=>RWDB.all('sessions')")==[]
        assert not any("/api/ai" in url or "/api/guided-voice" in url for url in requested)
        await button.click()
        await page.goto(BASE + "/#connect")
        await expect(page.locator("main")).to_contain_text("Heart-rate import available")
        await expect(page.locator("main")).to_contain_text("does not write workouts to Apple Health")
        assert await page.evaluate("()=>window.bridge.filter(x=>x.type==='guidedStop').length")>=2
        assert not errors, errors
        await browser.close()
    print("PASS Chromium: native microphone fixture isolated from workout/AI, browser capability labels and cancellation")


asyncio.run(main())
