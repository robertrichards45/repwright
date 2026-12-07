"""Chromium acceptance for Coach previews (RW-VOICE.21/22). Voice endpoints are stubbed; no provider is called."""
import asyncio, json, os
from playwright.async_api import async_playwright, expect
BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
CHROMIUM = os.environ.get("REPWRIGHT_CHROMIUM")

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=CHROMIUM)
        context = await browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
        bodies = []
        async def route(r):
            url = r.request.url
            if not url.startswith(BASE + "/"): return await r.abort()
            if url.endswith("/api/health"):
                return await r.fulfill(json={"ok":True,"ai":True,"passcode":True,"model":"fixture","provider":"openai","reports":False})
            if url.endswith("/api/voice") or url.endswith("/api/guided-voice"):
                bodies.append((url.rsplit("/",1)[1], json.loads(r.request.post_data)))
                return await r.fulfill(status=200, body=b"ID3fixture", headers={"content-type":"audio/mpeg"})
            await r.continue_()
        await context.route("**/*", route)
        page = await context.new_page(); page.set_default_timeout(8000)
        errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
        await page.goto(BASE)
        await page.evaluate("""async () => { const S = window.__rw.state.S; S.voiceStyle = 'drill'; S.voiceEngine = 'ash';
          Object.assign(S.settings, {aiPass:'fixture', aiConsent:true, aiConsentProvider:'openai', coachIntensity:'high'}); await window.RWDB.put('kv','state',S); }""")
        await page.goto(BASE + "/#settings/coach"); await page.reload()
        await page.locator("[data-act=previewCoachVoice]").first.click()
        await expect(page.locator("#liveCoachSample")).to_be_visible()
        await page.locator("#liveCoachPreview").click()
        await page.wait_for_function("() => true"); await page.wait_for_timeout(400)
        await page.select_option("#liveCoachSample", "rally"); await page.locator("#liveCoachPreview").click(); await page.wait_for_timeout(400)
        await page.select_option("#liveCoachSample", "pain"); await page.locator("#liveCoachPreview").click(); await page.wait_for_timeout(400)
        await page.locator("#liveCoachPreviewStop").click()
        await expect(page.locator("#liveCoachStatus")).to_have_text("Stopped.")
        assert [b[0] for b in bodies] == ["voice","guided-voice","guided-voice"], bodies
        for _, body in bodies:
            assert body["style"] == "drill" and body["voice"] == "ash" and body["intensity"] == "high", body
        assert bodies[1][1]["text"] == "Set up. Eyes forward. Begin.", bodies[1]
        assert "Don’t push through pain" in bodies[2][1]["text"]
        assert not errors, errors
        await browser.close()
    print("PASS Chromium 390px: Preview this Coach plays neutral, style and pain samples with the exact style/voice/intensity; Stop works")
asyncio.run(main())
