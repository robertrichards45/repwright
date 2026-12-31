"""Chromium acceptance (RW-05.02/.03): hands-free flow with the Coach panel open. A spoken question, then a
set logged by voice ('did 8 at 135' + 'yeah'), rest starts on its own, and when rest ends the next-set cue
appears in the open panel without closing it. A follow-up question afterwards still carries the earlier
conversation. Synthetic data; AI mocked; 5-second rest."""
import asyncio, os, json
from playwright.async_api import async_playwright
BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
CHROMIUM = os.environ.get("REPWRIGHT_CHROMIUM")
SEED = """async () => { const st = (await RWDB.get('kv','state')) || JSON.parse(JSON.stringify(window.__rw.state.S));
  st.settings.aiConsent = true; st.settings.aiConsentProvider = 'openai'; st.settings.aiPass = 'pw'; st.settings.restDefault = 5;
  await RWDB.put('kv','state', st); }"""

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=CHROMIUM)
        ctx = await browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
        ai = []
        async def handle(route):
            u = route.request.url
            if u.endswith("/api/ai"):
                ai.append(route.request.post_data or "")
                return await route.fulfill(status=200, content_type="application/json", body='{"text":"Keep your shoulder blades pinned."}')
            if u.endswith("/api/health"):
                return await route.fulfill(status=200, content_type="application/json", body='{"ok":true,"ai":true,"provider":"openai","passcode":true}')
            return await route.continue_() if u.startswith(BASE + "/") else await route.abort()
        await ctx.route("**/*", handle)
        page = await ctx.new_page(); page.set_default_timeout(8000)
        errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
        await page.goto(BASE); await page.wait_for_timeout(300)
        await page.evaluate(SEED); await page.reload(); await page.wait_for_timeout(500)
        await page.get_by_role("button", name="Start blank workout", exact=True).click()
        await page.get_by_role("button", name="Add exercise", exact=True).click()
        await page.locator("#pickSafe").uncheck(); await page.locator("#pickQ").fill("Barbell bench press")
        await page.locator('#pickList [data-pick="barbell-bench-press"]').first.click(); await page.wait_for_timeout(300)
        await page.get_by_role("button",name="Add set",exact=True).click()
        await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
        if await page.locator("#guideStart").count(): await page.locator("#guideStart").click()
        if await page.locator("#liveCoachText").count() == 0:
            await page.get_by_role("button", name="Talk to Coach").first.click()
        status = page.locator("#liveCoachStatus")
        async def say(words, wait=500):
            await page.locator("#liveCoachText").fill(words)
            await page.locator("#liveCoachSend").click()
            await page.wait_for_timeout(wait)

        await say("what's the main bench cue for my shoulders", 900)
        assert len(ai) == 1
        await say("did 8 at 135")
        await say("yeah", 700)
        assert await page.evaluate("() => window.__rw.restEnd() > Date.now()"), "rest did not start after the voice-logged set"
        assert await page.locator("#liveCoachText").count() == 1, "panel closed"
        # Rest ends while the panel stays open: the next-set cue shows there.
        await page.wait_for_function("() => window.__rw.restEnd() === 0 || window.__rw.restEnd() < Date.now()", timeout=12000)
        await page.wait_for_timeout(1500)
        text = await status.inner_text()
        assert "Rest is over" in text and "bench" in text.lower(), text
        assert await page.locator("#liveCoachText").count() == 1, "panel closed at rest end"
        # A follow-up still carries the earlier conversation.
        await say("and what about my elbows", 900)
        assert len(ai) == 2 and "main bench cue for my shoulders" in ai[-1], ai[-1][:400]
        assert not errors, errors
        await browser.close()
    print("PASS Chromium: with the Coach panel open — a question, a voice-logged set confirmed with 'yeah', rest starting on its own, the next-set cue shown in the panel at rest end without closing it, and a follow-up that still carries the earlier conversation")

asyncio.run(main())
