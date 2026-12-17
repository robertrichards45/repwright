"""Coach edits the running workout from plain typed words, one reviewed change at a time (AI Coach directive §5, §14):
"change back squat to 6 reps" and "make back squat 4 sets of 8" open the reviewed Adjust-today sheet; a message with
several changes ("add a set to back squat and make it 8 reps") is split and each part reviewed in order, "it" meaning
the lift named before; a part the device can't do is named and changes nothing. On-device, no AI."""
import asyncio, json, os
from playwright.async_api import async_playwright, expect
BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
SEED = """async()=>{const now=Date.now();const s=await RWDB.get('kv','state')||JSON.parse(JSON.stringify(window.__rw.state.S));
 Object.assign(s,{imported:true,welcomeDismissed:true});Object.assign(s.settings,{coachAutoApply:false,units:'lb',aiConsent:false,guideAutoStart:false});await RWDB.put('kv','state',s);
 await RWDB.put('kv','active',{id:'wc',name:'Lower A',start:now-120e3,swaps:[],
 exercises:[{uid:'a1',exId:'back-squat',name:'Back squat',kind:'strength',target:{sets:3,reps:'5',rest:150},sets:[1,2,3].map(n=>({id:'s'+n,t:'n',w:'185',u:'lb',r:'',done:false}))},
  {uid:'a2',exId:'dumbbell-walking-lunge',name:'Dumbbell walking lunge',kind:'strength',target:{sets:3,reps:'10',rest:90},sets:[1,2,3].map(n=>({id:'l'+n,t:'n',w:'',u:'lb',r:'',done:false}))}]});}"""
SQUAT = "async()=>{const e=(await RWDB.get('kv','active')).exercises.find(x=>x.uid==='a1');return JSON.stringify([e.sets.length,e.target.reps])}"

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
        async def send(q):
            await page.locator("#coachIn").fill(q); await page.locator("#coachIn").press("Enter")
        async def accept():
            await page.locator("[data-act=propAccept]").first.click()
            await expect(page.locator("[data-act=propAccept]")).to_have_count(0)

        await send("change back squat to 6 reps")
        await expect(page.locator("#sheet")).to_contain_text("Back squat: 5 → 6 reps on the unfinished sets")
        assert await page.evaluate(SQUAT) == '[3,"5"]', "nothing changes before Accept"
        await accept()
        await page.wait_for_function("async()=>(await RWDB.get('kv','active')).exercises[0].target.reps==='6'")
        print("  ok 'change back squat to 6 reps' reviewed, then today's target changes")

        await page.goto(BASE+"/#coach")
        await send("add a set to back squat and make it 8 reps")
        await expect(page.locator("#chat")).to_contain_text("That’s 2 changes. I’ll review them one at a time, starting with “add a set to back squat”.")
        await page.locator("[data-act=coachChangeConfirm]").last.click()
        await expect(page.locator("#chat")).to_contain_text("Next: “make Back squat 8 reps”.")
        await expect(page.locator("#sheet")).to_contain_text("Back squat: 6 → 8 reps")
        await accept()
        await page.wait_for_function("async()=>{const e=(await RWDB.get('kv','active')).exercises[0];return e.sets.length===4&&e.target.reps==='8'}")
        print("  ok two changes in one message: each reviewed in order, 'it' is the lift named first")

        await page.goto(BASE+"/#coach")
        await send("remove the lunges and make the music louder")
        await expect(page.locator("#chat")).to_contain_text("That’s 2 changes.")
        await page.wait_for_function("()=>document.querySelector('[data-act=coachChangeConfirm]')||document.querySelector('#chat').innerText.includes('make the music louder” here')")
        if await page.locator("[data-act=coachChangeConfirm]").count():
            await page.locator("[data-act=coachChangeCancel]").last.click()
        await expect(page.locator("#chat")).to_contain_text("I couldn’t do “make the music louder” here. Nothing changed for that part.")
        assert await page.evaluate("async()=>(await RWDB.get('kv','active')).exercises[1].skipped||null") is None
        print("  ok a part the device can't do is named; a cancelled part changes nothing")
        assert not errors, errors
        assert not ai, ai
        await b.close()
    print("PASS Coach edits today's workout from plain words, several changes reviewed one at a time")
asyncio.run(main())
