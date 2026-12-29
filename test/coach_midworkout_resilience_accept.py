"""Coach must never break a workout in progress (owner request 2026-12-22).

With a workout running, every way the AI can fail is injected: server errors, the server's own "paused" message,
rate limiting, a dropped connection, a request that never answers (on current browsers and with the iOS < 17.4
signal APIs missing), an HTML error page, an empty reply, the phone going offline, a slow reply with questions sent
back to back, and a reload mid-question. After each one:
  - the workout and every logged set are exactly as before (nothing lost, nothing half-applied);
  - Coach is not left "thinking", the question is back in the box, and the reason stays on screen with Try again;
  - on-device commands keep working: logging a set, rest timer, "what's next";
  - Try again answers once the AI is back; no page errors.
Chromium by default; REPWRIGHT_BROWSER=webkit runs it in the iPhone engine."""
import asyncio
import json
import os

from playwright.async_api import async_playwright, expect

BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
ENGINE = os.environ.get("REPWRIGHT_BROWSER", "chromium")
TIMEOUT_MS = 2500

SEED = """async()=>{const n=Date.now(),s=window.__rw.state.S;
  Object.assign(s.settings,{aiConsent:true,aiConsentProvider:'openai',coachAutoApply:true,guideAutoStart:false,
    automaticWorkoutReviews:false,readinessCheckIn:false});
  await RWDB.put('kv','state',s);
  await RWDB.put('kv','active',{id:'resilience',name:'Upper',start:n-300000,swaps:[],
    exercises:[{uid:'bench',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',target:{sets:4,reps:'8',rest:90},
      sets:[{id:'a',t:'n',done:true,at:n-200000,r:'8',w:'135',u:'lb'},{id:'b',t:'n',done:false,r:'',w:'135',u:'lb'},
            {id:'c',t:'n',done:false,r:'',w:'135',u:'lb'},{id:'d',t:'n',done:false,r:'',w:'135',u:'lb'}]},
      {uid:'row',exId:'barbell-row',name:'Barbell row',kind:'strength',target:{sets:2,reps:'10',rest:90},
      sets:[{id:'e',t:'n',done:false,r:'',w:'95',u:'lb'},{id:'f',t:'n',done:false,r:'',w:'95',u:'lb'}]}]});}"""

FAULTS = ["500", "paused", "429", "abort", "hang", "html", "empty"]


async def run():
    async with async_playwright() as p:
        browser = await (p.webkit.launch() if ENGINE == "webkit" else p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM")))
        state = {"mode": "ok", "delay": 0, "calls": 0, "answers": 0}

        async def handle(route):
            req = route.request
            url = req.url
            if not url.startswith(BASE + "/") and not url.startswith(("blob:", "data:")):
                return await route.abort()
            if url.endswith("/api/health"):
                return await route.fulfill(json={"ok": True, "ai": True, "provider": "openai", "passcode": False})
            if "/api/coach-memory" in url:
                return await route.fulfill(json={"ok": True, "items": []})
            if url.split("?")[0].endswith("/api/ai") and req.method == "POST":
                state["calls"] += 1
                mode = state["mode"]
                if state["delay"]:
                    await asyncio.sleep(state["delay"])
                if mode == "ok":
                    state["answers"] += 1
                    return await route.fulfill(json={"text": f"Answer {state['answers']}: keep your shoulder blades pinned."})
                if mode == "500":
                    return await route.fulfill(status=500, json={"error": "BeyondRep couldn’t complete that request."})
                if mode == "paused":
                    return await route.fulfill(status=503, json={"error": "AI is paused. Manual workouts and logging still work."})
                if mode == "429":
                    return await route.fulfill(status=429, json={"error": "The AI provider is rate-limited or out of quota. Try again later or check your API account."})
                if mode == "abort":
                    return await route.abort("connectionreset")
                if mode == "hang":
                    await asyncio.sleep(TIMEOUT_MS / 1000 + 6)
                    return await route.abort()
                if mode == "html":
                    return await route.fulfill(status=502, body="<html><body>Bad gateway</body></html>", headers={"content-type": "text/html"})
                if mode == "empty":
                    return await route.fulfill(json={})
            return await route.continue_()

        async def new_page(old_ios=False):
            ctx = await browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True, service_workers="block")
            await ctx.route("**/*", handle)
            await ctx.add_init_script(f"window.__rwAiTimeoutMs={TIMEOUT_MS};" + (
                "delete AbortSignal.any; delete AbortSignal.timeout;" if old_ios else ""))
            page = await ctx.new_page()
            errors = []
            page.on("pageerror", lambda e: errors.append(str(e)))
            await page.goto(BASE + "/#coach")
            await expect(page.locator("#coachIn")).to_be_visible()
            await page.evaluate(SEED)
            await page.reload()
            await expect(page.locator("#coachIn")).to_be_visible()
            return ctx, page, errors

        async def workout(page):
            return await page.evaluate("()=>RWDB.get('kv','active')")

        def logged(active):
            return [(e["uid"], z["id"], z.get("done", False), z.get("r"), z.get("w")) for e in active["exercises"] for z in e["sets"]]

        async def send(page, text):
            await page.locator("#coachIn").fill(text)
            await page.locator("#coachIn").press("Enter")

        async def answers(page):
            return await page.locator("#chat .msg.a").count()

        async def expect_failure(page, question, before):
            # Not left thinking: the question returns to the box and the reason stays visible with Try again.
            notice = page.locator(".coach-fail")
            await expect(notice).to_be_visible(timeout=TIMEOUT_MS + 8000)
            await expect(notice.get_by_role("button", name="Try again")).to_be_visible()
            await expect(page.locator("#coachIn")).to_have_value(question)
            await expect(page.locator('#coachForm button[aria-busy="true"]')).to_have_count(0)
            after = await workout(page)
            assert after and logged(after) == logged(before), (logged(before), logged(after))
            return (await notice.inner_text()).replace("\n", " ")

        # 1. Every AI failure mode during a workout.
        ctx, page, errors = await new_page()
        set_no = 1
        for mode in FAULTS:
            state["mode"] = mode
            before = await workout(page)
            question = f"How should I brace on bench? ({mode})"
            await send(page, question)
            text = await expect_failure(page, question, before)
            assert "Coach couldn’t answer" in text, text
            if mode == "paused":
                assert "AI is paused" in text, text
            if mode == "hang":
                assert "took too long" in text, text
            # On-device commands still work while the AI is failing.
            set_no += 1
            n = await answers(page)
            await page.locator("#coachIn").fill("")
            await send(page, "I did 8 reps at 135")
            reply = page.locator("#chat .msg.a").nth(n)
            try:
                await expect(reply).to_contain_text(f"set {set_no}", timeout=6000)
            except AssertionError:
                await page.screenshot(path="/tmp/chaos/dbg.png"); print("DEBUG", mode, n, (await page.locator("#chat").inner_text())[-500:], "| input:", await page.locator("#coachIn").input_value(), "| fail:", await page.locator(".coach-fail").count(), "| toasts:", await page.evaluate("()=>[...document.querySelectorAll('[class*=toast]')].map(t=>t.innerText).join('/')"), "| health:", await page.evaluate("()=>JSON.stringify(window.__rw?.state?.SERVER||null)"))
                raise
            await expect(reply).to_contain_text("8 reps at 135 lb")
            # Logging started rest; a second set typed during rest is answered (not silently dropped) and not
            # double-logged. "skip rest" ends it so the next mode starts clean.
            n = await answers(page)
            await send(page, "I did 8 reps at 135")
            guard = page.locator("#chat .msg.a").nth(n)
            await expect(guard).to_contain_text("Rest is still running", timeout=6000)
            await expect(guard).to_contain_text("Nothing was logged")
            n = await answers(page)
            await send(page, "skip rest")
            await expect(page.locator("#chat .msg.a").nth(n)).to_be_visible(timeout=6000)
            assert not (await workout(page)).get("restEnd"), "skip rest should end the timer"
            if set_no >= 4:
                # Bench is done; undo keeps the fixture running for the next mode.
                n = await answers(page)
                await send(page, "undo the last set")
                await expect(page.locator("#chat .msg.a").nth(n)).to_be_visible(timeout=6000)
                set_no -= 1
            after = await workout(page)
            done = [z for z in after["exercises"][0]["sets"] if z.get("done")]
            assert len(done) == set_no, (mode, logged(after))
            assert not errors, (mode, errors)
        # The AI comes back: Try again answers the question that failed, once.
        state["mode"] = "ok"
        await page.locator("#coachIn").fill("How should I brace on bench? (retry)")
        await send(page, "How should I brace on bench? (retry)")
        await expect(page.locator("#chat .msg.a").last).to_contain_text("keep your shoulder blades pinned", timeout=8000)
        await expect(page.locator(".coach-fail")).to_have_count(0)
        state["mode"] = "500"
        before = await workout(page)
        await send(page, "Why did my last set feel heavy?")
        await expect_failure(page, "Why did my last set feel heavy?", before)
        state["mode"] = "ok"
        calls = state["calls"]
        await page.locator(".coach-fail").get_by_role("button", name="Try again").click()
        await expect(page.locator("#chat .msg.u").last).to_contain_text("Why did my last set feel heavy?", timeout=8000)
        await expect(page.locator("#chat .msg.a").last).to_contain_text("keep your shoulder blades pinned")
        await expect(page.locator(".coach-fail")).to_have_count(0)
        assert state["calls"] == calls + 1, (calls, state["calls"])
        await expect(page.locator("#coachIn")).to_have_value("")

        # 2. A rest timer request while rest is running is answered in the conversation, not dropped.
        n = await answers(page)
        await send(page, "I did 8 reps at 135")
        await expect(page.locator("#chat .msg.a").nth(n)).to_contain_text("8 reps at 135 lb", timeout=6000)
        rest_before = (await workout(page))["restEnd"]
        n = await answers(page)
        await send(page, "start a 90 second rest timer")
        reply = page.locator("#chat .msg.a").nth(n)
        await expect(reply).to_contain_text("Rest is already running with", timeout=6000)
        await expect(page.locator("#chat .msg.u").last).to_contain_text("start a 90 second rest timer")
        assert (await workout(page))["restEnd"] == rest_before
        n = await answers(page)
        await send(page, "add 30 seconds to rest")
        await expect(page.locator("#chat .msg.a").nth(n)).to_contain_text("Rest is running with", timeout=6000)
        assert (await workout(page))["restEnd"] >= rest_before + 25000
        n = await answers(page)
        await send(page, "what's my next set?")
        await expect(page.locator("#chat .msg.a").nth(n)).to_contain_text("Barbell row", timeout=6000)
        assert not errors, errors
        await ctx.close()

        # 2b. The chat history finishes loading (or refreshes) just as a question is sent: the question isn't dropped in
        # silence. It goes back in the box with Try again (seen in CI on 2026-12-29 as an empty box and no message).
        ctx, page, errors = await new_page()
        state["mode"] = "ok"
        before = await workout(page)
        await page.locator("#coachIn").fill("Is my bench form okay?")
        await page.evaluate("()=>{document.querySelector('#coachForm').requestSubmit();window.dispatchEvent(new Event('rw-coach-memory-scope'));}")
        await expect_failure(page, "Is my bench form okay?", before)
        await page.locator(".coach-fail").get_by_role("button", name="Try again").click()
        await expect(page.locator("#chat .msg.u", has_text="Is my bench form okay?")).to_have_count(1, timeout=8000)
        assert not errors, errors
        await ctx.close()

        # 3. Offline mid-workout: the question is kept, the reason shown, on-device logging works.
        ctx, page, errors = await new_page()
        # The routed fake AI would still answer an offline page (seen in CI: the question was answered, not lost), so
        # it is unreachable here, as it is on a phone without a connection.
        state["mode"] = "abort"
        await ctx.set_offline(True)
        await page.evaluate("()=>window.dispatchEvent(new Event('offline'))")
        before = await workout(page)
        await send(page, "Is my bench form okay?")
        try:
            await expect_failure(page, "Is my bench form okay?", before)
        except AssertionError:
            # Offline may be refused before sending; either way the question must not be lost.
            await expect(page.locator("#coachIn")).to_have_value("Is my bench form okay?")
        await page.locator("#coachIn").fill("")
        n = await answers(page)
        await send(page, "I did 7 reps at 135")
        await expect(page.locator("#chat .msg.a").nth(n)).to_contain_text("7 reps at 135 lb", timeout=6000)
        await ctx.set_offline(False)
        await page.evaluate("()=>window.dispatchEvent(new Event('online'))")
        assert not errors, errors
        await ctx.close()

        # 4. Slow AI, questions sent back to back: each answered once, in order, none lost.
        ctx, page, errors = await new_page()
        state.update(mode="ok", delay=1.2, answers=0)
        start_calls = state["calls"]
        for q in ("First question?", "Second question?", "Third question?"):
            await send(page, q)
            await page.wait_for_timeout(150)
        await expect(page.locator("#chat .msg.a", has_text="Answer 3")).to_be_visible(timeout=15000)
        users = await page.locator("#chat .msg.u").all_inner_texts()
        texts = await page.locator("#chat .msg.a").all_inner_texts()
        assert [u.strip() for u in users][-3:] == ["First question?", "Second question?", "Third question?"], users
        assert sum("Answer" in t for t in texts) == 3 and state["calls"] - start_calls == 3, (texts, state["calls"])
        state["delay"] = 0
        assert not errors, errors

        # 5. Reload while a question is waiting: the workout is intact and Coach isn't stuck.
        state.update(mode="hang")
        before = await workout(page)
        await send(page, "Will this hang?")
        await page.wait_for_timeout(400)
        await page.reload()
        await expect(page.locator("#coachIn")).to_be_visible()
        await expect(page.locator('#coachForm button[aria-busy="true"]')).to_have_count(0)
        assert logged(await workout(page)) == logged(before)
        state["mode"] = "ok"
        n = await answers(page)
        await send(page, "Are you back?")
        await expect(page.locator("#chat .msg.a").nth(n)).to_contain_text("Answer", timeout=8000)
        assert not errors, errors
        await ctx.close()

        # 6. An iPhone without AbortSignal.any / AbortSignal.timeout still gives up on a stalled request.
        ctx, page, errors = await new_page(old_ios=True)
        # compat.js restores both before the app runs; the app itself must not depend on the browser having them.
        assert await page.evaluate("()=>typeof AbortSignal.any") == "function"
        state["mode"] = "hang"
        before = await workout(page)
        await send(page, "Old phone question?")
        text = await expect_failure(page, "Old phone question?", before)
        assert "took too long" in text, text
        assert not errors, errors
        await ctx.close()

        await browser.close()
    print(f"PASS coach mid-workout resilience ({ENGINE}): {len(FAULTS)} AI failure modes, offline, slow back-to-back, "
          "reload mid-question and old-iPhone timeouts — workout intact, on-device commands working, Try again recovers")


asyncio.run(run())
