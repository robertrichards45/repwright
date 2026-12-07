"""Chromium acceptance for preloaded recurring Coach audio (RW-VOICE.17). Voice requests are stubbed; synthetic data."""
import asyncio, json, os
from collections import Counter
from playwright.async_api import async_playwright
BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
CHROMIUM = os.environ.get("REPWRIGHT_CHROMIUM")
SET_Q = "How did that set feel? Too easy, about right, too hard, or say skip."

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=CHROMIUM)
        ctx = await browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
        texts = []; lookups = []
        async def route(r):
            url = r.request.url
            if not url.startswith(BASE + "/"): return await r.abort()
            if url.endswith("/api/health"):
                return await r.fulfill(json={"ok":True,"ai":True,"passcode":True,"model":"fixture","provider":"openai","reports":False,"guidedCueLookup":True})
            if url.endswith("/api/guided-voice"):
                body=json.loads(r.request.post_data)
                if body.get("cacheOnly"):
                    lookups.append(body["text"])
                    if body["text"]!=SET_Q: return await r.fulfill(status=404,json={"error":"No cached cue."})
                else: texts.append(body["text"])
                return await r.fulfill(status=200, body=b"ID3fixture", headers={"content-type":"audio/mpeg"})
            await r.continue_()
        await ctx.route("**/*", route)
        page = await ctx.new_page(); page.set_default_timeout(8000)
        errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
        await page.goto(BASE)
        await page.evaluate("""async () => { const S = window.__rw.state.S;
          Object.assign(S.settings, {aiPass:'fixture', aiConsent:true, aiConsentProvider:'openai', guideSpoken:true, guideEffort:true, readinessCheckIn:false});
          await window.RWDB.put('kv','state',S); }""")
        await page.reload(); await page.wait_for_timeout(500)
        await page.get_by_role("button", name="Start blank workout", exact=True).click()
        await page.get_by_role("button", name="Add exercise", exact=True).click()
        await page.locator("#pickSafe").uncheck()
        await page.locator("#pickQ").fill("Barbell bench press")
        await page.locator('#pickList [data-pick="barbell-bench-press"]').first.click()
        await page.wait_for_timeout(300)
        if not await page.evaluate("() => !!document.querySelector('#guidedStatus')"):
            await page.get_by_role("button", name="Guided Coach", exact=True).click()
            if await page.locator("#guideSpoken").count(): await page.locator("#guideSpoken").check()
            if await page.locator("#guideStart").count(): await page.locator("#guideStart").click()
        await page.wait_for_timeout(6000)   # preload starts a few seconds after the first cue
        lines = await page.evaluate("() => RWGuided.recurringCues")
        counts = Counter(lookups + texts)
        missing = [l for l in lines if counts[l] != 1]
        assert not missing, (missing, texts)

        asked = []
        # Completing two sets asks "How did that set feel?" twice; its audio comes from memory, not a new request.
        for si in (0, 1):
            await page.locator(f'input[data-ei="0"][data-si="{si}"][data-in="w"]').fill("135")
            await page.locator(f'input[data-ei="0"][data-si="{si}"][data-in="r"]').fill("8")
            await page.locator(f'[data-act=doneSet][data-ei="0"][data-si="{si}"]').click()
            await page.wait_for_timeout(1200)
            asked.append(await page.evaluate("() => document.querySelector('#guidedStatus')?.textContent || window.__rwGuideStatus || ''"))
            skip = page.get_by_role("button", name="Skip", exact=True)
            if await skip.count(): await skip.first.click()
        status = await page.evaluate("() => document.querySelector('#guidedStatus')?.textContent || ''")
        assert Counter(texts)[SET_Q] == 0, (Counter(texts)[SET_Q], status)
        assert asked == [SET_Q, SET_Q], asked   # the question was really asked after each set
        # Personal lines (exercise names, loads) are never part of the preload list.
        assert not any("Barbell" in l or "135" in l for l in lines)
        assert not errors, errors
        await browser.close()
    print("PASS Chromium 390px: generic Coach prefetch uses cache-only requests; cold clips add no generation and warm cues replay locally")

asyncio.run(main())
