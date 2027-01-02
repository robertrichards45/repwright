"""Exercise-level and private workout feedback require a committed write."""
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


BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
CHROMIUM = os.environ.get("REPWRIGHT_CHROMIUM")

async def repeat_and_acknowledge_working_set_feedback(browser, selected_unavailable=False, lost_feedback_ack=False):
    ctx=await browser.new_context(viewport={"width":390,"height":844},is_mobile=True,service_workers="block")
    posts=[]
    async def no_provider(r):
        if not r.request.url.startswith(BASE+"/") or r.request.method!="GET":
            posts.append(r.request.url)
            return await r.abort()
        if r.request.url.endswith("/api/health"):
            return await r.fulfill(json={"ok":True,"ai":False,"passcode":False})
        return await r.continue_()
    await ctx.route("**/*",no_provider)
    await ctx.add_init_script("""
      window.RW_NATIVE={platform:'ios',guidedCoach:true};
      window.checkIns=[]; window.receiptAudio=[]; window.invalidCheckIns=[];
      window.ReactNativeWebView={postMessage(raw){const m=JSON.parse(raw);
        if(m.type!=='guidedListen')return;
        if(typeof m.id!=='string'){invalidCheckIns.push(m);return;}checkIns.push(m.id);
      }};
      window.SpeechSynthesisUtterance=class{constructor(text){this.text=text}};
      Object.defineProperty(window,'speechSynthesis',{value:{getVoices(){return [{name:'Offline',lang:'en-US',localService:true}];},
        cancel(){},speak(u){receiptAudio.push(u.text);queueMicrotask(()=>u.onend?.());}
      }});
      window.answer=(id,text)=>dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text}}));
    """)
    page=await ctx.new_page()
    await page.goto(BASE+"/#train")
    await expect(page.get_by_role("button",name="Blank workout",exact=True)).to_be_visible()
    await page.evaluate("""async unavailable=>{
      const s=window.__rw.state.S; s.voiceEngine=unavailable?'coral':'device';
      Object.assign(s.settings,{guideAutoStart:false,guideQuiet:false,midWorkoutFeedback:true,guideEffort:true,guideEachSetFeedback:true,guideSpoken:true,
        guidedWarmupOffer:false,deviceVoiceFallback:true,deviceRoutineReadback:true,coachMicMuted:false});
      const now=Date.now();
      const sets=Array.from({length:3},(_,i)=>({id:'set'+(i+1),t:'n',r:'8',w:'135',u:'lb',done:false}));
      await RWDB.put('kv','state',s);
      await RWDB.put('kv','active',{id:'repeat-effort',name:'Workout',start:now-10000,swaps:[],
        exercises:[{uid:'bench',exId:'barbell-bench-press',kind:'strength',name:'Barbell bench press',
          target:{sets:3,reps:8,rest:60},sets}]});
    }""",selected_unavailable)
    await page.reload()
    await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
    await page.locator("#guideStart").click()
    status=page.locator("#guidedStatus")
    read=lambda:page.evaluate("()=>RWDB.get('kv','active')")
    await page.locator('[data-act=doneSet][data-ei="0"][data-si="0"]').click()
    first_note="It felt okay"
    rating={"note":first_note,"effort":"right","stoppedEarly":False}
    if selected_unavailable:
        await expect(status).to_contain_text("Coach couldn’t play that check-in. Nothing was saved yet.")
        assert await page.evaluate("()=>checkIns.length===0&&receiptAudio.length===0")
        await page.get_by_role("button",name="Voice check-in",exact=True).click()
    await expect(status).to_contain_text("Listening for your feedback")
    first=await page.evaluate("()=>checkIns.at(-1)")
    before=await read()
    await page.evaluate("([id,note])=>{window.firstFeedbackAt=Date.now();answer(id,note);}",[first,first_note])
    await expect(status).to_contain_text("Saved feedback for Barbell bench press, set 1.")
    before["exercises"][0]["sets"][0]["feedback"]=rating
    assert await read()==before
    if selected_unavailable:
        assert await page.evaluate("()=>receiptAudio.length===0")
    else:
        await page.wait_for_function("()=>receiptAudio.includes('Feedback saved.')")
        await page.get_by_role("button",name="Voice check-in",exact=True).click()
        await expect(status).to_contain_text("Listening for one command")
        await page.evaluate("""note=>{
          const real=Date.now;
          Date.now=()=>firstFeedbackAt+400;
          try{answer(checkIns.at(-1),note);}finally{Date.now=real;}
        }""",first_note)
        await expect(status).to_contain_text("That sounded like my own voice")
        assert await read()==before
        await page.locator('[data-act=doneSet][data-ei="0"][data-si="1"]').click()
        await expect(status).to_contain_text("Listening for your feedback")
        second=await page.evaluate("()=>checkIns.at(-1)")
        assert second!=first
        before=await read()
        await page.evaluate("id=>answer(id,'That set felt too hard')",first)
        assert await read()==before
        # Keep the transcript interval inside the global two-second guard,
        # regardless of how slowly CI dispatched the two separate set taps.
        await page.evaluate("""([id,note])=>{
          const realNow=Date.now;
          Date.now=()=>firstFeedbackAt+500;
          try{answer(id,note);}finally{Date.now=realNow;}
        }""",[second,first_note])
        await expect(status).to_contain_text("Saved feedback for Barbell bench press, set 2.")
        before["exercises"][0]["sets"][1]["feedback"]=rating
        assert await read()==before
        await page.wait_for_function("()=>receiptAudio.filter(x=>x==='Feedback saved.').length===2")
        await page.locator('[data-act=doneSet][data-ei="0"][data-si="2"]').click()
        await expect(status).to_contain_text("Listening for your feedback")
        before=await read()
        await page.evaluate("""commit=>{
          const write=RWDB.compareAndPutActive;
          RWDB.compareAndPutActive=async(...args)=>{
            RWDB.compareAndPutActive=write;
            if(commit){if(!await write(...args))throw Error('fixture write failed');throw Error('fixture lost acknowledgement');}
            return true;
          };
          answer(checkIns.at(-1),'Okay');
        }""",lost_feedback_ack)
        await expect(status).to_contain_text("couldn’t verify whether that set feedback saved")
        if lost_feedback_ack:
            before["exercises"][0]["sets"][2]["feedback"]={"note":"Okay","effort":"right","stoppedEarly":False}
            await expect(page.get_by_text("Retry save",exact=False)).to_have_count(0)
        assert await read()==before
        assert await page.evaluate("()=>receiptAudio.filter(x=>x==='Feedback saved.').length===2")
    assert await page.evaluate("()=>invalidCheckIns.length===0")
    await page.reload()
    assert await read()==before and not posts
    await ctx.close()

async def same_turn_selected_feedback_receipt(browser, result):
    ctx=await browser.new_context(viewport={"width":390,"height":844},is_mobile=True,service_workers="block")
    requests=[]
    allowed={"How did that set feel? Too easy, about right, too hard, or say skip.":b"Q",
      "Feedback saved.":b"S","Check Plan to confirm your feedback.":b"F",
      "How did that exercise feel overall? Tell me what went well or why you stopped, or say skip.":b"O"}
    async def mocked_route(r):
        if not r.request.url.startswith(BASE+"/"):
            raise AssertionError("Unexpected external request")
        if r.request.url.endswith("/api/health"):
            return await r.fulfill(json={"ok":True,"ai":True,"provider":"openai","guidedCueLookup":True})
        if r.request.url.endswith("/api/guided-voice"):
            body=r.request.post_data_json
            requests.append(body)
            if body["text"] in allowed and not (result=="miss" and body["text"]=="Feedback saved."):
                return await r.fulfill(body=allowed[body["text"]],content_type="audio/mpeg")
            return await r.fulfill(status=404,body="")
        if r.request.method!="GET":
            raise AssertionError("Unexpected write or provider request")
        return await r.continue_()
    await ctx.route("**/*",mocked_route)
    await ctx.add_init_script("""
      window.RW_NATIVE={platform:'ios',guidedCoach:true};
      window.receiptMessages=[];window.selectedCue=[];window.osSpeech=[];window.snapshots=[];
      window.ReactNativeWebView={postMessage(raw){const m=JSON.parse(raw);
        if(m.type==='guidedListen'&&typeof m.id!=='string')throw Error('invalid native capture id');
        receiptMessages.push(m);
      }};
      window.SpeechSynthesisUtterance=class{constructor(text){this.text=text;}};
      Object.defineProperty(window,'speechSynthesis',{value:{getVoices(){return [{name:'Offline',lang:'en-US',localService:true}];},
        speak(x){osSpeech.push(x.text);queueMicrotask(()=>x.onend?.());},cancel(){}
      }});
      window.AudioContext=class {
        constructor(){this.state='running';this.currentTime=0;this.destination={};}
        resume(){return Promise.resolve();}
        decodeAudioData(buf){return Promise.resolve({duration:.2,key:String.fromCharCode(new Uint8Array(buf)[0])});}
        createBufferSource(){return {connect(){},disconnect(){},stop(){},start(){
          const key=this.buffer.key;
          selectedCue.push(key);
          snapshots.push(RWDB.get('kv','active'));
          if(key==='S'&&window.holdReceipt){window.endReceipt=()=>this.onended?.();return;}
          setTimeout(()=>this.onended?.(),0);
        }};}
      };
    """)
    page=await ctx.new_page()
    await page.clock.install()
    await page.goto(BASE+"/#train")
    await expect(page.get_by_role("button",name="Blank workout",exact=True)).to_be_visible()
    await page.evaluate("""async final=>{
      const s=window.__rw.state.S;s.voiceEngine='coral';
      Object.assign(s.settings,{guideAutoStart:false,guideQuiet:false,midWorkoutFeedback:true,guideEffort:true,guideEachSetFeedback:true,guideSpoken:true,
        guidedWarmupOffer:false,deviceVoiceFallback:true,deviceRoutineReadback:true,coachMicMuted:false,
        aiConsent:true,aiConsentProvider:'openai'});
      const now=Date.now(), sets=Array.from({length:final?1:2},(_,i)=>({id:'set'+(i+1),t:'n',r:'8',w:'135',u:'lb',done:false}));
      await RWDB.put('kv','state',s);
      await RWDB.put('kv','active',{id:'selected-feedback-receipt',name:'Private workout',start:now-10000,swaps:[],
        exercises:[{uid:'bench',exId:'barbell-bench-press',kind:'strength',name:'Barbell bench press',
          target:{sets:sets.length,reps:8,rest:60},sets}]});
    }""",result=="final")
    await page.reload()
    if result!="final":
        # Keep the client cache actually cold even if a slow CI worker
        # takes more than four wall-clock seconds to answer the question.
        await page.evaluate("""()=>{
          const schedule=window.setTimeout.bind(window);
          window.setTimeout=(fn,ms,...args)=>schedule(fn,
            ms===4000&&String(fn).includes("preloadScopeAllowed")?60000:ms,...args);
        }""")
    await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
    await page.locator("#guideStart").click()
    if result=="final":
        await page.clock.run_for(4150)
        await page.wait_for_function("()=>window.__rw.state.S.settings.guideSpoken")
        for _ in range(20):
            if any(x["text"]=="Set logged." and x.get("cacheOnly") for x in requests):
                break
            await asyncio.sleep(.025)
        assert any(x["text"]=="Set logged." and x.get("cacheOnly") for x in requests)
        await page.evaluate("()=>{window.holdReceipt=true;}")
    await page.locator('[data-act=doneSet][data-ei="0"][data-si="0"]').click()
    status=page.locator("#guidedStatus")
    await expect(status).to_contain_text("Listening for your feedback")
    assert await page.evaluate("()=>selectedCue")==["Q"]
    before=await page.evaluate("()=>RWDB.get('kv','active')")
    if result=="unverified":
        await page.evaluate("""()=>{
            const compare=RWDB.compareAndPutActive;
            RWDB.compareAndPutActive=async()=>{RWDB.compareAndPutActive=compare;return true;};
        }""")
    request_count=len(requests)
    await page.evaluate("""()=>{
      const {id}=receiptMessages.findLast(x=>x.type==='guidedListen');
      dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text:'It felt okay'}}));
    }""")
    if result=="unverified":
        await expect(status).to_contain_text("I couldn’t verify whether that set feedback saved")
        await page.wait_for_function("()=>selectedCue.includes('F')")
    else:
        await expect(status).to_contain_text("Saved feedback for Barbell bench press, set 1.")
        before["exercises"][0]["sets"][0]["feedback"]={"note":"It felt okay","effort":"right","stoppedEarly":False}
        if result in ("cached","final"):
            await page.wait_for_function("()=>selectedCue.includes('S')")
        else:
            await page.clock.run_for(1000)
    expected_line="Check Plan to confirm your feedback." if result=="unverified" else "Feedback saved."
    after=requests[request_count:]
    if result=="final":
        assert after==[],after  # The initial preload already supplied the exact receipt.
    else:
        assert len(after)==1 and after[0]["cacheOnly"] is True and after[0]["text"]==expected_line and after[0]["voice"]=="coral",after
    assert "It felt okay" not in str(requests)
    assert await page.evaluate("()=>selectedCue")==(["Q","F"] if result=="unverified" else ["Q","S"] if result in ("cached","final") else ["Q"])
    assert await page.evaluate("()=>osSpeech")==[]
    assert await page.evaluate("()=>RWDB.get('kv','active')")==before
    if result!="miss":
        assert await page.evaluate("()=>snapshots.at(-1)")==before
    if result=="final":
        assert await page.evaluate("()=>receiptMessages.filter(x=>x.type==='guidedListen').length")==1
        await page.evaluate("()=>endReceipt()")
        await page.wait_for_function("()=>selectedCue.includes('O')")
        assert await page.evaluate("()=>selectedCue")==["Q","S","O"]
    await ctx.close()

async def anchored_automatic_effort(browser, assisted_only=False, recovery_only=False, exact_final_only=False, watchdog_only=False):
    """Recognized native replies are accepted only in the exact open effort prompt."""
    ctx=await browser.new_context(viewport={"width":390,"height":844},is_mobile=True,service_workers="block")
    posts=[]
    async def no_provider(r):
        if r.request.method!="GET":
            posts.append(r.request.url)
            return await r.abort()
        if not r.request.url.startswith(BASE+"/"):
            return await r.abort()
        if r.request.url.endswith("/api/health"):
            return await r.fulfill(json={"ok":True,"ai":False,"passcode":False})
        return await r.continue_()
    await ctx.route("**/*",no_provider)
    bridge_fixture="""
      window.RW_NATIVE={guidedCoach:true};
      window.effortMic=[];window.effortSpoken=[];
      window.ReactNativeWebView={postMessage(raw){effortMic.push(JSON.parse(raw));}};
      window.SpeechSynthesisUtterance=class{constructor(text){this.text=text;}};
      Object.defineProperty(window,'speechSynthesis',{value:{getVoices(){return[{name:'Offline fixture',lang:'en-US',localService:true}]},
        cancel(){},speak(utterance){effortSpoken.push(utterance.text);setTimeout(()=>{if(window.fixtureFinalPlaybackFails&&/How did that set feel/.test(utterance.text))utterance.onerror?.();else utterance.onend?.();},0);}
      }});
      window.effortReply=(id,text)=>dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text}}));
    """
    if watchdog_only in ("audible","editor","quiet-native","quiet-native-silence","quiet-native-expired"):
        bridge_fixture=bridge_fixture.replace("guidedCoach:true","guidedCoach:true,platform:'ios',coachWake:true")
    await ctx.add_init_script(bridge_fixture)
    page=await ctx.new_page()
    if watchdog_only: await page.clock.install()
    page.set_default_timeout(8000)
    errors=[]
    page.on("pageerror",lambda e:errors.append(str(e)))
    await page.goto(BASE+"/#today")
    await page.get_by_role("button",name="Start blank workout",exact=True).wait_for()
    status=page.locator("#guidedStatus")
    read=lambda:page.evaluate("()=>RWDB.get('kv','active')")
    assisted_case=[("assisted-final","This exercise felt good",True)]
    recovery_case=[(f"exercise-draft-shortcut{suffix}","This exercise felt hard",True) for suffix in ("","-stale","-optout")]
    exact_final_case=[("final-pair","This exercise felt good",True)]
    for mode, phrase, should_save in recovery_case if recovery_only else assisted_case if assisted_only else exact_final_case if exact_final_only else assisted_case+recovery_case+[
        ("set","I left my keys in the locker",False),
        ("exercise","This exercise felt good, but my boss called",False),
        ("set","This exercise felt good",False),
        ("exercise","This set felt good",False),
        ("set","This set felt good",True),
        ("exercise","This exercise felt good",True),
        ("exercise","I stopped four minutes early",False),
        ("final-pair","This exercise felt good",True),
        ("exercise-draft-success","This exercise felt hard",True),
        ("exercise-draft-interrupted","This exercise felt hard",True),
        ("exercise-draft-stale","This exercise felt hard",True),
        ("exercise-draft-discard","This exercise felt hard",True),
        ("final-skip","This exercise felt good",True),
        ("final-typed","This exercise felt good",True),
        ("final-reopened","This set felt too hard",False),
        ("cardio-hr","I stopped four minutes early",False),
        ("cardio","I stopped four minutes early to get home",False),
        ("cardio","I stopped four minutes early",True),
        ("cardio-draft","I stopped four minutes early",True),
    ]:
        await page.evaluate("""async([mode,audible])=>{
          const state=(await RWDB.get('kv','state'))??window.__rw.state.S;
          Object.assign(state.settings,{guideAutoStart:false,guideQuiet:false,guideHeartRate:false,
            guidedWarmupOffer:false,deviceVoiceFallback:true,deviceRoutineReadback:mode.startsWith("exercise-draft-shortcut"),
            guideConfirmationMic:mode.startsWith("exercise-draft-shortcut"),coachMicMuted:false,aiConsent:false});
          if(mode.startsWith("exercise-draft-shortcut")||audible)state.voiceEngine="device";
          if(audible)Object.assign(state.settings,{coachWakeEnabled:true,deviceRoutineReadback:true});
          await RWDB.put('kv','state',state);
          const row=(id)=>({id,t:'n',w:'125',r:'8',u:'lb'});
          const lift=(uid,exId,name,sets)=>({uid,exId,name,kind:'strength',
            target:{sets:sets.length,reps:8,rest:120},sets});
          const now=Date.now(), workout={id:'anchored-'+mode,name:'Exact effort scope',start:now-181000,swaps:[],
            exercises:[lift('bench','barbell-bench-press','Barbell bench press',[row('recorded'),...(mode==='set'?[row('next')]:[])]),
              lift('curl','dumbbell-curl','Dumbbell curl',[row('other')])]};
          if(mode==='assisted-final'){
            Object.assign(workout.exercises[0],{name:'Assisted pull-up',exId:'pull-up',assisted:true});
            workout.exercises[0].sets[0].w='40';
          }
          if(mode.startsWith('cardio')){
            workout.exercises[0]={uid:'bike',exId:'spin-bike-steady',name:'Spin bike',kind:'cardio',
              target:{sets:1,reps:'10 min',rest:0},sets:[{id:'recorded',t:'n',dist:'0.70 mi'}]};
            // Resume a real ten-minute timer already three minutes in. Finish
            // via Train and compare the resulting measured time, not 10-4=6.
            workout.interval={steady:true,work:600,recovery:0,exercise:'bike',exId:'spin-bike-steady',
              sets:['recorded'],index:0,phase:'work',end:now+420000};
          }
          await RWDB.put('kv','active',workout);
        }""",[mode,watchdog_only in ("audible","editor","quiet-native","quiet-native-silence","quiet-native-expired")])
        await page.goto(BASE+"/#train")
        await page.reload()
        await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
        await page.locator("#guideEffort").check()
        await page.locator("#guideEachSetFeedback").check()
        await page.locator("#guideSpoken").check()
        if mode=="cardio-hr":
            await page.locator("#guideHeartRate").check()
        await page.locator("#guideStart").click()
        # A transcript without a matching opened microphone has no authority.
        no_prompt=await read()
        anchor="This set felt good" if mode=="set" else "This exercise felt good"
        await page.evaluate("text=>effortReply('not-an-active-listen',text)",anchor)
        assert await read()==no_prompt
        if mode=="final-typed":
            await page.evaluate("()=>window.fixtureFinalPlaybackFails=true")
        if mode.startswith("cardio"):
            await page.get_by_role("button",name="Finish cardio",exact=True).click()
        else:
            await page.locator('[data-act=doneSet][data-ei="0"][data-si="0"]').click()
        if mode=="final-typed":
            await expect(status).to_contain_text("Tap Type check-in to answer or skip this final set.")
            assert await page.evaluate("()=>effortMic.filter(x=>x.type==='guidedListen').length")==0
            original=await read()
            await page.get_by_role("button",name="Type check-in",exact=True).click()
            checkin=page.get_by_role("dialog")
            await expect(checkin).to_contain_text("Barbell bench press · Set 1")
            await checkin.locator("#guideInput").fill("This set felt too hard")
            await checkin.get_by_role("button",name="Save check-in",exact=True).click()
            await page.wait_for_function("async()=>!!(await RWDB.get('kv','active')).exercises[0].sets[0].feedback")
            saved=await read()
            original["exercises"][0]["sets"][0]["feedback"]={"note":"This set felt too hard","effort":"hard","stoppedEarly":False}
            assert saved==original
            continue
        await expect(status).to_contain_text("Listening for your BPM" if mode=="cardio-hr" else "Listening for your feedback")
        before=await read()
        target=before["exercises"][0]
        measured=target["sets"][0]
        assert measured["done"] and not measured.get("feedback")
        if mode.startswith("cardio"):
            assert not before.get("interval") and 3 <= float(measured["min"]) < 3.5
            assert measured["dist"]=="0.70 mi" and measured["at"]>before["start"]
            assert target["feedback"]=={"stoppedEarly":True}
        else:
            assert not target.get("feedback")
        token=await page.evaluate("()=>effortMic.findLast(m=>m.type==='guidedListen')?.id")
        assert token
        if mode=="assisted-final":
            assert measured["w"]=="40" and measured["r"]=="8" and measured["u"]=="lb"
            assert before["restSource"]=={"exercise":"bench","set":"recorded","at":measured["at"]}
            assert before["restEnd"]==measured["at"]+120000
            assert await page.evaluate("()=>effortSpoken.some(text=>text.includes('How did that set feel?'))")
            # A missing native callback and an explicit native no-speech result
            # must both leave the exact final-set question available for retry.
            if watchdog_only:
                wake_before=await page.evaluate("()=>effortMic.findLast(m=>m.type==='coachWakePoll')?.epoch??0")
                if watchdog_only in ("audible","editor","quiet-native","quiet-native-silence","quiet-native-expired"):
                    # Simulate the installed bridge's mixed capture, without a
                    # speech result. The local cue must not open a new mic.
                    if watchdog_only=="quiet-native-silence":
                        await page.evaluate("""id=>dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,
                          notice:'I didn’t hear a clear command. Check in again or type it.'}}))""",token)
                    else:
                        await page.clock.fast_forward(12100)
                    cue="I didn’t hear your feedback. Say your wake phrase to try again."
                    await page.wait_for_function("text=>effortSpoken.filter(x=>x===text).length===1",arg=cue)
                    assert await page.evaluate("()=>effortMic.filter(m=>m.type==='guidedListen').length")==1
                else:
                    await page.clock.fast_forward(18100)
                assert not await page.evaluate("()=>effortSpoken.some(x=>x.includes('exercise feel overall'))")
                await page.evaluate("id=>effortReply(id,'This set felt good')",token)
            else:
                await page.evaluate("id=>effortReply(id,'')",token)
            await expect(status).to_contain_text("Nothing was saved")
            assert await read()==before
            if watchdog_only=="editor":
                # The exact set editor opens the same missed question, not
                # an unrelated new prompt that loses the overall handoff.
                await page.get_by_role("button",name="How the set felt",exact=True).click()
                await page.get_by_role("dialog").get_by_role("button",name="Answer by voice",exact=True).click()
            elif watchdog_only in ("quiet-native","quiet-native-silence","quiet-native-expired"):
                await page.clock.run_for(26000 if watchdog_only=="quiet-native-expired" else 2200)
                await page.wait_for_function("old=>effortMic.some(m=>m.type==='coachWakePoll'&&m.epoch>old)",arg=wake_before)
                await page.evaluate("""()=>{const {epoch,name}=effortMic.findLast(m=>m.type==='coachWakePoll');
                  dispatchEvent(new CustomEvent('rw-coach-wake',{detail:{epoch,name}}));}""")
                await page.clock.run_for(1400)
                if watchdog_only=="quiet-native-expired":
                    await expect(status).to_contain_text("Your workout will continue during the Coach conversation.")
                    assert await read()==before
                    continue
                await expect(status).to_contain_text("Listening for your feedback")
            else:
                await page.get_by_role("button",name="Voice check-in",exact=True).click()
            after_drop=await page.evaluate("()=>effortMic.findLast(m=>m.type==='guidedListen')?.id")
            assert after_drop and after_drop!=token
            await page.evaluate("([id,text])=>effortReply(id,text)",[token,phrase])
            assert await read()==before
            if watchdog_only=="editor":
                assert await page.evaluate("()=>effortMic.findLast(x=>x.type==='guidedListen').source")=="wake"
                await page.evaluate("([id,text])=>effortReply(id,text)",[after_drop,phrase])
                await expect(status).to_contain_text("This check-in is for the last set.")
                assert await read()==before
                await page.get_by_role("button",name="How the set felt",exact=True).click()
                await page.get_by_role("dialog").get_by_role("button",name="Answer by voice",exact=True).click()
                retry=await page.evaluate("()=>effortMic.findLast(x=>x.type==='guidedListen')")
                assert retry["id"] not in (after_drop,token) and retry["source"]=="wake"
                after_drop=retry["id"]
            set_note="This set felt too hard"
            await page.evaluate("([id,text])=>effortReply(id,text)",[after_drop,set_note])
            await page.wait_for_function("async()=>!!(await RWDB.get('kv','active')).exercises[0].sets[0].feedback")
            measured["feedback"]={"note":set_note,"effort":"hard","stoppedEarly":False}
            assert await read()==before, "only the exact set feedback may change; keep its assistance and rest"
            await page.wait_for_function("old=>{const last=effortMic.findLast(x=>x.type==='guidedListen');return last?.id&&last.id!==old}",arg=after_drop)
            overall=await page.evaluate("()=>effortMic.findLast(m=>m.type==='guidedListen').id")
            await page.evaluate("([id,text])=>effortReply(id,text)",[after_drop,phrase])
            assert await read()==before
            await page.evaluate("([id,text])=>effortReply(id,text)",[overall,phrase])
            await expect(status).to_contain_text("I saved how that felt for Assisted pull-up.")
            target["feedback"]={"note":phrase,"effort":"right","stoppedEarly":False}
            assert await read()==before
            await page.reload()
            assert await read()==before
            continue
        if mode=="final-reopened":
            await page.locator('[data-act=doneSet][data-ei="0"][data-si="0"]').click()
            await page.wait_for_function("async()=>!(await RWDB.get('kv','active')).exercises[0].sets[0].done")
            reopened=await read()
            await page.evaluate("([id,text])=>effortReply(id,text)",[token,phrase])
            assert await read()==reopened
            assert not reopened["exercises"][0].get("feedback") and not reopened["exercises"][0]["sets"][0].get("feedback")
            assert await page.evaluate("()=>effortMic.filter(x=>x.type==='guidedListen').length")==1
            continue
        if mode in ("exercise","final-pair","final-skip") or mode.startswith("exercise-draft-"):
            original=before
            pair=mode=="final-pair" or mode.startswith("exercise-draft-")
            reply="This set felt too hard" if pair else "skip"
            await page.evaluate("([id,text])=>effortReply(id,text)",[token,reply])
            await page.wait_for_function("old=>{const m=effortMic.findLast(x=>x.type==='guidedListen');return !!m?.id&&m.id!==old}",arg=token)
            before=await read()
            if pair:
                original["exercises"][0]["sets"][0]["feedback"]={
                    "note":reply,"effort":"hard","stoppedEarly":False}
            assert before==original, "final set answer or skip must never fill overall exercise feedback"
            target=before["exercises"][0]
            old_token=token
            token=await page.evaluate("()=>effortMic.findLast(m=>m.type==='guidedListen').id")
            await page.evaluate("([id,text])=>effortReply(id,text)",[old_token,"This exercise felt good"])
            assert await read()==before, "consumed final-set microphone cannot write into overall scope"
            if mode=="final-pair":
                base_count=await page.evaluate("()=>effortMic.filter(m=>m.type==='guidedListen').length")
                await page.evaluate("id=>effortReply(id,'That set felt hard')",token)
                await expect(status).to_contain_text("Nothing was saved")
                assert await read()==before and not target.get("feedback")
                await page.evaluate("([id,text])=>effortReply(id,text)",[token,phrase])
                assert await read()==before
                assert await page.evaluate("()=>effortMic.filter(m=>m.type==='guidedListen').length")==base_count
                await page.get_by_role("button",name="Voice check-in",exact=True).click()
                new=await page.evaluate("()=>effortMic.findLast(m=>m.type==='guidedListen').id")
                assert new!=token and await page.evaluate("()=>effortMic.filter(m=>m.type==='guidedListen').length")==base_count+1
                await page.evaluate("id=>effortReply(id,'That set felt hard')",new)
                await expect(status).to_contain_text("This check-in is for the overall exercise")
                assert await read()==before and not target.get("feedback")
                await page.get_by_role("button",name="Type check-in",exact=True).click()
                review=page.get_by_role("dialog")
                await review.locator("#guideInput").fill("My last rep felt hard")
                await review.locator("#guideForm").get_by_role("button").click()
                await expect(status).to_contain_text("Nothing was saved")
                assert await read()==before
                await page.get_by_role("button",name="Voice check-in",exact=True).click()
                token=await page.evaluate("()=>effortMic.findLast(m=>m.type==='guidedListen').id")
                assert token!=new and await page.evaluate("()=>effortMic.filter(m=>m.type==='guidedListen').length")==base_count+2
                await page.evaluate("([id,text])=>effortReply(id,text)",[new,phrase])
                assert await read()==before
        if mode=="cardio-draft":
            history=await page.evaluate("()=>RWDB.all('sessions')")
            await page.evaluate("""()=>{
              const original=RWDB.compareAndPutActive;
              RWDB.compareAndPutActive=async()=>{RWDB.compareAndPutActive=original;throw Error('fixture pre-commit reject');};
            }""")
            await page.evaluate("([id,text])=>effortReply(id,text)",[token,phrase])
            banner=page.get_by_role("region",name="Unsaved exercise feedback",exact=True)
            await expect(banner).to_be_visible()
            assert await read()==before
            await page.reload()
            await expect(banner).to_be_visible()
            await page.goto(BASE+"/#coach")
            await page.locator("#coachIn").fill("Did you save my last exercise feedback?")
            await page.locator("#coachIn").press("Enter")
            await expect(page.locator("#chat .msg.a").last).to_contain_text("Your answer for Spin bike is still unsaved")
            await expect(page.locator("#chat .msg.a").last).not_to_contain_text(phrase)
            assert await read()==before and await page.evaluate("()=>RWDB.all('sessions')")==history
            await page.goto(BASE+"/#train")
            await banner.get_by_role("button",name="Review Spin bike · Overall",exact=True).click()
            editor=page.locator("#exerciseFeedbackForm")
            await expect(editor.locator("textarea")).to_have_value(phrase)
            await expect(editor.get_by_label("Minutes you completed")).to_have_value(measured["min"])
            await editor.get_by_role("button",name="Save feedback",exact=True).click()
            await expect(banner).not_to_be_visible()
            accepted=await read()
            assert accepted["exercises"][0]["sets"]==target["sets"],accepted["exercises"][0]
            assert accepted["exercises"][0]["feedback"]["stoppedEarly"] and accepted["exercises"][0]["feedback"]["note"]==phrase
            assert await page.evaluate("()=>RWDB.all('sessions')")==history
            continue
        if mode.startswith("exercise-draft-"):
            history=await page.evaluate("()=>RWDB.all('sessions')")
            assert target["sets"][0]["feedback"]["note"]=="This set felt too hard"
            interrupted=mode=="exercise-draft-interrupted"
            await page.evaluate("""interrupted=>{
              window.overallWriteAttempts=0;const real=RWDB.compareAndPutActive;
              RWDB.compareAndPutActive=async()=>{RWDB.compareAndPutActive=real;overallWriteAttempts++;
                if(interrupted)return new Promise(()=>{});
                throw Error('fixture pre-commit overall exercise rejection');};
            }""",interrupted)
            await page.evaluate("([id,text])=>effortReply(id,text)",[token,phrase])
            await page.wait_for_function("()=>window.overallWriteAttempts===1")
            banner=page.get_by_role("region",name="Unsaved exercise feedback",exact=True)
            if interrupted:
                # Finish recognizes recognized text even before the save
                # attempt settles. Reload abandons the attempt, not the answer.
                await _finish_tap(page, page.locator('[data-act=finishW]').first)
                await expect(page.locator(".toast")).to_contain_text("Finish the current save first.")
            else:
                await expect(banner).to_be_visible()
                await expect(banner).not_to_contain_text(phrase)
            assert await read()==before and await page.evaluate("()=>RWDB.all('sessions')")==history
            await page.reload()
            await expect(banner).to_be_visible()
            await expect(page.locator("body")).not_to_contain_text(phrase)
            if mode.startswith("exercise-draft-shortcut"):
                async def command(text):
                    count=await page.evaluate("()=>effortMic.filter(m=>m.type==='guidedListen').length")
                    await page.evaluate("()=>dispatchEvent(new CustomEvent('rw-guided-wake'))")
                    await page.wait_for_function("n=>effortMic.filter(m=>m.type==='guidedListen').length===n+1",arg=count,timeout=2500)
                    return await page.evaluate("""text=>{
                      const id=effortMic.findLast(m=>m.type==='guidedListen').id;
                      effortReply(id,text);
                      return id;
                    }""",text)
                retired=await command("Review unsaved exercise feedback")
                await expect(status).to_contain_text("Review the unsaved exercise rating",timeout=2500)
                assert await read()==before
                await page.evaluate("([id,text])=>effortReply(id,text)",[retired,"Save this exercise feedback"])
                assert await read()==before
                await command("yes")
                await expect(status).to_contain_text("Nothing was saved")
                assert await read()==before
                await page.wait_for_timeout(2100)
                await command("Review unsaved exercise feedback")
                await expect(status).to_contain_text("Review the unsaved exercise rating",timeout=2500)
                if mode.endswith("-stale"):
                    reopened=await page.evaluate("""async()=>{
                      const w=await RWDB.get('kv','active');
                      w.exercises[0].sets[0].done=false;
                      await RWDB.put('kv','active',w);
                      return w;
                    }""")
                    await command("Save this exercise feedback")
                    await expect(status).to_contain_text("Nothing was saved")
                    assert await read()==reopened and not reopened["exercises"][0].get("feedback")
                    assert "Feedback saved." not in await page.evaluate("()=>effortSpoken")
                    continue
                await page.evaluate("()=>{effortSpoken.length=0}")
                if mode.endswith("-optout"):
                    await page.evaluate("""()=>{
                      window.recoveryPolicyRead=false;
                      const realGet=RWDB.get.bind(RWDB),realWrite=RWDB.compareAndPutActive.bind(RWDB);
                      RWDB.compareAndPutActive=async(...args)=>{
                        const saved=await realWrite(...args);
                        if(saved){
                          const state=await realGet('kv','state');
                          await RWDB.put('kv','state',{...state,settings:{...state.settings,deviceRoutineReadback:false}});
                          RWDB.get=async(store,key,...rest)=>{
                            const result=await realGet(store,key,...rest);
                            if(store==='kv'&&key==='state')window.recoveryPolicyRead=true;
                            return result;
                          };
                        }
                        return saved;
                      };
                    }""")
                await command("Save this exercise feedback")
                await expect(status).to_contain_text("Exercise feedback saved")
                if mode.endswith("-optout"):
                    await page.wait_for_function("()=>window.recoveryPolicyRead",timeout=2500)
                    assert "Feedback saved." not in await page.evaluate("()=>effortSpoken")
                else:
                    await page.wait_for_function("()=>effortSpoken.filter(text=>text==='Feedback saved.').length===1",timeout=2500)
                await expect(banner).not_to_be_visible()
                target["feedback"]={"note":phrase,"effort":"hard","stoppedEarly":False}
                assert await read()==before and await page.evaluate("()=>RWDB.all('sessions')")==history
                assert not await page.evaluate("phrase=>effortSpoken.some(text=>text.includes(phrase))",phrase)
                assert await page.evaluate("()=>effortMic.filter(m=>m.type==='guidedListen').length")==4
                continue
            await _finish_tap(page, page.locator('[data-act=finishW]').first)
            editor=page.locator("#exerciseFeedbackForm")
            await expect(editor).to_be_visible()
            original_draft=editor.locator("textarea")
            await expect(original_draft).to_have_value(phrase)
            assert await read()==before and await page.evaluate("()=>RWDB.all('sessions')")==history
            if mode=="exercise-draft-discard":
                await editor.get_by_role("button",name="Discard unsaved answer",exact=True).click()
                await expect(banner).not_to_be_visible()
                await page.reload()
                await expect(banner).not_to_be_visible()
                assert await read()==before
            else:
                await original_draft.fill("Too hard overall, but technique stayed steady")
                save=editor.get_by_role("button",name="Save feedback",exact=True)
                if mode=="exercise-draft-stale":
                    newer=await page.evaluate("""async()=>{
                      const w=await RWDB.get('kv','active');w.exercises[0].sets[0].done=false;
                      await RWDB.put('kv','active',w);return w;
                    }""")
                    await save.click()
                    await expect(page.locator(".toast")).to_contain_text(re.compile("changed|expired",re.I))
                    assert await read()==newer and not (await read())["exercises"][0].get("feedback")
                    await page.reload()
                    await expect(banner).not_to_be_visible()
                else:
                    await save.click()
                    await expect(banner).not_to_be_visible()
                    expected={**before,"exercises":[
                        {**target,"feedback":{"note":"Too hard overall, but technique stayed steady","effort":"hard","stoppedEarly":False}},
                        *before["exercises"][1:]]}
                    assert await read()==expected
                    await page.reload()
                    await expect(banner).not_to_be_visible()
                    assert await read()==expected
            assert await page.evaluate("()=>RWDB.all('sessions')")==history
            continue
        await page.evaluate("([id,text])=>effortReply(id,text)",[token,phrase])
        if not should_save:
            await expect(status).to_contain_text("Say your heart rate as a number" if mode=="cardio-hr" else "Nothing was saved")
            # Even exact valid effort cannot reuse a consumed automatic window.
            await page.evaluate("([id,text])=>effortReply(id,text)",[token,anchor])
            assert await read()==before
            continue
        receipt="Saved feedback for Barbell bench press, set 1." if mode=="set" else "I saved how that felt for Barbell bench press."
        if mode=="cardio":
            receipt="Saved your early-stop note for Spin bike. Logged time stayed the same."
        await expect(status).to_contain_text(receipt)
        after=await read()
        expected={"note":phrase,"effort":"" if mode=="cardio" else "right","stoppedEarly":mode=="cardio"}
        if mode=="set":
            target["sets"][0]["feedback"]=expected
        else:
            target["feedback"]=expected
        assert after==before, "only the intended set or exercise feedback can change"
        await page.reload()
        assert await read()==after
    assert not posts and not errors,(posts,errors)
    await ctx.close()

async def manual_early_cardio_preserves_measured_time(browser):
    ctx=await browser.new_context(viewport={"width":390,"height":844},is_mobile=True,has_touch=True,service_workers="block")
    posts=[]
    async def local(r):
        if not r.request.url.startswith(BASE+"/") or r.request.method!="GET":
            posts.append((r.request.method,r.request.url))
            return await r.abort()
        if r.request.url.endswith("/api/health"):
            return await r.fulfill(json={"ok":True,"ai":False,"passcode":False})
        await r.continue_()
    await ctx.route("**/*",local)
    page=await ctx.new_page()
    await page.clock.set_fixed_time("2026-12-09T17:00:00Z")
    await page.goto(BASE+"/#today")
    await page.get_by_role("button",name="Start blank workout",exact=True).wait_for()
    await page.evaluate("""async()=>{
      const now=Date.now(),s=window.__rw.state.S;
      Object.assign(s.settings,{aiConsent:false,guideAutoStart:false,automaticWorkoutReviews:false,guidedWarmupOffer:false});
      await RWDB.put('kv','state',s);
      await RWDB.put('kv','active',{id:'exact-cardio-note-time',name:'Measured steady ride',start:now-181000,swaps:[],
        exercises:[{uid:'bike',name:'Spin bike',exId:'spin-bike-steady',kind:'cardio',
          target:{sets:1,reps:'10 min',rest:0},sets:[{id:'measured',t:'n',done:false,dist:'0.70 mi',hr:'148'}]}],
        interval:{steady:true,work:600,recovery:0,exercise:'bike',exId:'spin-bike-steady',sets:['measured'],
          index:0,phase:'work',end:now+420000}});
    }""")
    await page.goto(BASE+"/#train")
    await page.reload()
    await page.get_by_role("button",name="Finish cardio",exact=True).click()
    read_active=lambda:page.evaluate("()=>RWDB.get('kv','active')")
    await page.wait_for_function("async()=>{const w=await RWDB.get('kv','active');return w?.exercises[0].sets[0].done&&!w.interval}")
    actual=(await read_active())["exercises"][0]["sets"][0]
    assert 3<=float(actual["min"])<3.2 and actual["dist"]=="0.70 mi" and actual["hr"]=="148",actual
    form=page.locator("#exerciseFeedbackForm")
    await page.locator('[data-act="exerciseFeedback"][data-ei="0"]').first.click()
    await expect(form.locator('[name="minutes"]')).to_have_value(actual["min"])
    await form.locator('[name="note"]').fill("I stopped four minutes early")
    await form.get_by_role("button",name="Save feedback",exact=True).click()
    await expect(form).to_have_count(0)
    active=await read_active()
    assert active["exercises"][0]["sets"][0]==actual,active["exercises"][0]["sets"][0]
    assert active["exercises"][0]["feedback"]["note"]=="I stopped four minutes early"
    await _finish_tap(page, page.locator('[data-act="finishW"]').first)
    await page.get_by_role("link",name="View session",exact=True).click()
    session_id=page.url.split("/")[-1]
    read_saved=lambda:page.evaluate("id=>RWDB.get('sessions',id)",session_id)
    original=(await read_saved())["exercises"][0]["sets"][0]
    assert original==actual and session_id=="exact-cardio-note-time"
    async def share_check(text):
        await page.get_by_role("button",name="Share workout",exact=True).click()
        await expect(page.locator("#sheet")).to_contain_text(text)
        await expect(page.locator("#sheet")).to_contain_text("0.70 mi")
        await expect(page.locator("#sheet")).to_contain_text("148 bpm")
        await page.keyboard.press("Escape")
        await expect(page.locator("#sheet")).to_have_count(0)
    await share_check("3:00")
    edit=page.locator('[data-act="exerciseFeedback"]').first
    await edit.click()
    await form.locator('[name="minutes"]').fill("")
    await form.locator('[name="note"]').fill("I stopped four minutes early because I was done")
    await form.get_by_role("button",name="Save feedback",exact=True).click()
    await expect(form).to_have_count(0)
    assert (await read_saved())["exercises"][0]["sets"][0]==original
    await edit.click()
    await form.locator('[name="minutes"]').fill("2.5")
    await form.get_by_role("button",name="Save feedback",exact=True).click()
    await expect(form).to_have_count(0)
    edited=(await read_saved())["exercises"][0]["sets"][0]
    # The application can label a deliberately edited time; other values stay exact.
    assert float(edited["min"])==2.5 and all(edited[k]==original[k] for k in ["id","done","at","hr","dist"])
    await share_check("2:30")
    assert not posts,posts
    await ctx.close()

async def exercise_only_default(browser, technique=False):
    ctx=await browser.new_context(viewport={"width":390,"height":844},is_mobile=True,service_workers="block")
    paid=[]
    async def route(r):
        if not r.request.url.startswith(BASE+"/") or r.request.method!="GET":
            paid.append(r.request.url)
            return await r.abort()
        if r.request.url.endswith("/api/health"):
            return await r.fulfill(json={"ok":True,"ai":False,"passcode":False})
        await r.continue_()
    await ctx.route("**/*",route)
    await ctx.add_init_script("""
      window.RW_NATIVE={platform:'ios',guidedCoach:true};
      window.effortQuestions=[];window.effortCaptures=[];
      window.ReactNativeWebView={postMessage(raw){const m=JSON.parse(raw);
        if(m.type==='guidedListen')effortCaptures.push(m.id);
      }};
      window.SpeechSynthesisUtterance=class{constructor(text){this.text=text;}};
      Object.defineProperty(window,'speechSynthesis',{value:{
        getVoices:()=>[{name:'Installed voice',lang:'en-US',localService:true}],
        cancel(){},speak(u){effortQuestions.push(u.text);queueMicrotask(()=>u.onend?.());}
      }});
    """)
    page=await ctx.new_page()
    await page.goto(BASE+"/#train")
    await expect(page.get_by_role("button",name="Blank workout",exact=True)).to_be_visible()
    await page.evaluate("""async()=>{const s=window.__rw.state.S,now=Date.now();
      s.voiceEngine='device';
      Object.assign(s.settings,{guideAutoStart:false,midWorkoutFeedback:true,guideEffort:true,guideQuiet:false,guideSpoken:true,
        guideConfirmationMic:true,coachMicMuted:false,deviceRoutineReadback:true,deviceVoiceFallback:true,
        automaticWorkoutReviews:false,shareDiagnostics:false,sound:false});
      delete s.settings.guideEachSetFeedback;
      const sets=Array.from({length:4},(_,i)=>({id:'row-'+i,t:'n',r:'8',w:'135',u:'lb',done:false}));
      await RWDB.put('kv','state',s);
      await RWDB.put('kv','active',{id:'exercise-only-default',name:'Fixture workout',start:now-10000,swaps:[],
        exercises:[{uid:'bench',exId:'barbell-bench-press',kind:'strength',name:'Barbell bench press',
          target:{sets:4,reps:8,rest:0},sets}]});
    }""")
    await page.reload()
    await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
    await expect(page.locator("#guideEachSetFeedback")).not_to_be_checked()
    await page.locator("#guideStart").click()
    for i in range(4):
        await page.locator(f'[data-act=doneSet][data-ei="0"][data-si="{i}"]').click()
        await page.wait_for_function("async i=>(await RWDB.get('kv','active')).exercises[0].sets[i].done===true",arg=i)
        if i<3:
            assert await page.evaluate("()=>effortCaptures.length") == 0
            assert not await page.evaluate("()=>effortQuestions.some(text=>/how did/i.test(text))")
    await expect(page.locator("#guidedStatus")).to_contain_text("Listening for your feedback")
    await page.wait_for_function("()=>effortCaptures.length===1 && effortQuestions.some(text=>text.includes('How did that exercise feel overall?'))")
    assert await page.evaluate("()=>effortQuestions.filter(text=>/how did/i.test(text)).length")==1
    note="It felt good but my form stayed steady." if technique else "It felt good but my lower back started hurting."
    await page.evaluate("""text=>dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id:effortCaptures[0],text}}))""",note)
    await expect(page.locator("#guidedStatus")).to_contain_text("I saved how that felt")
    saved=await page.evaluate("async()=>(await RWDB.get('kv','active')).exercises[0]")
    assert saved["feedback"]=={"effort":"right" if technique else "pain","note":note,"stoppedEarly":False}
    assert all(row["done"] and not row.get("feedback") and row["r"]=="8" and row["w"]=="135" for row in saved["sets"])
    if technique:
        await page.get_by_role("button",name="Type check-in",exact=True).click()
        await page.locator("#guideInput").fill("Finish workout")
        await page.locator("#guideForm").get_by_role("button",name="Send",exact=True).click()
        await page.locator('[data-act="guideConfirm"]').click()
        await page.wait_for_function("async()=>!!(await RWDB.get('sessions','exercise-only-default'))")
        result=await page.evaluate("""async()=>{
          const session=await RWDB.get('sessions','exercise-only-default');
          const evidence=RWCoachActions.feedbackSignals([session],'barbell-bench-press');
          return {feedback:session.exercises[0].feedback,comments:evidence.comments,easy:evidence.easy,ready:evidence.ready};
        }""")
        assert result["feedback"]==saved["feedback"] and "it felt good but my form stayed steady" in result["comments"]
        assert result["easy"]==0 and result["ready"] is False
    assert not paid,paid
    await ctx.close()
    print("PASS default exercise-only voice: four verified sets, one saved overall report, no provider")

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=CHROMIUM)
        await manual_early_cardio_preserves_measured_time(browser)
        await exercise_only_default(browser)
        await exercise_only_default(browser, technique=True)
        ctx = await browser.new_context(viewport={"width":390,"height":844}, is_mobile=True)
        posts = []
        async def route(r):
            if not r.request.url.startswith(BASE+"/"):
                return await r.abort()
            if r.request.method=="POST":
                posts.append(r.request.url); return await r.abort()
            await r.continue_()
        await ctx.route("**/*",route)
        page = await ctx.new_page()
        page.set_default_timeout(8000)
        errors = []
        page.on("pageerror",lambda e:errors.append(str(e)))
        await page.goto(BASE+"/#today")
        await page.get_by_role("button",name="Start blank workout",exact=True).click()
        await page.get_by_role("button",name="Add exercise",exact=True).click()
        await page.locator("#pickSafe").uncheck()
        await page.locator("#pickQ").fill("Barbell bench press")
        await page.locator('#pickList [data-pick="barbell-bench-press"]').first.click()
        overall=page.locator("[data-exercise-feedback]")
        await expect(overall).to_have_count(0)
        await page.get_by_role("button",name="How it felt",exact=True).click()
        async def failure(key, target):
            await page.evaluate("""([key,target])=>{
              window.__restoreFeedbackFunctions=()=>{RWDB[key]=compare;RWDB.put=write;};
              const compare=RWDB[key],write=RWDB.put;
              const fail=()=>Promise.reject(Error('fixture disk unavailable'));
              RWDB[key]=fail;
              RWDB.put=(store,k,value)=>(target==='active' ? store==='kv'&&k==='active' : store==='sessions') ? fail() : write(store,k,value);
            }""", [key,target])
            await page.get_by_role("button",name="Save feedback",exact=True).click()
            await expect(page.get_by_text("Couldn’t save your feedback. Try again.",exact=True)).to_be_visible()
            await expect(page.locator("#exerciseFeedbackForm textarea")).to_have_value("It felt comfortable")
            await page.evaluate("()=>__restoreFeedbackFunctions()")
        await page.locator("#exerciseFeedbackForm textarea").fill("It felt comfortable")
        await failure("compareAndPutActive","active")
        await expect(overall).to_have_count(0)
        assert await page.evaluate("async()=>!(await RWDB.get('kv','active')).exercises[0].feedback")
        # A view-only change between database commit and the receipt must not
        # make the app say a successful save was lost.
        await page.evaluate("""()=>{
          const write=RWDB.compareAndPutActive;
          RWDB.compareAndPutActive=async (...args)=>{
            RWDB.compareAndPutActive=write;
            const committed=await write(...args);
            if(committed)window.__rw.state.ACTIVE.workoutNote='A separate view update';
            return committed;
          };
        }""")
        # Observe the transient announcement from before submission, so a
        # later unrelated status cannot hide whether the save was confirmed.
        await page.evaluate("""()=>{
          window.feedbackSaveAnnouncements=[];
          const watch=new MutationObserver(records=>{
            for(const record of records)for(const node of record.addedNodes)
              if(node instanceof Element&&node.matches('.toast[role="status"]'))
                feedbackSaveAnnouncements.push(node.textContent.trim());
          });
          watch.observe(document.body,{childList:true});
          window.stopFeedbackSaveWatch=()=>watch.disconnect();
        }""")
        await page.get_by_role("button",name="Save feedback",exact=True).click()
        await page.wait_for_function("()=>feedbackSaveAnnouncements.includes('Feedback saved')")
        await page.evaluate("()=>stopFeedbackSaveWatch()")
        active = await page.evaluate("async()=> (await RWDB.get('kv','active')).exercises[0].feedback")
        assert active["effort"]=="right" and active["note"]=="It felt comfortable"
        await expect(overall).to_contain_text("Overall exercise feedback")
        await expect(overall).to_contain_text("About right · It felt comfortable")
        await expect(page.locator("[data-set-feedback]")).to_have_count(0)
        await page.reload()
        await expect(overall).to_contain_text("It felt comfortable")
        await expect(page.get_by_role("button",name="Edit feedback",exact=True)).to_be_visible()

        await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Workout notes",exact=True).click()
        await page.locator("#workoutNotesForm textarea").fill("Focus on a slow descent next time")
        await page.evaluate("""()=>{
          const put=RWDB.compareAndPutActive;
          window.__restoreNoteWrite=()=>{RWDB.compareAndPutActive=put;};
          RWDB.compareAndPutActive=()=>Promise.reject(Error('fixture disk unavailable'));
        }""")
        await page.get_by_role("button",name="Save notes",exact=True).click()
        await expect(page.get_by_text("Couldn’t save your workout notes. Try again.",exact=True)).to_be_visible()
        await expect(page.locator("#workoutNotesForm textarea")).to_have_value("Focus on a slow descent next time")
        assert await page.evaluate("async()=> !(await RWDB.get('kv','active')).workoutNote")
        await page.evaluate("()=>__restoreNoteWrite()")
        await page.get_by_role("button",name="Save notes",exact=True).click()
        await expect(page.get_by_text("Workout notes saved",exact=True)).to_be_visible()
        assert await page.evaluate("async()=> (await RWDB.get('kv','active')).workoutNote") == "Focus on a slow descent next time"

        await page.evaluate("""async()=>{
          const now=Date.now()-120000, w=await RWDB.get('kv','active');
          const e=w.exercises[0]; delete e.feedback;
          e.sets=[{...e.sets[0],done:true,r:'8',w:'135',u:'lb'}];
          await RWDB.put('sessions','saved-fixture',{id:'saved-fixture',source:'repwright',name:'Past workout',
            start:now,end:now+60000,setCount:1,volumeLb:1080,prs:[],exercises:[e]});
        }""")
        await page.goto(BASE+"/#session/saved-fixture")
        await page.reload()
        await page.get_by_role("button",name="Add feedback",exact=True).click()
        await page.locator("#exerciseFeedbackForm textarea").fill("It felt comfortable")
        await failure("compareAndPutCardioSession","history")
        assert await page.evaluate("async()=>!(await RWDB.get('sessions','saved-fixture')).exercises[0].feedback")
        await page.get_by_role("button",name="Save feedback",exact=True).click()
        await expect(page.get_by_text("It felt comfortable",exact=False)).to_be_visible()
        # An already-open Coach feedback card must not save against an
        # exercise whose final set was unmarked after the question appeared.
        await page.evaluate("""async()=>{
          const start=Date.now(),state=window.__rw.state.S;
          Object.assign(state.settings,{guideAutoStart:false,guideQuiet:false});
          await RWDB.put('kv','state',state);
          await RWDB.put('kv','active',{id:'feedback-reopened',name:'Feedback after a set correction',start,swaps:[],
            exercises:[{uid:'bench',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',target:{sets:1,reps:8,rest:60},
              sets:[{id:'first',t:'n',w:'125',u:'lb',r:'8'}]}]});
        }""")
        await page.goto(BASE+"/#train")
        await page.reload()
        await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
        await page.locator("#guideEffort").check()
        await page.locator("#guideEachSetFeedback").check()
        await page.locator("#guideSpoken").uncheck()
        await page.locator("#guideStart").click()
        done=page.locator('[data-act=doneSet][data-ei="0"][data-si="0"]')
        await done.click()
        await expect(page.locator("#guidedStatus")).to_contain_text("How did that set feel?")
        await page.get_by_role("button",name="Talk to Coach").first.click()
        question=page.locator("#liveCoachFeedbackQuestion")
        await expect(question).to_contain_text("Set 1 feedback")
        await page.locator("#liveCoachFeedbackSkip").click()
        await expect(question).to_contain_text("Overall exercise feedback")
        await page.locator("#liveCoachFeedbackText").fill("It felt too hard today.")
        # The modal covers Train; dispatch the same button action to exercise
        # a workout update while an older prompt is still in flight.
        await done.evaluate("(button)=>button.click()")
        await page.wait_for_function("async()=>!(await RWDB.get('kv','active')).exercises[0].sets[0].done")
        await expect(page.locator("#liveCoachFeedbackSave")).not_to_be_visible()
        await expect(page.locator("#liveCoachFeedbackText")).to_have_value("")
        await expect(question).to_have_text("")
        live_status=page.locator("#liveCoachStatus")
        await expect(live_status).to_contain_text("Set was undone. Feedback check-in closed. Nothing was saved.")
        await expect(live_status).not_to_contain_text("It felt too hard today.")
        assert await page.evaluate("""async()=>{
          const e=(await RWDB.get('kv','active')).exercises[0];
          return !e.sets[0].done&&!e.sets[0].feedback&&!e.feedback&&
            !Object.values(sessionStorage).some(value=>value.includes('It felt too hard today.'));
        }""")
        await page.locator("#liveCoachClose").click()
        await done.click()
        await page.get_by_role("button",name="Talk to Coach").first.click()
        await expect(question).to_contain_text("Set 1 feedback")
        await page.locator("#liveCoachFeedbackSkip").click()
        await expect(question).to_contain_text("Overall exercise feedback")
        await page.locator("#liveCoachFeedbackText").fill("It felt about right after the correction.")
        await page.locator("#liveCoachFeedbackSave").click()
        await expect(page.locator("#liveCoachStatus")).to_contain_text("saved how that felt")
        assert await page.evaluate("""async()=>{
          const e=(await RWDB.get('kv','active')).exercises[0];return e.sets[0].done&&e.feedback.note==='It felt about right after the correction.';
        }""")
        async def completed_active(workout_id, name):
            await page.evaluate("""async([id,name])=>{
              const start=Date.now()-120000,state=window.__rw.state.S;
              Object.assign(state.settings,{guideAutoStart:false,guideQuiet:false,automaticWorkoutReviews:false,aiConsent:false});
              await RWDB.put('kv','state',state);
              await RWDB.put('kv','active',{id,name,start,swaps:[],exercises:[
                {uid:'bench',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',
                  target:{sets:1,reps:8,rest:0},sets:[{id:'recorded',t:'n',w:'125',u:'lb',r:'8',done:true,at:start+60000}]}
              ]});
            }""", [workout_id, name])
            await page.goto(BASE+"/#train")
            await page.reload()

        manual_id, guided_id = "manual-overall-fixture", "guided-overall-fixture"
        private_note = "Private recap marker: a separate personal reflection"
        newer_note = "Newer workout notes from another window"
        section = page.get_by_role("region",name="Private workout feedback",exact=True)
        rating = section.locator('select[name="effort"]')
        note = section.locator('textarea[name="note"]')
        save_overall = section.get_by_role("button",name="Save workout feedback",exact=True)
        await completed_active(manual_id,"Manually completed feedback fixture")
        await _finish_tap(page, page.locator('[data-act="finishW"]').first)
        await expect(page.get_by_role("dialog")).to_contain_text("Workout complete")
        await expect(section).to_be_visible()
        await rating.select_option("7")
        await note.fill(private_note)
        await page.evaluate("""(id)=>{
          const commit=RWDB.compareAndPutCardioSession;
          window.__feedbackFailures=0;
          RWDB.compareAndPutCardioSession=(key,...args)=>{
            if(key!==id)return commit(key,...args);
            RWDB.compareAndPutCardioSession=commit;
            window.__feedbackFailures++;
            return Promise.reject(Error('injected first whole-session write failure'));
          };
        }""",manual_id)
        await save_overall.click()
        await expect(section.get_by_role("status")).to_contain_text(re.compile("couldn.t save|try again|could not save",re.I))
        await expect(rating).to_have_value("7")
        await expect(note).to_have_value(private_note)
        assert await page.evaluate("()=>window.__feedbackFailures") == 1
        assert await page.evaluate("async id=>!(await RWDB.get('sessions',id)).overallFeedback",manual_id)

        # Pretend another tab edited independent fields after this form opened.
        await page.evaluate("""async([id,note])=>{
          const latest=await RWDB.get('sessions',id);
          latest.workoutNote=note;
          latest.exercises[0].feedback={note:'Independent exercise edit',effort:'right',stoppedEarly:false};
          await RWDB.put('sessions',id,latest);
        }""",[manual_id,newer_note])
        await save_overall.click()
        await expect(section.get_by_role("status")).to_contain_text(re.compile(r"^(?:Private )?Workout feedback saved\b|^Saved\b",re.I))
        manual = await page.evaluate("id=>RWDB.get('sessions',id)",manual_id)
        assert manual["overallFeedback"] == {"version":1,"effort":7,"note":private_note},manual
        assert manual["workoutNote"] == newer_note
        assert manual["exercises"][0]["feedback"]["note"] == "Independent exercise edit"
        assert manual["exercises"][0]["sets"][0]["r"] == "8"
        await page.goto(BASE+"/#session/"+manual_id)
        await page.reload()
        await expect(page.get_by_role("heading",name="Manually completed feedback fixture")).to_be_visible()
        await expect(rating).to_have_value("7")
        await expect(note).to_have_value(private_note)
        safe_contexts = await page.evaluate("""async id=>{
          const saved=await RWDB.get('sessions',id);
          return [sessionText(saved),JSON.stringify(workoutReviewData(saved)),coachSystem('How did that workout go?')];
        }""",manual_id)
        assert all(private_note not in context and "overallFeedback" not in context for context in safe_contexts), safe_contexts
        assert await page.evaluate("""async()=>{
          const {settings}=await RWDB.get('kv','state');
          return settings.automaticWorkoutReviews===false && settings.aiConsent===false;
        }""")

        # A draft cannot silently overwrite newer feedback for the same workout.
        await note.fill("Draft stays visible on conflict")
        await page.evaluate("""async id=>{
          const latest=await RWDB.get('sessions',id);
          latest.overallFeedback={version:1,effort:8,note:'More recent private feedback'};
          await RWDB.put('sessions',id,latest);
        }""",manual_id)
        await save_overall.click()
        await expect(section.get_by_role("status")).to_contain_text("changed in another window")
        await expect(note).to_have_value("Draft stays visible on conflict")
        assert await page.evaluate("async id=>(await RWDB.get('sessions',id)).overallFeedback.note",manual_id) == "More recent private feedback"
        await section.get_by_role("button",name="Load saved feedback",exact=True).click()
        await expect(rating).to_have_value("8")
        await expect(note).to_have_value("More recent private feedback")

        # A typed readback opens the exact newest History form without posting
        # the private reflection to chat or any provider.
        await page.goto(BASE+"/#coach")
        await page.locator("#coachIn").fill("Show my last workout feedback")
        await page.locator("#coachForm").get_by_role("button",name="Send",exact=True).click()
        await page.wait_for_url("**/#session/"+manual_id)
        await expect(rating).to_be_focused()
        await expect(note).to_have_value("More recent private feedback")
        chat=await page.evaluate("async()=>JSON.stringify((await RWDB.get('kv','chat'))||[])")
        assert "More recent private feedback" not in chat and private_note not in chat
        assert not posts,posts

        # Identical latest end times are ambiguous even when one note exists.
        await page.evaluate("""async id=>{
          const newest=await RWDB.get('sessions',id);
          const {overallFeedback,...other}=newest;
          await RWDB.put('sessions','same-finish-fixture',{...other,id:'same-finish-fixture'});
        }""",manual_id)
        await page.goto(BASE+"/#coach")
        await page.locator("#coachIn").fill("Show my last workout feedback")
        await page.locator("#coachForm").get_by_role("button",name="Send",exact=True).click()
        await expect(page.get_by_text("Two workouts share the latest finish time. Choose the one you mean in History.",exact=True)).to_be_visible()
        assert page.url.endswith("/#coach")
        assert await page.evaluate("async id=>(await RWDB.get('sessions',id)).overallFeedback.note",manual_id) == "More recent private feedback"
        await page.evaluate("()=>RWDB.del('sessions','same-finish-fixture')")

        # Enter through Guided's real command/confirmation route, then skip
        # the same optional recap form. The exact saved session remains intact.
        await page.add_init_script("""
          window.RW_NATIVE={guidedCoach:true,platform:'ios'};
          window.reflectionMic=[];
          window.ReactNativeWebView={postMessage:m=>reflectionMic.push(JSON.parse(m))};
          window.fixtureHidden=false;
          Object.defineProperty(document,'hidden',{get:()=>fixtureHidden});
        """)
        await completed_active(guided_id,"Guided completed feedback fixture")
        await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
        await page.locator("#guideEffort").uncheck()
        await page.locator("#guideSpoken").uncheck()
        await page.locator("#guideStart").click()
        await page.get_by_role("button",name="Type check-in",exact=True).click()
        await page.locator("#guideInput").fill("Finish workout")
        await page.locator("#guideForm").get_by_role("button",name="Send",exact=True).click()
        await expect(page.locator("#guidedStatus")).to_contain_text("Finish the workout and save your logged sets")
        await page.locator('[data-act="guideConfirm"]').click()
        recap=page.get_by_role("dialog")
        await expect(recap).to_contain_text("Workout complete")
        await expect(section).to_be_visible()
        await expect(rating).to_have_value("")
        await expect(note).to_have_value("")
        assert not await page.evaluate("()=>reflectionMic.some(m=>m.type==='guidedListen')")
        await recap.get_by_role("button",name="Dictate private feedback",exact=True).click()
        await page.wait_for_function("()=>reflectionMic.some(m=>m.type==='guidedListen')")
        recap_id=await page.evaluate("()=>reflectionMic.findLast(m=>m.type==='guidedListen').id")
        assert recap_id.startswith("private-feedback-")
        prior_stops=await page.evaluate("()=>reflectionMic.filter(m=>m.type==='guidedStop').length")
        await recap.get_by_role("button",name="Done",exact=True).click()
        await page.wait_for_function("n=>reflectionMic.filter(m=>m.type==='guidedStop').length>n",arg=prior_stops)
        await page.evaluate("""id=>dispatchEvent(new CustomEvent('rw-guided-result',
          {detail:{id,text:'Do not keep this late recap'}}))""",recap_id)
        assert await page.evaluate("async id=>!(await RWDB.get('sessions',id)).overallFeedback",guided_id)
        await page.goto(BASE+"/#session/"+guided_id)
        await page.reload()
        await expect(page.get_by_role("heading",name="Guided completed feedback fixture")).to_be_visible()
        await expect(rating).to_have_value("")
        await expect(note).to_have_value("")
        assert await page.evaluate("async id=>(await RWDB.get('sessions',id)).exercises[0].sets[0].r",guided_id) == "8"

        await page.goto(BASE+"/#session/"+manual_id)
        await expect(rating).to_have_value("8")
        await expect(note).to_have_value("More recent private feedback")
        before_dictate=await page.evaluate("id=>Promise.all([RWDB.get('sessions',id),RWDB.all('sessions'),RWDB.get('kv','active')])",manual_id)
        start_dictation=section.get_by_role("button",name="Dictate private feedback",exact=True)
        async def open_dictation():
            n=await page.evaluate("()=>reflectionMic.filter(m=>m.type==='guidedListen').length")
            await start_dictation.click()
            await page.wait_for_function("n=>reflectionMic.filter(m=>m.type==='guidedListen').length>n",arg=n)
            token=await page.evaluate("()=>reflectionMic.findLast(m=>m.type==='guidedListen').id")
            assert token.startswith("private-feedback-")
            return token
        async def transcript(token,words):
            await page.evaluate("""([id,text])=>dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text}}))""",[token,words])
        assert not await page.evaluate("()=>reflectionMic.some(m=>m.type==='guidedListen')")
        await note.fill("Typed private reflection to keep")
        hidden_token=await open_dictation()
        await page.evaluate("()=>{fixtureHidden=true;document.dispatchEvent(new Event('visibilitychange'))}")
        await page.wait_for_function("()=>reflectionMic.some(m=>m.type==='guidedStop')")
        await transcript(hidden_token,"Must ignore after becoming hidden")
        await page.evaluate("()=>{fixtureHidden=false;document.dispatchEvent(new Event('visibilitychange'))}")
        await expect(note).to_have_value("Typed private reflection to keep")
        active_token=await open_dictation()
        await transcript("wrong-private-reflection-nonce","Do not merge the wrong result")
        await expect(note).to_have_value("Typed private reflection to keep")
        phrase="Controlled private dictation after the cool-down"
        await transcript(active_token,phrase)
        await expect(note).to_have_value(re.compile("Typed private reflection to keep.*"+phrase,re.S))
        draft=await note.input_value()
        await transcript(active_token,"Do not append this late reply")
        await expect(note).to_have_value(draft)
        await expect(rating).to_have_value("8")
        assert await page.evaluate("id=>Promise.all([RWDB.get('sessions',id),RWDB.all('sessions'),RWDB.get('kv','active')])",manual_id)==before_dictate
        await save_overall.click()
        await expect(section.get_by_role("status")).to_contain_text("Workout feedback saved.")
        persisted=await page.evaluate("id=>RWDB.get('sessions',id)",manual_id)
        assert persisted=={**before_dictate[0],"overallFeedback":{"version":1,"effort":8,"note":draft}}
        await page.reload()
        await expect(note).to_have_value(draft)
        await expect(rating).to_have_value("8")
        sources=await page.evaluate("""async id=>{
          const saved=await RWDB.get('sessions',id);
          return [sessionText(saved),JSON.stringify(workoutReviewData(saved)),coachSystem('How did my workout go?'),
            JSON.stringify((await RWDB.get('kv','chat'))||[])];
        }""",manual_id)
        assert not any(phrase in source or "Typed private reflection to keep" in source for source in sources)

        # If a workout starts in another tab while the reflection mic is
        # open, the recap can still be visible but must stop this capture.
        owner_token=await open_dictation()
        before_stop=await page.evaluate("()=>reflectionMic.filter(m=>m.type==='guidedStop').length")
        other=await ctx.new_page()
        await other.route("**/private-feedback-passive",lambda r:r.fulfill(content_type="text/html",body='<script src="/db.js"></script>'))
        await other.goto(BASE+"/private-feedback-passive")
        await page.bring_to_front()
        await other.evaluate("()=>RWDB.put('kv','active',{id:'other-active-workout',start:Date.now(),name:'Another window',exercises:[],swaps:[]})")
        await page.wait_for_function("n=>reflectionMic.filter(m=>m.type==='guidedStop').length>n",arg=before_stop)
        await transcript(owner_token,"This late draft belongs nowhere")
        await expect(note).to_have_value(draft)
        assert await page.evaluate("id=>RWDB.get('sessions',id)",manual_id)==persisted
        await other.close()

        assert not posts and not errors, (posts,errors)
        await repeat_and_acknowledge_working_set_feedback(browser)
        await repeat_and_acknowledge_working_set_feedback(browser,lost_feedback_ack=True)
        await repeat_and_acknowledge_working_set_feedback(browser,selected_unavailable=True)
        for selected_result in ("cached","miss","unverified","final"):
            await same_turn_selected_feedback_receipt(browser,selected_result)
        await anchored_automatic_effort(browser)
        await anchored_automatic_effort(browser,assisted_only=True,watchdog_only=True)
        await anchored_automatic_effort(browser,assisted_only=True,watchdog_only="audible")
        await anchored_automatic_effort(browser,assisted_only=True,watchdog_only="editor")
        for wake_mode in ("quiet-native","quiet-native-silence","quiet-native-expired"):
            await anchored_automatic_effort(browser,assisted_only=True,watchdog_only=wake_mode)
        await browser.close()
    print("PASS exercise and private whole-workout feedback commit locally; manual and Guided finishes, retry, skip, History, automatic effort and privacy checks passed.")

asyncio.run(main())
