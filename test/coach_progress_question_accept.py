"""Owner report 2026-12-28 (screenshots): "How am I doing so far?" got a canned reply, and "How am I progressing?" showed
"On it." then "availableMinutes must be between 10 and 180." The AI is mocked with the blank-filled call it really sends."""
import asyncio, json, os
from playwright.async_api import async_playwright
src = open(os.path.join(os.path.dirname(__file__), "coach_matrix_accept.py")).read().split("SCENARIOS = [")[0]
exec(src)
BLANK = {"tool": "beyondrep_coach_analyze", "mode": "performance_review", "availableMinutes": 0, "maxMinutes": 0, "days": 0, "daysPerWeek": 0,
         "runningGoal": "", "limitations": [], "decision": {"topic": "", "recommendation": ""}}
CALL = "```beyondrep-tools\n" + json.dumps({"calls": [BLANK]}) + "\n```"

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx = await b.new_context(viewport={"width": 890, "height": 626}, service_workers="block")
        calls, replies = [], []
        async def lb(r):
            u = r.request.url
            if not u.startswith(BASE + "/"): return await r.abort()
            if u.endswith("/api/health"): return await r.fulfill(json={"ok": True, "ai": True, "provider": "openai", "passcode": False})
            if "/api/ai" in u:
                calls.append(json.loads(r.request.post_data or "{}")); return await r.fulfill(json={"text": replies.pop(0) if replies else ""})
            return await r.continue_()
        await ctx.route("**/*", lb)
        page = await ctx.new_page(); errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
        await page.goto(BASE + "/#today"); await page.wait_for_function(READY); await page.evaluate(SEED, True)
        await page.evaluate("""async()=>{const s=await RWDB.get('kv','state');Object.assign(s.settings,{aiConsent:true,aiConsentProvider:'openai'});await RWDB.put('kv','state',s);await RWDB.del('kv','active')}""")
        await page.reload(); await page.wait_for_function(READY); await page.goto(BASE + "/#coach"); await page.locator("#coachIn").wait_for()
        async def say(words, *ai):
            replies[:] = ai; n = await page.locator("#chat .msg.a").count()
            await page.locator("#coachIn").fill(words); await page.locator("#coachIn").press("Enter")
            await page.wait_for_function("n=>document.querySelectorAll('#chat .msg.a').length>n&&!document.querySelector('#chat .spin')", arg=n, timeout=15000)
            await page.wait_for_timeout(900)
            return " // ".join([await page.locator("#chat .msg.a").nth(i).inner_text() for i in range(n, await page.locator("#chat .msg.a").count())])
        for words in ("How am I doing so far?", "How am I progressing?"):
            n = len(calls); answer = "Your bench is trending up and you have been consistent."
            said = await say(words, CALL, answer)
            assert len(calls) - n >= 2, (words, "the question reaches the AI, which gets the analysis back")
            assert any("APP DATA" in m["content"] and "performance_review" in m["content"] for m in calls[n + 1]["messages"] if isinstance(m.get("content"), str)), calls[n + 1]["messages"][-1]
            assert answer in said, said
            for bad in ("availableMinutes", "On it.", "isn’t a workout in progress", "must be between"): assert bad.lower() not in said.lower(), said
        # A refusal written for the AI is never shown as code.
        said = await say("Log my next set please", "```beyondrep-tools\n" + json.dumps({"calls": [{"tool": "coach_analyze", "mode": "decision_history", "availableMinutes": 3, "decision": {"topic": "Bench", "recommendation": "Hold"}, "fatigueLevel": "extreme"}]}) + "\n```")
        assert "fatigueLevel" not in said and "nothing changed" in said, said
        assert await page.evaluate("typeof RWViewportSettle.active.settle") == "function"
        assert not errors, errors
        await page.screenshot(path=os.environ.get("SHOT", "/tmp/progress.png")); await b.close()
    print("PASS Coach answers progress questions from the analysis, with no canned reply or internal error")
asyncio.run(main())
