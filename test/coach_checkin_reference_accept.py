"""Mid-workout check-ins and exercise questions in typed Coach, on-device (AI Coach directive: workout adaptation,
safety, lower AI cost): "I didn't sleep well and I'm exhausted" offers the same conservative check-in change as before
a workout, for unfinished sets only and after a yes; warning signs ("I feel dizzy and my chest hurts") get the
stop-and-get-help answer and change nothing; "how do I do lunges" / "what muscles does this work" answer from the
exercise guide. No AI call, even with AI available."""
import asyncio, json, os
from playwright.async_api import async_playwright, expect
BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
SEED = """async()=>{const now=Date.now();const s=await RWDB.get('kv','state')||JSON.parse(JSON.stringify(window.__rw.state.S));
 Object.assign(s,{imported:true,welcomeDismissed:true});Object.assign(s.settings,{units:'lb',aiConsent:true,guideAutoStart:false});await RWDB.put('kv','state',s);
 await RWDB.put('kv','active',{id:'wr',name:'Lower A',start:now-10*60e3,swaps:[],
 exercises:[{uid:'a1',exId:'back-squat',name:'Back squat',kind:'strength',role:'main',target:{sets:3,reps:'5',rest:120},
   sets:[{id:'s1',t:'n',w:'200',u:'lb',r:'5',done:true,at:now-60e3},{id:'s2',t:'n',w:'200',u:'lb',r:'',done:false},{id:'s3',t:'n',w:'200',u:'lb',r:'',done:false}]},
  {uid:'a2',exId:'dumbbell-walking-lunge',name:'Dumbbell walking lunge',kind:'strength',target:{sets:3,reps:'10',rest:90},sets:[1,2,3].map(n=>({id:'l'+n,t:'n',w:'40',u:'lb',r:'',done:false}))}]});}"""
EX = "async()=>JSON.stringify((await RWDB.get('kv','active')).exercises.map(e=>[e.target.rest,e.sets.map(z=>(z.done?'x':'.')+z.w).join(' ')]))"
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx = await b.new_context(viewport={"width":390,"height":844}, service_workers="block")
        ai = []
        async def lb(r):
            u = r.request.url
            if not u.startswith(BASE+"/"): return await r.abort()
            if u.endswith("/api/health"): return await r.fulfill(json={"ok":True,"ai":True,"provider":"openai","passcode":False})
            if "/api/ai" in u: ai.append(u); return await r.fulfill(json={"text":"AI fixture"})
            return await r.continue_()
        await ctx.route("**/*", lb)
        page = await ctx.new_page(); errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
        await page.goto(BASE+"/#today"); await page.wait_for_function("()=>window.__brLaunch?.isReady()&&!!window.__rw?.state.S")
        await page.evaluate(SEED); await page.reload(); await page.wait_for_function("()=>window.__brLaunch?.isReady()&&!!window.__rw?.state.S")
        await page.goto(BASE+"/#coach"); await expect(page.locator("#coachIn")).to_be_visible()
        async def ask(q):
            await page.locator("#coachIn").fill(q); await page.locator("#coachIn").press("Enter")
            await page.wait_for_function("""q=>{const rows=[...document.querySelectorAll('#chat .msg')];
              const i=rows.findLastIndex(r=>r.classList.contains('u'));
              return i>=0&&rows[i].innerText.trim()===q&&rows.slice(i+1).some(r=>r.classList.contains('a'));}""", arg=q)
            return page.locator("#chat .msg.a").last
        before = await page.evaluate(EX)
        r = await ask("I didn't sleep well and I'm exhausted")
        await expect(r).to_contain_text("Because you slept poorly and your energy is low")
        assert await page.evaluate(EX) == before, "nothing changes before a yes"
        await page.locator("[data-act=coachChangeConfirm]").last.click()
        await expect(page.locator("#chat .msg.a").last).to_contain_text("Logged sets are unchanged.")
        after = json.loads(await page.evaluate(EX))
        assert after[0][1].startswith("x200 ") and "200" not in after[0][1][5:], after
        assert after[0][0] == 150 and after[1][0] == 120, after
        print("  ok a mid-workout check-in eases only the unfinished sets after a yes:", after)

        await expect(await ask("I'm tired")).to_contain_text("already eased")

        # After a warning sign nothing in the workout changes (#1127), but questions about form still get answers.
        eased = await page.evaluate(EX)
        await expect(await ask("I feel dizzy and my chest hurts")).to_contain_text("Stop training for today.")
        assert await page.evaluate(EX) == eased
        print("  ok warning signs get the stop-and-get-help answer and change nothing")

        await expect(await ask("how do I do lunges")).to_contain_text("Dumbbell walking lunge: Stay tall, ribs down.")
        await expect(await ask("what muscles does this work")).to_contain_text("Back squat mainly works quads")
        await expect(page.locator("#chat .msg.a").last).to_contain_text("please don't train with it today")
        assert await page.evaluate(EX) == eased
        print("  ok form cues and muscles come from the exercise guide, with the warning-sign reminder")

        assert not errors, errors
        assert not ai, ai
        await b.close()
    print("PASS mid-workout check-ins, warning signs and exercise questions are answered on-device")
asyncio.run(main())
