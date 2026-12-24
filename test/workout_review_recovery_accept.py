"""Mounted History Coach review: slow and older native WebViews, truthful recovery, exact persistence.
All provider responses are synthetic; non-local requests and unrecognized writes are blocked."""
import asyncio, os
from playwright.async_api import async_playwright, expect
BASE=os.environ.get("REPWRIGHT_TEST_URL","http://127.0.0.1:3187").rstrip("/")

async def scenario(browser,mode):
    ctx=await browser.new_context(service_workers="block",viewport={"width":390,"height":844})
    await ctx.add_init_script(f"""(()=>{{
      if('{mode}'==='legacy') Object.defineProperty(AbortSignal,'timeout',{{configurable:true,value:undefined}});
      if('{mode}'==='slow'){{const timeout=AbortSignal.timeout.bind(AbortSignal);
        AbortSignal.timeout=ms=>timeout(ms===30000?80:ms);}}
    }})()""")
    calls=[]; pending=asyncio.Event(); release=asyncio.Event(); errors=[]
    async def route(r):
        if not r.request.url.startswith(BASE+"/"):return await r.abort()
        if r.request.url.endswith("/api/health"):return await r.fulfill(json={"ok":True,"ai":True,"provider":"openai","passcode":False,**({"deviceAccess":{"enabled":True,"authorized":True}} if mode=="authorized" else {})})
        if r.request.url.endswith("/api/ai"):
            calls.append(r.request.post_data_json);pending.set()
            if mode=="authorized":assert r.request.headers.get("x-rw-pass","")==""
            if mode=="slow" or mode=="timeout" and len(calls)==1:await asyncio.sleep(.5)
            if mode in ("revoke","account"):await release.wait()
            if len(calls)==1 and mode=="budget":return await r.fulfill(status=429,json={"error":"Monthly AI budget limit reached.","reason":"limit"})
            if len(calls)==1 and mode=="malformed":return await r.fulfill(json={"json":{"summary":""}})
            if len(calls)==1 and mode=="provider":return await r.fulfill(status=502,json={"error":"Provider unavailable."})
            return await r.fulfill(json={"json":{"summary":"One bench set was logged at 135 lb.","highlights":[],"nextTime":[]}})
        if r.request.method!="GET":return await r.abort()
        return await r.continue_()
    await ctx.route("**/*",route)
    page=await ctx.new_page();page.on("pageerror",lambda e:errors.append(str(e)))
    await page.goto(BASE+"/#history")
    await page.wait_for_function("()=>window.__rw?.state.S")
    await page.evaluate("""async mode=>{
      const s=window.__rw.state.S,t=Date.now()-60000;
      Object.assign(s.settings,{aiConsent:true,aiConsentProvider:'openai',automaticWorkoutReviews:false});
      await RWDB.put('kv','state',s);
      await RWDB.put('sessions','review-recovery',{id:'review-recovery',name:'Synthetic workout',start:t,end:t+30000,
        source:'repwright',setCount:1,volumeLb:1080,prs:[],...(mode==='large'?{workoutNote:'fixture '.repeat(9000)}:{}),exercises:[{uid:'bench',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',
        target:{sets:1,reps:'8'},sets:[{id:'set',t:'n',w:'135',r:'8',u:'lb',done:true}]}]});
    }""",mode)
    await page.goto(BASE+"/#session/review-recovery");await page.reload()
    read=lambda:page.evaluate("()=>RWDB.get('sessions','review-recovery')")
    before=await read()
    if mode=="timeout":await page.evaluate("()=>window.__rwAiTimeoutMs=150")
    await page.get_by_role("button",name="Analyze workout").click()
    if mode in ("budget","malformed","provider","timeout"):
        retry=page.get_by_role("button",name="Retry review")
        await expect(retry).to_be_visible()
        message={"budget":"AI spending limit","malformed":"complete review","provider":"AI service","timeout":"took too long"}[mode]
        await expect(page.locator("[data-workout-review]")).to_contain_text(message)
        assert len(calls)==1
        saved=await read();assert saved["coachReview"]["status"]=="failed" and "summary" not in saved["coachReview"]
        if mode=="timeout":await page.evaluate("()=>window.__rwAiTimeoutMs=90000")
        await retry.click()
    if mode=="large":
        await expect(page.locator("[data-workout-review]")).to_contain_text("too extensive")
        after=await read();assert after.pop("coachReview")["failure"]=="large" and after==before
        assert not calls
    elif mode in ("revoke","account"):
        await asyncio.wait_for(pending.wait(),timeout=8)
        if mode=="revoke":
            await page.evaluate("""async()=>{const s=await RWDB.get('kv','state');
               s.settings.aiConsent=false;await RWDB.put('kv','state',s)}""")
        else:await page.evaluate("""async()=>{const s=await RWDB.get('kv','state');
               s.settings.aiPass='changed';await RWDB.put('kv','state',s)}""")
        release.set()
        await page.wait_for_timeout(750)
        assert await read()==before
    else:
        await expect(page.get_by_text("One bench set was logged at 135 lb.",exact=True)).to_be_visible(timeout=6000)
        after=await read();assert after.pop("coachReview")["status"]=="ready" and after==before
        await page.reload();await expect(page.get_by_text("One bench set was logged at 135 lb.",exact=True)).to_be_visible()
        assert len(calls)==(2 if mode in ("budget","malformed","provider","timeout") else 1),calls
    assert not errors,errors
    await ctx.close();print("PASS",mode)

async def main():
    async with async_playwright() as p:
        browser=await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        for mode in os.environ.get("REVIEW_CASES","legacy,slow,budget,malformed,provider,timeout,revoke,account,large,authorized").split(","):
            await scenario(browser,mode)
        await browser.close()
asyncio.run(main())
