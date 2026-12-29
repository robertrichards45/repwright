"""Chromium acceptance: a muted Coach microphone cannot be reopened from any screen (RW-10.03); timers keep
working while muted (RW-10.04). Records every microphone request. Synthetic data."""
import asyncio, os, json
from playwright.async_api import async_playwright, expect
BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
CHROMIUM = os.environ.get("REPWRIGHT_CHROMIUM")
STUBS = """window.__mic = [];
window.RW_NATIVE = {guidedCoach:true};
window.ReactNativeWebView = {postMessage(m) { const x = JSON.parse(m); if (x.type === 'guidedListen') window.__mic.push('native:' + x.id); }};
class Rec { start() { window.__mic.push('speech-recognition'); } stop() {} abort() {} }
window.SpeechRecognition = window.webkitSpeechRecognition = Rec;
const gum = navigator.mediaDevices?.getUserMedia?.bind(navigator.mediaDevices);
if (navigator.mediaDevices) navigator.mediaDevices.getUserMedia = c => { if (c?.audio) window.__mic.push('getUserMedia-audio'); return gum ? gum(c) : Promise.reject(new Error('none')); };"""

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=CHROMIUM)
        ctx = await browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
        await ctx.route("**/*", lambda r: r.continue_() if r.request.url.startswith(BASE + "/") else r.abort())
        await ctx.add_init_script(STUBS)
        page = await ctx.new_page(); page.set_default_timeout(8000)
        errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
        await page.goto(BASE + "/#settings/all"); await page.wait_for_timeout(500)
        mute = page.locator("#coachMicMuted")
        await mute.check(); await page.wait_for_timeout(300)
        await page.reload(); await page.wait_for_timeout(500)
        assert await page.evaluate("async () => (await RWDB.get('kv','state')).settings.coachMicMuted") is True

        # Try every place that can listen.
        await page.goto(BASE + "/#today"); await page.wait_for_timeout(300)
        await page.get_by_role("button", name="Start blank workout", exact=True).click()
        await page.get_by_role("button", name="Add exercise", exact=True).click()
        await page.locator("#pickSafe").uncheck(); await page.locator("#pickQ").fill("Barbell bench press")
        await page.locator('#pickList [data-pick="barbell-bench-press"]').first.click(); await page.wait_for_timeout(300)
        # Voice set logging sheet: Listen is disabled and explains why.
        await page.locator("details", has=page.locator("[data-premium=voiceCoach]")).first.evaluate("d => d.open = true")
        await page.locator("[data-premium=voiceCoach]").first.click(); await page.wait_for_timeout(300)
        assert await page.locator("#rwVoiceListen").is_disabled()
        assert "muted" in await page.locator("#rwVoiceStatus").inner_text()
        await page.locator("#rwVoiceListen").evaluate("b => { b.disabled = false; b.click(); }")   # even a forced tap
        await page.wait_for_timeout(200)
        await page.evaluate("() => document.getElementById('sheet')?.remove()")
        # Live Coach: blocked with a clear message.
        await page.goto(BASE + "/#coach"); await page.wait_for_timeout(300)
        await page.locator("[data-act=liveCoach]").first.click(); await page.wait_for_timeout(400)
        assert "muted" in (await page.locator("#sheet").inner_text()).lower()
        start = page.locator("#liveCoachStart")
        if await start.count() and await start.is_enabled(): await start.click(); await page.wait_for_timeout(300)
        await page.evaluate("() => document.getElementById('sheet')?.remove()")
        # Body quick entry and the Help mic check.
        for route, act in [("body", "listenQuickBody"), ("help", "deviceMicCheck")]:
            await page.goto(BASE + "/#" + route); await page.wait_for_timeout(300)
            b = page.locator(f"[data-act={act}]")
            if await b.count(): await b.first.evaluate("b => { b.disabled = false; b.click(); }"); await page.wait_for_timeout(200)
        assert await page.evaluate("() => window.__mic") == [], await page.evaluate("() => window.__mic")

        # RW-10.04: the rest timer still runs and finishes while the mic is muted.
        await page.goto(BASE + "/#train"); await page.wait_for_timeout(300)
        await page.locator('input[data-ei="0"][data-si="0"][data-in="w"]').fill("135")
        await page.locator('input[data-ei="0"][data-si="0"][data-in="r"]').fill("8")
        await page.locator('[data-act=doneSet][data-ei="0"][data-si="0"]').click(); await page.wait_for_timeout(300)
        assert await page.evaluate("() => window.__rw.restEnd() > Date.now()"), "rest timer did not start while muted"
        assert await page.evaluate("() => window.__mic") == []
        assert not errors, errors
        await browser.close()
    print("PASS Chromium: with the Coach mic muted (persisted), voice set logging, Live Coach, body quick entry and the Help mic check open no microphone, even on a forced tap; the rest timer still runs")

asyncio.run(main())
