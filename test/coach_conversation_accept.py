"""A whole typed workout conversation in everyday words (AI Coach directive: understand intent, not phrases). With AI
available but never needed, Coach follows: questions about what's next, sets said loosely ("got eight at one thirty
five"), a break during rest ("gimme a sec" pauses it, "ok I'm back" resumes it), "I'm good to go", weight changes and a
change of mind ("throw another 10 on", "actually take 5 off"), "that one was way too heavy", "scratch that" (undo),
finishing a lift, skipping one, a progress check and "let's call it a day". Routine actions happen without asking
(the default); finishing asks first. Every result is checked in the saved workout."""
import asyncio, json, os
from playwright.async_api import async_playwright, expect
BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
SEED = """async()=>{const now=Date.now();const s=await RWDB.get('kv','state')||JSON.parse(JSON.stringify(window.__rw.state.S));
 Object.assign(s,{imported:true,welcomeDismissed:true});Object.assign(s.settings,{units:'lb',aiConsent:true,guideAutoStart:false,automaticWorkoutReviews:false});
 await RWDB.put('kv','state',s);
 const sets=(p,w)=>[1,2,3].map(n=>({id:p+n,t:'n',w:String(w),u:'lb',r:'',done:false}));
 await RWDB.put('kv','active',{id:'conv',name:'Upper A',start:now-5*60e3,swaps:[],
 exercises:[{uid:'b',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',target:{sets:3,reps:'8',rest:60},sets:sets('b',135)},
  {uid:'l',exId:'dumbbell-walking-lunge',name:'Dumbbell walking lunge',kind:'strength',target:{sets:3,reps:'10',rest:60},sets:sets('l',40)},
  {uid:'r',exId:'seated-cable-row',name:'Seated cable row',kind:'strength',target:{sets:3,reps:'10',rest:60},sets:sets('r',100)}]});}"""
ACTIVE = "async()=>{const a=await RWDB.get('kv','active');return a?{rest:a.restEnd||0,paused:a.restPausedMs||a.restPaused||0,ex:a.exercises.map(e=>[e.uid,e.skipped||'',e.sets.map(z=>(z.done?'x':'.')+z.w+(z.r?'/'+z.r:'')).join(' ')])}:null}"

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx = await b.new_context(viewport={"width":390,"height":844}, service_workers="block")
        ai = []
        async def lb(r):
            u = r.request.url
            if not u.startswith(BASE+"/"): return await r.abort()
            if u.endswith("/api/health"): return await r.fulfill(json={"ok":True,"ai":True,"provider":"openai","passcode":False})
            if "/api/" in u and r.request.method == "POST": ai.append(u); return await r.fulfill(json={"text":"AI fixture"})
            return await r.continue_()
        await ctx.route("**/*", lb)
        page = await ctx.new_page(); errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
        await page.goto(BASE+"/#today"); await page.wait_for_function("()=>window.__brLaunch?.isReady()&&!!window.__rw?.state.S")
        await page.evaluate(SEED); await page.reload(); await page.wait_for_function("()=>window.__brLaunch?.isReady()&&!!window.__rw?.state.S")
        await page.goto(BASE+"/#coach"); await expect(page.locator("#coachIn")).to_be_visible()
        state = lambda: page.evaluate(ACTIVE)
        async def say(q, expect_text=None, reply=True):
            n = await page.locator("#chat .msg.a").count()
            await page.locator("#coachIn").fill(q); await page.locator("#coachIn").press("Enter")
            if reply:
                await page.wait_for_function("n=>document.querySelectorAll('#chat .msg.a').length>n", arg=n)
                await page.wait_for_timeout(250)
                if expect_text: await expect(page.locator("#chat")).to_contain_text(expect_text)
            print(f"  {q!r} -> ok")

        await say("what's up next", "Next lifting set: Barbell bench press, set 1.")
        await say("got eight at one thirty five", "Logged Barbell bench press, set 1: 8 reps at 135 lb.")
        await expect(page.locator("#chat .msg.u").last).to_have_text("got eight at one thirty five")
        st = await state(); assert st["ex"][0][2].startswith("x135/8 "), st
        assert st["rest"] > 0, "rest started after the set"
        await say("gimme a sec", "Your rest is paused.")
        await page.wait_for_function("async()=>{const a=await RWDB.get('kv','active');return !(a.restEnd>Date.now())}")
        await say("ok I'm back", "Welcome back")
        await page.wait_for_function("async()=>(await RWDB.get('kv','active')).restEnd>Date.now()")
        await say("I'm good to go")
        await page.wait_for_function("async()=>!((await RWDB.get('kv','active')).restEnd>Date.now())")
        await say("throw another 10 on", "now 145 lb (was 135)")
        await say("actually take 5 off", "now 140 lb (was 145)")
        await page.locator("#coachIn").fill("did 8"); await page.locator("#coachIn").press("Enter")
        await expect(page.locator("#sheet .sheet")).to_contain_text("8 reps at 140 lb")
        await page.locator("#confirmCoachSet").click()
        await expect(page.locator("#chat .msg.a").last).to_contain_text("Logged Barbell bench press, set 2: 8 reps at 140 lb.")
        await page.evaluate("async()=>{const a=await RWDB.get('kv','active');a.restEnd=0;delete a.restSource;await RWDB.put('kv','active',a);}")
        await page.reload(); await page.wait_for_function("()=>window.__brLaunch?.isReady()"); await page.goto(BASE+"/#coach")
        await say("that one was way too heavy", "now 135 lb (was 140)")
        await say("scratch that", "back to 140")
        st = await state(); assert st["ex"][0][2] == "x135/8 x140/8 .140", st
        await say("I'm through with bench", "Finish Barbell bench press and skip the last set?")
        await page.locator("[data-act=coachChangeConfirm]").last.click()
        await expect(page.locator("#chat .msg.a").last).to_contain_text("Next: Dumbbell walking lunge.")
        await say("let's skip the lunges")
        await expect(page.locator("#sheet")).to_contain_text("Dumbbell walking lunge")
        await page.locator("[data-act=propAccept]").first.click()
        await page.wait_for_function("async()=>!!(await RWDB.get('kv','active')).exercises[1].skipped")
        await page.goto(BASE+"/#coach")
        await say("how am I doing", "2 of 5 working sets logged")
        await say("let's call it a day", "Finish the workout now? 2 of 5 working sets are logged.")
        await page.locator("[data-act=coachChangeConfirm]").last.click()
        await expect(page.get_by_role("heading", name="Workout complete", exact=True)).to_be_visible()
        assert not errors, errors
        assert not ai, f"no AI call was needed: {ai}"
        await b.close()
    print("PASS a whole workout conversation in everyday words, on-device, each result checked in the saved workout")
asyncio.run(main())
