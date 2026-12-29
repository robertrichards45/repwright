"""Chromium acceptance for one coach identity everywhere (RW-P50.04). Synthetic data."""
import asyncio, os
from playwright.async_api import async_playwright
BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
CHROMIUM = os.environ.get("REPWRIGHT_CHROMIUM")

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=CHROMIUM)
        ctx = await browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
        await ctx.route("**/*", lambda r: r.continue_() if r.request.url.startswith(BASE + "/") else r.abort())
        page = await ctx.new_page(); page.set_default_timeout(8000)
        errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
        await page.goto(BASE); await page.wait_for_timeout(500)

        # The AI prompt carries the user's chosen coach name; default stays "BeyondRep Coach".
        assert "You are BeyondRep Coach" in await page.evaluate("() => coachSystem()")
        await page.goto(BASE + "/#settings/all"); await page.wait_for_timeout(300)
        await page.locator("#coachNameSetting").fill("Marcus"); await page.locator("#coachNameSetting").dispatch_event("change")
        prompt = await page.evaluate("() => coachSystem()")
        assert prompt.startswith("You are Marcus, the user's BeyondRep coach"), prompt[:120]
        await page.reload(); await page.wait_for_timeout(500)
        assert (await page.evaluate("() => coachSystem()")).startswith("You are Marcus"), "name lost after reload"

        # Guided, live and cached clips resolve the same AI voice for every personality on "auto".
        same = await page.evaluate("""() => RWPersonalities.ids.map(id => [id,
          RWGuided.preferredVoice({voiceStyle:id, voiceEngine:'auto'}), RWPersonalities.get(id).autoVoice, RWGuided.styleVoices[id]])""")
        bad = [r for r in same if not (r[1] == r[2] == r[3])]
        assert not bad, bad
        assert await page.evaluate("() => RWGuided.personalities === RWPersonalities")

        # Phone-voice fallback: same rate and voice whichever screen speaks.
        cue = await page.evaluate("""() => { const a = RWPersonalities.deviceCue('Next set', 'calm', 'high', window), b = RWPersonalities.deviceCue('Rest', 'calm', 'high', window);
          return [a.rate, b.rate, a.voice?.name ?? null, b.voice?.name ?? null, RWPersonalities.deviceRateFor('calm','high')]; }""")
        assert cue[0] == cue[1] and abs(cue[0] - cue[4]) < 1e-6 and cue[2] == cue[3], cue
        assert not errors, errors
        await browser.close()
    print("PASS Chromium 390px: coach name in AI prompt (persists), same AI voice for guided/live/cached on auto, same phone-voice rate and voice everywhere")

asyncio.run(main())
