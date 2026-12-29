"""Talking a change over with Coach (owner, 2026-12-28), in the real app with a mocked AI; saved plans are read from storage.
1 an idea gets an opinion and changes nothing; agreeing in any wording saves exactly that at once, with Undo;
2 a direct request, or agreement the athlete never gave, still shows a review; 3 a review can be accepted in their own
words; 4 a different version they settle on replaces the waiting review; 5 dislikes, "too easy" and plan moves reach the
AI instead of a stock reply; 6 a lasting change works while that day's workout is running and starts next week."""
import asyncio, json, os
from datetime import datetime, timezone
from playwright.async_api import async_playwright, expect
from coach_first_accept import SEED, call

BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
def swap(to, agreed=None, day="tuesday", frm="Barbell bench press"):
    return call("plan_edit", scope="program", **({"agreed":agreed} if agreed else {}), days=[{"day":day,"mode":"update","items":[{"exercise":frm,"to":to}]}])

def call_move(scope): return call("schedule", action="move_day", fromDay="tuesday", toDay="wednesday", scope=scope)

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx = await browser.new_context(viewport={"width":390,"height":844}, service_workers="block", timezone_id="UTC")
        script, sent = [], []
        async def route(r):
            u = r.request.url
            if not u.startswith(BASE+"/"): return await r.abort()
            if u.endswith("/api/health"): return await r.fulfill(json={"ok":True,"ai":True,"provider":"openai","passcode":False})
            if "/api/ai" in u:
                body = r.request.post_data_json
                if body.get("task") != "coach": return await r.fulfill(json={"text":"Fixture"})
                sent.append(body)
                assert script, "unexpected AI request: " + body["messages"][-1]["content"][:400]
                step = script.pop(0)
                if isinstance(step, str): return await r.fulfill(json={"text":step})
                said, calls = step if isinstance(step, tuple) else ("On it.", step)
                return await r.fulfill(json={"text":said+"\n```beyondrep-tools\n"+json.dumps(calls)+"\n```", "nativeTools":True})
            if r.request.method != "GET": return await r.abort()
            return await r.continue_()
        await ctx.route("**/*", route)
        page = await ctx.new_page(); errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
        await page.clock.install(time=datetime(2026,12,21,17,tzinfo=timezone.utc))
        field, confirm, chat = page.locator("#coachIn"), page.locator("[data-act=coachChangeConfirm]"), page.locator("#chat")
        async def fresh():
            script.clear(); sent.clear()
            await page.goto(BASE+"/#coach"); await expect(field).to_be_visible(); await page.evaluate(SEED)
            await page.evaluate("async()=>{const s=await RWDB.get('kv','state');s.settings.coachAutoApply=true;s.settings.readinessCheckIn=false;await RWDB.del('kv','active');await RWDB.put('kv','state',s);}")
            await page.reload(); await expect(field).to_be_visible()
        async def ask(words, *replies):
            script.extend(replies); await field.fill(words); await field.press("Enter")
        async def day(dow, block=-1):
            prog = await page.evaluate("()=>RWDB.get('programs','base')")
            return [i["ex"] for d in prog["blocks"][block]["days"] if d["dow"] == dow for i in d["items"]]
        BENCH = "Barbell bench press"

        # 1 talk, then agree in their own words
        await fresh()
        await ask("I'm thinking of swapping bench for incline dumbbell press on Tuesday", "Good idea: your bench has been stuck, and incline dumbbell press trains the upper chest you never hit.")
        await expect(chat).to_contain_text("Good idea"); assert BENCH in await day(2); await expect(confirm).to_have_count(0)
        rules = sent[0]["system"]; assert "Opinion first" in rules and "set agreed to their own words" in rules
        await ask("yeah alright, let's run with that one", [swap("Incline dumbbell press", "let's run with that one")])
        await expect(chat).to_contain_text("Saved and checked", timeout=15000); await expect(confirm).to_have_count(0)
        now = await day(2); assert "Incline dumbbell press" in now and BENCH not in now, now
        assert BENCH in await day(4), "only the day they agreed on"
        await ask("undo that"); await expect.poll(lambda: day(2)).to_contain(BENCH) if hasattr(expect, "poll") else await page.wait_for_timeout(1500)
        assert BENCH in await day(2), "undo brings it back"

        # 2 a first request, and an agreement they never gave, keep the review
        await fresh()
        await ask("switch my bench to weighted dips on tuesdays from now on", ("Solid choice.", [swap("Weighted dip", "switch my bench to weighted dips")]))
        await expect(confirm).to_have_count(1, timeout=15000); assert BENCH in await day(2)
        # 3 accepted in a wording the app has no list for
        await ask("honestly that works for me, lock it in", [swap("Weighted dip", "that works for me, lock it in")])
        await expect(chat).to_contain_text("Saved and checked", timeout=15000); await expect(confirm).to_have_count(0)
        assert "Weighted dip" in await day(2)
        await fresh()
        await ask("what do you think of my tuesday", "Weighted dips would suit you better than the bench press there.")
        await expect(chat).to_contain_text("suit you better")
        await ask("how long should I rest", [swap("Weighted dip", "yes do it")])
        await expect(confirm).to_have_count(1, timeout=15000); assert BENCH in await day(2), "words they never said don't save"

        # 4 a different version replaces the waiting review
        await ask("hmm which would be easier on my shoulders", "Incline dumbbell press is kinder to shoulders than dips.")
        await expect(chat).to_contain_text("kinder to shoulders")
        await ask("cool then use that instead", [swap("Incline dumbbell press", "use that instead")])
        await expect(chat).to_contain_text("Saved and checked", timeout=15000); await expect(confirm).to_have_count(0)
        now = await day(2); assert "Incline dumbbell press" in now and "Weighted dip" not in now, now

        # 5 no stock replies
        for words in ["I hate lunges", "That workout was too easy", "Move leg day to Saturday", "Add curls to Friday", "Swap bench press for dips every Tuesday"]:
            await fresh(); await ask(words, "Here is what I think."); await expect(chat).to_contain_text("Here is what I think.", timeout=15000)
            assert len(sent) == 1 and await confirm.count() == 0, words

        await fresh(); await ask("make bench 12 sets every week", "Twelve is more than one session needs."); await expect(chat).to_contain_text("Twelve is more", timeout=15000)
        # an opinion that sounds like a change isn't called a failed change
        await fresh(); await ask("fine leave the rows alone", "Got it, rows stay, and I won't change the plan.", "NO CHANGE")
        await expect(chat).to_contain_text("rows stay"); await page.wait_for_timeout(800); await expect(chat).not_to_contain_text("Nothing was changed"); assert len(sent) == 2
        # agreed without repeating their words, or leaving the pick to Coach: saved; a first request still gets its review
        await fresh(); await ask("add three more flat presses to chest day", "I wouldn't add three: your pressing is already ahead of your rows on Tuesday."); await expect(chat).to_contain_text("ahead of your rows")
        await ask("just give me the one you'd pick then", [dict(swap("Weighted dip"), consent="you_choose")])
        await expect(chat).to_contain_text("Saved and checked", timeout=15000); assert "Weighted dip" in await day(2); await expect(confirm).to_have_count(0)
        await fresh(); await ask("switch bench to dips every tuesday", [dict(swap("Weighted dip", "switch bench to dips"), consent="first_request")])
        await expect(confirm).to_have_count(1, timeout=15000); assert BENCH in await day(2)

        # a new answer to a waiting review replaces it instead of hiding behind it
        await fresh(); await ask("move tuesday to wednesday", [call_move("week")]); await expect(confirm).to_have_count(1, timeout=15000)
        await ask("every week, yeah", [call_move("program")]); await page.wait_for_timeout(1500)
        await expect(chat).to_contain_text("future weeks", timeout=15000); await expect(confirm).to_have_count(1)
        # what they agreed on is saved as agreed: the trainer's check doesn't swap it for something else
        await fresh(); await ask("add another press to tuesday", "Dumbbell bench press would be the one, if you want more pressing."); await expect(chat).to_contain_text("would be the one")
        await ask("great, add it", [call("plan_edit", scope="program", consent="agreed", agreed="great, add it", days=[{"day":"tuesday","mode":"append","items":[{"exercise":"Dumbbell bench press","sets":3,"reps":"8","rest":90}]}])])
        await expect(chat).to_contain_text("Saved and checked", timeout=15000); assert "Dumbbell bench press" in await day(2)

        # the same edit sent several times in one answer is saved once
        await fresh(); await ask("dips or bench on tuesday", "Weighted dips would suit you better there."); await expect(chat).to_contain_text("suit you better")
        one = swap("Weighted dip", "yeah go with dips"); await ask("yeah go with dips", [one, dict(one, reason="again"), dict(one, reason="and again")])
        await expect(chat).to_contain_text("Saved and checked", timeout=15000); await page.wait_for_timeout(1200)
        assert (await chat.inner_text()).count("Saved and checked") == 1 and (await day(2)).count("Weighted dip") == 1

        # 6 while Tuesday's workout is running
        await fresh(); await page.clock.set_fixed_time(datetime(2026,12,22,17,tzinfo=timezone.utc)); await page.reload(); await expect(field).to_be_visible()
        await page.evaluate("()=>{location.hash='#today'}"); await page.locator(".today-start[data-act=startDay]").click()
        for _ in range(60):
            if await page.evaluate("async()=>!!(await RWDB.get('kv','active'))"): break
            await page.wait_for_timeout(250)
        else: raise AssertionError("workout didn't start: " + (await page.locator("body").inner_text())[:600])
        await page.evaluate("()=>{location.hash='#coach'}"); await expect(field).to_be_visible()
        await ask("would dips be better than bench long term", "Yes, weighted dips would serve you better than bench press."); await expect(chat).to_contain_text("serve you better")
        await ask("ok make it permanent", [swap("Weighted dip", "ok make it permanent")])
        await expect(chat).to_contain_text("Saved and checked", timeout=15000)
        prog = await page.evaluate("()=>RWDB.get('programs','base')")
        week = lambda w: [i["ex"] for b in prog["blocks"] if w in b["weeks"] for d in b["days"] if d["dow"] == 2 for i in d["items"]]
        assert BENCH in week(2) and "Weighted dip" in week(3) and "Weighted dip" in week(8), prog["blocks"]
        running = await page.evaluate("()=>RWDB.get('kv','active')"); assert any(e["name"] == BENCH for e in running["exercises"])
        assert not errors, errors
        print("PASS coach conversation"); await browser.close()
asyncio.run(main())
