"""No unsolicited AI review; tab and private-feedback changes do not duplicate a workout review."""
import asyncio
import os
import re
from playwright.async_api import async_playwright, expect

async def _finish_tap(pg, button):
    """Tap Finish; if the early-finish confirmation (#942) opens, confirm it. Otherwise behaves as before."""
    await button.click()
    confirm = pg.locator('#sheet [data-act="finishW"][data-confirmed="1"]')
    try: await confirm.wait_for(state="visible", timeout=1200)
    except Exception: return
    await confirm.click()


BASE=os.environ.get("REPWRIGHT_TEST_URL","http://127.0.0.1:3187").rstrip("/")

async def automatic_backlog_foreground_only(browser):
    ctx=await browser.new_context(service_workers="block",viewport={"width":390,"height":844})
    await ctx.add_init_script("""window.backlogHidden=sessionStorage.getItem('fixtureHidden')==='1';
      Object.defineProperty(document,'hidden',{get:()=>backlogHidden});
      window.showBacklog=visible=>{backlogHidden=!visible;document.dispatchEvent(new Event('visibilitychange'));};""")
    calls=[]; release=asyncio.Event(); health=asyncio.Event(); started=asyncio.Event(); unexpected=[]
    async def route(r):
        url=r.request.url
        if not url.startswith(BASE+"/"): return await r.abort()
        if url.endswith("/api/health"):
            await r.fulfill(json={"ok":True,"ai":True,"provider":"openai","passcode":False})
            health.set()
            return
        if url.endswith("/api/ai"):
            body=r.request.post_data_json
            assert body["task"]=="json"
            calls.append(body["prompt"])
            n=len(calls)
            started.set()
            if n==1: await release.wait()
            return await r.fulfill(json={"json":{"summary":f"Local mock review {n}","highlights":[],"nextTime":[]}})
        if r.request.method!="GET":
            unexpected.append(url)
            return await r.abort()
        return await r.continue_()
    await ctx.route("**/*",route)
    page=await ctx.new_page()
    errors=[];page.on("pageerror",lambda e:errors.append(str(e)))
    await page.goto(BASE+"/#history")
    await page.wait_for_function("()=>!!window.__rw?.state.S")
    await page.evaluate("""async()=>{
        const s=window.__rw.state.S;
        Object.assign(s.settings,{aiConsent:true,aiConsentProvider:'openai',automaticWorkoutReviews:true});
        await RWDB.put('kv','state',s);
        for(let i=1;i<=5;i++){
          const t=Date.now()-i*60000;
          await RWDB.put('sessions','backlog-'+i,{id:'backlog-'+i,name:'Backlog fixture '+i,start:t,end:t+20000,
            source:'repwright',volumeLb:80,setCount:1,prs:[],coachReview:{status:'pending',provider:'openai'},
            exercises:[{uid:'e'+i,exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',
              sets:[{id:'s'+i,t:'n',w:String(10+i),r:'8',u:'lb',done:true}]}]});
        }
        sessionStorage.setItem('fixtureHidden','1');
    }""")
    async def ready(n):
        for _ in range(80):
            found=await page.evaluate("async()=>(await RWDB.all('sessions')).filter(([,x])=>x.coachReview.status==='ready').length")
            if found==n: return
            if found>n: break
            await asyncio.sleep(0.05)
        assert found==n, f"expected {n} durable reviews, found {found}; observed {len(calls)} requests"
    health.clear()
    await page.reload()
    await asyncio.wait_for(health.wait(),timeout=8)
    await expect(page.get_by_text("Backlog fixture 1",exact=True)).to_be_visible()
    await page.wait_for_timeout(350) # Observe whether hidden boot attempts any automatic POST.
    assert not calls, f"hidden boot launched {len(calls)} automatic reviews"
    await page.evaluate("()=>showBacklog(true)")
    await asyncio.wait_for(started.wait(),timeout=8)
    await page.evaluate("()=>{document.dispatchEvent(new Event('visibilitychange'));window.dispatchEvent(new Event('online'));}")
    # Another same-origin foreground tab must not start a different queued
    # review while this tab holds the automatic drain.
    other=await ctx.new_page()
    other.on("pageerror",lambda e:errors.append(str(e)))
    async with other.expect_response(lambda response:response.url.endswith("/api/health")) as peer_health:
        await other.goto(BASE+"/#history")
    assert (await peer_health.value).ok
    await expect(other.get_by_text("Backlog fixture 1",exact=True)).to_be_visible()
    assert await other.evaluate("()=>typeof navigator.locks?.request==='function'")
    await other.wait_for_timeout(350)
    assert len(calls)==1, f"automatic review overlap across events or tabs: {len(calls)}"
    await other.close()

    await page.evaluate("()=>showBacklog(false)")
    release.set()
    await ready(1)
    await page.wait_for_timeout(200)
    assert len(calls)==1, "hiding must not discard a dispatched result or launch another review"
    await page.evaluate("()=>showBacklog(true)")
    await ready(4)
    await page.wait_for_timeout(250)
    assert len(calls)==4, "one visibility trigger must cap additional automatic reviews at three"
    await page.evaluate("()=>document.dispatchEvent(new Event('visibilitychange'))")
    await ready(5)
    assert len(calls)==len(set(calls))==5 and not unexpected and not errors,(calls,unexpected,errors)
    await ctx.close()

async def exact_dated_recap_is_private_and_never_substitutes(browser):
    ctx=await browser.new_context(viewport={"width":390,"height":844},timezone_id="UTC",service_workers="block")
    blocked=[]
    async def offline(route):
        url=route.request.url
        if not url.startswith(BASE+"/") or route.request.method!="GET":
            blocked.append((route.request.method,url))
            return await route.abort()
        if url.endswith("/api/health"):
            return await route.fulfill(json={"ok":True,"ai":True,"provider":"openai","passcode":False})
        return await route.continue_()
    await ctx.route("**/*",offline)
    page=await ctx.new_page()
    errors=[]
    page.on("pageerror",lambda e:errors.append(str(e)))
    await page.clock.set_fixed_time("2026-12-09T12:00:00Z")
    await page.goto(BASE+"/#coach")
    await page.wait_for_function("()=>window.__rw?.state.S")
    marker="Private named dated review note fixture"
    await page.evaluate("""async note=>{
      const s=(await RWDB.get('kv','state'))??window.__rw.state.S;
      Object.assign(s.settings,{aiConsent:true,aiConsentProvider:'openai',automaticWorkoutReviews:false,guideAutoStart:false});
      await RWDB.put('kv','state',s);
      const instant=s=>Date.parse(s+'Z'),strength=(id,name)=>({uid:id,exId:'barbell-bench-press',name,kind:'strength',
        target:{sets:1,reps:'8'},sets:[{id:id+'-row',t:'n',done:true,r:'6',w:'135',u:'lb',feedback:{note}}]});
      const write=(id,name,start,end,exercises)=>RWDB.put('sessions',id,{id,name,start:instant(start),end:instant(end),
        source:'repwright',setCount:1,volumeLb:810,prs:[],workoutNote:note,overallFeedback:{version:1,effort:7,note},exercises});
      await write('dated-upper','Night Shift Upper','2026-12-08T23:30:00','2026-12-09T00:15:00',
        [strength('upper','Barbell bench press')]);
      await write('dated-rower','Morning Rower','2026-12-08T08:00:00','2026-12-08T08:30:00',
        [{uid:'rower',exId:'rowing-machine',name:'Rowing machine',kind:'cardio',target:{sets:1,reps:'10 min'},
          sets:[{id:'rower-row',t:'n',done:true,min:'10'}]}]);
      await write('newest','Newer workout decoy','2026-12-09T08:00:00','2026-12-09T08:30:00',
        [strength('newest','Newer workout decoy lift')]);
      await RWDB.put('kv','active',{id:'active',name:'Current workout decoy',start:instant('2026-12-09T10:00:00'),
        exercises:[strength('active','Current workout decoy lift')],swaps:[]});
    }""",marker)
    await page.reload()
    read=lambda:page.evaluate("()=>Promise.all([RWDB.all('sessions'),RWDB.get('kv','active')])")
    before=await read()
    async def ask(words):
        await page.locator("#coachIn").fill(words)
        await page.locator("#coachForm").get_by_role("button",name="Send",exact=True).click()
        return page.locator("#chat .msg.a").last
    named=await ask('How did my workout "Night Shift Upper" on 2026-12-08 go?')
    await expect(named).to_contain_text("Saved workout: Night Shift Upper")
    await expect(named).to_contain_text("1 set below the 8-rep target")
    await expect(named).to_contain_text("On-device answer")
    for hidden in (marker,"Morning Rower","Newer workout decoy","Current workout decoy"):
        await expect(named).not_to_contain_text(hidden)
    await expect(await ask("How did my workout on 2026-12-08 go?")).to_contain_text("More than one saved workout")
    await expect(await ask("How did my workout on 2026-12-09 go?")).to_contain_text("Saved workout: Newer workout decoy")
    await expect(await ask("How did my workout on 2026-02-30 go?")).to_contain_text("valid date in YYYY-MM-DD")
    await expect(await ask("How did my workout yesterday go?")).to_contain_text("valid date in YYYY-MM-DD")
    await expect(await ask('How did my workout "Night Shift Upper" go?')).to_contain_text("valid date in YYYY-MM-DD")
    await expect(await ask("How did my workout on 2026-12-07 go?")).to_contain_text("No saved workout matches")
    await expect(await ask('How did my workout "Night Shift" on 2026-12-08 go?')).to_contain_text("No saved workout matches")
    await expect(await ask("How did my last workout go?")).to_contain_text("Newer workout decoy")
    await expect(await ask("How am I doing so far?")).to_contain_text("still in progress")
    assert await read()==before and not blocked and not errors,(blocked,errors)
    await ctx.close()

async def home_wake_private_recap(b,mode):
 ctx=await b.new_context(viewport={'width':390,'height':844},service_workers='block',timezone_id='UTC')
 blocked=[]
 async def route(r):
  if not r.request.url.startswith(BASE+"/") or r.request.method!="GET":
   blocked.append(r.request.url);return await r.abort()
  if r.request.url.endswith('/api/health'):return await r.fulfill(json={'ok':True,'ai':False,'passcode':False})
  await r.continue_()
 await ctx.route('**/*',route)
 await ctx.add_init_script("""window.RW_NATIVE={guidedCoach:true,platform:'ios',coachWake:true};window.mic=[];window.lines=[];
 window.ReactNativeWebView={postMessage:msg=>mic.push(JSON.parse(msg))};window.SpeechSynthesisUtterance=class{constructor(text){this.text=text;}};
 Object.defineProperty(window,'speechSynthesis',{value:{getVoices(){return [{name:'Installed',lang:'en-US',localService:true}]},
 cancel(){},speak(u){lines.push(u.text);setTimeout(()=>u.onend?.(),0);}}});""")
 p=await ctx.new_page(); p.set_default_timeout(4500); errors=[];p.on('pageerror',lambda e:errors.append(str(e)))
 await p.clock.install(time=__import__('datetime').datetime(2026,12,7,12,tzinfo=__import__('datetime').timezone.utc))
 await p.goto(BASE+'/#today')
 await p.get_by_role("button",name="Start blank workout").wait_for()

 await p.evaluate("""async mode=>{
  const s=window.__rw.state.S,now=Date.now(),start=now-1800000;
  Object.assign(s.settings,{aiConsent:false,coachMicMuted:false,coachWakeEnabled:true,coachName:'Steve',guideSpoken:true,
    deviceRoutineReadback:true,deviceVoiceFallback:true});
  if(mode==='optout')s.settings.deviceRoutineReadback=false;
  await RWDB.put('kv','state',s);
  await RWDB.put('sessions','latest',{id:'latest',name:'PRIVATE WORKOUT TITLE',source:'repwright',start,end:now-1000,
   volumeLb:1000,setCount:2,prs:[],prePost:{version:1,warmup:{status:'performed',minutes:3,category:'upper',at:start+180000}},
   overallFeedback:{version:1,effort:8,note:'PRIVATE NEVER READ NOTE'},
   exercises:[{uid:'bench',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',target:{sets:2,reps:'8'},
      sets:[{id:'warm',t:'w',done:true,r:'8',w:'40',u:'lb'},{id:'work',t:'n',done:true,r:'6',w:'125',u:'lb'}]},
    {uid:'bike',exId:'spin-bike-steady',name:'Spin bike — steady',kind:'cardio',target:{sets:1,reps:'12 min'},
      feedback:{stoppedEarly:true,effort:'hard',note:'PRIVATE CARDIO NOTE'},
      sets:[{id:'cardio',t:'n',done:true,min:'8',hr:'149'}]}]});
  await RWDB.put('sessions','old',{id:'old',name:'Older decoy',source:'repwright',start:now-100000,end:now-15000,
    exercises:[],completionOnly:true});
  if(mode==='tie'){const w=await RWDB.get('sessions','old');w.end=now-1000;await RWDB.put('sessions','old',w);}
  if(mode==='sparse'){const w=await RWDB.get('sessions','latest');w.exercises[0].sets[1].r='';await RWDB.put('sessions','latest',w);}
 }""",mode)
 await p.reload()
 count=lambda:p.evaluate("()=>mic.filter(m=>m.type==='guidedListen').length")
 read=lambda:p.evaluate("()=>RWDB.get('kv','active')")
 async def say(text):
  await p.evaluate("""text=>dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id:mic.findLast(m=>m.type==='guidedListen').id,text}}))""",text)
 async def hey(text):
  n=await count()
  await p.wait_for_function("()=>mic.some(m=>m.type==='coachWakePoll'&&m.name==='Steve')")
  await p.evaluate("""()=>{const w=mic.findLast(m=>m.type==='coachWakePoll');dispatchEvent(new CustomEvent('rw-coach-wake',{detail:{name:w.name,epoch:w.epoch}}));}""")
  await p.clock.run_for(900)
  await expect(p.get_by_role('dialog',name='Talk to Steve',exact=True)).to_be_visible()
  await p.wait_for_function("n=>mic.filter(m=>m.type==='guidedListen'&&m.source==='wake').length>n",arg=n)
  await say(text)

 initial=await p.evaluate("()=>RWDB.all('sessions')")
 assert not await read()
 if mode in ("stale","hidden"):
  await p.evaluate("""()=>{
    const read=RWDB.all;let checks=0;
    RWDB.all=(store,...args)=>{
      if(store!=='sessions'||++checks!==2)return read(store,...args);
      RWDB.all=read;
      return new Promise(resolve=>{window.releaseWakeRecap=()=>read(store,...args).then(resolve);});
    };
  }""")
 await hey("How did I do?")
 panel=p.get_by_role('dialog',name='Talk to Steve',exact=True)
 status=panel.locator('#liveCoachStatus')
 if mode in ("stale","hidden"):
  await p.wait_for_function("()=>typeof window.releaseWakeRecap==='function'")
  if mode=="stale":
   await p.evaluate("""async()=>{const w=await RWDB.get('sessions','latest');w.prePost.warmup.minutes=4;
     await RWDB.put('sessions','latest',w);window.releaseWakeRecap();}""")
   initial=await p.evaluate("()=>RWDB.all('sessions')")
  else:
   await p.evaluate("""()=>{Object.defineProperty(document,'hidden',{configurable:true,value:true});
    document.dispatchEvent(new Event('visibilitychange'));window.releaseWakeRecap();}""")
 if mode=="tie":
  await expect(status).to_contain_text("Two workouts share the latest finish time")
 elif mode!="hidden":
  await expect(status).to_contain_text("Last saved workout")
  assert "PRIVATE NEVER READ NOTE" not in await status.inner_text()
  assert "PRIVATE CARDIO NOTE" not in await status.inner_text()
 await p.clock.run_for(300)
 heard=await p.evaluate("()=>lines")
 if mode=="heard":
  assert len(heard)==1 and "1 working set" in heard[0] and "1 cardio entry" in heard[0]
  assert all(fact in heard[0] for fact in ("3 minutes of warm-up","8 minutes of cardio","target was 12 minutes","4 minutes short"))
  assert all(term not in heard[0] for term in ("PRIVATE","Barbell bench press","Spin bike","149"))
 else:
  assert not heard,heard
 assert await count()==1 and await p.evaluate("()=>RWDB.all('sessions')")==initial and not await read() and not blocked and not errors
 await ctx.close()
 print(f"PASS Home wake recap: {mode}")


async def main():
    async with async_playwright() as pw:
        browser=await pw.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx=await browser.new_context(viewport={"width":390,"height":844},is_mobile=True,has_touch=True)
        events=[]; response_allowed=asyncio.Event(); requested=asyncio.Event()
        response_summary="One set was logged."
        async def route(request):
            url=request.request.url
            if not url.startswith(BASE+"/"): return await request.abort()
            if url.endswith("/api/health"):
                return await request.fulfill(json={"ok":True,"ai":True,"provider":"openai","passcode":False})
            if url.endswith("/api/ai"):
                payload=request.request.post_data_json
                events.append(payload)
                requested.set()
                await response_allowed.wait()
                if payload.get("task")=="coach":
                    return await request.fulfill(json={"text":"Cloud fallback is not a factual local workout recap."})
                return await request.fulfill(json={"json":{"summary":response_summary,"highlights":[],"nextTime":[]}})
            if request.request.method=="POST": return await request.abort()
            return await request.continue_()
        await ctx.route("**/*",route)
        page=await ctx.new_page()
        await page.goto(BASE+"/#settings/all")
        await page.get_by_label("Allow AI features to send the needed data to OpenAI").check()
        auto=page.get_by_label("Automatically request AI workout reviews")
        await expect(auto).to_be_checked()
        await auto.uncheck()
        await page.evaluate("""async () => {
          const t=Date.now()-86400000;
          await RWDB.put('sessions','fixture-cost-review',{id:'fixture-cost-review',name:'Synthetic review',start:t,end:t+20000,
            source:'repwright',volumeLb:80,setCount:1,prs:[],coachReview:{status:'pending',provider:'openai'},
            exercises:[{uid:'e',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',
              sets:[{id:'s',t:'n',w:'10',r:'8',u:'lb',done:true}]}]});
        }""")
        await page.reload()
        await expect(auto).not_to_be_checked()
        await page.goto(BASE+"/#session/fixture-cost-review")
        second=await ctx.new_page()
        await second.goto(BASE+"/#session/fixture-cost-review")
        review=page.get_by_role("button",name="Analyze workout")
        other=second.get_by_role("button",name="Analyze workout")
        await expect(review).to_be_visible()
        await expect(other).to_be_visible()
        assert events==[],events
        await review.click()
        await expect(page.get_by_text("Coach is preparing more feedback",exact=False)).to_be_visible()
        await other.click()
        await second.wait_for_timeout(250)
        assert len(events)==1,events
        response_allowed.set()
        await expect(page.get_by_text("One set was logged.",exact=True)).to_be_visible()
        await page.reload()
        await expect(page.get_by_text("One set was logged.",exact=True)).to_be_visible()
        assert len(events)==1,events
        # Finishing with automatic reviews enabled starts a legitimate mock
        # request. Saving private reflection while that response is pending
        # must not change the training evidence or trigger another request.
        await second.close()
        response_allowed.clear()
        requested.clear()
        response_summary="A completed bench press set was recorded."
        workout_id="fixture-private-review"
        private_note="Private only: my unshared workout reflection"
        await page.goto(BASE+"/#settings/all")
        await auto.check()
        await expect(auto).to_be_checked()
        await page.evaluate("""async id=>{
          const t=Date.now()-60000;
          await RWDB.put('kv','active',{id,name:'Review with private feedback',start:t,swaps:[],
            exercises:[{uid:'bench',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',
              sets:[{id:'done',t:'n',w:'65',r:'8',u:'lb',done:true,at:t+30000}]}]});
        }""",workout_id)
        await page.goto(BASE+"/#train")
        await page.reload()
        await _finish_tap(page, page.locator('[data-act="finishW"]').first)
        await expect(page.get_by_role("dialog")).to_contain_text("Workout complete")
        await asyncio.wait_for(requested.wait(),timeout=8)
        assert len(events)==2,events
        section=page.get_by_role("region",name="Private workout feedback",exact=True)
        await section.locator('select[name="effort"]').select_option("6")
        await section.locator('textarea[name="note"]').fill(private_note)
        await section.get_by_role("button",name="Save workout feedback",exact=True).click()
        await expect(section.get_by_role("status")).to_have_text("Workout feedback saved.")
        assert len(events)==2,events
        before=await page.evaluate("id=>RWDB.get('sessions',id)",workout_id)
        assert before["coachReview"]["status"]=="pending",before
        assert before["overallFeedback"]=={"version":1,"effort":6,"note":private_note},before
        response_allowed.set()
        await expect(page.get_by_text(response_summary,exact=True)).to_be_visible()
        after=await page.evaluate("id=>RWDB.get('sessions',id)",workout_id)
        assert after["coachReview"]["status"]=="ready" and after["coachReview"]["summary"]==response_summary,after
        assert after["overallFeedback"]==before["overallFeedback"],after
        await page.goto(BASE+"/#session/"+workout_id)
        await page.reload()
        await expect(page.get_by_text(response_summary,exact=True)).to_be_visible()
        await expect(section.locator('textarea[name="note"]')).to_have_value(private_note)
        # The held automatic review above added exactly one request, even
        # after publishing and reloading, never a retry caused by reflection.
        assert len(events)==2,events
        assert all(private_note not in str(event) and "overallFeedback" not in str(event) for event in events),events
        await page.goto(BASE+"/#settings/all")
        await expect(auto).to_be_checked()
        # A normal Coach query is answered from logged evidence even when a
        # cloud provider is available and consent is enabled.
        events.clear()
        local_ctx=await browser.new_context(viewport={"width":390,"height":844},is_mobile=True,has_touch=True)
        await local_ctx.route("**/*",route)
        local=await local_ctx.new_page()
        local.set_default_timeout(8000)
        await local.goto(BASE+"/#settings/all")
        await local.get_by_label("Allow AI features to send the needed data to OpenAI").check()
        await local.get_by_label("Automatically request AI workout reviews").uncheck()
        marker="Unshared whole-workout reflection fixture"
        await local.evaluate("""async note=>{
          const now=Date.now(), h={start:now-1800000,end:now-300000,source:'repwright',volumeLb:1625,setCount:4,prs:[]};
          const bench=(r,id)=>({id,t:'n',w:'125',u:'lb',r:String(r),done:true});
          await RWDB.put('sessions','exact-latest-recap',{...h,id:'exact-latest-recap',name:'Latest finish fixture',
            overallFeedback:{version:1,effort:7,note},exercises:[
              {uid:'bench',exId:'barbell-bench-press',kind:'strength',name:'Barbell bench press',
                target:{sets:3,reps:'8-10'},sets:[bench(8,'b1'),bench(5,'b2')]},
              {uid:'bike',exId:'stationary-bike',kind:'cardio',name:'Stationary bike',
                target:{sets:1,reps:'12 min'},sets:[{id:'bike-1',t:'n',done:true,min:'8'}],
                feedback:{effort:'hard',stoppedEarly:true,note:'A separate private exercise note'}},
              {uid:'row',exId:'rowing-machine',kind:'cardio',name:'Rowing machine',
                target:{sets:1,reps:'5 min'},sets:[{id:'row-1',t:'n',done:true,min:'5'}]}
            ]});
          // More recently started, but finished earlier; never pick by array
          // order or start time for an explicit request about the last workout.
          await RWDB.put('sessions','earlier-finish-recap',{...h,id:'earlier-finish-recap',
            start:now-700000,end:now-500000,name:'Earlier finish decoy',setCount:1,
            exercises:[{uid:'decoy',exId:'lat-pulldown',name:'Lat pulldown',kind:'strength',sets:[bench(10,'decoy')]}]});
        }""",marker)
        await local.goto(BASE+"/#coach")
        await local.reload()

        async def local_ask(text):
            await local.locator("#coachIn").fill(text)
            await local.locator("#coachForm").get_by_role("button",name="Send",exact=True).click()
            return local.locator("#chat .msg.a").last

        def check_private(text):
            assert marker not in text and "A separate private exercise note" not in text,text
            assert not events,events

        completed=await local_ask("How did I do?")
        await expect(completed).to_contain_text("2 working sets and 2 cardio entries")
        await expect(completed).to_contain_text("On-device answer")
        await expect(completed).to_contain_text("1 set below the 8-rep target minimum")
        await expect(completed).to_contain_text("2 of 3 planned sets logged")
        await expect(completed).to_contain_text("You reported stopping early")
        await expect(completed).to_contain_text(re.compile(r"8:00 logged.*12:00 target.*4:00 short"))
        await expect(completed).to_contain_text("meeting the 5:00 time target")
        recap=await completed.inner_text()
        assert "Stationary bike" in recap and "Earlier finish decoy" not in recap
        check_private(recap)

        await local.evaluate("""async()=>{
          const start=Date.now()-20000;
          await RWDB.put('kv','active',{id:'unfinished-review-fixture',name:'Ongoing workout fixture',start,swaps:[],
            exercises:[{uid:'ongoing',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',
              target:{sets:2,reps:'8'},sets:[{id:'a',t:'n',w:'95',r:'8',u:'lb',done:true},
                {id:'b',t:'n',done:false,w:'',r:''}]}]});
        }""")
        await local.reload()
        ongoing=await local_ask("How did I do?")
        await expect(ongoing).to_contain_text("in progress")
        await expect(ongoing).to_contain_text("1 working set")
        current=await ongoing.inner_text()
        assert "Latest finish fixture" not in current and "Stationary bike" not in current,current
        check_private(current)
        assert await local.evaluate("async()=>!(await RWDB.get('sessions','unfinished-review-fixture'))")

        explicit=await local_ask("How did my last workout go?")
        await expect(explicit).to_contain_text("Latest finish fixture")
        await expect(explicit).to_contain_text("1 set below the 8-rep target minimum")
        check_private(await explicit.inner_text())
        await expect(local.locator("#chat")).not_to_contain_text(marker)

        # Completion-only is a valid newest record, but cannot be graded
        # from older sets. A latest-finish tie must not pick a record at all.
        await local.evaluate("""async()=>{
          const now=Date.now();
          await RWDB.put('sessions','mark-only-review',{id:'mark-only-review',name:'Mark-only latest fixture',
            start:now-60000,end:now-1000,source:'repwright',completionOnly:true,exercises:[],setCount:0,prs:[]});
        }""")
        marked=await local_ask("How did I do in my last workout?")
        await expect(marked).to_contain_text("Mark-only latest fixture")
        marked_text=await marked.inner_text()
        assert "No working sets or cardio details were logged." in marked_text,marked_text
        assert "8-rep" not in marked_text and "Stationary bike" not in marked_text,marked_text
        check_private(marked_text)
        await local.evaluate("""async()=>{
          const newest=await RWDB.get('sessions','mark-only-review');
          await RWDB.put('sessions','same-finish-review',{...newest,id:'same-finish-review',name:'Tied finish fixture'});
        }""")
        tied=await local_ask("How did my last workout go?")
        await expect(tied).to_contain_text(re.compile(r"(?:two|more than one|multiple) workouts.*(?:same|share|match)",re.I))
        tie_text=await tied.inner_text()
        assert "Mark-only latest fixture" not in tie_text and "Tied finish fixture" not in tie_text,tie_text
        check_private(tie_text)

        # Past Workouts can mark a date done without recording a finish time.
        # Recognize that latest day, but never invent an order within it.
        await local.evaluate("""async()=>{
          for(const [id,s] of await RWDB.all('sessions')){
            const day=new Date(s.start);day.setDate(day.getDate()-2);
            await RWDB.put('sessions',id,{...s,start:+day,end:s.end==null?null:s.end-2*86400000});
          }
          const day=new Date();day.setHours(0,0,0,0);
          await RWDB.put('sessions','date-only-mark',{id:'date-only-mark',name:'Saved day only fixture',
            start:+day,dateOnly:true,source:'past-workout',completionOnly:true,exercises:[],setCount:0,prs:[]});
        }""")
        date_only=await local_ask("How did my last workout go?")
        await expect(date_only).to_contain_text("Saved day only fixture")
        await expect(date_only).to_contain_text("No working sets or cardio details were logged.")
        check_private(await date_only.inner_text())
        await local.evaluate("""async()=>{
          const prior=await RWDB.get('sessions','date-only-mark');
          await RWDB.put('sessions','same-dated-mark',{...prior,id:'same-dated-mark',name:'Unordered date fixture'});
        }""")
        unordered=await local_ask("How did my last workout go?")
        await expect(unordered).to_contain_text("their finish order isn’t recorded")
        assert "Saved day only fixture" not in await unordered.inner_text()
        check_private(await unordered.inner_text())
        await local_ctx.close()
        for mode in ("heard","optout","sparse","tie","stale","hidden"):
            await home_wake_private_recap(browser,mode)
        await exact_dated_recap_is_private_and_never_substitutes(browser)
        await automatic_backlog_foreground_only(browser)
        await browser.close()
    print("PASS Chromium: manual-only review avoids duplicate tab requests; private feedback preserves one held automatic review, and local Coach reports only exact workout evidence.")

asyncio.run(main())
