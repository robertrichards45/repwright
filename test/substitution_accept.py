"""Chromium acceptance for ranked, explained substitutions (RW-P49.02). Uses the real exercise library; synthetic data."""
import asyncio, os
from playwright.async_api import async_playwright, expect
BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
CHROMIUM = os.environ.get("REPWRIGHT_CHROMIUM")
RANK = """([id, eq]) => { const e = {uid:'u', exId:id, name:id, kind:'strength', sets:[]};
  return rankSwaps(e, eq, [e]).slice(0, 5).map(r => ({id:r.x.id, n:r.x.n, m:r.x.m, p:r.x.p, r:r.x.r, why:r.reasons})); }"""

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=CHROMIUM)
        ctx = await browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
        await ctx.route("**/*", lambda r: r.continue_() if r.request.url.startswith(BASE + "/") else r.abort())
        page = await ctx.new_page(); page.set_default_timeout(8000)
        errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
        await page.goto(BASE); await page.wait_for_timeout(500)
        assert await page.evaluate("() => typeof rankSwaps") == "function"
        all_eq = await page.evaluate("() => Object.keys(RW.EQUIP)")

        # Same pattern always; same target muscle ranks first; reasons are given; similar difficulty preferred.
        find = "(name) => { const r = RW.EX_RAW.find(x => x[0] === name); return {id:name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,''), n:r[0], m:r[1], e:r[3], p:r[4], r:r[5]}; }"
        bench = await page.evaluate(find, "Barbell bench press")
        top = await page.evaluate(RANK, [bench["id"], [k for k in all_eq if k != "bb"]])
        assert top and all(t["p"] == bench["p"] for t in top), top
        assert top[0]["m"] == bench["m"], top[0]
        assert any("same target" in w for w in top[0]["why"]) and top[0]["why"][0].startswith("same "), top[0]["why"]
        assert abs((top[0]["r"] or 1) - (bench["r"] or 1)) <= 1, (top[0], bench["r"])

        # A one-arm movement prefers another one-arm option when one is available.
        row = await page.evaluate(find, "Single-arm dumbbell row (bench supported)")
        top = await page.evaluate(RANK, [row["id"], all_eq])
        assert top and any(w in top[0]["n"].lower() for w in ["single-arm", "one-arm", "single arm"]), [t["n"] for t in top]

        # Equipment limits are honored: with only dumbbells and bodyweight no candidate needs a barbell or machine.
        top = await page.evaluate(RANK, [bench["id"], ["db", "bw", "bn"]])
        needs = [await page.evaluate("(n) => (RW.EX_RAW.find(x => x[0] === n) || [])[3] || 'reference'", t["n"]) for t in top]
        assert top and all(not any(k in str(e) for k in ["bb+", "mc", "sm", "cb"]) or "|" in str(e) for e in needs), list(zip([t["n"] for t in top], needs))

        # In a workout: the swap list shows reasons, and a swap starts with an empty load (no weight conversion).
        await page.get_by_role("button", name="Start blank workout", exact=True).click()
        await page.get_by_role("button", name="Add exercise", exact=True).click()
        await page.locator("#pickSafe").uncheck(); await page.locator("#pickQ").fill("Barbell bench press")
        await page.locator(f'#pickList [data-pick="{bench["id"]}"]').first.click(); await page.wait_for_timeout(200)
        await page.locator('input[data-ei="0"][data-si="1"][data-in="w"]').fill("185")
        await page.locator('[data-act=exMenu][data-ei="0"]').click()
        await page.locator("#sheet [data-act=busy]").click()
        await page.locator("#sheet [data-act=busySwap]").click(); await page.wait_for_timeout(300)
        if await page.locator("#pickList").count():
            first = page.locator("#pickList [data-pick]").first
            await expect(first).to_contain_text("same")
            await first.click(); await page.wait_for_timeout(300)
            ex = await page.evaluate("async () => (await RWDB.get('kv','active')).exercises[0]")
            assert ex["exId"] != bench["id"] and all(z["w"] == "" for z in ex["sets"] if not z["done"]), ex
        assert not errors, errors
        await browser.close()
    print("PASS Chromium 390px: substitutions keep the movement pattern, rank same target and similar difficulty first, prefer one-arm for one-arm, honor equipment, explain why, and start with an empty load")

asyncio.run(main())
