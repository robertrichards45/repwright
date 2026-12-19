"""AI-first Coach for today's workout (owner direction 2026-12-18; directive §5, §8): a request the on-device layer
doesn't recognize goes to the AI coach with the workout as context; the AI's small change to today is applied by the
app at once (auto-apply on), verified, and reported by the app ("Done: …", Undo), never by the AI's own words; prescribe
can carry sets, reps, load and rest, and add/order/move work too; with auto-apply off, or for a big change, it's
reviewed; "put it back how it was" undoes. A bare "can you change my plan?" stays on-device. Mocked AI."""
import asyncio, json, os
from playwright.async_api import async_playwright
src = open(os.path.join(os.path.dirname(__file__), "coach_matrix_accept.py")).read().split("SCENARIOS = [")[0]
exec(src)
BLOCK = lambda ops, title="Coach change": "```beyondrep-change\n" + json.dumps({"title":title, "reason":"Fits how you feel today.", "scope":"today", "operations":ops}) + "\n```"

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx = await b.new_context(viewport={"width":390,"height":844}, service_workers="block")
        calls, reply = [], {"text":""}
        async def lb(r):
            u = r.request.url
            if not u.startswith(BASE+"/"): return await r.abort()
            if u.endswith("/api/health"): return await r.fulfill(json={"ok":True,"ai":True,"provider":"openai","passcode":False})
            if "/api/ai" in u:
                calls.append(json.loads(r.request.post_data or "{}"))
                t = reply["text"].pop(0) if isinstance(reply["text"], list) else reply["text"]
                return await r.fulfill(json={"text":t})
            return await r.continue_()
        await ctx.route("**/*", lb)
        page = await ctx.new_page(); errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
        await page.goto(BASE+"/#today"); await page.wait_for_function(READY)
        async def fresh(auto=True):
            await page.evaluate(SEED, auto)
            await page.evaluate("async()=>{const s=await RWDB.get('kv','state');s.settings.aiConsent=true;s.settings.aiConsentProvider='openai';await RWDB.put('kv','state',s);}")
            await page.goto(BASE+"/#today"); await page.reload(); await page.wait_for_function(READY)
            await page.goto(BASE+"/#coach"); await page.locator("#coachIn").wait_for()
        async def say(words, ai_text=None):
            if ai_text is not None: reply["text"] = ai_text
            n = await page.locator("#chat .msg.a").count()
            await page.locator("#coachIn").fill(words); await page.locator("#coachIn").press("Enter")
            await page.wait_for_function("n=>document.querySelectorAll('#chat .msg.a').length>n&&!document.querySelector('#chat .spin')", arg=n, timeout=15000)
            await page.wait_for_timeout(700)
            return " // ".join([await page.locator("#chat .msg.a").nth(i).inner_text() for i in range(n, await page.locator("#chat .msg.a").count())])
        st = lambda: page.evaluate(STATE)

        await fresh()
        n0 = len(calls)
        r = await say("the curls are killing my elbows, give me something kinder",
                      "Hammer curls keep your wrists neutral, which is usually easier on the elbows.\n" + BLOCK([{"op":"replace","from":"Dumbbell curl","to":"Hammer curl"}], "Hammer curls instead of curls"))
        s = json.loads(await st())
        assert len(calls) == n0 + 1 and "Barbell bench press" in calls[-1]["system"], "went to the AI with today's workout as context"
        assert ex(s, "hammer-curl") and not ex(s, C), s
        assert "Done:" in r and "undo that" in r and "Hammer curls keep" in r, r
        print("  ok an unrecognized request goes to the AI; its swap is applied at once and the app reports it")

        r = await say("put it back how it was")
        s = json.loads(await st()); assert ex(s, C) and not ex(s, "hammer-curl"), s
        print("  ok 'put it back how it was' undoes the AI's change")

        r = await say("rows feel way too light and I'm flying through these, push them",
                      "Let's make rows count: heavier and a bit less rest.\n" + BLOCK([{"op":"prescribe","exercise":"Seated cable row","load":"135 lb","rest":75,"sets":4}]))
        s = json.loads(await st())
        assert open_w(s, R) == [".135"] * 4 and ex(s, R)[3] == 75, s
        print("  ok prescribe carries load, sets and rest together")

        r = await say("finish me off with something for my core",
                      "Cable crunches finish the core well.\n" + BLOCK([{"op":"add","exercise":"Cable crunch","sets":3,"reps":"12"}]))
        s = json.loads(await st()); assert s["ex"][-1][0] == "cable-crunch", (r, s["ex"][-1])
        print("  ok the AI can add an exercise from the library")

        before = await st()
        r = await say("this whole thing is too much today, trim it way down",
                      "Let's keep it short.\n" + BLOCK([{"op":"remove","exercise":"Seated cable row"},{"op":"remove","exercise":"Dumbbell curl"},{"op":"remove","exercise":"Dumbbell walking lunge"}]))
        assert await st() == before and await page.locator("#sheet").count() == 1, ("a big change is reviewed", r)
        await page.locator("#sheet [data-act=close]").first.click()
        print("  ok a change that removes several lifts is reviewed first")

        await fresh(auto=False)
        before = await st()
        await say("my elbows hate curls today", "Try hammer curls.\n" + BLOCK([{"op":"replace","from":"Dumbbell curl","to":"Hammer curl"}]))
        assert await st() == before and await page.locator("#sheet").count() == 1, "review mode keeps the review"
        await page.locator("#sheet [data-act=close]").first.click()
        print("  ok with auto-apply off the AI's change is reviewed")

        await fresh()
        r = await say("rows are a joke today", ["Rows are too light, so I'll bump them to 120 so they count.",
                      "Heavier rows.\n" + BLOCK([{"op":"update","exercise":"Seated cable row","weight":120,"unit":"lb","sets":3}])])
        s = json.loads(await st())
        assert open_w(s, R) == [".120"] * 3 and "Nothing was changed" not in r and "couldn" not in r, (r, s)
        print("  ok a reply that promises a change without the block is asked once more; the block is applied, not called a failure")

        await say("swap my curls for something easier on the elbows", "Hammer curls.\n" + BLOCK([{"op":"replace","from":"Dumbbell curl","to":"Hammer curl"}]))
        await fresh(auto=False)
        await say("my elbows hate curls today", "Try hammer curls.\n" + BLOCK([{"op":"replace","from":"Dumbbell curl","to":"Hammer curl"}]))
        await page.locator("#sheet [data-act=close]").first.click()
        before = await st()
        await say("ok which is better for my elbows though", "Hammer curls keep the wrist neutral.")
        assert await st() == before, "a question that starts with 'ok' never confirms a waiting change"
        print("  ok 'ok, which is better…?' is a question, not a yes")

        await fresh()
        before = await st()
        await say("what's my best row ever?", "Your best row is 100 lb. You could push it today.\n" + BLOCK([{"op":"prescribe","exercise":"Seated cable row","load":"110 lb"}]))
        assert await st() == before, "a question never changes the workout on its own"
        if await page.locator("#sheet").count(): await page.locator("#sheet [data-act=close]").first.click()
        print("  ok a question's change block is reviewed, never applied on its own")

        await fresh()
        await say("drop curls", None)
        s = json.loads(await st()); assert ex(s, C)[1] != "", s
        await say("ok my elbows are fine, put my curls back", "Back in they go.\n" + BLOCK([{"op":"add","exercise":"Dumbbell curl","sets":3,"reps":"12"}]))
        s = json.loads(await st()); assert ex(s, C)[1] == "" and len(sets(s, C)) == 3, s
        await say("throw one more set on rows for me", "One more set.\n" + BLOCK([{"op":"add","exercise":"Seated cable row","sets":1}]))
        s = json.loads(await st()); assert len(sets(s, R)) == 4, s
        print("  ok the AI's add for a removed lift puts it back; for a lift still here it adds the sets")
        await say("I'll finish bench at the end today", "Bench goes last.\n" + BLOCK([{"op":"move","exercise":"Barbell bench press","position":"last"}]))
        s = json.loads(await st()); assert s["ex"][-1][0] == B, s["ex"]
        assert "remainingLoads" in calls[-1]["system"], "the AI sees the weights set on unfinished sets"
        print("  ok a lift already underway can be moved; the AI sees the unfinished sets' weights")

        r = await say("remember that I hate lunges")
        assert await page.locator("[data-act=coachChangeConfirm]").count() >= 1, r
        await say("hm no, I'll stick with what we have", "No problem.")
        await say("ok")
        mem = await page.evaluate("async()=>(await RWDB.get('kv','state')).coachMemory||[]")
        assert not any("lunges" in m["text"] for m in mem), mem
        print("  ok 'hm no, I'll stick with upper' declines the waiting change")

        n0 = len(calls)
        r = await say("can you change my plan?")
        assert len(calls) == n0 and "What should change" in r, r
        print("  ok a bare 'can you change my plan?' gets examples on-device, no AI call")
        assert not errors, errors
    print("PASS the AI coach handles what the device doesn't recognize, and the app applies, verifies and reports its changes")
asyncio.run(main())
