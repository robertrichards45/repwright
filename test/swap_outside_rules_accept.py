"""Swaps against the athlete's own avoidance rules, with a warning (owner, 2026-12-29: "they wanted me to do
chest-supported shrugs, but I wanted to do regular shrugs, and because the system says that that's heavy on my back, it
won't allow me ... You can add like a warning that it's against the plan, but I still need to be able to do what they
want"). With a back limit, the swap list keeps fitting choices first; a switch also lists the others, tagged; picking
one swaps it with a warning. Equipment still decides what can be listed. Synthetic data; external hosts blocked."""
import asyncio, os, re
from playwright.async_api import async_playwright, expect
BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
READY = "()=>window.__brLaunch?.isReady?.()!==false && !!window.RWMyWorkouts"


async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx = await browser.new_context(viewport={"width": 390, "height": 844}, service_workers="block")
        await ctx.route("**/*", lambda r: r.abort() if not r.request.url.startswith(BASE + "/") else r.continue_())
        page = await ctx.new_page(); page.set_default_timeout(8000)
        errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
        await page.goto(BASE + "/#today"); await page.wait_for_function(READY, timeout=45000); await page.wait_for_timeout(500)
        await page.evaluate("""async()=>{const s=await RWDB.get('kv','state')||JSON.parse(JSON.stringify(window.__rw.state.S));
          Object.assign(s,{imported:true,welcomeDismissed:true});s.settings.guideAutoStart=false;
          s.profile={...(s.profile||{}),limits:['spine'],equipment:['db','bn']};await RWDB.put('kv','state',s);}""")
        await page.reload(); await page.wait_for_function(READY, timeout=45000); await page.wait_for_timeout(500)

        # A workout with chest-supported shrugs, started from My workouts.
        await page.goto(BASE + "/#workouts"); await page.wait_for_timeout(400)
        await page.locator(".my-workouts").get_by_role("link", name="New workout").click()
        await page.get_by_label("Workout name").fill("Traps")
        await page.get_by_role("button", name="Add exercises").click()
        sh = page.locator("#sheet")
        await sh.locator("#pickQ").fill("chest-supported dumbbell shrug")
        box = sh.locator("#pickSafe")
        if await box.count() and await box.is_checked(): await box.uncheck()
        await sh.locator("[data-pick]").filter(has_text=re.compile("^Chest-supported dumbbell shrug", re.I)).first.click()
        # The builder's picker stays open to add several at once (owner request 2026-12-29); Done closes it.
        if await sh.locator("#pickDone").count(): await sh.locator("#pickDone").click()
        await page.get_by_role("button", name="Save and start").click()
        await page.wait_for_function("()=>location.hash.startsWith('#train')", timeout=8000); await page.wait_for_timeout(600)

        # The swap list: dumbbell shrugs are outside the back rule, so they appear only with the switch, tagged.
        await page.locator(".exc-current [data-act=exMenu]").click(); await page.locator("#sheet [data-act=swapEx]").click()
        await sh.locator("#pickQ").fill("shrug")
        names = lambda: sh.locator("[data-pick] b").all_inner_texts()
        assert not any(n.strip() == "Dumbbell shrug" for n in await names()), await names()
        await sh.get_by_label("Also show exercises outside my avoidance rules").check()
        row = sh.locator("[data-pick]").filter(has_text=re.compile("^Dumbbell shrug"))
        await expect(row).to_have_count(1)
        await expect(row).to_contain_text("Outside your rules")
        # Reference-library entries (their equipment isn't checked like the app's own exercises) never appear here.
        assert not await page.evaluate("ids=>ids.some(id=>id.startsWith('ref-')||/reference/i.test(id))", [await b.get_attribute("data-pick") for b in await sh.locator("[data-pick]").all()])
        # Equipment still decides: no barbell here, so the barbell shrug isn't offered even with the switch on.
        assert not any(n.strip().startswith("Barbell shrug") for n in await names()), await names()
        await row.click()
        await expect(page.locator(".toast")).to_contain_text("Swapped to Dumbbell shrug for today")
        await expect(page.locator(".toast")).to_contain_text("outside your avoidance rules (Spine loading)")
        swapped = await page.evaluate("async()=>(await RWDB.get('kv','active')).exercises.map(e=>e.name)")
        assert "Dumbbell shrug" in swapped, swapped
        print("  ok an exercise outside the back rule can be chosen from the swap list, tagged, and swaps with a warning")

        # Named to Coach on this device: the swap is offered with the same warning instead of a refusal.
        await page.goto(BASE + "/#coach"); await page.locator("#coachIn").wait_for()
        n = await page.locator("#chat .msg.a").count()
        await page.locator("#coachIn").fill("swap dumbbell shrug for chest-supported dumbbell shrug"); await page.locator("#coachIn").press("Enter")
        await page.wait_for_function("n=>document.querySelectorAll('#chat .msg.a').length>n", arg=n, timeout=15000); await page.wait_for_timeout(800)
        await expect(page.locator("#chat .msg.a").last).to_contain_text("Chest-supported dumbbell shrug")
        n = await page.locator("#chat .msg.a").count()
        await page.locator("#coachIn").fill("swap chest-supported dumbbell shrug for dumbbell shrug"); await page.locator("#coachIn").press("Enter")
        await page.wait_for_function("n=>document.querySelectorAll('#chat .msg.a').length>n", arg=n, timeout=15000); await page.wait_for_timeout(800)
        said = await page.locator("#chat").inner_text()
        assert "Heads up: Dumbbell shrug is outside your avoidance rules (Spine loading)" in said, said[-600:]
        assert "conflicts with your activity choices" not in said, said[-600:]
        swapped = await page.evaluate("async()=>(await RWDB.get('kv','active')).exercises.filter(e=>!e.skipped).map(e=>e.name)")
        assert "Dumbbell shrug" in swapped, swapped
        print("  ok naming the swap to Coach goes ahead with the same warning instead of a refusal")
        assert not errors, errors
        await ctx.close(); await browser.close()
    print("PASS swap_outside_rules_accept")

asyncio.run(main())
