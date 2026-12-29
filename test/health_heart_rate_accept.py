"""iPhone app with Apple Watch heart-rate import on: cardio sets in Train show no heart-rate typing boxes and say the
reading comes from Apple Health (with the imported value when there is one). The web app, and the iPhone app with
the import off, keep the boxes. All non-loopback traffic blocked."""
import asyncio, os, re
from playwright.async_api import async_playwright, expect

BASE = os.environ.get("RW_BASE", "http://127.0.0.1:3187")
SEED = """async ([since, hr]) => {
  const now = Date.now(), state = (await RWDB.get('kv','state')) ?? JSON.parse(JSON.stringify(window.__rw.state.S));
  Object.assign(state, {welcomeDismissed:true});
  Object.assign(state.settings, {autoHeartRateSince:since, aiConsent:false, guideAutoStart:false, readinessCheckIn:false});
  const sets = [{id:'a', t:'n', done:!!hr, at:now - 60000, ...(hr ? {hr, hrSource:'health'} : {})}, {id:'b', t:'n'}];
  await RWDB.put('kv','state', state);
  await RWDB.put('kv','active', {id:'hr-'+now, name:'Bike', start:now - 120000, swaps:[], exercises:[
    {uid:'bike', exId:'spin-bike-steady', name:'Spin bike — steady', kind:'cardio', target:{sets:2, reps:'10 min', rest:60}, sets}]});
}"""

async def run(browser, native, since, hr):
    ctx = await browser.new_context(viewport={"width":390, "height":844}, service_workers="block")
    async def local(r):
        if not r.request.url.startswith(BASE + "/"): return await r.abort()
        if r.request.url.endswith("/api/health"): return await r.fulfill(json={"ok":True, "ai":False, "passcode":False})
        return await r.continue_()
    await ctx.route("**/*", local)
    if native: await ctx.add_init_script("window.RW_NATIVE={platform:'ios',heartRateAuto:true,heartRateImport:true};")
    page = await ctx.new_page(); errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    await page.goto(BASE + "/#train")
    await page.wait_for_function("()=>window.__brLaunch?.isReady()&&!!window.__rw?.state.S")
    await page.evaluate(SEED, [since, hr])
    await page.reload(); await page.wait_for_function("()=>window.__brLaunch?.isReady()&&!!window.__rw?.state.ACTIVE")
    await page.goto(BASE + "/#train")
    boxes = page.locator('[data-in="hr"]')
    note = page.locator("[data-hr-health]")
    assert not errors, errors
    return ctx, boxes, note

async def active_round(browser, automatic, paused=False):
    ctx = await browser.new_context(viewport={"width":390,"height":844}, service_workers="block")
    async def local(r):
        if not r.request.url.startswith(BASE + "/"): return await r.abort()
        if r.request.url.endswith("/api/health"): return await r.fulfill(json={"ok":True,"ai":False,"passcode":False})
        return await r.continue_()
    await ctx.route("**/*",local)
    await ctx.add_init_script("""window.RW_NATIVE={platform:'ios',heartRateAuto:true,heartRateImport:true,guidedCoach:true};
      window.heartCalls=[]; window.said=[];
      window.SpeechSynthesisUtterance=class {constructor(text){this.text=text}};
      speechSynthesis.getVoices=()=>[{name:'Fixture',lang:'en-US',localService:true}];
      speechSynthesis.speak=u=>{said.push(u.text);setTimeout(()=>u.onend?.(),20)};
      window.ReactNativeWebView={postMessage:raw=>{const m=JSON.parse(raw);
        if(m.type==='importHeartRate'){heartCalls.push(m);setTimeout(()=>dispatchEvent(new CustomEvent('rw-heart-rate',{detail:{id:m.id,bpm:146}})),30);}
      }};
    """)
    page=await ctx.new_page()
    await page.clock.install()
    await page.goto(BASE+"/#train")
    await page.wait_for_function("()=>window.__brLaunch?.isReady()&&!!window.__rw?.state.S")
    await page.evaluate("""async automatic=>{
      const now=Date.now(),s=window.__rw.state.S;
      s.welcomeDismissed=true;
      Object.assign(s.settings,{autoHeartRateSince:automatic?now-300000:0,aiConsent:false,
        guideAutoStart:false,guideSpoken:true,guideHeartRate:true,guideEffort:false,
        guideQuiet:false,guideCardio:false,coachMicMuted:false,intervalCountdown:false});
      s.voiceEngine='device';
      await RWDB.put('kv','state',s);
      const bike={uid:'bike',exId:'spin-bike-intervals',name:'Spin intervals',kind:'cardio',
        target:{sets:1,reps:'30 s hard',rest:30},sets:[{id:'round',t:'n',done:false}]};
      await RWDB.put('kv','active',{id:'health-round',name:'Intervals',start:now-120000,swaps:[],exercises:[bike],
        interval:{clockId:'healthround1',work:30,recovery:30,exercise:'bike',exId:bike.exId,
          sets:['round'],index:0,phase:'work',end:now+20000}});
    }""",automatic)
    await page.reload();await page.wait_for_function("()=>window.__brLaunch?.isReady()&&!!window.__rw?.state.ACTIVE")
    await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
    await page.get_by_label("Ask for my heart rate during cardio",exact=True).check()
    await page.locator("#guideStart").click()
    if paused:
        await page.locator('[data-act="intervalPause"]').click()
        await page.wait_for_function("()=>__rw.state.ACTIVE.interval.pausedMs>0")
        await page.clock.fast_forward(10000)
        await page.locator('[data-act="intervalResume"]').click()
        await page.wait_for_function("()=>!__rw.state.ACTIVE.interval.pausedMs")
    await page.clock.fast_forward(22000)
    await page.wait_for_function("()=>__rw.state.ACTIVE?.interval?.phase==='recovery'")
    if automatic:
        await expect(page.locator("#intervalHeartStatus")).to_have_count(0)
        await expect(page.locator('[data-act="guideHeartListen"]')).to_have_count(0)
    else:
        # With opt-in off, the manual prompt may already have entered its live listening state.
        await expect(page.locator("#intervalHeartStatus")).to_contain_text(re.compile(r"Enter your average heart rate|Listening for your BPM"))
        await expect(page.locator('[data-act="guideHeartListen"]')).to_be_visible()
        assert await page.evaluate("()=>heartCalls.length===0")
    await page.clock.fast_forward(32000)
    await page.wait_for_function("()=>__rw.state.ACTIVE.exercises[0].sets[0].done===true")
    if paused:
        await page.clock.fast_forward(4000)
        saved=await page.evaluate("()=>RWDB.get('kv','active')")
        assert saved["exercises"][0]["sets"][0]["hrSpanInterrupted"] is True
        assert await page.evaluate("()=>heartCalls.length===0")
        await expect(page.get_by_role("button",name="Enter manually for interval set 1")).to_be_visible()
        print("  ok paused interval: no guessed reading; optional manual fallback")
    elif automatic:
        await page.clock.fast_forward(4000)
        await page.wait_for_function("()=>__rw.state.ACTIVE?.exercises?.[0]?.sets?.[0]?.hr==='146'")
        saved=await page.evaluate("()=>RWDB.get('kv','active')")
        assert saved["exercises"][0]["sets"][0]["hrSource"]=="health"
        requests=await page.evaluate("()=>heartCalls")
        assert len(requests)==1 and requests[0]["to"]-requests[0]["from"]==60000, requests
        await page.reload()
        await page.wait_for_function("""()=>window.__brLaunch?.isReady() &&
          window.__rw?.state?.ACTIVE?.id==='health-round' &&
          __rw.state.ACTIVE.exercises[0].sets[0].hr==='146' &&
          __rw.state.ACTIVE.exercises[0].sets[0].hrSource==='health'""")
        print("  ok interval automatic: no manual prompt, exact Health span saved and survives reload")
    else:
        assert await page.evaluate("()=>heartCalls.length===0")
        print("  ok interval permission off: manual input remains and no Health request")
    await ctx.close()

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx, boxes, note = await run(browser, True, 1, 0)
        await expect(boxes).to_have_count(0); await expect(note).to_contain_text("comes from Apple Health after you log each set")
        print("  ok iPhone app, import on: no heart-rate boxes, says it comes from Apple Health"); await ctx.close()
        ctx, boxes, note = await run(browser, True, 1, 142)
        await expect(boxes).to_have_count(0); await expect(note).to_contain_text("Set 1: 142 bpm from Apple Health")
        print("  ok iPhone app, import on: shows the imported reading"); await ctx.close()
        ctx, boxes, note = await run(browser, True, 0, 0)
        await expect(boxes).to_have_count(2); await expect(note).to_have_count(0)
        print("  ok iPhone app, import off: boxes stay"); await ctx.close()
        ctx, boxes, note = await run(browser, False, 1, 0)
        await expect(boxes).to_have_count(2); await expect(note).to_have_count(0)
        print("  ok web app: boxes stay"); await ctx.close()
        await active_round(browser, True)
        await active_round(browser, False)
        await active_round(browser, True, paused=True)
        await browser.close()
        print("PASS Apple Watch heart-rate import hides the typing boxes in the iPhone app only")

asyncio.run(main())
