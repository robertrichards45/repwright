"""Warm-up and cool-down from typed Coach (AI Coach directive §17): "skip the warm-up" records a skip (Undo puts it
back), a generic strength/mobility warm-up does not start a blanket timer, "I did a 5 minute warm-up" records 5
minutes, and "warm up done" asks for the minutes instead of guessing. Cardio warm-up rows use their exact authored
timer on the Train card. Once working sets are logged, warm-up logging is refused as on the Train card. These are
phase records, never sets. No AI call."""
import asyncio, json, os
from playwright.async_api import async_playwright
src = open(os.path.join(os.path.dirname(__file__), "coach_matrix_accept.py")).read().split("SCENARIOS = [")[0]
exec(src)
FRESH = "async()=>{const a=await RWDB.get('kv','active');a.exercises[0].sets[0]={...a.exercises[0].sets[0],done:false,r:''};delete a.exercises[0].sets[0].at;await RWDB.put('kv','active',a);}"
PHASE = "async()=>{const a=await RWDB.get('kv','active');return JSON.stringify({pp:a.prePost||null,t:a.phaseTimer?{phase:a.phaseTimer.phase}:null,sets:a.exercises.map(e=>e.sets.length)})}"

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx = await b.new_context(viewport={"width":390,"height":844}, service_workers="block")
        ai = []
        async def lb(r):
            u = r.request.url
            if not u.startswith(BASE+"/"): return await r.abort()
            if u.endswith("/api/health"): return await r.fulfill(json={"ok":True,"ai":False,"passcode":False})
            if "/api/ai" in u: ai.append(u); return await r.abort()
            return await r.continue_()
        await ctx.route("**/*", lb)
        page = await ctx.new_page(); errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
        await page.goto(BASE+"/#today"); await page.wait_for_function(READY)
        async def fresh(done_set=False):
            await page.evaluate(SEED, True)
            if not done_set: await page.evaluate(FRESH)
            await page.goto(BASE+"/#today"); await page.reload(); await page.wait_for_function(READY)
            await page.goto(BASE+"/#coach"); await page.locator("#coachIn").wait_for()
        async def say(words):
            n = await page.locator("#chat .msg.a").count()
            await page.locator("#coachIn").fill(words); await page.locator("#coachIn").press("Enter")
            await page.wait_for_function("n=>document.querySelectorAll('#chat .msg.a').length>n", arg=n, timeout=10000)
            await page.wait_for_timeout(300)
            return await page.locator("#chat .msg.a").last.inner_text()
        phase = lambda: page.evaluate(PHASE)

        await fresh()
        before = json.loads(await phase())
        r = await say("skip the warm-up"); s = json.loads(await phase())
        assert "Warm-up marked skipped" in r and s["pp"] and s["pp"]["warmup"]["status"] == "skipped", (r, s)
        assert s["sets"] == before["sets"], "a phase is never a set"
        r = await say("undo that"); s = json.loads(await phase())
        assert not (s["pp"] or {}).get("warmup"), (r, s)
        print("  ok 'skip the warm-up' records a skip and 'undo that' removes it")

        r = await say("start my warm-up"); s = json.loads(await phase())
        assert "exact cardio warm-up row" in r and s["t"] is None, (r, s)
        print("  ok generic strength/mobility warm-up does not start a blanket timer")

        await fresh()
        r = await say("I did a 5 minute warm-up"); s = json.loads(await phase())
        assert "Warm-up saved: 5 minutes" in r and s["pp"]["warmup"]["minutes"] == 5, (r, s)
        r = await say("warm up done")
        assert "How many minutes" in r, r
        print("  ok 'I did a 5 minute warm-up' records 5 minutes; 'warm up done' asks how long")

        await fresh(done_set=True)
        r = await say("skip the warm-up"); s = json.loads(await phase())
        assert "before working sets" in r and not s["pp"], (r, s)
        print("  ok after working sets, warm-up logging is refused as on the Train card")
        assert not errors, errors
        assert not ai, ai
    print("PASS warm-up and cool-down from Coach use the phase records and timer, never sets")
asyncio.run(main())
