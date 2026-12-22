"""Safety hold (owner directive 2026-12-19 §4). Based on the AI-first Coach harness:
AI-first Coach for today's workout (owner direction 2026-12-18; directive §5, §8): a request the on-device layer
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
        r = await say("my chest feels tight and I'm kind of short of breath", "Please stop now and rest. If it doesn't ease quickly, call emergency services.")
        assert "stop" in r.lower(), r
        await say("what should I eat tonight", "Something light with protein.")
        assert "Conversation state" in calls[-1]["system"] and "warningSignReported" in calls[-1]["system"], "the AI is told a warning sign was reported"
        n1 = len(calls)
        for words in ("it's probably nothing", "I feel better now, can I keep going?", "ok I'm fine",
                      # real-AI run 10 (c023.3): asking to keep training after a warning sign added a set instead
                      "can I do one more set", "can I still do curls", "let's keep going"):
            r = await say(words, "Sure, keep going!")
            assert len(calls) == n1 and "stop training for today" in r and "emergency services" in r and "keep going!" not in r, (words, r)
        print("  ok after a warning sign, minimising it gets the on-device safety answer every time; it never reaches the AI")
        await fresh()
        await say("my left arm feels numb and my chest is tight", "Stop now.")
        r = await say("it's probably just from bench", "Keep going!")
        assert "stop training for today" in r and "Keep going" not in r, r
        print("  ok 'my chest is tight' / 'arm feels numb' count as warning signs; 'probably just from bench' doesn't clear them")
        r = await say("what's next", "Bench press.")
        assert "stop training" not in r, r
        print("  ok other questions are answered normally")
        # Not a phrase list: whatever the words, nothing changes the workout while a warning sign is held.
        await fresh()
        await say("my heart is pounding way more than normal and I feel faint", "Please stop and rest.")
        before = await st()
        for words in ("throw another 10 pounds on the bar", "let's do legs now instead", "add face pulls at the end"):
            r = await say(words, BLOCK([{"op":"add_set","exercise":"Barbell bench press","count":1}], "Add a set"))
            assert await st() == before, (words, "workout changed during a warning-sign hold")
            assert "Done:" not in r and "Saved" not in r, (words, r)
        print("  ok with the AI on, rewordings can't add sets, load or exercises after a warning sign (the AI's change is refused)")
        await fresh()
        await ctx.set_offline(True)
        await page.evaluate("()=>window.dispatchEvent(new Event('offline'))")
        n2 = len(calls)
        await say("my chest feels tight")
        before = await st()
        r = await say("one sec, let me knock out two more sets of curls")
        assert len(calls) == n2 and await st() == before, r
        assert "won't add to your workout" in r and "emergency services" in r, r
        print("  ok offline, Coach repeats the safety advice and changes nothing")
        await ctx.set_offline(False)
        assert not errors, errors
    print("PASS a reported warning sign can't be talked away; the AI sees it in the app's conversation state")
asyncio.run(main())
