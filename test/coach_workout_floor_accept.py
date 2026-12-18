"""Everyday workout-floor requests in typed Coach act on the running workout only after a review (AI Coach directive
§12, §14, hands-free execution): "that was too heavy" / "change the weight to 200" change the current lift's unfinished
sets; "add 2 sets to lunges" uses the Adjust-today review; "how many sets left on lunges" / "how long have I been working
out" are on-device reads; "I'm done with squats" skips only the current lift's unfinished sets; "finish my workout"
opens the normal finish. No AI call."""
import asyncio, os
from playwright.async_api import async_playwright, expect
BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
SEED = """async()=>{const now=Date.now();const s=await RWDB.get('kv','state')||JSON.parse(JSON.stringify(window.__rw.state.S));
 Object.assign(s,{imported:true,welcomeDismissed:true});Object.assign(s.settings,{coachAutoApply:false,units:'lb',aiConsent:false,guideAutoStart:false,restDefault:0});await RWDB.put('kv','state',s);
 await RWDB.put('sessions','prev-wf',{id:'prev-wf',source:'repwright',name:'Lower A',start:now-4*864e5,end:now-4*864e5+3600e3,swaps:[],
  exercises:[{uid:'p1',exId:'back-squat',name:'Back squat',kind:'strength',sets:[{id:'p1',t:'n',w:'180',u:'lb',r:'5',done:true,at:now-4*864e5}]}]});
 await RWDB.put('kv','active',{id:'wf',name:'Lower A',start:now-25*60e3,swaps:[],
 exercises:[{uid:'a1',exId:'back-squat',name:'Back squat',kind:'strength',target:{sets:3,reps:'5',rest:0},
   sets:[{id:'s1',t:'n',w:'185',u:'lb',r:'5',done:true,at:now-60e3},{id:'s2',t:'n',w:'185',u:'lb',r:'',done:false},{id:'s3',t:'n',w:'185',u:'lb',r:'',done:false}]},
  {uid:'a2',exId:'dumbbell-walking-lunge',name:'Dumbbell walking lunge',kind:'strength',target:{sets:3,reps:'10',rest:0},sets:[1,2,3].map(n=>({id:'l'+n,t:'n',w:'',u:'lb',r:'',done:false}))}]});}"""
EX = "async()=>JSON.stringify((await RWDB.get('kv','active')).exercises.map(e=>[e.skipped||'',e.sets.map(z=>(z.done?'x':'.')+z.w).join(' ')]))"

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
        await page.goto(BASE+"/#today"); await page.wait_for_function("()=>window.__brLaunch?.isReady()&&!!window.__rw?.state.S")
        await page.evaluate(SEED); await page.reload(); await page.wait_for_function("()=>window.__brLaunch?.isReady()&&!!window.__rw?.state.S")
        await page.goto(BASE+"/#coach"); await expect(page.locator("#coachIn")).to_be_visible()
        async def ask(q):
            await page.locator("#coachIn").fill(q); await page.locator("#coachIn").press("Enter")
            await page.wait_for_function("""q=>{const rows=[...document.querySelectorAll('#chat .msg')];
              const i=rows.findLastIndex(r=>r.classList.contains('u'));
              return i>=0&&rows[i].innerText.trim()===q&&rows.slice(i+1).some(r=>r.classList.contains('a'));}""", arg=q)
            return page.locator("#chat .msg.a").last
        async def confirm(text):
            await page.locator("[data-act=coachChangeConfirm]").last.click()
            await expect(page.locator("#chat .msg.a").last).to_contain_text(text)

        await expect(await ask("how many sets left on lunges")).to_contain_text("Dumbbell walking lunge: 3 unfinished sets.")
        await expect(await ask("how long have I been working out")).to_contain_text("You’ve been training for 25 minutes, with 1 working set logged.")
        await expect(await ask("how many sets do I have left")).to_contain_text("Not marked complete: 5 working sets. Back squat (2 sets)")
        print("  ok sets-left and time-in-workout are on-device reads")
        await expect(await ask("how am I doing")).to_contain_text("Back squat: top set 185 lb × 5, up from 180 lb × 5 last time.")
        await page.locator("#coachIn").fill("same as last set"); await page.locator("#coachIn").press("Enter")
        await expect(page.locator("#sheet .sheet")).to_contain_text("5 reps at 185 lb")
        await page.locator("#sheet [data-act=close]").click()
        await ask("switch to lunges")
        await expect(page.locator("#sheet")).to_contain_text("Do Dumbbell walking lunge next, before Back squat")
        await page.locator("#sheet [data-act=close]").click()
        assert await page.evaluate(EX) == '[["","x185 .185 .185"],["",". . ."]]', "declined reviews change nothing"
        print("  ok 'how am I doing' compares with last time; 'same as last set' and 'switch to lunges' open reviews")

        await expect(await ask("that was too heavy")).to_contain_text("Change the next 2 sets of Back squat from 185 to 180 pounds?")
        assert await page.evaluate(EX) == '[["","x185 .185 .185"],["",". . ."]]', "nothing saved before confirming"
        await confirm("now 180 lb (was 185)")
        await expect(await ask("change the weight to 200")).to_contain_text("from 180 to 200 pounds?")
        await confirm("now 200 lb (was 180)")
        assert await page.evaluate(EX) == '[["","x185 .200 .200"],["",". . ."]]', await page.evaluate(EX)
        print("  ok 'that was too heavy' and 'change the weight to 200' change only the unfinished sets, after a yes")

        await ask("add 2 sets to lunges")
        await expect(page.locator("#sheet")).to_contain_text("Dumbbell walking lunge: 5 sets")
        await page.locator("[data-act=propAccept]").first.click()
        await page.wait_for_function("async()=>(await RWDB.get('kv','active')).exercises[1].sets.length===5")
        await page.goto(BASE+"/#coach")
        print("  ok 'add 2 sets to lunges' uses the Adjust-today review")

        await expect(await ask("I'm done with lunges")).to_contain_text("isn’t the exercise you’re on")
        await expect(await ask("I'm done with squats")).to_contain_text("Finish Back squat and skip the 2 unfinished sets?")
        await confirm("Back squat is finished. Next: Dumbbell walking lunge.")
        ex = await page.evaluate(EX)
        assert ex.startswith('[["busy","x185 .200 .200"]'), ex
        print("  ok 'I'm done with squats' skips only the current lift's unfinished sets; logged sets stay")

        r = await ask("My shoulder is bothering me. Change the rest of today's workout.")
        print("   pain:", (await r.inner_text())[:160].replace("\n"," | "))
        await expect(r).to_contain_text("Skip any movement that hurts")
        r = await ask("I barely slept last night. Adjust today's workout.")
        print("   sleep:", (await r.inner_text())[:200].replace("\n"," | "))
        await expect(r).to_contain_text("slept poorly")
        print("  ok pain gets the safe answer first; poor sleep offers the eased-today change")

        await expect(await ask("finish my workout")).to_contain_text("Finish the workout now? 1 of")
        await page.locator("[data-act=coachChangeConfirm]").last.click()
        await expect(page.get_by_role("heading", name="Workout complete", exact=True)).to_be_visible()
        print("  ok 'finish my workout' asks first, then opens the normal finish")
        assert not errors, errors
        assert not ai, ai
        await b.close()
    print("PASS typed Coach handles everyday workout-floor requests on-device, each reviewed first")
asyncio.run(main())
