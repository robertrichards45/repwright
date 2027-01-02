"""Verify foreground workout music against local fixtures only, not an OS music service."""
import asyncio
import io
import os
import wave

from playwright.async_api import async_playwright, expect

async def _finish_tap(pg, button):
    """Tap Finish; if the early-finish confirmation (#942) opens, confirm it. Otherwise behaves as before."""
    await button.click()
    confirm = pg.locator('#sheet [data-act="finishW"][data-confirmed="1"]')
    try: await confirm.wait_for(state="visible", timeout=1200)
    except Exception: return
    await confirm.click()


BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")


def wav_fixture(seconds=45):
    fixture = io.BytesIO()
    with wave.open(fixture, "wb") as clip:
        clip.setnchannels(1)
        clip.setsampwidth(2)
        clip.setframerate(8000)
        clip.writeframes(bytes(2 * 8000 * seconds))
    return fixture.getvalue()


async def quiet_launch_and_music_controls(browser):
    """Intro, wake settings and music panels don't unlock the workout alarm engine."""
    ctx = await browser.new_context(viewport={"width":390,"height":844},service_workers="block")
    blocked=[]
    async def local(r):
        if not r.request.url.startswith(BASE+"/") or r.request.method!="GET":
            blocked.append(r.request.url)
            return await r.abort()
        if r.request.url.endswith("/api/health"):
            return await r.fulfill(json={"ok":True,"ai":False,"passcode":False})
        await r.continue_()
    await ctx.route("**/*",local)
    await ctx.add_init_script("""window.workoutAlarmCreates=0;
      window.AudioContext=class{
        constructor(){workoutAlarmCreates++;this.state='suspended';}
        resume(){this.state='running';return Promise.resolve();}
        close(){this.state='closed';return Promise.resolve();}
      };
      window.RW_NATIVE={coachWake:true,guidedCoach:true};
      window.ReactNativeWebView={postMessage(){}};
    """)
    page=await ctx.new_page()
    await page.goto(BASE+"/#today")
    await page.wait_for_function("()=>!!window.__rw")
    skip=page.locator(".br-launch button").filter(has_text="Skip")
    if await skip.is_visible():
        await skip.click()
        await expect(skip).to_have_count(0)
    # Go directly to Settings; the trusted switch gesture should not arm an
    # unrelated workout timer in addition to the separate wake permission.
    await page.goto(BASE+"/#settings/all")
    wake=page.locator("#coachWakeSetting")
    await expect(wake).to_be_enabled()
    await wake.check()
    assert await page.evaluate("()=>workoutAlarmCreates")==0, "wake settings armed unrelated workout audio"
    await page.goto(BASE+"/#today")
    await page.locator('[data-premium="music"]').first.click()
    music=page.get_by_role("dialog",name="Workout music",exact=True)
    await expect(music).to_be_visible()
    await music.get_by_role("button",name="Done",exact=True).click()
    assert await page.evaluate("()=>workoutAlarmCreates")==0, "music controls armed unrelated workout audio"
    await page.goto(BASE+"/#help")
    await page.get_by_role("button",name="Start 10-second timer check").click()
    assert await page.evaluate("()=>workoutAlarmCreates")==1, "intentional timer gesture must still arm audio"
    assert not blocked,blocked
    await ctx.close()
    print("PASS: intro/wake/music stays out of the workout audio engine; direct timer check still arms it")




async def coach_off_timer_preserves_workout_music(browser, paused=False, apple=False, unexpected=False, expired=None, suspended=False, guided=False, aged_countdown=False, manual_set=None, written_options=False):
    """Rest and cardio alarms protect observed iPhone workout music."""
    ctx=await browser.new_context(viewport={"width":390,"height":844},service_workers="block")
    outside=[]
    async def local(r):
        if not r.request.url.startswith(BASE+"/") or r.request.method!="GET":
            outside.append((r.request.method,r.request.url));return await r.abort()
        if r.request.url.endswith("/api/health"):
            return await r.fulfill(json={"ok":True,"ai":False})
        await r.continue_()
    await ctx.route("**/*",local)
    await ctx.add_init_script("""// The music sheet's own passive refreshes (marked auto, 2026-12-22 redesign) are not counted as requests.
    window.musicGuardPackets=[];window.musicGuardVoice=[];window.musicGuardPlayers=[];
      window.AudioContext=window.webkitAudioContext=undefined;
      window.fakeApplePlayback="playing";
      window.RW_NATIVE={platform:'ios',guidedCoach:true,coachWake:true,appleMusic:true};
      window.ReactNativeWebView={postMessage:s=>{
        const p=JSON.parse(s);musicGuardPackets.push(p);
        if(p.type==='appleMusic'&&p.action==='status'&&fakeApplePlayback!=="no reply")queueMicrotask(()=>window.dispatchEvent(
          new CustomEvent('rw-apple-music',{detail:{id:p.id,ok:true,state:fakeApplePlayback,title:'Test track'}})));
      }};
      window.SpeechSynthesisUtterance=class{constructor(text){this.text=text}};
      Object.defineProperty(window,'speechSynthesis',{value:{
        getVoices:()=>[{name:'Installed',lang:'en-US',localService:true}],cancel(){},
        speak(u){musicGuardVoice.push(u.text);if(musicGuardTrack&&!musicGuardTrack.paused)musicGuardTrack.pause();queueMicrotask(()=>u.onend?.());}
      }});
      window.musicGuardTrack=null;
      const RealAudio=window.Audio;
      window.Audio=function(...args){
        const a=new RealAudio(...args);musicGuardPlayers.push(a);
        const play=a.play.bind(a);
        a.play=()=>{
          // Simulate exclusive iPhone playback when a second media player grabs focus.
          if(musicGuardTrack&&musicGuardTrack!==a&&!musicGuardTrack.paused)musicGuardTrack.pause();
          return play();
        };
        return a;
      };""")
    page=await ctx.new_page()
    errors=[];page.on("pageerror",lambda e:errors.append(str(e)))
    await page.goto(BASE+"/#train")
    await page.wait_for_function("()=>window.__brLaunch?.isReady()&&!!window.__rw?.state.S")
    await page.evaluate("""async ([guided,countdown,manual])=>{
      const s=window.__rw.state.S,n=Date.now();
      s.voiceEngine=guided&&!countdown?'coral':'device';s.volumeBasisVersion=1;
      Object.assign(s.settings,{coachWakeEnabled:false,guideAutoStart:false,guideSpoken:true,deviceRoutineReadback:!guided,
        deviceVoiceFallback:true,coachMicMuted:false,guideEffort:false,intervalCountdown:true,sound:true,vibrate:true,aiConsent:false});
      await RWDB.put('kv','state',s);
      const bike={uid:'bike',exId:'spin-bike-intervals',name:'Spin bike — intervals',kind:'cardio',
        target:{sets:2,reps:'30 s hard',rest:60},sets:[{id:'round-a',t:'n',done:false},{id:'round-b',t:'n',done:false}]};
      const lift={uid:'press',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',
        target:{sets:2,reps:'8',rest:90},sets:[{id:'set-a',t:'n',done:true,at:n-1000,w:'135',u:'lb',r:'8'},{id:'set-b',t:'n',done:false}]};
      const interval={clockId:'aged-countdown',work:90,recovery:60,exercise:'bike',exId:bike.exId,sets:['round-a','round-b'],index:0,phase:'work',end:n+90000};
      const rest={restEnd:n+90000,restFor:lift.name,restSource:{exercise:'press',set:'set-a',at:n-1000}};
      if(manual){
        lift.sets[0].done=false;
        delete lift.sets[0].at;
        if(manual==='final'||manual==='unobserved-final'){lift.target.sets=1;lift.target.rest=0;lift.sets.pop();}
      }
      await RWDB.put('kv','active',{id:'coach-off-music',name:'Workout',guidanceOff:!guided,start:n-15000,
        ...(manual?{}:countdown?{interval}:rest),swaps:[],exercises:countdown?[bike]:[lift,bike]});
    }""",[guided,aged_countdown,manual_set])
    await page.reload()
    await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await expect(page.get_by_role("button",name="Guided Coach options",exact=True)).to_be_visible()
    if written_options:
        # Model the audio focus side effect without a real iPhone or provider.
        await page.evaluate("""()=>{
          window.guideAudioClaims=0;
          window.AudioContext=class{
            constructor(){guideAudioClaims++;this.state='suspended';}
            resume(){guideAudioClaims++;this.state='running';
              fakeApplePlayback='paused';return Promise.resolve();}
          };
        }""")
        initial=await page.evaluate("()=>RWDB.get('kv','active')")
        await expect(page.locator("#timer")).to_be_visible()
        await page.get_by_role("button",name="Options for Barbell bench press",exact=True).click()
        await page.get_by_role("button",name="How to do it",exact=True).click()
        await expect(page.locator(".exercise-guide-sheet")).to_be_visible()
        if written_options=="escape":
            # The removed options button leaves focus outside the new sheet.
            assert await page.evaluate("()=>!document.activeElement.closest('#sheet')")
            await page.keyboard.press("Escape")
        else:
            await page.get_by_role("button",name="Back to workout",exact=True).click()
        await expect(page.locator(".exercise-guide-sheet")).to_have_count(0)
        await expect(page).to_have_url(BASE+"/#train")
        await expect(page.locator("#timer")).to_be_visible()
        assert await page.evaluate("""()=>fakeApplePlayback==='playing'&&guideAudioClaims===0&&
          !musicGuardPlayers.length&&!musicGuardVoice.length&&
          !musicGuardPackets.some(m=>['guidedListen','coachWakePoll','appleMusic'].includes(m.type)&&!m.auto)""")
        assert await page.evaluate("()=>RWDB.get('kv','active')")==initial
        assert not outside and not errors,(outside,errors)
        await ctx.close()
        print(f"PASS: written exercise options and {written_options} preserve simulated external music and active rest")
        return
    if manual_set=="unobserved-final":
        await page.evaluate("""()=>{window.blindClaims=0;window.AudioContext=class{
          constructor(){blindClaims++;this.state='suspended';}
          resume(){blindClaims++;this.state='running';fakeApplePlayback='paused';return Promise.resolve();}
        };}""")
        await page.locator('[data-act="doneSet"][data-ei="0"][data-si="0"]').click()
        await page.wait_for_function("()=>window.__rw.state.ACTIVE.exercises[0].sets[0].done")
        saved=await page.evaluate("()=>RWDB.get('kv','active')")
        assert saved["exercises"][0]["sets"][0]["done"] and not saved.get("restEnd")
        assert await page.evaluate("""()=>blindClaims===0&&fakeApplePlayback==='playing'&&
          !musicGuardPlayers.length&&!musicGuardVoice.length&&musicGuardPackets.some(p=>p.type==='haptic')&&
          !musicGuardPackets.some(p=>['appleMusic','guidedListen','restStart'].includes(p.type)&&!p.auto)""")
        assert not outside and not errors,(outside,errors)
        await ctx.close()
        print("PASS Coach-off zero-rest final set preserves unobserved external playback")
        return
    if guided:
        await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
        await page.get_by_label("Speak workout cues",exact=True).set_checked(True)
        await page.get_by_role("button",name="Start guided workout").click()
        await expect(page.locator("#guidedStatus")).to_be_visible()
    await page.clock.install()
    if suspended:
        await page.evaluate("""()=>{
          window.timerContextResumes=0;
          window.AudioContext=class {
            constructor(){window.timerTestContext=this;this.state="suspended";}
            resume(){timerContextResumes++;this.state="running";
              if(musicGuardTrack&&!musicGuardTrack.paused)musicGuardTrack.pause();
              return Promise.resolve();
            }
            close(){this.state="closed";return Promise.resolve();}
          };
        }""")
        await page.locator("#elapsed").click()
        # In the iPhone app a tap never wakes the audio engine (owner report 2026-12-22: the set checkmark paused
        # Spotify every set); the alarm starts it itself, after its music checks.
        assert await page.evaluate("()=>timerContextResumes===0&&!window.timerTestContext")
    await page.evaluate("source=>localStorage.setItem('br-workout-music-source-v1',source)","apple" if apple else "auto")
    if not apple:
        # Keep explicit file tests out of the Apple Music bridge.
        await page.evaluate("()=>{window.RW_NATIVE.appleMusic=false}")
    initial=await page.evaluate("()=>RWDB.get('kv','active')")
    if apple:
        deadline=initial["interval"]["end"] if aged_countdown else initial["restEnd"]
        await page.clock.fast_forward(deadline-await page.evaluate("()=>Date.now()")-(75000 if expired else 11000))
    await page.get_by_role("button",name="Workout music",exact=True).click()
    panel=page.get_by_role("dialog",name="Workout music",exact=True)
    if apple:
        await panel.get_by_role("button",name="Refresh",exact=True).click()
        await expect(panel.locator("#rwAppleStatus")).to_have_text("Playing: Test track")
    else:
        await panel.locator("#rwAudioFile").set_input_files({"name":"Workout.wav","mimeType":"audio/wav","buffer":wav_fixture()})
        await panel.get_by_role("button",name="Play",exact=True).click()
        await expect(panel.get_by_role("status")).to_have_text("Playing: Workout.wav")
        await page.evaluate("()=>{musicGuardTrack=musicGuardPlayers.find(a=>a.src.startsWith('blob:'));musicGuardTrack.currentTime=5;}")
        if paused: await panel.get_by_role("button",name="Pause",exact=True).click()
    await panel.get_by_role("button",name="Done",exact=True).click()
    if expired:
        # A passive status refresh after dismissal can replace the old
        # expiry-triggered probe. Count only actual post-dismissal refreshes.
        await page.evaluate("state=>{window.musicGuardDismissedAt=musicGuardPackets.length;window.fakeApplePlayback=state;}",expired)
    num=await page.evaluate("()=>musicGuardPlayers.length")
    initial=await page.evaluate("()=>RWDB.get('kv','active')")
    resume=page.get_by_role("button",name="Resume workout music",exact=True)
    await expect(resume).to_be_hidden()
    if manual_set:
        # Install the spy after setup: the trusted Done Set click itself
        # must not create or resume a context over the playing file.
        await page.evaluate("""()=>{
          window.manualSetAudioCreates=0;
          window.manualSetAudioResumes=0;
          window.AudioContext=class {
            constructor(){manualSetAudioCreates++; this.state='suspended';}
            resume(){manualSetAudioResumes++; this.state='running'; musicGuardTrack.pause(); return Promise.resolve();}
            close(){this.state='closed';return Promise.resolve();}
          };
        }""")
        await page.locator('[data-act="doneSet"][data-ei="0"][data-si="0"]').click()
        await page.wait_for_function("async()=>(await RWDB.get('kv','active')).exercises[0].sets[0].done")
        saved=await page.evaluate("()=>RWDB.get('kv','active')")
        lift=saved["exercises"][0]
        logged=lift["sets"][0]
        assert logged["id"]=="set-a" and logged["w"]=="135" and logged["u"]=="lb" and logged["r"]=="8",logged
        assert lift["sets"][1:]==initial["exercises"][0]["sets"][1:]
        assert saved["exercises"][1:]==initial["exercises"][1:]
        uninterrupted="""n=>!manualSetAudioCreates&&!manualSetAudioResumes&&
          musicGuardPlayers.length===n&&!musicGuardTrack.paused&&
          !musicGuardVoice.length&&!musicGuardPackets.some(m=>m.type==='guidedListen'||m.type==='coachWakePoll')"""
        assert await page.evaluate(uninterrupted,num)
        if manual_set=="final":
            assert not saved.get("restEnd") and not saved.get("restSource")
            await page.clock.run_for(2000)
        else:
            assert saved["restSource"]=={"exercise":"press","set":"set-a","at":logged["at"]}
            assert saved["restEnd"]==logged["at"]+90000
            await page.clock.fast_forward(saved["restEnd"]-await page.evaluate("()=>Date.now()")+400)
            await expect(page.locator("#restCompletion")).to_contain_text("Rest is over")
            await expect(page.locator("#restCompletion")).to_contain_text("Chime skipped to protect music")
            assert await page.evaluate("()=>musicGuardPackets.some(m=>m.type==='haptic')")
        assert await page.evaluate(uninterrupted,num)
        assert (await page.evaluate("()=>RWDB.get('kv','active')"))["exercises"]==saved["exercises"]
        assert not outside and not errors,(outside,errors)
        await ctx.close()
        print("PASS Coach-off manual Done Set preserves music", manual_set)
        return
    if unexpected:
        await page.evaluate("()=>{musicGuardTrack.pause();window.musicGuardPauseAt=musicGuardTrack.currentTime;}")
        await expect(resume).to_be_visible()
        await page.clock.run_for(2000)
        assert await page.evaluate("()=>musicGuardTrack.paused"),"the app must never automatically resume"
        assert await page.evaluate("()=>musicGuardTrack.currentTime")==await page.evaluate("()=>musicGuardPauseAt")
        await resume.click()
        await expect(resume).to_be_hidden()
        await page.wait_for_function("()=>!musicGuardTrack.paused")
        assert await page.evaluate("n=>musicGuardPlayers.length===n&&Math.abs(musicGuardTrack.currentTime-musicGuardPauseAt)<1",num)
        # An interruption from a previous workout must not be offered for a
        # different workout, even with the old clear-to-resume track loaded.
        await page.evaluate("()=>musicGuardTrack.pause()")
        await expect(resume).to_be_visible()
        await _finish_tap(page, page.get_by_role("button",name="Finish",exact=True).first)
        await expect(page.get_by_role("dialog")).to_contain_text("Workout complete")
        assert not await page.evaluate("()=>RWDB.get('kv','active')")
        await expect(resume).to_be_hidden()
        assert await page.evaluate("()=>musicGuardTrack.paused")
        assert not outside and not errors,(outside,errors)
        await ctx.close()
        print("PASS non-Coach music interruption offers deliberate same-file recovery only")
        return
    if aged_countdown:
        # Once the observed Apple Music state ages out, the optional numbered
        # cues must not speak or create a new player. Only expiry may probe.
        await page.evaluate("()=>{musicGuardVoice.length=0}")
        await page.clock.fast_forward(deadline-await page.evaluate("()=>Date.now()")-2200)
        await page.clock.run_for(1750)
        assert await page.evaluate("()=>!musicGuardVoice.some(t=>/^[123]$/.test(t.trim()))"), "countdown speech could interrupt aged Apple Music playback"
        assert await page.evaluate("n=>musicGuardPlayers.length===n",num)
        assert await page.evaluate("()=>musicGuardPackets.filter(m=>m.type==='appleMusic'&&!m.auto).length===1")
        await page.clock.run_for(1500)
        await page.wait_for_function("async()=>(await RWDB.get('kv','active')).interval?.phase==='recovery'")
        assert await page.evaluate("""n=>musicGuardPlayers.length===n&&musicGuardPackets.filter(m=>m.type==='appleMusic'&&!m.auto).length<=2&&
            musicGuardPackets.filter(m=>m.type==='appleMusic'&&!m.auto).every(m=>m.action==='status')&&
            !musicGuardPackets.some(m=>m.type==='guidedListen')""",num), await page.evaluate("()=>({players:musicGuardPlayers.length, packets:musicGuardPackets, voice:musicGuardVoice})")
        assert not outside and not errors,(outside,errors)
        await ctx.close()
        print("PASS aged Apple Music suppresses optional short interval cues")
        return
    if suspended:
        await page.evaluate("()=>{if(window.timerTestContext)timerTestContext.state='suspended';}")
    await page.clock.fast_forward(initial["restEnd"]-await page.evaluate("()=>Date.now()")+400)
    await page.clock.run_for(1600)
    await expect(page.locator("#restCompletion")).to_contain_text("Rest is over")
    if suspended:
        if paused or expired=="paused":
            assert await page.evaluate("()=>timerContextResumes===1&&(!musicGuardTrack||musicGuardTrack.paused)")
            assert await page.evaluate("n=>musicGuardPlayers.length>n",num), "a deliberately paused track must not block fallback audio"
        else:
            assert await page.evaluate("()=>timerContextResumes===0&&(!musicGuardTrack||!musicGuardTrack.paused)"), "the timer must not resume a suspended context over verified music"
            await expect(page.locator("#restCompletion")).to_contain_text("Chime skipped to protect music")
            assert await page.evaluate("n=>musicGuardPlayers.length===n",num)
        assert await page.evaluate("()=>musicGuardPackets.some(m=>m.type==='haptic')&&musicGuardVoice.length===0")
        assert await page.evaluate("async()=>!(await RWDB.get('kv','active')).restEnd")
        assert (await page.evaluate("()=>RWDB.get('kv','active')"))["exercises"]==initial["exercises"]
        if expired:
            assert await page.evaluate("""()=>musicGuardPackets.slice(musicGuardDismissedAt).some(m=>m.type==='appleMusic'&&m.action==='status')&&
                musicGuardPackets.filter(m=>m.type==='appleMusic').every(m=>m.action==='status')&&
                musicGuardPackets.filter(m=>m.type==='appleMusic'&&!m.auto).length<=2"""), "aged playback is refreshed read-only, either by passive status or the single expiry check"
        assert not outside and not errors,(outside,errors)
        await ctx.close()
        print("PASS suspended rest chime",{"apple":expired,"guided":guided,"paused":paused})
        return
    if expired:
        assert await page.evaluate("""()=>musicGuardPackets.slice(musicGuardDismissedAt).some(m=>m.type==='appleMusic'&&m.action==='status')&&
          musicGuardPackets.filter(m=>m.type==='appleMusic').every(m=>m.action==='status')&&
          musicGuardPackets.filter(m=>m.type==='appleMusic'&&!m.auto).length<=2&&
          musicGuardPackets.some(m=>m.type==='haptic')&&musicGuardVoice.length===0"""), await page.evaluate("()=>({packets:musicGuardPackets,voice:musicGuardVoice})")
        if expired=="paused":
            assert await page.evaluate("n=>musicGuardPlayers.length>n",num),"the timer should be audible after a verified pause"
        else:
            assert await page.evaluate("n=>musicGuardPlayers.length===n",num),"a fallback player could interrupt music"
            await expect(page.locator("#restCompletion")).to_contain_text("Chime skipped to protect music")
        assert not outside and not errors,(outside,errors)
        if expired!="playing":
            await ctx.close()
            print("PASS aged Apple Music protection",expired)
            return
    if apple:
        await expect(page.locator("#restCompletion")).to_contain_text("Chime skipped to protect music")
        assert await page.evaluate("n=>musicGuardPlayers.length===n",num)
    elif paused:
        assert await page.evaluate("n=>musicGuardPlayers.length>n&&musicGuardTrack.paused",num)
    else:
        playback=await page.evaluate("()=>({players:musicGuardPlayers.length,paused:musicGuardTrack.paused})")
        assert playback=={"players":num,"paused":False},playback
        await expect(page.locator("#restCompletion")).to_contain_text("Chime skipped to protect music")
    # Start actual cardio from the UI, then cross a working interval
    # countdown boundary without enabling Guided Coach.
    await page.evaluate("async()=>{document.querySelectorAll('.train-more,.phase-fold').forEach(d=>d.open=true);for(let i=0;i<40;i++){const b=document.querySelector('.exc-fold[aria-expanded=false]');if(!b)break;b.click();await new Promise(r=>setTimeout(r,30));}}"); await page.locator('[data-act="startIntervals"]').first.click()
    await page.wait_for_function("async()=>!!(await RWDB.get('kv','active'))?.interval")
    w=await page.evaluate("()=>RWDB.get('kv','active')")
    await page.clock.fast_forward(w["interval"]["end"]-await page.evaluate("()=>Date.now()")-2200)
    await page.clock.run_for(3400)
    await page.wait_for_function("async()=>(await RWDB.get('kv','active')).interval?.phase==='recovery'")
    assert await page.evaluate("()=>musicGuardVoice.length===0&&musicGuardPackets.every(m=>m.type!=='guidedListen'&&m.type!=='coachWakePoll')")
    assert await page.evaluate("()=>musicGuardPackets.some(m=>m.type==='haptic')")
    if apple:
        assert await page.evaluate("""n=>musicGuardPlayers.length===n&&
            musicGuardPackets.filter(m=>m.type==='appleMusic'&&!m.auto).every(m=>m.action==='status')""",num)
    elif not paused:
        assert await page.evaluate("n=>musicGuardPlayers.length===n&&!musicGuardTrack.paused",num)
    assert not outside and not errors,(outside,errors)
    await ctx.close()
    print("PASS Coach off timer music protection",{"paused":paused,"apple":apple})


async def music_started_before_workout_recovery(browser, deliberate_pause=False):
    """A file started on Today can recover inside the first active Train workout."""
    ctx=await browser.new_context(viewport={"width":390,"height":844},service_workers="block")
    blocked=[]
    async def local(r):
        if not r.request.url.startswith(BASE+"/") or r.request.method!="GET":
            blocked.append((r.request.method,r.request.url));return await r.abort()
        if r.request.url.endswith("/api/health"):
            return await r.fulfill(json={"ok":True,"ai":False})
        await r.continue_()
    await ctx.route("**/*",local)
    await ctx.add_init_script("""window.musicBeforeWorkoutPlayers=[];
      window.RW_NATIVE={platform:'ios',guidedCoach:true};
      window.ReactNativeWebView={postMessage(){}};
      const RealAudio=window.Audio;
      window.Audio=function(...args){const a=new RealAudio(...args);musicBeforeWorkoutPlayers.push(a);return a;};
    """)
    page=await ctx.new_page()
    errors=[];page.on("pageerror",lambda e:errors.append(str(e)))
    await page.goto(BASE+"/#today")
    await page.wait_for_function("()=>window.__brLaunch?.isReady()&&!!window.__rw?.state.S")
    await page.evaluate("""async()=>{
      const s=window.__rw.state.S,n=new Date(),m=new Date(n);
      m.setDate(n.getDate()-(n.getDay()+6)%7);
      const day=new Date(m-m.getTimezoneOffset()*60000).toISOString().slice(0,10);
      await RWDB.put('programs','music-before-plan',{id:'music-before-plan',name:'Music test',weeksTotal:1,
        blocks:[{name:'Build',weeks:[1],days:[{dow:n.getDay(),name:'Music fixture workout',
          items:[{exId:'barbell-bench-press',kind:'main',sets:2,reps:'8',rest:60}]}]}]});
      await RWDB.put('kv','state',{...s,imported:true,activeProgramId:'music-before-plan',startDate:day,welcomeDismissed:true,
        settings:{...s.settings,coachWakeEnabled:false,guideAutoStart:false,aiConsent:false}});
    }""")
    await page.reload()
    start=page.get_by_role("button",name="Start workout: Music fixture workout",exact=True)
    await expect(start).to_be_visible()
    assert not await page.evaluate("()=>RWDB.get('kv','active')")
    await page.locator('[data-premium="music"]').first.click()
    panel=page.get_by_role("dialog",name="Workout music",exact=True)
    await panel.locator("#rwAudioFile").set_input_files({"name":"Workout.wav","mimeType":"audio/wav","buffer":wav_fixture()})
    await panel.get_by_role("button",name="Play",exact=True).click()
    await expect(panel.get_by_role("status")).to_have_text("Playing: Workout.wav")
    await page.evaluate("()=>{window.originalWorkoutMusic=musicBeforeWorkoutPlayers.find(a=>a.src.startsWith('blob:'));originalWorkoutMusic.currentTime=7;}")
    if deliberate_pause:
        await panel.get_by_role("button",name="Pause",exact=True).click()
    await panel.get_by_role("button",name="Done",exact=True).click()
    await start.click()
    await page.locator("#rcSkip").click()
    await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await expect(page.get_by_role("button",name="Guided Coach options",exact=True)).to_be_visible()
    await page.wait_for_function("async()=>!!(await RWDB.get('kv','active'))?.id")
    before=await page.evaluate("()=>RWDB.get('kv','active')")
    resume=page.get_by_role("button",name="Resume workout music",exact=True)
    await expect(resume).to_be_hidden()
    if deliberate_pause:
        assert await page.evaluate("()=>originalWorkoutMusic.paused")
    else:
        assert await page.evaluate("()=>!originalWorkoutMusic.paused")
        await page.evaluate("()=>{originalWorkoutMusic.pause();window.oldMusicPosition=originalWorkoutMusic.currentTime;}")
        await expect(resume).to_be_visible(timeout=3000)
        assert await page.evaluate("()=>originalWorkoutMusic.paused")
        await resume.click()
        await page.wait_for_function("()=>!originalWorkoutMusic.paused")
        assert await page.evaluate("()=>musicBeforeWorkoutPlayers.filter(a=>a.src.startsWith('blob:')).length===1&&Math.abs(originalWorkoutMusic.currentTime-oldMusicPosition)<1")
        await expect(resume).to_be_hidden()
    assert await page.evaluate("()=>RWDB.get('kv','active')")==before
    assert not blocked and not errors,(blocked,errors)
    await ctx.close()
    print("PASS music started before workout recovery",{"deliberate_pause":deliberate_pause})


async def guided_wake_while_music_plays(browser, warmup=False, leave_train=False, working_rest=False, effort_music=False, journey=False, cooldown=False, chosen_without_device=False, background_effort=False, timed_out_effort=False, late_phase_tick=False, retry_near_rest_end=False, native_effort_timeout=False, retry_selected_voice=False, early_guided_retry=False, next_identity=False, interval_identity=False, finish_music=False, shortcut_mix=False, wake_failures=False, protected_rest=False, protected_phase=False, chosen_with_readback=False, exercise_only=False):
    """The installed bridge accepts only string IDs. Keep Train and music open across wakes."""
    ctx=await browser.new_context(viewport={"width":390,"height":844},service_workers="block")
    outside=[]
    cached_receipt=shortcut_mix in ("cached-receipt","missing-receipt","missing-question","revoked-receipt")
    cached_question="How did that set feel? Too easy, about right, too hard, or say skip."
    voice_requests=[]
    async def local(r):
        if cached_receipt and r.request.url==BASE+"/api/guided-voice":
            body=r.request.post_data_json
            voice_requests.append(body)
            code={cached_question:1,"Set logged.":2}.get(body.get("text"))
            if code and not (code==2 and shortcut_mix=="missing-receipt" or code==1 and shortcut_mix=="missing-question") and body.get("cacheOnly"):
                return await r.fulfill(body=bytes([code]),content_type="audio/wav")
            return await r.fulfill(status=404)
        if not r.request.url.startswith(BASE+"/") or r.request.method!="GET":
            outside.append((r.request.method,r.request.url));return await r.abort()
        if r.request.url.endswith("/api/health"):
            return await r.fulfill(json={"ok":True,"ai":cached_receipt,"passcode":False,"provider":"openai","guidedCueLookup":cached_receipt})
        await r.continue_()
    await ctx.route("**/*",local)
    await ctx.add_init_script("""window.wakeGuidedTrace=[];window.musicFiles=[];window.invalidNativeIds=0;window.musicWarmupSpeech=[];
      window.SpeechSynthesisUtterance=class{constructor(text){this.text=text}};
      Object.defineProperty(window,'speechSynthesis',{value:{
        getVoices:()=>[{name:'Installed',lang:'en-US',localService:true}],cancel(){},
        speak(u){musicWarmupSpeech.push(u.text);queueMicrotask(()=>u.onend?.());}
      }});
      const OriginalAudio=window.Audio;
      window.Audio=function(...args){const a=new OriginalAudio(...args);musicFiles.push(a);return a;};
      window.RW_NATIVE={platform:'ios',coachWake:true,guidedCoach:true};
      window.ReactNativeWebView={postMessage:raw=>{
        const m=JSON.parse(raw);
        if(m.type==='guidedListen'&&typeof m.id!=='string'){invalidNativeIds++;return;}
        if(m.type==='guidedListen'&&window.simulateIOSRecordingRoute){
          window.openEffortMic=m.id;
          // The installed shell's non-wake speech capture takes HFP and
          // activates voice processing, which can stop stereo playback.
          if(m.source!=='wake')playingTestMusic.pause();
        }
        if(m.type==='guidedStop'&&window.simulateIOSRecordingRoute)window.openEffortMic=null;
        wakeGuidedTrace.push(m);
      }};""")
    if cached_receipt:
        await ctx.add_init_script("""window.clipStarts=[];window.clipMic=[];window.clipEnds=[];
          window.AudioContext=class{
            constructor(){this.state='running';this.destination={};}
            resume(){return Promise.resolve();}
            decodeAudioData(b){return Promise.resolve({duration:.15,id:new Uint8Array(b)[0]});}
            createBufferSource(){return {connect(){},disconnect(){},stop(){clearTimeout(this.timer);},
              start(){const id=this.buffer.id;clipStarts.push(id);
                clipMic.push(wakeGuidedTrace.filter(x=>x.type==='guidedListen').length);
                this.timer=setTimeout(()=>{clipEnds.push(id);this.onended?.();},150);}};}
          };""")
    if protected_rest or protected_phase:
        await ctx.add_init_script("""window.AudioContext=undefined;window.webkitAudioContext=undefined;""")
    page=await ctx.new_page()
    await page.goto(BASE+"/#train")
    await page.wait_for_function("()=>!!window.__rw?.state.S")
    await page.evaluate("""async ([spoken,workingRest,effortMusic,cooldown,chosenWithoutDevice,retryNearRestEnd,intervalIdentity,finishMusic,chosenWithReadback,exerciseOnly,cachedReceipt,cardioWarmup])=>{
      const s=window.__rw.state.S,n=Date.now();
      s.voiceEngine=(chosenWithoutDevice||chosenWithReadback||cachedReceipt)?'coral':'device';
      Object.assign(s.settings,{coachWakeEnabled:true,coachMicMuted:false,guideAutoStart:false,guideSpoken:spoken,midWorkoutFeedback:!!(effortMusic||exerciseOnly),guideEffort:!!(effortMusic||exerciseOnly),guideEachSetFeedback:effortMusic,
        deviceRoutineReadback:spoken&&!chosenWithoutDevice,deviceVoiceFallback:exerciseOnly!=="selected",vibrate:workingRest});
      if(cachedReceipt) Object.assign(s.settings,{aiConsent:true,aiConsentProvider:"openai"});
      if(cardioWarmup)s.profile={...s.profile,equipment:[...new Set([...(s.profile?.equipment||[]),'bk'])],limits:[]};
      await RWDB.put('kv','state',s);
      const roundCount=typeof intervalIdentity==='string'&&intervalIdentity.startsWith('rounds'), one=intervalIdentity==='rounds-final';
      const bike={uid:'bike',exId:'spin-bike-intervals',name:intervalIdentity==='private'?'My private cardio drill':'Spin bike — intervals',kind:'cardio',
        target:{sets:roundCount?(one?2:3):1,reps:'30 s hard',rest:60},sets:roundCount?
          [{id:'past',t:'n',done:true,at:n-10000},{id:'round',t:'n',done:false},...(one?[]:[{id:'future',t:'n',done:false}])]:[{id:'round',t:'n',done:false}]};
      const interval=intervalIdentity?{clockId:'wake-read-cardio',work:30,recovery:60,exercise:bike.uid,
        exId:bike.exId,sets:roundCount?(one?['past','round']:['past','round','future']):['round'],index:roundCount?1:0,phase:'work',end:n+(['near','rounds-near'].includes(intervalIdentity)?6500:27000)}:null;
      await RWDB.put('kv','active',{id:'guided-music',name:'Workout',start:n-10000,swaps:[],...(cardioWarmup?{phaseActivities:{version:1,warmup:'spin-bike-steady'}}:{}),
        ...(interval?{interval}:{}),exercises:[...(interval?[bike]:[]),{uid:'bench',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',
        target:{sets:effortMusic?3:workingRest?2:1,reps:'8',rest:retryNearRestEnd?19:workingRest?30:60},
        sets:[{id:'bench-set',t:'n',done:cooldown||finishMusic,...(cooldown||finishMusic?{at:n-2000,w:'135',r:'8',u:'lb'}:{})},...(workingRest||effortMusic?[{id:'bench-next',t:'n',done:false}]:[]),
          ...(effortMusic?[{id:'bench-third',t:'n',done:false}]:[])]}]});
    }""",[warmup or working_rest or effort_music or journey or cooldown or next_identity or interval_identity or finish_music or exercise_only,working_rest or journey,effort_music or journey,cooldown,chosen_without_device,retry_near_rest_end,interval_identity,finish_music,chosen_with_readback,exercise_only,cached_receipt,warmup or journey])
    await page.reload()
    await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
    await page.get_by_label("Speak workout cues",exact=True).set_checked(warmup or working_rest or effort_music or journey or cooldown or next_identity or interval_identity or finish_music or exercise_only)
    if journey or finish_music or exercise_only:
        await page.locator("#guideConfirmationMic").set_checked(finish_music!="manual")
    if shortcut_mix=="receipt":
        await page.locator("#guideEffort").set_checked(False)
    await page.get_by_role("button",name="Start guided workout").click()
    await page.get_by_role("button",name="Workout music",exact=True).click()
    panel=page.get_by_role("dialog",name="Workout music",exact=True)
    await panel.locator("#rwAudioFile").set_input_files({"name":"Workout.wav","mimeType":"audio/wav","buffer":wav_fixture()})
    await panel.get_by_role("button",name="Play",exact=True).click()
    await expect(panel.get_by_role("status")).to_have_text("Playing: Workout.wav")
    await panel.get_by_role("button",name="Done",exact=True).click()
    await expect(page.locator("#thumbbar").get_by_role("button",name="Talk to Coach",exact=True)).to_be_visible()
    await page.evaluate("""()=>{
      window.playingTestMusic=musicFiles.find(m=>m.src.startsWith('blob:'));
      window.testMusicPauses=0;
      playingTestMusic.addEventListener('pause',()=>testMusicPauses++);
    }""")
    before=await page.evaluate("()=>RWDB.get('kv','active')")
    if cooldown:
        await page.clock.install()
        # The timer length sits under "Timer and options" on the cool-down card.
        await page.evaluate("()=>{for(const p of ['warmup','cooldown'])sessionStorage.setItem('br-phase-options-'+p,'1');document.querySelectorAll('details[data-phase-options]').forEach(d=>d.open=true)}")
        await page.locator("#phaseTarget_cooldown").fill("1")
        await page.get_by_role("button",name="Start cool-down timer").click()
        await expect(page.locator("#phaseClock")).to_be_visible()
        snapshot=await page.evaluate("()=>RWDB.get('kv','active')")
        assert snapshot["phaseTimer"]["phase"]=="cooldown" and snapshot["phaseTimer"]["target"]==60
        await page.evaluate("()=>{musicWarmupSpeech.length=0;wakeGuidedTrace.length=0;}")
        if leave_train:
            await page.evaluate("()=>{location.hash='today'}")
            await expect(page.locator("#guidedStatus")).to_have_count(0)
        if late_phase_tick:
            # Resume the app clock on Plan only after the deadline passes.
            await page.clock.pause_at((await page.evaluate("()=>Date.now()"))+250)
            await page.clock.set_system_time(snapshot["phaseTimer"]["startedAt"] + 60500)
            await page.evaluate("()=>{window.__rw.state.S.settings.sound=false;location.hash='train';}")
            await expect(page.locator("#guidedStatus")).to_be_visible()
        else:
            await page.clock.fast_forward(60500)
        await page.clock.run_for(1800)
        spoken="Cool-down timer’s up. Review your time when you’re ready to finish."
        if leave_train:
            if not late_phase_tick:
                await page.evaluate("()=>{location.hash='train'}")
                await expect(page.locator("#guidedStatus")).to_be_visible()
            await expect(page.locator("#phaseReached")).to_contain_text("Cool-down time reached")
            await page.clock.run_for(2200)
            assert not await page.evaluate("text=>musicWarmupSpeech.includes(text)",spoken)
        else:
            await expect(page.locator("#phaseReached")).to_contain_text("Cool-down time reached")
            if protected_phase:
                await expect(page.locator("#phaseReached")).to_contain_text("Chime skipped to protect music")
                assert await page.evaluate("()=>musicFiles.length===1")
            if chosen_without_device or chosen_with_readback:
                await expect(page.locator("#guidedStatus")).to_contain_text(spoken)
                assert not await page.evaluate("()=>musicWarmupSpeech.length"),"never use Device voice in place of the chosen Coach"
            else:
                await page.wait_for_function("text=>musicWarmupSpeech.includes(text)",arg=spoken,timeout=6000)
                assert await page.evaluate("text=>musicWarmupSpeech.filter(x=>x===text).length",spoken)==1
        assert await page.evaluate("()=>RWDB.get('kv','active')")==snapshot
        assert await page.evaluate("async()=>!(await RWDB.all('sessions')).length")
        assert await page.evaluate("()=>!playingTestMusic.paused&&testMusicPauses===0")
        assert not await page.evaluate("()=>wakeGuidedTrace.some(m=>m.type==='guidedListen')")
        assert not outside,outside
        await ctx.close()
        return
    if effort_music:
        await page.clock.install()
        await page.evaluate("()=>{window.simulateIOSRecordingRoute=true;wakeGuidedTrace.length=0;musicWarmupSpeech.length=0;}")
        await page.get_by_role("button",name="Log set",exact=True).click()
        quick=page.locator("#quickSet")
        await quick.locator('input[name="reps"]').fill("8")
        await quick.get_by_role("button",name="Complete set",exact=True).click()
        await expect(page.locator("#guidedStatus")).to_contain_text("Listening for your feedback")
        first=await page.evaluate("()=>wakeGuidedTrace.findLast(m=>m.type==='guidedListen')")
        assert first["source"]=="wake",first
        assert await page.evaluate("id=>openEffortMic===id&&testMusicPauses===0",first["id"])
        logged=await page.evaluate("()=>RWDB.get('kv','active')")
        await page.evaluate("""id=>{
          const put=RWDB.compareAndPutActive;
          window.effortSaveBegin=new Promise(resolve=>window.waitForEffortSave=resolve);
          RWDB.compareAndPutActive=async(...args)=>{
            await effortSaveBegin;RWDB.compareAndPutActive=put;return put(...args);
          };
          dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text:'It felt okay'}}));
        }""",first["id"])
        assert await page.evaluate("()=>openEffortMic===null&&wakeGuidedTrace.filter(m=>m.type==='guidedStop').length===1")
        assert await page.evaluate("()=>RWDB.get('kv','active')")==logged
        await page.evaluate("()=>waitForEffortSave()")
        await expect(page.locator("#guidedStatus")).to_contain_text("Saved feedback for Barbell bench press, set 1")
        logged["exercises"][0]["sets"][0]["feedback"]={"note":"It felt okay","effort":"right","stoppedEarly":False}
        assert await page.evaluate("()=>RWDB.get('kv','active')")==logged
        await page.get_by_role("button",name="Log set",exact=True).click()
        await quick.locator('input[name="reps"]').fill("8")
        await quick.get_by_role("button",name="Complete set",exact=True).click()
        await expect(page.locator("#guidedStatus")).to_contain_text("Listening for your feedback")
        second=await page.evaluate("()=>wakeGuidedTrace.findLast(m=>m.type==='guidedListen')")
        assert second["id"]!=first["id"] and second["source"]=="wake"
        await page.evaluate("id=>dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text:'Too hard'}}))",first["id"])
        assert await page.evaluate("id=>openEffortMic===id",second["id"])
        await page.clock.run_for(12200)
        await expect(page.locator("#guidedStatus")).to_contain_text("Mic off. I didn’t hear your feedback. Nothing was saved.")
        assert await page.evaluate("()=>openEffortMic===null&&wakeGuidedTrace.filter(m=>m.type==='guidedStop').length===2")
        assert await page.evaluate("()=>!playingTestMusic.paused&&testMusicPauses===0")
        assert await page.evaluate("async()=>!(await RWDB.get('kv','active')).exercises[0].sets[1].feedback")
        assert not outside,outside
        await ctx.close()
        return
    if working_rest:
        await page.clock.install()
        await page.get_by_role("button",name="Log set",exact=True).click()
        quick=page.locator("#quickSet")
        await quick.locator('input[name="reps"]').fill("8")
        await quick.get_by_role("button",name="Complete set",exact=True).click()
        await expect(quick).to_have_count(0)
        logged=await page.evaluate("()=>RWDB.get('kv','active')")
        assert logged["exercises"][0]["sets"][0]["r"]=="8"
        assert logged["restEnd"]>await page.evaluate("()=>Date.now()")
        await page.evaluate("()=>{musicWarmupSpeech.length=0;wakeGuidedTrace.length=0}")
        left=logged["restEnd"]-await page.evaluate("()=>Date.now()")
        await page.clock.fast_forward(left+150)
        await page.clock.run_for(1800)
        await expect(page.locator("#restCompletion")).to_contain_text("Rest is over")
        if protected_rest:
            await expect(page.locator("#restCompletion")).to_contain_text("Chime skipped to protect music")
            assert await page.evaluate("()=>musicFiles.length===1"),"an alternate player could interrupt the user's track"

        await expect(page.locator("#guidedStatus")).to_contain_text("set 2")
        if protected_rest and chosen_without_device:
            assert await page.evaluate("()=>musicWarmupSpeech")==[],"never substitute the phone voice for the chosen Coach"
        else:
            await page.wait_for_function("()=>musicWarmupSpeech.length>0",timeout=6000)
            assert await page.evaluate("()=>musicWarmupSpeech")==["Rest is over. Time to get back to work."]
        assert await page.evaluate("()=>wakeGuidedTrace.filter(m=>m.type==='haptic'&&m.style==='success').length")==1
        assert await page.evaluate("()=>!playingTestMusic.paused&&testMusicPauses===0")
        assert not await page.evaluate("()=>wakeGuidedTrace.some(m=>m.type==='guidedListen')")
        await page.wait_for_function("async()=> (await RWDB.get('kv','active')).restEnd===0")
        after=await page.evaluate("()=>RWDB.get('kv','active')")
        assert after["exercises"]==logged["exercises"]
        assert not outside,outside
        await ctx.close()
        return
    if warmup:
        snapshot=await page.evaluate("()=>RWDB.get('kv','active')")
        assert snapshot.get("phaseTimer") is None, "the explicit cardio warm-up must not start before the user chooses"
        assert await page.get_by_role("button",name="Start warm-up timer",exact=True).count()==1
        assert await page.evaluate("()=>!playingTestMusic.paused&&testMusicPauses===0")
        assert not outside,outside
        await ctx.close()
        return
    async def wake(previous,n):
        # Fire the wake the way the phone does: only while the app is listening with the setup it last sent.
        # Wake listening pauses while the app speaks (for example the "I didn't hear your feedback" retry
        # line), so a poll read just before that pause is stale and the app rightly ignores it. Checking and
        # firing in one step avoids that race on a slow runner; if the app never re-arms, this still times out.
        epoch=await (await page.wait_for_function("""e=>{
          // Armed with this poll = no coachWakeStop after it (every disarm sends one, and re-arming sends a
          // poll with a new epoch), and nothing right now (speech, a sheet, the mic) would disarm it.
          const poll=wakeGuidedTrace.findLast(m=>m.type==='coachWakePoll'||m.type==='coachWakeStop');
          if(poll?.type!=='coachWakePoll'||poll.epoch<=e||!coachWakeAllowed())return false;
          dispatchEvent(new CustomEvent('rw-coach-wake',{detail:{name:poll.name,epoch:poll.epoch}}));return poll.epoch;
        }""",arg=previous,timeout=15000)).json_value()
        await page.wait_for_function("n=>wakeGuidedTrace.filter(m=>m.type==='guidedListen').length===n",arg=n,timeout=15000)   # 3.5 s timed out once on a loaded CI runner (2026-12-22)
        capture=await page.evaluate("()=>wakeGuidedTrace.findLast(m=>m.type==='guidedListen')")
        assert capture["source"]=="wake"
        await expect(page.get_by_role("dialog")).to_have_count(0)
        return epoch,capture["id"]
    if shortcut_mix:
        if cached_receipt:
            import asyncio
            await page.evaluate("()=>armWorkoutAudio(true)")
            for _ in range(160):
                if any(r.get("text")=="Set logged." for r in voice_requests): break
                await asyncio.sleep(.05)
            assert any(r.get("text")=="Set logged." for r in voice_requests),voice_requests
            voice_requests.clear()
        await page.clock.install()
        if shortcut_mix=="paused":
            await page.get_by_role("button",name="Workout music",exact=True).click()
            view=page.get_by_role("dialog",name="Workout music",exact=True)
            await view.get_by_role("button",name="Pause",exact=True).click()
            await view.get_by_role("button",name="Done",exact=True).click()
            assert await page.evaluate("()=>playingTestMusic.paused")
        await page.evaluate("""()=>{
          window.simulateIOSRecordingRoute=true;wakeGuidedTrace.length=0;
          window.shortcutTrackSrc=playingTestMusic.src;window.shortcutPauses=testMusicPauses;
          dispatchEvent(new Event('rw-guided-wake'));
        }""")
        await page.wait_for_function("()=>wakeGuidedTrace.filter(m=>m.type==='guidedListen').length===1")
        capture=await page.evaluate("()=>wakeGuidedTrace.findLast(m=>m.type==='guidedListen')")
        assert capture.get("source")== (None if shortcut_mix=="paused" else "wake"),capture
        status=page.locator("#guidedStatus")
        async def spoken(id,text=None,notice=None):
            await page.evaluate("""detail=>dispatchEvent(new CustomEvent('rw-guided-result',{detail}))""",
                {"id":id,"text":text,"notice":notice})
        if shortcut_mix=="silence":
            await spoken(capture["id"],notice="I didn’t hear a clear command. Check in again or type it.")
            await expect(status).to_contain_text("I didn’t hear")
            await page.clock.run_for(2200)
        elif shortcut_mix in ("set","receipt","cached-receipt","missing-receipt","missing-question","revoked-receipt"):
            await spoken(capture["id"],"First set done: 8 reps at 135 pounds")
            await expect(status).to_contain_text("Listening for confirm or cancel")
            second=await page.evaluate("()=>wakeGuidedTrace.findLast(x=>x.type==='guidedListen')")
            assert second.get("source")=="wake" and second["id"]!=capture["id"]
            assert await page.evaluate("()=>RWDB.get('kv','active')")==before
            await spoken(capture["id"],"confirm")
            assert await page.evaluate("()=>RWDB.get('kv','active')")==before
            before_confirm_voice=len(voice_requests)
            before_phone_speech=await page.evaluate("()=>musicWarmupSpeech.length")
            await spoken(second["id"],"confirm")
            await page.wait_for_function("async()=> (await RWDB.get('kv','active')).exercises[0].sets[0].done")
            new=await page.evaluate("()=>RWDB.get('kv','active')")
            assert new["exercises"][0]["sets"][0]["w"]=="135" and new["exercises"][0]["sets"][0]["r"]=="8"
            assert new["exercises"][0]["sets"][1:]==before["exercises"][0]["sets"][1:]
            assert new["restSource"]["set"]=="bench-set"
            if shortcut_mix=="receipt":
                await expect(status).to_contain_text("Set saved.")
                assert await page.evaluate("()=>musicWarmupSpeech.includes('Set logged.')")
            else:
                retained=page.locator("#guidedPromptedSetReceipt")
                if shortcut_mix=="missing-question":
                    await page.clock.run_for(1200)
                    assert await page.evaluate("()=>[clipStarts,clipMic]")==[[],[]]
                    assert await page.evaluate("()=>RWDB.get('kv','active')")==new
                    # A cold question keeps its original foreground behavior;
                    # there is no new foreground fetch for the receipt.
                    assert all(r.get("text")==cached_question for r in voice_requests[before_confirm_voice:] if not r.get("cacheOnly"))
                    assert await page.evaluate("()=>!playingTestMusic.paused&&testMusicPauses===shortcutPauses")
                    assert not outside,outside
                    await ctx.close()
                    return
                if shortcut_mix=="revoked-receipt":
                    await page.wait_for_function("()=>clipStarts.includes(2)")
                    await page.evaluate("()=>{window.__rw.state.S.voiceEngine='cedar';}")
                    await page.clock.run_for(1200)
                    assert await page.evaluate("()=>[clipStarts,clipMic]")==[[2],[2]]
                    assert await page.evaluate("()=>wakeGuidedTrace.filter(m=>m.type==='guidedListen').length")==2
                    assert await page.evaluate("()=>RWDB.get('kv','active')")==new
                    assert not [r for r in voice_requests[before_confirm_voice:] if not r.get("cacheOnly")]
                    assert await page.evaluate("()=>!playingTestMusic.paused&&testMusicPauses===shortcutPauses")
                    assert not outside,outside
                    await ctx.close()
                    return
                if cached_receipt:
                    await page.clock.run_for(600)
                    await page.clock.run_for(600)
                    clips=await page.evaluate("()=>[clipStarts,clipEnds,clipMic]")
                    assert clips==([ [2,1],[2,1],[2,2] ] if shortcut_mix=="cached-receipt" else [[1],[1],[2]]),clips
                    assert not [r for r in voice_requests[before_confirm_voice:] if not r.get("cacheOnly")],voice_requests
                    assert await page.evaluate("()=>musicWarmupSpeech.length")==before_phone_speech
                await expect(status).to_contain_text("Listening for your feedback")
                await expect(retained).to_have_text("Set saved: Barbell bench press, set 1, 8 reps at 135 lb.")
            await spoken(second["id"],"confirm")
            assert await page.evaluate("()=>RWDB.get('kv','active')")==new
            assert await page.evaluate("()=>wakeGuidedTrace.filter(m=>m.type==='restStart').length")==1
            if shortcut_mix=="set":
                effort_mic=await page.evaluate("()=>wakeGuidedTrace.findLast(x=>x.type==='guidedListen').id")
                assert effort_mic!=second["id"]
                await spoken(effort_mic,"skip")
                await expect(retained).to_have_count(0)
                current=await page.evaluate("()=>RWDB.get('kv','active')")
                assert current["exercises"][0]["sets"][0]==new["exercises"][0]["sets"][0]
                assert current["restSource"]==new["restSource"]
        else:
            await spoken(capture["id"],"What’s next?")
            await expect(status).to_contain_text("Barbell bench press")
        if shortcut_mix not in ("set","receipt","cached-receipt","missing-receipt","missing-question","revoked-receipt"):
            assert await page.evaluate("()=>RWDB.get('kv','active')")==before
            assert await page.evaluate("()=>wakeGuidedTrace.filter(m=>m.type==='guidedListen').length")==1
        assert await page.evaluate("paused=>playingTestMusic.paused===paused&&playingTestMusic.src===shortcutTrackSrc&&testMusicPauses===shortcutPauses",shortcut_mix=="paused")
        assert not outside,outside
        await ctx.close()
        print("PASS native Workout Coach Check-in with local music",shortcut_mix)
        return
    if exercise_only=="selected":
        await page.clock.install()
        await page.evaluate("""()=>{
          window.simulateIOSRecordingRoute=true;wakeGuidedTrace.length=0;musicWarmupSpeech.length=0;
        }""")
        await page.get_by_role("button",name="Log set",exact=True).click()
        quick=page.locator("#quickSet")
        await quick.locator('input[name="reps"]').fill("8")
        await quick.get_by_role("button",name="Complete set",exact=True).click()
        await page.clock.run_for(1800)
        status=page.locator("#guidedStatus")
        await expect(status).to_contain_text("Coach couldn’t play that check-in")
        logged=await page.evaluate("()=>RWDB.get('kv','active')")
        assert logged["exercises"][0]["sets"][0]["done"] and not logged["exercises"][0].get("feedback")
        assert await page.evaluate("()=>!musicWarmupSpeech.length&&!wakeGuidedTrace.some(m=>m.type==='guidedListen')")
        await page.evaluate("()=>dispatchEvent(new Event('rw-guided-wake'))")
        await page.wait_for_function("()=>wakeGuidedTrace.some(m=>m.type==='guidedListen')")
        capture=await page.evaluate("()=>wakeGuidedTrace.findLast(m=>m.type==='guidedListen')")
        assert capture["source"]=="wake",capture
        await page.evaluate("""id=>dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text:'That felt hard'}}))""",capture["id"])
        await expect(status).to_contain_text("saved")
        saved=await page.evaluate("()=>RWDB.get('kv','active')")
        assert saved["exercises"][0]["feedback"]["effort"]=="hard",saved
        assert saved["exercises"][0]["sets"]==logged["exercises"][0]["sets"]
        assert saved["restEnd"]==logged["restEnd"] and saved["restSource"]==logged["restSource"]
        assert await page.evaluate("()=>!playingTestMusic.paused&&testMusicPauses===0&&!musicWarmupSpeech.length")
        assert not outside,outside
        await ctx.close()
        print("PASS unavailable selected-voice final exercise feedback stays visible and saves on fresh wake over music")
        return
    if exercise_only:
        await page.clock.install()
        await page.evaluate("()=>{window.simulateIOSRecordingRoute=true;musicWarmupSpeech.length=0;}")
        async def answer(ident,text):
            await page.evaluate("""([id,text])=>dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text}}))""",[ident,text])
        source=await page.evaluate("()=>playingTestMusic.src")
        _,first=await wake(0,1)
        await answer(first,"First set done: 8 reps at 135 pounds")
        status=page.locator("#guidedStatus")
        await expect(status).to_contain_text("Listening for confirm or cancel")
        confirmation=await page.evaluate("()=>wakeGuidedTrace.findLast(m=>m.type==='guidedListen').id")
        await answer(confirmation,"confirm")
        await page.clock.run_for(1200)
        logged=await page.evaluate("()=>RWDB.get('kv','active')")
        row=logged["exercises"][0]["sets"][0]
        assert (row["done"],row["r"],row["w"],row["u"])==(True,"8","135","lb"),logged
        assert logged["restSource"]["set"]==row["id"] and not logged["exercises"][0].get("feedback")
        await expect(status).to_contain_text("Listening for your feedback")
        voiced=await page.evaluate("()=>musicWarmupSpeech.filter(text=>text.includes('exercise feel overall'))")
        assert len(voiced)==1,voiced
        current=await page.evaluate("()=>wakeGuidedTrace.findLast(m=>m.type==='guidedListen')")
        assert current["id"] not in (first,confirmation) and current["source"]=="wake",current
        await answer(confirmation,"That felt too easy")
        assert await page.evaluate("()=>RWDB.get('kv','active')")==logged
        await answer(current["id"],"That felt hard")
        await expect(status).to_contain_text("saved")
        saved=await page.evaluate("()=>RWDB.get('kv','active')")
        assert saved["exercises"][0]["feedback"]["effort"]=="hard",saved
        assert saved["exercises"][0]["sets"]==logged["exercises"][0]["sets"]
        assert (saved["restSource"],saved["restEnd"])==(logged["restSource"],logged["restEnd"])
        assert await page.evaluate("src=>playingTestMusic.src===src&&!playingTestMusic.paused&&testMusicPauses===0",source)
        assert not outside,outside
        await ctx.close()
        print("PASS final spoken set and exercise-only feedback over local music")
        return
    if journey:
        snapshot=await page.evaluate("()=>RWDB.get('kv','active')")
        assert snapshot.get("phaseTimer") is None, "the explicit cardio warm-up must not start before the user chooses"
        assert await page.get_by_role("button",name="Start warm-up timer",exact=True).count()==1
        assert await page.evaluate("()=>!playingTestMusic.paused&&testMusicPauses===0")
        assert not outside,outside
        await ctx.close()
        return
        await page.clock.fast_forward(300500)
        await page.clock.run_for(1800)
        await expect(page.locator("#guidedStatus")).to_contain_text("Next up, Barbell bench press")
        assert await page.evaluate("()=>musicWarmupSpeech.filter(x=>x.includes('timer’s up')).length")==1
        before=await page.evaluate("()=>RWDB.get('kv','active')")
        async def reply(ident,speech):
            await page.evaluate("""([id,text])=>dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text}}))""",[ident,speech])
        epoch,first=await wake(0,1)
        await reply(first,"First set done: 8 reps at 135 pounds")
        await expect(page.locator("#guidedStatus")).to_contain_text("Listening for confirm or cancel")
        assert await page.evaluate("()=>musicWarmupSpeech.some(x=>x.includes('135'))")
        assert await page.evaluate("()=>RWDB.get('kv','active')")==before
        confirmation=await page.evaluate("()=>wakeGuidedTrace.findLast(m=>m.type==='guidedListen')")
        second=confirmation["id"]
        assert second!=first and confirmation["source"]=="wake",confirmation
        await reply(second,"confirm")
        await page.clock.run_for(500)
        await page.wait_for_function("async()=> (await RWDB.get('kv','active')).exercises[0].sets[0].done")
        logged=await page.evaluate("()=>RWDB.get('kv','active')")
        row=logged["exercises"][0]["sets"][0]
        assert row["done"] is True and row["r"]=="8" and row["w"]=="135",logged
        assert logged["restSource"]["set"]==row["id"],logged
        await expect(page.locator("#guidedStatus")).to_contain_text("Listening for your feedback")
        effort=await page.evaluate("()=>wakeGuidedTrace.findLast(m=>m.type==='guidedListen')")
        assert effort["id"] not in (first,second) and effort["source"]=="wake",effort
        await reply(second,"Too hard")
        assert await page.evaluate("()=>RWDB.get('kv','active')")==logged
        if background_effort:
            original=effort["id"]
            await page.evaluate("""()=>{
              window.returnFixtureHidden=true;
              Object.defineProperty(document,'hidden',{configurable:true,get:()=>returnFixtureHidden});
              document.dispatchEvent(new Event('visibilitychange'));
            }""")
            assert await page.evaluate("()=>openEffortMic===null")
            await reply(original,"Too hard")
            assert await page.evaluate("()=>RWDB.get('kv','active')")==logged
            await page.evaluate("""()=>{
              returnFixtureHidden=false;
              document.dispatchEvent(new Event('visibilitychange'));
            }""")
            await expect(page.locator("#guidedStatus")).to_contain_text("Mic off")
            assert await page.evaluate("()=>wakeGuidedTrace.filter(m=>m.type==='guidedListen').length")==3
            _,fresh=await wake(epoch,4)
            await expect(page.locator("#guidedStatus")).to_contain_text("Listening for your feedback")
            assert fresh!=original
            await reply(original,"Too hard")
            assert await page.evaluate("id=>openEffortMic===id",fresh)
            assert await page.evaluate("()=>RWDB.get('kv','active')")==logged
            effort={"id":fresh}
        if timed_out_effort:
            original=effort["id"]
            if retry_selected_voice:
                await page.evaluate("()=>{window.__rw.state.S.voiceEngine='coral';}")
            if native_effort_timeout:
                await page.evaluate("""id=>dispatchEvent(new CustomEvent('rw-guided-result',{detail:{
                  id,notice:'Mic off. Check in again when you’re ready.'
                }}))""",original)
                await page.clock.run_for(200)
            else:
                await page.clock.run_for(12400)
            await expect(page.locator("#guidedStatus")).to_contain_text("Say your wake phrase again or tap Voice check-in")
            retry_count=await page.evaluate("""()=>musicWarmupSpeech.filter(
              x=>x==="I didn’t hear your feedback. Say your wake phrase to try again.").length""")
            assert retry_count==(0 if retry_near_rest_end or retry_selected_voice else 1),await page.evaluate("()=>musicWarmupSpeech")
            if retry_selected_voice:
                await page.evaluate("()=>{window.__rw.state.S.voiceEngine='device';}")
            assert await page.evaluate("()=>openEffortMic===null")
            assert await page.evaluate("()=>RWDB.get('kv','active')")==logged
            _,fresh=await wake(epoch,4)
            assert fresh!=original
            await reply(original,"Too hard")
            assert await page.evaluate("id=>openEffortMic===id",fresh)
            assert await page.evaluate("()=>RWDB.get('kv','active')")==logged
            effort={"id":fresh}
        await reply(effort["id"],"It felt okay")
        await expect(page.locator("#guidedStatus")).to_contain_text("Saved feedback for Barbell bench press, set 1")
        await page.wait_for_function("()=>musicWarmupSpeech.some(x=>x.includes('Feedback saved'))",timeout=4000)
        logged["exercises"][0]["sets"][0]["feedback"]={"note":"It felt okay","effort":"right","stoppedEarly":False}
        assert await page.evaluate("()=>RWDB.get('kv','active')")==logged
        assert await page.evaluate("()=>openEffortMic===null")
        left=logged["restEnd"]-await page.evaluate("()=>Date.now()")
        await page.clock.fast_forward(left+150)
        await page.clock.run_for(2200)
        await expect(page.locator("#restCompletion")).to_contain_text("Rest is over")
        await page.wait_for_function("()=>musicWarmupSpeech.includes('Rest is over. Time to get back to work.')",timeout=6000)
        assert await page.evaluate("()=>musicWarmupSpeech.filter(x=>x.includes('Rest is over')).length")==1
        after=await page.evaluate("()=>RWDB.get('kv','active')")
        assert after["phaseTimer"]==logged["phaseTimer"] and after["exercises"]==logged["exercises"]
        assert "prePost" not in after and after["restEnd"]==0 and "restSource" not in after
        assert await page.evaluate("()=>wakeGuidedTrace.filter(m=>m.type==='guidedListen').length")==(4 if background_effort or timed_out_effort else 3)
        assert await page.evaluate("()=>!playingTestMusic.paused&&testMusicPauses===0&&invalidNativeIds===0")
        assert not outside,outside
        await ctx.close()
        print("PASS installed bridge: exact feedback, recovery, and rest handoff")
        return
    if finish_music:
        await page.evaluate("()=>{window.simulateIOSRecordingRoute=true;musicWarmupSpeech.length=0;}")
        epoch,first=await wake(0,1)
        async def result(id,text):
            await page.evaluate("""([id,text])=>dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text}}))""",[id,text])
        async def confirmation(n):
            await page.wait_for_function("n=>wakeGuidedTrace.filter(m=>m.type==='guidedListen').length===n",arg=n)
            packet=await page.evaluate("()=>wakeGuidedTrace.findLast(m=>m.type==='guidedListen')")
            assert packet.get("source")=="wake",packet
            assert await page.evaluate("()=>!playingTestMusic.paused&&testMusicPauses===0")
            return packet["id"]
        await result(first,"Finish my workout")
        if finish_music=="manual":
            await expect(page.locator("#guidedStatus")).to_contain_text("Finish the workout and save")
            assert await page.evaluate("()=>wakeGuidedTrace.filter(m=>m.type==='guidedListen').length")==1
            assert await page.evaluate("()=>RWDB.get('kv','active')")==before
            assert not await page.evaluate("()=>RWDB.all('sessions')")
            assert await page.evaluate("()=>!playingTestMusic.paused&&testMusicPauses===0")
            assert not outside,outside
            await ctx.close()
            return
        cancel=await confirmation(2)
        assert await page.evaluate("()=>RWDB.get('kv','active')")==before
        assert not await page.evaluate("()=>RWDB.all('sessions')")
        await result(cancel,"cancel")
        await expect(page.locator("#guidedStatus")).to_have_text("Workout finish canceled. Nothing was saved.")
        epoch,retry=await wake(epoch,3)
        await result(retry,"I'm done with my workout")
        confirm=await confirmation(4)
        await result(cancel,"confirm")
        assert await page.evaluate("()=>RWDB.get('kv','active')")==before
        await result(confirm,"confirm")
        await expect(page.get_by_role("dialog")).to_contain_text("Workout complete")
        after=await page.evaluate("()=>RWDB.all('sessions')")
        assert len(after)==1 and after[0][0]=="guided-music" and after[0][1]["setCount"]==1,after
        assert not await page.evaluate("()=>RWDB.get('kv','active')")
        assert await page.evaluate("()=>!playingTestMusic.paused&&testMusicPauses===0&&invalidNativeIds===0")
        assert not outside,outside
        await ctx.close()
        return
    epoch,first=await wake(0,1)
    if wake_failures:
        status=page.locator("#guidedStatus")
        async def fail(capture,notice):
            await page.evaluate("""([id,notice])=>dispatchEvent(
              new CustomEvent('rw-guided-result',{detail:{id,notice}}))""",[capture,notice])
        async def count_captures():
            return await page.evaluate("()=>wakeGuidedTrace.filter(m=>m.type==='guidedListen').length")
        cases=(
            ("Allow microphone and speech recognition access, or type your check-in.",
             "Allow microphone and speech recognition access"),
            ("On-device dictation is unavailable. Type your check-in.","On-device dictation is unavailable"),
            ("On-device dictation could not start. Type your check-in.","On-device dictation could not start"),
            ("The microphone is busy. Try again when ready.","The microphone is busy"),
            ("I couldn’t separate that command from the background. Try again or type it.","from the background"),
            ("Voice check-in was interrupted. Try again or type it.","Voice check-in was interrupted"),
            ("Internal raw fixture detail","Say your wake phrase again"),
        )
        capture=first
        for count,(notice,expected) in enumerate(cases,start=1):
            if count>1:
                previous=capture
                epoch,capture=await wake(epoch,count)
                await fail(previous,cases[0][0])
                await expect(status).to_contain_text("Listening for one command")
            await fail(capture,notice)
            await expect(status).to_contain_text(expected)
            await expect(status).not_to_contain_text("Internal raw fixture detail")
            assert await count_captures()==count
            assert await page.evaluate("()=>RWDB.get('kv','active')")==before
            assert await page.evaluate("()=>!playingTestMusic.paused&&testMusicPauses===0")
        await page.wait_for_timeout(850)
        assert await count_captures()==len(cases)
        assert not outside,outside
        await ctx.close()
        return
    if early_guided_retry:
        await page.evaluate("""id=>dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,
          notice:'I didn’t hear a clear command. Check in again or type it.'
        }}))""",first)
        if early_guided_retry=="hidden":
            await page.evaluate("""()=>{
              window.hiddenBeforeWakeRetry=true;
              Object.defineProperty(document,'hidden',{configurable:true,get:()=>hiddenBeforeWakeRetry});
              document.dispatchEvent(new Event('visibilitychange'));
            }""")
            await page.wait_for_timeout(850)
            await page.evaluate("""()=>{
              hiddenBeforeWakeRetry=false;document.dispatchEvent(new Event('visibilitychange'));
            }""")
            assert await page.evaluate("()=>wakeGuidedTrace.filter(m=>m.type==='guidedListen').length")==1
            assert await page.evaluate("()=>RWDB.get('kv','active')")==before
            assert await page.evaluate("()=>!playingTestMusic.paused&&testMusicPauses===0")
            assert not outside,outside
            await ctx.close()
            return
        await page.wait_for_function("()=>wakeGuidedTrace.filter(m=>m.type==='guidedListen').length===2",timeout=3200)
        retry=await page.evaluate("()=>wakeGuidedTrace.findLast(m=>m.type==='guidedListen')")
        assert retry["id"]!=first and retry["source"]=="wake"
        if early_guided_retry=="exhausted":
            await page.evaluate("""id=>dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,
              notice:'I didn’t hear a clear command. Check in again or type it.'
            }}))""",retry["id"])
            await expect(page.locator("#guidedStatus")).to_contain_text("Say your wake phrase again")
            await page.wait_for_timeout(850)
            assert await page.evaluate("()=>wakeGuidedTrace.filter(m=>m.type==='guidedListen').length")==2
            assert await page.evaluate("()=>RWDB.get('kv','active')")==before
            assert await page.evaluate("()=>!playingTestMusic.paused&&testMusicPauses===0")
            assert not outside,outside
            await ctx.close()
            return
        second=retry["id"]
    else:
        await page.evaluate("""id=>dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,notice:'Mic off.'}}))""",first)
        await expect(page.locator("#guidedStatus")).to_contain_text("Say your wake phrase again")
        epoch,second=await wake(epoch,2)
    assert second!=first
    if next_identity=="selected" or interval_identity=="selected":
        await page.evaluate("()=>{window.__rw.state.S.voiceEngine='coral';musicWarmupSpeech.length=0;}")
    count_rounds=isinstance(interval_identity,str) and interval_identity.startswith("rounds")
    await page.evaluate("""([old,id,text])=>{
      dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id:old,text:'Skip this exercise'}}));
      dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text}}));
    }""",[first,second,"How many cardio rounds do I have left?" if count_rounds else "What is my next lifting set?" if next_identity else "What's next?"])
    if count_rounds:
        answer="One round left: the current round." if interval_identity=="rounds-final" else "2 rounds left, including this one."
        await expect(page.locator("#guidedStatus")).to_have_text(answer,timeout=1600)
        spoken=await page.evaluate("answer=>musicWarmupSpeech.includes(answer)",answer)
        assert spoken==(interval_identity in ("rounds","rounds-final")),await page.evaluate("()=>musicWarmupSpeech")
    elif interval_identity:
        await expect(page.locator("#guidedStatus")).to_contain_text("Barbell bench press")
        said=await page.evaluate("()=>musicWarmupSpeech")
        assert ("After this cardio block, the next movement is Barbell bench press." in said)==(interval_identity is True),said
    elif next_identity:
        await expect(page.locator("#guidedStatus")).to_contain_text("Next lifting set: Barbell bench press, set 1")
        spoken=await page.evaluate("()=>musicWarmupSpeech.includes('Next lifting set: Barbell bench press, set 1.')")
        assert spoken==(next_identity!="selected"),await page.evaluate("()=>musicWarmupSpeech")
    else:
        await expect(page.locator("#guidedStatus")).to_contain_text("Barbell bench press")
    assert await page.evaluate("()=>!playingTestMusic.paused&&testMusicPauses===0&&invalidNativeIds===0")
    assert await page.evaluate("()=>RWDB.get('kv','active')")==before
    assert not outside,outside
    await ctx.close()


async def wake_local_music_handoff(browser, early_retry=False):
    """Only the mocked native bridge can hear the phrase; playback is local."""
    ctx=await browser.new_context(viewport={"width":390,"height":844},service_workers="block")
    posts=[]
    async def route(r):
        if not r.request.url.startswith(BASE+"/"):
            return await r.abort()
        if r.request.url==BASE+"/api/health":
            return await r.fulfill(json={"ok":True,"ai":True,"provider":"openai","passcode":False})
        if r.request.method not in ("GET","HEAD"):
            posts.append(r.request.url)
            return await r.abort()
        await r.continue_()
    await ctx.route("**/*",route)
    await ctx.add_init_script("""(()=>{
      window.wakeMessages=[];window.wakePlayers=[];window.webMic=0;window.synthHits=0;
      window.RW_NATIVE={platform:'ios',coachWake:true,guidedCoach:true};
      window.ReactNativeWebView={postMessage:raw=>wakeMessages.push(JSON.parse(raw))};
      const AudioCtor=window.Audio;
      window.Audio=function(...args){const a=new AudioCtor(...args);wakePlayers.push(a);return a;};
      Object.defineProperty(navigator.mediaDevices,'getUserMedia',{value:()=>{
        webMic++;return Promise.reject(new Error('No real microphone in this test'));
      }});
      Object.defineProperty(window,'speechSynthesis',{value:{getVoices:()=>[],speak(){synthHits++;},cancel(){}},configurable:true});
    })()""")
    page=await ctx.new_page()
    await page.goto(BASE+"/#train")
    await page.wait_for_function("()=>Boolean(window.RWDB&&window.__rw?.state.S)")
    await page.evaluate("""async()=>{
      const state=window.__rw.state.S,t=Date.now();
      Object.assign(state.settings,{guideAutoStart:false,aiConsent:true,aiConsentProvider:'openai',
        liveVoiceConsent:false,coachWakeEnabled:true,coachMicMuted:false,coachName:'Steve'});
      await RWDB.put('kv','state',state);
      await RWDB.put('kv','active',{id:'wake-music',name:'Wake music fixture',start:t-5000,
        restEnd:t+185000,restFor:'Bench',swaps:[],exercises:[{uid:'bench',exId:'barbell-bench-press',
          name:'Barbell bench press',kind:'strength',target:{sets:1,reps:'8',rest:60},sets:[{id:'set',t:'n'}]}]});
    }""")
    before=await page.evaluate("()=>RWDB.get('kv','active')")
    await page.reload()
    await page.wait_for_function("()=>wakeMessages.some(m=>m.type==='coachWakePoll'&&m.name==='Steve')")
    # The native wrapper can deliver a queued callback after the WKWebView
    # reload that created its lease. A same-name fresh arm must not accept it.
    prior_wake=await page.evaluate("()=>wakeMessages.findLast(m=>m.type==='coachWakePoll')")
    await page.reload()
    await page.wait_for_function("()=>wakeMessages.some(m=>m.type==='coachWakePoll'&&m.name==='Steve')")
    await page.evaluate("""w=>dispatchEvent(new CustomEvent('rw-coach-wake',{detail:
        {name:w.name,epoch:w.epoch}}))""",prior_wake)
    await page.wait_for_timeout(1200)
    await expect(page.get_by_role("dialog",name="Talk to Steve",exact=True)).to_have_count(0)
    assert await page.evaluate("()=>!wakeMessages.some(m=>m.type==='guidedListen')")
    # The 800 ms native-to-dictation handoff can straddle an interruption.
    # Returning to the same screen before the delay ends must not open its mic.
    cancelled_wake=await page.evaluate("""()=>{
      const wake=wakeMessages.findLast(m=>m.type==='coachWakePoll');
      dispatchEvent(new CustomEvent('rw-coach-wake',{detail:{name:wake.name,epoch:wake.epoch}}));
      setTimeout(()=>{
        Object.defineProperty(document,'hidden',{configurable:true,value:true});
        document.dispatchEvent(new Event('visibilitychange'));
        delete document.hidden;
        document.dispatchEvent(new Event('visibilitychange'));
      },100);
      return wake.epoch;
    }""")
    await page.wait_for_timeout(1100)
    await expect(page.get_by_role("dialog",name="Talk to Steve",exact=True)).to_have_count(0)
    assert await page.evaluate("()=>!wakeMessages.some(m=>m.type==='guidedListen')")
    await page.wait_for_function("e=>wakeMessages.some(m=>m.type==='coachWakePoll'&&m.epoch>e)",arg=cancelled_wake)
    assert await page.evaluate("()=>wakePlayers.length===0&&webMic===0&&synthHits===0")
    await page.get_by_role("button",name="Workout music",exact=True).click()
    music=page.get_by_role("dialog",name="Workout music",exact=True)
    await music.locator("#rwAudioFile").set_input_files({"name":"Wake music.wav","mimeType":"audio/wav","buffer":wav_fixture()})
    await music.get_by_role("button",name="Play",exact=True).click()
    await expect(music.get_by_role("status")).to_have_text("Playing: Wake music.wav")
    await music.get_by_role("button",name="Done",exact=True).click()
    await page.wait_for_function("()=>wakeMessages.findLastIndex(m=>m.type==='coachWakePoll')>wakeMessages.findLastIndex(m=>m.type==='coachWakeStop')")
    await page.evaluate("""()=>{
      const player=window.ownedWakePlayer=wakePlayers.find(a=>a.src.startsWith('blob:'));
      player.currentTime=7;
      window.ownedWakeSource=player.src;
      window.ownedWakeMediaEvents=[];
      for(const type of ['pause','play','ended'])player.addEventListener(type,()=>ownedWakeMediaEvents.push(type));
      window.acceptedWake=wakeMessages.findLast(v=>v.type==='coachWakePoll');
      dispatchEvent(new CustomEvent('rw-coach-wake',{detail:{name:acceptedWake.name,epoch:acceptedWake.epoch}}));
    }""")
    panel=page.get_by_role("dialog",name="Talk to Steve",exact=True)
    await expect(panel).to_be_visible()
    await page.wait_for_function("()=>wakeMessages.some(m=>m.type==='guidedListen'&&m.source==='wake')")
    assert await page.evaluate("()=>wakeMessages.filter(m=>m.type==='guidedListen').length===1")
    assert await page.evaluate("()=>!ownedWakePlayer.paused&&ownedWakePlayer.src===ownedWakeSource&&ownedWakePlayer.currentTime>=7&&ownedWakeMediaEvents.length===0")
    if early_retry:
        first=await page.evaluate("()=>wakeMessages.find(m=>m.type==='guidedListen').id")
        await page.evaluate("""id=>{
          dispatchEvent(new CustomEvent('rw-guided-ready',{detail:{id:'stale'}}));
          dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,notice:'I didn’t hear a clear command. Check in again or type it.'}}));
        }""",first)
        await page.wait_for_function("()=>wakeMessages.filter(m=>m.type==='guidedListen').length===2",timeout=3600)
        fresh=await page.evaluate("()=>wakeMessages.findLast(m=>m.type==='guidedListen').id")
        assert fresh!=first
        await page.evaluate("""([old,id])=>{
          dispatchEvent(new CustomEvent('rw-guided-ready',{detail:{id:old}}));
          for(let i=0;i<2;i++)dispatchEvent(new CustomEvent('rw-guided-ready',{detail:{id}}));
        }""",[first,fresh])
        await expect(panel.locator("#liveCoachStatus")).to_contain_text("I’m listening",timeout=3500)
        assert await page.evaluate("()=>wakeMessages.filter(m=>m.type==='haptic'&&m.style==='listening').length===1")
        await page.evaluate("""id=>dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,notice:'I didn’t hear a clear command. Check in again or type it.'}}))""",fresh)
        await expect(panel.locator("#liveCoachStatus")).to_contain_text("didn’t hear a clear command")
        await page.wait_for_timeout(950)
        assert await page.evaluate("()=>wakeMessages.filter(m=>m.type==='guidedListen').length===2&&!ownedWakePlayer.paused&&ownedWakeMediaEvents.length===0&&!webMic&&!synthHits")
        assert await page.evaluate("()=>RWDB.get('kv','active')")==before
        assert not posts,posts
        await ctx.close()
        return
    await page.evaluate("""()=>{
      window.acceptedCapture=wakeMessages.find(m=>m.type==='guidedListen');
      dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id:acceptedCapture.id,text:'Workout music status'}}));
    }""")
    await expect(panel.locator("#liveCoachStatus")).to_contain_text("Workout music is playing")
    await panel.get_by_role("button",name="Close",exact=True).click()
    await expect(panel).to_have_count(0)
    await page.wait_for_function("()=>wakeMessages.some(m=>m.type==='coachWakePoll'&&m.name==='Steve'&&m.epoch>acceptedWake.epoch)")
    await page.evaluate("""()=>{
      dispatchEvent(new CustomEvent('rw-coach-wake',{detail:{name:acceptedWake.name,epoch:acceptedWake.epoch}}));
      dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id:acceptedCapture.id,text:'Pause my workout music'}}));
    }""")
    await page.wait_for_timeout(1000)
    await expect(panel).to_have_count(0)
    assert await page.evaluate("()=>wakeMessages.filter(m=>m.type==='guidedListen').length===1")
    assert await page.evaluate("()=>webMic===0&&synthHits===0&&!ownedWakePlayer.paused&&ownedWakePlayer.src===ownedWakeSource&&ownedWakePlayer.currentTime>7&&ownedWakeMediaEvents.length===0")

    async def another_wake():
        return await page.evaluate("""()=>{
          const wake=wakeMessages.findLast(m=>m.type==='coachWakePoll');
          dispatchEvent(new CustomEvent('rw-coach-wake',{detail:{name:wake.name,epoch:wake.epoch}}));
          return wake.epoch;
        }""")

    async def wait_new_capture(count):
        await expect(panel).to_be_visible()
        await page.wait_for_function("n=>wakeMessages.filter(m=>m.type==='guidedListen').length===n",arg=count)
        capture=await page.evaluate("()=>wakeMessages.findLast(m=>m.type==='guidedListen')")
        assert capture["source"]=="wake" and capture["id"]!=await page.evaluate("acceptedCapture.id")
        return capture["id"]

    async def recognize(capture, words):
        await page.evaluate("""([id,text])=>dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text}}))""",[capture,words])

    # A stale callback must not consume the next genuine wake's microphone turn.
    second_epoch=await another_wake()
    second_capture=await wait_new_capture(2)
    stale_capture=await page.evaluate("acceptedCapture.id")
    await recognize(stale_capture,"Stop workout music")
    await expect(panel.locator("#liveCoachStatus")).to_contain_text("Getting the microphone ready")
    assert await page.evaluate("()=>!ownedWakePlayer.paused&&ownedWakeMediaEvents.length===0")
    await recognize(second_capture,"Pause my workout music")
    await expect(panel.locator("#liveCoachStatus")).to_have_text("Workout music is paused.")
    await page.wait_for_function("()=>ownedWakePlayer.paused&&ownedWakeMediaEvents.join(',')==='pause'")
    pause_at=await page.evaluate("ownedWakePlayer.currentTime")
    await panel.get_by_role("button",name="Close",exact=True).click()
    await page.wait_for_function("e=>wakeMessages.some(m=>m.type==='coachWakePoll'&&m.name==='Steve'&&m.epoch>e)",arg=second_epoch)
    await another_wake()
    third_capture=await wait_new_capture(3)
    assert third_capture!=second_capture
    await recognize(third_capture,"Resume my workout music")
    await expect(panel.locator("#liveCoachStatus")).to_have_text("Workout music is playing.")
    await page.wait_for_function("time=>!ownedWakePlayer.paused&&ownedWakePlayer.currentTime>=time&&ownedWakeMediaEvents.join(',')==='pause,play'",arg=pause_at)
    assert await page.evaluate("()=>ownedWakePlayer.src===ownedWakeSource&&webMic===0&&synthHits===0")
    assert not posts and await page.evaluate("()=>RWDB.get('kv','active')")==before
    await ctx.close()
    print("PASS: mocked native named wakes preserve local music until fresh pause/resume commands and reject stale callbacks")


async def apple_music_stays_in_train(browser):
    """Exercise the in-app Apple Music path, with a simulated native library."""
    ctx=await browser.new_context(viewport={"width":390,"height":844},service_workers="block")
    blocked=[]
    async def local(route):
        if not route.request.url.startswith(BASE+"/") or route.request.method not in ("GET","HEAD"):
            blocked.append(route.request.url)
            return await route.abort()
        if route.request.url==BASE+"/api/health":
            return await route.fulfill(json={"ok":True,"ai":False,"passcode":False})
        await route.continue_()
    await ctx.route("**/*",local)
    await ctx.add_init_script("""window.musicRequests=[];window.musicOpenCount=0;window.musicNativeReady=false;window.musicIgnored=0;
      window.open=()=>{musicOpenCount++;return null;};
      window.RW_NATIVE={platform:'ios',guidedCoach:true,appleMusic:true,coachWake:true};
      window.ReactNativeWebView={postMessage:raw=>{
        const message=JSON.parse(raw);
        if(message.type==='guidedReady')musicNativeReady=true;
        if(message.type==='appleMusic'&&!musicNativeReady){musicIgnored++;return;}
        musicRequests.push(message);
      }};
      window.musicResult=(id,result)=>window.dispatchEvent(new CustomEvent('rw-apple-music',{detail:{id,...result}}));
    """)
    page=await ctx.new_page()
    errors=[]
    page.on("pageerror",lambda error:errors.append(str(error)))
    await page.goto(BASE+"/#today")
    await page.get_by_role("button",name="Start blank workout",exact=True).click()
    await page.evaluate("""async()=>{const {S}=window.__rw.state;
      S.settings.coachWakeEnabled=true;
      await RWDB.put('kv','state',S);
    }""")
    await page.get_by_role("button",name="Add exercise",exact=True).click()
    await page.locator("#pickSafe").uncheck()
    await page.locator("#pickQ").fill("Barbell bench press")
    await page.locator('#pickList [data-pick="barbell-bench-press"]').first.click()
    await page.wait_for_function("async()=> (await RWDB.get('kv','active'))?.exercises?.length===1")
    before=await page.evaluate("()=>RWDB.get('kv','active')")
    await page.get_by_role("button",name="Workout music",exact=True).click()
    panel=page.get_by_role("dialog",name="Workout music",exact=True)
    status=panel.locator("#rwAppleStatus")
    await page.evaluate("()=>{musicNativeReady=false}")
    await expect(panel.get_by_role("button",name="Done",exact=True)).to_be_visible()
    await expect(panel.get_by_role("button",name="Play music",exact=True)).to_be_visible()
    await panel.get_by_role("button",name="Allow Apple Music access").click()
    await expect(status).to_have_text("Waiting for iPhone music permission…")
    async def requested(count):
        await page.wait_for_function("n=>musicRequests.filter(m=>m.type==='appleMusic'&&!m.auto).length===n",arg=count)
        return await page.evaluate("()=>musicRequests.findLast(m=>m.type==='appleMusic'&&!m.auto)")
    async def deliver(request,result):
        await page.evaluate("([id,result])=>musicResult(id,result)",[request["id"],result])
    auth=await requested(1)
    assert auth["action"]=="authorize"
    await deliver(auth,{"ok":False,"reason":"permission"})
    await expect(status).to_have_text("iPhone didn’t allow BeyondRep to use Apple Music, and it won’t ask again from here. Open iPhone Settings → Apps → BeyondRep and turn on Media & Apple Music, then come back and tap Play music.")
    await expect(panel).to_be_visible()
    await expect(page).to_have_url(BASE+"/#train")
    await panel.get_by_role("button",name="Allow Apple Music access").click()
    grant=await requested(2)
    assert grant["action"]=="authorize" and grant["id"]!=auth["id"]
    await deliver(grant,{"ok":True})
    await expect(status).to_have_text("Apple Music access is enabled.")
    await expect(panel.get_by_label("Find music")).to_be_hidden()
    await expect(panel.get_by_text("Choose audio files",exact=True)).to_be_hidden()
    await panel.get_by_text("Find different music",exact=True).click()
    await panel.get_by_label("Find music").fill("Fixture training mix")
    await panel.get_by_label("Search type").select_option("playlist")
    await panel.get_by_role("button",name="Find and play",exact=True).click()
    find=await requested(3)
    assert (find["action"],find["kind"],find["term"])==("search","playlist","Fixture training mix")
    await deliver(auth,{"ok":True,"state":"playing","title":"Invalid old result"})
    await expect(status).to_have_text("Looking in your music library…")
    await deliver(find,{"ok":True,"state":"playing","title":"Fixture training mix"})
    await expect(status).to_have_text("Playing: Fixture training mix")
    await panel.get_by_role("button",name="Done",exact=True).click()
    assert await page.evaluate("()=>RWDB.get('kv','active')")==before
    await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
    await page.get_by_label("Speak workout cues",exact=True).uncheck()
    await page.get_by_role("button",name="Start guided workout",exact=True).click()
    before=await page.evaluate("()=>RWDB.get('kv','active')")
    async def dictate(words, *, music_mix=False):
        old=await page.evaluate("()=>musicRequests.filter(m=>m.type==='guidedListen').length")
        await page.get_by_role("button",name="Voice check-in",exact=True).click()
        await page.wait_for_function("n=>musicRequests.filter(m=>m.type==='guidedListen').length===n+1",arg=old)
        capture=await page.evaluate("()=>musicRequests.findLast(m=>m.type==='guidedListen')")
        assert (capture.get("source")=="wake")==music_mix,capture
        await page.evaluate("""text=>{
          const {id}=musicRequests.findLast(m=>m.type==='guidedListen');
          dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text}}));
        }""",words)
    await dictate("Pause my workout music",music_mix=True)
    pause=await requested(4)
    assert pause["action"]=="pause"
    await deliver(pause,{"ok":True,"state":"paused","title":"Fixture training mix"})
    await expect(page.locator("#guidedStatus")).to_contain_text("Paused: Fixture training mix")
    await dictate("Resume my workout music")
    resume=await requested(5)
    assert resume["action"]=="resume" and resume["id"]!=pause["id"]
    await deliver(resume,{"ok":True,"state":"playing","title":"Fixture training mix"})
    await expect(page.locator("#guidedStatus")).to_contain_text("Playing: Fixture training mix")
    # This Shortcut is a local read only. It uses the confirmed mix route
    # without querying or changing the shared Apple Music queue.
    old=await page.evaluate("()=>musicRequests.filter(m=>m.type==='guidedListen').length")
    await page.evaluate("()=>dispatchEvent(new Event('rw-guided-wake'))")
    await page.wait_for_function("n=>musicRequests.filter(m=>m.type==='guidedListen').length===n+1",arg=old)
    capture=await page.evaluate("()=>musicRequests.findLast(m=>m.type==='guidedListen')")
    assert capture.get("source")=="wake",capture
    await page.evaluate("""id=>dispatchEvent(new CustomEvent('rw-guided-result',
      {detail:{id,text:'What’s next?'}}))""",capture["id"])
    await expect(page.locator("#guidedStatus")).to_contain_text("Barbell bench press")
    assert await page.evaluate("()=>musicRequests.filter(m=>m.type==='appleMusic'&&!m.auto).length")==5

    # The real installed wake entry point should also stay in Guided,
    # not open the general conversation and take over the music route.
    previous=await page.evaluate("()=>musicRequests.filter(m=>m.type==='coachWakePoll').length")
    await page.wait_for_function("n=>musicRequests.filter(m=>m.type==='coachWakePoll').length>n",arg=previous)
    count=await page.evaluate("()=>musicRequests.filter(m=>m.type==='guidedListen').length")
    await page.evaluate("""()=>{const {name,epoch}=musicRequests.findLast(m=>m.type==='coachWakePoll');
      dispatchEvent(new CustomEvent('rw-coach-wake',{detail:{name,epoch}}));}""")
    await page.wait_for_function("n=>musicRequests.filter(m=>m.type==='guidedListen').length===n+1",arg=count)
    await expect(page.get_by_role("dialog")).to_have_count(0)
    wake_capture=await page.evaluate("()=>musicRequests.findLast(x=>x.type==='guidedListen')")
    assert wake_capture.get("source")=="wake",wake_capture
    await page.evaluate("""id=>dispatchEvent(new CustomEvent('rw-guided-result',
      {detail:{id,text:'What is my next lifting set?'}}))""",wake_capture["id"])
    await expect(page.locator("#guidedStatus")).to_contain_text("Barbell bench press")
    assert await page.evaluate("()=>musicRequests.filter(m=>m.type==='appleMusic'&&!m.auto).length")==5
    await expect(page).to_have_url(BASE+"/#train")
    assert len(ctx.pages)==1 and await page.evaluate("musicOpenCount") == 0
    assert await page.evaluate("()=>RWDB.get('kv','active')")==before
    await page.get_by_role("button",name="Workout music",exact=True).click()
    await page.clock.install()
    await panel.get_by_role("button",name="Allow Apple Music access",exact=True).click()
    timed_out=await requested(6)
    await expect(status).to_have_text("Waiting for iPhone music permission…")
    await page.clock.fast_forward(12100)
    await expect(status).to_contain_text("If iPhone shows a permission prompt")
    await expect(panel.get_by_role("button",name="Play music",exact=True)).to_be_enabled()
    await deliver(timed_out,{"ok":True})
    await expect(status).to_contain_text("If iPhone shows a permission prompt")
    await panel.get_by_role("button",name="Refresh",exact=True).click()
    await requested(7)
    await page.clock.fast_forward(5100)
    await expect(status).to_contain_text("Check playback before trying again")
    await panel.get_by_role("button",name="Refresh",exact=True).click()
    leave=await requested(8)
    await panel.get_by_role("button",name="Done",exact=True).click()
    await expect(panel).to_have_count(0)
    await deliver(leave,{"ok":True,"state":"playing","title":"Closed panel result"})
    await page.get_by_role("button",name="Workout music",exact=True).click()
    await expect(status).to_have_text("")
    await expect(panel.get_by_label("Find music")).to_be_hidden()
    await panel.get_by_role("button",name="Play music",exact=True).click()
    continue_queue=await requested(9)
    assert (continue_queue["action"],continue_queue["term"])==("resume",""),continue_queue
    await deliver(leave,{"ok":True,"state":"playing","title":"Stale music result"})
    await expect(status).to_have_text("Contacting Apple Music…")
    await deliver(continue_queue,{"ok":True,"state":"paused","title":"Previous playlist track"})
    await expect(status).to_have_text("Apple Music resume requested. Check Now playing.")
    await page.clock.run_for(1000)
    start_check=await requested(10)
    assert start_check["action"]=="status",start_check
    await deliver(start_check,{"ok":True,"state":"paused","title":"Previous playlist track"})
    await panel.get_by_role("button",name="Play music",exact=True).click()
    no_queue=await requested(11)
    assert no_queue["action"]=="resume"
    await deliver(no_queue,{"ok":False,"reason":"empty-queue"})
    await expect(status).to_contain_text("Start your playlist in Music once")
    assert await page.evaluate("()=>musicRequests.filter(m=>m.type==='appleMusic'&&!m.auto).length")==11
    await panel.get_by_role("button",name="Done",exact=True).click()
    await dictate("Play my workout music")
    spoken_play=await requested(12)
    assert (spoken_play["action"],spoken_play["term"])==("resume",""),spoken_play
    await deliver(spoken_play,{"ok":True,"state":"playing","title":"Previous playlist track"})
    await expect(page.locator("#guidedStatus")).to_contain_text("Playing: Previous playlist track")
    await page.clock.fast_forward(60100)
    await dictate("What’s next?")
    await expect(page.locator("#guidedStatus")).to_contain_text("Barbell bench press")
    assert await page.evaluate("()=>musicRequests.filter(m=>m.type==='appleMusic'&&!m.auto).length")==12
    await page.get_by_role("button",name="Workout music",exact=True).click()
    await panel.get_by_role("button",name="Refresh",exact=True).click()
    old_visit=await requested(13)
    await page.evaluate("""()=>{
      Object.defineProperty(document,'hidden',{configurable:true,value:true});
      document.dispatchEvent(new Event('visibilitychange'));
      delete document.hidden;
      document.dispatchEvent(new Event('visibilitychange'));
    }""")
    await deliver(old_visit,{"ok":True,"state":"playing","title":"Result from before leaving"})
    await panel.get_by_role("button",name="Done",exact=True).click()
    await dictate("What is my next lifting set?")
    await expect(page.locator("#guidedStatus")).to_contain_text("Barbell bench press")
    assert await page.evaluate("()=>musicRequests.filter(m=>m.type==='appleMusic'&&!m.auto).length")==13
    assert len(ctx.pages)==1 and await page.evaluate("musicOpenCount") == 0
    assert await page.evaluate("musicIgnored")==0
    assert await page.evaluate("()=>RWDB.get('kv','active')")==before
    assert not blocked and not errors,(blocked,errors)
    await ctx.close()
    print("PASS: mock native Apple Music permission, library controls and Guided pause/resume stay inside Train")


async def guided_timer_apple_music_confirmation(browser, stale=False, interval=False):
    """A delayed timer review must keep the previously chosen music-safe mic."""
    ctx=await browser.new_context(viewport={"width":390,"height":844},service_workers="block")
    blocked=[]
    async def local(r):
        if not r.request.url.startswith(BASE+"/") or r.request.method not in ("GET","HEAD"):
            blocked.append(r.request.url);return await r.abort()
        if r.request.url.endswith("/api/health"):
            return await r.fulfill(json={"ok":True,"ai":False})
        await r.continue_()
    await ctx.route("**/*",local)
    await ctx.add_init_script("""window.timerMusicTrace=[];window.nativePlaying=false;window.timerSpeech=null;
      window.RW_NATIVE={platform:'ios',guidedCoach:true,coachWake:true,appleMusic:true};
      window.ReactNativeWebView={postMessage:raw=>{
        const m=JSON.parse(raw);timerMusicTrace.push(m);
        if(m.type==='guidedListen'&&m.source!=='wake')nativePlaying=false;
      }};
      window.SpeechSynthesisUtterance=class{constructor(text){this.text=text}};
      Object.defineProperty(window,'speechSynthesis',{value:{
        getVoices:()=>[{name:'Installed',lang:'en-US',localService:true}],cancel(){},
        speak(u){
          if(/^Pause the current (rest timer|cardio interval)/.test(u.text))timerSpeech=u;
          else queueMicrotask(()=>u.onend?.());
        }
      }});""")
    page=await ctx.new_page();errors=[]
    page.on("pageerror",lambda e:errors.append(str(e)))
    await page.goto(BASE+"/#train")
    await page.wait_for_function("()=>!!window.__rw?.state.S")
    await page.evaluate("""async interval=>{
      const n=Date.now(),s=window.__rw.state.S;
      Object.assign(s.settings,{coachWakeEnabled:true,coachMicMuted:false,guideAutoStart:false,guideSpoken:true,
        guideEffort:false,guideHeartRate:false,guideConfirmationMic:true,deviceRoutineReadback:true,deviceVoiceFallback:true,sound:false});
      s.voiceEngine='device';
      await RWDB.put('kv','state',s);
      if(interval){
        const bike={uid:'bike',exId:'spin-bike-intervals',name:'Spin bike — intervals',kind:'cardio',
          target:{sets:2,reps:'180 s hard',rest:60},sets:[{id:'work',t:'n',done:false},{id:'next',t:'n',done:false}]};
        await RWDB.put('kv','active',{id:'timer-music',name:'Workout',start:n-30000,swaps:[],
          interval:{clockId:'apple-music-timer',exercise:bike.uid,exId:bike.exId,sets:['work','next'],
            work:180,recovery:60,phase:'work',index:0,end:n+175000},exercises:[bike]});
        return;
      }
      await RWDB.put('kv','active',{id:'timer-music',name:'Workout',start:n-30000,swaps:[],
        restEnd:n+175000,restFor:'Barbell bench press',restSource:{exercise:'bench',set:'logged',at:n-5000},
        exercises:[{uid:'bench',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',
          target:{sets:2,reps:'8',rest:180},sets:[{id:'logged',t:'n',done:true,at:n-5000,w:'135',r:'8',u:'lb'},{id:'open',t:'n',done:false}]}]});
    }""",interval)
    await page.reload()
    await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
    await page.get_by_label("Speak workout cues",exact=True).check()
    await page.locator("#guideConfirmationMic").check()
    await page.get_by_role("button",name="Start guided workout",exact=True).click()
    await page.get_by_role("button",name="Workout music",exact=True).click()
    panel=page.get_by_role("dialog",name="Workout music",exact=True)
    await page.clock.install()
    from datetime import datetime, timezone
    now=await page.evaluate("()=>Date.now()+100")
    await page.clock.pause_at(datetime.fromtimestamp(now/1000,timezone.utc))
    await panel.get_by_role("button",name="Refresh",exact=True).click()
    await page.evaluate("""()=>{
      const {id}=timerMusicTrace.findLast(x=>x.type==='appleMusic'&&!x.auto);
      nativePlaying=true;
      dispatchEvent(new CustomEvent('rw-apple-music',{detail:{id,ok:true,state:'playing',title:'Existing Apple queue'}}));
    }""")
    await expect(panel.locator("#rwAppleStatus")).to_have_text("Playing: Existing Apple queue")
    await panel.get_by_role("button",name="Done",exact=True).click()
    await page.clock.fast_forward(57000)
    await page.evaluate("""()=>{
      const {name,epoch}=timerMusicTrace.findLast(x=>x.type==='coachWakePoll');
      dispatchEvent(new CustomEvent('rw-coach-wake',{detail:{name,epoch}}));
    }""")
    await page.clock.run_for(1300)
    first=await page.evaluate("()=>timerMusicTrace.findLast(x=>x.type==='guidedListen')")
    assert first and first["source"]=="wake",first
    before=await page.evaluate("()=>RWDB.get('kv','active')")
    command="Pause my cardio interval" if interval else "Pause my rest timer"
    pause_button="Pause cardio intervals" if interval else "Pause rest timer"
    resume_button="Resume cardio intervals" if interval else "Resume rest timer"
    await page.evaluate("""([id,text])=>dispatchEvent(new CustomEvent('rw-guided-result',
      {detail:{id,text}}))""",[first["id"],command])
    await expect(page.locator("#guidedStatus")).to_contain_text("Pause the current "+("cardio interval" if interval else "rest timer"))
    assert await page.evaluate("()=>!!timerSpeech")
    assert await page.evaluate("()=>RWDB.get('kv','active')")==before
    if stale:
        await page.get_by_role("button",name=pause_button,exact=True).click()
        await page.get_by_role("button",name=resume_button,exact=True).wait_for()
        paused=await page.evaluate("()=>RWDB.get('kv','active')")
    await page.clock.run_for(2600)
    await page.evaluate("()=>timerSpeech.onend?.()")
    await page.clock.run_for(100)
    captures=await page.evaluate("()=>timerMusicTrace.filter(x=>x.type==='guidedListen')")
    if stale:
        assert len(captures)==1,captures
        assert await page.evaluate("()=>RWDB.get('kv','active')")==paused
    else:
        assert len(captures)==2 and captures[1].get("source")=="wake",captures
        await page.evaluate("""id=>dispatchEvent(new CustomEvent('rw-guided-result',
          {detail:{id,text:'confirm'}}))""",captures[1]["id"])
        await page.get_by_role("button",name=resume_button,exact=True).wait_for()
        after=await page.evaluate("()=>RWDB.get('kv','active')")
        if interval:
            assert after["interval"]["pausedMs"]>0 and after["interval"]["end"]==0
            assert after["interval"]["phase"]==before["interval"]["phase"]
            assert after["interval"]["clockId"]==before["interval"]["clockId"]
        else:
            assert after["restEnd"]==0 and after["restPausedMs"]>0
            assert after["restSource"]==before["restSource"]
        assert after["exercises"]==before["exercises"]
    assert await page.evaluate("()=>nativePlaying&&timerMusicTrace.filter(x=>x.type==='appleMusic'&&!x.auto).length===1")
    assert not blocked and not errors,(blocked,errors)
    await ctx.close()
    print("PASS Apple Music survives an exact timer review",stale,interval)


async def guided_apple_start_confirmation(browser, interrupt=""):
    """A deliberate Play can finish starting after the native reply."""
    ctx=await browser.new_context(viewport={"width":390,"height":844},service_workers="block")
    bad=[]
    async def local(route):
        request=route.request
        if not request.url.startswith(BASE+"/") or request.method not in ("GET","HEAD"):
            bad.append(request.url)
            return await route.abort()
        if request.url.endswith("/api/health"):
            return await route.fulfill(json={"ok":True,"ai":False})
        await route.continue_()
    await ctx.route("**/*",local)
    await ctx.add_init_script("""window.startTrace=[];
      window.RW_NATIVE={platform:'ios',guidedCoach:true,appleMusic:true};
      window.ReactNativeWebView={postMessage:raw=>startTrace.push(JSON.parse(raw))};
      window.startCommands=()=>startTrace.filter(x=>x.type==='appleMusic'&&!x.auto);
      window.startResponse=(req,result)=>dispatchEvent(new CustomEvent('rw-apple-music',
        {detail:{id:req.id,...result}}));""")
    page=await ctx.new_page()
    await page.goto(BASE+"/#today")
    await page.get_by_role("button",name="Start blank workout",exact=True).click()
    await page.get_by_role("button",name="Add exercise",exact=True).click()
    await page.locator("#pickSafe").uncheck()
    await page.locator("#pickQ").fill("Barbell bench press")
    await page.locator('#pickList [data-pick="barbell-bench-press"]').first.click()
    await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
    await page.get_by_label("Speak workout cues",exact=True).uncheck()
    await page.get_by_role("button",name="Start guided workout",exact=True).click()
    await page.get_by_role("button",name="Workout music",exact=True).click()
    await page.clock.install()
    await page.clock.pause_at(await page.evaluate("()=>Date.now()+10"))
    panel=page.get_by_role("dialog",name="Workout music",exact=True)
    await panel.get_by_role("button",name="Play music",exact=True).click()
    req=await page.evaluate("()=>startCommands()[0]")
    assert req["action"]=="resume" and req["term"]=="",req
    await page.evaluate("req=>startResponse(req,{ok:true,state:'paused',title:'Existing queue'})",req)
    await expect(panel.locator("#rwAppleStatus")).to_contain_text("resume requested")
    if interrupt=="pause":
        await panel.get_by_role("button",name="Pause music",exact=True).click()
        newest=await page.evaluate("()=>startCommands().at(-1)")
        assert newest["action"]=="pause",newest
        await page.evaluate("req=>startResponse(req,{ok:true,state:'paused'})",newest)
    await panel.get_by_role("button",name="Done",exact=True).click()
    if interrupt=="bridge":
        await page.evaluate("()=>window.ReactNativeWebView={...window.ReactNativeWebView}")
    if interrupt=="hidden":
        await page.evaluate("""()=>{Object.defineProperty(document,'hidden',{configurable:true,value:true});
          document.dispatchEvent(new Event('visibilitychange'));delete document.hidden;
          document.dispatchEvent(new Event('visibilitychange'));}""")
    await page.clock.run_for(1100)
    actions=await page.evaluate("()=>startCommands().map(x=>x.action)")
    if interrupt in ("pause","hidden","bridge"):
        assert actions==(["resume","pause"] if interrupt=="pause" else ["resume"]),actions
    else:
        assert actions==["resume","status"],actions
        poll=await page.evaluate("()=>startCommands().at(-1)")
        assert poll["id"]!=req["id"] and poll["term"]=="",poll
        if interrupt=="late":
            await page.evaluate("""()=>{Object.defineProperty(document,'hidden',{configurable:true,value:true});
              document.dispatchEvent(new Event('visibilitychange'));delete document.hidden;
              document.dispatchEvent(new Event('visibilitychange'));}""")
        result={"ok":True,"state":"playing" if interrupt!="still-paused" else "paused","title":"Existing queue"}
        await page.evaluate("([req,result])=>startResponse(req,result)",[poll,result])
        await page.clock.run_for(1800)
        assert await page.evaluate("()=>startCommands().map(x=>x.action)")==["resume","status"]
    await page.evaluate("()=>dispatchEvent(new Event('rw-guided-wake'))")
    capture=await page.evaluate("()=>startTrace.findLast(x=>x.type==='guidedListen')")
    assert capture and (capture.get("source")=="wake")== (not interrupt),capture
    assert not bad,bad
    await ctx.close()
    print("PASS Apple Music start readback",interrupt or "confirmed")


async def late_apple_music_reply_keeps_new_file(browser):
    """A delayed native Resume must not pause the file chosen afterward."""
    ctx=await browser.new_context(viewport={"width":390,"height":844},service_workers="block")
    outside=[]
    async def local(route):
        req=route.request
        if not req.url.startswith(BASE+"/") or req.method not in ("GET","HEAD"):
            outside.append((req.method,req.url))
            return await route.abort()
        if req.url.endswith("/api/health"):
            return await route.fulfill(json={"ok":True,"ai":False})
        await route.continue_()
    await ctx.route("**/*",local)
    await ctx.add_init_script("""window.lateMusic=[];window.latePlayers=[];
      window.RW_NATIVE={platform:'ios',guidedCoach:true,appleMusic:true};
      window.ReactNativeWebView={postMessage:raw=>lateMusic.push(JSON.parse(raw))};
      const Audio0=window.Audio;
      window.Audio=function(...args){const a=new Audio0(...args);latePlayers.push(a);return a;};""")
    page=await ctx.new_page()
    errors=[]
    page.on("pageerror",lambda error:errors.append(str(error)))
    await page.goto(BASE+"/#today")
    await page.get_by_role("button",name="Start blank workout",exact=True).click()
    # Start can render Train before its queued IndexedDB write completes.
    # Take the no-write baseline only once the synthetic workout is durable.
    await page.wait_for_function("""async()=>{
      const active=window.__rw?.state.ACTIVE, saved=await RWDB.get('kv','active');
      return !!active?.id && saved?.id===active.id && saved.start===active.start;
    }""")
    before=await page.evaluate("()=>RWDB.get('kv','active')")
    await page.get_by_role("button",name="Workout music",exact=True).click()
    panel=page.get_by_role("dialog",name="Workout music",exact=True)
    await panel.get_by_role("button",name="Play music",exact=True).click()
    request=await page.evaluate("()=>lateMusic.find(m=>m.type==='appleMusic'&&!m.auto)")
    assert request["action"]=="resume"
    await panel.get_by_text("Play audio files instead",exact=True).click()
    await panel.locator("#rwAudioFile").set_input_files({"name":"New choice.wav","mimeType":"audio/wav","buffer":wav_fixture()})
    await panel.get_by_role("button",name="Play",exact=True).click()
    await expect(panel.locator("#rwMusicStatus")).to_have_text("Playing: New choice.wav")
    await page.evaluate("""id=>dispatchEvent(new CustomEvent('rw-apple-music',
      {detail:{id,ok:true,state:'playing',title:'Old Apple queue'}}))""",request["id"])
    await expect(panel.get_by_role("button",name="Play music",exact=True)).to_be_enabled()
    assert await page.evaluate("()=>!latePlayers.find(p=>p.src.startsWith('blob:')).paused")
    await expect(panel.locator("#rwAppleStatus")).to_contain_text("Music selection changed")
    await expect(panel.locator("#rwMusicStatus")).to_have_text("Playing: New choice.wav")
    assert await page.evaluate("()=>lateMusic.filter(m=>m.type==='appleMusic'&&!m.auto).map(m=>m.action)")==["resume"]
    after=await page.evaluate("()=>RWDB.get('kv','active')")
    assert after==before,(before,after)
    assert not outside and not errors,(outside,errors)
    await ctx.close()
    print("PASS late Apple Music reply leaves the newer local file playing")


async def guided_automatic_music_owner(browser, local_playing=False, rejected=False):
    """An idle file should not take a command away from confirmed Apple Music."""
    ctx=await browser.new_context(viewport={"width":390,"height":844},service_workers="block")
    unexpected=[]
    async def local(route):
        req=route.request
        if not req.url.startswith(BASE+"/") or req.method not in ("GET","HEAD"):
            unexpected.append((req.method,req.url))
            return await route.abort()
        if req.url.endswith("/api/health"):
            return await route.fulfill(json={"ok":True,"ai":False})
        await route.continue_()
    await ctx.route("**/*",local)
    await ctx.add_init_script("""window.ownerMusic=[];window.ownerPlayers=[];
      window.RW_NATIVE={platform:'ios',guidedCoach:true,appleMusic:true};
      window.ReactNativeWebView={postMessage:raw=>ownerMusic.push(JSON.parse(raw))};
      const Audio0=window.Audio;
      window.Audio=function(...args){const a=new Audio0(...args);ownerPlayers.push(a);return a;};
      window.deliverOwnerMusic=(request,detail)=>dispatchEvent(new CustomEvent('rw-apple-music',
        {detail:{id:request.id,...detail}}));""")
    page=await ctx.new_page()
    errors=[]
    page.on("pageerror",lambda e:errors.append(str(e)))
    await page.goto(BASE+"/#today")
    await page.get_by_role("button",name="Start blank workout",exact=True).click()
    await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
    await page.get_by_label("Speak workout cues",exact=True).uncheck()
    await page.get_by_role("button",name="Start guided workout",exact=True).click()
    before=await page.evaluate("()=>RWDB.get('kv','active')")
    await page.get_by_role("button",name="Workout music",exact=True).click()
    panel=page.get_by_role("dialog",name="Workout music",exact=True)
    await panel.get_by_text("Play audio files instead",exact=True).click()
    await panel.locator("#rwAudioFile").set_input_files({"name":"Track.wav","mimeType":"audio/wav","buffer":wav_fixture()})
    # Start the selected file so the two cases distinguish a playing
    # in-app file from a deliberately paused one.
    await panel.get_by_role("button",name="Play",exact=True).click()
    await expect(panel.locator("#rwMusicStatus")).to_contain_text("Playing: Track.wav")
    if not local_playing:
        await panel.get_by_role("button",name="Pause",exact=True).click()
        await expect(panel.locator("#rwMusicStatus")).to_contain_text("Paused")
    assert await page.evaluate("()=>ownerPlayers.find(p=>p.src.startsWith('blob:')).paused")== (not local_playing)
    async def requested(count):
        await page.wait_for_function("n=>ownerMusic.filter(m=>m.type==='appleMusic'&&!m.auto).length===n",arg=count,timeout=3500)
        return await page.evaluate("()=>ownerMusic.findLast(m=>m.type==='appleMusic'&&!m.auto)")
    async def deliver(m,result):
        await page.evaluate("([m,result])=>deliverOwnerMusic(m,result)",[m,result])
    await panel.get_by_role("button",name="Refresh",exact=True).click()
    observed=await requested(1)
    assert observed["action"]=="status"
    await deliver(observed,{"ok":True,"state":"playing","title":"Existing Apple queue"})
    await expect(panel.locator("#rwAppleStatus")).to_have_text("Playing: Existing Apple queue")
    await panel.get_by_role("button",name="Done",exact=True).click()
    async def tell(text):
        await page.evaluate("""text=>{
          dispatchEvent(new Event('rw-guided-wake'));
          const capture=ownerMusic.findLast(x=>x.type==='guidedListen');
          if(!capture)throw Error('Missing Guided mic');
          dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id:capture.id,text}}));
        }""",text)
    await tell("Pause my workout music")
    status=page.locator("#guidedStatus")
    if local_playing:
        await expect(status).to_have_text("Workout music is paused.")
        assert await page.evaluate("()=>ownerMusic.filter(m=>m.type==='appleMusic'&&!m.auto).length")==1
    else:
        pause=await requested(2)
        assert pause["action"]=="pause"
        await deliver(pause,{"ok":False,"reason":"unavailable"} if rejected else
            {"ok":True,"state":"paused","title":"Existing Apple queue"})
        await expect(status).to_contain_text("unavailable" if rejected else "Paused: Existing Apple queue")
        await tell("Resume my workout music")
        if rejected:
            await expect(status).to_contain_text("Workout music is playing")
            assert await page.evaluate("()=>ownerMusic.filter(m=>m.type==='appleMusic'&&!m.auto).length")==2
        else:
            resume=await requested(3)
            assert resume["action"]=="resume" and not resume["term"]
            await deliver(resume,{"ok":True,"state":"playing","title":"Existing Apple queue"})
            await expect(status).to_have_text("Playing: Existing Apple queue")
    assert await page.evaluate("()=>ownerPlayers.find(p=>p.src.startsWith('blob:')).paused")== (not rejected)
    assert await page.evaluate("()=>RWDB.get('kv','active')")==before
    assert not unexpected and not errors,(unexpected,errors)
    await ctx.close()
    print("PASS Automatic music ownership",local_playing,rejected)


async def default_music_source_in_settings(browser):
    """Choose once in Settings; Train opens the saved source without starting it."""
    ctx=await browser.new_context(viewport={"width":390,"height":844},service_workers="block")
    unexpected=[]
    async def strict(request):
        if not request.request.url.startswith(BASE+"/") or request.request.method not in ("GET","HEAD"):
            unexpected.append((request.request.method,request.request.url))
            return await request.abort()
        if request.request.url.endswith("/api/health"):
            return await request.fulfill(json={"ok":True,"ai":False,"passcode":False})
        await request.continue_()
    await ctx.route("**/*",strict)
    await ctx.add_init_script("""window.mockAppleCommands=[];window.fileAudio=[];window.opens=0;
      window.RW_NATIVE={platform:'ios',guidedCoach:true,appleMusic:true};
      window.ReactNativeWebView={postMessage:raw=>{
        const m=JSON.parse(raw);
        if(m.type!=='appleMusic')return;
        // The sheet's own passive look on open: Apple Music paused on the last track. Not counted as a command.
        if(m.auto){queueMicrotask(()=>dispatchEvent(new CustomEvent('rw-apple-music',{detail:{id:m.id,ok:true,state:mockAppleCommands.length?'playing':'paused',title:'Last Apple track'}})));return;}
        mockAppleCommands.push(m);
        queueMicrotask(()=>dispatchEvent(new CustomEvent('rw-apple-music',{detail:{id:m.id,ok:true,state:'playing',title:'Last Apple track'}})));
      }};
      window.open=()=>{opens++;};
      const Original=window.Audio;
      window.Audio=function(...args){const player=new Original(...args);fileAudio.push(player);return player;};
    """)
    page=await ctx.new_page()
    errors=[]
    page.on("pageerror",lambda e:errors.append(str(e)))
    await page.goto(BASE+"/#today")
    await page.get_by_role("button",name="Start blank workout",exact=True).click()
    await expect(page).to_have_url(BASE+"/#train")
    before=await page.evaluate("()=>RWDB.get('kv','active')")
    await page.goto(BASE+"/#settings/all")
    default=page.get_by_role("combobox",name="Default music source",exact=True)
    await expect(default).to_have_value("auto")
    await default.press("ArrowDown")
    await page.wait_for_function("()=>localStorage.getItem('br-workout-music-source-v1')==='apple'")
    await page.reload()
    await expect(default).to_have_value("apple")
    await page.goto(BASE+"/#train")
    await page.get_by_role("button",name="Workout music",exact=True).click()
    panel=page.get_by_role("dialog",name="Workout music",exact=True)
    await expect(panel.get_by_role("button",name="Play music",exact=True)).to_be_visible()
    await expect(panel.locator("#rwAudioFile")).to_have_count(0)
    assert await page.evaluate("()=>mockAppleCommands.length")==0
    await panel.get_by_role("button",name="Play music",exact=True).click()
    await expect(panel.locator("#rwAppleStatus")).to_have_text("Playing: Last Apple track")
    assert await page.evaluate("()=>mockAppleCommands.map(m=>[m.action,m.term])")==[["resume",""]]
    await panel.get_by_role("button",name="Done",exact=True).click()
    await page.evaluate("()=>{RW_NATIVE.appleMusic=false;}")
    await page.get_by_role("button",name="Workout music",exact=True).click()
    await expect(panel.get_by_role("status")).to_contain_text("Apple Music is your default")
    await expect(panel.locator("#rwAudioFile")).to_have_count(0)
    await panel.get_by_role("link",name="Change default in Settings").click()
    await expect(panel).to_have_count(0)
    await expect(default).to_have_value("apple")
    # The deep link focuses the section heading on the next animation frame.
    await expect(page.locator("#settingsMusic")).to_be_focused()
    await default.press("End")
    await page.wait_for_function("()=>localStorage.getItem('br-workout-music-source-v1')==='files'")
    await page.goto(BASE+"/#train")
    await page.get_by_role("button",name="Workout music",exact=True).click()
    await expect(panel.get_by_role("button",name="Play",exact=True)).to_be_disabled()
    await expect(panel.locator("#rwAudioFile")).to_have_count(0)
    await panel.get_by_role("link",name="Set up audio files in Settings").click()
    await expect(panel).to_have_count(0)
    await expect(default).to_have_value("files")
    await page.get_by_role("button",name="Set up audio files",exact=True).click()
    await panel.locator("#rwAudioFile").set_input_files({"name":"Gym mix.wav","mimeType":"audio/wav","buffer":wav_fixture()})
    await expect(panel.locator("#rwMusicStatus")).to_have_text("Ready: Gym mix.wav")
    await panel.get_by_role("button",name="Done",exact=True).click()
    await page.goto(BASE+"/#train")
    await page.get_by_role("button",name="Workout music",exact=True).click()
    await expect(panel.get_by_role("button",name="Play",exact=True)).to_be_enabled()
    await expect(panel.locator("#rwAudioFile")).to_have_count(0)
    await expect(panel.locator("#rwAppleStatus")).to_have_count(0)
    await panel.get_by_role("button",name="Play",exact=True).click()
    await expect(panel.locator("#rwMusicStatus")).to_have_text("Playing: Gym mix.wav")
    await panel.get_by_role("button",name="Done",exact=True).click()
    await page.goto(BASE+"/#settings/all")
    await default.press("ArrowUp")
    await page.wait_for_function("()=>localStorage.getItem('br-workout-music-source-v1')==='apple'")
    assert await page.evaluate("()=>fileAudio.find(a=>a.src.startsWith('blob:'))?.paused===false")
    assert await page.evaluate("()=>mockAppleCommands.length===1&&opens===0")
    assert await page.evaluate("()=>RWDB.get('kv','active')")==before
    assert not unexpected and not errors,(unexpected,errors)
    await ctx.close()
    print("PASS: workout music default persisted and source setup stays in Settings")


async def delayed_native_wake_handoff(browser):
    """Late native readiness takes exclusive ownership of one saved wake."""
    for mode in ("native","late-both","late-capability","late-no-backend","lost-permission-reply"):
        ctx=await browser.new_context(viewport={"width":390,"height":844},service_workers="block")
        blocked=[]
        async def route(r):
            if not r.request.url.startswith(BASE+"/") or r.request.method not in ("GET","HEAD"):
                blocked.append(r.request.url)
                return await r.abort()
            if r.request.url==BASE+"/api/health":
                return await r.fulfill(json={"ok":True,"ai":False})
            await r.continue_()
        await ctx.route("**/*",route)
        await ctx.add_init_script("""window.wakeTrace=[];
          window.installTransport=()=>{
            window.ReactNativeWebView={postMessage:raw=>{
              const m=JSON.parse(raw);
              if(m.type==='coachWakePoll'&&!wakeTrace.some(x=>x.type==='guidedReady'))
                wakeTrace.push({type:'rejected-not-ready'});
              wakeTrace.push(m);
            }};
          };
          window.installNative=()=>{
            window.RW_NATIVE={platform:'ios',guidedCoach:true,coachWake:true};
            if(!window.ReactNativeWebView)installTransport();
            dispatchEvent(new Event('rw-native'));
          };
          window.installBrowser=()=>{
            class Recognition {
              static async available(){return 'available';}
              get processLocally(){return this.local;}
              set processLocally(v){this.local=v;}
              start(){wakeTrace.push({type:'browser-start'});window.oldRecognitionResult=this.onresult;queueMicrotask(()=>this.onstart?.());}
              abort(){wakeTrace.push({type:'browser-abort'});}
            }
            Object.defineProperty(window,'SpeechRecognition',{value:Recognition,configurable:true});
            Object.defineProperty(window,'webkitSpeechRecognition',{value:Recognition,configurable:true});
          };
          window.deliverOldBrowser=()=>{
            const row=[{transcript:'Hey Coach',confidence:1}];row.isFinal=true;
            window.oldRecognitionResult?.({resultIndex:0,results:[row]});
          };
        """ + {
          "native":"installBrowser();installNative();",
          "late-both":"installBrowser();",
          "late-capability":"installBrowser();installTransport();",
          "lost-permission-reply":"installBrowser();installTransport();",
          "late-no-backend":"Object.defineProperty(window,'SpeechRecognition',{value:undefined,configurable:true});Object.defineProperty(window,'webkitSpeechRecognition',{value:undefined,configurable:true});"
        }[mode])
        page=await ctx.new_page()
        await page.goto(BASE+"/#settings/coach")
        await page.wait_for_function("()=>window.__brLaunch?.isReady()")
        wake=page.locator("#coachWakeSetting")
        if mode=="native":
            await wake.check()
            await page.wait_for_function("async()=>(await RWDB.get('kv','state')).settings.coachWakeEnabled===true")
            epoch=await page.evaluate("()=>wakeTrace.find(m=>m.type==='coachWakePermission').epoch")
            await page.evaluate("""epoch=>dispatchEvent(new CustomEvent('rw-coach-wake-permission',{detail:{epoch,granted:false}}))""",epoch)
            await expect(wake).to_be_checked()
            await expect(page.locator("#coachWakeSettingsStatus")).to_contain_text("couldn’t confirm")
            await page.wait_for_timeout(1200)
            assert not await page.evaluate("()=>wakeTrace.some(m=>m.type==='coachWakePoll')")
            await page.reload()
            await expect(wake).to_be_checked()
        elif mode in ("late-capability","lost-permission-reply"):
            if mode=="lost-permission-reply":
                await page.clock.install()
            await wake.check()
            await page.wait_for_function("async()=>(await RWDB.get('kv','state')).settings.coachWakeEnabled===true")
            await expect(page.locator("#coachWakeSettingsStatus")).to_contain_text("Waiting for the iPhone connection")
            assert not await page.evaluate("()=>wakeTrace.some(m=>m.type==='coachWakePermission')")
            await page.evaluate("()=>installNative()")
            await page.wait_for_function("()=>wakeTrace.some(m=>m.type==='coachWakePermission')")
            # A real installed wrapper checks permissions before starting.
            # Polling while iOS is still showing the grant dialog triggers its
            # 15-second retry backoff and makes the wake setting appear broken.
            await page.wait_for_timeout(1300)
            assert not await page.evaluate("()=>wakeTrace.some(m=>m.type==='coachWakePoll')")
            if mode=="lost-permission-reply":
                await page.clock.fast_forward(21000)
            else:
                await page.evaluate("""()=>{
                    const {epoch}=wakeTrace.findLast(m=>m.type==='coachWakePermission');
                    dispatchEvent(new CustomEvent('rw-coach-wake-permission',{detail:{epoch,granted:true}}));
                }""")
        elif mode=="late-both":
            await wake.check()
            await page.wait_for_function("()=>wakeTrace.some(m=>m.type==='browser-start')")
            # Queue an old result immediately before announcing native. Both
            # that queued handoff and a late callback below must be retired.
            await page.evaluate("()=>{deliverOldBrowser();installNative();}")
        else:
            await page.evaluate("""async()=>{
              const state=window.__rw.state.S; state.settings.coachWakeEnabled=true;
              await RWDB.put('kv','state',state);
              localStorage.setItem('br-wake-consent-v1','local');
            }""")
            await page.reload()
            await page.wait_for_function("()=>window.__brLaunch?.isReady()")
            await expect(wake).to_be_checked()
            await page.evaluate("()=>installNative()")
        await page.wait_for_function("()=>wakeTrace.filter(m=>m.type==='coachWakePoll').length>=2")
        order=await page.evaluate("()=>wakeTrace.map(m=>m.type)")
        assert order.count("guidedReady")==1 and order.index("guidedReady")<order.index("coachWakePoll"),(mode,order)
        assert "rejected-not-ready" not in order,(mode,order)
        if mode in ("late-capability","lost-permission-reply"):
            assert order.count("coachWakePermission")==1,(mode,order)
            assert order.index("coachWakePermission")<order.index("coachWakePoll"),(mode,order)
        if mode=="late-both":
            assert order.index("browser-start")<order.index("browser-abort")<order.index("coachWakePoll"),order
            await page.evaluate("()=>deliverOldBrowser()")
            await page.wait_for_timeout(1000)
            await page.evaluate("""()=>{
              delete window.RW_NATIVE; delete window.ReactNativeWebView;
              dispatchEvent(new Event('rw-native'));
            }""")
            await page.wait_for_timeout(1150)
            assert await page.evaluate("()=>wakeTrace.filter(m=>m.type==='browser-start').length===1")
        else:
            assert "browser-start" not in order,(mode,order)
        await expect(page.get_by_role("dialog",name="Talk to Coach",exact=True)).to_have_count(0)
        assert "guidedListen" not in await page.evaluate("()=>wakeTrace.map(m=>m.type)")
        assert not blocked,(mode,blocked)
        assert await page.evaluate("async()=>(await RWDB.get('kv','state')).settings.coachWakeEnabled")
        if mode=="native":
            await wake.uncheck()
            await page.evaluate("""epoch=>dispatchEvent(new CustomEvent('rw-coach-wake-permission',{detail:{epoch,granted:true}}))""",epoch)
            await expect(wake).not_to_be_checked()
            await page.wait_for_function("async()=>(await RWDB.get('kv','state')).settings.coachWakeEnabled===false")
        await ctx.close()
    print("PASS delayed native wake readiness, exclusive mic handoff, and preserved preference")


async def reconnect_missing_native_wake_bridge(browser):
    """A user can reconnect the installed shell without starting browser speech or changing music settings."""
    for outcome in ("granted","denied","no-reply","off-before-reply"):
        ctx=await browser.new_context(viewport={"width":390,"height":844},service_workers="block")
        blocked=[]
        async def route(r):
            if not r.request.url.startswith(BASE+"/") or r.request.method not in ("GET","HEAD"):
                blocked.append(r.request.url);return await r.abort()
            if r.request.url.split("?")[0].endswith("/api/health"):
                return await r.fulfill(json={"ok":True,"ai":False})
            await r.continue_()
        await ctx.route("**/*",route)
        await ctx.add_init_script("""window.wakeTrace=[];
          localStorage.setItem('br-browser-music-priority-v1','1');
          window.ReactNativeWebView={postMessage:raw=>wakeTrace.push(JSON.parse(raw))};
          window.SpeechRecognition=class{start(){wakeTrace.push({type:'browser-start'});}};
        """)
        page=await ctx.new_page()
        await page.goto(BASE+"/#settings/coach")
        await page.wait_for_function("()=>window.__brLaunch?.isReady()")
        wake=page.locator("#coachWakeSetting")
        await wake.check()
        await page.wait_for_function("async()=>(await RWDB.get('kv','state')).settings.coachWakeEnabled===true")
        indicator=page.locator("#coachWakeSettingsStatus")
        await expect(indicator).to_contain_text("Waiting for the iPhone connection")
        effects=lambda:page.evaluate("()=>wakeTrace.filter(m=>m.type.startsWith('coachWake')||m.type==='browser-start')")
        assert await effects()==[]
        if outcome=="no-reply":await page.clock.install()
        repair=page.get_by_role("button",name="Check iPhone wake connection",exact=True)
        await repair.click()
        await page.wait_for_function("()=>wakeTrace.some(m=>m.type==='coachWakePermission')")
        request=(await effects())[0]
        assert request["type"]=="coachWakePermission"
        await expect(repair).to_be_disabled()
        send=lambda epoch,granted:page.evaluate("""([epoch,granted])=>dispatchEvent(new CustomEvent('rw-coach-wake-permission',{detail:{epoch,granted}}))""",[epoch,granted])
        await send(request["epoch"]+1,True)
        assert not await page.evaluate("()=>!!window.RW_NATIVE?.coachWake")
        if outcome=="no-reply":
            await page.clock.fast_forward(21000)
            await expect(indicator).to_contain_text("The installed app didn’t answer")
            await expect(repair).to_be_enabled()
            await send(request["epoch"],True)
            assert await effects()==[request]
        elif outcome=="off-before-reply":
            await wake.uncheck()
            await page.wait_for_function("async()=>(await RWDB.get('kv','state')).settings.coachWakeEnabled===false")
            await send(request["epoch"],True)
            assert not await page.evaluate("()=>!!window.RW_NATIVE?.coachWake")
            assert await effects()==[request]
        else:
            await send(request["epoch"],outcome=="granted")
            await page.wait_for_function("()=>window.RW_NATIVE?.coachWake===true")
            if outcome=="granted":
                await page.wait_for_function("()=>wakeTrace.some(m=>m.type==='coachWakePoll')")
                assert await page.evaluate("()=>!!window.RW_NATIVE.guidedCoach")
                await expect(repair).to_be_hidden()
                await page.goto(BASE+"/#today")
                await page.wait_for_function("()=>wakeTrace.findLastIndex(m=>m.type==='coachWakePoll')>wakeTrace.findLastIndex(m=>m.type==='coachWakeStop')")
                await page.evaluate("""()=>{
                    const {name,epoch}=wakeTrace.findLast(m=>m.type==='coachWakePoll');
                    dispatchEvent(new CustomEvent('rw-coach-wake',{detail:{name,epoch}}));
                }""")
                await expect(page.get_by_role("dialog",name="Talk to Coach",exact=True)).to_be_visible()
                assert not await page.evaluate("()=>wakeTrace.some(m=>m.type==='browser-start')")
            else:
                await expect(indicator).to_contain_text("couldn’t confirm")
                assert await effects()==[request]
        assert not any(m["type"]=="browser-start" for m in await effects())
        assert await page.evaluate("()=>localStorage.getItem('br-browser-music-priority-v1')")=="1"
        assert not blocked,blocked
        await ctx.close()
    print("PASS installed iPhone missing-capability recovery: grant, denial, timeout and off before reply")


async def native_wake_settings_status(browser):
    ctx=await browser.new_context(viewport={"width":390,"height":844},service_workers="block")
    blocked=[]
    async def route(r):
        if not r.request.url.startswith(BASE+"/") or r.request.method!="GET":
            blocked.append(r.request.url)
            return await r.abort()
        if r.request.url==BASE+"/api/health":
            return await r.fulfill(json={"ok":True,"ai":False})
        await r.continue_()
    await ctx.route("**/*",route)
    await ctx.add_init_script("""window.wakeTrace=[];
      window.RW_NATIVE={platform:'ios',guidedCoach:true,coachWake:true};
      window.ReactNativeWebView={postMessage:raw=>wakeTrace.push(JSON.parse(raw))};""")
    page=await ctx.new_page()
    settings=BASE+"/#settings/coach"
    await page.goto(settings)
    await page.wait_for_function("()=>wakeTrace.some(m=>m.type==='guidedReady')")
    wake=page.locator("#coachWakeSetting")
    indicator=page.locator("#coachWakeSettingsStatus")
    wait_setting="async on=> (await RWDB.get('kv','state'))?.settings?.coachWakeEnabled===on"
    request_count="()=>wakeTrace.filter(m=>m.type==='coachWakePermission').length"
    read_epoch="()=>wakeTrace.findLast(m=>m.type==='coachWakePermission').epoch"
    async def deliver(epoch,granted):
        await page.evaluate("""([epoch,granted])=>dispatchEvent(new CustomEvent('rw-coach-wake-permission',
          {detail:{epoch,granted}}))""",[epoch,granted])
    async def unknown():
        await expect(wake).to_be_checked()
        await expect(indicator).to_be_visible()
        await expect(indicator).to_have_attribute("role","status")
        await expect(indicator).to_contain_text("Saved on. Listening hasn’t been confirmed on this iPhone.")
    await wake.check()
    await page.wait_for_function(wait_setting,arg=True)
    old=await page.evaluate(read_epoch)
    await deliver(old,False)
    await expect(indicator).to_contain_text("Saved on. The last permission check couldn’t confirm microphone and on-device speech access.")
    await page.goto(BASE+"/#today")
    await page.goto(settings)
    await expect(indicator).to_contain_text("last permission check couldn’t confirm")
    assert await page.evaluate(request_count)==1
    await page.reload()
    await expect(wake).to_be_checked()
    await expect(indicator).to_contain_text("last permission check couldn’t confirm")
    assert await page.evaluate(request_count)==0
    await wake.uncheck()
    await page.wait_for_function(wait_setting,arg=False)
    await expect(indicator).to_be_hidden()
    await deliver(old,False)
    await deliver(old,True)
    await expect(wake).not_to_be_checked()
    await expect(indicator).to_be_hidden()
    # In a fresh document the first permission request must not reuse the ID
    # of a pending response from the discarded document.
    await page.reload()
    await expect(wake).not_to_be_checked()
    await wake.check()
    await page.wait_for_function(wait_setting,arg=True)
    await unknown()
    new=await page.evaluate(read_epoch)
    assert new!=old
    await deliver(old,False)
    await unknown()
    await deliver(new,False)
    await expect(indicator).to_contain_text("last permission check couldn’t confirm")
    await deliver(old,True)
    await page.goto(BASE+"/#today")
    await page.goto(settings)
    await expect(indicator).to_contain_text("last permission check couldn’t confirm")
    await deliver(new,True)
    await unknown()
    await page.reload()
    await unknown()
    assert await page.evaluate(request_count)==0
    assert not blocked,blocked
    await ctx.close()
    print("PASS iPhone wake Settings separates saved preference and last verified permission outcome")


async def two_tab_wake_intent(browser):
    ctx=await browser.new_context(viewport={"width":390,"height":844},service_workers="block")
    blocked=[]
    async def route(r):
        if not r.request.url.startswith(BASE+"/") or r.request.method!="GET":
            blocked.append(r.request.url)
            return await r.abort()
        if r.request.url==BASE+"/api/health":
            return await r.fulfill(json={"ok":True,"ai":False})
        await r.continue_()
    await ctx.route("**/*",route)
    await ctx.add_init_script("""window.wakeTrace=[];
      window.RW_NATIVE={platform:'ios',guidedCoach:true,coachWake:true};
      window.ReactNativeWebView={postMessage:raw=>wakeTrace.push(JSON.parse(raw))};""")
    first=await ctx.new_page()
    second=await ctx.new_page()
    for tab in (first,second):
        await tab.goto(BASE+"/#settings/coach")
        await expect(tab.locator("#coachWakeSetting")).not_to_be_checked()
        await tab.wait_for_function("()=>wakeTrace.some(m=>m.type==='guidedReady')")
    same_state="()=>RWDB.get('kv','state')"
    await first.locator("#coachWakeSetting").check()
    await first.wait_for_function("async()=>(await RWDB.get('kv','state'))?.settings?.coachWakeEnabled===true")
    await expect(second.locator("#coachWakeSetting")).not_to_be_checked()
    intensity=second.locator("#coachIntensitySetting")
    value="low"
    await expect(intensity).not_to_have_value(value)
    await intensity.select_option(value)
    await second.wait_for_function("async value=>(await RWDB.get('kv','state'))?.settings?.coachIntensity===value",arg=value)
    saved=await second.evaluate(same_state)
    assert saved["settings"]["coachWakeEnabled"] is True, saved["settings"]
    await second.reload()
    await expect(second.locator("#coachWakeSetting")).to_be_checked()
    await expect(intensity).to_have_value(value)
    epoch=await first.evaluate("()=>wakeTrace.find(m=>m.type==='coachWakePermission').epoch")
    await second.locator("#coachWakeSetting").uncheck()
    await second.wait_for_function("async()=>(await RWDB.get('kv','state'))?.settings?.coachWakeEnabled===false")
    await first.evaluate("""epoch=>dispatchEvent(new CustomEvent('rw-coach-wake-permission',
      {detail:{epoch,granted:true}}))""",epoch)
    await expect(first.locator("#coachWakeSetting")).not_to_be_checked()
    other=first.locator("#coachIntensitySetting")
    changed="high"
    await other.select_option(changed)
    await first.wait_for_function("async value=>(await RWDB.get('kv','state'))?.settings?.coachIntensity===value",arg=changed)
    assert (await first.evaluate(same_state))["settings"]["coachWakeEnabled"] is False
    for tab in (first,second):
        await tab.reload()
        await expect(tab.locator("#coachWakeSetting")).not_to_be_checked()
        await expect(tab.locator("#coachIntensitySetting")).to_have_value(changed)
    assert not blocked,blocked
    await ctx.close()
    print("PASS atomic saved wake preference across unrelated settings writes in two tabs")


async def passive_wake_peer_mute(b, native, queued=False):
    ctx=await b.new_context(viewport={"width":390,"height":844},service_workers="block")
    blocked=[]
    async def route(r):
        if not r.request.url.startswith(BASE+"/") or r.request.method!="GET":
            blocked.append(r.request.url);return await r.abort()
        if r.request.url==BASE+"/api/health":return await r.fulfill(json={"ok":True,"ai":False})
        await r.continue_()
    await ctx.route("**/*",route)
    await ctx.add_init_script("""window.wakeTrace=[];window.activeRecognition=false;""" + ("""
    window.RW_NATIVE={platform:'ios',guidedCoach:true,coachWake:true};
    window.ReactNativeWebView={postMessage:raw=>{
            const m=JSON.parse(raw);wakeTrace.push(m);
            if(m.type==='coachWakePoll')activeRecognition=true;
            if(m.type==='coachWakeStop')activeRecognition=false;
    }};
    """ if native else """
    class Recognition {
        static async available(){return 'available';}
        get processLocally(){return this.local;}
        set processLocally(v){this.local=v;}
        start(){activeRecognition=true;window.qaRecognition=this;wakeTrace.push({type:'start'});queueMicrotask(()=>this.onstart?.());}
        abort(){activeRecognition=false;wakeTrace.push({type:'abort'});}
    }
    Object.defineProperty(window,'SpeechRecognition',{value:Recognition,configurable:true});
    Object.defineProperty(window,'webkitSpeechRecognition',{value:Recognition,configurable:true});
    """))
    first=await ctx.new_page()
    await first.goto(BASE+"/#settings/coach")
    toggle=first.locator("#coachWakeSetting")
    await expect(toggle).not_to_be_checked()
    await toggle.check()
    if native:
        await first.wait_for_function("()=>wakeTrace.some(m=>m.type==='coachWakePermission')")
        await first.evaluate("""()=>{
            const {epoch}=wakeTrace.findLast(m=>m.type==='coachWakePermission');
            dispatchEvent(new CustomEvent('rw-coach-wake-permission',{detail:{epoch,granted:true}}));
        }""")
    await first.wait_for_function("()=>activeRecognition")
    await first.goto(BASE+"/#today")
    await first.wait_for_function("()=>activeRecognition")
    assert await first.locator("#sheet").count()==0
    assert await first.evaluate("()=>RWDB.get('kv','active')")==None
    second=await ctx.new_page()
    await second.goto(BASE+"/#settings/coach")
    mute=second.get_by_label("Mute Coach microphone",exact=True)
    await expect(mute).not_to_be_checked()
    # A normal peer settings save does not stop/restart this listener.
    intensity=second.locator("#coachIntensitySetting")
    await intensity.select_option("low")
    await second.wait_for_function("async()=> (await RWDB.get('kv','state'))?.settings?.coachIntensity==='low'")
    await first.wait_for_timeout(250)
    assert await first.evaluate("()=>activeRecognition&&!document.hidden")
    await first.evaluate("""native=>{
        const bridgeEvent=()=>{const {name,epoch}=wakeTrace.findLast(m=>m.type==='coachWakePoll');
                return new CustomEvent('rw-coach-wake',{detail:{epoch,name}});};
        const current=qa=>()=>{const row=[{transcript:'Hey Coach',confidence:1}];row.isFinal=true;
                qa({resultIndex:0,results:[row]});};
        window.deliverStaleWake=native?(()=>{const event=bridgeEvent();return ()=>dispatchEvent(event);})():current(qaRecognition.onresult);
    }""",native)
    old_starts=await first.evaluate("()=>wakeTrace.filter(m=>['start','coachWakePermission'].includes(m.type)).length")
    # Hold the 800 ms handoff while the actual peer mute persists.
    await first.clock.install()
    await first.clock.pause_at(await first.evaluate("()=>Date.now()+5"))
    if queued:
        await first.evaluate("()=>deliverStaleWake()")
        await first.clock.run_for(50)
    else:
        assert await first.evaluate("()=>activeRecognition")
        await first.evaluate("""()=>{
            const original=RWDB.get;
            RWDB.get=(store,key)=>{
                if(store!=="kv"||key!=="state")return original(store,key);
                RWDB.get=original;
                return new Promise(resolve=>window.qaReleaseWakePolicy=()=>resolve(original(store,key)));
            };
        }""")
    await mute.check()
    await second.wait_for_function("async()=>{const s=await RWDB.get('kv','state'); return s.settings.coachMicMuted===true&&s.settings.coachWakeEnabled===true;}")
    if not queued:
        await first.wait_for_function("()=>typeof qaReleaseWakePolicy==='function'")
        await first.evaluate("()=>deliverStaleWake()")
        await first.clock.run_for(1200)
        await expect(first.get_by_role("dialog",name="Talk to Coach",exact=True)).to_have_count(0)
        assert await first.evaluate("()=>activeRecognition"), "Don't churn the listener while reading policy"
        await first.evaluate("()=>qaReleaseWakePolicy()")
    await first.wait_for_function("()=>!activeRecognition")
    await first.clock.run_for(1200)
    await expect(first.get_by_role("dialog",name="Talk to Coach",exact=True)).to_have_count(0)
    await first.evaluate("()=>deliverStaleWake()")
    await first.clock.run_for(1200)
    await expect(first.get_by_role("dialog",name="Talk to Coach",exact=True)).to_have_count(0)
    assert not await first.evaluate("()=>activeRecognition||document.hidden")
    await mute.uncheck()
    await second.wait_for_function("async()=>{const s=await RWDB.get('kv','state'); return s.settings.coachMicMuted===false&&s.settings.coachWakeEnabled===true;}")
    await first.clock.run_for(1500)
    assert not await first.evaluate("()=>activeRecognition")
    assert await first.evaluate("()=>wakeTrace.filter(m=>['start','coachWakePermission'].includes(m.type)).length")==old_starts
    assert await first.evaluate("()=>RWDB.get('kv','active')")==None
    await first.get_by_role("button",name="Talk to Coach",exact=True).first.click()
    await expect(first.get_by_role("dialog",name="Talk to Coach",exact=True)).to_be_visible()
    assert not blocked,blocked
    print(("native" if native else "browser"),"queued" if queued else "passive","peer mute veto keeps manual Talk",flush=True)
    await ctx.close()


async def missing_atomic_wake_writer(browser):
    """A mixed asset load cannot grant wake permission ahead of storage support."""
    ctx=await browser.new_context(viewport={"width":390,"height":844},service_workers="block")
    blocked=[];errors=[]
    async def route(r):
        if not r.request.url.startswith(BASE+"/") or r.request.method!="GET":
            blocked.append(r.request.url)
            return await r.abort()
        if r.request.url.endswith("/api/health"):
            return await r.fulfill(json={"ok":True,"ai":False})
        await r.continue_()
    await ctx.route("**/*",route)
    await ctx.add_init_script("""window.wakeCapability=[];
      window.RW_NATIVE={platform:'ios',guidedCoach:true,coachWake:true};
      window.ReactNativeWebView={postMessage:raw=>wakeCapability.push(JSON.parse(raw))};""")
    page=await ctx.new_page()
    page.on("pageerror",lambda error:errors.append(str(error)))
    await page.goto(BASE+"/#settings/coach")
    setting=page.locator("#coachWakeSetting")
    await expect(setting).not_to_be_checked()
    await page.wait_for_function("()=>wakeCapability.some(m=>m.type==='guidedReady')")
    read=lambda:page.evaluate("()=>RWDB.get('kv','state')")
    effects=lambda:page.evaluate("()=>wakeCapability.filter(m=>m.type.startsWith('coachWake'))")
    await page.evaluate("""async()=>{
      const s=window.__rw.state.S;s.settings.coachName='Fixture';
      await RWDB.put('kv','state',s);
      window.fixtureAtomicWriter=RWDB.putCoachWakeIntent;RWDB.putCoachWakeIntent=undefined;
    }""")
    before=await read()
    await setting.click()
    await expect(setting).not_to_be_checked()
    assert await effects()==[],"missing writer must be checked before requesting permission or arming"
    await expect(page.locator(".toast")).to_contain_text("Reload app update")
    assert await read()==before
    await page.evaluate("()=>{RWDB.putCoachWakeIntent=fixtureAtomicWriter;}")
    await setting.check()
    await page.wait_for_function("async()=> (await RWDB.get('kv','state'))?.settings?.coachWakeEnabled===true")
    await page.wait_for_function("()=>wakeCapability.some(m=>m.type==='coachWakePoll')")
    saved=await read()
    await page.evaluate("()=>{RWDB.putCoachWakeIntent=undefined;wakeCapability.length=0;}")
    await setting.uncheck()
    await expect(page.locator(".toast")).to_contain_text("couldn’t save Off")
    await expect(setting).not_to_be_checked()
    assert [m["type"] for m in await effects()]==["coachWakeStop"]
    assert await read()==saved and not blocked and not errors,(blocked,errors)
    await ctx.close()
    print("PASS missing atomic Wake writer: no permission on enable; explicit Off still stops locally")


async def installed_live_foreground_readiness(browser, hidden_first=False):
    ctx=await browser.new_context(service_workers="block")
    health=0
    healthy=False
    blocked=[]
    async def route(r):
        nonlocal health
        if not r.request.url.startswith(BASE+"/") or r.request.method!="GET":
            blocked.append(r.request.url);return await r.abort()
        if r.request.url.endswith("/api/health"):
            health+=1
            if healthy:return await r.fulfill(json={"ok":True,"ai":True,"provider":"openai","passcode":False})
            return await r.fulfill(status=503)
        await r.continue_()
    await ctx.route("**/*",route)
    await ctx.add_init_script("""window.RW_NATIVE={platform:'ios',guidedCoach:true,coachWake:true};
      window.mediaCalls=[];window.readinessSeen=0;addEventListener('rw-coach-readiness',()=>readinessSeen++);
      window.ReactNativeWebView={postMessage:raw=>{const m=JSON.parse(raw);
        if(/guidedListen|guidedSpeak|appleMusic/.test(m.type))mediaCalls.push(m.type);}};
      navigator.mediaDevices.getUserMedia=()=>{mediaCalls.push('mic');throw Error('unexpected mic');};
      window.RTCPeerConnection=class{constructor(){mediaCalls.push('rtc');throw Error('unexpected RTC');}};
      window.AudioContext=class{constructor(){mediaCalls.push('audio');throw Error('unexpected audio');}};""")
    page=await ctx.new_page()
    await page.goto(BASE+"/#today")
    await page.wait_for_function("()=>window.__brLaunch?.isReady()&&window.readinessSeen>0")
    await page.evaluate("""async()=>{const s=window.__rw.state.S;
      Object.assign(s.settings,{aiConsent:true,aiConsentProvider:'openai',liveVoiceConsent:true,coachWakeEnabled:false});
      await RWDB.put('kv','state',s);}""")
    await page.reload()
    await page.wait_for_function("()=>window.__brLaunch?.isReady()&&window.readinessSeen>0")
    await page.get_by_role("button",name="Talk to Coach",exact=True).click()
    live=page.get_by_role("button",name="Start live voice",exact=True)
    await expect(live).to_be_disabled()
    old=health
    healthy=True
    if hidden_first:
        await page.evaluate("""()=>{const fire=()=>dispatchEvent(new Event('rw-health-resume'));
          Object.defineProperty(document,'hidden',{value:true,configurable:true});
          fire();fire();}""")
        assert health==old
        await expect(live).to_be_disabled()
        await page.evaluate("""()=>{delete document.hidden;document.dispatchEvent(new Event('visibilitychange'));}""")
    else:
        await page.evaluate("""()=>{for(let i=0;i<3;i++)dispatchEvent(new Event('rw-health-resume'));}""")
    await expect(live).to_be_enabled()
    await page.evaluate("""()=>document.dispatchEvent(new Event('visibilitychange'))""")
    assert health==old+1,(old,health)
    assert await page.evaluate("()=>mediaCalls")==[]
    assert not blocked,blocked
    await ctx.close()
    print("PASS installed Coach foreground rechecks readiness without acquiring audio or starting Live voice")


async def run():
    async with async_playwright() as playwright:
        browser = await playwright.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        await quiet_launch_and_music_controls(browser)
        await installed_live_foreground_readiness(browser)
        await installed_live_foreground_readiness(browser, hidden_first=True)
        for exit_mode in ("back","escape"):
            await coach_off_timer_preserves_workout_music(browser,written_options=exit_mode)
        await coach_off_timer_preserves_workout_music(browser)
        for finality in ("with-rest","final","unobserved-final"):
            await coach_off_timer_preserves_workout_music(browser,manual_set=finality)
        await coach_off_timer_preserves_workout_music(browser,paused=True)
        await coach_off_timer_preserves_workout_music(browser,suspended=True)
        await coach_off_timer_preserves_workout_music(browser,suspended=True,paused=True)
        await coach_off_timer_preserves_workout_music(browser,apple=True)
        for apple_state in ("playing","paused","no reply"):
            await coach_off_timer_preserves_workout_music(browser,apple=True,expired=apple_state)
            for guided in (False,True):
                await coach_off_timer_preserves_workout_music(browser,apple=True,expired=apple_state,guided=guided,suspended=True)
        await coach_off_timer_preserves_workout_music(browser,apple=True,expired="playing",guided=True,aged_countdown=True)
        await coach_off_timer_preserves_workout_music(browser,unexpected=True)
        await delayed_native_wake_handoff(browser)
        await two_tab_wake_intent(browser)
        for native in (True,False):
            for queued in (False,True):
                await passive_wake_peer_mute(browser,native,queued)
        await missing_atomic_wake_writer(browser)
        await reconnect_missing_native_wake_bridge(browser)
        await native_wake_settings_status(browser)
        await music_started_before_workout_recovery(browser)
        await music_started_before_workout_recovery(browser,deliberate_pause=True)
        await wake_local_music_handoff(browser)
        await wake_local_music_handoff(browser,early_retry=True)
        await guided_wake_while_music_plays(browser)
        await guided_wake_while_music_plays(browser,early_guided_retry=True)
        await guided_wake_while_music_plays(browser,early_guided_retry="exhausted")
        await guided_wake_while_music_plays(browser,wake_failures=True)
        await guided_wake_while_music_plays(browser,early_guided_retry="hidden")
        await guided_wake_while_music_plays(browser,next_identity=True)
        await guided_wake_while_music_plays(browser,next_identity="selected")
        await guided_wake_while_music_plays(browser,interval_identity="near")
        await guided_wake_while_music_plays(browser,interval_identity="rounds")
        await guided_wake_while_music_plays(browser,interval_identity="rounds-final")
        await guided_wake_while_music_plays(browser,interval_identity="rounds-near")
        await guided_wake_while_music_plays(browser,finish_music=True)
        await guided_wake_while_music_plays(browser,finish_music="manual")
        await guided_wake_while_music_plays(browser,interval_identity="selected")
        await guided_wake_while_music_plays(browser,interval_identity="private")
        await guided_wake_while_music_plays(browser,interval_identity=True)
        await guided_wake_while_music_plays(browser,warmup=True)
        await guided_wake_while_music_plays(browser,warmup=True,protected_phase=True)
        await guided_wake_while_music_plays(browser,warmup=True,chosen_with_readback=True)
        await guided_wake_while_music_plays(browser,warmup=True,protected_phase=True,chosen_without_device=True)
        await guided_wake_while_music_plays(browser,warmup=True,leave_train=True)
        await guided_wake_while_music_plays(browser,working_rest=True)
        await guided_wake_while_music_plays(browser,working_rest=True,protected_rest=True)
        await guided_wake_while_music_plays(browser,working_rest=True,protected_rest=True,chosen_without_device=True)
        await guided_wake_while_music_plays(browser,effort_music=True)
        await guided_wake_while_music_plays(browser,exercise_only=True)
        await guided_wake_while_music_plays(browser,exercise_only="selected",chosen_without_device=True)
        await guided_wake_while_music_plays(browser,journey=True)
        for shortcut_mode in (True,"silence","set","paused","receipt","cached-receipt","missing-receipt","missing-question","revoked-receipt"):
            await guided_wake_while_music_plays(browser,journey=True,shortcut_mix=shortcut_mode)
        await guided_wake_while_music_plays(browser,journey=True,background_effort=True)
        await guided_wake_while_music_plays(browser,journey=True,timed_out_effort=True)
        await guided_wake_while_music_plays(browser,journey=True,timed_out_effort=True,retry_near_rest_end=True)
        await guided_wake_while_music_plays(browser,journey=True,timed_out_effort=True,native_effort_timeout=True)
        await guided_wake_while_music_plays(browser,journey=True,timed_out_effort=True,native_effort_timeout=True,retry_selected_voice=True)
        await guided_wake_while_music_plays(browser,cooldown=True)
        await guided_wake_while_music_plays(browser,cooldown=True,protected_phase=True)
        await guided_wake_while_music_plays(browser,cooldown=True,chosen_with_readback=True)
        await guided_wake_while_music_plays(browser,cooldown=True,protected_phase=True,chosen_without_device=True)
        await guided_wake_while_music_plays(browser,cooldown=True,leave_train=True)
        await guided_wake_while_music_plays(browser,cooldown=True,leave_train=True,late_phase_tick=True)
        await guided_wake_while_music_plays(browser,cooldown=True,chosen_without_device=True)
        await apple_music_stays_in_train(browser)
        for interval in (False,True):
            for stale in (False,True):
                await guided_timer_apple_music_confirmation(browser,stale,interval)
        for interrupt in ("","still-paused","hidden","pause","bridge","late"):
            await guided_apple_start_confirmation(browser,interrupt)
        await late_apple_music_reply_keeps_new_file(browser)
        await guided_automatic_music_owner(browser)
        await guided_automatic_music_owner(browser,local_playing=True)
        await guided_automatic_music_owner(browser,rejected=True)
        await default_music_source_in_settings(browser)
        for width in (320, 390):
            context = await browser.new_context(viewport={"width": width, "height": 844}, is_mobile=True, has_touch=True,
                                                service_workers="block")
            errors = []
            handshakes=[]
            blocked_api=[]
            await context.add_init_script("""(()=>{
              const OriginalAudio=window.Audio;
              window.fixturePlayers=[];
              window.Audio=function(...args){
                const player=new OriginalAudio(...args); fixturePlayers.push(player);return player;
              };
              const track={enabled:true,readyState:'live',stop(){this.stopped=true;}};
              Object.defineProperty(navigator.mediaDevices,'getUserMedia',{value:async()=>{
                track.stopped=false;return {getTracks:()=>[track],getAudioTracks:()=>[track]};
              }});
              window.RTCPeerConnection=class {
                addTrack(){}
                createDataChannel(){return this.events={send(){},close(){}};}
                createOffer(){return {sdp:'mock-offer'};}
                setLocalDescription(o){this.localDescription=o;}
                setRemoteDescription(){this.events.onopen();}
                close(){}
              };
            })();""")

            async def route(request):
                url = request.request.url
                if not url.startswith(BASE + "/"):
                    return await request.abort()
                if url == BASE + "/api/health":
                    return await request.fulfill(json={"ok":True,"ai":True,"provider":"openai","passcode":False})
                if url == BASE + "/api/live-coach":
                    handshakes.append(url)
                    return await request.fulfill(body="mock-answer")
                if request.request.method != "GET" or url.startswith(BASE + "/api/"):
                    blocked_api.append(url)
                    return await request.abort()
                return await request.continue_()

            await context.route("**/*", route)
            page = await context.new_page()
            page.on("pageerror", lambda error: errors.append(str(error)))
            await page.goto(BASE + "/#train")
            await page.wait_for_function("() => Boolean(window.RWDB && window.__rw?.state.S)")
            await page.evaluate("""async () => {
              const t=Date.now();
              const cfg=await RWDB.get('kv','state');
              await RWDB.put('kv','state',{...cfg,settings:{...cfg?.settings, guideAutoStart:false,aiConsent:true,aiConsentProvider:'openai',liveVoiceConsent:false}});
              await RWDB.put('kv','active',{id:'music-fixture',name:'Working set',start:t-20000,restEnd:t+180000,
                restFor:'Bench',swaps:[],exercises:[{uid:'a',exId:'barbell-bench-press',name:'Barbell bench press',
                  kind:'strength',target:{sets:2,reps:'8',rest:60},
                  sets:[{id:'a1',t:'n',r:'8',w:'95',u:'lb',done:true,at:t-1200},{id:'a2',t:'n'}]}]});
            }""")
            await page.reload()
            launch = page.get_by_role("button", name="Workout music", exact=True)
            await expect(launch).to_be_visible()
            assert await launch.evaluate("element => Boolean(element.closest('#thumbbar'))")
            assert await page.evaluate("() => document.documentElement.scrollWidth === window.innerWidth")
            await expect(page.locator("#timer")).to_be_visible()
            before = await page.evaluate("() => RWDB.get('kv','active')")
            await launch.click()
            music = page.get_by_role("dialog", name="Workout music")
            await expect(music).to_be_visible()
            await expect(music.get_by_role("button", name="Play", exact=True)).to_be_disabled()
            await music.locator("#rwAudioFile").set_input_files(
                {"name": "Tempo fixture.wav", "mimeType": "audio/wav", "buffer": wav_fixture()}
            )
            await music.get_by_role("button", name="Play", exact=True).click()
            await expect(music.get_by_role("status")).to_have_text("Playing: Tempo fixture.wav")
            await music.get_by_role("button", name="Done", exact=True).click()
            await expect(music).to_have_count(0)
            await expect(page.locator("#timer")).to_be_visible()
            await page.get_by_role("button", name="Talk to Coach", exact=True).click()
            coach = page.get_by_role("dialog",name="Talk to Coach")
            await expect(coach).to_be_visible()
            player="fixturePlayers.find(a=>a.src.startsWith('blob:'))"
            assert await page.evaluate(f"()=>!{player}.paused")
            await page.evaluate(f"()=>{{{player}.currentTime=3;}}")
            await page.wait_for_function(f"()=>{player}.currentTime>=3")
            await coach.get_by_role("button",name="Start live voice",exact=True).click()
            await expect(coach.locator("#liveCoachStatus")).to_contain_text("Connected")
            assert await page.evaluate(f"()=>{player}.paused")
            resume_at=await page.evaluate(f"()=>{player}.currentTime")
            await coach.get_by_role("button",name="End conversation",exact=True).click()
            await page.wait_for_function(f"()=>!{player}.paused")
            assert await page.evaluate(f"()=>{player}.currentTime")>=resume_at
            await coach.get_by_role("button",name="Close",exact=True).click()
            await launch.click()
            await expect(music.get_by_role("status")).to_have_text("Playing: Tempo fixture.wav")
            await music.get_by_role("button", name="Pause", exact=True).click()
            await expect(music.get_by_role("status")).to_have_text("Paused: Tempo fixture.wav")
            await music.get_by_role("button", name="Done", exact=True).click()
            await page.get_by_role("button", name="Talk to Coach", exact=True).click()
            await expect(coach.locator("#liveCoachStatus")).to_contain_text("Connected")
            await coach.get_by_role("button",name="Close",exact=True).click()
            assert await page.evaluate(f"()=>{player}.paused"), "an intentional pause must not be reversed"
            assert len(handshakes)==2
            await launch.click()
            await music.get_by_role("button", name="Resume", exact=True).click()
            await expect(music.get_by_role("status")).to_have_text("Playing: Tempo fixture.wav")
            if width==390:
                await music.get_by_role("button", name="Done", exact=True).click()
                await page.get_by_role("button", name="Talk to Coach", exact=True).click()
                await expect(coach.locator("#liveCoachStatus")).to_contain_text("Connected")
                snapshot=await page.evaluate(f"""()=>{{
                  const a={player},play=a.play.bind(a);
                  window.blockedResumePlayer=a;window.closeResumeCalls=0;
                  a.play=()=>{{
                    closeResumeCalls++;
                    return closeResumeCalls===1?Promise.reject(new DOMException("Needs a tap","NotAllowedError")):play();
                  }};
                  return {{source:a.src,position:a.currentTime}};
                }}""")
                await coach.get_by_role("button", name="Close", exact=True).click()
                await expect(coach).to_have_count(0)
                await expect(music).to_have_count(0)
                direct=page.get_by_role("button",name="Resume workout music",exact=True)
                await expect(direct).to_be_visible()
                assert await page.evaluate(f"()=>blockedResumePlayer==={player}&&{player}.paused&&closeResumeCalls===1")
                assert await page.evaluate(f"()=>{player}.src")==snapshot["source"]
                assert abs((await page.evaluate(f"()=>{player}.currentTime"))-snapshot["position"])<0.2
                assert len(handshakes)==3 and await page.evaluate("()=>RWDB.get('kv','active')")==before
                await direct.click()
                await page.wait_for_function(f"()=>!{player}.paused&&closeResumeCalls===2")
                await expect(direct).to_be_hidden()
                assert await page.evaluate(f"()=>{player}.src")==snapshot["source"]
                assert await page.evaluate(f"()=>{player}.currentTime")>=snapshot["position"]-0.1
                assert len(handshakes)==3 and await page.evaluate("()=>RWDB.get('kv','active')")==before
                await launch.click()
                await expect(music.get_by_role("status")).to_have_text("Playing: Tempo fixture.wav")
                await music.get_by_role("button", name="Done", exact=True).click()
                await page.get_by_role("button", name="Talk to Coach", exact=True).click()
                await expect(coach.locator("#liveCoachStatus")).to_contain_text("Connected")
                # Delay the old call’s resume until a new call has already
                # started. A late browser play event must not interrupt it.
                await page.evaluate(f"""()=>{{
                  const a={player}, old=a.play.bind(a);
                  window.delayedLocalMusic=null; window.lateLocalMusicSettled=false;
                  a.play=()=>{{a.play=old;return new Promise((resolve,reject)=>{{
                    window.delayedLocalMusic=()=>old().then(resolve,reject).finally(()=>lateLocalMusicSettled=true);
                  }});}};
                }}""")
                await coach.get_by_role("button", name="End conversation", exact=True).click()
                await page.wait_for_function("()=>typeof delayedLocalMusic==='function'")
                await coach.get_by_role("button", name="Start live voice", exact=True).click()
                await expect(coach.locator("#liveCoachStatus")).to_contain_text("Connected")
                await page.evaluate("()=>{void delayedLocalMusic();}")
                await page.wait_for_function("()=>lateLocalMusicSettled")
                await page.wait_for_function(f"()=>{player}.paused")
                assert await page.evaluate(f"()=>{player}.src.startsWith('blob:')")
                await coach.get_by_role("button", name="End conversation", exact=True).click()
                await page.wait_for_function(f"()=>!{player}.paused")
                assert len(handshakes)==5
                await coach.get_by_role("button", name="Close", exact=True).click()
                await launch.click()
                await expect(music.get_by_role("status")).to_have_text("Playing: Tempo fixture.wav")
            await expect(music.get_by_role("link", name="Open Apple Music")).to_have_count(0)
            await expect(music.get_by_role("link", name="Open Spotify")).to_have_count(0)
            assert page.url == BASE + "/#train"
            if width==390:
                await music.get_by_role("button",name="Done",exact=True).click()
                await page.goto(BASE+"/#coach")
                async def local_command(words,reply):
                    await page.locator("#coachIn").fill(words)
                    await page.get_by_role("button",name="Send",exact=True).click()
                    await expect(page.locator("#chat .a").last).to_contain_text(reply)
                calls_before_status=(len(handshakes),len(blocked_api))
                await local_command("Is my workout music playing?","Workout music is playing.")
                assert "Tempo fixture.wav" not in await page.locator("#chat .a").last.inner_text()
                assert (len(handshakes),len(blocked_api))==calls_before_status
                await local_command("Pause my workout music","Workout music is paused.")
                assert await page.evaluate(f"()=>{player}.paused")
                await local_command("Play the next track","No more tracks in your workout playlist.")
                await local_command("Play Spotify","BeyondRep plays local audio files and supports Apple Music library controls on compatible iPhones.")
                assert await page.evaluate(f"()=>{player}.paused")
                await local_command("Resume my workout music","Workout music is playing.")
                assert await page.evaluate(f"()=>!{player}.paused")
                await page.goto(BASE+"/#train")
                await page.evaluate("""()=>{
                  window.RW_NATIVE={guidedCoach:true};window.musicBridge=[];
                  window.ReactNativeWebView={postMessage:raw=>musicBridge.push(JSON.parse(raw))};
                }""")
                await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
                await page.get_by_label("Speak workout cues",exact=True).uncheck()
                await page.get_by_role("button",name="Start guided workout",exact=True).click()
                async def dictate_music(words,receipt):
                    await page.get_by_role("button",name="Voice check-in",exact=True).click()
                    await page.evaluate("""text=>{
                      const id=musicBridge.findLast(m=>m.type==='guidedListen')?.id;
                      if(!id)throw Error("Missing local dictation");
                      dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text}}));
                    }""",words)
                    await expect(page.locator("#guidedStatus")).to_contain_text(receipt)
                await dictate_music("Hey Coach, pause my workout music","Workout music is paused.")
                assert await page.evaluate(f"()=>{player}.paused")
                calls_before_status=(len(handshakes),len(blocked_api))
                paused_at=await page.evaluate(f"()=>{player}.currentTime")
                bridge_audio=await page.evaluate("()=>musicBridge.filter(x=>['guidedSpeak','tts','playAudio'].includes(x.type)).length")
                await dictate_music("Hey Coach, workout music status","Workout music is paused in BeyondRep.")
                assert await page.evaluate(f"ms=>{player}.paused&&{player}.currentTime===ms",paused_at)
                assert await page.evaluate("()=>musicBridge.filter(x=>['guidedSpeak','tts','playAudio'].includes(x.type)).length")==bridge_audio
                assert (len(handshakes),len(blocked_api))==calls_before_status
                await dictate_music("Hey Coach, play my workout music","Workout music is playing.")
                assert await page.evaluate(f"()=>!{player}.paused")
                await dictate_music("Hey Coach, pause my workout music","Workout music is paused.")
                voice_resume=page.get_by_role("button",name="Resume workout music",exact=True)
                await expect(voice_resume).to_have_count(0)
                voice_calls=len(handshakes)
                await page.evaluate(f"""()=>{{
                  window.voiceResumePlayer={player};
                  window.voiceResumeSource=voiceResumePlayer.src;
                  window.voiceResumeTime=voiceResumePlayer.currentTime;
                  window.voicePlayCalls=0;
                  const play=voiceResumePlayer.play.bind(voiceResumePlayer);
                  voiceResumePlayer.play=()=>{{
                    if(++voicePlayCalls===1)return Promise.reject(new DOMException("Needs a tap","NotAllowedError"));
                    return play();
                  }};
                }}""")
                await dictate_music("Hey Coach, resume my workout music","Tap Resume workout music in Plan. The browser needs a tap.")
                await expect(voice_resume).to_be_visible()
                assert await page.evaluate("()=>voicePlayCalls===1&&voiceResumePlayer.paused")
                await voice_resume.click()
                await page.wait_for_function("()=>!voiceResumePlayer.paused")
                assert await page.evaluate(f"()=>{player}===voiceResumePlayer&&voiceResumePlayer.src===voiceResumeSource&&voiceResumePlayer.currentTime>=voiceResumeTime&&voicePlayCalls===2")
                await expect(voice_resume).to_have_count(0)
                assert len(handshakes)==voice_calls and await page.evaluate("()=>RWDB.get('kv','active')")==before
                # Keep the native fixture scoped to these local voice commands.
                await page.evaluate("()=>{delete window.ReactNativeWebView;delete window.RW_NATIVE;}")
                await launch.click()
            await music.get_by_role("button", name="Stop", exact=True).click()
            await expect(music.get_by_role("status")).to_have_text("Stopped.")
            await music.get_by_role("button", name="Done", exact=True).click()
            await expect(page.locator("#timer")).to_be_visible()
            assert await page.evaluate("() => RWDB.get('kv','active')") == before
            if width==390:
                await launch.click()
                picker=music.locator("#rwAudioFile")
                await expect(picker).to_have_attribute("multiple","")
                tracks=[{"name":name, "mimeType":"audio/wav", "buffer":wav_fixture(12)}
                        for name in ("Playlist first.wav","Playlist second.wav","Playlist third.wav","Playlist fourth.wav")]
                await picker.set_input_files(tracks)
                await expect(music.get_by_text("Track 1 of 4",exact=True)).to_be_visible()
                await expect(music.get_by_role("status")).to_have_text("Ready: Playlist first.wav")
                await page.evaluate(f"()=>{{window.firstQueuePlayer={player};}}")
                assert await page.evaluate("()=>firstQueuePlayer.paused&&firstQueuePlayer.currentTime===0")
                await picker.set_input_files([{"name":f"Overflow {i}.wav","mimeType":"audio/wav","buffer":b"test"} for i in range(13)])
                await expect(music.get_by_role("status")).to_contain_text("Choose up to 12 audio files")
                await expect(music.get_by_text("Track 1 of 4",exact=True)).to_be_visible()
                await music.get_by_role("button",name="Done",exact=True).click()
                await page.goto(BASE+"/#coach")
                await local_command("Play the next track","Next track selected. Workout music is still paused.")
                assert await page.evaluate(f"()=>{player}!==firstQueuePlayer&&{player}.paused&&{player}.currentTime===0")
                await page.goto(BASE+"/#train")
                await launch.click()
                await expect(music.get_by_text("Track 2 of 4",exact=True)).to_be_visible()
                await music.get_by_role("button",name="Play",exact=True).click()
                await expect(music.get_by_role("status")).to_have_text("Playing: Playlist second.wav")
                # Detaching the old Audio protects both the old media events and
                # Play promises; even an explicitly stale end cannot advance.
                await page.evaluate("""()=>{
                    Object.defineProperty(firstQueuePlayer,'ended',{value:true});
                    firstQueuePlayer.dispatchEvent(new Event('ended'));
                }""")
                await expect(music.get_by_text("Track 2 of 4",exact=True)).to_be_visible()
                assert await page.evaluate(f"()=>fixturePlayers.filter(a=>a.src.startsWith('blob:')).length===1&&{player}.currentTime<2")
                await page.evaluate(f"()=>{{window.secondQueuePlayer={player};{player}.currentTime=4;}}")
                await music.get_by_role("button",name="Done",exact=True).click()
                await page.get_by_role("button",name="Talk to Coach",exact=True).click()
                await expect(coach.locator("#liveCoachStatus")).to_contain_text("Connected")
                assert await page.evaluate("()=>secondQueuePlayer.paused")
                paused_at=await page.evaluate("()=>secondQueuePlayer.currentTime")
                assert paused_at>=4
                await coach.get_by_role("button",name="End conversation",exact=True).click()
                await page.wait_for_function("()=>!secondQueuePlayer.paused")
                assert await page.evaluate(f"()=>{player}===secondQueuePlayer&&{player}.currentTime>={paused_at}")
                await coach.get_by_role("button",name="Close",exact=True).click()
                await launch.click()
                # Let Chromium raise a real ended event, instead of dispatching
                # a synthetic event to represent the current track finishing.
                await page.evaluate("()=>{secondQueuePlayer.currentTime=secondQueuePlayer.duration-0.08;}")
                await expect(music.get_by_text("Track 3 of 4",exact=True)).to_be_visible()
                await expect(music.get_by_role("status")).to_have_text("Playing: Playlist third.wav")
                assert await page.evaluate(f"()=>{player}!==secondQueuePlayer&&{player}.currentTime<2&&fixturePlayers.filter(a=>a.src.startsWith('blob:')).length===1")
                await page.evaluate(f"()=>{{window.thirdQueuePlayer={player};}}")
                await music.get_by_role("button",name="Next track",exact=True).click()
                await expect(music.get_by_text("Track 4 of 4",exact=True)).to_be_visible()
                await expect(music.get_by_role("status")).to_have_text("Playing: Playlist fourth.wav")
                assert await page.evaluate(f"()=>{player}!==thirdQueuePlayer&&{player}.currentTime<2")
                await expect(music.get_by_role("button",name="Next track",exact=True)).to_be_disabled()
                await page.evaluate(f"()=>{{const a={player};a.currentTime=a.duration-0.08;}}")
                await expect(music.get_by_role("status")).to_have_text("Finished: Playlist fourth.wav")
                await expect(music.get_by_text("Track 4 of 4",exact=True)).to_be_visible()
                assert await page.evaluate(f"()=>{player}.ended")
                await music.get_by_role("button",name="Stop",exact=True).click()
                await expect(music.get_by_role("status")).to_have_text("Stopped.")
                await expect(music.get_by_text("Track 4 of 4",exact=True)).to_have_count(0)
                await expect(music.get_by_role("button",name="Next track",exact=True)).to_be_disabled()
                await music.get_by_role("button",name="Done",exact=True).click()
                assert await page.evaluate("() => RWDB.get('kv','active')") == before
                assert await page.evaluate("()=>fixturePlayers.every(a=>!a.src.startsWith('blob:'))")
                await page.evaluate("""()=>{
                  window.musicHiddenFixture=false;
                  Object.defineProperty(document,'hidden',{configurable:true,get:()=>musicHiddenFixture});
                  window.musicHidden=(value)=>{window.musicHiddenFixture=value;document.dispatchEvent(new Event('visibilitychange'));};
                }""")
                resume_in_train=page.locator('[data-premium="resumeInterruptedMusic"]')
                # Real ended event while the page is hidden: prepare the
                # next track, but only a trusted Train tap may start it.
                await launch.click()
                await music.locator("#rwAudioFile").set_input_files(tracks[:2])
                await music.get_by_role("button",name="Play",exact=True).click()
                await expect(music.get_by_role("status")).to_have_text("Playing: Playlist first.wav")
                await page.evaluate(f"""()=>{{
                  window.hiddenFinishedPlayer={player};
                  window.hiddenNextStarts=0;
                  const play=window.fixtureOriginalMediaPlay=HTMLMediaElement.prototype.play;
                  HTMLMediaElement.prototype.play=function(){{
                    if(this!==hiddenFinishedPlayer&&this.src.startsWith("blob:"))hiddenNextStarts++;
                    return play.call(this);
                  }};
                  musicHidden(true);
                  hiddenFinishedPlayer.currentTime=hiddenFinishedPlayer.duration-0.08;
                }}""")
                await expect(music.get_by_text("Track 2 of 2",exact=True)).to_be_visible(timeout=2200)
                await expect(resume_in_train).to_be_hidden()
                assert await page.evaluate(f"()=>{player}!==hiddenFinishedPlayer&&{player}.paused&&{player}.currentTime===0&&hiddenNextStarts===0")
                await page.evaluate("()=>musicHidden(false)")
                await music.get_by_role("button",name="Done",exact=True).click()
                await expect(resume_in_train).to_be_visible()
                assert await page.evaluate("()=>hiddenNextStarts===0")
                await resume_in_train.click()
                await page.wait_for_function(f"()=>!{player}.paused&&hiddenNextStarts===1")
                await expect(resume_in_train).to_be_hidden()
                # Ending the last track while hidden leaves it finished.
                await launch.click()
                await page.evaluate(f"()=>{{musicHidden(true);{player}.currentTime={player}.duration-0.08;}}")
                await expect(music.get_by_role("status")).to_have_text("Finished: Playlist second.wav")
                await page.evaluate("()=>musicHidden(false)")
                await expect(resume_in_train).to_be_hidden()
                assert await page.evaluate("()=>hiddenNextStarts===1")
                await page.evaluate("()=>{HTMLMediaElement.prototype.play=fixtureOriginalMediaPlay;}")
                await music.locator("#rwAudioFile").set_input_files(tracks[:2])
                await music.get_by_role("button",name="Play",exact=True).click()
                await expect(music.get_by_role("status")).to_have_text("Playing: Playlist first.wav")
                await music.get_by_role("button",name="Done",exact=True).click()
                await page.evaluate("""()=>{
                  window.RW_NATIVE={guidedCoach:true};window.musicBridge=[];
                  window.ReactNativeWebView={postMessage:raw=>musicBridge.push(JSON.parse(raw))};
                  window.voiceNextStarts=0;
                  HTMLMediaElement.prototype.play=function(){
                    if(this.src.startsWith('blob:')&&++voiceNextStarts===1)
                      return Promise.reject(new DOMException("Needs a tap","NotAllowedError"));
                    return fixtureOriginalMediaPlay.call(this);
                  };
                  render();
                }""")
                await dictate_music("Hey Coach, next track","Next track selected. Tap Resume workout music in Plan.")
                await expect(resume_in_train).to_be_visible()
                assert await page.evaluate(f"()=>{player}.paused&&{player}.currentTime===0&&voiceNextStarts===1")
                await resume_in_train.click()
                await page.wait_for_function(f"()=>!{player}.paused&&voiceNextStarts===2")
                await expect(resume_in_train).to_be_hidden()
                await page.evaluate("""()=>{
                  HTMLMediaElement.prototype.play=fixtureOriginalMediaPlay;
                  delete window.ReactNativeWebView;delete window.RW_NATIVE;
                }""")
                await launch.click()
                await expect(music.get_by_role("status")).to_have_text("Playing: Playlist second.wav")
                await music.get_by_role("button",name="Stop",exact=True).click()
                await music.get_by_role("button",name="Done",exact=True).click()
                assert await page.evaluate("()=>RWDB.get('kv','active')")==before
                loopback_track=lambda name:{"name":name,"mimeType":"audio/wav","buffer":wav_fixture()}
                await launch.click()
                await music.locator("#rwAudioFile").set_input_files(loopback_track("Interrupted fixture.wav"))
                await music.get_by_role("button",name="Play",exact=True).click()
                await expect(music.get_by_role("status")).to_have_text("Playing: Interrupted fixture.wav")
                await music.get_by_role("button",name="Done",exact=True).click()
                await page.evaluate(f"""()=>{{
                  const a={player};window.interruptedFixture=a;window.interruptedSource=a.src;
                  window.interruptedPlayCalls=0;const play=a.play.bind(a);
                  a.play=(...args)=>{{interruptedPlayCalls++;return play(...args);}};
                  a.currentTime=9;
                }}""")
                await page.wait_for_function("()=>interruptedFixture.currentTime>=9")
                async def interrupt_with_live():
                    count=len(handshakes)
                    await page.get_by_role("button",name="Talk to Coach",exact=True).click()
                    await expect(coach.locator("#liveCoachStatus")).to_contain_text("Connected")
                    assert len(handshakes)==count+1
                    await page.evaluate("()=>musicHidden(true)")
                    await expect(coach.locator("#liveCoachStatus")).to_contain_text("left the foreground")
                    calls=len(handshakes)
                    await page.evaluate("()=>musicHidden(false)")
                    await coach.get_by_role("button",name="Close",exact=True).click()
                    assert len(handshakes)==calls
                    return calls
                calls=await interrupt_with_live()
                await expect(resume_in_train).to_be_visible()
                await expect(resume_in_train).to_have_accessible_name("Resume workout music")
                assert await page.evaluate("()=>interruptedFixture.paused&&interruptedFixture.currentTime>=9&&interruptedPlayCalls===0")
                held=await page.evaluate("()=>interruptedFixture.currentTime")
                calls_before_status=(len(handshakes),len(blocked_api))
                await page.goto(BASE+"/#coach")
                await local_command("Workout music status","Tap Resume workout music in Plan")
                assert "Interrupted fixture.wav" not in await page.locator("#chat .a").last.inner_text()
                await page.goto(BASE+"/#train")
                await expect(resume_in_train).to_be_visible()
                assert await page.evaluate("ms=>interruptedFixture.paused&&interruptedFixture.currentTime===ms&&interruptedPlayCalls===0",held)
                assert (len(handshakes),len(blocked_api))==calls_before_status
                await resume_in_train.click()
                await page.wait_for_function("()=>!interruptedFixture.paused")
                assert await page.evaluate(f"ms=>{player}===interruptedFixture&&interruptedFixture.src===interruptedSource&&interruptedFixture.currentTime>=ms&&interruptedPlayCalls===1",held)
                await expect(resume_in_train).to_be_hidden()
                assert len(handshakes)==calls
                await launch.click()
                await music.get_by_role("button",name="Pause",exact=True).click()
                await music.get_by_role("button",name="Done",exact=True).click()
                await interrupt_with_live()
                await expect(resume_in_train).to_be_hidden()
                assert await page.evaluate("()=>interruptedFixture.paused&&interruptedPlayCalls===1")
                await launch.click()
                await music.get_by_role("button",name="Resume",exact=True).click()
                await expect(music.get_by_role("status")).to_have_text("Playing: Interrupted fixture.wav")
                await music.get_by_role("button",name="Done",exact=True).click()
                calls=await interrupt_with_live()
                await expect(resume_in_train).to_be_visible()
                old_resume=await resume_in_train.element_handle()
                await launch.click()
                await music.locator("#rwAudioFile").set_input_files(loopback_track("Replacement fixture.wav"))
                await expect(music.get_by_role("status")).to_have_text("Ready: Replacement fixture.wav")
                await music.get_by_role("button",name="Done",exact=True).click()
                await expect(resume_in_train).to_be_hidden()
                await old_resume.evaluate("b=>b.click()")
                assert await page.evaluate(f"()=>{player}!==interruptedFixture&&{player}.paused&&{player}.currentTime===0&&interruptedFixture.paused&&interruptedPlayCalls===2")
                assert len(handshakes)==calls and await page.evaluate("()=>RWDB.get('kv','active')")==before
                await launch.click()
                await music.get_by_role("button",name="Play",exact=True).click()
                await expect(music.get_by_role("status")).to_have_text("Playing: Replacement fixture.wav")
                await music.get_by_role("button",name="Done",exact=True).click()
                # Coach is already stopped, but the attempted automatic
                # local resume can still be waiting when the page is hidden.
                await page.get_by_role("button",name="Talk to Coach",exact=True).click()
                await expect(coach.locator("#liveCoachStatus")).to_contain_text("Connected")
                after_connect=len(handshakes)
                await page.evaluate(f"""()=>{{
                  const a=window.pendingClosePlayer={player}, play=a.play.bind(a);
                  window.pendingClosePosition=a.currentTime;
                  window.pendingCloseSource=a.src;
                  window.pendingCloseCalls=0;
                  a.play=()=>{{
                    if(++pendingCloseCalls!==1)return play();
                    return new Promise((resolve,reject)=>{{
                      window.settleOldClosePlay=()=>play().then(resolve,reject);
                    }});
                  }};
                }}""")
                await coach.get_by_role("button",name="Close",exact=True).click()
                await page.wait_for_function("()=>typeof settleOldClosePlay==='function'")
                await page.evaluate("()=>musicHidden(true)")
                await expect(resume_in_train).to_be_hidden()
                await page.evaluate("()=>musicHidden(false)")
                await expect(resume_in_train).to_be_visible(timeout=2000)
                assert await page.evaluate("()=>pendingClosePlayer.paused&&pendingCloseCalls===1")
                await page.evaluate("async()=>{await settleOldClosePlay().catch(()=>{});}")
                await page.wait_for_function("()=>pendingClosePlayer.paused")
                await expect(resume_in_train).to_be_visible()
                await resume_in_train.click()
                await page.wait_for_function("()=>!pendingClosePlayer.paused&&pendingCloseCalls===2")
                assert await page.evaluate(f"()=>{player}===pendingClosePlayer&&{player}.src===pendingCloseSource&&{player}.currentTime>=pendingClosePosition")
                await expect(resume_in_train).to_be_hidden()
                assert len(handshakes)==after_connect
                assert await page.evaluate("()=>RWDB.get('kv','active')")==before
                await page.get_by_role("button",name="Talk to Coach",exact=True).click()
                await expect(coach.locator("#liveCoachStatus")).to_contain_text("Connected")
                settings_calls=len(handshakes)
                play_calls=await page.evaluate("()=>pendingCloseCalls")
                held_position=await page.evaluate("()=>pendingClosePlayer.currentTime")
                await coach.get_by_role("link",name="Coach settings",exact=True).click()
                await expect(page).to_have_url(BASE+"/#settings/coach")
                await expect(coach).to_have_count(0)
                assert await page.evaluate("n=>pendingClosePlayer.paused&&pendingCloseCalls===n",play_calls)
                await page.get_by_role("link",name="Plan",exact=True).click()
                await expect(page).to_have_url(BASE+"/#train")
                await expect(resume_in_train).to_be_visible(timeout=2000)
                assert await page.evaluate("n=>pendingClosePlayer.paused&&pendingCloseCalls===n",play_calls)
                await resume_in_train.click()
                await page.wait_for_function("n=>!pendingClosePlayer.paused&&pendingCloseCalls===n+1",arg=play_calls)
                assert await page.evaluate(f"at=>{player}===pendingClosePlayer&&{player}.src===pendingCloseSource&&{player}.currentTime>=at",held_position)
                await expect(resume_in_train).to_be_hidden()
                assert len(handshakes)==settings_calls and await page.evaluate("()=>RWDB.get('kv','active')")==before
                calls=await interrupt_with_live()
                await expect(resume_in_train).to_be_visible()
                writer=await context.new_page()
                await writer.route("**/passive-music-workout",lambda r:r.fulfill(content_type="text/html",body='<script src="/db.js"></script>'))
                await writer.goto(BASE+"/passive-music-workout")
                await page.bring_to_front()
                await writer.evaluate("""async()=>{
                  const row=await RWDB.get('kv','active');
                  await RWDB.put('kv','active',{...row,id:'replacement-workout-for-music',start:row.start+1});
                }""")
                await page.wait_for_function("()=>window.__rw.state.ACTIVE?.id==='replacement-workout-for-music'")
                await expect(resume_in_train).to_be_hidden()
                assert await page.evaluate(f"()=>{player}.paused") and len(handshakes)==calls
                await writer.close()
                await launch.click()
                await music.get_by_role("button",name="Stop",exact=True).click()
                await music.get_by_role("button",name="Done",exact=True).click()
                await page.evaluate("""async()=>{
                  const now=new Date(), iso=d=>d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');
                  const monday=new Date(now);monday.setDate(now.getDate()-(now.getDay()+6)%7);
                  const state=await RWDB.get("kv","state");
                  state.activeProgramId="music-plan";state.startDate=iso(monday);state.pause=null;
                  await RWDB.put("kv","state",state);
                  await RWDB.del("kv","active");
                  await RWDB.put("programs","music-plan",{id:"music-plan",name:"Music preview fixture",weeksTotal:1,
                    blocks:[{name:"Current",weeks:[1],days:[{dow:now.getDay(),name:"Preview workout",
                      items:[{exId:"barbell-bench-press",ex:"Barbell bench press",kind:"main",sets:1,reps:8,rest:60}]}]}]});
                }""")
                await page.goto(BASE+"/#today")
                await page.reload()
                selected=page.get_by_role("region",name="Next session",exact=True)
                await expect(selected.get_by_role("button",name="Start workout: Preview workout",exact=True)).to_be_visible()
                await selected.get_by_role("button",name="Workout music",exact=True).click()
                await expect(music).to_be_visible()
                assert not await page.evaluate("()=>RWDB.get('kv','active')")
                await music.get_by_role("button",name="Done",exact=True).click()
            assert not errors, errors
            await context.close()
        await browser.close()
        print("PASS local Workout Music single file and in-memory queue, explicit play/Next/real track end, stale lease/event safety, mocked service and unchanged workout/rest timer")


asyncio.run(run())
