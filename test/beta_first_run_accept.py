"""A new tester's first run, start to finish (owner, 2026-12-22: external testers should get as close to a commercial
release as possible). Fresh install on a Tuesday evening at the iPhone Duo's closed size: build a bodyweight plan,
start it, log the whole workout, finish, then look at Progress, Nutrition and Help.

Guards the problems this walkthrough found:
- the setup checklist marked "Set fitness goals" done before the person set any
- a plan started on a Tuesday greeted them with "1 missed this week" for Monday, before the plan existed
- holds and carries were prescribed as reps ("Front plank 2 × 8–12") next to a seconds column
- a bodyweight-only plan included a stability-ball exercise
- a bodyweight workout showed "0 lb" volume and "0 lb lifted"
- Nutrition called an empty day "aligned" and spoke of an "adult profile"
- testers had no way to send an idea, only to report a problem
No page errors anywhere."""
import asyncio, json, os, re
from playwright.async_api import async_playwright, expect

BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx = await browser.new_context(viewport={"width":466,"height":678}, is_mobile=True, has_touch=True, service_workers="block",
                                        timezone_id="America/New_York")
        feedback = []
        async def on_feedback(route):
            feedback.append(json.loads(route.request.post_data or "{}"))
            await route.fulfill(status=200, content_type="application/json", body='{"ok":true}')
        await ctx.route("**/api/feedback", on_feedback)
        page = await ctx.new_page(); errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        # Tuesday 22 December 2026, 6 pm in New York.
        await page.clock.install(time="2026-12-22T23:00:00Z")
        await page.goto(BASE + "/"); await page.wait_for_timeout(1500)
        skip = page.get_by_role("button", name="Skip", exact=True)
        if await skip.count() and await skip.first.is_visible(): await skip.first.click()
        await page.wait_for_function("()=>!!window.__rw?.state.S")

        checklist = page.locator("text=Set fitness goals").first
        await expect(checklist).to_be_visible()
        assert await page.evaluate("()=>!window.__rw.state.S.profile.profileUpdatedAt"), "fresh install"
        row = await page.evaluate("""()=>{const el=[...document.querySelectorAll('*')].find(e=>e.childElementCount===0&&e.textContent.trim()==='Set fitness goals');
          const li=el?.closest('li,.li,.row,div');return li?li.innerText:''}""")
        assert "Done" not in row, f"goals aren't done on a fresh install: {row!r}"
        print("  ok fresh install: 'Set fitness goals' isn't marked done")

        await page.get_by_text("Build a plan with Coach").first.click(); await page.wait_for_timeout(1000)
        await page.get_by_role("button", name="Build my program").click(); await page.wait_for_timeout(2500)
        plan = await page.evaluate("()=>document.body.innerText")
        assert "Stability ball" not in plan, "no stability-ball exercise in a bodyweight plan"
        for name in ("plank", "Bird dog", "carry"):
            for m in re.finditer(rf"{name}[^\n]*\n(?:[^\n]*\n)?(\d+ × [^\n]+)", plan, re.I):
                assert m.group(1).endswith(" s"), f"{name} is prescribed in seconds: {m.group(0)!r}"
        assert re.search(r"plank[^\n]*\n(?:[^\n]*\n)?\d+ × \d+–\d+ s", plan, re.I), "the plan has a plank in seconds"
        print("  ok plan: holds in seconds, no prop-only moves")

        await page.get_by_role("button", name="Save & start plan").click(); await page.wait_for_timeout(2000)
        today = await page.evaluate("()=>document.querySelector('#view').innerText")
        assert "missed this week" not in today, "nothing is missed before the plan existed"
        print("  ok Today: no 'missed' card for days before the plan started")

        await page.locator("[data-act=startDay]").first.click(); await page.wait_for_timeout(1500)
        sk = page.locator("#sheet").get_by_role("button", name="Skip", exact=True)
        if await sk.count(): await sk.click()
        await page.wait_for_timeout(1200)
        await page.evaluate("async()=>{document.querySelectorAll('.train-more,.phase-fold').forEach(d=>d.open=true);for(let i=0;i<40;i++){const b=document.querySelector('.exc-fold[aria-expanded=false]');if(!b)break;b.click();await new Promise(r=>setTimeout(r,30));}}")
        plank_cols = await page.evaluate("""()=>{const h=[...document.querySelectorAll('h3,h4,.ex-name,b')].find(e=>/plank/i.test(e.textContent));
          return h?h.closest('section,.card,.ex')?.innerText||'':''}""")
        if plank_cols: assert "SEC" in plank_cols and re.search(r"Target \d+ × \d+–\d+ s", plank_cols), plank_cols
        for _ in range(60):
            nxt = await page.evaluate("""()=>{const b=[...document.querySelectorAll('[data-act=doneSet][aria-pressed=false]')].find(x=>x.offsetParent);return b?{ei:b.dataset.ei,si:b.dataset.si}:null}""")
            if not nxt: break
            for f, v in (("r", "10"), ("sec", "30"), ("min", "10")):
                loc = page.locator(f'input[data-in="{f}"][data-ei="{nxt["ei"]}"][data-si="{nxt["si"]}"]')
                if await loc.count() and await loc.first.is_visible() and not await loc.first.input_value(): await loc.first.fill(v)
            await page.locator(f'[data-act=doneSet][data-ei="{nxt["ei"]}"][data-si="{nxt["si"]}"]').first.click()
            await page.wait_for_timeout(300)
            rest = page.locator("[data-act=skipRest]")
            if await rest.count() and await rest.first.is_visible(): await rest.first.click()
        finish = page.locator("[data-act=finishW]").first
        await finish.scroll_into_view_if_needed(); await finish.click(); await page.wait_for_timeout(800)
        confirm = page.locator('#sheet [data-act=finishW][data-confirmed="1"]')
        if await confirm.count(): await confirm.first.click()
        await expect(page.locator("#sheet")).to_contain_text("Workout complete", timeout=8000)
        summary = await page.locator("#sheet").inner_text()
        assert not re.search(r"volume,\s*lb", summary, re.I), "no zero-volume tile for a bodyweight workout"
        assert re.search(r"\d+\s*Exercises", summary, re.I), f"recap shows an exercise count in place of volume: {summary[:300]}"
        await page.locator("#sheet").get_by_role("button", name="Done", exact=True).first.click(); await page.wait_for_timeout(600)
        print("  ok workout logged and finished; summary has no 0 lb volume")

        await page.goto(BASE + "/#progress"); await page.wait_for_timeout(1200)
        await page.locator(".progress-more>summary").click(); progress = await page.evaluate("()=>document.querySelector('#view').innerText")
        assert "This week: 1 workout" in progress and "lb lifted" not in progress, progress[:400]
        await page.goto(BASE + "/#fuel"); await page.wait_for_timeout(1200)
        fuel = await page.evaluate("()=>document.querySelector('#view').innerText")
        assert "signals are aligned" not in fuel and "Log what you eat today" in fuel
        assert "adult profile" not in fuel
        print("  ok Progress and Nutrition read sensibly for a brand-new person")

        await page.goto(BASE + "/#help"); await page.wait_for_timeout(1000)
        await page.get_by_role("button", name="Send feedback or an idea").click()
        layer = page.locator("#reportLayer")
        await expect(layer.locator("#reportTitle")).to_have_text("Send feedback")
        assert await layer.locator("#rpCat").input_value() == "idea"
        await layer.locator("#rpText").fill("Rest timer could show the next exercise bigger.")
        await layer.locator("#rpSend").click()
        await page.wait_for_function("()=>!document.querySelector('#reportLayer')", timeout=6000)
        # The sheet can close before the request handler has recorded the report; wait for it (up to 5 s).
        for _ in range(50):
            if feedback: break
            await page.wait_for_timeout(100)
        assert feedback and feedback[-1]["category"] == "idea" and "next exercise" in feedback[-1]["description"], feedback
        print("  ok Help: Send feedback sends an idea")

        assert not errors, errors
        await browser.close()
    print("PASS Chromium: a new tester's first run is clean, from install to first workout, Nutrition and feedback")

asyncio.run(main())
