"""Chromium acceptance (RW-P47.05): 'Am I making progress?' shows how low-readiness days went when the lighter
version was used vs the plan kept — measured completion, next-workout completion and only user-reported effort —
and says when there isn't enough to compare. Nothing in the plan changes. Synthetic data."""
import asyncio, os, json
from playwright.async_api import async_playwright
BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
CHROMIUM = os.environ.get("REPWRIGHT_CHROMIUM")
def seed(n_eased, n_kept):
    return """async ([ne, nk]) => { const day = 864e5, now = Date.now(); let i = 0;
      const put = async (level, applied, done, effort) => { i++; const t = now - (40 - i) * day;
        await RWDB.put('sessions','c'+i,{id:'c'+i, name:'Workout', start:t, end:t+3600e3, setCount:done, volumeLb:1000,
          readiness: level ? {level, applied, at:t} : undefined,
          exercises:[{uid:'u'+i, exId:'barbell-bench-press', name:'Barbell bench press', kind:'strength', feedback: effort ? {effort} : undefined,
            sets:[0,1,2].map(k => ({id:'z'+i+k, t:'n', w:'135', u:'lb', r:'8', done:k < done}))}], prs:[]}); };
      for (let k = 0; k < ne; k++) { await put('light', true, 3, k ? undefined : 'right'); await put(null, false, 3); }
      for (let k = 0; k < nk; k++) { await put('light', false, 1, k ? undefined : 'hard'); await put(null, false, 2); } }"""

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=CHROMIUM)
        for ne, nk, expect in [(3, 3, "using the lighter version went better"), (2, 1, "Not enough days yet")]:
            ctx = await browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True)
            await ctx.route("**/*", lambda r: r.continue_() if r.request.url.startswith(BASE + "/") else r.abort())
            page = await ctx.new_page(); page.set_default_timeout(8000)
            errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
            await page.goto(BASE); await page.wait_for_timeout(300)
            await page.evaluate(seed(ne, nk), [ne, nk]); await page.reload(); await page.wait_for_timeout(500)
            before = await page.evaluate("async () => JSON.stringify(await RWDB.all('programs'))")
            await page.goto(BASE + "/#verdict"); await page.wait_for_timeout(500)
            card = page.get_by_role("region", name="Check-in adjustments")
            text = await card.inner_text()
            assert expect in text, text
            assert f"Used the lighter version · {ne} " in text and f"Kept the plan · {nk} " in text, text
            if ne == 3:
                assert "finished 100% of working sets" in text and "finished 33% of working sets" in text, text
                assert "reported “hard” or pain on 0 of 1" in text and "reported “hard” or pain on 1 of 1" in text, text
            assert "nothing is estimated" in text
            assert await page.evaluate("async () => JSON.stringify(await RWDB.all('programs'))") == before
            assert not errors, errors
            await ctx.close()
        await browser.close()
    print("PASS Chromium 390px: low-readiness days compared (lighter version vs plan kept) with measured completion, next-workout completion and only reported effort; 'not enough days yet' below 3 each; plans unchanged")

asyncio.run(main())
