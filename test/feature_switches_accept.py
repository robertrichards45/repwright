"""Chromium acceptance (RW-P53.05): when the server switches experimental features off, the app says so plainly
and keeps working. Camera rep counting shows an 'off' message instead of loading; Live voice can't start and
explains why; the Guided Coach makes no cloud voice requests; manual logging still works. Health is mocked."""
import asyncio, os, json
from playwright.async_api import async_playwright, expect
BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
CHROMIUM = os.environ.get("REPWRIGHT_CHROMIUM")
HEALTH = {"ok":True, "ai":True, "provider":"openai", "passcode":True, "formCheck":True, "disabled":["camera", "cloud-voice", "live-voice"]}
SEED = """async () => { const st = (await RWDB.get('kv','state')) || JSON.parse(JSON.stringify(window.__rw.state.S));
  Object.assign(st.settings, {aiConsent:true, aiConsentProvider:'openai', aiPass:'pw', liveVoiceConsent:true}); await RWDB.put('kv','state', st); }"""

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=CHROMIUM)
        ctx = await browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
        voice, live = [], []
        async def handle(route):
            u = route.request.url
            if u.endswith("/api/health"): return await route.fulfill(status=200, content_type="application/json", body=json.dumps(HEALTH))
            if u.endswith("/api/guided-voice") or u.endswith("/api/voice"): voice.append(u); return await route.fulfill(status=503, body="{}")
            if u.endswith("/api/live-coach"): live.append(u); return await route.fulfill(status=503, body="{}")
            return await route.continue_() if u.startswith(BASE + "/") else await route.abort()
        await ctx.route("**/*", handle)
        page = await ctx.new_page(); page.set_default_timeout(8000)
        errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
        await page.goto(BASE); await page.wait_for_timeout(300)
        await page.evaluate(SEED); await page.reload(); await page.wait_for_timeout(600)
        await page.goto(BASE + "/#camera"); await page.wait_for_timeout(500)
        await expect(page.locator("main")).to_contain_text("Camera rep counting is turned off right now")
        await page.goto(BASE + "/#today"); await page.wait_for_timeout(300)
        await page.get_by_role("button", name="Start blank workout", exact=True).click()
        await page.get_by_role("button", name="Add exercise", exact=True).click()
        await page.locator("#pickSafe").uncheck(); await page.locator("#pickQ").fill("Barbell bench press")
        await page.locator('#pickList [data-pick="barbell-bench-press"]').first.click(); await page.wait_for_timeout(300)
        await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
        if await page.locator("#guideStart").count(): await page.locator("#guideStart").click()
        await page.wait_for_timeout(1200)
        if await page.locator("#liveCoachText").count() == 0:
            await page.get_by_role("button", name="Talk to Coach").first.click()
        await expect(page.locator("#sheet")).to_contain_text("Live voice is turned off right now")
        start = page.locator("#liveCoachStart")
        assert not await start.count() or await start.is_disabled() or not await start.is_visible()
        await page.keyboard.press("Escape"); await page.wait_for_timeout(300)
        await page.locator('input[data-ei="0"][data-si="0"][data-in="w"]').fill("135")
        await page.locator('input[data-ei="0"][data-si="0"][data-in="r"]').fill("8")
        await page.locator('[data-act=doneSet][data-ei="0"][data-si="0"]').click(); await page.wait_for_timeout(1500)
        assert await page.evaluate("async () => (await RWDB.get('kv','active')).exercises[0].sets[0].done") is True
        assert voice == [] and live == [], (voice, live)
        assert not errors, errors
        await browser.close()
    print("PASS Chromium 390px: with camera, cloud voice and live voice switched off, camera shows an 'off' message, live voice explains and can't start, the Guided Coach makes no cloud voice request, and manual logging works")

asyncio.run(main())
