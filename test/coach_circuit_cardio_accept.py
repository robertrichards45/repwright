"""Coach puts cardio inside a circuit; the saved workout runs it round by round on Train, with a timer, and saves the minutes."""
import asyncio, json, os
from datetime import datetime, timezone
from playwright.async_api import async_playwright, expect
from coach_first_accept import SEED, call
BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
CIRCUIT = call("plan_edit", scope="program", days=[{"day":"monday","name":"Conditioning","items":[{"exercise":"Jump rope","minutes":1,"sets":2,"group":"A"},{"exercise":"Goblet squat","sets":2,"reps":"12","weight":40,"unit":"lb","group":"A"},{"exercise":"Rowing machine — steady","workSeconds":45,"sets":2,"group":"A","rest":60}]}])
async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx = await browser.new_context(viewport={"width":390,"height":844}, service_workers="block", timezone_id="UTC"); replies = []
        async def route(r):
            u = r.request.url
            if not u.startswith(BASE+"/"): return await r.abort()
            if u.endswith("/api/health"): return await r.fulfill(json={"ok":True,"ai":True,"provider":"openai","passcode":False})
            if "/api/ai" in u: return await r.fulfill(json={"text":"Good finisher.\n```beyondrep-tools\n"+json.dumps(replies.pop(0))+"\n```" if replies else "OK","nativeTools":True})
            return await (r.continue_() if r.request.method == "GET" else r.abort())
        await ctx.route("**/*", route); page = await ctx.new_page(); errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
        await page.clock.install(time=datetime(2026,12,21,17,tzinfo=timezone.utc))
        await page.goto(BASE+"/#coach"); box = page.locator("#coachIn"); await expect(box).to_be_visible(); await page.evaluate(SEED)
        await page.evaluate("async()=>{const s=await RWDB.get('kv','state');s.settings.readinessCheckIn=false;s.profile={...(s.profile||{}),equipment:['bw','kb','db','rw','bb','rk','bn']};await RWDB.put('kv','state',s);await RWDB.del('kv','active');}")
        await page.reload(); await expect(box).to_be_visible(); replies.append([CIRCUIT])
        await box.fill("make mondays a circuit: a minute of jump rope, 12 goblet squats, 45 seconds on the rower, two rounds"); await box.press("Enter")
        card = page.locator("[data-act=coachChangeConfirm]"); 
        try: await expect(card).to_have_count(1, timeout=9000)
        except AssertionError: raise AssertionError(await page.locator("#chat").inner_text())
        await card.click(); await expect(page.locator("#chat")).to_contain_text("Saved and checked", timeout=10000)
        await page.evaluate("()=>{location.hash='#today'}"); await page.locator(".today-start[data-act=startDay]").click()
        active = lambda: page.evaluate("()=>RWDB.get('kv','active')")
        for _ in range(40):
            if await active(): break
            await page.wait_for_timeout(200)
        a = await active(); assert [(e["kind"], len(e["sets"]), e["group"]) for e in a["exercises"]] == [("cardio",2,"A"),("strength",2,"A"),("cardio",2,"A")], a["exercises"]
        await page.evaluate("()=>{location.hash='#train'}"); await expect(page.locator("[data-act=startIntervals]")).to_have_count(0)
        timer = page.locator("[data-act=stationTimer]").first; await expect(timer).to_have_text("Start 1:00 timer"); await timer.click(); await page.wait_for_timeout(600)
        a = await active(); assert (a.get("phaseTimer") or {}).get("label") == "Jump rope", (a.get("phaseTimer"), await page.locator("body").inner_text())
        await page.clock.run_for(61000); await page.wait_for_timeout(300)
        if os.environ.get("SHOT"): await page.screenshot(path=os.environ["SHOT"], full_page=True)
        async def done(ei, si, rest):
            await page.locator(f"[data-act=doneSet][data-ei='{ei}'][data-si='{si}']").click(); await page.clock.run_for(500); await page.wait_for_timeout(500)
            w = await active(); z = w["exercises"][ei]["sets"][si]; assert z["done"], (ei, si, z); assert (w.get("restEnd", 0) > 0) == rest, (ei, si, w.get("restEnd")); return z
        assert (await done(0,0,False))["min"] == "1.00"; await done(1,0,False); assert (await done(2,0,True))["min"] == "0.75", "the circuit's rest isn't counted as rowing"
        await page.clock.run_for(65000); await done(0,1,False); await done(1,1,False); await done(2,1,True)
        assert not errors, errors; await browser.close(); print("PASS cardio inside a circuit")
asyncio.run(main())
