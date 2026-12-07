"""Chromium acceptance: false activations (RW-08.03) and everyday phrasings (RW-06.01/.03, RW-09.03) in the
Guided Coach. A stray wake word or filler sends no AI request and changes nothing; a real question does reach
the AI (control); "did 8 at 135" proposes the set, and the spoken acknowledgment comes only after the save;
"undo that" removes it; "be quiet" pauses coaching. Synthetic data; AI is mocked and every request recorded."""
import asyncio, os, json
from playwright.async_api import async_playwright
BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
CHROMIUM = os.environ.get("REPWRIGHT_CHROMIUM")
CONSENT = """async () => { const st = (await RWDB.get('kv','state')) || JSON.parse(JSON.stringify(window.__rw.state.S));
  st.settings.aiConsent = true; st.settings.aiConsentProvider = 'openai'; st.settings.aiPass = 'pw'; await RWDB.put('kv','state', st); }"""

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=CHROMIUM)
        ctx = await browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
        await ctx.add_init_script("""window.__listen = []; window.RW_NATIVE = {guidedCoach:true};
          window.ReactNativeWebView = {postMessage(m) { window.__listen.push(JSON.parse(m)); }};""")
        ai = []
        async def handle(route):
            u = route.request.url
            if u.endswith("/api/ai"):
                ai.append(json.loads(route.request.post_data or "{}"))
                return await route.fulfill(status=200, content_type="application/json", body='{"text":"Rest about two minutes."}')
            if u.endswith("/api/health"):
                return await route.fulfill(status=200, content_type="application/json", body='{"ok":true,"ai":true,"provider":"openai","passcode":true}')
            return await route.continue_() if u.startswith(BASE + "/") else await route.abort()
        await ctx.route("**/*", handle)
        page = await ctx.new_page(); page.set_default_timeout(8000)
        errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
        await page.goto(BASE); await page.wait_for_timeout(300)
        await page.evaluate(CONSENT); await page.reload(); await page.wait_for_timeout(500)
        await page.get_by_role("button", name="Start blank workout", exact=True).click()
        await page.get_by_role("button", name="Add exercise", exact=True).click()
        await page.locator("#pickSafe").uncheck(); await page.locator("#pickQ").fill("Barbell bench press")
        await page.locator('#pickList [data-pick="barbell-bench-press"]').first.click(); await page.wait_for_timeout(300)
        await page.get_by_role("button", name="Guided Coach", exact=True).click()
        if await page.locator("#guideStart").count(): await page.locator("#guideStart").click()
        if await page.locator("#liveCoachText").count() == 0:
            await page.get_by_role("button", name="Talk to Coach").first.click()
        panel = page.locator("#sheet")
        async def say(words, wait=400):
            await page.locator("#liveCoachText").fill(words)
            await page.locator("#liveCoachSend").click()
            await page.wait_for_timeout(wait)
        active = lambda: page.evaluate("async () => JSON.stringify((await RWDB.get('kv','active')).exercises)")

        voice_calls = lambda: page.evaluate("() => performance.getEntriesByType('resource').filter(e => /\\/api\\/(voice|guided-voice)/.test(e.name)).length")
        before_text, before_active, before_voice = await panel.inner_text(), await active(), await voice_calls()
        for noise in ["um", "hey coach", "Hey coach.", "hmm", "coach"]:
            await say(noise)
        assert ai == [], f"false activation reached the AI: {ai}"
        assert "didn’t catch a question" in await panel.inner_text()
        assert await voice_calls() == before_voice, "filler triggered a cloud voice request"
        assert await active() == before_active, "false activation changed the workout"
        for phrase in ["Training questions", "Confirm or cancel"]:
            assert (await panel.inner_text()).count(phrase) == before_text.count(phrase), f"false activation produced a reply: {phrase}"

        # Control: a real question does reach the AI, so the empty list above means something.
        await say("how long should I rest between bench sets", 900)
        assert len(ai) == 1, ai
        # A bare "no" with nothing waiting for confirmation is a reply to the coach, so it reaches the AI.
        await say("no", 900)
        assert len(ai) == 2, ai

        # "did 8 at 135" proposes the set; nothing is saved until confirmed; the acknowledgment follows the save.
        await say("did 8 at 135")
        assert "Confirm or cancel" in await panel.inner_text()
        s0 = lambda: page.evaluate("async () => (await RWDB.get('kv','active')).exercises[0].sets[0]")
        assert not (await s0()).get("done"), "set saved before confirmation"
        await say("yeah", 600)   # natural follow-up, no button (RW-06.02)
        z = await s0()
        assert z.get("done") and z.get("w") == "135" and z.get("r") == "8", z
        # "undo that" asks first, then removes the logged set.
        await say("undo that", 500)
        assert "Unmark your last logged set" in await panel.inner_text(); assert (await s0()).get("done"), "undo applied before confirm"
        await say("confirm", 500)
        assert not (await s0()).get("done"), ("undo that did not undo the set", (await panel.inner_text())[-500:], await s0())
        after_undo = await active()
        # "be quiet" pauses coaching.
        await say("be quiet")
        assert await page.evaluate("async () => (await RWDB.get('kv','state')).settings.guideQuiet") is True
        # RW-09.03 silence: the wake opens one listen; an empty result says so, sends nothing, changes nothing.
        async def heard(text):
            lid = await page.evaluate("() => { window.dispatchEvent(new Event('rw-guided-wake')); const l = window.__listen.filter(m => m.type === 'guidedListen').at(-1); return l && l.id; }")
            assert lid, "wake did not open the listener"
            await page.evaluate("([id, text]) => window.dispatchEvent(new CustomEvent('rw-guided-result', {detail:{id, text}}))", [lid, text])
            await page.wait_for_timeout(400)
        await page.keyboard.press("Escape"); await page.wait_for_timeout(300)   # wake listening is off while the Coach panel is open
        assert await page.locator("#liveCoachText").count() == 0
        await heard("")
        guided = lambda: page.evaluate("() => document.querySelector('#guidedStatus')?.textContent || ''")
        assert "didn’t hear anything" in await guided(), await guided()
        await heard("um")
        assert len(ai) == 2 and await active() == after_undo
        # RW-08.01 self-echo: the coach's own recent line coming back through the mic is dropped, while a real
        # reply that shares some words still works; the same result twice within two seconds is dropped too.
        own = await guided()   # the coach's latest line, as the mic would hear it
        assert len(own.split()) >= 3, own
        await heard(own)
        assert "my own voice" in await guided(), await guided()
        assert len(ai) == 2 and await active() == after_undo
        await heard("did 8 at 135")
        assert "Confirm or cancel" in await guided(), await guided()
        await heard("did 8 at 135")
        assert "my own voice" in await guided(), "a duplicate result within two seconds was not dropped"
        await heard("cancel")
        assert (await page.evaluate("async () => (await RWDB.get('kv','active')).exercises[0].sets[0].done")) in (False, None)

        # Spoken "stop listening" mutes the mic, and a later wake opens nothing.
        await heard("stop listening")
        assert await page.evaluate("async () => (await RWDB.get('kv','state')).settings.coachMicMuted") is True
        n = await page.evaluate("() => window.__listen.filter(m => m.type === 'guidedListen').length")
        await page.evaluate("() => window.dispatchEvent(new Event('rw-guided-wake'))"); await page.wait_for_timeout(200)
        assert await page.evaluate("() => window.__listen.filter(m => m.type === 'guidedListen').length") == n, "wake reopened a muted mic"
        assert len(ai) == 2, f"commands made AI calls: {len(ai)}"
        assert not errors, errors
        await browser.close()
    print("PASS Chromium: 'um', 'hey coach', 'hmm' and 'coach' send no AI request and change nothing; a real question and a bare 'no' with nothing pending reach the AI; 'yeah' confirms a pending set; 'did 8 at 135' proposes and saves only after confirm; 'undo that' removes it; 'be quiet' pauses coaching; silence says it heard nothing and sends nothing; the coach's own line coming back is dropped while a real 'did 8 at 135' still works, and a duplicate result within 2 s is dropped; spoken 'stop listening' mutes and a later wake opens no mic; no command made an AI call")

asyncio.run(main())
