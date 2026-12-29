"""Chromium acceptance for spoken interval countdowns and cumulative distance (RW-18.02, RW-18.03). Synthetic data."""
import asyncio, os
from datetime import datetime, timezone
from playwright.async_api import async_playwright, expect
BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
CHROMIUM = os.environ.get("REPWRIGHT_CHROMIUM")
SPEECH = """window.__said = []; Object.defineProperty(window, 'speechSynthesis', {configurable:true, value:{
  speaking:false, speak(u) { window.__said.push(u.text); }, cancel() {}, getVoices() { return []; } }});
window.cardioTones=[];
window.AudioContext=class {
  constructor(){this.state="suspended";this.currentTime=0;this.destination={};}
  resume(){this.state="running";return Promise.resolve();}
  createGain(){return {connect(){},gain:{setValueAtTime(){},exponentialRampToValueAtTime(){}}};}
  createOscillator(){const ctx=this;return {frequency:{},connect(){},start(){if(ctx.state==="running")window.cardioTones.push(this.frequency.value);},stop(){}};}
};"""

async def return_from_sleep(browser):
    """Simulate a suspended webview with no callbacks until it is shown again."""
    ctx = await browser.new_context(viewport={"width":390,"height":844}, is_mobile=True, has_touch=True)
    await ctx.route("**/*", lambda r: r.continue_() if r.request.url.startswith(BASE + "/") else r.abort())
    await ctx.add_init_script(SPEECH + """
      window.visibilityFixture=false;
      Object.defineProperty(document,"hidden",{get:()=>window.visibilityFixture});
      window.timerVibrations=[];
      Object.defineProperty(navigator,"vibrate",{value:p=>{window.timerVibrations.push(p);return true;}});
    """)
    page = await ctx.new_page()
    errors=[];page.on("pageerror",lambda error: errors.append(str(error)))
    await page.clock.install()
    await page.goto(BASE + "/#train")
    await page.wait_for_function("()=>window.__rw?.state.S")
    for kind in ["rest", "warmup", "steady", "interval"]:
        await page.evaluate("""async kind=>{
          const now=Date.now();
          const strength=kind==="rest"||kind==="warmup";
          const exId=strength?"barbell-bench-press":kind==="steady"?"spin-bike-steady":"spin-bike-intervals";
          const e={uid:'ex',exId,name:strength?"Bench press":"Spin bike",kind:strength?"strength":"cardio",
            target:{sets:2,reps:strength?"8":kind==="steady"?"1 min":"30 s hard",rest:60},
            sets:[{id:'one',t:'n',done:kind==="rest"},{id:'two',t:'n'}]};
          const w={id:kind,name:'Sleep and resume',start:now,swaps:[],exercises:[e]};
          const s=(await RWDB.get('kv','state'))??structuredClone(window.__rw.state.S);
          Object.assign(s.settings,{sound:true,vibrate:true,intervalCountdown:false,guideAutoStart:false});
          await RWDB.put('kv','state',s);
          if(kind==="rest"){w.restEnd=now+120000;w.restFor=e.name;}
          else if(kind==="warmup"){w.phaseTimer={version:1,phase:'warmup',target:60,elapsed:0,status:'running',startedAt:now};}
          else w.interval={work:kind==="steady"?60:30,recovery:60,...(kind==="steady"?{steady:true}:{}),
            exercise:e.uid,exId,sets:kind==="steady"?['one']:['one','two'],index:0,phase:'work',end:now+30000};
          await RWDB.put('kv','active',w);
        }""",kind)
        await page.reload()
        # Wait for boot to restore the clock, not just to read the workout.
        # Active data can become visible while boot still awaits other stores.
        clock={"rest":"#timer","warmup":"#phaseClock","steady":"#intervalTimer","interval":"#intervalTimer"}[kind]
        await expect(page.locator(clock)).to_be_visible()
        await page.evaluate("""async kind=>{
          await armWorkoutAudio(true);
          const timeout=kind==="rest"?window.__rw.state.ACTIVE.restEnd:kind==="warmup"?
            window.__rw.state.ACTIVE.phaseTimer.startedAt+60000:window.__rw.state.ACTIVE.interval.end;
          const wall=Date.now;
          window.visibilityFixture=true;
          document.dispatchEvent(new Event('visibilitychange'));
          const offset=timeout-wall()+3500;
          Date.now=()=>wall()+offset;
          window.visibilityFixture=false;
          if(kind==="steady")window.dispatchEvent(new Event('rw-health-resume'));
          else document.dispatchEvent(new Event('visibilitychange'));
        }""",kind)
        if kind=="rest":
            await expect(page.locator("#restCompletion")).to_contain_text("didn’t play while BeyondRep was away")
            await page.wait_for_function("async()=>!(await RWDB.get('kv','active')).restEnd")
        if kind=="warmup":
            await expect(page.locator("#phaseReached")).to_contain_text("Warm-up time reached")
            await expect(page.locator("#phaseReached")).to_contain_text("didn’t play while BeyondRep was away")
            assert not (await page.evaluate("()=>RWDB.get('kv','active')")).get("prePost")
        if kind=="steady":
            await expect(page.locator("#intervalTimer")).to_have_count(0)
            receipt=page.locator('#cardioCompletion[role=status]')
            await expect(receipt).to_contain_text("Cardio complete and logged.")
            await expect(receipt).to_contain_text("The in-app chime didn’t play while BeyondRep was away or interrupted.")
            active=lambda:page.evaluate("()=>RWDB.get('kv','active')")
            done=await active()
            assert "interval" not in done and done["exercises"][0]["sets"][0]["min"]=="1.00"
            assert done["exercises"][0]["sets"][0]["done"] and not done["exercises"][0]["sets"][1].get("done")
            await page.evaluate("()=>window.dispatchEvent(new Event('rw-health-resume'))")
            await page.clock.fast_forward(1600)
            assert await active()==done
        if kind=="interval":
            await expect(page.get_by_text("Recover · Round 1 of 2",exact=True)).to_be_visible()
            await expect(page.locator('#cardioCompletion[role=status]')).to_be_hidden()
        assert await page.evaluate("()=>window.cardioTones")==[],kind
        assert await page.evaluate("()=>window.timerVibrations")==[],kind
    # The next boundary is later than the return. It still plays and logs the
    # exact completed round, without replaying the skipped work-to-rest chime.
    delay=await page.evaluate("()=>window.__rw.state.ACTIVE.interval.end-Date.now()+500")
    await page.clock.fast_forward(delay)
    await expect(page.get_by_text("Go hard · Round 2 of 2",exact=True)).to_be_visible()
    assert await page.evaluate("()=>window.cardioTones")==[880]
    stored=await page.evaluate("async()=>(await RWDB.get('kv','active')).exercises[0].sets")
    assert stored[0]["interval"]=={"work":30,"recovery":60} and not stored[1].get("done")
    receipt=page.locator('#cardioCompletion[role=status]')
    for outcome,detail in [("disabled","Timer chimes are off in Settings."),
                           ("unavailable","BeyondRep couldn’t start the chime.")]:
        await page.evaluate("""async outcome=>{
          const now=Date.now(),state=await RWDB.get('kv','state');
          Object.assign(state.settings,{sound:outcome!=='disabled',vibrate:false});
          await RWDB.put('kv','state',state);
          const e={uid:'receipt-bike',exId:'spin-bike-steady',name:'Spin bike',kind:'cardio',
            target:{sets:1,reps:'1 min'},sets:[{id:'receipt-round',t:'n'}]};
          await RWDB.put('kv','active',{id:'receipt-'+outcome,name:'Receipt fixture',start:now-52000,swaps:[],exercises:[e],
            interval:{steady:true,work:60,recovery:0,exercise:e.uid,exId:e.exId,sets:['receipt-round'],index:0,phase:'work',end:now+8000}});
        }""",outcome)
        await page.reload()
        await expect(page.locator('#intervalTimer')).to_be_visible()
        await expect(receipt).to_be_hidden()
        await page.evaluate("""async outcome=>{
          if(outcome==='unavailable'){
            AudioContext.prototype.createOscillator=()=>{throw Error('fixture local audio unavailable')};
            window.Audio=undefined;
            await armWorkoutAudio(true);
          }
        }""",outcome)
        delay=await page.evaluate("()=>window.__rw.state.ACTIVE.interval.end-Date.now()+500")
        await page.clock.fast_forward(delay)
        await expect(receipt).to_have_text("Cardio complete and logged. "+detail)
        durable=await page.evaluate("()=>RWDB.get('kv','active')")
        assert "interval" not in durable and durable["exercises"][0]["sets"][0]["done"]
        assert durable["exercises"][0]["sets"][0]["min"]=="1.00"
        await page.clock.fast_forward(5000)
        assert await page.evaluate("()=>RWDB.get('kv','active')")==durable
        assert await page.evaluate("()=>cardioTones")==[]
    # On this same page, replacement from another window must retire the
    # prior cardio receipt rather than leave it visible on the next workout.
    writer=await ctx.new_page()
    await writer.route("**/passive-cardio-receipt",lambda r:r.fulfill(content_type="text/html",body='<script src="/db.js"></script>'))
    await writer.goto(BASE+"/passive-cardio-receipt")
    await page.bring_to_front()
    await writer.evaluate("""async()=>{
      const row=await RWDB.get('kv','active');
      await RWDB.put('kv','active',{...row,id:'replacement-for-cardio-receipt',
        name:'New workout after cardio receipt',start:row.start+1});
    }""")
    await page.clock.run_for(250)
    await expect(receipt).to_be_hidden()
    assert await page.evaluate("()=>window.__rw.state.ACTIVE.id")=="replacement-for-cardio-receipt"
    assert not errors,errors
    await ctx.close()

async def observe_peer_chime_off(page):
    await page.evaluate("""()=>{
      const read=RWDB.readTimerChimeSetting;
      window.fixtureObservedChimeOff=false;
      window.fixtureObservedChimeOn=false;
      RWDB.readTimerChimeSetting=async()=>{
        const result=await read();
        if(result===false)window.fixtureObservedChimeOff=true;
        if(result===true)window.fixtureObservedChimeOn=true;
        return result;
      };
    }""")


async def pending_cardio_chime_ownership(browser):
    """A valid cardio boundary sounds once; stopping or replacing it retires delayed audio."""
    ctx = await browser.new_context(viewport={"width":390,"height":844}, service_workers="block")
    posts=[]
    async def route(r):
        if r.request.method != "GET":
            posts.append(r.request.url)
            return await r.abort()
        return await r.continue_() if r.request.url.startswith(BASE+"/") else await r.abort()
    await ctx.route("**/*",route)
    page=await ctx.new_page()
    await page.add_init_script(SPEECH + """
      window.cardioResumes=[];
      window.cardioFallback=[];
      window.cardioFixtureReady=false;
      addEventListener("rw-coach-readiness",()=>{cardioFixtureReady=true;});
      const HTMLAudio=window.Audio;
      window.Audio=function(src){
        if(!window.useCardioFallback)return new HTMLAudio(src);
        const audio=new EventTarget();
        audio.src=src;
        audio.play=()=>{
          cardioFallback.push(['request']);
          return new Promise(resolve=>{window.finishCardioFallback=()=>{
            if(audio.src)cardioFallback.push(['start']);
            resolve();
          };});
        };
        audio.pause=()=>cardioFallback.push(['pause']);
        window.cardioFallbackPlayer=audio;
        return audio;
      };
      const OriginalAudio=window.AudioContext;
      window.AudioContext=class extends OriginalAudio {
        constructor(){super();window.cardioContext=this;}
        resume(){
          if(!window.deferCardioResume)return super.resume();
          return new Promise(resolve=>cardioResumes.push(()=>{this.state="running";resolve();}));
        }
      };
    """)
    errors=[]
    page.on("pageerror",lambda err:errors.append(str(err)))
    await page.clock.install()
    await page.goto(BASE+"/#train")
    await page.wait_for_function("()=>window.__rw?.state.S")
    # Freeze async fallback time for deterministic cancellation assertions.
    clock_target=await page.evaluate("()=>Date.now()+1000")
    await page.clock.pause_at(datetime.fromtimestamp(clock_target/1000,timezone.utc))

    async def wait_for_cardio_startup():
        # The virtual clock is paused; poll startup's unrelated Train redraw
        # from Python before capturing controls that it can otherwise replace.
        for _ in range(100):
            if await page.evaluate("()=>cardioFixtureReady"):
                return
            await asyncio.sleep(.05)
        raise AssertionError("Startup readiness did not settle before using cardio controls")

    async def seed(mode):
        await page.evaluate("""async mode=>{
          const now=Date.now(), state=(await RWDB.get('kv','state'))??structuredClone(window.__rw.state.S);
          Object.assign(state.settings,{sound:true,vibrate:false,guideAutoStart:false,guideHeartRate:false,intervalCountdown:false});
          await RWDB.put('kv','state',state);
          const exercise={uid:'bike',exId:'spin-bike-intervals',name:'Spin bike',kind:'cardio',
            target:{sets:2,reps:'30 s hard',rest:60},sets:[{id:'one',t:'n'},{id:'two',t:'n'}]};
          const final=['natural-completion','os-interrupted'].includes(mode);
          if(final)exercise.sets[0].done=true;
          await RWDB.put('kv','active',{id:'tone-'+mode,name:'Cardio tone',start:now-1000,swaps:[],exercises:[exercise],
            interval:{work:30,recovery:60,exercise:exercise.uid,exId:exercise.exId,sets:['one','two'],
              index:final?1:0,phase:final?'recovery':'work',end:now+30000}});
        }""",mode)
        await page.reload()
        await expect(page.locator("#intervalTimer")).to_be_visible()
        await page.evaluate("""async mode=>{await armWorkoutAudio(true);
          const interrupted=mode.startsWith('os-interrupted');
          window.useCardioFallback=interrupted;
          window.cardioTones=[];window.cardioContext.state=interrupted?'interrupted':'suspended';
          window.deferCardioResume=true;
        }""",mode)
        # Move only wall time to the boundary, keeping the 400 ms async-audio
        # deadline independent of the simulated interval duration.
        await page.evaluate("""()=>{
          const prev=Date.now, offset=window.__rw.state.ACTIVE.interval.end-prev()+1;
          Date.now=()=>prev()+offset;
          return tickIntervals(Date.now());
        }""")
        if mode in ("natural-completion","os-interrupted"):
            await expect(page.locator("#intervalTimer")).to_have_count(0)
            assert not (await page.evaluate("()=>RWDB.get('kv','active')")).get("interval")
        else:
            await expect(page.get_by_text("Recover · Round 1 of 2",exact=True)).to_be_visible()
        assert await page.evaluate("()=>cardioResumes.length>0")
        assert await page.evaluate("()=>cardioTones")==[]

    async def unlock():
        await page.evaluate("""()=>{window.deferCardioResume=false;
          for(const resume of window.cardioResumes.splice(0))resume();
        }""")

    await seed("owned")
    await unlock()
    assert await page.evaluate("()=>cardioTones")==[520], "a current work-to-recovery boundary sounds once"

    await seed("natural-completion")
    await unlock()
    assert await page.evaluate("()=>cardioTones")==[880], "a naturally finished interval can chime after its own removal"
    await expect(page.locator("#cardioCompletion")).to_have_text("Cardio intervals complete and logged. BeyondRep started the in-app chime.")

    await seed("natural-completion")
    await observe_peer_chime_off(page)
    settings=await ctx.new_page()
    await settings.goto(BASE+"/#settings/all")
    await settings.get_by_label("Timer chimes",exact=True).uncheck()
    await settings.wait_for_function("async()=> (await RWDB.get('kv','state')).settings.sound===false")
    await page.wait_for_function("()=>window.fixtureObservedChimeOff===true")
    await unlock()
    assert await page.evaluate("()=>cardioTones")==[], "persisted Off retires a held audio startup"
    await expect(page.locator("#cardioCompletion")).to_contain_text("Timer chimes were turned off in another window.")
    await settings.close()

    # An interrupted OS audio engine can recover after the shared
    # 400 ms boundary: only the already-selected media fallback may sound.
    await seed("os-interrupted")
    await page.clock.run_for(410)
    assert await page.evaluate("()=>cardioFallback")==[['request']]
    await page.evaluate("()=>finishCardioFallback()")
    await expect(page.locator("#cardioCompletion")).to_have_text("Cardio intervals complete and logged. BeyondRep started the in-app chime.")
    await unlock()
    assert await page.evaluate("()=>[cardioContext.state,cardioTones,cardioFallback]")==["running",[],[['request'],['start']]]
    await page.evaluate("()=>cardioFallbackPlayer.dispatchEvent(new Event('ended'))")
    assert await page.evaluate("()=>cardioFallback")==[['request'],['start'],['pause']]

    # If the athlete stops the owning timer while media activation is
    # pending, it must release the source before either late promise.
    await seed("os-interrupted-stale")
    await page.clock.run_for(410)
    assert await page.evaluate("()=>cardioFallback")==[['request']]
    await page.locator('[data-act=stopIntervals]').evaluate("button=>button.click()")
    await expect(page.locator("#intervalTimer")).to_have_count(0)
    assert await page.evaluate("()=>[cardioFallbackPlayer.src,cardioFallback]")==["",[['request'],['pause']]]
    await page.evaluate("()=>finishCardioFallback()")
    await unlock()
    await page.clock.run_for(200)
    assert await page.evaluate("()=>[cardioTones,cardioFallback]")==[[],[['request'],['pause']]]

    await seed("stopped")
    await page.locator('[data-act=stopIntervals]').evaluate("button=>button.click()")
    await expect(page.locator("#intervalTimer")).to_have_count(0)
    assert not (await page.evaluate("()=>RWDB.get('kv','active')")).get("interval")
    await unlock()
    assert await page.evaluate("()=>cardioTones")==[], "a stopped interval cannot play its delayed recovery chime"

    await seed("paused-recovery")
    original=await page.evaluate("()=>RWDB.get('kv','active')")
    pause_at=await page.evaluate("()=>Date.now()")
    await page.locator('#intervalTimer [data-act=intervalPause]').evaluate("button=>button.click()")
    await expect(page.locator('#intervalTimer [data-act=intervalResume]')).to_be_visible()
    paused=await page.evaluate("()=>RWDB.get('kv','active')")
    remaining=original["interval"]["end"]-pause_at
    # A pause breaks the continuous heart-rate window, so the clock is marked (#1173).
    assert paused=={**original,"interval":{**original["interval"],"end":0,"pausedMs":remaining,"hrSpanInterrupted":True}}
    await unlock()
    assert await page.evaluate("()=>cardioTones")==[], "pausing retires the still-pending recovery chime"
    await page.clock.fast_forward(180000)
    assert await page.evaluate("()=>RWDB.get('kv','active')")==paused
    assert await page.evaluate("()=>cardioTones")==[]
    await page.reload()
    await wait_for_cardio_startup()
    await expect(page.locator('#intervalTimer [data-act=intervalResume]')).to_be_visible()
    assert await page.evaluate("()=>RWDB.get('kv','active')")==paused
    await page.evaluate("async()=>{await armWorkoutAudio(true);window.cardioTones=[];}")
    resume_at=await page.evaluate("()=>Date.now()")
    await page.locator('#intervalTimer [data-act=intervalResume]').evaluate("button=>button.click()")
    await expect(page.locator('#intervalTimer [data-act=intervalPause]')).to_be_visible()
    running=await page.evaluate("()=>RWDB.get('kv','active')")
    assert running=={**original,"interval":{**original["interval"],"end":resume_at+remaining,"hrSpanInterrupted":True}}
    assert await page.evaluate("()=>cardioTones")==[], "resuming is not a round boundary"
    await page.clock.fast_forward(remaining-500)
    assert await page.evaluate("()=>RWDB.get('kv','active')")==running
    await page.clock.fast_forward(1000)
    await expect(page.get_by_text("Go hard · Round 2 of 2",exact=True)).to_be_visible()
    round_two=await page.evaluate("()=>RWDB.get('kv','active')")
    rows=round_two["exercises"][0]["sets"]
    assert rows[0]["done"] and rows[0]["interval"]=={"work":30,"recovery":60}
    assert rows[0]["hrSpanInterrupted"] is True and "hrSpanInterrupted" not in round_two["interval"], round_two
    assert rows[1]==original["exercises"][0]["sets"][1], rows
    assert await page.evaluate("()=>cardioTones")==[880], "only the actual recovered boundary sounds"

    # A restarted tracker can have just one unfinished work round. Start with
    # an already logged neighbor and ensure Stop cannot invent another log.
    await page.evaluate("""async()=>{
      const old=await RWDB.get('kv','active'), [logged,next]=old.exercises[0].sets;
      logged.hr=146; logged.dist='1.2';
      await RWDB.put('kv','active',{...old,interval:{...old.interval,sets:[next.id],index:0,end:Date.now()+20000}});
    }""")
    await page.set_viewport_size({"width":320,"height":720})
    await page.reload()
    await wait_for_cardio_startup()
    await expect(page.get_by_text("Go hard · Round 1 of 1",exact=True)).to_be_visible()
    one_before=await page.evaluate("()=>RWDB.get('kv','active')")
    pause_btn=page.locator('#intervalTimer [data-act=intervalPause]')
    stop_btn=page.locator('#intervalTimer [data-act=stopIntervals]')
    for button in [pause_btn,stop_btn]:
        box=await button.bounding_box()
        assert box is not None and 0<=box["x"] and box["x"]+box["width"]<=320 and box["width"]>=44,box
    await pause_btn.evaluate("button=>button.click()")
    await expect(page.locator('#intervalTimer [data-act=intervalResume]')).to_be_visible()
    assert (await page.evaluate("()=>RWDB.get('kv','active')"))["interval"]["pausedMs"]>0
    await stop_btn.evaluate("button=>button.click()")
    await expect(page.locator("#intervalTimer")).to_have_count(0)
    after_stop=await page.evaluate("()=>RWDB.get('kv','active')")
    assert after_stop=={field:value for field,value in one_before.items() if field!="interval"}
    await page.set_viewport_size({"width":390,"height":844})

    # Boot a passive writer before the chime starts. Its DB transaction never
    # takes the foreground from the active timer under test.
    writer=await ctx.new_page()
    await writer.route("**/passive-cardio-replacement",lambda r:r.fulfill(content_type="text/html",body='<script src="/db.js"></script>'))
    await writer.goto(BASE+"/passive-cardio-replacement")
    await page.bring_to_front()
    await seed("replaced")
    await writer.evaluate("""async()=>{
      const workout=await RWDB.get('kv','active');
      await RWDB.put('kv','active',{...workout,id:'actual-replacement',
        interval:{...workout.interval,phase:'work',index:1,end:Date.now()+120000}});
    }""")
    await page.clock.run_for(180) # deliver the ordinary cross-window refresh before the 400 ms fallback
    await expect(page.get_by_text("Go hard · Round 2 of 2",exact=True)).to_be_visible()
    await unlock()
    assert await page.evaluate("()=>cardioTones")==[], "a replacement workout cannot play the previous recovery chime"
    assert not posts and not errors,(posts,errors)
    await ctx.close()

async def wake_handoff_at_final_recovery(browser, *, peer_sound=None):
    """One foreground final-interval tone after exact local wake hand-back."""
    ctx=await browser.new_context(viewport={"width":390,"height":844},service_workers="block")
    posts=[]
    async def route(r):
        if not r.request.url.startswith(BASE+"/"):
            return await r.abort()
        if r.request.url==BASE+"/api/health":
            return await r.fulfill(json={"ok":True,"ai":False,"passcode":False})
        if r.request.method not in ("GET","HEAD"):
            posts.append(r.request.url)
            return await r.abort()
        await r.continue_()
    await ctx.route("**/*",route)
    await ctx.add_init_script(SPEECH+"""
      window.wakeCardio=[];
      window.cardioMic=0;
      window.RW_NATIVE={platform:'ios',guidedCoach:true,coachWake:true};
      window.ReactNativeWebView={postMessage:raw=>wakeCardio.push(JSON.parse(raw))};
      Object.defineProperty(navigator.mediaDevices,'getUserMedia',{value:()=>{
        cardioMic++;return Promise.reject(new Error('No actual mic allowed'));
      }});
    """)
    page=await ctx.new_page()
    errors=[]
    page.on("pageerror",lambda error:errors.append(str(error)))
    await page.clock.install()
    await page.goto(BASE+"/#train")
    await page.wait_for_function("()=>window.__rw?.state.S")
    await page.evaluate("""async()=>{
      const state=(await RWDB.get('kv','state'))||window.__rw.state.S,now=Date.now();
      Object.assign(state.settings,{sound:true,guideAutoStart:false,intervalCountdown:false,
        coachWakeEnabled:true,coachName:'Steve',coachMicMuted:false,deviceRoutineReadback:false});
      await RWDB.put('kv','state',state);
      const exercise={uid:'bike',exId:'spin-bike-intervals',name:'Spin bike',kind:'cardio',
        target:{sets:1,reps:'30 s hard',rest:60},sets:[{id:'round',t:'n',hr:'148'}]};
      await RWDB.put('kv','active',{id:'wake-final-round',name:'Final recovery',start:now-90000,swaps:[],exercises:[exercise],
        interval:{work:30,recovery:60,exercise:exercise.uid,exId:exercise.exId,sets:['round'],
          index:0,phase:'recovery',end:now+12000}});
    }""")
    await page.reload()
    await expect(page.get_by_text("Recover · Round 1 of 1",exact=True)).to_be_visible()
    await page.evaluate("()=>armWorkoutAudio(true)")
    before=await page.evaluate("()=>RWDB.get('kv','active')")
    deadline=before["interval"]["end"]
    remaining=await page.evaluate("t=>t-Date.now()",deadline)
    await page.clock.run_for(max(0,int(remaining-4000)))
    await page.wait_for_function("()=>wakeCardio.some(m=>m.type==='coachWakePoll'&&m.name==='Steve')")
    await page.evaluate("""()=>{
      window.cardioWake=wakeCardio.findLast(m=>m.type==='coachWakePoll');
      dispatchEvent(new CustomEvent('rw-coach-wake',{detail:{name:cardioWake.name,epoch:cardioWake.epoch}}));
    }""")
    await page.clock.run_for(900)
    panel=page.get_by_role("dialog",name="Talk to Steve",exact=True)
    await expect(panel).to_be_visible()
    await page.wait_for_function("()=>wakeCardio.filter(m=>m.type==='guidedListen'&&m.source==='wake').length===1")
    await page.evaluate("""()=>{
      window.cardioCapture=wakeCardio.find(m=>m.type==='guidedListen');
      dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id:cardioCapture.id,text:'Workout music status'}}));
    }""")
    await expect(panel.locator("#liveCoachStatus")).to_contain_text("No workout music file is selected in BeyondRep.")
    if not peer_sound:
        await panel.get_by_role("button",name="Close",exact=True).click()
        await expect(panel).to_have_count(0)
    else:
        await observe_peer_chime_off(page)
        settings=await ctx.new_page()
        # Keep this document before the deadline so it cannot race the actual
        # timer owner's write while we change the real persisted checkbox.
        await settings.add_init_script(f"Date.now=()=>{deadline-9000};")
        await settings.goto(BASE+"/#settings/all")
        sound=settings.get_by_label("Timer chimes",exact=True)
        await expect(sound).to_be_checked()
        if peer_sound=="unrelated":
            await page.evaluate("()=>{window.fixtureObservedChimeOn=false}")
            await settings.locator("#coachIntensitySetting").select_option("low")
            await settings.wait_for_function("async()=> (await RWDB.get('kv','state')).settings.coachIntensity==='low'")
            # The fixture's clock is artificial but IndexedDB and its peer
            # notification are not. Let the real probe observe this persisted
            # unrelated edit before advancing simulated time to expiration.
            # A separate scenario drives a still-pending probe to the deadline.
            await page.wait_for_function("()=>window.fixtureObservedChimeOn===true")
        else:
            await sound.uncheck()
            await settings.wait_for_function("async()=> (await RWDB.get('kv','state')).settings.sound===false")
            if peer_sound in ("off-then-on","local-reenable","local-stale"):
                await page.wait_for_function("()=>window.fixtureObservedChimeOff===true")
            if peer_sound=="off-then-on":
                await sound.check()
                await settings.wait_for_function("async()=> (await RWDB.get('kv','state')).settings.sound===true")
        assert await page.evaluate("()=>!document.hidden&&window.__rw.state.S.settings.sound===true")
        await expect(panel).to_be_visible()
        if peer_sound in ("local-reenable","local-stale"):
            await panel.get_by_role("button",name="Close",exact=True).click()
            await page.goto(BASE+"/#settings/all")
            local_sound=page.get_by_label("Timer chimes",exact=True)
            await local_sound.uncheck()
            await page.wait_for_function("async()=> (await RWDB.get('kv','state')).settings.sound===false")
            await settings.locator("#coachIntensitySetting").select_option("low")
            await settings.wait_for_function("async()=> (await RWDB.get('kv','state')).settings.coachIntensity==='low'")
            assert await page.evaluate("()=>window.__rw.state.S.settings.coachIntensity!=='low'")
            if peer_sound=="local-stale":
                await page.evaluate("""()=>{
                  const write=RWDB.compareAndPutCoachSetting;
                  RWDB.compareAndPutCoachSetting=(...args)=>{
                    RWDB.compareAndPutCoachSetting=write;
                    return new Promise(resolve=>window.releaseLocalChime=()=>{
                      const saving=write(...args);resolve(saving);return saving;
                    });
                  };
                }""")
            await local_sound.check()
            if peer_sound=="local-stale":
                await page.wait_for_function("()=>typeof window.releaseLocalChime==='function'")
                await sound.check()
                await settings.wait_for_function("async()=> (await RWDB.get('kv','state')).settings.sound===true")
                stale=await page.evaluate("()=>releaseLocalChime()")
                assert not stale["saved"] and stale["reason"]=="stale",stale
                await expect(local_sound).not_to_be_checked()
            else:
                await expect(local_sound).to_be_checked()
            await page.wait_for_function("async()=> (await RWDB.get('kv','state')).settings.sound===true")
            assert await page.evaluate("async()=> (await RWDB.get('kv','state')).settings.coachIntensity==='low'")
            await page.goto(BASE+"/#train")
    assert await page.evaluate("()=>RWDB.get('kv','active')")==before
    assert await page.evaluate("()=>[cardioTones,__said]")==[[],[]]
    await page.evaluate("""()=>{
      dispatchEvent(new CustomEvent('rw-coach-wake',{detail:{name:cardioWake.name,epoch:cardioWake.epoch}}));
      dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id:cardioCapture.id,text:'Stop intervals'}}));
    }""")
    remaining=await page.evaluate("t=>t-Date.now()",deadline)
    assert remaining>0,"wake capture must end before the natural boundary"
    await page.clock.run_for(int(remaining+650))
    await expect(page.locator("#intervalTimer")).to_have_count(0)
    muted=peer_sound in ("off","off-then-on","local-stale")
    await expect(page.locator("#cardioCompletion")).to_have_text("Cardio intervals complete and logged. "+
        ("Timer chimes were turned off in another window. Reload when done training to use the current setting." if muted else "BeyondRep started the in-app chime."))
    after=await page.evaluate("()=>RWDB.get('kv','active')")
    before.pop("interval")
    before["exercises"][0]["sets"][0].update(done=True,at=deadline,min="1.50",interval={"work":30,"recovery":60})
    assert after==before
    await page.clock.run_for(1500)
    if peer_sound and peer_sound not in ("local-reenable","local-stale"):await expect(panel).to_be_visible()
    else:await expect(panel).to_have_count(0)
    assert await page.evaluate("()=>[cardioTones,__said,cardioMic]")==[[] if muted else [880],[],0]
    assert await page.evaluate("""peer=>wakeCardio.filter(m=>m.type==='guidedListen').length===1&&
      (peer||wakeCardio.some(m=>m.type==='coachWakePoll'&&m.epoch>cardioWake.epoch))&&!wakeCardio.some(m=>m.type==='guidedCue')""",bool(peer_sound))
    assert not posts and not errors,(posts,errors)
    await ctx.close()
    print("PASS: natural final cardio interval chimes once after mocked native wake hand-back, with exact saved round")


async def terminal_cardio_waits_for_saved_sound_policy(browser, outcome):
    """A slow cross-window settings read neither loses a valid chime nor leaks a disabled one."""
    ctx=await browser.new_context(viewport={"width":390,"height":844},service_workers="block")
    outside=[]
    async def local(route):
        req=route.request
        if not req.url.startswith(BASE+"/") or req.method!="GET":
            outside.append((req.method,req.url))
            return await route.abort()
        if req.url.endswith("/api/health"):
            return await route.fulfill(json={"ok":True,"ai":False,"passcode":False})
        return await route.continue_()
    await ctx.route("**/*",local)
    await ctx.add_init_script(SPEECH)
    page=await ctx.new_page()
    await page.clock.install()
    await page.goto(BASE+"/#train")
    await page.wait_for_function("()=>window.__rw?.state.S")
    deadline=await page.evaluate("""async()=>{
      const state=window.__rw.state.S,now=Date.now();
      Object.assign(state.settings,{sound:true,guideAutoStart:false,intervalCountdown:false,
        guideHeartRate:false,deviceRoutineReadback:false});
      await RWDB.put('kv','state',state);
      const exercise={uid:'bike',exId:'spin-bike-intervals',name:'Spin bike',kind:'cardio',
        target:{sets:1,reps:'30 s hard',rest:60},sets:[{id:'round',t:'n',done:false}]};
      const deadline=now+17000;
      await RWDB.put('kv','active',{id:'terminal-policy-proof',name:'Final recovery',start:now-80000,swaps:[],exercises:[exercise],
        interval:{work:30,recovery:60,exercise:exercise.uid,exId:exercise.exId,sets:['round'],
          index:0,phase:'recovery',end:deadline}});
      return deadline;
    }""")
    await page.reload()
    await expect(page.get_by_text("Recover · Round 1 of 1",exact=True)).to_be_visible()
    await page.evaluate("()=>armWorkoutAudio(true)")
    now=await page.evaluate("()=>Date.now()")
    await page.clock.pause_at(datetime.fromtimestamp((now+300)/1000,timezone.utc))
    await page.clock.run_for(max(0,deadline-now-300-65))
    await page.evaluate("""outcome=>{
      const read=RWDB.readTimerChimeSetting;
      RWDB.readTimerChimeSetting=()=>new Promise(resolve=>{window.releasePolicy=async()=>{
        const saved=await read();
        resolve(outcome==='off'?false:outcome==='unknown'?undefined:saved);
      };});
      refreshWorkoutChimePolicyFromPeer();
    }""",outcome)
    await page.clock.run_for(330 if outcome!="late" else 750)
    await expect(page.locator("#intervalTimer")).to_have_count(0)
    assert await page.evaluate("()=>cardioTones")==[]
    await page.evaluate("()=>releasePolicy()")
    expected={"on":"BeyondRep started the in-app chime.",
        "off":"Timer chimes were turned off in another window. Reload when done training to use the current setting.",
        "late":"BeyondRep couldn’t start the chime.",
        "unknown":"BeyondRep couldn’t start the chime."}[outcome]
    await expect(page.locator("#cardioCompletion")).to_contain_text(expected)
    assert await page.evaluate("()=>cardioTones")==([880] if outcome=="on" else [])
    assert await page.evaluate("async()=>{const a=await RWDB.get('kv','active');return !a.interval&&a.exercises[0].sets[0].done===true}")
    await page.clock.run_for(1000)
    assert await page.evaluate("()=>cardioTones")==([880] if outcome=="on" else [])
    assert not outside,outside
    await ctx.close()


async def quiet_countdown_modes(browser, *, selected_ai=False):
    ctx=await browser.new_context(viewport={"width":390,"height":844},is_mobile=True,has_touch=True,service_workers="block")
    posts=[]
    async def local(route):
        if not route.request.url.startswith(BASE+"/"):
            return await route.abort()
        if route.request.method=="POST":
            posts.append(route.request.url)
            return await route.abort()
        return await route.continue_()
    await ctx.route("**/*",local)
    await ctx.add_init_script(SPEECH + ("""
window.SpeechSynthesisUtterance=class { constructor(text){this.text=text;} };
      window.countdownVoiceNames=[];
      window.speechSynthesis.speak=cue=>{window.__said.push(cue.text);countdownVoiceNames.push(cue.voice?.name);};
      window.speechSynthesis.getVoices=()=>[{name:'Mock network voice',lang:'en-US',localService:false,default:true},
        ...(window.noInstalledCountdownVoice?[]:[{name:'Mock installed English',lang:'en-US',localService:true}])];"""
      if selected_ai else ""))
    page=await ctx.new_page()
    await page.clock.install()
    await page.goto(BASE+"/#settings/all")
    await page.wait_for_function("()=>window.__rw?.state.S")
    cases=(("selected AI: both off",False,False,False),("selected AI: fallback only",True,False,False),
           ("selected AI: routine only",False,True,False),("selected AI: both on",True,True,True),
           ("selected AI: network voice only",True,True,False)) if selected_ai else (
           ("On demand",False,False,False),("Quiet",False,False,False))
    for mode,fallback,routine,expect_speech in cases:
        await page.goto(BASE+"/#settings/all")
        if not selected_ai:
            await page.get_by_role("radiogroup",name="Coach mode").get_by_role("radio",name=mode,exact=True).click()
            await page.wait_for_function("async()=> (await RWDB.get('kv','state'))?.settings.guideQuiet===true")
        await page.evaluate("""async ({mode,selectedAi,fallback,routine})=>{
          const now=Date.now(),state=(await RWDB.get('kv','state'))??structuredClone(window.__rw.state.S);
          Object.assign(state.settings,{sound:true,vibrate:false,guideAutoStart:false,intervalCountdown:true});
          if (selectedAi) {
            state.voiceEngine='alloy';
            Object.assign(state.settings,{guideQuiet:false,deviceVoiceFallback:fallback,deviceRoutineReadback:routine});
          }
          await RWDB.put('kv','state',state);
          const e={uid:'quiet-bike',exId:'spin-bike-intervals',name:'Spin bike',kind:'cardio',
            target:{sets:1,reps:'30 s hard',rest:30},sets:[{id:'quiet-round',t:'n'}]};
          await RWDB.put('kv','active',{id:mode,name:'Audio mode fixture',start:now-52000,swaps:[],exercises:[e],
            interval:{work:30,recovery:30,exercise:e.uid,exId:e.exId,sets:['quiet-round'],index:0,phase:'recovery',end:now+8000}});
        }""",{"mode":mode,"selectedAi":selected_ai,"fallback":fallback,"routine":routine})
        await page.goto(BASE+"/#train")
        await page.reload()
        await expect(page.locator("#intervalTimer")).to_be_visible()
        await page.evaluate("absent=>{window.noInstalledCountdownVoice=absent;return armWorkoutAudio(true);}",mode.endswith("network voice only"))
        await page.clock.run_for(9000)
        await expect(page.locator('#cardioCompletion[role=status]')).to_contain_text("Cardio intervals complete and logged.")
        said=await page.evaluate("()=>[...__said]")
        assert said==(["3","2","1"] if expect_speech else []),(mode,said)
        if selected_ai:
            assert await page.evaluate("()=>countdownVoiceNames")==(["Mock installed English"]*3 if expect_speech else [])
        tones=await page.evaluate("()=>[...cardioTones]")
        assert tones==([880] if expect_speech else [660,660,660,880]),(mode,tones)
        row=await page.evaluate("()=>RWDB.get('kv','active')")
        assert row["exercises"][0]["sets"][0]["done"] and "interval" not in row
    assert not posts,posts
    await ctx.close()

async def local_countdown_tick_fallback(browser):
    """Quiet ticks use short app-local audio and cannot survive their exact second."""
    ctx=await browser.new_context(service_workers="block")
    blocked=[]
    async def route(r):
        if r.request.method!="GET" or not r.request.url.startswith(BASE+"/"):
            blocked.append(r.request.url)
            return await r.abort()
        await r.continue_()
    await ctx.route("**/*",route)
    await ctx.add_init_script(SPEECH+"""
      AudioContext.prototype.createOscillator=()=>{throw Error("Oscillator unavailable");};
      window.timerMediaCalls=[];
      const objectURL=URL.createObjectURL.bind(URL), sizes=new Map();
      URL.createObjectURL=blob=>{const url=objectURL(blob);sizes.set(url,blob.size);return url;};
      window.Audio=class extends EventTarget {
        constructor(url){super();this.src=url;this.bytes=sizes.get(url);this.paused=true;}
        play(){
          this.paused=false;timerMediaCalls.push(this);
          if(window.holdLastTick&&this.bytes<10000)return new Promise(resolve=>{window.settleLastTick=resolve;});
          return Promise.resolve();
        }
        pause(){this.paused=true;}
      };
    """)
    page=await ctx.new_page()
    await page.clock.install()
    await page.goto(BASE+"/#train")
    await page.wait_for_function("()=>window.__rw?.state.S")
    async def seed(id):
        await page.evaluate("""async id=>{
          const now=Date.now(),state=(await RWDB.get('kv','state'))??window.__rw.state.S;
          Object.assign(state.settings,{sound:true,intervalCountdown:true,guideQuiet:true,guideAutoStart:false,aiConsent:false});
          const exercise={uid:'fallback-bike',exId:'spin-bike-intervals',name:'Spin bike',kind:'cardio',
            target:{sets:1,reps:'30 s hard',rest:30},sets:[{id:'tick-round',t:'n'}]};
          await RWDB.put('kv','state',state);
          await RWDB.put('kv','active',{id,name:'Countdown fixture',start:now-12000,swaps:[],exercises:[exercise],
            interval:{exercise:exercise.uid,exId:exercise.exId,sets:['tick-round'],index:0,
              phase:'recovery',work:30,recovery:30,end:now+6000}});
        }""",id)
        await page.reload()
        await expect(page.locator("#intervalTimer")).to_be_visible()
    records=lambda:page.evaluate("()=>timerMediaCalls.map(({bytes,paused,src})=>({short:bytes<10000,paused,src}))")
    await seed("three-ticks")
    await page.clock.run_for(6250)
    await expect(page.locator("#cardioCompletion")).to_contain_text("started the in-app chime")
    calls=await records()
    assert [c["short"] for c in calls]==[True,True,True,False],calls
    assert all(c["paused"] and c["src"]=="" for c in calls[:3]),calls
    assert await page.evaluate("()=>__said")==[]
    assert await page.evaluate("async()=> (await RWDB.get('kv','active')).exercises[0].sets[0].done")
    await seed("delayed-tick")
    # Only the final countdown second's playback is held. Move wall time
    # beyond the boundary without letting the media promise settle first.
    await page.evaluate("""()=>{
      const prev=Date.now, offset=window.__rw.state.ACTIVE.interval.end-prev()-650;
      Date.now=()=>prev()+offset;
      window.holdLastTick=true;
      tickIntervals(Date.now());
    }""")
    assert await page.evaluate("()=>typeof settleLastTick==='function'")
    await page.evaluate("""()=>{
      const prev=Date.now, offset=window.__rw.state.ACTIVE.interval.end-prev()+1;
      Date.now=()=>prev()+offset;
      return tickIntervals(Date.now());
    }""")
    await expect(page.locator("#cardioCompletion")).to_contain_text("started the in-app chime")
    await page.evaluate("()=>settleLastTick()")
    calls=await records()
    assert [c["short"] for c in calls]==[True,False] and calls[0]["paused"] and calls[0]["src"]=="",calls
    assert not blocked,blocked
    await ctx.close()

async def spoken_steady_early_stop(browser, *, refusal=None, request="stop the current cardio timer"):
    """A spoken early stop saves actual cardio time only for the reviewed steady row."""
    """On failed or interrupted saves, the reading stays an exact draft until manual review."""
    ctx=await browser.new_context(viewport={"width":390,"height":844},is_mobile=True,has_touch=True,service_workers="block")
    unexpected=[]
    async def local_only(route):
        url=route.request.url
        if not url.startswith(BASE+"/") or route.request.method!="GET":
            unexpected.append((route.request.method,url))
            return await route.abort()
        if url.endswith("/api/health"):
            return await route.fulfill(json={"ok":True,"ai":False,"passcode":False})
        await route.continue_()
    await ctx.route("**/*",local_only)
    await ctx.add_init_script(SPEECH + """
      window.cardioBridge=[];
      window.SpeechSynthesisUtterance=class {constructor(text){this.text=text}};
      window.speechSynthesis.getVoices=()=>[{name:'Installed HR fixture',localService:true,lang:'en-US',default:true}];
      window.speechSynthesis.speak=u=>{__said.push(u.text);setTimeout(()=>u.onend?.(),20);};
      window.RW_NATIVE={guidedCoach:true,platform:'ios'};
      window.ReactNativeWebView={postMessage:raw=>cardioBridge.push(JSON.parse(raw))};""")
    page=await ctx.new_page()
    errors=[]
    page.on("pageerror",lambda e:errors.append(str(e)))
    await page.clock.install()
    await page.goto(BASE+"/#train")
    await page.wait_for_function("()=>!!window.__rw?.state.S")
    await page.evaluate("""async refusal=>{
      const s=await RWDB.get('kv','state') ?? window.__rw.state.S;
      Object.assign(s.settings,{guideAutoStart:false,guideQuiet:false,guideHeartRate:false,guideSpoken:false,guideCardio:false,guideEffort:false,
        guideConfirmationMic:true,deviceVoiceFallback:true,deviceRoutineReadback:true,intervalCountdown:false,guidedWarmupOffer:false,
        coachMicMuted:false,aiConsent:false});
      await RWDB.put('kv','state',s);
      await RWDB.put('kv','active',{id:'spoken-steady-stop',name:'BPM review fixture',start:Date.now(),swaps:[],
        exercises:refusal==='no-clock-old-review'?[{uid:'fixture-bench',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',target:{sets:1,reps:'8',rest:20},sets:[{id:'bench-1',t:'n',done:false,r:'',w:'',u:'lb'}]}]:[{uid:'review-bike',exId:'spin-bike-steady',name:'Spin bike',kind:'cardio',
          target:{sets:1,reps:'10 min',rest:0},sets:[{id:'review-first',t:'n',done:false,hr:'137',dist:'1.2 mi'}]}]});
    }""",refusal)
    await page.reload()
    await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
    await page.get_by_label("Speak workout cues",exact=True).check()
    await page.locator("#guideConfirmationMic").check()
    await page.get_by_role("button",name="Start guided workout",exact=True).click()
    if refusal not in ("no-clock","no-clock-old-review"):
        await page.locator('[data-act=startIntervals]').first.click()
        await expect(page.locator('#intervalTimer')).to_be_visible()
        await page.clock.fast_forward(180000)
    if refusal=="paused":
        await page.get_by_role("button",name="Pause steady cardio",exact=True).click()
        await expect(page.get_by_role("button",name="Resume steady cardio",exact=True)).to_be_visible()
    read=lambda:page.evaluate("()=>RWDB.get('kv','active')")
    calls=lambda:page.evaluate("()=>cardioBridge.filter(m=>m.type==='guidedListen').map(m=>m.id)")
    async def answer(id,text):
        await page.evaluate("""([id,text])=>dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text}}))""",[id,text])
    if refusal=="interval":
        await page.evaluate("""async()=>{
          const w=await RWDB.get('kv','active');
          w.interval={...w.interval,steady:false,work:30,recovery:60,end:Date.now()+30000,sets:['review-first']};
          await RWDB.put('kv','active',w);
        }""")
        await page.reload()
        await page.get_by_role("button",name="Resume Guided Coach",exact=True).click()
        await page.wait_for_function("()=>window.__rw.state.ACTIVE.interval.steady===false")
    before=await read()
    if refusal=="no-clock-old-review":
        await page.evaluate("()=>dispatchEvent(new Event('rw-guided-wake'))")
        await answer((await calls())[-1],"I did 8 reps at 95 pounds")
        await page.wait_for_function("()=>cardioBridge.filter(m=>m.type==='guidedListen').length===2")
        await page.evaluate("id=>dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,notice:'Voice check-in was interrupted. Try again or type it.'}}))",(await calls())[-1])
        await expect(page.locator('[data-act="guideConfirm"]')).to_be_visible()
        assert await read()==before
    await page.evaluate("()=>dispatchEvent(new Event('rw-guided-wake'))")
    old_id=(await calls())[-1]
    await answer(old_id,request)
    status=page.locator("#guidedStatus")
    if refusal=="no-clock-old-review":
        await expect(status).to_contain_text("No cardio was stopped")
        await expect(page.locator('[data-act="guideConfirm"]')).to_have_count(0)
        await page.evaluate("()=>dispatchEvent(new Event('rw-guided-wake'))")
        await answer((await calls())[-1],"yes")
        await page.clock.run_for(250)
        assert await read()==before and len(await calls())==4 and not errors and not unexpected
        assert await page.evaluate("()=>RWDB.all('sessions')")==[]
        await ctx.close()
        return
    if refusal in ("no-clock","paused"):
        await expect(status).to_contain_text("No cardio was stopped")
        await expect(page.locator('[data-act="guideCancel"]')).to_have_count(0)
        assert await read()==before and len(await calls())==1 and not errors and not unexpected
        assert await page.evaluate("()=>RWDB.all('sessions')")==[]
        await ctx.close()
        return
    if refusal=="interval":
        await expect(status).to_contain_text("steady cardio")
        assert await read()==before and len(await calls())==1 and not unexpected
        await ctx.close()
        return
    # Status becomes the listening indicator after the installed review cue.
    steady_question="Stop the cardio timer for Spin bike? This logs only elapsed time and keeps any saved measurements."
    await page.wait_for_function("q=>__said.some(line=>line.startsWith(q))",arg=steady_question)
    await expect(page.locator('[data-act="guideCancel"]')).to_be_visible()
    await page.clock.run_for(250)
    await page.wait_for_function("()=>cardioBridge.filter(m=>m.type==='guidedListen').length===2")
    fresh=(await calls())[-1]
    assert fresh!=old_id and await read()==before
    await answer(old_id,"confirm this cardio stop")
    assert await read()==before
    if refusal=="bare":
        await answer(fresh,"yes")
        await answer(fresh,"confirm this cardio stop")
        await expect(status).to_contain_text("No cardio was stopped")
        assert await read()==before and len(await calls())==2 and not unexpected
        await ctx.close()
        return
    if refusal in ("changed","replacement"):
        await page.evaluate("""()=>{
          const write=RWDB.compareAndPutActive;
          RWDB.compareAndPutActive=(...args)=>{
            RWDB.compareAndPutActive=write;
            return new Promise(resolve=>window.releaseCardioStop=()=>{const written=write(...args);resolve(written);return written;});
          };
        }""")
        await answer(fresh,"confirm this cardio stop")
        await page.wait_for_function("()=>typeof window.releaseCardioStop==='function'")
        if refusal=="replacement":
            await page.evaluate("""async()=>{
              const w=await RWDB.get('kv','active');
              w.interval.end+=60000;await RWDB.put('kv','active',w);
            }""")
            before=await read()
        else:
            await page.goto(BASE+"/#progress")
            await page.evaluate("()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))")
        assert await page.evaluate("()=>window.releaseCardioStop()") is False
        assert await read()==before and len(await calls())==2 and not unexpected
        assert not await page.evaluate("()=>__said.includes('Cardio stopped and logged.')")
        await ctx.close()
        return
    await answer(fresh,"confirm this cardio stop")
    await answer(fresh,"confirm this cardio stop")
    await expect(status).to_contain_text("Cardio stopped and logged")
    await page.wait_for_function("()=>__said.includes('Cardio stopped and logged.')",timeout=2500)
    assert await page.evaluate("()=>__said.filter(x=>x.startsWith('Cardio stopped and logged'))")==["Cardio stopped and logged."]
    saved=await read()
    row=saved["exercises"][0]["sets"][0]
    assert row["done"] is True and row["min"]=="3.00"
    assert (row["hr"],row["dist"])==("137","1.2 mi")
    assert "interval" not in saved and saved["exercises"][0]["feedback"]["stoppedEarly"] is True
    assert len(await calls())==2 and not errors and not unexpected,(errors,unexpected)
    assert await page.evaluate("()=>RWDB.all('sessions')")==[]
    await ctx.close()


async def spoken_interval_early_stop(browser, phase, *, refusal=None, clock_cycle=False, request="stop the current interval block"):
    """Stopping a live interval preserves exactly recorded rounds and elapsed recovery."""
    """On failed or interrupted saves, the reading stays an exact draft until manual review."""
    ctx=await browser.new_context(viewport={"width":390,"height":844},is_mobile=True,has_touch=True,service_workers="block")
    unexpected=[]
    async def local_only(route):
        url=route.request.url
        if not url.startswith(BASE+"/") or route.request.method!="GET":
            unexpected.append((route.request.method,url))
            return await route.abort()
        if url.endswith("/api/health"):
            return await route.fulfill(json={"ok":True,"ai":False,"passcode":False})
        await route.continue_()
    await ctx.route("**/*",local_only)
    await ctx.add_init_script(SPEECH + """
      window.cardioBridge=[];
      window.SpeechSynthesisUtterance=class {constructor(text){this.text=text}};
      window.speechSynthesis.getVoices=()=>[{name:'Installed HR fixture',localService:true,lang:'en-US',default:true}];
      window.speechSynthesis.speak=u=>{__said.push(u.text);setTimeout(()=>u.onend?.(),20);};
      window.RW_NATIVE={guidedCoach:true,platform:'ios'};
      window.ReactNativeWebView={postMessage:raw=>cardioBridge.push(JSON.parse(raw))};""")
    page=await ctx.new_page()
    errors=[]
    page.on("pageerror",lambda e:errors.append(str(e)))
    await page.clock.install()
    await page.goto(BASE+"/#train")
    await page.wait_for_function("()=>!!window.__rw?.state.S")
    await page.evaluate("""async ({phase,refusal})=>{
      const s=await RWDB.get('kv','state') ?? window.__rw.state.S;
      Object.assign(s.settings,{guideAutoStart:false,guideQuiet:false,guideHeartRate:false,guideSpoken:false,guideCardio:false,guideEffort:false,
        guideConfirmationMic:true,deviceVoiceFallback:true,deviceRoutineReadback:true,intervalCountdown:false,guidedWarmupOffer:false,
        coachMicMuted:false,aiConsent:false});
      await RWDB.put('kv','state',s);
      const now=Date.now(), clockId='fixtureinterval123';
      const round={id:'second',t:'n',done:false,...(phase==='recovery'&&refusal!=='draft'?{hr:'137',dist:'1.2 mi'}:{})};
      const workout={id:'spoken-interval-stop',name:'Cardio fixture',start:now-240000,swaps:[],
        exercises:[{uid:'review-bike',exId:'spin-bike-intervals',name:'Spin bike',kind:'cardio',
          target:{sets:3,reps:'30 s hard',rest:60},sets:[
            {id:'first',t:'n',done:true,at:now-10000,min:'1.50',interval:{work:30,recovery:60},hr:'131'},
            round,{id:'third',t:'n',done:false}]}],
        interval:{work:30,recovery:60,exercise:'review-bike',exId:'spin-bike-intervals',
          sets:['first','second','third'],index:1,phase,end:now+(phase==='work'?18000:48000),clockId}};
      await RWDB.put('kv','active',workout);
      if(refusal==='draft')sessionStorage.setItem('beyondrep.interval-heart-rate-retry.v1',JSON.stringify([{
        bpm:145,captured:now,started:workout.start,row:1,round:1,deadline:workout.interval.end,
        work:30,recovery:60,effort:'',workoutId:workout.id,exerciseId:'review-bike',exId:'spin-bike-intervals',setId:'second',clockId
      }]));
    }""",{"phase":phase,"refusal":refusal})
    await page.reload()
    await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
    await page.get_by_label("Speak workout cues",exact=True).check()
    await page.locator("#guideConfirmationMic").check()
    await page.get_by_role("button",name="Start guided workout",exact=True).click()
    read=lambda:page.evaluate("()=>RWDB.get('kv','active')")
    ids=lambda:page.evaluate("()=>cardioBridge.filter(m=>m.type==='guidedListen').map(m=>m.id)")
    async def reply(id,text):
        await page.evaluate("""([id,text])=>dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text}}))""",[id,text])
    if refusal=="paused":
        await page.get_by_role("button",name="Pause cardio intervals",exact=True).click()
        await expect(page.get_by_role("button",name="Resume cardio intervals",exact=True)).to_be_visible()
    before=await read()
    await page.evaluate("()=>dispatchEvent(new Event('rw-guided-wake'))")
    old=(await ids())[-1]
    await reply(old,"Pause the cardio intervals" if clock_cycle else request)
    approval="confirm" if clock_cycle else "confirm this interval stop"
    status=page.locator("#guidedStatus")
    if refusal=="paused":
        await expect(status).to_contain_text("No supported running interval block")
        await expect(page.locator('[data-act="guideCancel"]')).to_have_count(0)
        assert await read()==before and len(await ids())==1 and not errors and not unexpected
        assert await page.evaluate("()=>RWDB.all('sessions')")==[]
        await ctx.close()
        return
    if refusal=="draft":
        await expect(status).to_contain_text("unsaved heart rate")
        assert await read()==before and len(await ids())==1 and not unexpected
        assert await page.evaluate("()=>JSON.parse(sessionStorage.getItem('beyondrep.interval-heart-rate-retry.v1'))[0].bpm")==145
        await ctx.close()
        return
    # Fast installed speech can already have handed status to the microphone.
    # Verify the exact offered question and the still-actionable review instead.
    question="Pause the current cardio interval?" if clock_cycle else "Stop the interval block for Spin bike?"
    await page.wait_for_function("q=>__said.some(line=>line.startsWith(q))",arg=question)
    await expect(page.locator('[data-act="guideCancel"]')).to_be_visible()
    await page.clock.run_for(250)
    await page.wait_for_function("()=>cardioBridge.filter(m=>m.type==='guidedListen').length===2")
    confirm=(await ids())[-1]
    assert confirm!=old
    await reply(old,approval)
    assert await read()==before
    if refusal=="mixed-db":
        await page.evaluate("()=>delete RWDB.guardsActiveWriteLease")
        await reply(confirm,approval)
        await expect(status).to_contain_text("Reload app update")
        assert await read()==before and not unexpected and not errors
        await ctx.close()
        return
    if refusal in ("bare","request-is-not-approval"):
        await reply(confirm,"yes" if refusal=="bare" else request)
        await reply(confirm,approval)
        await expect(status).to_contain_text("No interval block was stopped")
        assert await read()==before and not unexpected
        await ctx.close()
        return
    if refusal=="boundary":
        await page.clock.fast_forward((await page.evaluate("()=>window.__rw.state.ACTIVE.interval.end-Date.now()"))+300)
        await expect(page.get_by_text("Recover · Round 2 of 3",exact=True)).to_be_visible()
        progressed=await read()
        await reply(confirm,approval)
        assert await read()==progressed and not unexpected
        await ctx.close()
        return
    if refusal=="hidden":
        await page.evaluate("""()=>{
          const write=RWDB.compareAndPutActive;
          RWDB.compareAndPutActive=(...args)=>{
            RWDB.compareAndPutActive=write;
            return new Promise(resolve=>window.releaseIntervalStop=()=>{
              const written=write(...args);resolve(written);return written;
            });
          };
        }""")
        await reply(confirm,approval)
        await page.wait_for_function("()=>typeof window.releaseIntervalStop==='function'")
        await page.evaluate("""()=>{
          Object.defineProperty(document,'hidden',{configurable:true,value:true});
          document.dispatchEvent(new Event('visibilitychange'));
        }""")
        if clock_cycle:
            # Coming back before the transaction runs cannot restore an expired review.
            await page.evaluate("""()=>{
              Object.defineProperty(document,'hidden',{configurable:true,value:false});
              document.dispatchEvent(new Event('visibilitychange'));
            }""")
        assert await page.evaluate("()=>releaseIntervalStop()") is False
        assert await read()==before and not unexpected
        assert not await page.evaluate("()=>__said.includes('Interval block stopped.')")
        if clock_cycle:
            # A rejected pause doesn't block the ordinary recovery boundary.
            await page.clock.fast_forward((await page.evaluate("()=>window.__rw.state.ACTIVE.interval.end-Date.now()"))+300)
            await expect(page.get_by_text("Go hard · Round 3 of 3",exact=True)).to_be_visible()
            progressed=await read()
            assert progressed["interval"]["index"]==2 and progressed["interval"]["phase"]=="work"
            assert progressed["exercises"][0]["sets"][0]==before["exercises"][0]["sets"][0]
            assert progressed["exercises"][0]["sets"][1]["hr"]=="137"
            assert progressed["exercises"][0]["sets"][1]["dist"]=="1.2 mi" and not unexpected
        await ctx.close()
        return
    await reply(confirm,approval)
    await reply(confirm,approval)
    if clock_cycle:
        await expect(status).to_contain_text("Cardio interval paused")
        paused=await read()
        assert paused["interval"]["end"]==0 and paused["interval"]["pausedMs"]>0
        assert paused["exercises"]==before["exercises"]
        await page.evaluate("()=>dispatchEvent(new Event('rw-guided-wake'))")
        resume_request=(await ids())[-1]
        await reply(resume_request,"Resume the cardio intervals")
        await page.wait_for_function("()=>__said.some(line=>line.startsWith('Resume the paused cardio interval?'))")
        await expect(page.locator('[data-act="guideCancel"]')).to_be_visible()
        await page.clock.run_for(250)
        await page.wait_for_function("()=>cardioBridge.filter(m=>m.type==='guidedListen').length===4")
        resume_confirmation=(await ids())[-1]
        assert resume_confirmation!=resume_request and await read()==paused
        await reply(resume_confirmation,"confirm")
        await expect(status).to_contain_text("Cardio interval resumed")
        resumed=await read()
        assert resumed["interval"]["clockId"]==before["interval"]["clockId"]
        assert resumed["interval"]["index"]==before["interval"]["index"]
        assert resumed["interval"]["phase"]==before["interval"]["phase"]
        assert resumed["interval"]["end"]>0 and "pausedMs" not in resumed["interval"]
        assert resumed["exercises"]==before["exercises"] and not errors and not unexpected,(errors,unexpected)
        await ctx.close()
        return
    await expect(status).to_contain_text("Interval block stopped")
    saved=await read()
    after=saved["exercises"][0]["sets"]
    prior=before["exercises"][0]["sets"]
    assert "interval" not in saved and after[0]==prior[0] and after[2]==prior[2]
    if phase=="work":
        assert after[1]==prior[1]
    else:
        assert after[1]["done"] and after[1]["hr"]=="137" and after[1]["dist"]=="1.2 mi"
        recovery=after[1]["interval"]["recovery"]
        assert after[1]["interval"]["work"]==30 and 12<=recovery<=14
        assert recovery==60-((before["interval"]["end"]-after[1]["at"]+999)//1000)
        assert not after[1].get("intervalClockId")
    assert len(await ids())==2 and not errors and not unexpected,(errors,unexpected)
    assert await page.evaluate("()=>RWDB.all('sessions')")==[]
    await ctx.close()


async def successive_spoken_interval_readings(browser, *, refuse=False, prior_review=None, finished_review=None, current_review=None, resume_bpm=None, return_bpm=False, natural_answer=False, route_music=False, selected_receipt_voice=False):
    """Both recoveries ask once, take an exact BPM, and let the timer advance without more taps."""
    """On failed or interrupted saves, the reading stays an exact draft until manual review."""
    ctx=await browser.new_context(viewport={"width":390,"height":844},is_mobile=True,has_touch=True,service_workers="block")
    unexpected=[]
    selected_policy={"allow":False}
    selected_cached=asyncio.Event()
    async def local_only(route):
        url=route.request.url
        if selected_policy["allow"] and url==BASE+"/api/guided-voice" and route.request.method=="POST":
            data=route.request.post_data_json
            if data.get("cacheOnly") is True:
                if data.get("text")=="Feedback saved." and data.get("voice")=="coral":
                    selected_cached.set()
                    return await route.fulfill(body=b"selected-interval-distance",content_type="audio/mpeg")
                return await route.fulfill(status=404)
        if not url.startswith(BASE+"/") or route.request.method!="GET":
            unexpected.append((route.request.method,url))
            return await route.abort()
        if url.endswith("/api/health"):
            return await route.fulfill(json={"ok":True,"ai":selected_policy["allow"],"passcode":False,
                                             "provider":"openai","guidedCueLookup":selected_policy["allow"]})
        if current_review=="older-guided" and url.split("?",1)[0].endswith("/guided-session.js"):
            response=await route.fetch()
            source=await response.text()
            older=source.replace('...(typeof review.recoveryScope==="string"?{recoveryScope:review.recoveryScope}:{})','...{}',1)
            assert source!=older
            return await route.fulfill(response=response,body=older)
        await route.continue_()
    await ctx.route("**/*",local_only)
    await ctx.add_init_script(SPEECH + """
      window.cardioBridge=[];window.resumeBpmPlayers=[];
      window.Audio=new Proxy(window.Audio,{construct(C,args){const a=new C(...args);resumeBpmPlayers.push(a);return a;}});
      window.SpeechSynthesisUtterance=class {constructor(text){this.text=text}};
      window.speechSynthesis.getVoices=()=>[{name:'Installed HR fixture',localService:true,lang:'en-US',default:true}];
      window.speechSynthesis.speak=u=>{__said.push(u.text);setTimeout(()=>u.onend?.(),20);};
      window.RW_NATIVE={guidedCoach:true,platform:'ios'};
      window.ReactNativeWebView={postMessage:raw=>{
        const m=JSON.parse(raw);cardioBridge.push(m);
        if(window.automaticBpmTrack&&m.type==="guidedListen"&&m.source!=="wake")automaticBpmTrack.pause();
      }};""")
    if return_bpm in ("native-music","native-quiet","native-quiet-expired"):
        await ctx.add_init_script("window.RW_NATIVE.coachWake=true;")
    if current_review=="distance-selected":
        await ctx.add_init_script("""window.recoveryDistanceClips=[];
          AudioContext.prototype.decodeAudioData=async buf=>({duration:.01,tag:new TextDecoder().decode(buf)});
          AudioContext.prototype.createBufferSource=function(){return{connect(){},disconnect(){},stop(){},
            start(){recoveryDistanceClips.push(this.buffer.tag);queueMicrotask(()=>this.onended?.());}}};""")
    page=await ctx.new_page()
    errors=[]
    page.on("pageerror",lambda e:errors.append(str(e)))
    await page.clock.install()
    await page.goto(BASE+"/#train")
    await page.wait_for_function("()=>!!window.__rw?.state.S")
    if finished_review:
        # Freeze before creating and starting this clock. Work/recovery phase
        # advances below are driven only by explicit time steps, not host load.
        future=await page.evaluate("()=>Date.now()+60000")
        await page.clock.pause_at(datetime.fromtimestamp(future/1000,tz=timezone.utc))
    await page.evaluate("""async ([prior,review,nativeMusic])=>{
      const s=await RWDB.get('kv','state') ?? window.__rw.state.S;
      Object.assign(s.settings,{guideAutoStart:false,guideQuiet:false,guideHeartRate:false,guideSpoken:false,guideCardio:false,guideEffort:false,
        guideConfirmationMic:true,deviceVoiceFallback:true,deviceRoutineReadback:true,intervalCountdown:false,guidedWarmupOffer:false,
        coachMicMuted:false,aiConsent:false,coachWakeEnabled:nativeMusic});
      await RWDB.put('kv','state',s);
      await RWDB.put('kv','active',{id:'successive-spoken-hr',name:'BPM review fixture',start:Date.now(),swaps:[],
        exercises:[{uid:'review-bike',exId:'spin-bike-intervals',name:'Spin bike — intervals',kind:'cardio',
          ...(review?.startsWith('distance-')&&review!=='distance-unknown'?{
            distanceMode:review==='distance-total'?'cumulative':'round',distanceUnit:'mi'}:{}),
          target:{sets:prior?3:2,reps:'30 s hard',rest:60},sets:[{id:'review-first',t:'n'},{id:'review-next',t:'n'},...(prior?[{id:'review-third',t:'n'}]:[])]}]});
    }""",[bool(prior_review or finished_review=="stopped"),current_review,return_bpm in ("native-music","native-quiet","native-quiet-expired")])
    await page.reload()
    await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
    await page.get_by_label("Ask for my heart rate during cardio",exact=True).check()
    await page.get_by_label("Speak workout cues",exact=True).check()
    await page.locator("#guideConfirmationMic").check()
    await page.get_by_role("button",name="Start guided workout",exact=True).click()
    pre_start=await page.evaluate("()=>RWDB.get('kv','active')")
    native_rest_cancels=await page.evaluate("()=>cardioBridge.filter(m=>m.type==='restCancel').length")
    await page.evaluate("""()=>{
      dispatchEvent(new Event('rw-guided-wake'));
      const first=cardioBridge.findLast(m=>m.type==='guidedListen');
      dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id:first.id,text:'start the planned intervals'}}));
    }""")
    round_count=3 if prior_review or finished_review=="stopped" else 2
    interval_question=f"Spin bike — intervals: {round_count} rounds, 30 seconds work and 60 seconds recovery per round."
    await page.wait_for_function("q=>__said.some(line=>line.startsWith(q))",arg=interval_question)
    await expect(page.locator('[data-act="guideCancel"]')).to_be_visible()
    await page.clock.run_for(450)
    await page.wait_for_function("()=>cardioBridge.filter(m=>m.type==='guidedListen').length===2")
    entry,approval=await page.evaluate("()=>cardioBridge.filter(m=>m.type==='guidedListen').map(m=>m.id)")
    assert entry!=approval and not pre_start.get("interval")
    assert await page.evaluate("()=>RWDB.get('kv','active')")==pre_start
    assert await page.evaluate("()=>!(window.__rw.state.ACTIVE.interval)")
    assert await page.evaluate("()=>cardioBridge.filter(m=>m.type==='restCancel').length")==native_rest_cancels
    if refuse:
        before=await page.evaluate("()=>RWDB.get('kv','active')")
        await page.evaluate("""()=>{
          const id=cardioBridge.findLast(m=>m.type==='guidedListen').id;
          const reply=text=>dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text}}));
          reply('yes');reply('confirm these intervals');
        }""")
        await expect(page.locator("#guidedStatus")).to_contain_text("No interval timer started.")
        assert await page.evaluate("()=>RWDB.get('kv','active')")==before and not errors and not unexpected
        assert await page.evaluate("()=>cardioBridge.filter(m=>m.type==='restCancel').length")==native_rest_cancels
        await ctx.close()
        return
    await page.evaluate("""()=>{
      const [old,current]=cardioBridge.filter(m=>m.type==='guidedListen');
      const reply=id=>dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text:'confirm these intervals'}}));
      reply(old.id);reply(current.id);reply(current.id);
    }""")
    await expect(page.get_by_text(f"Go hard · Round 1 of {3 if prior_review or finished_review=="stopped" else 2}",exact=True)).to_be_visible()
    assert await page.evaluate("()=>cardioBridge.filter(m=>m.type==='restCancel').length")==native_rest_cancels+1
    reads=lambda:page.evaluate("()=>RWDB.get('kv','active')")
    prompts=lambda:page.evaluate("()=>__said.filter(x=>x.includes('average heart rate'))")
    calls=lambda:page.evaluate("()=>cardioBridge.filter(m=>m.type==='guidedListen')")
    async def result(id,bpm, *, natural=False):
        line=f"My heart rate was {'at ' if natural else ''}{bpm} BPM"
        await page.evaluate("""([id,text])=>dispatchEvent(new CustomEvent('rw-guided-result',
          {detail:{id,text}}))""",[id,line])
    async def reach_boundary(phase=None,index=None):
        if finished_review:
            actual=await page.evaluate("""()=>{const t=window.__rw.state.ACTIVE.interval;
              return t&&{phase:t.phase,index:t.index,left:t.end-Date.now()};
            }""")
            assert actual and actual["phase"]==phase and actual["index"]==index and actual["left"]>0,actual
            await page.clock.fast_forward(actual["left"]+250)
        else:
            left=await page.evaluate("()=>window.__rw.state.ACTIVE.interval.end-Date.now()")
            await page.clock.fast_forward(left+250)
    if finished_review:
        async def say(id,text):
            await page.evaluate("""([id,text])=>dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text}}))""",[id,text])
        async def wake():
            count=len(await calls())
            await page.evaluate("()=>dispatchEvent(new Event('rw-guided-wake'))")
            await page.wait_for_function("n=>cardioBridge.filter(m=>m.type==='guidedListen').length===n+1",arg=count)
            return (await calls())[-1]["id"]
        total=3 if finished_review=="stopped" else 2
        for index in (1,2):
            # Let the prior boundary's real IndexedDB write and render settle
            # without advancing the frozen clock into another timer phase.
            await expect(page.get_by_text(f"Go hard · Round {index} of {total}",exact=True)).to_be_visible()
            await reach_boundary("work",index-1)
            await expect(page.get_by_text(f"Recover · Round {index} of {total}",exact=True)).to_be_visible()
            await page.clock.run_for(450)
            await say((await calls())[-1]["id"],"skip")
            await reach_boundary("recovery",index-1)
        if finished_review=="stopped":
            await expect(page.get_by_text("Go hard · Round 3 of 3",exact=True)).to_be_visible()
            await page.locator("#intervalTimer [data-act=stopIntervals]").click()
            await page.wait_for_function("async()=>!(await RWDB.get('kv','active')).interval")
            stopped=await reads()
            # This scenario exercises the optional review-first preference.
            await page.evaluate("""async()=>{const s=window.__rw.state.S;s.settings.coachAutoApply=false;
              await RWDB.put('kv','state',s);}""")
            await page.goto(BASE+"/#coach")
            coach=lambda words:page.evaluate("words=>window.__rw.coachVoiceChange(words)",words)
            assert (await coach("Drop the last set")).get("pending")
            assert (await coach("Yes")).get("saved")
            trimmed=await reads()
            rows=trimmed["exercises"][0]["sets"]
            assert len(rows)==trimmed["exercises"][0]["target"]["sets"]==2
            assert rows==stopped["exercises"][0]["sets"][:2]
            assert all(z["done"] and z["intervalClockId"]==rows[0]["intervalClockId"] and z["intervalClockRound"]==i for i,z in enumerate(rows))
        else:
            await page.wait_for_function("async()=>!(await RWDB.get('kv','active')).interval")
            if finished_review=="legacy":
                await page.evaluate("""async()=>{const w=await RWDB.get('kv','active');
                  delete w.exercises[0].sets[1].finishedIntervalClock;await RWDB.put('kv','active',w);}""")
        await page.goto(BASE+"/#train")
        await page.reload()
        await expect(page.get_by_role("button",name="Resume Guided Coach",exact=True)).to_be_visible()
        await page.get_by_role("button",name="Resume Guided Coach",exact=True).click()
        status=page.locator("#guidedStatus")
        before=await reads()
        rows=before["exercises"][0]["sets"]
        proof=rows[-1].get("finishedIntervalClock")
        if finished_review in ("stopped","legacy"):
            assert not proof
        else:
            assert rows[-1]["intervalClockId"]==proof["clockId"] and proof["rows"]==[z["id"] for z in rows]
        old=await wake()
        await say(old,"Log 151 as my heart rate for interval 2")
        await expect(status).to_contain_text("No interval heart rate was logged")
        assert await reads()==before
        request=await wake()
        await say(request,"Log 151 as my heart rate for interval 2 of Spin bike")
        if finished_review in ("stopped","legacy"):
            await expect(status).to_contain_text("No interval heart rate was logged")
            assert await reads()==before
        else:
            await expect(status).to_contain_text("Review interval 2 of Spin bike")
            await page.clock.run_for(450)
            assert any("Interval 2 of Spin bike" in words and "151 beats per minute" in words for words in await page.evaluate("()=>__said"))
            assert (await calls())[-1]["id"]==request and await reads()==before
            await say(old,"Confirm this interval heart rate")
            await say(request,"Confirm this interval heart rate")
            assert await reads()==before
            if finished_review=="duplicate":
                await page.evaluate("""async()=>{const w=await RWDB.get('kv','active');
                  w.exercises.push({...structuredClone(w.exercises[0]),uid:'another-same-bike'});
                  await RWDB.put('kv','active',w);}""")
            if finished_review=="hidden":
                await page.evaluate("""()=>{const write=RWDB.compareAndPutActive;
                  RWDB.compareAndPutActive=(expected,draft,opts)=>opts?.lease?new Promise(resolve=>{
                    window.releaseFinishedBpm=()=>resolve(write(expected,draft,opts));
                  }):write(expected,draft,opts);
                }""")
            unchanged=await reads()
            confirm=await wake()
            await say(confirm,"Confirm this interval heart rate")
            if finished_review=="hidden":
                await page.wait_for_function("()=>!!window.releaseFinishedBpm")
                await page.evaluate("""()=>{Object.defineProperty(document,'hidden',{value:true,configurable:true});
                  document.dispatchEvent(new Event('visibilitychange'));releaseFinishedBpm();}""")
            if finished_review=="saved":
                await expect(status).to_contain_text("Saved 151 BPM for interval 2 of Spin bike")
                after=await reads()
                assert after["exercises"][0]["sets"][1].pop("hr")=="151"
                assert after==before
            else:
                await page.clock.run_for(450)
                assert await reads()==unchanged
                assert not any("Saved 151 BPM" in words for words in await page.evaluate("()=>__said"))
        assert not await page.evaluate("()=>RWDB.all('sessions')")
        assert not errors and not unexpected,(errors,unexpected)
        await ctx.close()
        print(f"PASS finished interval BPM Shortcut: {finished_review}")
        return
    if prior_review:
        async def say(id,text):
            await page.evaluate("""([id,text])=>dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text}}))""",[id,text])
        async def wake():
            count=len(await calls())
            await page.evaluate("()=>dispatchEvent(new Event('rw-guided-wake'))")
            await page.wait_for_function("n=>cardioBridge.filter(x=>x.type==='guidedListen').length===n+1",arg=count)
            return (await calls())[-1]["id"]
        for index in (1,2):
            await reach_boundary()
            await expect(page.get_by_text(f"Recover · Round {index} of 3",exact=True)).to_be_visible()
            await page.clock.run_for(400)
            await say((await calls())[-1]["id"],"skip")
            await reach_boundary()
            await expect(page.get_by_text(f"Go hard · Round {index+1} of 3",exact=True)).to_be_visible()
        before=await reads()
        history=lambda:page.evaluate("()=>RWDB.all('sessions')")
        old_history=await history()
        status=page.locator("#guidedStatus")
        old=await wake()
        await say(old,"Log 151 as my heart rate for interval 3")
        await expect(status).to_contain_text("No interval heart rate was logged")
        assert await reads()==before
        fresh=await wake()
        await say(fresh,"Log 151 as my heart rate for interval 2")
        await expect(status).to_contain_text("Review interval 2: 151 BPM")
        await page.clock.run_for(450)
        assert any("Interval 2: 151 beats per minute." in a for a in await page.evaluate("()=>__said"))
        assert (await calls())[-1]["id"]==fresh and await reads()==before
        await say(old,"Confirm this interval heart rate")
        await say(fresh,"Confirm this interval heart rate")
        assert await reads()==before
        if prior_review=="hidden":
            await page.evaluate("""()=>{const write=RWDB.compareAndPutActive;
              RWDB.compareAndPutActive=(expected,draft,opts)=>opts?.lease?new Promise(resolve=>{
                window.releasePriorBpm=()=>resolve(write(expected,draft,opts));
              }):write(expected,draft,opts);
            }""")
        if prior_review=="changed":
            await page.evaluate("""async()=>{const w=await RWDB.get('kv','active');
              w.exercises[0].sets[1].hr='146';await RWDB.put('kv','active',w);
            }""")
        expected_unchanged=await reads()
        confirm=await wake()
        await say(confirm,"yes" if prior_review=="bare" else "Confirm this interval heart rate")
        if prior_review=="hidden":
            await page.wait_for_function("()=>!!window.releasePriorBpm")
            await page.evaluate("""()=>{Object.defineProperty(document,'hidden',{value:true,configurable:true});
              document.dispatchEvent(new Event('visibilitychange'));releasePriorBpm();}""")
        if prior_review=="saved":
            await expect(status).to_contain_text("Saved 151 BPM for interval 2")
            after=await reads()
            expected=before["exercises"][0]["sets"][1]|{"hr":"151"}
            assert after["exercises"][0]["sets"][1]==expected
            del after["exercises"][0]["sets"][1]["hr"]
            assert after==before
            assert any("Saved 151 BPM for interval 2" in a for a in await page.evaluate("()=>__said"))
            already=await reads()
            await say(await wake(),"Log 155 as my heart rate for interval 2")
            await expect(status).to_contain_text("No interval heart rate was logged")
            assert await reads()==already
        else:
            await page.clock.run_for(450)
            assert await reads()==expected_unchanged
            assert not any("Saved 151 BPM" in a for a in await page.evaluate("()=>__said"))
        await say(confirm,"Confirm this interval heart rate")
        assert await history()==old_history
        assert not errors and not unexpected,(errors,unexpected)
        await ctx.close()
        print(f"PASS earlier missed BPM Shortcut: {prior_review}")
        return
    if current_review:
        await reach_boundary()
        await expect(page.get_by_text("Recover · Round 1 of 2",exact=True)).to_be_visible()
        await page.clock.run_for(450)
        old=(await calls())[-1]["id"]
        if current_review=="distance-bpm-prompt":
            before=await reads()
            count=len(await calls())
            await page.evaluate("""id=>dispatchEvent(new CustomEvent('rw-guided-result',{
              detail:{id,text:'Record round distance point eight miles for this interval'}}))""",old)
            await expect(page.locator("#guidedStatus")).to_contain_text("Give or skip the heart-rate reading first")
            assert await reads()==before and len(await calls())==count
            await page.get_by_role("button",name="Heart rate",exact=True).click()
            await page.get_by_role("button",name="Answer by voice",exact=True).click()
            await result((await calls())[-1]["id"],149,natural=True)
            await expect(page.locator("#intervalHeartStatus")).to_have_text("Saved 149 bpm.")
            before["exercises"][0]["sets"][0]["hr"]="149"
            assert await reads()==before and len(await calls())==count+1 and not unexpected and not errors
            await ctx.close()
            return
        if current_review=="distance-selected":
            selected_policy["allow"]=True
            await page.evaluate("""async()=>{
              const state=await RWDB.get('kv','state');
              state.voiceEngine='coral';state.voiceStyle='calm';
              Object.assign(state.settings,{aiConsent:true,aiConsentProvider:'openai',deviceVoiceFallback:false,deviceRoutineReadback:false});
              await RWDB.put('kv','state',state);
            }""")
        if current_review in ("existing-draft","distance-draft"):
            await page.evaluate("""w=>{
              const clock=w.interval;
              sessionStorage.setItem('beyondrep.interval-heart-rate-retry.v1',JSON.stringify([{
                bpm:145,captured:Date.now(),started:w.start,row:0,round:0,deadline:clock.end,
                work:clock.work,recovery:clock.recovery,effort:'',workoutId:w.id,exerciseId:clock.exercise,
                exId:clock.exId,setId:clock.sets[0],clockId:clock.clockId
              }]));
            }""",await reads())
        await page.reload()
        await expect(page.get_by_role("button",name="Resume Guided Coach",exact=True)).to_be_visible()
        await expect(page.get_by_text("Recover · Round 1 of 2",exact=True)).to_be_visible()
        assert await calls()==[] and await prompts()==[]
        if current_review=="distance-selected":
            await page.get_by_role("button",name="Resume Guided Coach",exact=True).click()
            await page.clock.run_for(4500)
            await asyncio.wait_for(selected_cached.wait(),timeout=8)
        before=await reads()
        assert not before["exercises"][0]["sets"][0].get("hr")
        status=page.locator("#guidedStatus")
        async def say(id,text):
            await page.evaluate("""([id,text])=>dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text}}))""",[id,text])
        async def wake():
            count=len(await calls())
            await page.evaluate("()=>dispatchEvent(new Event('rw-guided-wake'))")
            await page.wait_for_function("n=>cardioBridge.filter(m=>m.type==='guidedListen').length===n+1",arg=count)
            return (await calls())[-1]["id"]
        if current_review=="older-db":
            await page.evaluate("""()=>{
              delete RWDB.guardsActiveWriteLease;
              window.currentBpmWrites=0;
              const original=RWDB.compareAndPutActive;
              RWDB.compareAndPutActive=(...args)=>{currentBpmWrites++;return original(...args);};
            }""")
        current=await wake()
        assert current!=old
        await result(old,189)
        if current_review.startswith("distance-"):
            mode=current_review.removeprefix("distance-")
            meaning="cumulative" if mode=="total" else "round"
            unit="kilometers" if mode=="wrong-unit" else "miles"
            await say(current,f"Record {meaning} distance point eight {unit} for this interval")
            if mode in ("unknown","wrong-unit","draft"):
                await expect(status).to_contain_text("Distance wasn’t saved")
                assert await reads()==before and len(await calls())==1 and not unexpected and not errors
                if mode=="draft":
                    assert await page.evaluate("()=>JSON.parse(sessionStorage.getItem('beyondrep.interval-heart-rate-retry.v1'))[0].bpm")==145
                await ctx.close()
                return
            expected_label="for round 1" if mode!="total" else "as the running machine total for round 1"
            await expect(status).to_contain_text("Review 0.8 mi "+expected_label)
            assert await reads()==before and len(await calls())==1
            await say(current,"Confirm this interval distance")
            assert await reads()==before
            second=await wake()
            if mode=="expired":
                await page.evaluate("""()=>{
                  const write=RWDB.compareAndPutActive;
                  RWDB.compareAndPutActive=(...args)=>{
                    RWDB.compareAndPutActive=write;
                    return new Promise(resolve=>window.releaseDistance=()=>{const r=write(...args);resolve(r);return r;});
                  };
                }""")
            await say(second,"yes" if mode=="bare" else "Confirm this cardio distance" if mode=="wrong-scope" else "Confirm this interval distance")
            if mode=="expired":
                await page.wait_for_function("()=>typeof window.releaseDistance==='function'")
                fake=await page.evaluate("()=>Date.now()+1000")
                await page.clock.pause_at(datetime.fromtimestamp(fake/1000,timezone.utc))
                await page.evaluate("""()=>{const now=Date.now; Date.now=()=>now()+70000;}""")
                assert await page.evaluate("()=>releaseDistance()") is False
            if mode in ("saved","total","selected"):
                await expect(status).to_contain_text("Saved 0.8 mi "+expected_label)
                before["exercises"][0]["sets"][0]["dist"]="0.8 mi"
            else:
                await expect(status).to_contain_text("Distance wasn’t saved")
            await say(second,"Confirm this interval distance")
            assert await reads()==before and len(await calls())==2 and not unexpected and not errors
            assert not await page.evaluate("()=>RWDB.all('sessions')")
            if mode=="selected":
                await page.wait_for_function("()=>recoveryDistanceClips.includes('selected-interval-distance')")
                assert await page.evaluate("()=>recoveryDistanceClips")==["selected-interval-distance"]
                assert await page.evaluate("()=>__said")==[]
            if mode=="saved":
                await reach_boundary()
                finished=await reads()
                assert finished["exercises"][0]["sets"][0]["done"] is True
                assert finished["exercises"][0]["sets"][0]["dist"]=="0.8 mi"
                assert not finished["exercises"][0]["sets"][1].get("dist")
            await ctx.close()
            return
        if current_review in ("plain-mileage","plain-mileage-digits"):
            await say(current,"I went point eight miles" if current_review=="plain-mileage" else "I did 0.8 miles.")
            await expect(status).to_contain_text("Distance wasn’t saved.")
            await expect(status).to_contain_text("running machine total")
            await expect(page.locator('[data-act="guideConfirm"]')).to_have_count(0)
            assert await reads()==before and len(await calls())==1 and not unexpected and not errors
            assert await prompts()==[] and await page.evaluate("()=>RWDB.all('sessions')")==[]
            await say(current,"yes")
            assert await reads()==before
            if current_review=="plain-mileage":
                exercise=page.locator("#ex-review-bike")
                await exercise.locator('select[data-distance-field="distanceMode"]').select_option("round")
                await page.wait_for_function("async()=> (await RWDB.get('kv','active')).exercises[0].distanceMode==='round'")
                await exercise.locator('select[data-distance-field="distanceUnit"]').select_option("mi")
                await page.wait_for_function("async()=> (await RWDB.get('kv','active')).exercises[0].distanceUnit==='mi'")
                distance=exercise.locator('input[data-in="dist"][data-si="0"]')
                await distance.fill("0.8 mi")
                await distance.blur()
                await page.wait_for_function("async()=> (await RWDB.get('kv','active')).exercises[0].sets[0].dist==='0.8 mi'")
                before["exercises"][0].update(distanceMode="round",distanceUnit="mi")
                before["exercises"][0]["sets"][0]["dist"]="0.8 mi"
                assert await reads()==before and len(await calls())==1 and not unexpected and not errors
            await ctx.close()
            return
        request="Log 151 as my heart rate for interval 1"
        if current_review=="wrong-round":request="Log 151 as my heart rate for interval 2"
        if current_review=="wrong-name":request+=" of Elliptical"
        await say(current,request)
        if current_review in ("older-db","wrong-round","wrong-name","existing-draft"):
            await expect(status).to_contain_text("No interval heart rate was logged")
            if current_review=="older-db":assert await page.evaluate("()=>currentBpmWrites")==0
            if current_review=="existing-draft":
                assert await page.evaluate("()=>JSON.parse(sessionStorage.getItem('beyondrep.interval-heart-rate-retry.v1'))[0].bpm")==145
            assert await reads()==before and len(await calls())==1 and not unexpected and not errors
            await ctx.close()
            return
        await expect(status).to_contain_text("Review interval 1")
        await page.clock.run_for(450)
        assert len(await calls())==1 and await reads()==before
        await say(current,"Confirm this interval heart rate")
        assert await reads()==before
        confirm=await wake()
        if current_review in ("hidden","expired"):
            await page.evaluate("""()=>{
              const write=RWDB.compareAndPutActive;
              RWDB.compareAndPutActive=(...args)=>{
                RWDB.compareAndPutActive=write;
                return new Promise(resolve=>window.releaseCurrentBpm=()=>{
                  const result=write(...args);resolve(result);return result;
                });
              };
            }""")
        await say(confirm,"yes" if current_review=="bare" else "Confirm this interval heart rate")
        if current_review in ("hidden","expired"):
            await page.wait_for_function("()=>typeof releaseCurrentBpm==='function'")
            if current_review=="hidden":
                await page.evaluate("""()=>{for(const hidden of [true,false]){
                  Object.defineProperty(document,'hidden',{configurable:true,value:hidden});
                  document.dispatchEvent(new Event('visibilitychange'));
                }}""")
            else:
                # Freeze timer callbacks first: the lease should see the expired
                # wall clock, but the ordinary interval tick is independent.
                pause_at=await page.evaluate("()=>Date.now()+1000")
                await page.clock.pause_at(datetime.fromtimestamp(pause_at/1000,timezone.utc))
                await page.evaluate("""()=>{const now=Date.now;
                  Date.now=()=>now()+70000;}""")
            assert await page.evaluate("()=>releaseCurrentBpm()") is False
        elif current_review=="saved":
            await expect(status).to_contain_text("Saved 151 BPM for interval 1")
        else:
            await expect(status).to_contain_text("No interval heart rate was logged")
        await say(confirm,"Confirm this interval heart rate")
        after=await reads()
        if current_review=="saved":before["exercises"][0]["sets"][0]["hr"]="151"
        assert after==before and len(await calls())==2 and not unexpected and not errors
        assert not await page.evaluate("()=>RWDB.all('sessions')")
        await ctx.close()
        print(f"PASS exact current recovery after reload: {current_review}")
        return
    if route_music:
        import io, wave
        buffer=io.BytesIO()
        with wave.open(buffer,"wb") as wav:
            wav.setparams((1,2,8000,0,"NONE","not compressed"))
            wav.writeframes(bytes(2*8000*45))
        await page.get_by_role("button",name="Workout music",exact=True).click()
        music=page.get_by_role("dialog",name="Workout music",exact=True)
        await music.locator("#rwAudioFile").set_input_files({"name":"BPM fixture.wav","mimeType":"audio/wav","buffer":buffer.getvalue()})
        await music.get_by_role("button",name="Play",exact=True).click()
        await expect(music.get_by_role("status")).to_have_text("Playing: BPM fixture.wav")
        await music.get_by_role("button",name="Done",exact=True).click()
        await page.evaluate("""()=>{
          const a=window.automaticBpmTrack=resumeBpmPlayers.find(e=>e.src.startsWith('blob:'));
          window.automaticBpmPauses=0;
          a.addEventListener('pause',()=>automaticBpmPauses++);
        }""")
    if return_bpm:
        await reach_boundary()
        await expect(page.get_by_text("Recover · Round 1 of 2",exact=True)).to_be_visible()
        await page.clock.run_for(450)
        before=await reads()
        initial=await calls()
        old_id=initial[-1]["id"]
        assert len(initial)==3 and initial[-1].get("source")=="wake" and len(await prompts())==1
        await page.evaluate("""()=>{
          Object.defineProperty(document,'hidden',{configurable:true,value:true});
          document.dispatchEvent(new Event('visibilitychange'));
        }""")
        await result(old_id,177)
        assert await reads()==before
        await page.evaluate("""()=>{
          delete document.hidden;
          document.dispatchEvent(new Event('visibilitychange'));
        }""")
        await page.clock.run_for(450)
        status=page.locator("#guidedStatus")
        await expect(status).to_contain_text("Check in again and say your BPM for this interval.")
        assert await calls()==initial
        if return_bpm=="native-quiet-expired":
            await page.clock.run_for(26000)
            await expect(page.get_by_text("Recover · Round 1 of 2",exact=True)).to_be_visible()
        if return_bpm in ("native-music","native-quiet","native-quiet-expired"):
            await page.wait_for_function("()=>cardioBridge.some(m=>m.type==='coachWakePoll')")
            await page.evaluate("""()=>{const {epoch,name}=cardioBridge.findLast(m=>m.type==='coachWakePoll');
              dispatchEvent(new CustomEvent('rw-coach-wake',{detail:{epoch,name}}));}""")
            await page.clock.run_for(1400)
            await page.wait_for_function("()=>cardioBridge.filter(m=>m.type==='guidedListen').length===4")
        else:
            await page.evaluate("()=>dispatchEvent(new Event('rw-guided-wake'))")
        if return_bpm=="native-quiet-expired":
            # The timer is still in the same round, but the short retry
            # window is closed. An ordinary wake opens the normal panel.
            await expect(status).to_contain_text("Your workout will continue during the Coach conversation.")
            assert await reads()==before and not unexpected and not errors,(errors,unexpected)
            await ctx.close()
            return
        fresh=(await calls())[-1]
        assert fresh["id"]!=old_id and fresh.get("source")=="wake"
        await result(old_id,177)
        assert await reads()==before
        if return_bpm=="command":
            await page.evaluate("""id=>dispatchEvent(new CustomEvent('rw-guided-result',
              {detail:{id,text:'What’s next?'}}))""",fresh["id"])
            await expect(status).to_contain_text("Your cardio timer is on Spin bike")
        else:
            if return_bpm=="expired":
                pause_at=await page.evaluate("()=>Date.now()+1200")
                await page.clock.pause_at(datetime.fromtimestamp(pause_at/1000,timezone.utc))
                await page.evaluate("()=>{const now=Date.now;Date.now=()=>now()+70000;}")
            if return_bpm in ("hidden-write","peer-mute"):
                await page.evaluate("""()=>{
                  const write=RWDB.compareAndPutActive;
                  RWDB.compareAndPutActive=(...args)=>{
                    RWDB.compareAndPutActive=write;
                    return new Promise(resolve=>window.releaseForegroundBpm=()=>{
                      const result=write(...args);resolve(result);return result;});
                  };
                }""")
            await result(fresh["id"],143)
            if return_bpm=="expired":
                await expect(status).to_contain_text("That interval changed. No heart rate was saved.")
            elif return_bpm in ("hidden-write","peer-mute"):
                await page.wait_for_function("()=>typeof releaseForegroundBpm==='function'")
                if return_bpm=="hidden-write":
                    await page.evaluate("""()=>{Object.defineProperty(document,'hidden',{configurable:true,value:true});
                      document.dispatchEvent(new Event('visibilitychange'));}""")
                else:
                    await page.evaluate("""async()=>{const s=await RWDB.get('kv','state');s.settings.coachMicMuted=true;
                      await RWDB.put('kv','state',s);}""")
                assert await page.evaluate("()=>releaseForegroundBpm()") is False
            else:
                await expect(status).to_contain_text("Saved 143 bpm.")
                before["exercises"][0]["sets"][0]["hr"]="143"
        assert await reads()==before and len(await calls())==4 and len(await prompts())==1
        if route_music:
            assert await page.evaluate("()=>!automaticBpmTrack.paused&&automaticBpmPauses===0")
        assert not await page.evaluate("()=>RWDB.all('sessions')") and not errors and not unexpected,(errors,unexpected)
        await ctx.close()
        return
    if resume_bpm:
        await reach_boundary()
        await expect(page.get_by_text("Recover · Round 1 of 2",exact=True)).to_be_visible()
        await page.clock.run_for(450)
        before=await reads()
        original_capture=(await calls())[-1]["id"]
        assert len(await calls())==3 and len(await prompts())==1
        if resume_bpm=="short":
            await page.clock.run_for(51_000)
        await page.get_by_role("button",name="Pause cardio intervals",exact=True).click()
        await expect(page.get_by_role("button",name="Resume cardio intervals",exact=True)).to_be_visible()
        paused=await reads()
        assert paused["interval"]["end"]==0 and paused["exercises"]==before["exercises"]
        assert paused["interval"]["pausedMs"]<12_000 if resume_bpm=="short" else paused["interval"]["pausedMs"]>40_000
        await result(original_capture,147)
        assert await reads()==paused
        if resume_bpm=="peer-off":
            other=await ctx.new_page()
            await other.goto(BASE+"/#settings/coach")
            await other.locator("#deviceRoutineReadback").uncheck()
            await other.wait_for_function("async()=> (await RWDB.get('kv','state')).settings.deviceRoutineReadback===false")
            await page.bring_to_front()
        if resume_bpm=="busy":
            await page.evaluate("()=>speechSynthesis.speaking=true")
        if resume_bpm=="music":
            import io, wave
            buffer=io.BytesIO()
            with wave.open(buffer,"wb") as wav:
                wav.setparams((1,2,8000,0,"NONE","not compressed"))
                wav.writeframes(bytes(2*8000*45))
            await page.get_by_role("button",name="Workout music",exact=True).click()
            music=page.get_by_role("dialog",name="Workout music",exact=True)
            await music.locator("#rwAudioFile").set_input_files({"name":"Recovery fixture.wav","mimeType":"audio/wav","buffer":buffer.getvalue()})
            await music.get_by_role("button",name="Play",exact=True).click()
            await expect(music.get_by_role("status")).to_have_text("Playing: Recovery fixture.wav")
            await music.get_by_role("button",name="Done",exact=True).click()
            await page.evaluate("""()=>{
              const a=window.resumeBpmTrack=resumeBpmPlayers.find(e=>e.src.startsWith('blob:'));
              a.currentTime=7;window.resumeBpmMedia={src:a.src,events:[]};
              for(const event of ['pause','play','ended'])a.addEventListener(event,()=>resumeBpmMedia.events.push(event));
            }""")
        if resume_bpm=="hidden":
            await page.evaluate("""()=>{
              const get=RWDB.get;
              RWDB.get=(store,key)=>{
                if(store!=='kv'||key!=='state')return get(store,key);
                RWDB.get=get;
                return get(store,key).then(value=>new Promise(done=>window.releaseBpmResumePolicy=()=>done(value)));
              };
            }""")
        if resume_bpm=="reload":
            await page.reload()
            await expect(page.get_by_role("button",name="Resume Guided Coach",exact=True)).to_be_visible()
            assert len(await calls())==0
        before_resume_calls=len(await calls())
        await page.get_by_role("button",name="Resume cardio intervals",exact=True).click()
        await page.wait_for_function("async()=> (await RWDB.get('kv','active')).interval.end>0")
        if resume_bpm=="hidden":
            await page.wait_for_function("()=>typeof window.releaseBpmResumePolicy==='function'")
            await page.evaluate("""()=>{const hidden=Object.getOwnPropertyDescriptor(document,'hidden');
              Object.defineProperty(document,'hidden',{configurable:true,value:true});
              document.dispatchEvent(new Event('visibilitychange'));
              if(hidden)Object.defineProperty(document,'hidden',hidden);else delete document.hidden;
              document.dispatchEvent(new Event('visibilitychange'));releaseBpmResumePolicy();
            }""")
        if resume_bpm!="reload":await expect(page.locator("#intervalHeartStatus")).to_contain_text("Enter your average heart rate")
        line="To log your heart rate, use Workout Coach Check-in and say your BPM and interval number."
        talks=lambda:page.evaluate("line=>__said.filter(text=>text===line)",line)
        if resume_bpm=="normal":
            await page.wait_for_function("line=>__said.includes(line)",arg=line)
        await page.clock.run_for(450)
        assert len(await calls())==before_resume_calls and await talks()==([line] if resume_bpm=="normal" else [])
        if resume_bpm=="music":
            assert await page.evaluate("()=>!resumeBpmTrack.paused&&resumeBpmTrack.src===resumeBpmMedia.src&&resumeBpmTrack.currentTime>=7&&resumeBpmMedia.events.length===0")
        resumed=await reads()
        assert resumed["interval"]["clockId"]==before["interval"]["clockId"] and resumed["interval"]["index"]==0
        assert resumed["exercises"]==before["exercises"]
        await result(original_capture,148)
        assert await reads()==resumed
        if resume_bpm=="normal":
            async def wake_text(text):
                n=len(await calls())
                await page.evaluate("()=>dispatchEvent(new Event('rw-guided-wake'))")
                await page.wait_for_function("n=>cardioBridge.filter(m=>m.type==='guidedListen').length===n+1",arg=n)
                new=(await calls())[-1]["id"]
                await page.evaluate("([id,text])=>dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text}}))",[new,text])
            await wake_text("Log 151 as my heart rate for interval 1")
            await expect(page.locator("#guidedStatus")).to_contain_text("Review interval 1")
            assert await reads()==resumed
            await page.clock.run_for(250)
            await wake_text("Confirm this interval heart rate")
            await expect(page.locator("#guidedStatus")).to_contain_text("Saved 151 BPM for interval 1")
            resumed["exercises"][0]["sets"][0]["hr"]="151"
            assert await reads()==resumed and len(await calls())==before_resume_calls+2 and await talks()==[line]
        assert not await page.evaluate("()=>RWDB.all('sessions')") and not errors and not unexpected,(errors,unexpected)
        print(f"PASS scoped recovery BPM invitation after manual Resume: {resume_bpm}")
        await ctx.close()
        return

    old_id=None
    for round_idx,bpm in enumerate((141,156)):
        await reach_boundary()
        await expect(page.get_by_text(f"Recover · Round {round_idx+1} of 2",exact=True)).to_be_visible()
        await page.clock.run_for(450)  # complete the mocked installed-voice prompt
        spoken=await prompts()
        assert len(spoken)==round_idx+1,spoken
        heard=await calls()
        assert len(heard)==round_idx+3,heard
        assert all(not call.get("source") for call in heard[:2]),heard
        assert heard[-1].get("source")=="wake",heard
        if route_music:
            assert await page.evaluate("()=>!automaticBpmTrack.paused&&automaticBpmPauses===0")
        listen_id=heard[-1]["id"]
        if old_id is not None:
            await result(old_id,177)
        expected=await reads() if natural_answer else None
        if selected_receipt_voice:
            await page.evaluate("()=>{window.__rw.state.S.voiceEngine='coral';}")
        await result(listen_id,bpm,natural=natural_answer and round_idx==0)
        await result(listen_id,188)
        await expect(page.locator("#intervalHeartStatus")).to_have_text(f"Saved {bpm} bpm.")
        if route_music:
            spoken_receipts=await page.evaluate("()=>__said.filter(x=>x==='Heart rate saved.')")
            assert len(spoken_receipts)==(0 if selected_receipt_voice else round_idx+1),await page.evaluate("()=>__said")
            assert not any(str(bpm) in line for line in await page.evaluate("()=>__said"))
        if selected_receipt_voice:
            await page.evaluate("()=>{window.__rw.state.S.voiceEngine='device';}")
        during=await reads()
        assert during["exercises"][0]["sets"][round_idx]["hr"]==str(bpm)
        assert during["interval"]["index"]==round_idx and during["interval"]["phase"]=="recovery"
        if expected is not None:
            expected["exercises"][0]["sets"][round_idx]["hr"]=str(bpm)
            assert during==expected
        old_id=listen_id
        await reach_boundary()
        if round_idx==0:
            await expect(page.get_by_text("Go hard · Round 2 of 2",exact=True)).to_be_visible()
            assert len(await calls())==3
    await expect(page.locator("#cardioCompletion[role=status]")).to_contain_text("Cardio intervals complete and logged.")
    final=await reads()
    rows=final["exercises"][0]["sets"]
    assert all(z["done"] and z["interval"]=={"work":30,"recovery":60} for z in rows)
    assert [z["hr"] for z in rows]==["141","156"] and "interval" not in final
    assert len(await calls())==4 and len(await prompts())==2 and not errors and not unexpected,(errors,unexpected)
    if route_music:
        assert await page.evaluate("()=>!automaticBpmTrack.paused&&automaticBpmPauses===0")
    await ctx.close()

async def failed_spoken_interval_reading(browser, *, interrupted_write=False, paused_recovery=False, natural_answer=False, lost_ack=False):
    """On failed or interrupted saves, the reading stays an exact draft until manual review."""
    ctx=await browser.new_context(viewport={"width":390,"height":844},is_mobile=True,has_touch=True,service_workers="block")
    unexpected=[]
    async def local_only(route):
        url=route.request.url
        if not url.startswith(BASE+"/") or route.request.method!="GET":
            unexpected.append((route.request.method,url))
            return await route.abort()
        if url.endswith("/api/health"):
            return await route.fulfill(json={"ok":True,"ai":False,"passcode":False})
        await route.continue_()
    await ctx.route("**/*",local_only)
    await ctx.add_init_script(SPEECH)
    await ctx.add_init_script("""window.cardioBridge=[];
      window.RW_NATIVE={guidedCoach:true,platform:'ios'};
      window.ReactNativeWebView={postMessage:raw=>cardioBridge.push(JSON.parse(raw))};""")
    page=await ctx.new_page()
    errors=[]
    page.on("pageerror",lambda e:errors.append(str(e)))
    await page.clock.install()
    await page.goto(BASE+"/#train")
    await page.wait_for_function("()=>!!window.__rw?.state.S")
    await page.evaluate("""async()=>{
      const s=await RWDB.get('kv','state') ?? window.__rw.state.S;
      Object.assign(s.settings,{guideAutoStart:false,guideQuiet:false,guideHeartRate:false,guideSpoken:false,
        coachMicMuted:false,aiConsent:false});
      await RWDB.put('kv','state',s);
      await RWDB.put('kv','active',{id:'failed-spoken-hr',name:'BPM review fixture',start:Date.now(),swaps:[],
        exercises:[{uid:'review-bike',exId:'spin-bike-intervals',name:'Spin bike — intervals',kind:'cardio',
          target:{sets:2,reps:'30 s hard',rest:60},sets:[{id:'review-first',t:'n'},{id:'review-next',t:'n'}]}]});
    }""")
    await page.reload()
    await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
    await page.get_by_label("Ask for my heart rate during cardio",exact=True).check()
    await page.get_by_label("Speak workout cues",exact=True).uncheck()
    await page.get_by_role("button",name="Start guided workout",exact=True).click()
    await page.locator('[data-act=startIntervals]').first.click()
    await expect(page.locator('#intervalTimer')).to_be_visible()
    await page.clock.fast_forward(30500)
    await expect(page.locator("#intervalHeartStatus")).to_contain_text("average heart rate")
    read=lambda:page.evaluate("()=>RWDB.get('kv','active')")
    calls=lambda:page.evaluate("()=>cardioBridge.filter(m=>m.type==='guidedListen')")
    before=await read()
    assert await calls()==[]
    await page.get_by_role("button",name="Heart rate",exact=True).click()
    heart=page.get_by_role("dialog",name="Log heart rate")
    await expect(heart).to_contain_text("Round 1 · Spin bike")
    await heart.get_by_role("button",name="Answer by voice",exact=True).click()
    listens=await calls()
    assert len(listens)==1
    if natural_answer:
        await page.evaluate("""id=>dispatchEvent(new CustomEvent('rw-guided-result',{
          detail:{id,text:'My heart rate was at 148 and I did point three miles'}}))""",listens[-1]["id"])
        await expect(page.locator("#guidedStatus")).to_contain_text("Heart rate wasn’t saved")
        assert await read()==before and await calls()==listens
        assert await page.evaluate("()=>sessionStorage.getItem('beyondrep.interval-heart-rate-retry.v1')") is None
        await page.get_by_role("button",name="Heart rate",exact=True).click()
        await heart.get_by_role("button",name="Answer by voice",exact=True).click()
        listens=await calls()
        assert len(listens)==2
    await page.evaluate("""([interrupted,voiceText,lost])=>{
      const original=RWDB.compareAndPutActive;
      window.cardioWriteAttempts=0;
      RWDB.compareAndPutActive=async (...args)=>{
        cardioWriteAttempts++;
        if(interrupted) return new Promise(()=>{}); // Allow no resolution or storage side effect before reload.
        RWDB.compareAndPutActive=original;
        if(lost)await original(...args);
        throw Error('fixture rejected spoken BPM write');
      };
      const id=cardioBridge.findLast(m=>m.type==='guidedListen').id;
      dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text:voiceText}}));
    }""",[interrupted_write,"My heart rate was at 148 BPM" if natural_answer else "My heart rate was 148 BPM",lost_ack])
    if lost_ack:
        await expect(page.locator("#guidedStatus")).to_contain_text("I couldn’t verify whether your heart rate saved")
        after=await read()
        assert after["exercises"][0]["sets"][0]["hr"]=="148"
        assert after["exercises"][0]["sets"][1]==before["exercises"][0]["sets"][1]
        assert after["interval"]==before["interval"] and await calls()==listens
        assert await page.evaluate("()=>cardioWriteAttempts")==1
        assert await page.evaluate("()=>sessionStorage.getItem('beyondrep.interval-heart-rate-retry.v1')") is None
        assert not unexpected and not errors,(unexpected,errors)
        await ctx.close()
        print("PASS committed BPM with lost receipt offers no misleading retry")
        return
    if interrupted_write:
        await page.wait_for_function("()=>window.cardioWriteAttempts===1")
    else:
        await expect(page.locator("#guidedStatus")).to_contain_text("Your heart rate wasn’t saved")
    assert await page.evaluate("()=>cardioWriteAttempts")==1
    assert await read()==before and await calls()==listens
    key="beyondrep.interval-heart-rate-retry.v1"
    if interrupted_write:
        await page.reload()
        await expect(page.get_by_text("Recover · Round 1 of 2",exact=True)).to_be_visible()
        assert await read()==before and await calls()==[]
    local=await page.evaluate("""key=>({durable:localStorage.getItem(key),
      scoped:JSON.parse(sessionStorage.getItem(key)),raw:[sessionStorage,localStorage].some(store=>
        Object.values(store).some(value=>/my heart rate was (?:at )?148/i.test(value)))})""",key)
    assert local["durable"] is None and not local["raw"],"no raw transcript or persistent localStorage"
    assert local["scoped"], "the exact numeric draft must survive before the original write returns"
    (retained,)=local["scoped"]
    assert (retained["bpm"],retained["workoutId"],retained["setId"])==(148,"failed-spoken-hr","review-first")
    if paused_recovery:
        pause=page.locator('#intervalTimer [data-act=intervalPause]')
        resume=page.locator('#intervalTimer [data-act=intervalResume]')
        await pause.click()
        await expect(resume).to_be_visible()
        paused=await read()
        assert paused["interval"]["end"]==0 and paused["interval"]["pausedMs"]>0
        assert paused["exercises"]==before["exercises"]
        await page.clock.fast_forward(120000)
        await expect(resume).to_be_visible()
        assert await read()==paused and await calls()==listens
        await resume.click()
        await expect(pause).to_be_visible()
        running=await read()
        clock=running["interval"]
        assert clock["end"]>before["interval"]["end"]+60000 and not clock.get("pausedMs")
        assert {k:v for k,v in clock.items() if k not in ("end","pausedMs")}=={
            k:v for k,v in paused["interval"].items() if k not in ("end","pausedMs")}
        assert running["exercises"]==before["exercises"] and await calls()==listens
        now=await page.evaluate("()=>Date.now()")
        await page.clock.fast_forward(clock["end"]-now+500)
    else:
        await page.clock.fast_forward(60500)
    await expect(page.get_by_text("Go hard · Round 2 of 2",exact=True)).to_be_visible()
    after_round=await read()
    rows=after_round["exercises"][0]["sets"]
    assert rows[0]["done"] and not rows[0].get("hr") and not rows[1].get("hr")
    assert await calls()==([] if interrupted_write else listens)
    if not interrupted_write:
        await page.reload()
        await expect(page.get_by_text("Go hard · Round 2 of 2",exact=True)).to_be_visible()
    missing=page.get_by_role("button",name="Review unsaved heart rate for interval set 1",exact=True)
    await expect(missing).to_be_visible()
    assert await read()==after_round and await calls()==[]
    await missing.click()
    await expect(heart).to_contain_text("Interval set 1 · Spin bike")
    await expect(heart.get_by_label("Average heart rate (bpm)",exact=True)).to_have_value("148")
    await expect(heart.get_by_role("status")).to_contain_text("Unsaved reading from this round")
    await expect(heart.get_by_role("button",name="Discard unsaved reading",exact=True)).to_be_visible()
    await expect(heart.get_by_role("button",name="Answer by voice",exact=True)).to_have_count(0)
    assert await read()==after_round and await calls()==[]
    await heart.get_by_role("button",name="Save heart rate",exact=True).click()
    await expect(heart).to_have_count(0)
    await expect(missing).to_have_count(0)
    rows[0]["hr"]="148"
    assert await read()==after_round and await calls()==[]
    assert await page.evaluate("key=>sessionStorage.getItem(key)",key) is None
    await page.reload()
    await expect(page.locator('[data-in="hr"][data-si="0"]')).to_have_value("148")
    assert await read()==after_round and await calls()==[]
    assert not unexpected and not errors,(unexpected,errors)
    await ctx.close()

async def spoken_terminal_interval_next(browser, mode="normal", *, steady=False):
    """A natural cardio finish may announce the next step, never instead of its own chime."""
    ctx = await browser.new_context(viewport={"width":390,"height":844},service_workers="block")
    blocked=[]
    async def local(route):
        request=route.request
        if not request.url.startswith(BASE+"/") or request.method not in ("GET","HEAD"):
            blocked.append(request.url)
            return await route.abort()
        if request.url.endswith("/api/health"):
            return await route.fulfill(json={"ok":True,"ai":False})
        return await route.continue_()
    await ctx.route("**/*",local)
    await ctx.add_init_script(SPEECH+"""
      window.terminalBridge=[];
      window.terminalCancels=0;
      window.terminalPlayers=[];
      const AudioElement=window.Audio;
      window.Audio=class extends AudioElement {constructor(...args){super(...args);terminalPlayers.push(this)}};
      window.SpeechSynthesisUtterance=class {constructor(text){this.text=text}};
      speechSynthesis.getVoices=()=>[{name:'Local fixture',lang:'en-US',localService:true}];
      speechSynthesis.cancel=()=>terminalCancels++;
      speechSynthesis.speak=u=>{__said.push(u.text);if(!window.holdTerminalCue)setTimeout(()=>u.onend?.(),20)};
      window.RW_NATIVE={guidedCoach:true,platform:'ios'};
      window.ReactNativeWebView={postMessage:s=>terminalBridge.push(JSON.parse(s))};
    """)
    page=await ctx.new_page()
    errors=[]
    page.on("pageerror",lambda error: errors.append(str(error)))
    await page.clock.install()
    await page.goto(BASE+"/#train")
    await page.wait_for_function("()=>window.__rw?.state.S")
    await page.evaluate("""async ([mode,steady])=>{
      const now=Date.now(),s=window.__rw.state.S;
      Object.assign(s.settings,{sound:mode!=='sound-off',guideAutoStart:false,guideCardio:false,guideEffort:mode==='effort-priority',guideSpoken:true,
        guideHeartRate:mode==='hr-priority',guideConfirmationMic:false,deviceRoutineReadback:!['optout','music-optout'].includes(mode),deviceVoiceFallback:true,
        intervalCountdown:false,aiConsent:false,coachMicMuted:false,guidedWarmupOffer:false});
      if(['music-device','music-optout','music-interrupted','hr-priority','effort-priority'].includes(mode))s.voiceEngine='device';
      if(mode==='music')s.voiceEngine='coral';
      await RWDB.put('kv','state',s);
      const bike={uid:'bike',exId:steady?'stationary-bike':'spin-bike-intervals',name:'Private interval drill',kind:'cardio',
       target:{sets:1,reps:steady?'30 s':'30 s hard',rest:steady?0:60},sets:[{id:'round',t:'n',done:false}]};
      const lift={uid:'lift',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',
       target:{sets:1,reps:'8',rest:45},sets:[{id:'lift-set',t:'n',done:false,r:'',w:''}]};
      await RWDB.put('kv','active',{id:'interval-next-proof',name:'Fixture',start:now-120000,swaps:[],
        prePost:{version:1,warmup:{status:'skipped',category:'general',at:now-20000}},
        exercises:[bike,lift],interval:{clockId:'exactterminal1',work:30,recovery:steady?0:60,exercise:bike.uid,
          exId:bike.exId,sets:['round'],index:0,phase:steady?'work':'recovery',...(steady?{steady:true}:{}),end:now+24000}});
    }""",[mode,steady])
    await page.reload()
    await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
    await page.locator("#guideSpoken").check()
    await page.locator("#guideEffort").set_checked(mode=="effort-priority")
    await page.get_by_label("Ask for my heart rate during cardio",exact=True).set_checked(mode=="hr-priority")
    await page.locator("#guideStart").click()
    if mode.startswith("music"):
        import io, wave
        wav=io.BytesIO()
        with wave.open(wav,"wb") as track:
            track.setparams((1,2,8000,0,"NONE","not compressed"))
            track.writeframes(b"\0\0"*8000*45)
        await page.get_by_role("button",name="Workout music",exact=True).click()
        player=page.get_by_role("dialog",name="Workout music")
        await player.locator("#rwAudioFile").set_input_files(
            {"name":"Interval fixture.wav","mimeType":"audio/wav","buffer":wav.getvalue()})
        await player.get_by_role("button",name="Play",exact=True).click()
        await expect(player.get_by_role("status")).to_contain_text("Playing: Interval fixture.wav")
        await player.get_by_role("button",name="Done",exact=True).click()
        await page.evaluate("""()=>{
          const audio=window.terminalTrack=terminalPlayers.find(a=>a.src.startsWith('blob:'));
          audio.currentTime=7;
          window.terminalTrackState={url:audio.src,events:[]};
          for(const event of ['pause','play','ended'])audio.addEventListener(event,()=>terminalTrackState.events.push(event));
        }""")
        await page.wait_for_function("()=>!terminalTrack.paused&&terminalTrack.currentTime>=7")
    peer=None
    if mode in ("peer","peer-active"):
        peer=await ctx.new_page()
        # The second fixture tab cannot race the primary timer owner.
        before_boundary=await page.evaluate("()=>window.__rw.state.ACTIVE.interval.end-15000")
        await peer.add_init_script(f"Date.now=()=>{before_boundary}")
        await peer.goto(BASE+"/#settings/coach")
        await expect(peer.locator("#deviceRoutineReadback")).to_be_checked()
        await page.bring_to_front()
    await page.evaluate("async()=>{await armWorkoutAudio(true);__said.length=0;cardioTones.length=0}")
    initial=await page.evaluate("()=>RWDB.get('kv','active')")
    deadline=initial["interval"]["end"]
    # Pause the fixture's wall clock for actions that must land between the
    # chime and the delayed cue. A slow second-tab click must not pretend its
    # opt-out happened before an announcement already allowed by consent.
    if mode in ("peer","peer-active","route","stale"):
        pause_at=await page.evaluate("()=>Date.now()+1100")
        await page.clock.pause_at(datetime.fromtimestamp(pause_at/1000,timezone.utc))
    await page.clock.run_for(int(await page.evaluate("end=>end-Date.now()",deadline)+550))
    await expect(page.locator("#cardioCompletion")).to_contain_text(("Cardio complete and logged" if steady else "Cardio intervals complete and logged"),timeout=2500)
    primary={
        "hr-priority":"What was your average heart rate? Say the number, or say skip.",
        "effort-priority":"How did that exercise feel overall? Tell me what went well or why you stopped, or say skip.",
    }.get(mode)
    if not primary:
        await expect(page.locator("#guidedStatus")).to_contain_text("Barbell bench press",timeout=2500)
    done=await page.evaluate("()=>RWDB.get('kv','active')")
    assert "interval" not in done and done["exercises"][1]==initial["exercises"][1]
    record=done["exercises"][0]["sets"][0]
    assert record["done"] is True and record["at"]==deadline and record["min"]==("0.50" if steady else "1.50")
    if primary:
        assert not await page.evaluate("()=>__said.includes('Your next exercise is ready.')")
    else:
        assert not await page.evaluate("()=>__said"),"do not overlap the timer cue"
    if mode=="music-interrupted":
        await page.evaluate("()=>terminalTrack.pause()")
    if mode=="peer-active":
        await page.evaluate("()=>window.holdTerminalCue=true")
        # IndexedDB may finish at a different virtual tick from the chime.
        # Progress both the fake watchdog and the real storage event loop.
        for _ in range(26):
            await page.clock.run_for(80)
            if await page.evaluate("()=>__said.length===1"):
                break
            await asyncio.sleep(0.02)
        else:
            raise AssertionError("The opted-in readback did not acquire the cue before the peer action")
    cancellations=await page.evaluate("()=>terminalCancels")
    if peer:
        await peer.locator("#deviceRoutineReadback").uncheck()
        await peer.wait_for_function("async()=>!(await RWDB.get('kv','state')).settings.deviceRoutineReadback")
        await page.bring_to_front()
    if mode=="route":
        await page.goto(BASE+"/#history")
    if mode=="stale":
        done=await page.evaluate("""async()=>{
          const w=await RWDB.get('kv','active');
          w.exercises[1].sets[0].w='15';await RWDB.put('kv','active',w);return w;
        }""")
    await page.clock.run_for(1700)
    if mode=="peer-active":
        assert await page.evaluate("n=>terminalCancels===n+1",cancellations)
    evidence=await page.evaluate("""async()=>({
      said:__said,tones:cardioTones,bridge:terminalBridge.filter(x=>x.type==='guidedListen'||x.type==='guidedCue'),
      active:await RWDB.get('kv','active'),history:await RWDB.all('sessions')
    })""")
    expected=["Your next exercise is ready."] if mode in ("normal","peer-active","music-device") else []
    assert evidence["said"]==([primary] if primary else expected),(mode,evidence)
    if mode in ("normal","optout","peer","peer-active","stale"):
        assert evidence["tones"]==[880],(mode,evidence)
    if mode=="sound-off":
        assert not evidence["tones"]
    if mode=="music-interrupted":
        assert await page.evaluate("()=>terminalTrack.paused&&terminalTrack.src===terminalTrackState.url&&terminalTrackState.events.join(',')==='pause'")
    elif mode.startswith("music"):
        assert await page.evaluate("()=>!terminalTrack.paused&&terminalTrack.src===terminalTrackState.url&&terminalTrack.currentTime>=7&&!terminalTrackState.events.length")
    assert [m["type"] for m in evidence["bridge"]]==(["guidedListen"] if primary else []),(mode,evidence)
    assert not evidence["history"] and evidence["active"]==done
    assert not blocked and not errors,(blocked,errors)
    print(f"PASS exact natural cardio continuation: {mode}, steady={steady}")
    await ctx.close()


async def starting_reading_draft(browser,mode):
    ctx=await browser.new_context(viewport={"width":390,"height":844},is_mobile=True,has_touch=True)
    hold_health=False
    health_arrived=asyncio.Event()
    release_health=asyncio.Event()
    async def local(r):
        if not r.request.url.startswith(BASE+"/") or r.request.method!="GET":
            return await r.abort()
        if r.request.url.endswith("/api/health"):
            if hold_health:
                health_arrived.set()
                await release_health.wait()
            return await r.fulfill(json={"ok":True,"ai":False})
        await r.continue_()
    await ctx.route("**/*",local)
    await ctx.add_init_script(SPEECH+"""
    window.odometerReadyEvents=0;
    addEventListener('rw-coach-readiness',()=>{odometerReadyEvents++;});
    """)
    page=await ctx.new_page()
    await page.goto(BASE+"/#train")
    await page.wait_for_function("()=>!!window.__rw?.state.S")
    await page.evaluate("""async()=>RWDB.put('kv','active',{id:'odometer-draft',name:'Cardio',start:Date.now(),swaps:[],
      exercises:[{uid:'bike',exId:'spin-bike-intervals',name:'Spin bike — intervals',kind:'cardio',odometerStart:'3 km',
      target:{sets:2,reps:'30 s hard',rest:60},sets:[{id:'first',t:'n'},{id:'second',t:'n'}]}]})""")
    hold_health=mode=="health-during-entry"
    await page.reload()
    field=page.get_by_label("Starting machine reading (optional)")
    if hold_health:
        # A real typist may select an unchanged baseline just before the
        # startup health response, before there is draft text to restore.
        await asyncio.wait_for(health_arrived.wait(),timeout=5)
        await field.select_text()
        await expect(field).to_be_focused()
        await page.evaluate("()=>window.odometerFocusedField=document.activeElement")
        release_health.set()
        await page.wait_for_function("()=>odometerReadyEvents===1")
        await page.keyboard.insert_text("0 km")
        observed=await page.evaluate("""()=>({same:odometerFocusedField.isConnected&&document.activeElement===odometerFocusedField,
          reading:document.querySelector('[data-odometer-start] input').value})""")
        assert observed=={"same":True,"reading":"0 km"},observed
    else:
        # Exercise the deliberate redraw, not an uncontrolled startup one.
        await page.wait_for_function("()=>odometerReadyEvents===1")
    if mode=="clear":
        await field.fill("")
    elif not hold_health:
        await field.fill("0 km")
    await page.evaluate("""mode=>{
      window.odometerOldField=document.querySelector('[data-odometer-start] input');
      if(mode==='changed')window.__rw.state.ACTIVE.exercises[0].exId='air-bike-intervals';
      if(mode==='new-baseline')window.__rw.state.ACTIVE.exercises[0].odometerStart='9 km';
      dispatchEvent(new HashChangeEvent('hashchange'));
    }""",mode)
    assert await page.evaluate("()=>!odometerOldField.isConnected")
    expected={"save":"0 km","clear":"","changed":"3 km","new-baseline":"9 km","health-during-entry":"0 km"}[mode]
    await expect(field).to_have_value(expected)
    if mode in ("save","clear","health-during-entry"):
        assert (await page.evaluate("()=>RWDB.get('kv','active')"))["exercises"][0]["odometerStart"]=="3 km"
        await page.get_by_role("button",name="Save starting reading").click()
        await expect(page.get_by_text(f"Starting reading {'cleared' if mode=='clear' else 'saved'}.",exact=True)).to_be_visible()
        exercise=(await page.evaluate("()=>RWDB.get('kv','active')"))["exercises"][0]
        assert exercise.get("odometerStart")==(None if mode=="clear" else "0 km")
    print(f"PASS starting distance draft during Train redraw: {mode}")
    await ctx.close()


async def manual_interval_continuity(browser,guided=False):
    """Real Train tap, stored clock, automatic final recovery, and no duplicate rounds."""
    ctx=await browser.new_context(viewport={"width":390,"height":844},is_mobile=True,has_touch=True)
    await ctx.route("**/*",lambda r:r.continue_() if r.request.url.startswith(BASE+"/") else r.abort())
    await ctx.add_init_script(SPEECH)
    page=await ctx.new_page();errors=[];page.on("pageerror",lambda e:errors.append(str(e)))
    await page.clock.install()
    await page.goto(BASE+"/#train")
    await page.wait_for_function("()=>window.__rw?.state.S")
    await page.evaluate("""async()=>{
      const s=(await RWDB.get('kv','state'))??structuredClone(window.__rw.state.S);
      Object.assign(s.settings,{guideAutoStart:false,guideHeartRate:false,sound:false,intervalCountdown:false});
      await RWDB.put('kv','state',s);
      await RWDB.put('kv','active',{id:'continuous-block',name:'Intervals',start:Date.now(),swaps:[],exercises:[{
        uid:'bike',exId:'spin-bike-intervals',name:'Spin bike',kind:'cardio',target:{sets:3,reps:'10 s hard',rest:12},
        sets:['one','two','three'].map(id=>({id,t:'n'}))}]});
    }""")
    await page.reload()
    if guided:
        await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
        await page.get_by_label("Ask for my heart rate during cardio",exact=True).check()
        await page.get_by_label("Speak workout cues",exact=True).uncheck()
        await page.get_by_role("button",name="Start guided workout",exact=True).click()
    await expect(page.locator('#thumbbar [data-act=startIntervals]')).to_be_visible()
    await page.locator('#thumbbar [data-act=startIntervals]').click()
    await expect(page.locator('#intervalTimer')).to_contain_text('Go hard · Round 1 of 3')
    await expect(page.locator('#intervalTimer')).to_contain_text('Next: 0:12 recovery')
    clock=await page.evaluate("async()=>(await RWDB.get('kv','active')).interval")
    assert clock['phase']=='work' and clock['index']==0 and clock['clockId']
    async def advance():
        delay=await page.evaluate("()=>window.__rw.state.ACTIVE.interval.end-Date.now()+1000")
        await page.clock.fast_forward(delay)
    await advance()
    await expect(page.locator('#intervalTimer')).to_contain_text('Recover · Round 1 of 3')
    if guided:
        # Leaving the optional measurement unanswered must never block the timer.
        await expect(page.locator('#intervalHeartStatus')).to_contain_text('average heart rate')
    else:
        await page.reload()
        await expect(page.locator('#intervalTimer')).to_contain_text('Recover · Round 1 of 3')
    assert (await page.evaluate("async()=>(await RWDB.get('kv','active')).interval.clockId"))==clock['clockId']
    for i in (2,3):
        await advance()
        await expect(page.locator('#intervalTimer')).to_contain_text(f'Go hard · Round {i} of 3')
        await advance()
        await expect(page.locator('#intervalTimer')).to_contain_text(f'Recover · Round {i} of 3')
    await expect(page.locator('#intervalTimer')).to_contain_text('Final recovery · block ends automatically')
    await advance()
    await expect(page.locator('#intervalTimer')).to_have_count(0)
    await expect(page.locator('#cardioCompletion')).to_contain_text('Cardio intervals complete and logged.')
    durable=await page.evaluate("()=>RWDB.get('kv','active')")
    assert 'interval' not in durable
    rounds=durable['exercises'][0]['sets']
    assert [r['id'] for r in rounds]==['one','two','three'] and all(r['done'] and r['interval']=={'work':10,'recovery':12} for r in rounds)
    await page.reload();await page.clock.fast_forward(100000)
    assert await page.evaluate("()=>RWDB.get('kv','active')")==durable
    # A user can open the cardio card while a warm-up is running. This must
    # not create two competing countdowns or silently discard either one.
    await page.evaluate("""async()=>{
      const row=await RWDB.get('kv','active');
      row.id='warmup-interval-overlap';row.start=Date.now();
      row.exercises[0].sets=['one','two','three'].map(id=>({id,t:'n'}));
      row.phaseTimer={version:1,phase:'warmup',target:60,elapsed:0,status:'running',startedAt:Date.now()};
      await RWDB.put('kv','active',row);
    }""")
    await page.reload()
    await expect(page.locator('#phaseClock')).to_be_visible()
    await page.locator('#ex-bike [data-act=startIntervals]').click()
    await page.clock.run_for(500)
    overlap=await page.evaluate("()=>RWDB.get('kv','active')")
    assert 'interval' not in overlap and overlap['phaseTimer']['status']=='running',overlap
    assert not errors,errors
    await ctx.close()
    print(f'Manual interval continuity (guided={guided}): PASS')

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=CHROMIUM)
        await manual_interval_continuity(browser)
        await manual_interval_continuity(browser,guided=True)
        for draft_mode in ("save","clear","changed","new-baseline","health-during-entry"):
            await starting_reading_draft(browser,draft_mode)
        for mode in ("normal","optout","sound-off","music","music-device","music-optout","music-interrupted","peer","peer-active","route","stale"):
            await spoken_terminal_interval_next(browser,mode)
        for mode in ("normal","music-device","music-optout","music-interrupted","music","peer","route","stale","hr-priority","effort-priority"):
            await spoken_terminal_interval_next(browser,mode,steady=True)
        ctx = await browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
        await ctx.route("**/*", lambda r: r.continue_() if r.request.url.startswith(BASE + "/") else r.abort())
        await ctx.add_init_script(SPEECH + """
        window.countdownReadinessEvents = 0;
        addEventListener('rw-coach-readiness', () => { countdownReadinessEvents++; });
        """)
        page = await ctx.new_page(); page.set_default_timeout(8000)
        errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
        await page.clock.install()
        await page.goto(BASE + "/#today"); await page.clock.run_for(800)
        await page.evaluate("""async () => { await RWDB.put('kv','active',{id:'w', name:'Cardio', start:Date.now(), swaps:[],
          exercises:[{uid:'bike', exId:'spin-bike-intervals', name:'Spin bike — intervals', kind:'cardio',
            target:{sets:2, reps:'30 s hard', rest:60}, sets:[{id:'first', t:'n'}, {id:'second', t:'n'}]}]}); }""")
        await page.reload(); await page.clock.run_for(800)
        await page.goto(BASE + "/#train"); await page.clock.run_for(400)
        reading=page.get_by_label("Starting machine reading (optional)")
        # The five dedicated tests above already force redraws during entry.
        # Start this separate countdown case after initial connection/Train
        # restoration; the initial readiness render may still replace controls.
        await page.wait_for_function("""()=>countdownReadinessEvents>0 &&
          !!document.querySelector('[data-odometer-owner]:not([data-odometer-owner=""])')""")
        await reading.fill("0 km")
        await expect(reading).to_have_value("0 km")
        await page.get_by_role("button",name="Save starting reading").click()
        await expect(page.get_by_text("Starting reading saved.",exact=True)).to_be_visible()
        assert (await page.evaluate("()=>RWDB.get('kv','active')"))["exercises"][0]["odometerStart"]=="0 km"
        await page.locator('[data-act=startIntervals]').first.click()
        await expect(page.locator('#intervalTimer')).to_be_visible()
        timer = await page.evaluate("() => window.__rw.state.ACTIVE.interval")
        assert timer and not timer.get("steady"), timer
        work, rec = timer["work"], timer["recovery"]
        for _ in range(work + rec + 2):
            await page.clock.run_for(1000)
        said = await page.evaluate("() => window.__said")
        assert said[:6] == ["3", "2", "1", "3", "2", "1"], (said, work, rec)
        assert (await page.evaluate("()=>window.cardioTones"))[:3]==[880,520,880]

        # Switching the countdown off in Settings silences it; the choice persists.
        await page.goto(BASE + "/#settings/all"); await page.clock.run_for(300)
        box = page.get_by_label("Count down the last 3 seconds of cardio intervals out loud")
        await box.uncheck(); await page.clock.run_for(300)
        await page.goto(BASE + "/#train"); await page.clock.run_for(300)
        before = len(await page.evaluate("() => window.__said"))
        for _ in range(work + 2): await page.clock.run_for(1000)
        assert len(await page.evaluate("() => window.__said")) == before
        assert (await page.evaluate("async () => (await RWDB.get('kv','state')).settings.intervalCountdown")) is False

        # RW-18.02: cumulative machine readings are never added up anywhere they are shown.
        await page.evaluate("""async () => { const t = Date.now() - 86400000;
          await RWDB.put('sessions','c1',{id:'c1',name:'Bike',start:t,end:t+20*60e3,setCount:3,volumeLb:0,exercises:[{uid:'b',exId:'spin-bike-intervals',
            name:'Spin bike — intervals',kind:'cardio',distanceMode:'cumulative',target:{sets:3,reps:'30 s hard'},
            sets:[{id:'1',t:'n',min:'1.5',dist:'0.3 mi',done:true,interval:{work:30,recovery:60}},{id:'2',t:'n',min:'1.5',dist:'0.6 mi',done:true,interval:{work:30,recovery:60}},
                  {id:'3',t:'n',min:'1.5',dist:'0.9 mi',done:true,interval:{work:30,recovery:60}}]}],prs:[]}); }""")
        await page.reload(); await page.clock.run_for(600)
        await page.wait_for_function("() => window.__rw?.state.SESS.some(s => s.id === 'c1')")
        share = await page.evaluate("() => sessionText(window.__rw.state.SESS.find(s => s.id === 'c1'))")
        assert "Final logged cumulative distance: 0.9 mi" in share and "1.8" not in share, share
        await page.goto(BASE + "/#session/c1"); await page.clock.run_for(400)
        assert "1.8" not in await page.locator("main").inner_text()
        # An optional starting reading is a local, explicitly saved correction.
        await expect(page.get_by_text("Final logged cumulative distance: 0.9 mi (starting reading unknown)",exact=True)).to_be_visible()
        await page.get_by_text("Cardio distance settings",exact=True).click()
        reading=page.get_by_label("Starting machine reading (optional)")
        save=page.get_by_role("button",name="Save starting reading")
        await reading.fill("0.3")
        await save.click()
        await expect(page.get_by_role("status").filter(has_text="Enter a starting reading")).to_be_visible()
        await reading.fill("0.3 mi")
        await save.click()
        await expect(page.get_by_text("Distance covered from starting reading: 0.6 mi",exact=True)).to_be_visible()
        await expect(reading).to_have_value("0.3 mi")
        before=await page.evaluate("()=>RWDB.get('sessions','c1')")
        assert [x["dist"] for x in before["exercises"][0]["sets"]]==["0.3 mi","0.6 mi","0.9 mi"]
        assert (await page.evaluate("()=>exportSetsCsv()")).count("0.3 mi")>=4
        # A later record change must not be replaced by an older form.
        await page.evaluate("""async()=>{const row=await RWDB.get('sessions','c1');row.workoutNote='newer workout note';await RWDB.put('sessions','c1',row);}""")
        await reading.fill("0 mi")
        await save.click()
        await expect(page.get_by_text("This workout changed. Reopen it before editing the starting reading.",exact=True)).to_be_visible()
        assert (await page.evaluate("()=>RWDB.get('sessions','c1')"))["workoutNote"]=="newer workout note"
        await page.reload(); await page.clock.run_for(600)
        await page.get_by_text("Cardio distance settings",exact=True).click()
        await reading.fill("")
        await save.click()
        await expect(page.get_by_text("Final logged cumulative distance: 0.9 mi (starting reading unknown)",exact=True)).to_be_visible()
        assert "odometerStart" not in (await page.evaluate("()=>RWDB.get('sessions','c1')"))["exercises"][0]
        coach = await page.evaluate("() => coachSystem('bike')")
        assert "Never add it across rounds" in coach and "1.8 mi" not in coach
        await page.evaluate("""async()=>{
          const base=(await RWDB.get('sessions','c1')).exercises[0];
          for(const [id,ago,unit,reading,expectedStart,duplicate] of [
            ['pm1',2,'mi','2.12','0 mi',false],['pm2',3,'km','3.5','0.5 km',false],
            ['pm3',4,'mi','0.1','2 mi',false],['pm4',5,'mi','5','0 mi',true],
            ['pm5',6,'mi','1.35','0.1 mi',false]
          ]){
            const exercise={...base,distanceUnit:unit,odometerStart:expectedStart,
              sets:[{id:'final',t:'n',done:true,min:7,dist:reading}]};
            const start=Date.now()-ago*86400000;
            const items=duplicate?[exercise,{...exercise,uid:'duplicate'}]:[exercise];
            await RWDB.put('sessions',id,{id,name:'Distance '+id,start,end:start+9*60000,exercises:items,prs:[],setCount:1,volumeLb:0});
          }
        }""")
        await page.goto(BASE + "/#progress")
        await page.reload(); await page.clock.run_for(700)
        await page.wait_for_function("()=>{const d=document.querySelector('.progress-more');if(d)d.open=true;return !!d}"); graph=page.get_by_role("region",name="Machine distance history")
        choice=graph.get_by_label("Machine and distance unit")
        await expect(choice.locator("option")).to_have_count(2)
        await choice.select_option(label="Spin bike — intervals · mi")
        await expect(graph.locator("meter")).to_have_count(2)
        await expect(graph.locator("meter").first).to_have_attribute("value","2.12")
        await expect(graph.locator("meter").last).to_have_attribute("value","1.25")
        await expect(graph.locator("strong")).to_have_text(["2.12 mi","1.25 mi"])
        await choice.select_option(label="Spin bike — intervals · km")
        await expect(graph.locator("strong")).to_have_text("3 km")
        await graph.get_by_role("link").click()
        await expect(page.get_by_role("heading",name="Distance pm2")).to_be_visible()
        assert (await page.evaluate("()=>RWDB.get('sessions','pm2')"))["exercises"][0]["sets"][0]["dist"]=="3.5"
        async def steady():
            await page.evaluate("""async()=>{
              await RWDB.put('kv','active',{id:'steady-audio',name:'Steady cardio',start:Date.now(),swaps:[],
                exercises:[{uid:'steady-bike', exId:'spin-bike-steady',name:'Spin bike — steady',kind:'cardio',
                  target:{sets:1,reps:'1 min',rest:0},sets:[{id:'steady-set',t:'n'}]}]});
            }""")
            await page.goto(BASE+"/#train")
            await page.reload()
            await page.locator('[data-act=startIntervals]').first.click()
            await page.wait_for_function("()=>window.__rw.state.ACTIVE.interval?.steady")
            assert await page.evaluate("()=>window.cardioTones")==[880]
        await steady()
        await page.clock.fast_forward(60000+1000)
        await expect(page.locator("#intervalLeft")).to_have_count(0)
        await page.wait_for_function("()=>window.cardioTones.length===2&&window.cardioTones[1]===880",timeout=5000)
        done=await page.evaluate("()=>RWDB.get('kv','active')")
        assert done["exercises"][0]["sets"][0]["min"]=="1.00"
        await page.clock.fast_forward(2000)
        assert await page.evaluate("()=>window.cardioTones")==[880,880]
        await steady()
        await page.clock.fast_forward(7000)
        await page.locator('[data-act=stopIntervals]').first.click()
        await expect(page.locator("#intervalLeft")).to_have_count(0)
        await page.clock.fast_forward(61000)
        assert await page.evaluate("()=>window.cardioTones")==[880]
        await expect(page.locator("#cardioCompletion")).to_be_hidden()

        # The finish chime can signal elapsed time, but must not imply the
        # set was saved. Failed storage retains the exact duration for retry.
        await steady()
        await page.wait_for_function("async()=>!!(await RWDB.get('kv','active'))?.interval?.steady")
        await page.evaluate("""()=>{
          const write=RWDB.compareAndPutActive,put=RWDB.put;
          window.__restoreCardioWrite=()=>{RWDB.compareAndPutActive=write; RWDB.put=put;};
          const fail=()=>Promise.reject(Error('fixture disk unavailable'));
          RWDB.compareAndPutActive=fail;
          RWDB.put=(store,key,data)=>store==='kv'&&key==='active'?fail():put(store,key,data);
        }""")
        await page.clock.fast_forward(61000)
        await expect(page.get_by_role("button",name="Retry saving cardio",exact=True)).to_be_visible()
        await expect(page.locator("#intervalLeft")).to_have_text("1:00")
        await expect(page.locator("#cardioCompletion")).to_be_hidden()
        still=await page.evaluate("()=>RWDB.get('kv','active')")
        assert still["interval"]["steady"] and not still["exercises"][0]["sets"][0].get("done"),still
        assert await page.evaluate("()=>window.cardioTones")==[880,880]
        await page.clock.fast_forward(10000)
        await page.evaluate("()=>__restoreCardioWrite()")
        await page.get_by_role("button",name="Retry saving cardio",exact=True).click()
        await expect(page.get_by_text("Cardio logged",exact=True)).to_be_visible()
        await expect(page.locator("#intervalLeft")).to_have_count(0)
        assert (await page.evaluate("()=>RWDB.get('kv','active')"))["exercises"][0]["sets"][0]["min"]=="1.00"
        assert await page.evaluate("()=>window.cardioTones")==[880,880]
        await expect(page.locator("#cardioCompletion")).to_have_text("Cardio complete and logged. BeyondRep started the in-app chime.")
        # Fail the handoff from recovery to the next timed round.
        await page.evaluate("""async()=>{
          await RWDB.put('kv','active',{id:'interval-fault',name:'Intervals',start:Date.now(),swaps:[],
            exercises:[{uid:'fault-bike',exId:'spin-bike-intervals',name:'Spin bike — intervals',kind:'cardio',
              target:{sets:2,reps:'30 s hard',rest:60},sets:[{id:'r1',t:'n'},{id:'r2',t:'n'}]}]});
        }""")
        await page.reload()
        await page.locator('[data-act=startIntervals]').first.click()
        await page.wait_for_function("async()=>!!(await RWDB.get('kv','active'))?.interval")
        await page.clock.fast_forward(30500)
        await expect(page.get_by_text("Recover · Round 1 of 2",exact=True)).to_be_visible()
        await page.evaluate("""()=>{
          const write=RWDB.compareAndPutActive;
          window.__restoreIntervalWrite=()=>{RWDB.compareAndPutActive=write;};
          RWDB.compareAndPutActive=()=>Promise.reject(Error('fixture disk unavailable'));
        }""")
        await page.clock.fast_forward(60000)
        await expect(page.get_by_role("button",name="Retry saving cardio",exact=True)).to_be_visible()
        await expect(page.get_by_role("button",name="Complete set 1",exact=True)).to_be_visible()
        frozen=await page.evaluate("()=>RWDB.get('kv','active')")
        assert frozen["interval"]["phase"]=="recovery" and not frozen["exercises"][0]["sets"][0].get("done")
        tones=await page.evaluate("()=>window.cardioTones")
        assert tones==[880,520,880],tones
        await page.clock.fast_forward(95000)
        await page.evaluate("()=>__restoreIntervalWrite()")
        await page.get_by_role("button",name="Retry saving cardio",exact=True).click()
        await expect(page.get_by_text("Go hard · Round 2 of 2",exact=True)).to_be_visible()
        settled=await page.evaluate("()=>RWDB.get('kv','active')")
        assert settled["exercises"][0]["sets"][0]["interval"]=={"work":30,"recovery":60}
        assert not settled["exercises"][0]["sets"][1].get("done")
        assert await page.evaluate("()=>window.cardioTones")==tones
        # A browser/PWA without the native dictation bridge still offers the
        # opted-in average-BPM prompt and saves it to exactly the current round.
        await page.evaluate("""async()=>{
          const state=await RWDB.get('kv','state');
          Object.assign(state.settings,{guideAutoStart:false,guideQuiet:false,guideHeartRate:false,guideEffort:false,guideSpoken:false});
          await RWDB.put('kv','state',state);
          await RWDB.put('kv','active',{id:'browser-bpm',name:'Browser intervals',start:Date.now(),swaps:[],
            exercises:[{uid:'bpm-bike',exId:'spin-bike-intervals',name:'Spin bike — intervals',kind:'cardio',
              target:{sets:3,reps:'30 s hard',rest:60},sets:[{id:'bpm-1',t:'n'},{id:'bpm-2',t:'n'},{id:'bpm-3',t:'n'}]}]});
        }""")
        await page.reload()
        assert not await page.evaluate("()=>!!window.RW_NATIVE?.guidedCoach")
        await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
        await page.get_by_label("Ask for my heart rate during cardio",exact=True).check()
        await page.get_by_label("Speak workout cues",exact=True).uncheck()
        await page.get_by_role("button",name="Start guided workout",exact=True).click()
        await page.locator('[data-act=startIntervals]').first.click()
        await expect(page.locator('#intervalTimer')).to_be_visible()
        await page.clock.fast_forward(30500)
        await expect(page.locator("#intervalHeartStatus")).to_contain_text("average heart rate")
        await page.get_by_role("button",name="Heart rate",exact=True).click()
        heart_sheet=page.get_by_role("dialog",name="Log heart rate")
        await expect(heart_sheet).to_contain_text("Round 1 · Spin bike")
        entry=heart_sheet.get_by_label("Average heart rate (bpm)",exact=True)
        await entry.fill("146")
        # The dialog stays bound to Round 1 even when Round 2 is underway.
        await page.clock.fast_forward(60500)
        await expect(page.get_by_text("Go hard · Round 2 of 3",exact=True)).to_be_visible()
        save_hr=heart_sheet.get_by_role("button",name="Save heart rate",exact=True)
        await page.evaluate("()=>{window.__restoreRoundHR=RWDB.compareAndPutActive;RWDB.compareAndPutActive=async()=>{throw Error('fixture failure')}}")
        await save_hr.click()
        await expect(heart_sheet.get_by_role("status")).to_contain_text("Heart rate wasn’t saved")
        await expect(entry).to_have_value("146")
        assert not await page.evaluate("async()=>(await RWDB.get('kv','active')).exercises[0].sets[0].hr")
        await page.evaluate("()=>{RWDB.compareAndPutActive=window.__restoreRoundHR}")
        await save_hr.click()
        await expect(heart_sheet).to_have_count(0)
        await expect(page.get_by_text("Saved 146 bpm for round 1.",exact=True)).to_be_visible()
        before_second=await page.evaluate("async()=>(await RWDB.get('kv','active')).exercises[0].sets")
        assert before_second[0]["done"] and before_second[0]["hr"]=="146" and not before_second[1].get("hr")
        await page.clock.fast_forward(30000)
        await expect(page.get_by_text("Recover · Round 2 of 3",exact=True)).to_be_visible()
        await expect(page.get_by_role("button",name="Heart rate",exact=True)).to_be_visible()
        await page.get_by_role("button",name="Heart rate",exact=True).click()
        await page.get_by_label("Average heart rate (bpm)",exact=True).fill("154")
        await page.get_by_role("button",name="Save heart rate",exact=True).click()
        await expect(page.locator("#intervalHeartStatus")).to_contain_text("Saved 154 bpm")
        await page.clock.fast_forward(61000)
        await expect(page.get_by_text("Go hard · Round 3 of 3",exact=True)).to_be_visible()
        await page.clock.fast_forward(92000)
        await expect(page.locator("#intervalTimer")).to_have_count(0)
        # A round missed while busy is offered for review without guessing a value.
        missed=page.get_by_role("button",name="Add heart rate for interval set 3",exact=True)
        await expect(missed).to_be_visible()
        await missed.click()
        await expect(heart_sheet).to_contain_text("Interval set 3 · Spin bike")
        assert not await entry.input_value()
        await entry.fill("162")
        await page.evaluate("()=>{window.__restoreRoundHR=RWDB.compareAndPutActive;RWDB.compareAndPutActive=async()=>{throw Error('fixture failure')}}")
        await save_hr.click()
        await expect(heart_sheet.get_by_role("status")).to_contain_text("Heart rate wasn’t saved")
        await expect(entry).to_have_value("162")
        await page.evaluate("()=>{RWDB.compareAndPutActive=window.__restoreRoundHR}")
        await save_hr.click()
        await expect(heart_sheet).to_have_count(0)
        await expect(missed).to_have_count(0)
        await page.reload()
        await expect(page.locator('[data-in="hr"][data-si="2"]')).to_have_value("162")
        bpm=await page.evaluate("async()=>(await RWDB.get('kv','active')).exercises[0].sets")
        assert [z["hr"] for z in bpm]==["146","154","162"] and all(z["done"] for z in bpm)
        assert not any("heart rate" in cue.lower() for cue in await page.evaluate("()=>window.__said"))
        assert not errors, errors
        await return_from_sleep(browser)
        await pending_cardio_chime_ownership(browser)
        for outcome in ("on","off","late","unknown"):
            await terminal_cardio_waits_for_saved_sound_policy(browser,outcome)
        await wake_handoff_at_final_recovery(browser)
        for peer_sound in ("off","off-then-on","unrelated","local-reenable","local-stale"):
            await wake_handoff_at_final_recovery(browser,peer_sound=peer_sound)
        await quiet_countdown_modes(browser)
        await quiet_countdown_modes(browser,selected_ai=True)
        await local_countdown_tick_fallback(browser)
        await spoken_interval_early_stop(browser,"work")
        await spoken_interval_early_stop(browser,"recovery")
        await spoken_interval_early_stop(browser,"work",refusal="bare")
        await spoken_interval_early_stop(browser,"work",refusal="boundary")
        await spoken_interval_early_stop(browser,"work",refusal="hidden")
        await spoken_interval_early_stop(browser,"recovery",refusal="draft")
        await spoken_interval_early_stop(browser,"recovery",refusal="hidden",clock_cycle=True)
        await spoken_interval_early_stop(browser,"recovery",refusal="mixed-db",clock_cycle=True)
        await spoken_interval_early_stop(browser,"recovery",clock_cycle=True)
        await spoken_steady_early_stop(browser)
        await spoken_steady_early_stop(browser,refusal="bare")
        await spoken_steady_early_stop(browser,refusal="changed")
        await spoken_steady_early_stop(browser,refusal="replacement")
        await spoken_steady_early_stop(browser,refusal="interval")
        await spoken_steady_early_stop(browser,request="I’m done with cardio.")
        await spoken_steady_early_stop(browser,request="I'm done with cardio",refusal="bare")
        for refusal in ("no-clock","paused","no-clock-old-review"):
            await spoken_steady_early_stop(browser,request="I am done with cardio",refusal=refusal)
        await spoken_interval_early_stop(browser,"work",request="I'm done with cardio")
        await spoken_interval_early_stop(browser,"recovery",request="I am done with cardio")
        for refusal in ("paused","draft","request-is-not-approval"):
            await spoken_interval_early_stop(browser,"recovery",request="I’m done with cardio",refusal=refusal)
        for current in ("saved","bare","hidden","expired","older-db","older-guided","wrong-round","wrong-name","existing-draft",
                        "plain-mileage","plain-mileage-digits","distance-saved","distance-total","distance-bare",
                        "distance-wrong-scope","distance-draft","distance-unknown","distance-wrong-unit","distance-expired",
                        "distance-bpm-prompt","distance-selected"):
            await successive_spoken_interval_readings(browser,current_review=current)
        await successive_spoken_interval_readings(browser)
        await successive_spoken_interval_readings(browser,natural_answer=True)
        await successive_spoken_interval_readings(browser,natural_answer=True,route_music=True)
        await successive_spoken_interval_readings(browser,natural_answer=True,route_music=True,selected_receipt_voice=True)
        await successive_spoken_interval_readings(browser,refuse=True)
        for mode in ("normal","short","busy","music","hidden","peer-off","reload"):
            await successive_spoken_interval_readings(browser,resume_bpm=mode)
        for mode in (True,"expired","hidden-write","peer-mute","command","native-music","native-quiet","native-quiet-expired"):
            await successive_spoken_interval_readings(browser,return_bpm=mode,route_music=mode=="native-music")
        for mode in ("saved","bare","hidden","changed"):
            await successive_spoken_interval_readings(browser,prior_review=mode)
        await failed_spoken_interval_reading(browser)
        await failed_spoken_interval_reading(browser,lost_ack=True)
        await failed_spoken_interval_reading(browser,natural_answer=True)
        await failed_spoken_interval_reading(browser,interrupted_write=True)
        for mode in ("saved","stopped","legacy","duplicate","hidden"):
            await successive_spoken_interval_readings(browser,finished_review=mode)
        await failed_spoken_interval_reading(browser,paused_recovery=True)
        await browser.close()
    print(f"PASS Chromium: {work}s/{rec}s intervals say 3-2-1 before each phase change; switch in Settings silences it and persists; cumulative readings preserve raw values, calculate from a confirmed start, and chart comparable readings; returning after expired hidden timers reconciles progress without late chimes; paused intervals survive reload without false chimes or extra records; delayed chimes only play for the current boundary")

asyncio.run(main())
