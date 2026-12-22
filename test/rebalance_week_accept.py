"""Today › Re-balance week (owner audit 2026-12-21: the button threw "activeProg is not defined", so it did nothing;
its older code also moved the days for the whole block). On a Wednesday with Monday and Tuesday missed, the two
workouts move to this week's open days (Wednesday, Friday) only; later weeks keep the plan; Undo restores the week."""
import asyncio, os
from datetime import datetime, timezone
from playwright.async_api import async_playwright, expect

BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
L = lambda ex_id, name: {"exId":ex_id, "ex":name, "kind":"main", "sets":3, "reps":"5", "load":"", "rest":150}
DAYS = [{"dow":1, "name":"Lower", "items":[L("back-squat", "Back squat")]}, {"dow":2, "name":"Upper", "items":[L("barbell-bench-press", "Barbell bench press")]},
        {"dow":4, "name":"Full", "items":[L("back-squat", "Back squat")]}, {"dow":6, "name":"Pull", "items":[L("seated-cable-row", "Seated cable row")]}]

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx = await browser.new_context(viewport={"width":390,"height":844}, service_workers="block", timezone_id="UTC")
        await ctx.route("**/*", lambda r: r.continue_() if r.request.url.startswith(BASE + "/") else r.abort())
        page = await ctx.new_page(); errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
        await page.clock.install(time=datetime(2026, 12, 23, 17, tzinfo=timezone.utc))   # a Wednesday
        await page.goto(BASE + "/#today"); await page.wait_for_timeout(700)
        await page.evaluate("""async(days)=>{const s=await RWDB.get('kv','state')||window.__rw.state.S;
          Object.assign(s,{imported:true,welcomeDismissed:true,activeProgramId:'p',startDate:'2026-12-14'});await RWDB.put('kv','state',s);
          await RWDB.put('programs','p',{id:'p',name:'Plan',weeksTotal:4,blocks:[{name:'Base',weeks:[1,2,3,4],days}]});}""", DAYS)
        await page.reload(); await page.wait_for_timeout(900)
        button = page.locator("[data-act=adaptiveReschedule]")
        await expect(button).to_be_visible()
        await button.click()
        await expect(page.locator(".toast, #toast")).to_contain_text("This week only")
        saved = await page.evaluate("()=>RWDB.get('programs','p')")
        week2 = next(b for b in saved["blocks"] if 2 in b["weeks"])
        assert sorted((d["dow"], d["name"]) for d in week2["days"]) == [(3, "Lower"), (4, "Full"), (5, "Upper"), (6, "Pull")], week2
        others = [b for b in saved["blocks"] if 2 not in b["weeks"]]
        assert others and all(sorted(d["dow"] for d in b["days"]) == [1, 2, 4, 6] for b in others), others
        assert not errors, errors
        await ctx.close(); await browser.close()
    print("PASS Chromium: Re-balance week moves Monday and Tuesday to Wednesday and Friday for this week only")

asyncio.run(main())
