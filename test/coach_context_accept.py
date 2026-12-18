"""Conversation context (AI Coach directive §12, §10, §8): "it"/"that" follow the lift just changed, a mid-workout swap
means today, "make that permanent" carries the same changes into the plan one review at a time, "keep today's weight
the same" is answered without changing anything, "undo that" reaches past a read, and "undo that" right after a
logged set takes that set back. Results are read from the saved workout and plan. No AI call."""
import asyncio, json, os
from playwright.async_api import async_playwright
src = open(os.path.join(os.path.dirname(__file__), "coach_matrix_accept.py")).read().split("SCENARIOS = [")[0]
exec(src)
PLAN = "async()=>{const st=await RWDB.get('kv','state');const p=await RWDB.get('programs',st.activeProgramId);return JSON.stringify(p.blocks.flatMap(b=>b.days.flatMap(d=>d.items.filter(i=>/curl/.test(i.exId)&&!/leg-curl/.test(i.exId)).map(i=>[i.exId,i.sets]))))}"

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
        await page.goto(BASE+"/#import"); await page.wait_for_timeout(500); await page.click("text=Import plan"); await page.wait_for_timeout(800)
        await page.evaluate(SEED, True); await page.reload(); await page.wait_for_function(READY)
        await page.goto(BASE+"/#coach"); await page.locator("#coachIn").wait_for()
        async def say(words):
            n = await page.locator("#chat .msg.a").count()
            await page.locator("#coachIn").fill(words); await page.locator("#coachIn").press("Enter")
            await page.wait_for_function("n=>document.querySelectorAll('#chat .msg.a').length>n", arg=n, timeout=10000)
            await page.wait_for_timeout(400)
            return (await page.locator("#chat .msg.a").last.inner_text())
        st = lambda: page.evaluate(STATE)
        plan = lambda: page.evaluate(PLAN)
        plan0 = json.loads(await plan())
        assert any(e[0] == "dumbbell-curl" for e in plan0), plan0

        r = await say("swap curls for hammer curls")
        s = json.loads(await st()); assert ex(s, "hammer-curl") and not ex(s, C), s
        assert "make that permanent" in r, r
        r = await say("make it four sets")
        s = json.loads(await st()); assert len(sets(s, "hammer-curl")) == 4 and len(sets(s, B)) == 3, s
        print("  ok a mid-workout swap applies to today, and 'make it four sets' means the swapped lift, not bench")

        r = await say("what's next")
        r = await say("make that permanent")
        assert "Replace Dumbbell curl with Hammer curl" in r, r
        assert json.loads(await plan()) == plan0, "nothing in the plan changes before yes"
        await say("yes")
        p1 = json.loads(await plan()); assert p1 and all(e[0] == "hammer-curl" for e in p1) and len(p1) == len(plan0), p1
        r = await say("make that permanent too")
        assert "4 sets" in r, r
        await say("yes")
        p2 = json.loads(await plan()); assert all(e == ["hammer-curl", 4] for e in p2), p2
        r = await say("but keep today's weight the same")
        assert "stay as they are" in r, r
        print("  ok 'make that permanent' carries the swap, then the four sets, into the plan, each after a yes")

        r = await say("undo that")
        p3 = json.loads(await plan()); assert p3 == p1, (p3, p1)
        print("  ok 'undo that' after a read takes back only the last plan change")

        await say("got 8 at 180")
        s = json.loads(await st()); assert done_w(s, B) == ["x180/8", "x180/8"], s
        r = await say("undo that")
        s = json.loads(await st()); assert done_w(s, B) == ["x180/8"], s
        assert "unfinished again" in r, r
        print("  ok 'undo that' right after Coach logs a set takes that set back")
        assert not errors, errors
        assert not ai, ai
    print("PASS Coach keeps the thread of a conversation: references, permanence, reads in between and undo")
asyncio.run(main())
