"""Clear, low-risk Coach instructions run without a review when "Do routine workout changes without asking" is on
(the default), are verified in the saved workout, acknowledged, and can be undone; with the option off the same words
open a review and nothing changes until it's accepted (owner decision 2026-12-17). Destructive or unclear requests
still ask in both modes. On-device; no AI call."""
import asyncio, json, os
from playwright.async_api import async_playwright, expect
BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
SEED = """async(auto)=>{const now=Date.now();const s=await RWDB.get('kv','state')||JSON.parse(JSON.stringify(window.__rw.state.S));
 Object.assign(s,{imported:true,welcomeDismissed:true});Object.assign(s.settings,{coachAutoApply:auto,units:'lb',aiConsent:false,guideAutoStart:false,automaticWorkoutReviews:false});
 await RWDB.put('kv','state',s);
 const sets=(p,w)=>[1,2,3].map(n=>({id:p+n,t:'n',w:String(w),u:'lb',r:'',done:false}));
 await RWDB.put('kv','active',{id:'auto',name:'Lower A',start:now-5*60e3,swaps:[],
 exercises:[{uid:'q',exId:'back-squat',name:'Back squat',kind:'strength',role:'main',target:{sets:3,reps:'5',rest:60},sets:sets('q',185)},
  {uid:'l',exId:'dumbbell-walking-lunge',name:'Dumbbell walking lunge',kind:'strength',target:{sets:3,reps:'10',rest:60},sets:sets('l',40)},
  {uid:'c',exId:'standing-calf-raise-machine',name:'Standing calf raise (machine)',kind:'strength',target:{sets:3,reps:'12',rest:45},sets:sets('c',100)}]});}"""
EX = "async()=>{const a=await RWDB.get('kv','active');return JSON.stringify(a.exercises.map(e=>[e.uid,e.skipped||'',e.target.reps,e.sets.filter(z=>z.t!=='w').map(z=>z.w).join(' ')]))}"

async def run(browser, auto):
    ctx = await browser.new_context(viewport={"width":390,"height":844}, service_workers="block")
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
    await page.evaluate(SEED, auto); await page.reload(); await page.wait_for_function("()=>window.__brLaunch?.isReady()&&!!window.__rw?.state.S")
    await page.goto(BASE+"/#coach"); await expect(page.locator("#coachIn")).to_be_visible()
    state = lambda: page.evaluate(EX)
    async def say(q):
        n = await page.locator("#chat .msg").count()
        await page.locator("#coachIn").fill(q); await page.locator("#coachIn").press("Enter")
        await page.wait_for_function("n=>document.querySelectorAll('#chat .msg').length>n||!!document.querySelector('#sheet .sheet')", arg=n)
        await page.wait_for_timeout(400)
    async def decline():
        if await page.locator("[data-act=propAccept]").count(): await page.locator("#sheet [data-act=close]").first.click()
        if await page.locator("[data-act=coachChangeCancel]").count(): await page.locator("[data-act=coachChangeCancel]").last.click()
        await page.wait_for_timeout(300); await page.goto(BASE+"/#coach")
    cases = [  # (words, check on the saved workout after it applies)
        ("Change this to 15 reps", lambda ex: ex[0][2] == "15"),
        ("Move lunges to the end", lambda ex: [e[0] for e in ex] == ["q","c","l"]),
        ("Use 200 pounds instead", lambda ex: ex[0][3] == "200 200 200"),
        ("give me 2 more sets of calf raises", lambda ex: [e for e in ex if e[0]=="c"][0][3] == "100 100 100 100 100"),
    ]
    for words, check in cases:
        before = await state()
        await say(words)
        after = json.loads(await state())
        if auto:
            assert check(after), (words, after)
            await expect(page.locator("#chat")).to_contain_text("SAVED CHANGE")
            await say("undo that")
            await expect(page.locator("#chat .msg.a").last).to_contain_text("Undone")
            assert await state() == before, (words, "undo restores", await state())
        else:
            assert await state() == before, (words, "nothing changes without accepting", after)
            assert await page.locator("[data-act=propAccept]").count() or await page.locator("[data-act=coachChangeConfirm]").count(), words
            await decline()
        print(f"  ok [{'auto' if auto else 'ask'}] {words!r}")
    # Still asks in both modes: finishing the workout.
    before = await state()
    await say("let's call it a day")
    await expect(page.locator("[data-act=coachChangeConfirm]").last).to_be_visible()
    assert await state() == before
    await decline()
    print(f"  ok [{'auto' if auto else 'ask'}] finishing still asks first")
    assert not errors, errors
    assert not ai, ai
    await ctx.close()

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        await run(b, True)
        await run(b, False)
        await b.close()
    print("PASS clear routine instructions apply at once with Undo when allowed, and ask first when the option is off")
asyncio.run(main())
