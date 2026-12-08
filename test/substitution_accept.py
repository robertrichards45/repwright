"""Chromium acceptance for ranked, explained substitutions (RW-P49.02). Uses the real exercise library; synthetic data."""
import asyncio, os, re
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

        # Set up a known equipment profile and exercise in the real Train view.
        await page.evaluate("""async () => {
            const s=window.__rw.state.S;
            s.profile.equipment=['bb','bn','db','bw'];
            s.settings.automaticWorkoutReviews=false;
            await RWDB.put('kv','state',s);
        }""")
        await page.reload()
        await page.get_by_role("button", name="Start blank workout", exact=True).click()
        await page.get_by_role("button", name="Add exercise", exact=True).click()
        await page.locator("#pickSafe").uncheck()
        await page.locator("#pickQ").fill("Barbell bench press")
        await page.locator(f'#pickList [data-pick="{bench["id"]}"]').first.click()
        for col,value in [("w","135"),("r","8")]:
            await page.locator(f'input[data-ei="0"][data-si="0"][data-in="{col}"]').fill(value)
        await page.locator('[data-act=doneSet][data-ei="0"][data-si="0"]').click()
        await page.get_by_role("button",name="How the set felt",exact=True).click()
        await page.locator("#exerciseFeedbackForm textarea").fill("Solid first set")
        await page.get_by_role("button",name="Save feedback",exact=True).click()
        await expect(page.locator("[data-set-feedback]")).to_contain_text("Solid first set")

        async def active():
            return await page.evaluate("() => RWDB.get('kv','active')")

        async def open_picker():
            await page.locator('[data-act=exMenu][data-ei="0"]').click()
            await page.locator("#sheet [data-act=busy]").click()
            await page.locator("#sheet [data-act=busySwap]").click()
            item=page.locator('#pickList [data-pick]').first
            await expect(item).to_contain_text("same")
            return item

        baseline=await active()
        item=await open_picker()
        replacement=await item.get_attribute("data-pick")
        await page.evaluate("""() => {
            window.__savedSwapMethods = [RWDB.compareAndPutActive,RWDB.put];
            RWDB.compareAndPutActive = async () => { throw Error('synthetic storage failure'); };
            const put=RWDB.put;
            RWDB.put = (store,key,...rest) => store==='kv' && key==='active' ?
              Promise.reject(Error('synthetic storage failure')) : put(store,key,...rest);
        }""")
        await item.click()
        await expect(page.get_by_text("Couldn’t save the swap. Nothing changed.",exact=True)).to_be_visible()
        assert (await active()) == baseline
        assert await page.evaluate("() => JSON.stringify(window.__rw.state.ACTIVE)") == await page.evaluate("async () => JSON.stringify(await RWDB.get('kv','active'))")
        assert not await page.get_by_text(re.compile(r"^Swapped to .+ for today$")).is_visible()
        await page.evaluate("() => [RWDB.compareAndPutActive,RWDB.put]=window.__savedSwapMethods")

        # An independent tab's write while the picker is open may not be overwritten.
        item=await open_picker()
        other=await ctx.new_page()
        await other.goto(BASE + "/#train")
        await other.locator('[data-act=finishW]').first.wait_for()
        await other.evaluate("""async () => {
          const newest=await RWDB.get('kv','active');
          newest.exercises[0].sets[0].feedback.note='New note in other tab';
          await RWDB.put('kv','active',newest);
        }""")
        await item.click()
        await expect(page.get_by_text("Workout changed. Reopen the swap before trying again.",exact=True)).to_be_visible()
        await expect(page.locator("[data-set-feedback]")).to_contain_text("New note in other tab")
        await other.close()
        newest=await active()
        assert len(newest["exercises"]) == 1

        item=await open_picker()
        assert await item.get_attribute("data-pick") == replacement
        await item.click()
        await expect(page.get_by_text(re.compile(r"^Swapped to .+ for today$"))).to_be_visible()
        saved=await active()
        assert len(saved["exercises"]) == 2
        original,substitute=saved["exercises"]
        assert original["exId"] == bench["id"] and original["sets"] == newest["exercises"][0]["sets"][:1]
        assert substitute["exId"] == replacement and len(substitute["sets"]) == 2
        assert all(z["w"] == "" and not z["done"] for z in substitute["sets"])
        assert not await page.evaluate("async () => (await RWDB.all('programs')).length || (await RWDB.all('sessions')).length")
        await page.reload()
        await expect(page.locator("[data-set-feedback]")).to_contain_text("New note in other tab")
        assert (await active())["exercises"] == saved["exercises"]
        assert not errors, errors
        await browser.close()
    print("PASS Chromium 390px: substitutions keep the movement pattern, rank same target and similar difficulty first, prefer one-arm for one-arm, honor equipment, explain why, and start with an empty load")

asyncio.run(main())
