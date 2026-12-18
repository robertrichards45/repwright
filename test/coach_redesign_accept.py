"""Redesign today's workout from plain words (AI Coach directive §9, §20) with the Workout Builder: "make today an
upper-body workout", "replace today's workout with cardio", "make this a recovery workout", "give me something
different today" and "keep the first two exercises and change everything else" are reviewed (nothing changes before
Accept); accepting the upper-body version leaves no lower-body lift; lifts with logged sets always stay; "add more
chest work" adds chest lifts at once (Undo); "make this harder without adding weight" adds sets, same weights.
No AI call."""
import asyncio, json, os
from playwright.async_api import async_playwright
src = open(os.path.join(os.path.dirname(__file__), "coach_matrix_accept.py")).read().split("SCENARIOS = [")[0]
exec(src)
MUSCLES = """ids=>{const slug=s=>String(s).toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
 return ids.map(id=>{const x=RW.EX_RAW.find(r=>slug(r[0])===id);return [id,[].concat(x?.[1]||[],x?.[2]||[]).join('/')]})}"""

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
        async def fresh():
            await page.evaluate(SEED, True); await page.goto(BASE+"/#today"); await page.reload(); await page.wait_for_function(READY)
            await page.goto(BASE+"/#coach"); await page.locator("#coachIn").wait_for()
        async def say(words):
            n = await page.locator("#chat .msg.a").count()
            await page.locator("#coachIn").fill(words); await page.locator("#coachIn").press("Enter")
            await page.wait_for_function("n=>document.querySelectorAll('#chat .msg.a').length>n", arg=n, timeout=10000)
            await page.wait_for_timeout(300)
            return await page.locator("#chat .msg.a").last.inner_text()
        st = lambda: page.evaluate(STATE)

        for words in ["make today an upper-body workout", "replace today's workout with cardio", "make this a recovery workout",
                      "give me something different today", "keep the first two exercises and change everything else"]:
            await fresh(); before = await st()
            r = await say(words)
            assert "PROPOSED CHANGE" in r and "Workout Builder" in r and await st() == before, (words, r[:300])
            if "first two" in words: assert "Kept: Barbell bench press, Seated cable row" in r, r
            else: assert "Kept: Barbell bench press" in r, r
        print("  ok five ways of redesigning today each offer a Builder-made review; nothing changes before Accept")

        await fresh()
        await say("make today an upper-body workout")
        await page.locator("[data-act=coachChangeConfirm]").last.click()
        await page.wait_for_function("async()=>(await RWDB.get('kv','active')).exercises.filter(e=>e.skipped).length>=3")
        s = json.loads(await st())
        live = [e[0] for e in s["ex"] if not e[1]]
        assert live[0] == B and sets(s, B)[0] == "x180/8", live
        lower = [x for x in await page.evaluate(MUSCLES, live) if any(w in x[1] for w in ("quads", "hamstrings", "glutes", "calves"))]
        assert not lower and len(live) >= 2, (lower, live)
        print("  ok accepting the upper-body version keeps bench (with its logged set) and adds no lower-body lift:", live)

        await fresh()
        r = await say("add more chest work"); s = json.loads(await st())
        added = [e[0] for e in s["ex"][4:]]
        chest = await page.evaluate(MUSCLES, added)
        assert added and all("chest" in x[1] for x in chest) and "undo that" in r, (chest, r[:200])
        await say("undo that"); assert len(json.loads(await st())["ex"]) == 4
        print("  ok 'add more chest work' adds chest lifts at once, and 'undo that' removes them")

        await fresh(); before = json.loads(await st())
        await say("make this workout more challenging without adding weight"); s = json.loads(await st())
        assert len(sets(s, R)) == 4 and open_w(s, R) == [".120"] * 4 and len(sets(s, B)) == 3, s
        print("  ok 'harder without adding weight' adds a set to lifts not started yet, weights unchanged")
        assert not errors, errors
        assert not ai, ai
    print("PASS Coach redesigns today's workout from plain words with the Workout Builder")
asyncio.run(main())
