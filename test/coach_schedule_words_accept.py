"""Plan and schedule from plain words without a workout running (AI Coach directive §10): "what does my week look
like", "what's my workout tomorrow", "what's my next workout" read the saved plan (this week's days, moved days,
not-logged days); "skip my workout on <day>" makes this week's day a rest day after a yes; "I missed yesterday's
workout, reschedule it" offers the Today card's choice; "change my split to push pull legs" offers the Builder;
"make all my workouts 45 minutes" offers the plan-wide time change. Date-independent. No AI call."""
import asyncio, json, os, re
from playwright.async_api import async_playwright
BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
READY = "()=>window.__brLaunch?.isReady()&&!!window.__rw?.state.S"
PLAN = "async()=>{const st=await RWDB.get('kv','state');return JSON.stringify({p:await RWDB.get('programs',st.activeProgramId),o:st.dayOverrides||{}})}"
DOWS = ["Mon","Tue","Wed","Thu","Fri","Sat","Sun"]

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
        await page.evaluate("async()=>{const s=await RWDB.get('kv','state')||JSON.parse(JSON.stringify(window.__rw.state.S));Object.assign(s,{imported:true,welcomeDismissed:true});s.settings.aiConsent=false;await RWDB.put('kv','state',s);await RWDB.del('kv','active').catch(()=>{});}")
        await page.reload(); await page.wait_for_function(READY)
        await page.goto(BASE+"/#import"); await page.wait_for_timeout(500); await page.click("text=Import plan"); await page.wait_for_timeout(800)
        # A plan someone has been on since last week, so this week's earlier unlogged days count as missed.
        await page.evaluate("""async()=>{const st=await RWDB.get('kv','state');const d=new Date();d.setDate(d.getDate()-7);
          st.planActivatedOn={...(st.planActivatedOn||{}),[st.activeProgramId]:d.toISOString().slice(0,10)};await RWDB.put('kv','state',st)}""")
        await page.reload(); await page.wait_for_function(READY)
        await page.goto(BASE+"/#coach"); await page.locator("#coachIn").wait_for()
        async def say(words):
            n = await page.locator("#chat .msg.a").count()
            await page.locator("#coachIn").fill(words); await page.locator("#coachIn").press("Enter")
            await page.wait_for_function("n=>document.querySelectorAll('#chat .msg.a').length>n", arg=n, timeout=10000)
            await page.wait_for_timeout(300)
            return await page.locator("#chat .msg.a").last.inner_text()
        plan0 = await page.evaluate(PLAN)

        r = await say("what does my week look like")
        rows = [l for l in r.split("\n") if re.match(r"^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)\b", l)]
        assert [x[:3] for x in rows] == DOWS and sum("(today)" in x for x in rows) == 1, r
        today_i = next(i for i, x in enumerate(rows) if "(today)" in x)
        assert all("(not logged)" not in x for x in rows[today_i:]), rows
        print("  ok the week read lists Monday to Sunday with today marked and only past days as not logged")
        assert (await say("what's my workout tomorrow")).split("\n")[-1].strip().startswith("Tomorrow:")
        r = await say("what's my next workout"); assert "Next:" in r, r
        assert await page.evaluate(PLAN) == plan0
        print("  ok 'what's my workout tomorrow' and 'what's my next workout' read the plan; nothing changes")

        ahead = [i for i in range(today_i + 1, 7) if not rows[i].endswith("Rest")]
        if ahead:
            day = {"Mon":"monday","Tue":"tuesday","Wed":"wednesday","Thu":"thursday","Fri":"friday","Sat":"saturday","Sun":"sunday"}[DOWS[ahead[0]]]
            r = await say(f"skip my workout on {day}")
            assert "PROPOSED CHANGE" in r and "rest day" in r and await page.evaluate(PLAN) == plan0, r[:300]
            await page.locator("[data-act=coachChangeConfirm]").last.click(); await page.wait_for_timeout(600)
            assert await page.evaluate(PLAN) != plan0, "saved after yes"
            print(f"  ok 'skip my workout on {day}' becomes a rest day this week only after a yes")
        else:
            print("  (no workout later this week to skip today)")

        missed = [x for x in rows[:today_i] if "(not logged)" in x and "Cardio" not in x]
        r = await say("I missed yesterday's workout, reschedule it")
        assert ("wasn’t logged" in r and await page.locator("[data-act=coachChoice]").count() >= 2) if missed else "don’t see a missed workout" in r, r
        print("  ok a missed workout gets 'do it today / skip it'", "(found one)" if missed else "(none this week)")
        r = await say("change my split to push pull legs"); assert "Workout Builder" in r and "Open the Builder" in r, r
        r = await say("make all my workouts 45 minutes"); assert "PROPOSED CHANGE" in r and "45 minutes" in r, r
        print("  ok a new split offers the Builder; 'make all my workouts 45 minutes' offers the plan-wide change")
        r = await say("cut every workout to 40 minutes"); assert "PROPOSED CHANGE" in r and "40 minutes" in r, r
        print("  ok 'cut every workout to 40 minutes' offers the same plan-wide change")
        assert not errors, errors
        assert not ai, ai
    print("PASS plan and schedule requests in plain words work on-device without a workout running")
asyncio.run(main())
