"""Five changes in one message (AI Coach directive §11): "remove curls, swap rows for pulldowns, make bench 4 sets,
add 10 minutes on the bike and keep it under 45 minutes" runs every part in order with the same understanding as a
message on its own, each applied to today's saved workout (auto-apply on), with a time check at the end; a part it
can't do says so and the rest still run. No AI call."""
import asyncio, json, os
from playwright.async_api import async_playwright
src = open(os.path.join(os.path.dirname(__file__), "coach_matrix_accept.py")).read().split("SCENARIOS = [")[0]
exec(src)
WORDS = "remove curls, swap rows for pulldowns, make bench 4 sets, add 10 minutes on the bike and keep it under 45 minutes"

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
        await page.evaluate(SEED, True); await page.reload(); await page.wait_for_function(READY)
        await page.goto(BASE+"/#coach"); await page.locator("#coachIn").wait_for()
        await page.locator("#coachIn").fill(WORDS); await page.locator("#coachIn").press("Enter")
        await page.wait_for_function("()=>/min left/.test(document.querySelector('#chat').innerText)", timeout=20000)
        s = json.loads(await page.evaluate(STATE))
        ids = [e[0] for e in s["ex"]]
        assert ex(s, C)[1] != "", "curls removed"
        assert R not in ids and "lat-pulldown-wide-grip" in ids, ids
        assert len(sets(s, B)) == 4 and sets(s, B)[0] == "x180/8", "bench 4 sets, logged set kept"
        assert ids[-1] == "spin-bike-steady" and s["ex"][-1][2] == "10 min", s["ex"][-1]
        chat = await page.locator("#chat").inner_text()
        assert "That’s 5 changes" in chat and chat.count("Next:") == 4 and "couldn’t do" not in chat, chat[-600:]
        print("  ok all five parts ran in order and each is in the saved workout")
        n = await page.locator("#chat .msg.a").count()
        await page.locator("#coachIn").fill("undo that"); await page.locator("#coachIn").press("Enter")
        await page.wait_for_function("n=>document.querySelectorAll('#chat .msg.a').length>n", arg=n)
        await page.wait_for_timeout(400)
        s2 = json.loads(await page.evaluate(STATE))
        assert [e[0] for e in s2["ex"]][-1] != "spin-bike-steady" and len(sets(s2, B)) == 4, s2
        print("  ok 'undo that' takes back only the last applied part")
        assert not errors, errors
        assert not ai, ai
    print("PASS five changes in one message are each applied, in order, from plain words")
asyncio.run(main())
