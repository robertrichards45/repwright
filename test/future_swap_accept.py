"""Today-only vs permanent swaps (builder directive §11). After swapping an exercise in a planned workout,
BeyondRep offers the same swap for the rest of the program: "Just today" leaves the plan alone; "Replace in
future workouts" saves the swap to every later planned use with a revision in Edit history. A blank workout
never asks. "Not today?" also offers a different workout for today. Synthetic data, no network."""
import asyncio, json, os
from datetime import datetime, timezone
from playwright.async_api import async_playwright, expect
BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")

PROG = "async()=>{const st=await RWDB.get('kv','state');return await RWDB.get('programs',st.activeProgramId)}"

async def start_planned(page):
    await page.evaluate("async()=>{await RWDB.del('kv','active');const {S}=window.__rw.state;S.settings.readinessCheckIn=false;await RWDB.put('kv','state',S);}")
    await page.goto(BASE + "/#today"); await page.reload(); await page.wait_for_timeout(500)
    await page.locator(".today-start[data-act=startDay]").click()
    await page.wait_for_function("()=>!!window.__rw.state.ACTIVE")

async def swap_first(page):
    await page.goto(BASE + "/#train"); await page.wait_for_timeout(300)
    rows = await page.evaluate("()=>window.__rw.state.ACTIVE.exercises.filter(e=>e.kind==='strength').map(e=>({uid:e.uid, exId:e.exId, name:e.name}))")
    for first in rows:
        await page.evaluate("async()=>{document.querySelectorAll('.train-more,.phase-fold').forEach(d=>d.open=true);for(let i=0;i<40;i++){const b=document.querySelector('.exc-fold[aria-expanded=false]');if(!b)break;b.click();await new Promise(r=>setTimeout(r,30));}}"); await page.locator(f"#ex-{first['uid']} [data-act=exMenu]").click(); await page.locator("#sheet [data-act=swapEx]").click()
        await page.wait_for_timeout(300)
        if await page.locator("#pickList [data-pick]").count():
            await page.locator("#pickList [data-pick]").first.click()
            await page.wait_for_function("(f)=>!window.__rw.state.ACTIVE.exercises.some(e=>e.uid===f.uid&&e.exId===f.exId)", arg=first)
            return first
        await page.evaluate("()=>closeSheet()")
    raise AssertionError("no exercise had a substitute")

async def main():
    errors = []
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx = await browser.new_context(viewport={"width": 390, "height": 844}, timezone_id="UTC")
        await ctx.route("**/*", lambda r: r.continue_() if r.request.url.startswith(BASE + "/") else r.abort())
        page = await ctx.new_page(); page.set_default_timeout(10000)
        # The starter plan has cardio-only days; anchor this strength swap to a Tuesday.
        await page.clock.set_fixed_time(datetime(2026, 12, 15, 12, tzinfo=timezone.utc))
        page.on("pageerror", lambda e: errors.append(str(e)))
        await page.goto(BASE + "/#import"); await page.wait_for_timeout(500)
        await page.click("text=Import plan"); await page.wait_for_timeout(800)

        # "Not today?" offers a different workout for today.
        await page.goto(BASE + "/#today"); await page.wait_for_timeout(300)
        await page.evaluate("""()=>sheet('<button data-act="notToday">x</button>')"""); await page.locator("#sheet [data-act=notToday]").click()
        await expect(page.get_by_role("button", name="Something different today")).to_be_visible()
        await page.get_by_role("button", name="Something different today").click()
        await expect(page.get_by_role("dialog", name="Workout for today")).to_be_visible()
        await page.evaluate("()=>closeSheet()")

        # Just today: the plan is unchanged.
        await start_planned(page)
        before = await page.evaluate(f"async()=>JSON.stringify((await ({PROG})()).blocks)")
        first = await swap_first(page)
        offer = page.get_by_role("dialog")
        await expect(offer.get_by_role("heading")).to_contain_text("from now on?")
        await expect(offer).to_contain_text(f"{first['name']} is planned in")
        await offer.get_by_role("button", name="Just today").click()
        assert await page.evaluate(f"async()=>JSON.stringify((await ({PROG})()).blocks)") == before

        # Start again and make it permanent.
        await start_planned(page)
        revs = await page.evaluate(f"async()=>((await ({PROG})()).revisions||[]).length")
        first = await swap_first(page)
        before_ids = set(await page.evaluate(f"async()=>(await ({PROG})()).blocks.flatMap(b=>b.days.flatMap(d=>d.items.map(i=>i.exId)))"))
        to_id = (set(await page.evaluate("()=>window.__rw.state.ACTIVE.exercises.map(e=>e.exId)")) - before_ids or {None}).pop()
        offer = page.get_by_role("dialog")
        await expect(offer.get_by_role("heading")).to_contain_text("from now on?")
        await offer.get_by_role("button", name="Replace in future workouts").click()
        await expect(page.locator("#sheet")).to_have_count(0)
        cur = await page.evaluate("()=>curWeek()")
        stored = await page.evaluate(f"async(cw)=>{{const p=await ({PROG})();return {{future:p.blocks.filter(b=>b.weeks.some(w=>w>=cw)).flatMap(b=>b.days.flatMap(d=>d.items.map(i=>i.exId))),revs:(p.revisions||[]).length}}}}", cur)
        assert first["exId"] not in stored["future"] and to_id in stored["future"], (first, to_id)
        assert stored["revs"] == revs + 1, (stored["revs"], revs)

        # A blank workout never asks.
        await page.evaluate("""async()=>{const x={id:'blank1',name:'Workout',start:Date.now(),exercises:[makeExercise({exId:'barbell-bench-press',sets:3,reps:'8'})],swaps:[]};await RWDB.put('kv','active',x);}""")
        await page.goto(BASE + "/#train"); await page.reload(); await page.wait_for_function("()=>!!window.__rw.state.ACTIVE")
        await swap_first(page)
        await page.wait_for_timeout(400)
        assert await page.locator("#sheet").count() == 0
        await browser.close()
    assert not errors, errors
    print("PASS Swaps: just today leaves the plan, future workouts saves with a revision, blank workouts never ask, Not today offers a different workout")

asyncio.run(main())
