"""BR3-02 residual: Coach changes, manual logging, voice and a second window can't collide, double-apply or erase
each other. Two windows share one device store (same browser context). Synthetic data, paid network blocked."""
import asyncio, json, os, sys
from datetime import datetime, timezone
from playwright.async_api import async_playwright

BASE = os.environ.get("RW_BASE", "http://127.0.0.1:3187")
SRC = open(os.path.join(os.path.dirname(__file__), "coach_change_accept.py")).read()
SEED = SRC.split('SEED = """')[1].split('"""')[0]
ACTIVE = SRC.split('ACTIVE = """')[1].split('"""')[0]
class Fail(Exception): pass
def check(cond, label):
    if not cond: raise Fail(label)
    print("  ok", label)

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx = await browser.new_context(viewport={"width":390, "height":844}, timezone_id="UTC")
        # Both tabs must mean the same day when they say “yesterday”, even
        # if the actual CI run crosses midnight between their requests.
        fixture_time = datetime(2026, 12, 8, 16, tzinfo=timezone.utc)
        await ctx.route("**/*", lambda r: r.continue_() if r.request.url.startswith(BASE + "/") else r.abort())
        errors = []
        A = await ctx.new_page(); A.set_default_timeout(8000); A.on("pageerror", lambda e: errors.append("A " + str(e)[:150]))
        await A.clock.set_fixed_time(fixture_time)
        await A.goto(BASE); await A.wait_for_timeout(400); await A.evaluate(SEED); await A.evaluate(ACTIVE)
        await A.goto(BASE + "/#coach"); await A.reload(); await A.wait_for_timeout(800)
        B = await ctx.new_page(); B.set_default_timeout(8000); B.on("pageerror", lambda e: errors.append("B " + str(e)[:150]))
        await B.clock.set_fixed_time(fixture_time)
        await B.goto(BASE + "/#train"); await B.wait_for_timeout(900)
        db = lambda pg, expr: pg.evaluate(f"async()=>{{{expr}}}")
        last = lambda pg: pg.evaluate("()=>([...document.querySelectorAll('#chat .msg.a')].at(-1)||{}).innerText||''")
        async def say(pg, text):
            await pg.locator("#coachIn").fill(text); await pg.locator("#coachForm button.pri").click(); await pg.wait_for_timeout(700)
            return await last(pg)

        print("Workout in progress")
        await say(A, "change my remaining row sets to 155 lb for 10")
        act = await db(B, "return await RWDB.get('kv','active')")
        ei = next(i for i, e in enumerate(act["exercises"]) if e["exId"] == "barbell-bent-over-row")
        await B.evaluate("async()=>{document.querySelectorAll('.train-more,.phase-fold').forEach(d=>d.open=true);for(let i=0;i<40;i++){const b=document.querySelector('.exc-fold[aria-expanded=false]');if(!b)break;b.click();await new Promise(r=>setTimeout(r,30));}}")
        await B.locator(f'input[data-ei="{ei}"][data-si="0"][data-in="w"]').fill("135")
        await B.locator(f'input[data-ei="{ei}"][data-si="0"][data-in="r"]').fill("8")
        await B.locator(f'[data-act=doneSet][data-ei="{ei}"][data-si="0"]').click(); await B.wait_for_timeout(500)
        await A.locator("[data-act=coachChangeConfirm]").last.click(); await A.wait_for_timeout(800)
        row = next(e for e in (await db(A, "return await RWDB.get('kv','active')"))["exercises"] if e["exId"] == "barbell-bent-over-row")
        said = await A.evaluate("()=>[...document.querySelectorAll('#chat .msg.a')].slice(-3).map(m=>m.innerText).join(' ')")
        check("Nothing was saved because the records changed" in said and row["sets"][0]["done"] and row["sets"][0]["w"] == "135", "a set logged in another window beats a stale Coach change")
        check(await A.locator("[data-act=coachChangeConfirm]").count() >= 1 and "Completed sets stay as logged" in said, "Coach re-offers the change against the latest workout")
        await say(A, "change my remaining row sets to 155 lb for 10")
        await A.evaluate("()=>{const b=[...document.querySelectorAll('[data-act=coachChangeConfirm]')].at(-1); b.click(); b.click(); b.click();}")
        await A.wait_for_timeout(900)
        act = await db(A, "return await RWDB.get('kv','active')")
        check(len(act.get("adjustLog", [])) == 1, "triple-tapped confirm applies once")
        await say(A, "change my remaining row sets to 165 lb for 8")
        v = await A.evaluate("()=>Promise.all([window.__rw.coachVoiceChange('yes',{confirm:true}),window.__rw.coachVoiceChange('yes',{confirm:true})])")
        check([x.get("saved") for x in v] == [True, False] and len((await db(A, "return await RWDB.get('kv','active')"))["adjustLog"]) == 2, "two simultaneous spoken yeses apply once")
        # A workout write in flight: the proposal survives and a second yes works.
        await say(A, "change my remaining row sets to 175 lb for 6")
        await A.evaluate("()=>{window.__rw.__hold=RWDB.compareAndPutActive; RWDB.compareAndPutActive=(...a)=>new Promise(r=>setTimeout(()=>r(window.__rw.__hold(...a)),600));}")
        ei2 = next(i for i, e in enumerate((await db(A, "return await RWDB.get('kv','active')"))["exercises"]) if e["exId"] == "dumbbell-lateral-raise")
        await A.goto(BASE + "/#train"); await A.wait_for_timeout(500)
        await A.evaluate("async()=>{document.querySelectorAll('.train-more,.phase-fold').forEach(d=>d.open=true);for(let i=0;i<40;i++){const b=document.querySelector('.exc-fold[aria-expanded=false]');if(!b)break;b.click();await new Promise(r=>setTimeout(r,30));}}"); await A.locator(f'input[data-ei="{ei2}"][data-si="0"][data-in="w"]').fill("20"); await A.locator(f'input[data-ei="{ei2}"][data-si="0"][data-in="r"]').fill("12")
        await A.locator(f'[data-act=doneSet][data-ei="{ei2}"][data-si="0"]').click()
        v = await A.evaluate("()=>window.__rw.coachVoiceChange('yes',{confirm:true})")
        await A.wait_for_timeout(900)
        await A.evaluate("()=>{RWDB.compareAndPutActive=window.__rw.__hold;}")
        check(not v["saved"] and v["pending"], "a change that meets an in-flight set save isn't applied over it")
        v = await A.evaluate("()=>window.__rw.coachVoiceChange('yes',{confirm:true})")
        check(not v["saved"] and "checked again with the latest version" in v["text"] and v["pending"], "Coach re-checks the request against the new set and asks again")
        v = await A.evaluate("()=>window.__rw.coachVoiceChange('yes',{confirm:true})")
        act = await db(A, "return await RWDB.get('kv','active')")
        raise_ = next(e for e in act["exercises"] if e["exId"] == "dumbbell-lateral-raise")
        row = next(e for e in act["exercises"] if e["exId"] == "barbell-bent-over-row")
        check(v["saved"] and raise_["sets"][0]["done"] and all(z["w"] == "175" for z in row["sets"] if not z["done"]), "the refreshed change applies and the logged set is kept")
        chat = await db(A, "return await RWDB.get('kv','chat')")
        check(sum(1 for m in chat if m["content"] == "change my remaining row sets to 175 lb for 6") == 1, "the re-check doesn't repeat the athlete's words")

        print("Plan and history")
        await A.goto(BASE + "/#coach"); await A.wait_for_timeout(500)
        await B.goto(BASE + "/#plan"); await B.wait_for_timeout(700)
        await B.locator('main a[href^="#edit/"]').first.click(); await B.wait_for_timeout(600)
        await say(A, "replace barbell squats with hack squat for good")
        await A.locator("[data-act=coachChangeConfirm]").last.click(); await A.wait_for_timeout(800)
        await B.locator("main input").first.fill("Renamed in B")
        await B.locator("[data-act=edSave]").click(); await B.wait_for_timeout(800)
        prog = json.dumps(await db(A, "return await RWDB.get('programs','cp')"))
        check("hack-squat-machine" in prog and "Renamed in B" not in prog, "an editor opened before a Coach change can't overwrite it")
        await B.goto(BASE + "/#coach"); await B.wait_for_timeout(700)
        q = "Yesterday on my second bench press set, I did 225 pounds for eight reps, not 205."
        await say(A, q); await say(B, q)
        check(await A.locator("[data-act=coachChangeConfirm]").count() >= 1 and await B.locator("[data-act=coachChangeConfirm]").count() >= 1,
              "both windows preview the same saved yesterday set before either applies")
        await A.locator("[data-act=coachChangeConfirm]").last.click(); await A.wait_for_timeout(800)
        await B.locator("[data-act=coachChangeConfirm]").last.click(); await B.wait_for_timeout(800)
        y = await db(A, "return await RWDB.get('sessions','y')")
        said = await B.evaluate("()=>[...document.querySelectorAll('#chat .msg.a')].slice(-3).map(m=>m.innerText).join(' ')")
        check("Nothing was saved because the records changed" in said and "Set 2 already shows 225 lb" in said, "the second window re-checks and sees it's already corrected")
        check(y["exercises"][0]["sets"][1]["w"] == "225" and y["volumeLb"] == 205 * 8 * 2 + 225 * 8, "the same correction from two windows applies once")

        print("Chat history across windows")
        await say(A, "Can you edit my workout?")
        await say(B, "replace barbell squats with leg press")
        chat = await db(A, "return await RWDB.get('kv','chat')")
        texts = [m["content"] for m in chat]
        check("Can you edit my workout?" in texts and "replace barbell squats with leg press" in texts, "both windows' Coach messages are kept")
        check(any(m.get("change", {}).get("status") == "saved" for m in chat) and any(m.get("change", {}).get("status") == "stale" for m in chat), "card statuses from both windows are kept")
        await B.locator("[data-act=clearChat]").click(); await B.wait_for_timeout(400)
        await say(A, "Make my workouts shorter.")
        chat = await db(A, "return await RWDB.get('kv','chat')")
        check(len(chat) == 2 and chat[0]["content"] == "Make my workouts shorter.", "a chat cleared in one window stays cleared")
        check(not errors, f"no page errors {errors}")
        await browser.close()
    print("coach_concurrency_accept: PASS")

try: asyncio.run(main())
except Fail as e: print("FAIL", e); sys.exit(1)
