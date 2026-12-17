"""Coach logs sets and weight changes from everyday typed words (AI Coach directive, logging): with a workout open, "I did 12" uses the
set's entered weight, "log 5 reps at 225" needs no units (the workout's units), and both go through the same review
before anything saves; "put another five pounds on there" / "take 10 pounds off" change the unfinished sets after a
review; "I only got six" with no weight anywhere asks for it and logs nothing. On-device, no AI."""
import asyncio, os
from playwright.async_api import async_playwright, expect

BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
ACTIVE = """async(withWeight)=>{const now=Date.now();const s=await RWDB.get('kv','state')||JSON.parse(JSON.stringify(window.__rw.state.S));
 Object.assign(s,{imported:true,welcomeDismissed:true});Object.assign(s.settings,{units:'lb',aiConsent:false,guideAutoStart:false});await RWDB.put('kv','state',s);
 await RWDB.put('kv','active',{id:'wt',name:'Lower A',start:now-120e3,swaps:[],
 exercises:[{uid:'a1',exId:'back-squat',name:'Back squat',kind:'strength',target:{sets:3,reps:'5',rest:150},sets:[1,2,3].map(n=>({id:'s'+n,t:'n',w:withWeight?'185':'',u:'lb',r:'',done:false}))}]});}"""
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
            else:
                await send("log 5 reps at 225")
                await expect(page.locator("#sheet .sheet")).to_contain_text("5 reps at 225 lb")
                await page.locator("#sheet [data-act=close]").click()
                await send("I only got six")
                await expect(page.locator("#chat .msg.a").last).to_contain_text("What weight was that back squat set?")
                assert await page.evaluate(SETS) == '[[false,"",""],[false,"",""],[false,"",""]]'
                print("  ok no units needed; no weight anywhere asks and logs nothing")
            await ctx.close()
        assert not errors, errors
        await browser.close()
    print("PASS typed Coach logging from everyday words")

asyncio.run(main())
