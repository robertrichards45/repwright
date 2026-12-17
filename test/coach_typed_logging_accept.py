"""Coach logs sets and weight changes from everyday typed words (AI Coach directive, logging): with a workout open, "I did 12" uses the
set's entered weight, "log 5 reps at 225" needs no units (the workout's units), and both go through the same review
before anything saves; "put another five pounds on there" / "take 10 pounds off" change the unfinished sets after a
review; "I only got six" with no weight anywhere asks for it and logs nothing. On-device, no AI."""
import asyncio, os
from playwright.async_api import async_playwright, expect

BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
ACTIVE = """async(withWeight)=>{const now=Date.now();const s=await RWDB.get('kv','state')||JSON.parse(JSON.stringify(window.__rw.state.S));
 Object.assign(s,{imported:true,welcomeDismissed:true});Object.assign(s.settings,{coachAutoApply:false,units:'lb',aiConsent:false,guideAutoStart:false});await RWDB.put('kv','state',s);
 await RWDB.put('sessions','prev-sq',{id:'prev-sq',source:'repwright',name:'Lower A',start:now-3*864e5,end:now-3*864e5+3600e3,swaps:[],
  exercises:[{uid:'p1',exId:'back-squat',name:'Back squat',kind:'strength',sets:[205,205,195].map((w,i)=>({id:'p'+i,t:'n',w:String(w),u:'lb',r:'5',done:true,at:now-3*864e5+i*6e4}))}]});
 await RWDB.put('kv','active',{id:'wt',name:'Lower A',start:now-120e3,swaps:[],
 exercises:[{uid:'a1',exId:'back-squat',name:'Back squat',kind:'strength',target:{sets:3,reps:'5',rest:600},sets:[1,2,3].map(n=>({id:'s'+n,t:'n',w:withWeight?'185':'',u:'lb',r:'',done:false}))}]});}"""
SETS = "async()=>JSON.stringify((await RWDB.get('kv','active')).exercises[0].sets.map(z=>[z.done,z.w,z.r]))"

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        errors = []
        for with_weight in (True, False):
            ctx = await browser.new_context(viewport={"width":390,"height":844}, service_workers="block")
            async def lb(r):
                if not r.request.url.startswith(BASE+"/"): return await r.abort()
                if r.request.url.endswith("/api/health"): return await r.fulfill(json={"ok":True,"ai":False,"passcode":False})
                return await r.continue_()
            await ctx.route("**/*", lb); page = await ctx.new_page(); page.on("pageerror", lambda e: errors.append(str(e)))
            await page.goto(BASE+"/#today"); await page.wait_for_function("()=>window.__brLaunch?.isReady()&&!!window.__rw?.state.S")
            await page.evaluate(ACTIVE, with_weight); await page.reload(); await page.wait_for_function("()=>window.__brLaunch?.isReady()&&!!window.__rw?.state.S")
            await page.goto(BASE+"/#coach"); await expect(page.locator("#coachIn")).to_be_visible()
            async def send(q):
                await page.locator("#coachIn").fill(q); await page.locator("#coachIn").press("Enter")
            async def ask(q):
                # Waits for this message's own reply, so a repeated answer can't satisfy the next check early.
                await send(q)
                await page.wait_for_function("""q=>{const rows=[...document.querySelectorAll('#chat .msg')];
                  const i=rows.findLastIndex(r=>r.classList.contains('u'));
                  return i>=0&&rows[i].innerText.trim()===q&&rows.slice(i+1).some(r=>r.classList.contains('a'));}""", arg=q)
            if with_weight:
                await send("I did 12")
                review = page.locator("#sheet .sheet")
                await expect(review).to_contain_text("Back squat, set 1"); await expect(review).to_contain_text("12 reps at 185 lb")
                assert await page.evaluate(SETS) == '[[false,"185",""],[false,"185",""],[false,"185",""]]', "nothing saved before confirming"
                await page.locator("#confirmCoachSet").click()
                await expect(page.locator("#chat .msg.a").last).to_contain_text("Logged Back squat, set 1: 12 reps at 185 lb")
                assert (await page.evaluate(SETS)).startswith('[[true,"185","12"]'), await page.evaluate(SETS)
                print("  ok 'I did 12' uses the entered weight, reviewed then logged")
                await send("put another five pounds on there")
                review = page.locator("#sheet .sheet")
                await expect(review).to_contain_text("185 → 190 lb for the 2 unfinished sets")
                await page.locator("#confirmCoachLoad").click()
                await expect(page.locator("#chat .msg.a").last).to_contain_text("the next 2 sets are now 190 lb (was 185)")
                assert await page.evaluate(SETS) == '[[true,"185","12"],[false,"190",""],[false,"190",""]]', await page.evaluate(SETS)
                await send("take 10 pounds off")
                await expect(page.locator("#sheet .sheet")).to_contain_text("190 → 180 lb")
                await page.locator("#sheet [data-act=close]").click()
                assert await page.evaluate(SETS) == '[[true,"185","12"],[false,"190",""],[false,"190",""]]', "cancel changes nothing"
                print("  ok 'put another five pounds on there' / 'take 10 pounds off' reviewed, finished set untouched")
                await send("give me another 30 seconds")
                await expect(page.locator("#sheet .sheet")).to_contain_text("Add 30 seconds to rest?")
                await page.locator("#sheet [data-act=close]").click()
                print("  ok 'give me another 30 seconds' during rest reviews the rest timer")
                for q, text in (("pause the timer","Pause the current rest timer?"),("skip the timer","Skip the current rest timer?"),
                                ("resume the timer","The rest timer is already running.")):
                    await ask(q)
                    await expect(page.locator("#chat .msg.a").last).to_contain_text(text)
                    if await page.locator("[data-act=coachChangeCancel]").count():
                        await page.locator("[data-act=coachChangeCancel]").last.click()
                        await expect(page.locator("#chat .msg.a").last).to_contain_text("didn’t change anything")
                        await expect(page.locator("#coachForm button.pri")).to_be_enabled()
                assert await page.evaluate("async()=>(await RWDB.get('kv','active')).restEnd>Date.now()"), "the rest keeps running"
                print("  ok 'pause/skip/resume the timer' mean the lifting rest when it is the only timer")
                await page.evaluate("async()=>{const a=await RWDB.get('kv','active');a.restEnd=0;delete a.restSource;await RWDB.put('kv','active',a);}")
                await page.reload(); await page.wait_for_function("()=>window.__brLaunch?.isReady()"); await page.goto(BASE+"/#coach")
                await send("8 reps")
                await expect(page.locator("#sheet .sheet")).to_contain_text("8 reps at 190 lb")
                await page.locator("#sheet [data-act=close]").click()
                print("  ok a bare '8 reps' reviews the next set at its entered weight")
                await send("same weight as last time")
                await expect(page.locator("#chat .msg.a").last).to_contain_text("Change the next 2 sets of Back squat from 190 to 205 pounds?")
                await page.locator("[data-act=coachChangeCancel]").last.click()
                assert await page.evaluate(SETS) == '[[true,"185","12"],[false,"190",""],[false,"190",""]]', "cancel changes nothing"
                print("  ok 'same weight as last time' offers last session's weight as a reviewed change")
            else:
                await send("log 5 reps at 225")
                await expect(page.locator("#sheet .sheet")).to_contain_text("5 reps at 225 lb")
                await page.locator("#sheet [data-act=close]").click()
                await send("I only got six")
                await expect(page.locator("#chat .msg.a").last).to_contain_text("What weight was that back squat set?")
                assert await page.evaluate(SETS) == '[[false,"",""],[false,"",""],[false,"",""]]'
                print("  ok no units needed; no weight anywhere asks and logs nothing")
                await send("start a 2 minute timer")
                await expect(page.locator("#sheet .sheet")).to_contain_text("Start a 120-second rest timer?")
                await page.locator("#sheet [data-act=close]").click()
                print("  ok 'start a 2 minute timer' reviews a 2-minute rest")
                for q in ("what did I squat last time","what weight did I use on squats last week"):  # short names read the one matching lift
                    await ask(q)
                    await expect(page.locator("#chat .msg.a").last).to_contain_text("a logged set for Back squat was 5 reps, 205 lb")
                await ask("what's my squat PR")
                await expect(page.locator("#chat .msg.a").last).to_contain_text("heaviest logged back squat set is 205 lb for 5 reps")
                print("  ok 'what did I squat last time' and 'what's my squat PR' answer from the logs on-device")
                for q in ("what weight should I use","should I go up in weight on squats","how much weight should I use for my next lift"):
                    await ask(q)
                    await expect(page.locator("#chat .msg.a").last).to_contain_text("your heaviest Back squat set was 205 lb for 5 reps. Start there")
                await ask("what weight should I use for curls")
                await expect(page.locator("#chat .msg.a").last).to_contain_text("“curls” isn’t in today’s workout")
                assert await page.evaluate(SETS) == '[[false,"",""],[false,"",""],[false,"",""]]', "advice changes nothing"
                print("  ok 'what weight should I use' answers from the athlete's own logs and changes nothing")
                await send("same weight as last time")
                await expect(page.locator("#chat .msg.a").last).to_contain_text("Set Back squat to 205 pounds")
                assert await page.evaluate(SETS) == '[[false,"",""],[false,"",""],[false,"",""]]', "nothing saved before confirming"
                await page.locator("[data-act=coachChangeConfirm]").last.click()
                await expect(page.locator("#chat .msg.a").last).to_contain_text("the next 3 sets are now 205 lb")
                assert await page.evaluate(SETS) == '[[false,"205",""],[false,"205",""],[false,"205",""]]', await page.evaluate(SETS)
                await ask("What's the next exercise?")
                await expect(page.locator("#chat .msg.a").last).to_contain_text("Next lifting set: Back squat, set 1.")
                await ask("what's next")
                await expect(page.locator("#chat .msg.a").last).to_contain_text("Next lifting set: Back squat, set 1.")
                print("  ok empty weights fill from last time after a yes; 'what's next' / 'next exercise' answer on-device")
                for q in ("I hurt my shoulder","my left knee is bothering me"):
                    await ask(q)
                    await expect(page.locator("#chat .msg.a").last).to_contain_text("Stop the movement if it hurts")
                    await expect(page.locator("#chat .msg.a").last).to_contain_text("get it checked by a clinician")
                assert await page.evaluate(SETS) == '[[false,"205",""],[false,"205",""],[false,"205",""]]'
                print("  ok without AI, a pain report still gets the safety answer and changes nothing")
            await ctx.close()
        assert not errors, errors
        await browser.close()
    print("PASS typed Coach logging from everyday words")

asyncio.run(main())
