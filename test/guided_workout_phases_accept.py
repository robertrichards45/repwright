"""Browser checks for Guided Coach phase commands, including the native dictation bridge fixture."""
import asyncio
import io
import wave
import os
import re

from playwright.async_api import async_playwright, expect
from unfold import UNFOLD

async def _finish_tap(pg, button):
    """Tap Finish; if the early-finish confirmation (#942) opens, confirm it. Otherwise behaves as before."""
    await button.click()
    confirm = pg.locator('#sheet [data-act="finishW"][data-confirmed="1"]')
    try: await confirm.wait_for(state="visible", timeout=1200)
    except Exception: return
    await confirm.click()


BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")


async def authored_phase_shortcut_steps(browser, *, another_timer=False, warmup=False, private_steps=False, after_work=False, cooldown_bookmark=None, stale_guide_edit=None, focused=False, peer_step=None):
    """The open authored routine owns each one-shot Shortcut without another screen tap."""
    ctx=await browser.new_context(service_workers="block",viewport={"width":390,"height":844},has_touch=True,is_mobile=True)
    await ctx.add_init_script(UNFOLD)
    blocked=[]
    async def local(route):
        url=route.request.url
        if not url.startswith(BASE+"/") or route.request.method!="GET":
            blocked.append(url)
            return await route.abort()
        if url.endswith("/api/health"):
            return await route.fulfill(json={"ok":True,"ai":False,"passcode":False})
        await route.continue_()
    await ctx.route("**/*",local)
    await ctx.add_init_script("""window.stepVoice=[];window.stepVoiceEnded=[];window.stepBridge=[];
      window.RW_NATIVE={guidedCoach:true,platform:'ios'};
      window.ReactNativeWebView={postMessage:raw=>stepBridge.push(JSON.parse(raw))};
      window.SpeechSynthesisUtterance=class{constructor(text){this.text=text}};
      Object.defineProperty(window,'speechSynthesis',{value:{
        getVoices(){return [{localService:true,lang:'en-US'}]},cancel(){},
        speak(u){stepVoice.push(u.text);setTimeout(()=>{const finish=u.onend;if(finish){finish();stepVoiceEnded.push(u.text);}},10);}
      }});""")
    if peer_step:
        await ctx.add_init_script("""window.phaseTones=[];window.stepHidden=0;window.phaseMedia={plays:0,pauses:0};
          document.addEventListener('visibilitychange',()=>{if(document.hidden)stepHidden++;});
          window.AudioContext=class{constructor(){this.state='suspended';this.currentTime=0;this.destination={};}
            resume(){this.state='running';return Promise.resolve();}
            createGain(){return {connect(){},gain:{setValueAtTime(){},exponentialRampToValueAtTime(){}}};}
            createOscillator(){if(window.holdPhaseMedia)throw Error("Fixture uses the fallback");return {frequency:{},connect(){},
              start(){phaseTones.push(this.frequency.value);},stop(){queueMicrotask(()=>this.onended?.());}};}
          };
          window.Audio=class extends EventTarget{
            play(){if(window.holdPhaseMedia){phaseMedia.plays++;return new Promise(done=>window.releasePhaseMedia=done);}
              return Promise.reject(Error('No alternate audio expected'));}
            pause(){phaseMedia.pauses++;}
          };""")
    page=await ctx.new_page()
    page.set_default_timeout(8000)
    if peer_step:await page.clock.install()
    await page.goto(BASE+"/#train")
    await page.wait_for_function("()=>!!window.__rw?.state.S")
    await page.evaluate("""async ({anotherTimer,warmup,privateSteps,afterWork,peerStep})=>{
      const s=window.__rw.state.S, now=Date.now();
      Object.assign(s.settings,{aiConsent:false,guideAutoStart:false,guideSpoken:true,guideEffort:false,
        guideConfirmationMic:true,guidedWarmupOffer:false,deviceVoiceFallback:true,deviceRoutineReadback:true});
      if(peerStep)s.settings.sound=peerStep!=="local-off";
      await RWDB.put('kv','state',s);
      const workout={id:'authored-phase-shortcut',name:'Phase fixture',start:now-120000,
        swaps:[],equipmentToday:{version:1,available:['bk','rw']},phaseRoutines:{version:1,cooldown:[{id:'spin-bike-steady',minutes:2},{id:'rowing-machine-steady',minutes:3}]},
        exercises:[{uid:'bike',exId:'spin-bike-intervals',kind:'cardio',name:'Spin bike',
          target:{sets:1,reps:'30 s hard',rest:60},sets:[{id:'logged',t:'n',done:!warmup||afterWork,...(warmup&&!afterWork?{}:{at:now-1000,min:'1.5'})}]}]};
      if(warmup){
        workout.phaseRoutines.warmup=workout.phaseRoutines.cooldown;
        workout.phaseRoutines.cooldown=[{id:'rowing-machine-steady',minutes:4},{id:'spin-bike-steady',minutes:3}];
      }
      if(privateSteps){
        delete workout.phaseRoutines.warmup;
        workout.authoredWarmup={version:1,steps:[
          {kind:'warmup',name:'My private drill',note:'local only marker pangolin',duration:'2 min'},
          {kind:'warmup',name:'Private mobility',note:'quiet-only heron',duration:'3 min'}]};
      }
      if(anotherTimer)workout.phaseTimer=RWWorkoutPhases.timerChange(workout,{phase:'cooldown',action:'start',minutes:5},now);
      await RWDB.put('kv','active',workout);
    }""",{"anotherTimer":another_timer,"warmup":warmup,"privateSteps":private_steps,"afterWork":after_work,"peerStep":peer_step})
    await page.reload()
    await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
    await page.get_by_label("Speak workout cues",exact=True).check()
    await page.locator("#guideConfirmationMic").check()
    await page.get_by_role("button",name="Start guided workout",exact=True).click()
    read=lambda:page.evaluate("()=>Promise.all([RWDB.get('kv','active'),RWDB.all('sessions')])")
    listen_ids=lambda:page.evaluate("()=>stepBridge.filter(m=>m.type==='guidedListen').map(m=>m.id)")
    async def result(id,text):
        await page.evaluate("""([id,text])=>dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text}}))""",[id,text])
    async def wake(n,text,*,deferred=False):
        await page.evaluate("()=>dispatchEvent(new Event('rw-guided-wake'))")
        if deferred:
            # After reload, this one event first verifies the persisted Guided
            # workout in IndexedDB. Wait for its capture, never resend the wake.
            await page.wait_for_function("n=>stepBridge.filter(m=>m.type==='guidedListen').length>=n",arg=n)
        ids=await listen_ids()
        assert len(ids)==n,ids
        if n>1:
            await result(ids[-2],"next step")
        await result(ids[-1],text)
        return ids[-1]
    before=await read()
    phase_name="Warm-up" if warmup else "Cool-down"
    await wake(1,f"guide me through {phase_name.lower()} steps")
    dialog=page.get_by_role("dialog",name=f"{phase_name} steps")
    if after_work:
        await expect(page.locator("#guidedStatus")).to_contain_text("This phase isn’t available right now.")
        await expect(dialog).to_have_count(0)
        assert len(await listen_ids())==1 and await read()==before and not blocked
        await ctx.close()
        return
    if private_steps:
        await expect(dialog).to_contain_text("local only marker pangolin")
        await expect(dialog).to_contain_text("The written instructions stay on screen")
        await page.wait_for_function("()=>stepVoice.some(x=>x.includes('Details stay on screen'))")
        assert len(await listen_ids())==1 and await read()==before
        await wake(2,"start steps")
        await expect(dialog.get_by_role("status")).to_contain_text("Step 1 of 2")
        await page.wait_for_function("()=>stepVoice.some(x=>x.includes('Step 1 of 2 is shown'))")
        if private_steps=="focused-previous":
            async def command(number,words):
                await dialog.get_by_role("button",name="Speak a guide command",exact=True).click()
                ids=await listen_ids()
                assert len(ids)==number
                await result(ids[-1],words)
            await command(3,"Next step")
            await expect(dialog.get_by_role("status")).to_contain_text("Step 2 of 2")
            await page.wait_for_function("()=>stepVoice.some(x=>x.includes('Step 2 of 2 is shown'))")
            await page.evaluate("()=>{stepVoice.length=0;}")
            await command(4,"Previous step")
            await expect(dialog.get_by_role("status")).to_contain_text("Step 1 of 2")
            await page.wait_for_function("()=>stepVoice.some(x=>x.includes('Step 1 of 2 is shown'))")
            assert not await page.evaluate("()=>stepVoice.some(x=>/pangolin|heron|My private drill|Private mobility/i.test(x))")
            await command(5,"Start step timer")
            await expect(page.locator("#guidedStatus")).to_contain_text("Nothing was recorded.")
            await expect(dialog.get_by_role("timer",name="Step time left")).to_have_count(0)
            assert await read()==before and not blocked
            await ctx.close()
            print("PASS focused private Previous step speaks only the ordinal; no timer or write")
            return
        if private_steps=="hidden":
            await page.evaluate("()=>dispatchEvent(new CustomEvent('rw-guided-wake',{detail:null}))")
            ids=await listen_ids()
            assert len(ids)==3
            await page.evaluate("""()=>{Object.defineProperty(document,'hidden',{value:true,configurable:true});
              document.dispatchEvent(new Event('visibilitychange'));}""")
            await result(ids[-1],"next step")
            await expect(dialog.get_by_role("status")).to_contain_text("Step 1 of 2")
        elif private_steps=="stale":
            await page.evaluate("()=>dispatchEvent(new CustomEvent('rw-guided-wake',{detail:null}))")
            ids=await listen_ids()
            assert len(ids)==3
            # Move away and back while holding the previous cursor lease.
            await dialog.get_by_role("button",name="Next step",exact=True).click()
            await dialog.get_by_role("button",name="Previous step",exact=True).click()
            await result(ids[-1],"next step")
            await expect(dialog.get_by_role("status")).to_contain_text("Step 1 of 2")
        else:
            async def wake_and_hear(n,text,cue):
                # Repeat and rejected timer commands don't change the cursor.
                # A visible matching status from an earlier turn cannot prove
                # the new exact saved-workout read or cue has finished.
                before_end=await page.evaluate("()=>stepVoiceEnded.length")
                await wake(n,text)
                await page.wait_for_function(
                    "([start,cue])=>stepVoiceEnded.slice(start).some(x=>x.includes(cue))",
                    arg=[before_end,cue])
            await wake_and_hear(3,"next step and log warm-up","No warm-up step changed")
            await expect(dialog.get_by_role("status")).to_contain_text("Step 1 of 2")
            await wake_and_hear(4,"start the step timer","No warm-up step changed")
            await expect(dialog.get_by_role("status")).to_contain_text("Step 1 of 2")
            await expect(dialog.get_by_role("timer",name="Step time left")).to_have_count(0)
            await wake_and_hear(5,"next step","Step 2 of 2 is shown")
            await expect(dialog.get_by_role("status")).to_contain_text("Step 2 of 2")
            await wake_and_hear(6,"repeat this step","Step 2 of 2 is shown")
            await expect(dialog.get_by_role("status")).to_contain_text("Step 2 of 2")
            await wake_and_hear(7,"finish guide","End of the guide")
            await expect(dialog.get_by_role("status")).to_contain_text("End of warm-up guide")
            await wake(8,"close the guide")
            await expect(dialog).to_have_count(0)
        assert len(await listen_ids())==(3 if private_steps in ("hidden","stale") else 8)
        assert await read()==before
        assert await page.evaluate("()=>stepVoice.every(x=>!/(pangolin|private drill|private mobility|heron)/i.test(x))")
        assert not blocked,blocked
        await ctx.close()
        print("PASS private written warm-up Shortcut:",private_steps)
        return
    await expect(dialog).to_contain_text("2 min on the stationary bike")
    await expect(dialog).to_contain_text("3 min on the rowing machine")
    if another_timer:
        assert before[0]["phaseTimer"]
        await page.evaluate("()=>dispatchEvent(new Event('rw-guided-wake'))")
        assert len(await listen_ids())==1
        assert await read()==before and not blocked,blocked
        await ctx.close()
        return
    if warmup:
        await expect(dialog.get_by_text("4 min on the rowing machine",exact=False)).to_have_count(0)
    await page.wait_for_function("()=>stepVoice.some(x=>x.includes('Guided Shortcut')&&x.includes('say start, followed by the word steps'))",timeout=2500)
    assert len(await listen_ids())==1 and await read()==before
    await wake(2,"start steps")
    await expect(dialog).to_contain_text("Use your Guided Shortcut")
    await expect(dialog.get_by_role("status")).to_contain_text("Step 1 of 3")
    if cooldown_bookmark:
        await wake(3,"next step")
        await expect(dialog.get_by_role("status")).to_contain_text("Step 2 of 3")
        await expect(dialog.get_by_role("status")).to_contain_text("rowing machine")
        await wake(4,"start the step timer")
        await expect(dialog.get_by_role("timer",name="Step time left")).to_have_text("3:00")
        assert await read()==before
        bookmark=await page.evaluate("()=>JSON.parse(sessionStorage.getItem('beyondrep.cooldown-step.v1'))")
        assert set(bookmark)=={'version','id','start','phase','fingerprint','index','at'}
        assert bookmark['phase']=='cooldown' and bookmark['id']==before[0]['id'] and bookmark['index']==1
        warmup_pointer={**bookmark,'phase':'warmup'}
        await page.evaluate("v=>sessionStorage.setItem('beyondrep.warmup-step.v1',JSON.stringify(v))",warmup_pointer)
        if cooldown_bookmark=="close":
            await dialog.get_by_role("button",name="Close guide",exact=True).click()
            assert not await page.evaluate("()=>sessionStorage.getItem('beyondrep.cooldown-step.v1')")
        elif cooldown_bookmark=="changed":
            await page.evaluate("""async()=>{const w=await RWDB.get('kv','active');
              w.phaseRoutines.cooldown.reverse();await RWDB.put('kv','active',w);}""")
            before=await read()
        elif cooldown_bookmark=="expired":
            await page.evaluate("""()=>{const key='beyondrep.cooldown-step.v1',x=JSON.parse(sessionStorage.getItem(key));
              x.at=Date.now()-31*60000;sessionStorage.setItem(key,JSON.stringify(x));}""")
        await page.reload()
        await expect(page.get_by_role("button",name="Resume Guided Coach",exact=True)).to_be_visible()
        assert not await listen_ids() and not await page.evaluate("()=>stepVoice.length")
        await wake(1,"guide me through cool-down steps",deferred=True)
        if cooldown_bookmark=="resume":
            await expect(dialog.get_by_role("status")).to_contain_text("Step 2 of 3")
            await expect(dialog.get_by_role("status")).to_contain_text("rowing machine")
            await expect(dialog.get_by_role("button",name="Start step timer",exact=True)).to_be_visible()
            await expect(dialog.get_by_role("timer",name="Step time left")).to_have_text("")
        else:
            await expect(dialog.get_by_role("button",name="Start steps",exact=True)).to_be_visible()
            assert not await page.evaluate("()=>sessionStorage.getItem('beyondrep.cooldown-step.v1')")
        assert await page.evaluate("()=>JSON.parse(sessionStorage.getItem('beyondrep.warmup-step.v1'))")==warmup_pointer
        assert len(await listen_ids())==1 and await read()==before and not blocked
        await ctx.close()
        print(f"PASS authored cool-down same-tab bookmark: {cooldown_bookmark}")
        return
    if stale_guide_edit:
        async def request_step_capture():
            if focused:
                await dialog.get_by_role("button",name="Speak a guide command",exact=True).click()
            else:
                await page.evaluate("()=>dispatchEvent(new Event('rw-guided-wake'))")
        await request_step_capture()
        ids=await listen_ids()
        assert len(ids)==3
        clock=dialog.get_by_role("timer",name="Step time left")
        start=dialog.get_by_role("button",name="Start step timer",exact=True)
        if stale_guide_edit=="timer-canceled":
            await start.click()
            cancel=dialog.get_by_role("button",name="Cancel step timer",exact=True)
            await expect(cancel).to_be_visible()
            await cancel.click()
        else:
            await dialog.get_by_role("button",name="Next step",exact=True).click()
            await dialog.get_by_role("button",name="Previous step",exact=True).click()
        await expect(dialog.get_by_role("status").first).to_contain_text("Step 1 of")
        await expect(clock).to_have_text("")
        await page.evaluate("""()=>{
          const read=RWDB.get;
          window.staleStepReads=0;
          window.restoreStepGet=()=>{RWDB.get=read;};
          RWDB.get=(store,key)=>{
            if(store==='kv'&&key==='active')window.staleStepReads++;
            return read(store,key);
          };
        }""")
        await result(ids[-1],"start the step timer")
        assert await page.evaluate("()=>staleStepReads")==0, "The expired capture must not enter the step action"
        await page.evaluate("()=>restoreStepGet()")
        await expect(start).to_be_visible()
        await expect(clock).to_have_text("")
        assert await read()==before
        await request_step_capture()
        ids=await listen_ids()
        assert len(ids)==4
        await result(ids[-1],"Okay Coach, please start step timer." if focused else "start the step timer")
        await expect(clock).to_have_text("2:00")
        assert await read()==before and not blocked
        await ctx.close()
        print(f"PASS authored phase guide rejects stale {'focused speech' if focused else 'Shortcut'} after {stale_guide_edit}; fresh timer works")
        return
    if peer_step:
        await page.evaluate("""()=>{const start=RWWorkoutPhases.startPhaseStepTimer;
          RWWorkoutPhases.startPhaseStepTimer=(...args)=>{
            const timer=start(...args);window.fixtureStepDeadline=timer?.deadline;return timer;
          };}""")
    start_id=await wake(3,"start the step timer")
    await result(start_id,"start the step timer")
    clock=dialog.get_by_role("timer",name="Step time left")
    await expect(clock).to_have_text("2:00")
    await result(start_id,"cancel the step timer")
    await expect(dialog.get_by_role("button",name="Pause step timer")).to_be_visible()
    assert await read()==before
    if peer_step:
        changed=None
        if peer_step not in ("control","local-off"):
            other=await ctx.new_page()
            await other.goto(BASE+("/#profile" if peer_step=="restrictions" else "/#settings/coach"))
            await page.bring_to_front()
            await page.evaluate("""()=>{window.stepHidden=0;window.peerPhaseObserver=new BroadcastChannel('beyondrep-data');
              peerPhaseObserver.onmessage=e=>{if(e.data?.store==='kv')window.peerPhaseSeen=true;};}""")
            if peer_step in ("held","unknown"):
                # Keep the owner's clock frozen while the real peer Settings
                # UI and IndexedDB callbacks run; then cross only the timer boundary.
                from datetime import datetime,timezone
                near=await page.evaluate("()=>fixtureStepDeadline-500")
                await page.clock.pause_at(datetime.fromtimestamp(near/1000,timezone.utc))
                await page.evaluate("""()=>{const read=RWDB.readPhaseGuideOwner;
                  RWDB.readPhaseGuideOwner=(...args)=>new Promise(resolve=>{
                    window.releasePhasePeer=()=>read(...args).then(resolve);
                  });}""")
            if peer_step=="media":
                await page.evaluate("()=>holdPhaseMedia=true")
                await page.clock.fast_forward(121000)
                await page.wait_for_function("()=>phaseMedia.plays===1")
            if peer_step=="active":
                await other.evaluate("""async()=>{const w=await RWDB.get('kv','active');
                  w.phaseRoutines.cooldown.reverse();await RWDB.put('kv','active',w);}""")
                changed=await read()
            elif peer_step=="restrictions":
                await other.locator('#fitnessProfile input[name="limits"][value="knee"]').check()
                await other.get_by_role("button",name="Save fitness profile").click()
                await other.wait_for_function("async()=> (await RWDB.get('kv','state'))?.profile?.limits?.includes('knee')")
            elif peer_step=="off":
                await other.goto(BASE+"/#settings/all")
                await other.get_by_label("Timer chimes",exact=True).uncheck()
                await other.wait_for_function("async()=> (await RWDB.get('kv','state'))?.settings?.sound===false")
            else:
                await other.locator("#coachIntensitySetting").select_option("low")
                await other.wait_for_function("async()=> (await RWDB.get('kv','state'))?.settings?.coachIntensity==='low'")
            await page.wait_for_function("()=>window.peerPhaseSeen===true",polling=20)
            assert await page.evaluate("()=>stepHidden===0&&!document.hidden")
            if peer_step=="media":
                await page.wait_for_function("()=>phaseMedia.pauses===1")
                await page.evaluate("()=>releasePhaseMedia()")
            if peer_step in ("held","unknown"):
                await page.wait_for_function("()=>typeof window.releasePhasePeer==='function'",polling=20)
                await dialog.get_by_role("button",name="Pause step timer",exact=True).click(force=True)
                await expect(dialog.get_by_role("button",name="Pause step timer",exact=True)).to_be_visible()
                if peer_step=="held":
                    await page.clock.fast_forward(650)
                    assert await page.evaluate("()=>phaseTones")==[]
                    await page.evaluate("()=>releasePhasePeer()")
                else:await page.clock.fast_forward(900)
        if peer_step not in ("held","unknown"):await page.clock.fast_forward(121000)
        if peer_step in ("active","restrictions","unknown"):
            await expect(dialog).to_contain_text("Couldn’t verify" if peer_step=="unknown" else "The workout or its guidance changed")
            assert await page.evaluate("()=>phaseTones")==[]
        else:
            await expect(dialog).to_contain_text("Step time is up")
            if peer_step=="media":
                await expect(dialog).to_contain_text("BeyondRep couldn’t start the chime")
                assert await page.evaluate("()=>phaseMedia.plays===1&&phaseMedia.pauses===1&&phaseTones.length===0")
            elif peer_step=="local-off":
                await expect(dialog).to_contain_text("Timer chimes are off in Settings")
                await expect(dialog).not_to_contain_text("another window")
                assert await page.evaluate("()=>phaseTones")==[]
            elif peer_step=="off":
                await expect(dialog).to_contain_text("Timer chimes were turned off in another window")
                assert await page.evaluate("()=>phaseTones")==[]
            else:
                await expect(dialog).to_contain_text("BeyondRep started the in-app chime")
                assert await page.evaluate("()=>phaseTones")==[660]
        assert await read()==(changed or before) and not blocked
        await ctx.close()
        print(f"PASS exact authored step peer verification: {peer_step}")
        return
    await wake(4,"pause the step timer")
    await expect(dialog.get_by_role("button",name="Resume step timer")).to_be_visible()
    await wake(5,"resume the step timer")
    await expect(dialog.get_by_role("button",name="Pause step timer")).to_be_visible()
    await wake(6,"cancel the step timer")
    await expect(dialog.get_by_role("button",name="Start step timer")).to_be_visible()
    await expect(clock).to_have_text("")
    await wake(7,"finish my workout")
    await page.wait_for_function("name=>stepVoice.some(x=>x.includes('No '+name+' step changed'))",arg=phase_name.lower())
    await expect(dialog.get_by_role("status")).to_contain_text("Step 1 of 3")
    await wake(8,"next step")
    await expect(dialog.get_by_role("status")).to_contain_text("Step 2 of 3")
    await page.wait_for_function("()=>stepVoice.some(x=>x.includes('Step 2 of 3')&&x.includes('rowing machine'))")
    await wake(9,"next step")
    await expect(dialog.get_by_role("status")).to_contain_text("Step 3 of 3")
    last=await wake(10,"finish guide")
    await result(last,"close the guide")
    await expect(dialog.get_by_role("status")).to_contain_text(f"End of {phase_name.lower()} guide")
    await wake(11,"close the guide")
    await expect(dialog).to_have_count(0)
    assert await read()==before and len(await listen_ids())==11 and not blocked,blocked
    await ctx.close()


async def natural_interval_offers_optional_cooldown(browser, mode):
    """The final timed interval hands off even when effort and BPM questions are off."""
    effort=mode.startswith("feedback")
    ctx=await browser.new_context(viewport={"width":390,"height":844},is_mobile=True,has_touch=True,
                                  service_workers="block",timezone_id="UTC")
    await ctx.add_init_script(UNFOLD)
    forbidden=[]
    async def local_only(route):
        url=route.request.url
        if not url.startswith(BASE+"/") or route.request.method!="GET":
            forbidden.append((route.request.method,url))
            return await route.abort()
        if url.endswith("/api/health"):
            return await route.fulfill(json={"ok":True,"ai":False,"passcode":False})
        await route.continue_()
    await ctx.route("**/*",local_only)
    await ctx.add_init_script("""window.intervalHandoffBridge=[];window.RW_NATIVE={guidedCoach:true,platform:'ios'};
      window.ReactNativeWebView={postMessage:raw=>intervalHandoffBridge.push(JSON.parse(raw))};""")
    page=await ctx.new_page()
    page.set_default_timeout(8000)
    errors=[]
    page.on("pageerror",lambda error:errors.append(str(error)))
    await page.clock.install()
    await page.goto(BASE+"/#train")
    await page.wait_for_function("()=>!!window.__rw?.state.S")
    await page.evaluate("""async mode=>{
      const s=(await RWDB.get('kv','state'))??window.__rw.state.S;
      Object.assign(s.settings,{aiConsent:false,liveVoiceConsent:false,guideAutoStart:false,guideSpoken:false,
        guideEffort:mode.startsWith('feedback'),guideHeartRate:false,guideConfirmationMic:false,guideCardio:true,guidedWarmupOffer:false,
        intervalCountdown:false,sound:false});
      await RWDB.put('kv','state',s);
      const exercises=[{uid:'bike',exId:'spin-bike-intervals',kind:'cardio',name:'Spin bike',target:{sets:1,reps:'30 s hard',rest:60},
        sets:[{id:'only-round',t:'n',done:false,min:'',dist:''}]}];
      if(mode==='remaining')exercises.push({uid:'bench',exId:'barbell-bench-press',kind:'strength',name:'Barbell bench press',
        target:{sets:1,reps:'8',rest:90},sets:[{id:'bench-1',t:'n',done:false,r:'',w:'',u:'lb'}]});
      await RWDB.put('kv','active',{id:'natural-interval-to-cooldown',name:'Natural interval handoff',start:Date.now()-120000,
        phaseTargets:{version:1,cooldown:4},swaps:[],exercises});
    }""",mode)
    await page.reload()
    await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
    await page.get_by_label("Speak workout cues",exact=True).uncheck()
    await page.get_by_label("Ask how each completed exercise felt",exact=True).set_checked(effort)
    await page.get_by_label("Ask for my heart rate during cardio",exact=True).uncheck()
    await page.get_by_role("button",name="Start guided workout",exact=True).click()
    await page.locator("#ex-bike").get_by_role("button",name="Start intervals",exact=True).click()
    # The manual start is an asynchronous IndexedDB compare-and-put; wait for
    # both the exact persisted and mounted clock before advancing test time.
    await page.wait_for_function("""async()=>{
      const live=window.__rw.state.ACTIVE?.interval, saved=(await RWDB.get('kv','active'))?.interval;
      return !!live&&live.phase==='work'&&JSON.stringify(live)===JSON.stringify(saved);
    }""")
    status=page.locator("#guidedStatus")
    await expect(status).to_contain_text("Spin bike")
    if mode=="panel":
        await page.get_by_role("button",name="Talk to Coach",exact=True).first.click()
        await expect(page.get_by_role("dialog")).to_be_visible()
    remaining=lambda:page.evaluate("()=>window.__rw.state.ACTIVE.interval.end-Date.now()")
    await page.clock.fast_forward((await remaining())+500)
    await page.wait_for_function("()=>window.__rw.state.ACTIVE.interval?.phase==='recovery'")
    await page.clock.fast_forward((await remaining())+500)
    await expect(page.locator("#cardioCompletion")).to_contain_text("Cardio intervals complete and logged.")
    if mode=="cooldown":
        await expect(status).to_contain_text("planned cool-down")
        await expect(status).to_contain_text("4 minutes")
    elif mode=="panel":
        panel=page.get_by_role("dialog")
        await expect(panel.locator("#liveCoachStatus")).to_contain_text("planned cool-down")
        await panel.get_by_role("button",name="Close",exact=True).click()
        await expect(status).to_contain_text("planned cool-down")
    elif effort:
        await expect(status).to_contain_text("How did that exercise feel overall?")
        await expect(status).not_to_contain_text("planned cool-down")
        await page.get_by_role("button",name="Type check-in",exact=True).click()
        await page.locator("#guideInput").fill("Skip" if mode=="feedback-skip" else "This exercise felt about right.")
        await page.locator("#guideForm button").click()
        await expect(status).to_contain_text("Feedback skipped." if mode=="feedback-skip" else "I saved how that felt for Spin bike.")
        await expect(status).to_contain_text("planned cool-down")
    else:
        await expect(status).not_to_contain_text("planned cool-down")
        await expect(status).to_contain_text("Next up, Barbell bench press, set 1.")
    final=await page.evaluate("()=>RWDB.get('kv','active')")
    assert not final.get("interval") and not final.get("phaseTimer") and not final.get("prePost")
    only,=final["exercises"][0]["sets"]
    assert only["id"]=="only-round" and only["done"] and only["interval"]=={"work":30,"recovery":60}
    assert not only.get("hr") and not only.get("feedback")
    if mode=="feedback":
        assert final["exercises"][0]["feedback"]["effort"]=="right"
    else:
        assert not final["exercises"][0].get("feedback")
    if mode=="remaining":
        assert final["exercises"][1]["sets"][0]["done"] is False
    assert not await page.evaluate("()=>intervalHandoffBridge.some(m=>m.type==='guidedListen')")
    assert not forbidden and not errors,(forbidden,errors)
    await ctx.close()
    print(f"PASS natural Guided interval handoff: {mode}; no unsolicited mic, clock or phase write.")

async def steady_start_shortcut(browser, *, natural=False, direct_stop=False, handoff=False):
    ctx=await browser.new_context(viewport={"width":390,"height":844},service_workers="block")
    await ctx.add_init_script(UNFOLD)
    blocked=[]
    async def local_only(route):
        req=route.request
        if req.method!="GET" or not req.url.startswith(BASE+"/"):
            blocked.append(req.url)
            return await route.abort()
        if req.url.split("?")[0].endswith("/api/health"):
            return await route.fulfill(json={"ok":True,"ai":False})
        return await route.continue_()
    await ctx.route("**/*",local_only)
    await ctx.add_init_script("""window.journeyBridge=[];window.journeySpeech=[];window.journeySpeechVoices=[];
      window.RW_NATIVE={guidedCoach:true,platform:'ios'};
      window.ReactNativeWebView={postMessage:raw=>journeyBridge.push(JSON.parse(raw))};
      window.SpeechSynthesisUtterance=class{constructor(text){this.text=text}};
      Object.defineProperty(window,'speechSynthesis',{value:{
        getVoices(){return [{name:'Fixture installed',lang:'en-US',localService:true}]},
        cancel(){},speak(u){journeySpeech.push(u.text);journeySpeechVoices.push([u.text,u.voice?.name]);queueMicrotask(()=>u.onend?.());}
      }});""")
    page=await ctx.new_page()
    errors=[]
    page.on("pageerror",lambda error:errors.append(str(error)))
    await page.clock.install()
    await page.goto(BASE+"/#train")
    await page.wait_for_function("()=>!!window.__rw?.state.S")
    await page.evaluate("""async mode=>{
      const s=window.__rw.state.S;
      Object.assign(s.settings,{aiConsent:false,guideQuiet:false,guideAutoStart:false,guideEffort:!!mode,
        guideSpoken:true,guidedWarmupOffer:false,guideHeartRate:!!mode,guideCardio:false,intervalCountdown:false,deviceRoutineReadback:true,deviceVoiceFallback:true,guideConfirmationMic:true,
        coachMicMuted:false,automaticWorkoutReviews:false});
      await RWDB.put('kv','state',s);
      await RWDB.put('kv','active',{id:'planned-steady',name:'Steady workout',start:Date.now()-60000,swaps:[],
        prePost:{version:1,warmup:{status:'skipped',category:'general',at:Date.now()-20000}},
        exercises:[{uid:'bike',exId:'spin-bike-steady',name:'Private stationary bike',kind:'cardio',
          target:{sets:1,reps:'7 min',rest:0},sets:[{id:'steady',t:'n',done:false}]},
          ...(mode?[{uid:'next-lift',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',
            target:{sets:1,reps:'8',rest:30},sets:[{id:'next',t:'n',r:'',w:'',done:false}]}]:[])]});
    }""",handoff)
    await page.reload()
    await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
    await page.locator("#guideSpoken").check()
    await page.locator("#guideEffort").set_checked(bool(handoff))
    await page.locator("#guideEachSetFeedback").set_checked(bool(handoff))
    await page.get_by_label("Ask for my heart rate during cardio",exact=True).set_checked(bool(handoff))
    await page.locator("#guideConfirmationMic").check()
    await page.locator("#guideStart").click()
    status=page.locator("#guidedStatus")
    phase=page.locator("#view:has([data-phase-card])")
    active=lambda:page.evaluate("()=>RWDB.get('kv','active')")
    ids=lambda:page.evaluate("()=>journeyBridge.filter(x=>x.type==='guidedListen').map(x=>x.id)")
    async def reply(ident,text):
        await page.evaluate("""([id,text])=>dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text}}))""",[ident,text])
    async def await_listen(count):
        await page.wait_for_function("n=>journeyBridge.filter(x=>x.type==='guidedListen').length===n",arg=count,timeout=2500)
        return (await ids())[-1]
    async def command(text):
        count=len(await ids())
        await page.evaluate("()=>dispatchEvent(new CustomEvent('rw-guided-wake'))")
        ident=await await_listen(count+1)
        await reply(ident,text)
        return ident
    if handoff=="music":
        import io, wave
        wav=io.BytesIO()
        with wave.open(wav,"wb") as tone:
            tone.setparams((1,2,8000,0,"NONE","not compressed"))
            tone.writeframes(b"\0\0"*8000*30)
        await page.get_by_role("button",name="Workout music",exact=True).click()
        music=page.get_by_role("dialog",name="Workout music")
        await music.locator("#rwAudioFile").set_input_files(
            {"name":"Steady fixture.wav","mimeType":"audio/wav","buffer":wav.getvalue()})
        await music.get_by_role("button",name="Play",exact=True).click()
        await expect(music.get_by_role("status")).to_have_text("Playing: Steady fixture.wav")
        await music.get_by_role("button",name="Done",exact=True).click()
    initial=await active()
    await command("start the planned steady cardio")
    await expect(status).to_contain_text("Private stationary bike",timeout=2500)
    await page.wait_for_function("()=>journeySpeech.some(t=>t.includes('420 seconds')&&t.includes('steady cardio start'))",timeout=2500)
    assert len(await ids())==1 and await active()==initial
    assert not await page.evaluate("()=>journeySpeech.some(t=>t.includes('Private stationary bike'))")
    await command("yes")
    await expect(status).to_contain_text("No steady cardio timer started",timeout=2500)
    assert await active()==initial
    await page.clock.fast_forward(2100)
    await command("start the planned steady cardio")
    await page.wait_for_function("()=>journeySpeech.filter(t=>t.includes('steady cardio start')).length===2",timeout=2500)
    await page.clock.fast_forward(31000)
    await command("confirm this steady cardio start")
    assert await active()==initial
    stale=await command("start the planned steady cardio")
    await page.wait_for_function("()=>journeySpeech.filter(t=>t.includes('steady cardio start')).length===3",timeout=2500)
    await reply(stale,"confirm this steady cardio start")
    assert await active()==initial
    await command("confirm this steady cardio start")
    await expect(status).to_contain_text("Started steady cardio",timeout=2500)
    latest=await active()
    timer=latest["interval"]
    assert timer["steady"] is True and timer["sets"]==["steady"] and timer["work"]==420 and timer["recovery"]==0
    assert latest["exercises"]==initial["exercises"] and not await page.evaluate("()=>RWDB.all('sessions')")
    assert len(await ids())==6 and not blocked and not errors,(blocked,errors)
    await page.clock.fast_forward(2100)
    await command("start the planned steady cardio")
    await expect(status).to_contain_text("No steady cardio timer started",timeout=2500)
    assert await active()==latest and len(await ids())==7
    if handoff:
        await page.clock.fast_forward(await page.evaluate("()=>window.__rw.state.ACTIVE.interval.end-Date.now()+250"))
        await expect(page.locator("#cardioCompletion")).to_contain_text("Cardio complete and logged",timeout=2500)
        bpm=await await_listen(8)
        await expect(status).to_contain_text("Listening for your BPM")
        await reply(stale,"My heart rate was 199 BPM")
        assert not (await active())["exercises"][0]["sets"][0].get("hr")
        await reply(bpm,"My heart rate was 141 BPM")
        effort=await await_listen(9)
        await expect(status).to_contain_text("Listening for your feedback")
        if handoff=="stale":
            await page.evaluate("()=>{location.hash='#today';}")
            await expect(page.locator("#guidedStatus")).to_have_count(0)
            await page.evaluate("()=>{location.hash='#train';}")
            await expect(status).to_be_visible()
        if handoff=="no-routine":
            await page.evaluate("()=>{window.__rw.state.S.settings.deviceRoutineReadback=false;}")
        if handoff=="no-installed-voice":
            await page.evaluate("()=>{window.speechSynthesis.getVoices=()=>[{name:'Network fixture',lang:'en-US',localService:false}];}")
        await page.clock.run_for(1250)
        await reply(effort,"skip" if handoff=="skip" else "This exercise felt about right")
        if handoff!="stale":
            await expect(status).to_contain_text("Next up, Barbell bench press",timeout=2500)
        workout=await active()
        row=workout["exercises"][0]["sets"][0]
        assert row["id"]=="steady" and row["min"]=="7.00" and row["hr"]=="141" and row["done"]
        if handoff in ("saved","no-routine","no-installed-voice","music"):
            assert workout["exercises"][0]["feedback"]["effort"]=="right"
        else:
            assert not workout["exercises"][0].get("feedback")
        spoken="Your next exercise is ready."
        audio=await page.evaluate("prefix=>journeySpeech.filter(line=>line.includes(prefix))",spoken)
        assert audio==([spoken] if handoff in ("saved","skip") else []),(handoff,audio)
        assert not await page.evaluate("""()=>journeySpeech.some(t=>t.includes('141')||
            t.includes('Private stationary bike')||t.includes('Barbell bench press'))""")
        assert workout["exercises"][1]==initial["exercises"][1] and not workout.get("interval")
        assert len(await ids())==9
        if handoff=="music":
            await page.get_by_role("button",name="Workout music",exact=True).click()
            await expect(page.get_by_role("dialog",name="Workout music").get_by_role("status")).to_have_text("Playing: Steady fixture.wav")
    elif direct_stop:
        # No reload between the two actions: the in-memory workout must match
        # the original persisted snapshot even when restEnd was absent at start.
        await page.clock.fast_forward(12000)
        old=await command("stop the current cardio timer")
        await expect(status).to_contain_text(re.compile(r"Stop the cardio timer for|Listening for confirm or cancel"),timeout=2500)
        await page.clock.run_for(250)
        fresh=await await_listen(9)
        assert await active()==latest
        await reply(old,"confirm this cardio stop")
        assert await active()==latest
        await reply(fresh,"confirm this cardio stop")
        await expect(status).to_contain_text("Cardio stopped and logged",timeout=2500)
        stopped=await active()
        row=stopped["exercises"][0]["sets"][0]
        seconds=int(timer["work"]+(row["at"]-timer["end"])/1000)
        assert 10<=seconds<=30 and row["id"]=="steady" and row["done"] and row["min"]==f"{seconds/60:.2f}"
        assert not any(key in row for key in ("hr","dist")) and "interval" not in stopped
        assert stopped["exercises"][0]["feedback"]["stoppedEarly"] is True
        assert len(stopped["exercises"][0]["sets"])==1 and not await page.evaluate("()=>RWDB.all('sessions')")
    else:
        await page.evaluate("""async()=>{
          const workout=window.__rw.state.ACTIVE;
          Object.assign(workout.exercises[0].sets[0],{hr:'133',dist:'0.28 mi'});
          await RWDB.put('kv','active',workout);
        }""")
        latest=await active()
        await page.clock.fast_forward(20000)
        await command("pause the steady cardio timer")
        await expect(status).to_contain_text("Pause steady cardio",timeout=2500)
        assert len(await ids())==8 and await active()==latest
        await command("yes")
        await expect(status).to_contain_text("Steady cardio timer unchanged",timeout=2500)
        assert await active()==latest
        await page.clock.fast_forward(2100)
        await command("pause the steady cardio timer")
        await expect(status).to_contain_text("Pause steady cardio",timeout=2500)
        if natural:
            await page.clock.fast_forward(31000)
            await command("confirm this steady cardio pause")
            assert await active()==latest
            await command("pause the steady cardio timer")
            await expect(status).to_contain_text("Pause steady cardio",timeout=2500)
        await command("confirm this steady cardio pause")
        await expect(status).to_contain_text("Steady cardio paused",timeout=2500)
        frozen=await active()
        remaining=frozen["interval"]["steadyPausedMs"]
        assert frozen["interval"]["end"]==0 and (340000 if natural else 380000) < remaining < 410000
        assert frozen["exercises"]==latest["exercises"]
        await page.clock.fast_forward(500000)
        await page.reload()
        await expect(page.locator("#intervalTimer")).to_contain_text("Paused")
        assert await active()==frozen and not await ids()
        await command("resume the steady cardio timer")
        await expect(status).to_contain_text("Resume steady cardio",timeout=2500)
        assert await active()==frozen and len(await ids())==1
        await command("confirm this steady cardio resume")
        await expect(status).to_contain_text("Steady cardio resumed",timeout=2500)
        resumed=await active()
        assert resumed["interval"]["end"]>latest["interval"]["end"]
        assert "steadyPausedMs" not in resumed["interval"] and resumed["exercises"]==frozen["exercises"]
        if natural:
            # The same transition is available without a working microphone.
            await page.evaluate("()=>{window.__rw.state.S.settings.coachMicMuted=true;}")
            native_count=len(await ids())
            await page.get_by_role("button",name="Pause steady cardio",exact=True).click()
            await expect(page.locator("#intervalTimer")).to_contain_text("Paused")
            await page.get_by_role("button",name="Resume steady cardio",exact=True).click()
            await expect(page.get_by_role("button",name="Pause steady cardio",exact=True)).to_be_visible()
            assert len(await ids())==native_count
            await page.clock.fast_forward(remaining+250)
            await expect(page.locator("#cardioCompletion")).to_contain_text("Cardio complete",timeout=2500)
        else:
            await page.clock.fast_forward(12000)
            opening=len(await ids())
            await command("stop the current cardio timer")
            await reply(await await_listen(opening+2),"confirm this cardio stop")
            await expect(status).to_contain_text("Cardio stopped and logged",timeout=2500)
        stopped=await active()
        row=stopped["exercises"][0]["sets"][0]
        assert row["id"]=="steady" and row["done"],row
        assert (float(row["min"])==7 if natural else 0.5 < float(row["min"]) < 0.85),row
        assert row["hr"]=="133" and row["dist"]=="0.28 mi" and not stopped.get("interval")
    assert not blocked and not errors,(blocked,errors)
    await ctx.close()
    print("PASS Chromium mock native: verified steady handoff audio policy:",handoff) if handoff else print(
        "PASS Chromium mock native: deliberate steady-cardio start and early stop, exact clock and records, no stale/ambient write")

async def complete_shortcut_journey(browser, *, close_preflight=False, interrupt_journey=False, local_music=False):
    ctx=await browser.new_context(viewport={"width":390,"height":844},service_workers="block")
    await ctx.add_init_script(UNFOLD)
    blocked=[]
    async def local_only(route):
        req=route.request
        if req.method!="GET" or not req.url.startswith(BASE+"/"):
            blocked.append(req.url)
            return await route.abort()
        if req.url.split("?")[0].endswith("/api/health"):
            return await route.fulfill(json={"ok":True,"ai":False})
        return await route.continue_()
    await ctx.route("**/*",local_only)
    await ctx.add_init_script("""window.journeyBridge=[];window.journeySpeech=[];window.journeySpeechVoices=[];window.journeyRecapAudio=[];
      window.RW_NATIVE={guidedCoach:true,platform:'ios'};
      window.ReactNativeWebView={postMessage:raw=>journeyBridge.push(JSON.parse(raw))};
      window.SpeechSynthesisUtterance=class{constructor(text){this.text=text}};
      let pendingRecap=null;
      Object.defineProperty(window,'speechSynthesis',{value:{
        getVoices(){return [{name:'Fixture installed',lang:'en-US',localService:true}]},
        cancel(){if(pendingRecap){journeyRecapAudio.push('cancel');pendingRecap=null;}},
        speak(u){journeySpeech.push(u.text);journeySpeechVoices.push([u.text,u.voice?.name]);
          if(u.text.startsWith('In this saved workout,')){
            pendingRecap=u;journeyRecapAudio.push('start');
            setTimeout(()=>{if(pendingRecap===u){pendingRecap=null;journeyRecapAudio.push('end');u.onend?.();}},650);
          }else queueMicrotask(()=>u.onend?.());}
      }});""")
    if interrupt_journey:
        await ctx.add_init_script("window.RW_NATIVE.coachWake=true;")
    if local_music:
        await ctx.add_init_script("""window.journeyPlayers=[];
          const AudioClass=window.Audio;
          window.Audio=function(...args){const player=new AudioClass(...args);journeyPlayers.push(player);return player;};""")
    page=await ctx.new_page()
    errors=[]
    page.on("pageerror",lambda error:errors.append(str(error)))
    await page.clock.install()
    await page.goto(BASE+"/#train")
    await page.wait_for_function("()=>!!window.__rw?.state.S")
    await page.evaluate("""async interrupted=>{
      const s=window.__rw.state.S;
      Object.assign(s.settings,{aiConsent:false,guideQuiet:false,guideAutoStart:false,guideEffort:true,guideEachSetFeedback:true,
        guideSpoken:true,guideHeartRate:true,guideCardio:false,intervalCountdown:false,deviceRoutineReadback:true,deviceVoiceFallback:true,guideConfirmationMic:true,
        coachMicMuted:false,coachWakeEnabled:interrupted,automaticWorkoutReviews:false});
      await RWDB.put('kv','state',s);
      await RWDB.put('kv','active',{id:'whole-shortcut',name:'Hands-free mixed workout',start:Date.now()-600000,
        swaps:[],equipmentToday:{version:1,available:['bb','bn','bk','rw']},phaseTargets:{version:1,warmup:2,cooldown:2},phaseActivities:{version:1,warmup:'spin-bike-steady'},
        phaseRoutines:{version:1,cooldown:[{id:'spin-bike-steady',minutes:2},{id:'rowing-machine-steady',minutes:3}]},
        exercises:[{uid:'bench',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',
          target:{sets:1,reps:'8',rest:30},sets:[{id:'one',t:'n',u:'lb',r:'',w:'',done:false}]},
          {uid:'bike',exId:'spin-bike-intervals',kind:'cardio',name:'Spin bike',target:{sets:2,reps:'30 s hard',rest:60},
           sets:[{id:'round-1',t:'n',done:false},{id:'round-2',t:'n',done:false}]}]});
    }""",interrupt_journey)
    await page.reload()
    await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
    await page.locator("#guideSpoken").check()
    await page.locator("#guideEffort").check()
    await page.locator("#guideEachSetFeedback").check()
    await page.get_by_label("Ask for my heart rate during cardio",exact=True).check()
    await page.locator("#guideConfirmationMic").check()
    await page.locator("#guideStart").click()
    if local_music:
        fixture=io.BytesIO()
        with wave.open(fixture,"wb") as clip:
            clip.setnchannels(1);clip.setsampwidth(2);clip.setframerate(8000)
            clip.writeframes(bytes(8000*2*45))
        await page.get_by_role("button",name="Workout music",exact=True).click()
        panel=page.get_by_role("dialog",name="Workout music",exact=True)
        await panel.locator("#rwAudioFile").set_input_files({"name":"Workout.wav","mimeType":"audio/wav","buffer":fixture.getvalue()})
        await panel.get_by_role("button",name="Play",exact=True).click()
        await expect(panel.get_by_role("status")).to_have_text("Playing: Workout.wav")
        await panel.get_by_role("button",name="Done",exact=True).click()
        await page.evaluate("""()=>{
          window.journeyTrack=journeyPlayers.find(p=>p.src.startsWith('blob:'));
          window.journeyPauses=0;
          journeyTrack.addEventListener('pause',()=>journeyPauses++);
        }""")
    status=page.locator("#guidedStatus")
    phase=page.locator("#view:has([data-phase-card])")
    active=lambda:page.evaluate("()=>RWDB.get('kv','active')")
    ids=lambda:page.evaluate("()=>journeyBridge.filter(x=>x.type==='guidedListen').map(x=>x.id)")
    async def reply(ident,text):
        await page.evaluate("""([id,text])=>dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text}}))""",[ident,text])
    async def await_listen(count):
        await page.wait_for_function("n=>journeyBridge.filter(x=>x.type==='guidedListen').length===n",arg=count,timeout=2500)
        return (await ids())[-1]
    async def command(text):
        count=len(await ids())
        await page.evaluate("()=>dispatchEvent(new CustomEvent('rw-guided-wake'))")
        ident=await await_listen(count+1)
        await reply(ident,text)
        return ident
    async def resume_after_interruption(old, stale_words):
        before=await active()
        count=len(await ids())
        old_epoch=await page.evaluate("()=>journeyBridge.findLast(x=>x.type==='coachWakePoll')?.epoch??0")
        await page.evaluate("""()=>{
          Object.defineProperty(document,'hidden',{configurable:true,value:true});
          document.dispatchEvent(new Event('visibilitychange'));
        }""")
        await reply(old,stale_words)
        assert await active()==before and len(await ids())==count
        await page.evaluate("""()=>{
          delete document.hidden;
          document.dispatchEvent(new Event('visibilitychange'));
        }""")
        await page.clock.run_for(2200)
        assert await active()==before and len(await ids())==count
        await page.wait_for_function("old=>journeyBridge.some(x=>x.type==='coachWakePoll'&&x.epoch>old)",arg=old_epoch)
        await page.evaluate("""()=>{const {epoch,name}=journeyBridge.findLast(x=>x.type==='coachWakePoll');
          dispatchEvent(new CustomEvent('rw-coach-wake',{detail:{epoch,name}}));}""")
        await page.clock.run_for(1400)
        fresh=await await_listen(count+1)
        assert fresh!=old
        assert await page.evaluate("()=>journeyBridge.findLast(x=>x.type==='guidedListen')?.source")== "wake"
        await expect(page.get_by_role("dialog")).to_have_count(0)
        await reply(old,stale_words)
        assert await active()==before
        return fresh
    # No click, key, mic button or typed input from this point on. The mock
    # names and timestamps match RN's existing one-shot recognition events.
    initial=await active()
    opening=len(await ids())
    stale=await command("log warm-up for two minutes")
    await expect(status).to_contain_text("Listening for confirm or cancel",timeout=2500)
    await reply(stale,"confirm")
    assert await active()==initial
    await reply(await await_listen(opening+2),"confirm")
    await expect(phase).to_contain_text("Warm-up: 2 min",timeout=2500)
    assert (await active())["prePost"]["warmup"]["minutes"]==2

    count=len(await ids())
    await command("First set done: eight reps at 135 pounds, then rest for 45 seconds")
    await page.wait_for_function("()=>journeySpeech.some(t=>t.includes('45-second rest timer'))",timeout=2500)
    confirmation=await await_listen(count+2)
    await reply(stale,"confirm this set and rest")
    assert not (await active())["exercises"][0]["sets"][0]["done"]
    await reply(confirmation,"confirm this set and rest")
    await page.wait_for_function("()=>journeyBridge.some(x=>x.type==='restStart'&&x.seconds===45)",timeout=2500)
    workout=await active()
    row=workout["exercises"][0]["sets"][0]
    assert row["done"] and row["w"]=="135" and row["r"]=="8"
    assert workout["restEnd"]==row["at"]+45000 and workout["restSource"]["set"]=="one"

    await page.wait_for_function("()=>journeySpeech.some(t=>t.includes('How did that set feel'))",timeout=2500)
    feedback=await await_listen(count+3)
    if interrupt_journey:
        feedback=await resume_after_interruption(feedback,"This set felt easy")
    await reply(feedback,"This set felt hard, and I had zero reps left")
    await expect(status).to_contain_text("0 reps in reserve",timeout=2500)
    row=(await active())["exercises"][0]["sets"][0]
    assert row["rir"]==0 and row["feedback"]["effort"]=="hard"
    await command("skip")
    await expect(status).to_contain_text("Feedback skipped",timeout=2500)
    await page.clock.fast_forward(46000)
    await command("what’s next?")
    await expect(status).to_contain_text("Spin bike",timeout=2500)
    opening=len(await ids())
    await command("start the planned intervals")
    await page.wait_for_function("()=>journeySpeech.some(t=>t.includes('2 rounds, 30 seconds work and 60 seconds recovery'))",timeout=2500)
    assert not (await active()).get("interval")
    interval_confirmation=await await_listen(opening+2)
    await reply(confirmation,"confirm these intervals")
    assert not (await active()).get("interval")
    await reply(interval_confirmation,"confirm these intervals")
    await expect(page.get_by_text("Go hard · Round 1 of 2",exact=True)).to_be_visible(timeout=2500)
    async def interval_boundary():
        left=await page.evaluate("()=>window.__rw.state.ACTIVE.interval.end-Date.now()")
        await page.clock.fast_forward(left+250)
    previous=interval_confirmation
    for index,bpm in enumerate((141,156),start=1):
        count=len(await ids())
        await interval_boundary()
        await expect(page.get_by_text(f"Recover · Round {index} of 2",exact=True)).to_be_visible(timeout=2500)
        answer=await await_listen(count+1)
        if interrupt_journey and index==1:
            answer=await resume_after_interruption(answer,"My heart rate was 179 BPM")
        await reply(previous,"My heart rate was 179 BPM")
        await reply(answer,f"My heart rate was {bpm} BPM")
        await reply(answer,"My heart rate was 188 BPM")
        await expect(page.locator("#intervalHeartStatus")).to_have_text(f"Saved {bpm} bpm.",timeout=2500)
        assert (await active())["exercises"][1]["sets"][index-1]["hr"]==str(bpm)
        previous=answer
        after_bpm=len(await ids())
        await interval_boundary()
        if index==1:
            await expect(page.get_by_text("Go hard · Round 2 of 2",exact=True)).to_be_visible(timeout=2500)
    await expect(page.locator("#cardioCompletion")).to_contain_text("Cardio intervals complete and logged.",timeout=2500)
    await reply(await await_listen(after_bpm+1),"skip")
    await expect(status).to_contain_text("cool-down",timeout=2500)

    await command("guide me through cool-down steps")
    guide=page.get_by_role("dialog",name="Cool-down steps")
    await expect(guide).to_contain_text("2 min on the stationary bike",timeout=2500)
    await expect(guide).to_contain_text("3 min on the rowing machine",timeout=2500)
    before_steps=await active()
    await command("start steps")
    await expect(guide).to_contain_text("Step 1 of 3",timeout=2500)
    await command("start the step timer")
    await expect(guide.get_by_role("timer",name="Step time left")).to_have_text("2:00",timeout=2500)
    await page.clock.fast_forward(121000)
    await expect(guide).to_contain_text("Step time is up",timeout=2500)
    assert await active()==before_steps
    await command("next step")
    await expect(guide).to_contain_text("Step 2 of 3",timeout=2500)
    # Intentionally skip the optional second activity; only log two minutes actually timed.
    await command("skip this step")
    await expect(guide).to_contain_text("Step 3 of 3",timeout=2500)
    await command("finish guide")
    await expect(guide).to_contain_text("End of cool-down guide",timeout=2500)
    await command("close the guide")
    await expect(guide).to_have_count(0,timeout=2500)
    assert await active()==before_steps
    opening=len(await ids())
    await command("log cool-down for two minutes")
    await reply(await await_listen(opening+2),"confirm")
    await expect(phase).to_contain_text("Cool-down: 2 min",timeout=2500)
    pre_finish=await active()
    history=lambda:page.evaluate("()=>RWDB.all('sessions')")
    for phrase in ("Done", "I’m done with this set", "I’m done with this exercise", "I’m done for today?",
                   "I’m done with my workout and skip my next set"):
        opening=len(await ids())
        await command(phrase)
        await page.clock.run_for(300)
        assert len(await ids())==opening+1
        assert await page.locator('[data-act="guideConfirm"]').count()==0
        assert await active()==pre_finish and not await history()
    opening=len(await ids())
    cancelled_capture=await command("I'm done for today")
    await expect(status).to_contain_text("Listening for confirm or cancel",timeout=2500)
    await page.wait_for_function("()=>journeySpeech.some(t=>t.includes('Finish the workout and save'))",timeout=2500)
    assert await active()==pre_finish and not await history()
    first_review=await await_listen(opening+2)
    prior_button=await page.locator('[data-act="guideConfirm"]').element_handle()
    await reply(first_review,"cancel")
    await expect(status).to_contain_text("Workout finish canceled. Nothing was saved.",timeout=2500)
    assert await page.locator('[data-act="guideConfirm"]').count()==0
    await prior_button.evaluate("button=>button.click()")
    await command("yes")
    await page.clock.run_for(250)
    assert await active()==pre_finish and not await history()
    assert await page.locator('[data-act="guideConfirm"]').count()==0
    opening=len(await ids())
    await command("I’m done with my workout")
    await expect(status).to_contain_text("Listening for confirm or cancel",timeout=2500)
    assert await active()==pre_finish and not await history()
    final_approval=await await_listen(opening+2)
    await reply(cancelled_capture,"confirm")
    await reply(first_review,"confirm")
    assert await active()==pre_finish and not await history()
    await reply(final_approval,"confirm")
    await expect(page.locator("#sheet")).to_contain_text("Workout complete",timeout=2500)
    rows=await page.evaluate("()=>RWDB.all('sessions')")
    assert len(rows)==1 and rows[0][0]=="whole-shortcut",rows
    saved=rows[0][1]
    assert saved["setCount"]==3 and saved["volumeLb"]==1080
    assert saved["prePost"]["warmup"]["minutes"]==2 and saved["prePost"]["cooldown"]["minutes"]==2
    actual=saved["exercises"][0]["sets"][0]
    assert actual["rir"]==0 and actual["feedback"]["effort"]=="hard"
    rounds=saved["exercises"][1]["sets"]
    assert [row["id"] for row in rounds]==["round-1","round-2"]
    assert [row["hr"] for row in rounds]==["141","156"]
    assert all(row["done"] and row["interval"]=={"work":30,"recovery":60} for row in rounds)
    assert not await active()
    await reply(confirmation,"confirm this set and rest")
    assert await page.evaluate("()=>RWDB.all('sessions')")==rows
    assert await page.evaluate("()=>journeyBridge.filter(x=>x.type==='restStart').map(x=>x.seconds)")==[45]
    assert await page.evaluate("()=>journeySpeech.filter(t=>t.includes('average heart rate')).length")==2
    recap=page.get_by_role("dialog",name="Workout complete")
    feedback=recap.get_by_role("region",name="Private workout feedback")
    assert not saved.get("overallFeedback")
    assert "Workout Coach Check-in" in await feedback.inner_text()
    # The invitation is local and cannot capture a reply until another
    # deliberate Shortcut. It also cannot contain an accepted full reply.
    await page.wait_for_function("()=>journeySpeech.some(t=>t.startsWith('How did the whole workout feel?'))",timeout=2500)
    assert await page.evaluate("()=>journeySpeech.filter(t=>t.startsWith('How did the whole workout feel?')).length")==1
    assert len(await ids())==opening+2
    recapLine="In this saved workout, you logged 1 working set, 2 cardio entries."
    if local_music:
        # Completed recap readback deliberately fails quiet when the track
        # owns audio. Verify that the exact written result and History remain
        # available without claiming that this is fully spoken acceptance.
        audio=await page.evaluate("()=>journeySpeech.length")
        await command("How did I do?")
        await expect(feedback.get_by_role("status")).to_contain_text(recapLine,timeout=2500)
        await page.clock.run_for(750)
        assert await page.evaluate("()=>journeySpeech.length")==audio
        assert await page.evaluate("()=>RWDB.all('sessions')")==rows
        track=await page.evaluate("()=>({paused:journeyTrack.paused, pauses:journeyPauses, connected:!!journeyTrack.src})")
        assert track=={"paused":False,"pauses":0,"connected":True},track
        assert not blocked and not errors,(blocked,errors)
        await ctx.close()
        print("PASS mixed Guided workout and exact History with local music; completed recap is written while music owns audio")
        return
    if not close_preflight:
        # Summary belongs to the just-finished model shown in this sheet,
        # and must not consume its separate optional feedback offer.
        audio=await page.evaluate("()=>journeySpeech.length")
        await command("How did I do?")
        await expect(feedback.get_by_role("status")).to_contain_text(recapLine,timeout=2500)
        await page.wait_for_function("line=>journeySpeech.some(t=>t.startsWith(line))",arg=recapLine,timeout=2500)
        spoken=await page.evaluate("n=>journeySpeech.slice(n)",audio)
        assert len(spoken)==1 and spoken[0].startswith(recapLine)
        assert all(private not in spoken[0] for private in ("Hands-free mixed workout","Barbell","141","156","135"))
        await page.clock.run_for(750)
        assert await page.evaluate("()=>journeyRecapAudio")==["start","end"]
        assert len(await ids())==opening+3 and await active() is None
        assert await page.evaluate("()=>RWDB.all('sessions')")==rows
        await page.evaluate("async()=>{const s=window.__rw.state.S;s.settings.deviceRoutineReadback=false;await RWDB.put('kv','state',s)}")
        await command("How did I do?")
        await expect(feedback.get_by_role("status")).to_contain_text(recapLine,timeout=2500)
        await page.clock.run_for(300)
        assert await page.evaluate("()=>journeySpeech.length")==audio+1
        assert len(await ids())==opening+4 and await page.evaluate("()=>RWDB.all('sessions')")==rows and await active() is None
        await page.evaluate("async()=>{const s=window.__rw.state.S;s.settings.deviceRoutineReadback=true;await RWDB.put('kv','state',s)}")
        # Another window replacing the workout while the completed-record
        # read is held revokes the readback even before the sheet refreshes.
        peer=await ctx.new_page()
        await peer.goto(BASE+"/#settings/all")
        await peer.wait_for_function("()=>!!window.__rw?.state?.S")
        await page.bring_to_front()
        await page.evaluate("""()=>{
          const read=RWDB.readExactCompletedRecap;
          RWDB.readExactCompletedRecap=async id=>{
            const snapshot=await read(id);RWDB.readExactCompletedRecap=read;
            return new Promise(done=>window.releaseHeldRecapFacts=()=>done(snapshot));
          };
        }""")
        await command("How did I do?")
        await page.wait_for_function("()=>typeof window.releaseHeldRecapFacts==='function'")
        await peer.evaluate("()=>RWDB.put('kv','active',{id:'new-recap-workout',start:Date.now(),exercises:[]})")
        await expect(feedback.get_by_role("status")).to_contain_text("draft is unchanged",timeout=2500)
        await page.evaluate("()=>releaseHeldRecapFacts()")
        await page.clock.run_for(300)
        assert await page.evaluate("()=>journeySpeech.length")==audio+1 and len(await ids())==opening+5
        assert await page.evaluate("()=>RWDB.all('sessions')")==rows and (await active())["id"]=="new-recap-workout"
        await peer.evaluate("()=>RWDB.del('kv','active')")
        await peer.close()
    after_finish=len(await ids())
    await page.evaluate("""()=>{
      window.__rw.state.S.settings.guideConfirmationMic=false;
      dispatchEvent(new CustomEvent('rw-guided-wake'));
      window.__rw.state.S.settings.guideConfirmationMic=true;
    }""")
    assert len(await ids())==after_finish
    # A slow read may open neither a late mic nor another reservation on a
    # duplicate event. After it expires, a fresh explicit action still works.
    before_preflight=await page.evaluate("()=>journeyBridge.filter(x=>x.type==='guidedListen'||x.type==='guidedStop')")
    before_audio=await page.evaluate("()=>journeySpeech.slice()")
    await page.evaluate("""()=>{
      const read=RWDB.get;
      RWDB.get=(store,id,...args)=>{
        if(store!=='sessions'||id!=='whole-shortcut')return read(store,id,...args);
        RWDB.get=read;
        return new Promise(resolve=>{window.releaseRecapPreflight=()=>read(store,id,...args).then(resolve);});
      };
    }""")
    await page.evaluate("()=>dispatchEvent(new CustomEvent('rw-guided-wake'))")
    await page.wait_for_function("()=>typeof window.releaseRecapPreflight==='function'")
    if close_preflight:
        await recap.get_by_role("button",name="Done",exact=True).click()
        await expect(recap).to_have_count(0)
        assert await page.evaluate("()=>journeyBridge.filter(x=>x.type==='guidedListen'||x.type==='guidedStop')")==before_preflight
        await page.evaluate("()=>releaseRecapPreflight()")
        await page.clock.run_for(300)
        assert await page.evaluate("()=>journeyBridge.filter(x=>x.type==='guidedListen'||x.type==='guidedStop')")==before_preflight
        assert await page.evaluate("()=>journeySpeech")==before_audio
        assert await page.evaluate("()=>RWDB.all('sessions')")==rows
        assert not blocked and not errors,(blocked,errors)
        await ctx.close()
        print("PASS closing exact recap during storage-only preflight emits no native listen or stop.")
        return
    await page.evaluate("()=>dispatchEvent(new CustomEvent('rw-guided-wake'))")
    await page.clock.run_for(2700)
    await page.evaluate("()=>releaseRecapPreflight()")
    await page.clock.run_for(300)
    assert await page.evaluate("()=>journeyBridge.filter(x=>x.type==='guidedListen'||x.type==='guidedStop')")==before_preflight
    assert await page.evaluate("()=>journeySpeech")==before_audio
    assert await page.evaluate("()=>RWDB.all('sessions')")==rows
    await page.evaluate("()=>dispatchEvent(new CustomEvent('rw-guided-wake'))")
    review_id=await await_listen(after_finish+1)
    await reply(confirmation,"Workout felt hard")
    assert await page.evaluate("()=>RWDB.all('sessions')")==rows
    await reply(review_id,"Workout felt hard and here is a private note")
    await expect(feedback.get_by_role("status")).to_contain_text("Nothing was saved",timeout=2500)
    assert await page.evaluate("()=>RWDB.all('sessions')")==rows
    await page.evaluate("""()=>{
      const write=RWDB.compareAndPutCardioSession;
      RWDB.compareAndPutCardioSession=async(...args)=>{
        await new Promise(resolve=>{window.continueRecapWrite=resolve;});
        RWDB.compareAndPutCardioSession=write;
        return write(...args);
      };
    }""")
    await command("Workout felt about right")
    await page.wait_for_function("()=>!!window.continueRecapWrite",timeout=2500)
    # A new workout persisted after preflight revokes the queued transaction
    # even before this old view has reloaded its in-memory state.
    await page.evaluate("""async()=>{
      await RWDB.put('kv','active',{id:'new-workout',start:Date.now(),exercises:[]});
      continueRecapWrite();
    }""")
    await expect(feedback.get_by_role("status")).to_contain_text("Nothing was saved",timeout=2500)
    assert await page.evaluate("()=>RWDB.all('sessions')")==rows
    assert (await active())["id"]=="new-workout"
    assert not await page.evaluate("()=>journeySpeech.includes('Workout feedback saved.')")
    await page.evaluate("()=>RWDB.del('kv','active')")
    await command("Workout felt hard")
    await expect(feedback.get_by_role("status")).to_contain_text("Workout feedback saved",timeout=2500)
    await page.wait_for_function("()=>journeySpeech.includes('Workout feedback saved.')",timeout=2500)
    assert await page.evaluate("()=>journeySpeech.filter(t=>t==='Workout feedback saved.').length")==1
    assert len(await ids())==after_finish+3
    assert await page.evaluate("""()=>journeySpeechVoices.filter(([text])=>
      text.startsWith('How did the whole workout feel?')||text==='Workout feedback saved.').map(([,name])=>name)""")==["Fixture installed","Fixture installed"]
    saved["overallFeedback"]={"version":1,"effort":None,"note":"Workout felt hard."}
    assert await page.evaluate("()=>RWDB.all('sessions')")==rows
    await reply(review_id,"Workout felt easy")
    assert await page.evaluate("()=>RWDB.all('sessions')")==rows
    assert not await page.evaluate("()=>journeySpeech.some(t=>t==='Workout felt hard.')")
    # A finished workout remains readable through an explicit check-in
    # after its reflection is saved; another dictated rating cannot edit it.
    after_feedback=len(await ids())
    await command("Workout felt easy")
    await expect(feedback.get_by_role("status")).to_contain_text("Nothing was changed.",timeout=2500)
    assert len(await ids())==after_feedback+1 and await page.evaluate("()=>RWDB.all('sessions')")==rows
    spoken_before=await page.evaluate("()=>journeySpeech.length")
    await command("How did I do?")
    await expect(feedback.get_by_role("status")).to_have_text(re.compile(r"^In this saved workout, you logged 1 working set, 2 cardio entries\."),timeout=2500)
    await page.wait_for_function("n=>journeySpeech.length===n+1",arg=spoken_before,timeout=2500)
    await page.clock.run_for(750)
    assert len(await ids())==after_feedback+2 and await page.evaluate("()=>RWDB.all('sessions')")==rows
    # A trusted typed edit may update the same exact private reflection; its
    # contents stay out of the next spoken summary.
    await feedback.get_by_label("Private workout feedback (optional)",exact=True).fill("A private reflection only.")
    await feedback.get_by_role("button",name="Save workout feedback",exact=True).click()
    await expect(feedback.get_by_role("status")).to_have_text("Workout feedback saved.",timeout=2500)
    saved["overallFeedback"]={"version":1,"effort":None,"note":"A private reflection only."}
    assert await page.evaluate("()=>RWDB.all('sessions')")==rows
    spoken_before=await page.evaluate("()=>journeySpeech.length")
    await command("How did I do?")
    await expect(feedback.get_by_role("status")).to_have_text(re.compile(r"^In this saved workout, you logged 1 working set, 2 cardio entries\."),timeout=2500)
    await page.wait_for_function("n=>journeySpeech.length===n+1",arg=spoken_before,timeout=2500)
    assert await page.evaluate("()=>!journeySpeech.some(t=>t.includes('A private reflection only.'))")
    assert len(await ids())==after_feedback+3 and await page.evaluate("()=>RWDB.all('sessions')")==rows and await active() is None
    # Inspection after the spoken workout has ended, not a tap required to finish it.
    await page.goto(BASE+"/#session/whole-shortcut")
    await page.reload()
    await expect(page.get_by_role("heading",name="Hands-free mixed workout",exact=True)).to_be_visible()
    await expect(page.get_by_text("135×8",exact=False)).to_be_visible()
    await expect(page.get_by_text("Avg. heart rate 141 bpm (entered)",exact=False)).to_be_visible()
    await expect(page.get_by_text("Avg. heart rate 156 bpm (entered)",exact=False)).to_be_visible()
    assert await page.evaluate("()=>RWDB.all('sessions')")==rows
    assert not blocked and not errors,(blocked,errors)
    await ctx.close()
    print("PASS Guided mock hands-free journey: explicit Shortcut/voice only after setup, exact local warm-up, set/rest with zero RIR, both cardio rounds and BPMs, authored timed cool-down and History.")

async def silent_spoken_guidance_restore(browser):
    """Restoring an unfinished spoken workout is written-only until an action."""
    context=await browser.new_context(service_workers="block",viewport={"width":390,"height":844})
    await context.add_init_script(UNFOLD)
    posts=[]
    async def route(r):
        if not r.request.url.startswith(BASE+"/"):
            return await r.abort()
        if r.request.url==BASE+"/api/health":
            return await r.fulfill(json={"ok":True,"ai":True,"provider":"openai","guidedCueLookup":True})
        if r.request.method not in ("GET","HEAD"):
            posts.append(r.request.url)
            return await r.abort()
        await r.continue_()
    await context.route("**/*",route)
    await context.add_init_script("""(()=>{
      window.bootSpeech=[];window.bootBridge=[];
      window.RW_NATIVE={guidedCoach:true};
      window.ReactNativeWebView={postMessage:raw=>bootBridge.push(JSON.parse(raw))};
      const voice={name:"Installed startup voice",lang:"en-US",localService:true};
      Object.defineProperty(window,"SpeechSynthesisUtterance",{value:class{constructor(text){this.text=text;}},configurable:true});
      Object.defineProperty(window,"speechSynthesis",{value:{
        getVoices:()=>[voice],speak:cue=>{bootSpeech.push(cue.text);queueMicrotask(()=>cue.onend?.());},
        cancel:()=>{}
      },configurable:true});
    })()""")
    page=await context.new_page()
    await page.clock.install()
    await page.goto(BASE+"/#train")
    await page.wait_for_function("()=>window.__brLaunch?.isReady()")
    await page.evaluate("""async()=>{
      const state=window.__rw.state.S;
      Object.assign(state.settings,{guideAutoStart:true,guideSpoken:true,guideQuiet:false,
        deviceVoiceFallback:true,aiConsent:true,aiConsentProvider:"openai",coachWakeEnabled:false,guidedWarmupOffer:true});
      await RWDB.put("kv","state",state);
      await RWDB.put("kv","active",{id:"silent-restore",start:Date.now()-5000,name:"Silent restore",swaps:[],
        phaseTargets:{version:1,warmup:3,cooldown:null},phaseActivities:{version:1,warmup:'spin-bike-steady'},
        equipmentToday:{version:1,available:['bb','bk']},
        exercises:[{uid:"bench",exId:"barbell-bench-press",name:"Barbell bench press",kind:"strength",
          target:{sets:1,reps:"8",rest:60},sets:[{id:"working",t:"n",r:"",w:"",u:"lb",done:false}]}]});
    }""")
    before=await page.evaluate("()=>RWDB.get('kv','active')")
    await page.reload()
    status=page.locator("#guidedStatus")
    await expect(status).to_contain_text("Start with your planned warm-up")
    await page.clock.run_for(4400)
    assert await page.evaluate("()=>bootSpeech")==[]
    assert not await page.evaluate("()=>bootBridge.some(m=>m.type==='guidedListen'||m.type==='guidedCue')")
    assert not posts and await page.evaluate("()=>RWDB.get('kv','active')")==before
    await page.evaluate("()=>{window.__rw.state.S.settings.aiConsent=false;}")
    await page.get_by_role("button",name="End guidance",exact=True).click()
    await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
    await page.get_by_label("Speak workout cues",exact=True).check()
    await page.get_by_role("button",name="Start guided workout",exact=True).click()
    await page.wait_for_function("()=>bootSpeech.some(text=>text.includes('Start with your planned warm-up'))")
    await page.get_by_role("button",name="Start warm-up timer",exact=True).click()
    await page.wait_for_function("async()=>!!(await RWDB.get('kv','active')).phaseTimer")
    saved=await page.evaluate("()=>RWDB.get('kv','active')")
    await page.reload()
    timer=page.locator("#phaseClock")
    await expect(timer).to_be_visible()
    initial=await timer.inner_text()
    await page.clock.run_for(5000)
    assert await timer.inner_text()!=initial
    assert await page.evaluate("()=>bootSpeech")==[]
    assert not await page.evaluate("()=>bootBridge.some(m=>m.type==='guidedListen'||m.type==='guidedCue')")
    assert not posts and await page.evaluate("()=>RWDB.get('kv','active')")==saved
    await context.close()

async def whole_phase_peer_chime(browser,mode):
    c=await browser.new_context(service_workers='block',viewport={'width':390,'height':844})
    await c.add_init_script(UNFOLD)
    bad=[]
    async def guard(r):
        if not r.request.url.startswith(BASE+'/') or r.request.method!='GET':bad.append(r.request.url);return await r.abort()
        if r.request.url.endswith('/api/health'):return await r.fulfill(json={'ok':True,'ai':False})
        return await r.continue_()
    await c.route('**/*',guard)
    await c.add_init_script("""window.RW_NATIVE={platform:'ios',guidedCoach:true};window.nativeTrace=[];window.tones=[];window.hides=0;window.phaseMedia={plays:0,pauses:0};
        window.ReactNativeWebView={postMessage:m=>nativeTrace.push(JSON.parse(m))};
        document.addEventListener('visibilitychange',()=>{if(document.hidden)hides++});
        window.Audio=class extends EventTarget{
                play(){if(window.holdPhaseMedia){phaseMedia.plays++;return new Promise(done=>window.resumePhaseMedia=done);}
                        return Promise.reject(Error('fixture fallback'));}
                pause(){phaseMedia.pauses++;}
        };
        window.AudioContext=class{constructor(){this.state='suspended';this.currentTime=0;this.destination={};}
                resume(){this.state='running';return Promise.resolve();}
                createGain(){return {connect(){},gain:{setValueAtTime(){},exponentialRampToValueAtTime(){}}};}
                createOscillator(){if(window.holdPhaseMedia)throw Error("Fixture uses fallback");return {frequency:{},connect(){},start(){tones.push(this.frequency.value);},
                        stop(){queueMicrotask(()=>this.onended?.());}};}
        };""")
    pg=await c.new_page();await pg.clock.install();await pg.goto(BASE+"/#train")
    await pg.get_by_role("button",name="Blank workout",exact=True).wait_for()
    cooldown=mode=="cooldown-off"
    await pg.evaluate("""async ([cooldown,localOff])=>{const s=window.__rw.state.S,now=Date.now();
        Object.assign(s.settings,{sound:!localOff,vibrate:false,guideAutoStart:false,aiConsent:false});
        await RWDB.put('kv','state',s);
        await RWDB.put('kv','active',{id:'whole-phase-timer',name:'Phase timer fixture',start:now-5000,swaps:[],
                phaseTargets:{version:1,warmup:cooldown?null:2,cooldown:cooldown?2:null},
                ...(!cooldown?{phaseActivities:{version:1,warmup:"spin-bike-steady"},equipmentToday:{version:1,available:["bb","bk"]}}:{}),
                exercises:[{uid:'bench',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',
                        target:{sets:1,reps:'8',rest:60},sets:[{id:'working',t:'n',r:'',w:cooldown?'100':'',u:'lb',done:cooldown,...(cooldown?{r:'8',at:now-1000}:{})}]}]});}""",[cooldown,mode=="local-off"])
    await pg.reload()
    phase="Cool-down" if cooldown else "Warm-up"
    await pg.get_by_role("button",name=f"Start {phase.lower()} timer",exact=True).click()
    await pg.wait_for_function("async()=>!!(await RWDB.get('kv','active')).phaseTimer")
    read=lambda:pg.evaluate("()=>Promise.all([RWDB.get('kv','active'),RWDB.all('sessions')])")
    before=await read()
    await expect(pg.locator("#phaseClock")).to_contain_text("2:00")
    peer=await c.new_page();await peer.goto(BASE+"/#settings/all")
    await pg.bring_to_front()
    await pg.evaluate("""()=>{hides=0;window.phasePeerSaw=false;window.phasePeerChannel=new BroadcastChannel('beyondrep-data');
            phasePeerChannel.onmessage=e=>{if(e.data?.store==='kv')window.phasePeerSaw=true;};}""")
    if mode=="held":
        await pg.evaluate("()=>holdPhaseMedia=true")
        await pg.clock.fast_forward(121000)
        await pg.wait_for_function("()=>phaseMedia.plays===1")
    if mode in ("benign","local-off"):
        await peer.locator("#coachIntensitySetting").select_option("low")
        await peer.wait_for_function("async()=> (await RWDB.get('kv','state')).settings.coachIntensity==='low'")
    else:
        await peer.get_by_label("Timer chimes",exact=True).uncheck()
        await peer.wait_for_function("async()=> (await RWDB.get('kv','state')).settings.sound===false")
    await pg.wait_for_function("()=>window.phasePeerSaw===true")
    assert await pg.evaluate("()=>hides===0&&!document.hidden")
    assert await read()==before
    if mode=="held":
        await pg.wait_for_function("()=>phaseMedia.pauses===1")
        await pg.evaluate("()=>resumePhaseMedia()")
    else:await pg.clock.fast_forward(121000)
    receipt=pg.locator("#phaseReached")
    await expect(receipt).to_contain_text(f"{phase} time reached")
    if mode=="benign":
        await pg.wait_for_function("()=>tones.length===1")
        assert await pg.evaluate("()=>tones")==[660]
    elif mode=="local-off":
        await expect(receipt).to_contain_text("Timer chimes are off in Settings")
        await expect(receipt).not_to_contain_text("another window")
        assert await pg.evaluate("()=>tones")==[]
    else:
        await expect(receipt).to_contain_text("Timer chimes were turned off in another window")
        assert await pg.evaluate("()=>tones")==[]
        if mode=="held":
            assert await pg.evaluate("()=>phaseMedia.plays===1&&phaseMedia.pauses===1")
        await peer.get_by_label("Timer chimes",exact=True).check()
        await peer.wait_for_function("async()=> (await RWDB.get('kv','state')).settings.sound===true")
        await pg.clock.fast_forward(1000)
        await expect(receipt).to_contain_text("Timer chimes were turned off in another window")
        assert await pg.evaluate("()=>tones")==[]
    assert await read()==before and not bad,bad
    print(f"PASS exact whole workout phase chime policy: {mode}")
    await c.close()

async def final_set_with_existing_feedback(browser, another_lift=False):
    c=await browser.new_context(service_workers="block")
    await c.add_init_script(UNFOLD)
    async def route(r):
        if not r.request.url.startswith(BASE+"/") or r.request.method!="GET":return await r.abort()
        if r.request.url.endswith("/api/health"):return await r.fulfill(json={"ok":True,"ai":False})
        await r.continue_()
    await c.route("**/*",route)
    await c.add_init_script("""window.feedbackBridge=[];window.RW_NATIVE={platform:'ios',guidedCoach:true};window.ReactNativeWebView={postMessage:raw=>feedbackBridge.push(JSON.parse(raw))};""")
    page=await c.new_page()
    await page.goto(BASE+"/#train")
    await page.wait_for_function("()=>window.__rw?.state.S")
    await page.evaluate("""async anotherLift=>{
        const S=window.__rw.state.S;Object.assign(S.settings,{aiConsent:false,guideAutoStart:false,guideSpoken:false,guideEffort:true,guideEachSetFeedback:false,guidedWarmupOffer:false});
     await RWDB.put('kv','state',S);
     const exercises=[{uid:'bench',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',target:{sets:1,reps:'8',rest:0},
       sets:[{id:'final',t:'n',done:false,r:'8',w:'135',u:'lb'}]}];
     if(anotherLift)exercises.push({uid:'squat',exId:'barbell-back-squat',name:'Barbell back squat',kind:'strength',target:{sets:1,reps:'5',rest:0},
       sets:[{id:'next',t:'n',done:false,r:'5',w:'155',u:'lb'}]});
     await RWDB.put('kv','active',{id:'guide-existing-note',start:Date.now()-10000,name:'Final set',phaseTargets:{version:1,cooldown:3},swaps:[],
       exercises});
    }""", another_lift)
    await page.reload()
    await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
    await page.get_by_label("Speak workout cues",exact=True).uncheck()
    await page.get_by_label("Ask how each completed exercise felt",exact=True).check()
    await page.get_by_role("button",name="Start guided workout",exact=True).click()
    await page.locator('[data-act=exerciseFeedback][data-ei="0"]').evaluate("(b)=>b.click()")
    await page.locator('#exerciseFeedbackForm textarea').fill("Kept the reps smooth")
    await page.get_by_role("button",name="Save feedback",exact=True).click()
    await expect(page.locator('#exerciseFeedbackForm')).to_have_count(0)
    mic_before=await page.evaluate("()=>feedbackBridge.filter(m=>m.type==='guidedListen')")
    await page.get_by_role("button",name="Log set",exact=True).first.click()
    await page.locator('#quickSet').get_by_role("button",name="Complete set",exact=True).click()
    await page.wait_for_function("async()=>(await RWDB.get('kv','active')).exercises[0].sets[0].done===true")
    w=await page.evaluate("()=>RWDB.get('kv','active')")
    assert w['exercises'][0]['feedback']['note']=="Kept the reps smooth",w
    assert not w.get('phaseTimer')
    if another_lift:
        assert w["exercises"][1]["sets"]==[{"id":"next","t":"n","done":False,"r":"5","w":"155","u":"lb"}],w
        await expect(page.locator('#guidedStatus')).to_contain_text('Barbell back squat')
    else:
        await expect(page.locator('#guidedStatus')).to_contain_text('planned cool-down')
    assert await page.evaluate("()=>feedbackBridge.filter(m=>m.type==='guidedListen')")==mic_before
    assert len(w["exercises"][0]["sets"])==1
    await c.close()
    print(f"PASS Guided final set advances with saved exercise feedback (another lift: {another_lift}).")


async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        await silent_spoken_guidance_restore(browser)
        ctx = await browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
        await ctx.add_init_script(UNFOLD)
        await ctx.route("**/*", lambda r: r.continue_() if r.request.url.startswith(BASE + "/") else r.abort())
        await ctx.add_init_script("""window.RW_NATIVE = {guidedCoach: true};
            window.bridgeMessages = []; window.ReactNativeWebView = {
              postMessage: data => window.bridgeMessages.push(JSON.parse(data))
            };
            window.liftPhaseTones=[];
            window.Audio=class extends EventTarget{play(){return Promise.reject(Error('fixture media denied'));}pause(){}};
            window.AudioContext=class{
              constructor(){this.state='suspended';this.currentTime=0;this.destination={};}
              resume(){this.state='running';return Promise.resolve();}
              createGain(){return {connect(){},gain:{setValueAtTime(){},exponentialRampToValueAtTime(){}}};}
              createOscillator(){return {frequency:{},connect(){},
                start(){window.liftPhaseTones.push(this.frequency.value);},
                stop(){queueMicrotask(()=>this.onended?.());}};}
            };""")
        page = await ctx.new_page()
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        await page.goto(BASE)
        await page.evaluate("()=>navigator.serviceWorker.ready")
        await page.reload()
        await ctx.set_offline(True)
        await page.reload()
        await page.get_by_role("button", name="Start blank workout", exact=True).click()
        await page.wait_for_function("async () => !!(await RWDB.get('kv', 'active'))")
        await page.evaluate("""async()=>{const w=await RWDB.get('kv','active'),s=(await RWDB.get('kv','state'))??window.__rw.state.S;s.profile={...s.profile,equipment:[...new Set([...(s.profile?.equipment||[]),'bk'])],limits:[]};w.phaseActivities={version:1,warmup:'spin-bike-steady'};await RWDB.put('kv','state',s);await RWDB.put('kv','active',w);}""")
        await page.reload()
        await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
        await page.locator("#guideSpoken").uncheck()
        await page.locator("#guideEffort").uncheck()
        await page.locator("#guideStart").click()
        status = page.locator("#guidedStatus")
        phase = page.locator("#view:has([data-phase-card])")
        async def typed(words):
            await page.get_by_role("button", name="Type check-in").click()
            await page.locator("#guideInput").fill(words)
            await page.locator("#guideForm").get_by_role("button", name="Send").click()
        async def spoken(words):
            await page.get_by_role("button", name="Voice check-in").click()
            await page.evaluate("""text => {
                const msg = window.bridgeMessages.findLast(m => m.type === "guidedListen");
                if (!msg) throw Error('No check-in listening window opened');
                dispatchEvent(new CustomEvent("rw-guided-result",{detail:{id:msg.id,text}}));
            }""", words)
        async def persisted():
            return await page.evaluate("()=>RWDB.get('kv','active')")

        await typed("guide me through cool-down")
        await expect(status).to_contain_text("after working sets")
        assert not (await persisted()).get("phaseTimer")
        await spoken("OK Coach, I finished my warm-up")
        await expect(status).to_contain_text("How many minutes did you actually complete?")
        assert not (await persisted()).get("prePost")

        await spoken("OK Coach, start warm-up for two minutes")
        await expect(status).to_contain_text("Start a 2-minute warm-up timer? Confirm or cancel.")
        assert not (await persisted()).get("phaseTimer")
        await spoken("cancel")
        await expect(status).to_have_text("Canceled.")
        assert not (await persisted()).get("phaseTimer")
        await spoken("start warm-up for two minutes")
        await spoken("confirm")
        await expect(status).to_contain_text("timer started for 2 minutes")
        assert (await persisted())["phaseTimer"]["target"] == 120

        await typed("log warm-up for 2 minutes")
        await expect(status).to_contain_text("Review elapsed time before logging")
        assert not (await persisted()).get("prePost")

        await spoken("I’m done with the warm-up")
        await expect(status).to_contain_text("Review elapsed warm-up time?")
        assert (await persisted())["phaseTimer"]["status"] == "running"
        await spoken("confirm")
        await expect(status).to_contain_text("Review elapsed time")
        assert (await persisted())["phaseTimer"]["status"] == "review"
        await spoken("log warm-up for one minute")
        await spoken("confirm")
        await expect(phase).to_contain_text("Warm-up: 1 min")
        assert not (await persisted()).get("phaseTimer")

        await page.get_by_role("button", name="Add exercise", exact=True).click()
        await page.locator("#pickSafe").uncheck()
        await page.locator("#pickQ").fill("Barbell bench press")
        await page.locator('#pickList [data-pick="barbell-bench-press"]').first.click()
        # This planned fixture has one working set, a small rest period and a
        # four-minute cool-down. Keep the same Coach panel open at rest end.
        await page.evaluate("""async()=>{
          const workout=window.__rw.state.ACTIVE;
          workout.exercises[0].sets.splice(1);
          workout.exercises[0].target={...workout.exercises[0].target,rest:5};
          workout.phaseTargets={version:1,warmup:null,cooldown:4};
          await RWDB.put("kv","active",workout);
        }""")
        await page.reload()
        # Same manually guided workout: reload restores written guidance silently.
        await expect(status).to_be_visible()
        await expect(page.locator('[data-act="guideStart"]')).to_have_count(0)
        await expect(page.locator('[data-act="guideStop"]')).to_have_count(1)
        assert await page.evaluate("""() => {
          const s = window.__rw.state.S.settings;
          return s.guideSpoken === false && s.midWorkoutFeedback === false &&
            !window.bridgeMessages.some(m => ['guidedListen','guidedCue','audioSpeak','audioClip'].includes(m.type));
        }""")
        await page.get_by_role("button",name="Talk to Coach",exact=True).first.click()
        panel=page.get_by_role("dialog")
        panel_status=panel.locator("#liveCoachStatus")
        async def panel_voice(words):
            await panel.get_by_role("button",name="Tap to speak").click()
            await page.evaluate("""text=>{
                const msg=window.bridgeMessages.findLast(m=>m.type==="guidedListen");
                if(!msg||!String(msg.id).startsWith("voice-"))throw Error("No panel listening window");
                dispatchEvent(new CustomEvent("rw-guided-result",{detail:{id:msg.id,text}}));
            }""",words)
        await panel_voice("I did eight at one hundred and pounds")
        await expect(panel_status).to_contain_text("Nothing was added.")
        assert not (await persisted())["exercises"][0]["sets"][0]["done"]
        await panel_voice("I did eight at one hundred thirty-five pounds")
        await expect(panel_status).to_contain_text("135")
        await expect(panel_status).to_contain_text("Confirm or cancel")
        await panel_voice("confirm")
        await expect(panel_status).to_contain_text("Take")
        await expect(panel_status).to_contain_text("Rest is over. Working sets are done.",timeout=12000)
        await expect(panel_status).to_contain_text("planned cool-down")
        assert not (await persisted()).get("phaseTimer")
        assert "cooldown" not in (await persisted())["prePost"]
        await panel_voice("start cool-down")
        await expect(panel_status).to_contain_text("Start a 4-minute cool-down timer")
        await panel_voice("confirm")
        await expect(panel_status).to_contain_text("Cool-down timer started for 4 minutes")
        await panel.get_by_role("button",name="Close",exact=True).click()
        await expect(phase.locator("#phaseClock")).to_be_visible()
        await spoken("finish workout")
        await expect(status).to_contain_text("Finish the workout and save")
        await spoken("confirm")
        await expect(status).to_contain_text("Review or discard")
        assert (await persisted())["phaseTimer"]["phase"] == "cooldown"
        await spoken("skip cool-down")
        await spoken("confirm")
        await expect(phase).to_contain_text("Cool-down: skipped")
        await spoken("finish workout")
        await expect(status).to_contain_text("Finish the workout and save")
        await spoken("confirm")
        await expect(page.locator("#sheet")).to_contain_text("Workout complete")
        rows = await page.evaluate("()=>RWDB.all('sessions')")
        assert len(rows) == 1
        saved = rows[0][1]
        assert saved["setCount"] == 1 and saved["volumeLb"] == 1080
        assert saved["prePost"]["warmup"]["minutes"] == 1 and saved["prePost"]["cooldown"]["status"] == "skipped"
        assert "phaseTimer" not in saved and not errors, errors
        # A workout with no saved cool-down target still gets optional
        # guidance; finishing immediately remains allowed and records no phase.
        await page.evaluate("""async()=>{
          const s=await RWDB.get('kv','state');
          s.settings.guideAutoStart=false;
          await RWDB.put('kv','state',s);
          await RWDB.put('kv','active',{id:'undirected-cooldown',name:'Unplanned cool-down',
            start:Date.now()-60000,swaps:[],exercises:[{uid:'bench',exId:'barbell-bench-press',
              name:'Barbell bench press',kind:'strength',target:{sets:1,reps:8},
              sets:[{id:'one',t:'n',done:true,r:'8',w:'135',u:'lb'}]}]});
        }""")
        await page.reload()
        await page.goto(BASE+"/#train")
        await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
        await page.locator("#guideSpoken").uncheck()
        await page.locator("#guideEffort").uncheck()
        await page.locator("#guideStart").click()
        await expect(status).to_contain_text("Optional cool-down")
        current=await persisted()
        assert not current.get("phaseTimer") and not current.get("prePost")
        await _finish_tap(page, page.locator('[data-act="finishW"]').first)
        await expect(page.get_by_role("heading",name="Workout complete",exact=True)).to_be_visible()
        unplanned=await page.evaluate("()=>RWDB.get('sessions','undirected-cooldown')")
        assert unplanned["setCount"]==1 and not unplanned.get("prePost")
        offline = await browser.new_context(viewport={"width":390,"height":844})
        await offline.add_init_script(UNFOLD)
        cloud_requests=[]
        async def phase_route(r):
            url=r.request.url
            if not url.startswith(BASE+"/"): return await r.abort()
            if "/api/health" in url:
                return await r.fulfill(json={"ok":True,"ai":True,"provider":"openai","passcode":False})
            if r.request.method=="POST" and "/api/" in url:
                cloud_requests.append((url,r.request.post_data or ""))
                if url.endswith("/api/ai"): return await r.fulfill(json={"text":"Mock general answer."})
                return await r.abort()
            return await r.continue_()
        await offline.route("**/*",phase_route)
        await offline.add_init_script("""(() => {
          window.phaseSpeech = [];
          window.onlyRemoteVoice = false;
          window.RW_NATIVE = {guidedCoach:true};
          window.bridgeMessages = [];
          window.ReactNativeWebView = {postMessage:data=>window.bridgeMessages.push(JSON.parse(data))};
          const local = {name:"Installed test voice", lang:"en-US", localService:true};
          const remote = {name:"Remote test voice", lang:"en-US", localService:false, default:true};
          Object.defineProperty(window,"SpeechSynthesisUtterance",{value:class {constructor(text){this.text=text;}}, configurable:true});
          Object.defineProperty(window,"speechSynthesis",{value:{
            getVoices:()=>window.onlyRemoteVoice ? [remote] : [remote,local],
            speak:cue=>{window.phaseSpeech.push({text:cue.text,voice:cue.voice?.name||""});queueMicrotask(()=>cue.onend?.());},
            cancel:()=>{}
          }, configurable:true});
        })()""")
        phase_page=await offline.new_page()
        outbound=[]
        phase_page.on("request",lambda r: outbound.append(r.url) if "/api/ai" in r.url else None)
        await phase_page.goto(BASE)
        await phase_page.evaluate("()=>navigator.serviceWorker.ready")
        await phase_page.reload()
        await phase_page.get_by_role("button",name="Start blank workout",exact=True).click()
        await phase_page.get_by_role("button",name="Add exercise",exact=True).click()
        await phase_page.locator("#pickSafe").uncheck()
        await phase_page.locator("#pickQ").fill("Barbell bench press")
        await phase_page.locator('#pickList [data-pick="barbell-bench-press"]').first.click()
        await phase_page.evaluate("""async()=>{
          const {ACTIVE,S}=window.__rw.state;
          ACTIVE.phaseTargets={version:1,warmup:3,cooldown:null};ACTIVE.phaseActivities={version:1,warmup:"spin-bike-steady"};S.profile={...S.profile,equipment:[...new Set([...(S.profile?.equipment||[]),"bk"])],limits:[]};
          ACTIVE.warmupNote="Private fixture warm-up movements";
          S.settings.guideEffort=false;
          S.settings.deviceVoiceFallback=true;
          await RWDB.put("kv","active",ACTIVE);
          await RWDB.put("kv","state",S);
        }""")
        await offline.set_offline(True)
        await phase_page.reload()
        async def start_prescribed_voice(expected="planned warm-up"):
            await phase_page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await phase_page.get_by_role("button",name="Guided Coach options",exact=True).click()
            await phase_page.locator("#guideSpoken").check()
            await phase_page.locator("#guideEffort").uncheck()
            await phase_page.locator("#guideStart").click()
            await expect(phase_page.locator("#guidedStatus")).to_contain_text(expected)
        await start_prescribed_voice()
        played=await phase_page.evaluate("window.phaseSpeech")
        assert len(played)==1 and played[0]["voice"]=="Installed test voice", played
        # Current warm-up guidance names the planned movement and exact target.
        # The private note remains review-only and must never leak into spoken guidance.
        assert "stationary bike" in played[0]["text"] and "3 minutes" in played[0]["text"] and "Private fixture" not in played[0]["text"], played
        assert "start warm-up" in played[0]["text"] and "skip warm-up" in played[0]["text"], played
        await phase_page.evaluate("()=>{window.phaseSpeech=[]}")
        await phase_page.get_by_role("button",name="Talk to Coach",exact=True).first.click()
        private_panel=phase_page.get_by_role("dialog")
        async def read_saved_note(words="read my saved warm-up"):
            await private_panel.get_by_role("button",name="Tap to speak").click()
            await phase_page.evaluate("""text=>{
              const msg=window.bridgeMessages.findLast(m=>m.type==="guidedListen");
              dispatchEvent(new CustomEvent("rw-guided-result",{detail:{id:msg.id,text}}));
            }""",words)
            await expect(private_panel.locator("#liveCoachStatus")).to_contain_text("Your saved warm-up note says: Private fixture warm-up movements")
        await read_saved_note()
        played=await phase_page.evaluate("window.phaseSpeech")
        assert len(played)==1 and played[0]["voice"]=="Installed test voice", played
        assert "Private fixture warm-up movements" in played[0]["text"]
        # A remote-only OS voice must not read the private note, even when fallback is allowed.
        await phase_page.evaluate("()=>{window.phaseSpeech=[];window.onlyRemoteVoice=true}")
        await read_saved_note("what is my planned warm-up")
        assert not await phase_page.evaluate("window.phaseSpeech")
        await private_panel.get_by_role("button",name="Close",exact=True).click()
        await phase_page.evaluate("()=>{window.onlyRemoteVoice=false}")
        state=await phase_page.evaluate("()=>RWDB.get('kv','active')")
        assert not state.get("phaseTimer") and not state.get("prePost")
        await phase_page.get_by_role("button",name="End guidance").click()
        await phase_page.evaluate("()=>{window.phaseSpeech=[];window.onlyRemoteVoice=true}")
        await start_prescribed_voice()
        assert not await phase_page.evaluate("window.phaseSpeech")
        await phase_page.get_by_role("button",name="End guidance").click()
        await phase_page.evaluate("()=>{window.onlyRemoteVoice=false;window.__rw.state.S.settings.deviceVoiceFallback=false}")
        await start_prescribed_voice()
        assert not await phase_page.evaluate("window.phaseSpeech")
        await phase_page.get_by_role("button",name="End guidance").click()
        await phase_page.evaluate("""async()=>{
          const {ACTIVE,S}=window.__rw.state;
          S.settings.deviceVoiceFallback=true;
          ACTIVE.phaseTargets.cooldown=4;
          for(const exercise of ACTIVE.exercises) for(const set of exercise.sets) set.done=true;
          await RWDB.put("kv","active",ACTIVE);
          await RWDB.put("kv","state",S);
        }""")
        await phase_page.reload()
        await start_prescribed_voice("planned cool-down")
        played=await phase_page.evaluate("window.phaseSpeech")
        assert len(played)==1 and played[0]["voice"]=="Installed test voice", played
        assert "4 minutes" in played[0]["text"] and "planned cool-down" in played[0]["text"]
        assert not await phase_page.evaluate("()=>window.__rw.state.ACTIVE.phaseTimer")
        assert not outbound,outbound
        # With cloud voice available and consented, the private command still never goes online.
        await offline.set_offline(False)
        await phase_page.evaluate("""async()=>{
          const {ACTIVE,S}=window.__rw.state;
          Object.assign(S.settings,{aiConsent:true,aiConsentProvider:"openai",liveVoiceConsent:false,deviceVoiceFallback:true,guideAutoStart:false});
          for(const exercise of ACTIVE.exercises) for(const set of exercise.sets) set.done=false;
          await RWDB.put("kv","active",ACTIVE);
          await RWDB.put("kv","state",S);
        }""")
        await phase_page.reload()
        await phase_page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await phase_page.get_by_role("button",name="Guided Coach options",exact=True).click()
        await phase_page.locator("#guideSpoken").uncheck()
        await phase_page.locator("#guideEffort").uncheck()
        await phase_page.locator("#guideStart").click()
        await expect(phase_page.locator("#guidedStatus")).to_contain_text("planned warm-up")
        await phase_page.get_by_role("button",name="Talk to Coach",exact=True).first.click()
        await expect(private_panel.get_by_role("button",name="Start live voice")).to_be_enabled()
        await read_saved_note()
        played=await phase_page.evaluate("window.phaseSpeech")
        assert len(played)==1 and played[0]["voice"]=="Installed test voice", played
        assert not cloud_requests,cloud_requests
        await private_panel.get_by_role("button",name="Close",exact=True).click()
        await phase_page.evaluate("()=>{window.phaseSpeech=[];window.__rw.state.S.settings.deviceVoiceFallback=false}")
        await phase_page.get_by_role("button",name="Talk to Coach",exact=True).first.click()
        await read_saved_note("what is my saved warm-up")
        assert not cloud_requests and not await phase_page.evaluate("window.phaseSpeech")
        await private_panel.get_by_role("button",name="Close",exact=True).click()
        # A cached version of the panel without the private playback capability receives no note.
        await phase_page.evaluate("""()=>{
          window.__rw.state.S.settings.deviceVoiceFallback=true;
          const original=RWLiveCoach.open;
          RWLiveCoach.open=options=>{
            const cmd=options.commandTurn;
            return original({...options,commandTurn:(text,signal)=>cmd(text,signal)});
          };
        }""")
        await phase_page.get_by_role("button",name="Talk to Coach",exact=True).first.click()
        await private_panel.get_by_role("button",name="Tap to speak").click()
        await phase_page.evaluate("""()=>{
          const msg=window.bridgeMessages.findLast(m=>m.type==="guidedListen");
          dispatchEvent(new CustomEvent("rw-guided-result",{detail:{id:msg.id,text:"read my saved warm-up"}}));
        }""")
        await expect(private_panel.locator("#liveCoachStatus")).to_have_text("Open the warm-up card in Plan to see the saved note.")
        assert not cloud_requests and not await phase_page.evaluate("window.phaseSpeech")
        await private_panel.get_by_role("button",name="Tap to speak").click()
        await phase_page.evaluate("""()=>{
          const msg=window.bridgeMessages.findLast(m=>m.type==="guidedListen");
          dispatchEvent(new CustomEvent("rw-guided-result",{detail:{id:msg.id,text:"edit my workout"}}));
        }""")
        await expect(private_panel.locator("#liveCoachStatus")).to_contain_text("For today, open Plan")
        assert not cloud_requests and not await phase_page.evaluate("window.phaseSpeech")
        await private_panel.get_by_role("button",name="Close",exact=True).click()
        await phase_page.goto(BASE+"/#coach")
        await phase_page.locator("#coachIn").fill("read my saved warm-up")
        await phase_page.get_by_role("button",name="Send",exact=True).click()
        await expect(phase_page.locator("#chat .a").last).to_contain_text("Your saved warm-up note says: Private fixture warm-up movements")
        assert not cloud_requests
        before_edit=await phase_page.evaluate("async()=>JSON.stringify(await RWDB.get('kv','active'))")
        await phase_page.locator("#coachIn").fill("Edit my workout")
        await phase_page.get_by_role("button",name="Send",exact=True).click()
        edit_picker=phase_page.get_by_role("dialog",name="Choose a workout to edit")
        await expect(edit_picker.get_by_role("button",name="Edit the workout in progress",exact=False)).to_be_visible()
        await expect(edit_picker.get_by_role("link",name="Open a completed workout",exact=False)).to_have_attribute("href","#history")
        await expect(edit_picker.get_by_role("link",name="Edit a planned workout",exact=False)).to_have_attribute("href","#plan")
        await edit_picker.get_by_role("button",name="Edit the workout in progress",exact=False).click()
        await expect(phase_page.get_by_role("dialog",name="Adjust today")).to_be_visible()
        await expect(phase_page).to_have_url(BASE+"/#train")
        await phase_page.keyboard.press("Escape")
        await phase_page.get_by_role("button",name="Voice check-in",exact=True).click()
        await phase_page.evaluate("""()=>{
          const msg=window.bridgeMessages.findLast(m=>m.type==="guidedListen");
          dispatchEvent(new CustomEvent("rw-guided-result",{detail:{id:msg.id,text:"Hey Coach, edit my past workout"}}));
        }""")
        await expect(edit_picker.get_by_role("link").first).to_contain_text("Open a completed workout")
        await edit_picker.get_by_role("link").first.click()
        await expect(phase_page.get_by_role("heading",name="History",exact=True)).to_be_visible()
        assert before_edit==await phase_page.evaluate("async()=>JSON.stringify(await RWDB.get('kv','active'))")
        assert not cloud_requests
        await phase_page.goto(BASE+"/#coach")
        await phase_page.locator("#coachIn").fill("Which workouts have I been doing lately?")
        await phase_page.get_by_role("button",name="Send",exact=True).click()
        await expect(phase_page.get_by_text("Mock general answer.",exact=True)).to_be_visible()
        assert len(cloud_requests)==1 and all("Private fixture" not in payload for _,payload in cloud_requests), cloud_requests
        async def ramp_seed(mode):
            await page.evaluate("""async mode=>{
              const S=window.__rw.state.S,now=Date.now();
              Object.assign(S.settings,{bar:45,plates:[45,25,10,5,2.5],guideAutoStart:false,guideEffort:false});
              await RWDB.put('kv','state',S);
              const make=(uid,w)=>({uid,exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',
                target:{sets:1,reps:8,rest:60},sets:[{id:'working-'+uid,t:'n',done:false,r:'8',w,u:'lb'}]});
              const A={id:'ramp-'+mode,name:'Ramp fixture',start:now-60000,swaps:[],
                exercises:[make('first','135'),make('second','185')],
                equipmentToday:{version:1,available:['bb','bn','rk']},
                prePost:{version:1,warmup:{status:'performed',minutes:3,at:now-5000,category:'general'}}};
              if(mode==='custom')A.exercises[0].sets.unshift({id:'custom',t:'w',done:false,w:'65',u:'lb',r:'5'});
              if(mode==='pending'){delete A.prePost;A.phaseTimer={version:1,phase:'warmup',target:180,elapsed:0,status:'running',startedAt:now};}
              if(mode==='equipment')A.equipmentToday={version:1,available:['db']};
              if(mode==='second')Object.assign(A.exercises[0].sets[0],{done:true,at:now-6500});
              await RWDB.put('kv','active',A);
            }""",mode)
            await page.goto(BASE+"/#train")
            await page.reload()
            await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
            await page.locator("#guideSpoken").uncheck()
            await page.locator("#guideEffort").uncheck()
            await page.locator("#guideStart").click()
            await expect(status).to_be_visible()

        await ramp_seed("normal")
        before_ramp=await persisted()
        offer=page.get_by_role("button",name="Review warm-up sets for Barbell bench press",exact=True)
        await expect(offer).to_have_count(1)
        await expect(offer).to_have_attribute("data-exercise","first")
        await offer.click()
        ramp=page.get_by_role("dialog",name="Confirm today’s working weight")
        await expect(ramp).to_contain_text("135 lb")
        await expect(ramp).not_to_contain_text("185 lb")
        await expect(ramp).to_contain_text("45 lb × 8")
        await expect(ramp).to_contain_text("not your available inventory")
        assert await persisted()==before_ramp
        await ramp.get_by_role("button",name="Cancel",exact=True).click()
        assert await persisted()==before_ramp
        await offer.click()
        await page.evaluate("""()=>{
          const real=RWDB.compareAndPutActive;
          RWDB.compareAndPutActive=async (expected,next,options)=>{
            RWDB.compareAndPutActive=real;
            if(options?.expectedWarmupState){
              const s=await RWDB.get('kv','state');
              s.settings.plates=[25,5];await RWDB.put('kv','state',s);
            }
            return real(expected,next,options);
          };
        }""")
        await ramp.get_by_role("button",name="Confirm and add warm-up sets",exact=True).click()
        await expect(page.locator(".toast")).to_contain_text("Workout or equipment changed")
        assert await persisted()==before_ramp

        await ramp_seed("normal")
        before_ramp=await persisted()
        await offer.click()
        await ramp.get_by_role("button",name="Confirm and add warm-up sets",exact=True).click()
        await expect(ramp).not_to_be_visible()
        after_ramp=await persisted()
        additions=after_ramp["exercises"][0]["sets"][:-1]
        assert [(w["w"],w["u"],w["r"]) for w in additions]==[(45,"lb",8),(60,"lb",5),(85,"lb",3),(105,"lb",2)],additions
        assert len({w["id"] for w in additions})==4 and all(w["t"]=="w" and w["done"] is False for w in additions)
        assert after_ramp=={**before_ramp,"exercises":[
            {**before_ramp["exercises"][0],"sets":additions+before_ramp["exercises"][0]["sets"]},
            before_ramp["exercises"][1]]}
        await expect(offer).to_have_count(0)
        await typed("what's next")
        await expect(status).to_contain_text("warm-up set")
        await expect(status).to_contain_text("45")
        assert await persisted()==after_ramp
        for mode in ("custom","pending","equipment"):
            await ramp_seed(mode)
            await expect(offer).to_have_count(0)
            row=await persisted()
            assert row["exercises"][1]["sets"][0]["w"]=="185" and row["exercises"][0]["sets"][-1]["w"]=="135"
        await ramp_seed("second")
        await expect(offer).to_have_attribute("data-exercise","second")
        await offer.click()
        await expect(ramp).to_contain_text("185 lb")
        await ramp.get_by_role("button",name="Cancel",exact=True).click()
        # Optional lift steps are independent of the workout's phase/timers,
        # another lift and their actual set records.
        await ramp_seed("normal")
        await page.evaluate("""async()=>{
          const w=await RWDB.get('kv','active');
          w.exercises[1].exId='barbell-back-squat';w.exercises[1].name='Barbell back squat';
          w.equipmentToday={version:1,available:['bb','bn','bk','rw']};
          delete w.phaseTimer;delete w.restEnd;delete w.restPausedMs;
          await RWDB.put('kv','active',w);
        }""")
        await page.reload()
        lift_button=page.get_by_role("button",name="Options for Barbell bench press",exact=True).first
        await lift_button.click()
        await page.get_by_role("button",name="Edit optional warm-up steps",exact=True).click()
        editor=page.get_by_role("dialog",name="Edit Barbell bench press warm-up steps")
        await editor.get_by_label("Activity 1",exact=True).select_option("spin-bike-steady")
        await editor.get_by_label("Step 1 planned minutes",exact=True).fill("2")
        await editor.get_by_label("Activity 2",exact=True).select_option("rowing-machine-steady")
        await editor.get_by_label("Step 2 planned minutes",exact=True).fill("3")
        before_lift=await persisted()
        await editor.get_by_role("button",name="Review steps",exact=True).click()
        review=page.get_by_role("dialog",name="Review Barbell bench press warm-up")
        await expect(review).to_contain_text("2 min easy stationary bike")
        await expect(review).to_contain_text("3 min easy rowing machine")
        assert await persisted()==before_lift
        await review.get_by_role("button",name="Save for this workout").click()
        await expect(page.locator(".toast")).to_contain_text("saved for this lift only")
        saved_lift=await persisted()
        assert saved_lift!=before_lift
        assert saved_lift["exercises"][0]["sets"]==before_lift["exercises"][0]["sets"]
        assert saved_lift["exercises"][1:]==before_lift["exercises"][1:]
        assert {k:v for k,v in saved_lift.items() if k!="exercises"}=={k:v for k,v in before_lift.items() if k!="exercises"}
        view=page.get_by_role("button",name="View optional warm-up steps",exact=True)
        await expect(view).to_have_count(1)
        await view.click()
        steps=page.get_by_role("dialog",name="Barbell bench press warm-up steps")
        await expect(steps).to_contain_text("Start each countdown yourself. Nothing is logged.")
        await steps.get_by_role("button",name="Close steps").click()
        await page.locator(".toast").get_by_role("button",name="Undo",exact=True).click()
        await expect(view).to_have_count(0)
        assert await persisted()==before_lift

        # Reopen the exact saved recipe as a separate fixture. Completing and
        # closing guide timers must never write phase records or workout sets.
        await page.clock.install()
        await page.evaluate("""async draft=>{
          const state=await RWDB.get('kv','state');state.settings.sound=true;
          await RWDB.put('kv','state',state);
          await RWDB.put('kv','active',draft);
        }""",saved_lift)
        await page.reload()
        await view.click()
        await expect(steps).to_contain_text("2 min easy stationary bike")
        await expect(steps).to_contain_text("3 min easy rowing machine")
        await expect(steps.get_by_role("timer",name="Step time left")).to_have_count(0)
        await steps.get_by_role("button",name="Start steps",exact=True).click()
        await expect(steps).to_contain_text("Step 1 of 2")
        assert await persisted()==saved_lift
        await steps.get_by_role("button",name="Start step timer",exact=True).click()
        await expect(steps.get_by_role("timer",name="Step time left")).to_contain_text("2:00")
        await page.clock.fast_forward(15000)
        await steps.get_by_role("button",name="Pause step timer",exact=True).click()
        clock=steps.get_by_role("timer",name="Step time left")
        frozen=await clock.inner_text()
        assert frozen in ("1:45","1:44"),frozen
        await expect(steps).to_contain_text("Step timer paused.")
        await page.clock.fast_forward(125000)
        await expect(clock).to_have_text(frozen)
        assert await page.evaluate("()=>window.liftPhaseTones")==[]
        assert await persisted()==saved_lift
        await steps.get_by_role("button",name="Resume step timer",exact=True).click()
        await expect(clock).to_have_text(frozen)
        await page.clock.fast_forward(103000)
        assert await page.evaluate("()=>window.liftPhaseTones")==[]
        await page.clock.fast_forward(3000)
        await expect(steps).to_contain_text("Step time is up.")
        await expect(steps).to_contain_text("BeyondRep started the in-app chime.")
        assert await page.evaluate("()=>window.liftPhaseTones")==[660]
        assert await persisted()==saved_lift
        await steps.get_by_role("button",name="Next step",exact=True).click()
        await expect(steps).to_contain_text("Step 2 of 2")
        await steps.get_by_role("button",name="Start step timer",exact=True).click()
        await expect(steps.get_by_role("timer",name="Step time left")).to_contain_text("3:00")
        await steps.get_by_role("button",name="Pause step timer",exact=True).click()
        await expect(steps.get_by_role("button",name="Resume step timer",exact=True)).to_be_visible()
        await steps.get_by_role("button",name="Close steps").click()
        await view.click()
        await steps.get_by_role("button",name="Start steps",exact=True).click()
        await expect(steps.get_by_role("button",name="Resume step timer",exact=True)).to_be_hidden()
        await steps.get_by_role("button",name="Close steps").click()
        await page.clock.fast_forward(181000)
        assert await page.evaluate("()=>window.liftPhaseTones")==[660]
        assert await persisted()==saved_lift

        # Cross-window updates are normally deferred while this sheet is open.
        # An exact paused timer must still disappear as soon as ownership changes.
        await view.click()
        await steps.get_by_role("button",name="Start steps",exact=True).click()
        await steps.get_by_role("button",name="Start step timer",exact=True).click()
        await steps.get_by_role("button",name="Pause step timer",exact=True).click()
        writer=await page.context.new_page()
        await writer.route("**/author-step-peer",lambda r:r.fulfill(content_type="text/html",body='<script src="/db.js"></script>'))
        await writer.goto(BASE+"/author-step-peer")
        peer={**saved_lift,"id":"peer-replacement-owned"}
        await writer.evaluate("row=>RWDB.put('kv','active',row)",peer)
        await expect(steps).to_contain_text("The workout or its guidance changed.")
        await expect(steps.get_by_role("button",name="Resume step timer",exact=True)).to_have_count(0)
        await page.clock.fast_forward(125000)
        assert await page.evaluate("()=>window.liftPhaseTones")==[660]
        assert await persisted()==peer
        await steps.get_by_role("button",name="Close steps").click()
        await writer.evaluate("row=>RWDB.put('kv','active',row)",saved_lift)
        await writer.close()
        await page.goto(BASE+"/#coach")
        await page.reload()
        await page.locator("#coachIn").fill("Resume the step timer")
        await page.get_by_role("button",name="Send",exact=True).click()
        await expect(page.locator("#chat")).to_contain_text("Open the exact phase steps before controlling a step timer.")
        assert await persisted()==saved_lift
        await page.locator("#coachIn").fill("Show warm-up steps for Barbell bench press")
        await page.get_by_role("button",name="Send",exact=True).click()
        await expect(steps).to_contain_text("2 min easy stationary bike")
        await expect(steps).to_contain_text("3 min easy rowing machine")
        await expect(steps.get_by_role("timer",name="Step time left")).to_have_count(0)
        await steps.get_by_role("button",name="Close steps").click()
        await page.locator("#coachIn").fill("Show warm-up steps for Barbell back squat")
        await page.get_by_role("button",name="Send",exact=True).click()
        await expect(page.locator("#chat")).to_contain_text("couldn’t find available steps for one exact lift")
        assert await persisted()==saved_lift
        assert not errors,errors

        for mode in ("cooldown","panel","feedback","feedback-skip","remaining"):
            await natural_interval_offers_optional_cooldown(browser,mode)
        for handoff in ("saved","skip","stale","no-routine","no-installed-voice","music"):
            await steady_start_shortcut(browser,handoff=handoff)
        await steady_start_shortcut(browser,direct_stop=True)
        await steady_start_shortcut(browser)
        await steady_start_shortcut(browser,natural=True)
        await complete_shortcut_journey(browser)
        await complete_shortcut_journey(browser,close_preflight=True)
        await complete_shortcut_journey(browser,interrupt_journey=True)
        await complete_shortcut_journey(browser,local_music=True)
        await authored_phase_shortcut_steps(browser)
        await authored_phase_shortcut_steps(browser,warmup=True)
        for stale_edit in ("timer-canceled","cursor-roundtrip"):
            for focused in (False,True):
                await authored_phase_shortcut_steps(browser,stale_guide_edit=stale_edit,focused=focused)
        for private_mode in ("navigation","hidden","stale","focused-previous"):
            await authored_phase_shortcut_steps(browser,warmup=True,private_steps=private_mode)
        await authored_phase_shortcut_steps(browser,warmup=True,after_work=True)
        await authored_phase_shortcut_steps(browser,another_timer=True)
        for bookmark in ("resume","close","changed","expired"):
            await authored_phase_shortcut_steps(browser,cooldown_bookmark=bookmark)
        for peer_step in ("control","intensity","off","active","held","unknown","restrictions","media","local-off"):
            await authored_phase_shortcut_steps(browser,peer_step=peer_step)
        for whole_phase in ("benign","off","held","cooldown-off","local-off"):
            await whole_phase_peer_chime(browser,whole_phase)
        for another_lift in (False,True):
            await final_set_with_existing_feedback(browser, another_lift)
        await browser.close()
    print("PASS Chromium: offline guided phases, final set and cool-down in the open Coach panel, explicit confirmation and saved totals")


asyncio.run(main())
