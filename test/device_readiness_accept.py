"""Read-only microphone diagnostic and accurate platform capability labels."""
import asyncio
import io
import os
import wave
from datetime import datetime, timedelta, timezone

from playwright.async_api import async_playwright, expect

BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")


async def rearm_existing_rest(browser):
    ctx = await browser.new_context(viewport={"width":390,"height":844},service_workers="block")
    provided=[]
    await ctx.route("**/*", lambda r:r.continue_() if r.request.url.startswith(BASE+"/") and r.request.method=="GET" else r.abort())
    page=await ctx.new_page()
    page.on("request", lambda r: provided.append(r) if r.method=="POST" else None)
    await page.add_init_script("""(() => {
        window.restTones=[];window.restResumes=[];
        window.AudioContext=class {
          constructor(){this.state="suspended";this.currentTime=0;this.destination={};window.restContext=this;}
          resume(){
            if(!window.delayRestResume){this.state="running";return Promise.resolve();}
            return new Promise(done=>window.restResumes.push(()=>{this.state="running";done();}));
          }
          createOscillator(){
            return {frequency:{value:0},connect(){},disconnect(){},stop(){},start(){window.restTones.push(this.frequency.value);}};
          }
          createGain(){return {connect(){},disconnect(){},gain:{setValueAtTime(){},exponentialRampToValueAtTime(){}}};}
        };
    })();""")
    origin=datetime(2026,12,8,18,0,tzinfo=timezone.utc)
    await page.clock.install(time=origin)
    await page.goto(BASE+"/#train")
    await page.clock.pause_at(origin+timedelta(seconds=2))
    await page.evaluate("""async()=>{
        const s=await RWDB.get('kv','state')||{};
        s.settings={...(s.settings||{}),sound:true,guideAutoStart:false,vibrate:false};
        await RWDB.put('kv','state',s);
        const now=Date.now();
        await RWDB.put('kv','active',{id:'rearm-fixture', name:'Rest fixture', start:now-10000, restEnd:now+4000, restFor:'Bench',
            exercises:[{uid:'a',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',target:{sets:3,reps:'8',rest:12},
            sets:[{id:'1',t:'n',r:8,w:95,u:'lb',done:true,at:now-8000},{id:'2',t:'n',r:8,w:95,u:'lb'},{id:'3',t:'n'}]}]});
    }""")
    await page.reload()
    await expect(page.locator("#timer")).to_be_visible()
    await page.evaluate("""()=>{window.delayRestResume=true;void armWorkoutAudio(true);}""")
    # Advance just beyond the deadline, but not beyond the audio-open timeout.
    await page.clock.run_for(4050)
    await expect(page.locator("#restCompletion")).to_contain_text("Rest is over")
    assert await page.evaluate("()=>restResumes.length>=2")
    await page.get_by_role("button",name="Complete set 2",exact=True).evaluate("button=>button.click()")
    await expect(page.get_by_role("button",name="Undo set 2",exact=True)).to_be_visible()
    await expect(page.locator("#timer")).to_be_visible()
    await page.evaluate("()=>{window.delayRestResume=false;for(const resolve of restResumes.splice(0))resolve();}")
    await page.clock.run_for(500)
    assert await page.evaluate("()=>restTones")==[], "do not play a delayed chime from the previous set"
    await expect(page.locator("#timer")).to_be_visible()
    await page.clock.run_for(12000)
    await expect(page.locator("#restCompletion")).to_contain_text("Rest is over")
    assert await page.evaluate("()=>restTones")==[880], "the current timer still chimes once"

    # A second window saves a workout note while this window's next
    # completed timer is still unlocking its local speaker.
    other=await ctx.new_page()
    # Only the original window runs the actual workout clock.
    await other.route("**/passive-workout-writer",lambda r:r.fulfill(content_type="text/html",body='<script src="/db.js"></script>'))
    await other.goto(BASE+"/passive-workout-writer")
    await page.bring_to_front()
    await page.get_by_role("button",name="Complete set 3",exact=True).evaluate("button=>button.click()")
    await expect(page.locator("#timer")).to_be_visible()
    await page.evaluate("()=>{window.restContext.state='suspended';window.delayRestResume=true;}")
    await page.clock.run_for(await page.evaluate("()=>window.__rw.restEnd()-Date.now()"))
    await page.evaluate("()=>tickFn()")
    await expect(page.locator("#restCompletion")).to_contain_text("Rest is over")
    assert await page.evaluate("()=>restResumes.length>0")
    await page.wait_for_function("async () => (await RWDB.get('kv','active')).restEnd === 0",polling=20)
    await page.evaluate("""() => {
        RWDB.onOtherWindowWrite(message => {
            queueOtherWindowRefresh(message);
            if(message.store === 'kv') window.noteRefreshQueued = true;
        });
    }""")
    await other.evaluate("""async()=>{
        const workout=await RWDB.get('kv','active');
        workout.workoutNote='A note from another window';
        await RWDB.put('kv','active',workout);
    }""")
    await page.wait_for_function("()=>window.noteRefreshQueued === true",polling=20)
    await page.clock.run_for(140)
    await expect(page.locator(".train-more [data-act=workoutNotes]")).to_have_text("Edit workout notes")
    await page.evaluate("()=>{window.delayRestResume=false;for(const resolve of restResumes.splice(0))resolve();}")
    await page.clock.run_for(150)
    assert await page.evaluate("()=>restTones")==[880,880], "the note does not cancel the current alarm"
    await expect(page.locator("#restCompletion")).to_contain_text("Rest is over")
    await other.close()
    assert not provided
    await ctx.close()


def diagnostic_wav():
    clip=io.BytesIO()
    with wave.open(clip,"wb") as audio:
        audio.setnchannels(1)
        audio.setsampwidth(2)
        audio.setframerate(8000)
        audio.writeframes(bytes(45*8000*2))
    return clip.getvalue()


async def interrupted_device_tone(browser):
    """An abandoned Help speaker check must not play after returning."""
    c=await browser.new_context(service_workers='block',viewport={'width':390,'height':844});bad=[]
    async def guard(r):
     if not r.request.url.startswith(BASE+'/') or r.request.method!='GET':bad.append(r.request.url);return await r.abort()
     if r.request.url.endswith('/api/health'):return await r.fulfill(json={'ok':True,'ai':False})
     return await r.continue_()
    await c.route("**/*",guard)
    await c.add_init_script("""window.RW_NATIVE={platform:'ios',guidedCoach:true};window.bridge=[];window.audioTrace=[];
     window.ReactNativeWebView={postMessage:x=>bridge.push(JSON.parse(x))};
     const NativeAudio=window.Audio; window.qaPlayers=[];
     window.Audio=function(...args){const player=new NativeAudio(...args);qaPlayers.push(player);return player;};
     window.AudioContext=class{
       constructor(){this.state='suspended';this.currentTime=0;this.destination={};}
       resume(){if(!window.holdTestTone){this.state='running';return Promise.resolve();}
         return new Promise(done=>{window.releaseTestTone=()=>{if(this.state!=='closed')this.state='running';done();};});}
       close(){this.state='closed';audioTrace.push('closed');return Promise.resolve();}
       createOscillator(){return {frequency:{},connect(){},start(){audioTrace.push(this.frequency.value);},
         stop(){queueMicrotask(()=>this.onended?.());}};}
       createGain(){return {connect(){},gain:{setValueAtTime(){},exponentialRampToValueAtTime(){}}};}
     };
    """)
    page=await c.new_page(); await page.goto(BASE+'/#train')
    await page.get_by_role('button',name='Blank workout',exact=True).wait_for()
    await page.evaluate("""async()=>{const now=Date.now();
      await RWDB.put('kv','active',{id:'diagnostic-workout',name:'Checkpoint',start:now-90000,restEnd:now+100000,restFor:'Bench',
        exercises:[{uid:'bench',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',
          target:{sets:2,reps:8,rest:30},sets:[{id:'one',t:'n',w:'135',r:'8',done:true,at:now-10000},{id:'two',t:'n',done:false}]}]});
    }""")
    await page.reload()
    await page.get_by_role("button",name="Workout music",exact=True).click()
    music=page.get_by_role("dialog",name="Workout music",exact=True)
    await music.locator("#rwAudioFile").set_input_files({"name":"Diagnostic music.wav","mimeType":"audio/wav","buffer":diagnostic_wav()})
    await music.get_by_role("button",name="Play",exact=True).click()
    await expect(music.get_by_role("status")).to_have_text("Playing: Diagnostic music.wav")
    await music.get_by_role("button",name="Done",exact=True).click()
    await page.evaluate("""()=>{window.originalMusic=qaPlayers.find(a=>a.src.startsWith('blob:'));originalMusic.currentTime=7;
      window.musicSrc=originalMusic.src; window.musicEvents=[];
      for(const event of ['pause','play','ended'])originalMusic.addEventListener(event,()=>musicEvents.push(event));
      location.hash='help';}""")
    read=lambda:page.evaluate("()=>Promise.all([RWDB.get('kv','active'),RWDB.all('sessions')])")
    baseline=await read()
    tone=page.get_by_role("button",name="Play a short audio test")
    await tone.evaluate("button=>button.click()")
    assert await page.evaluate("()=>audioTrace.filter(v=>v===660).length")==0
    await tone.click()
    await expect(page.locator("#deviceToneStatus")).to_contain_text("Test tone finished")
    assert await page.evaluate("()=>audioTrace.filter(v=>v===660).length")==1
    assert await page.evaluate("()=>!originalMusic.paused&&originalMusic.src===musicSrc&&originalMusic.currentTime>=7&&musicEvents.length===0")
    assert await read()==baseline and not bad,bad
    print("PASS one deliberate Help tone; same app-owned track continues and workout/rest/History unchanged")
    await page.evaluate("()=>holdTestTone=true")
    await tone.click()
    await page.wait_for_function("()=>!!window.releaseTestTone")
    await page.evaluate("""()=>{Object.defineProperty(document,'hidden',{configurable:true,value:true});
      document.dispatchEvent(new Event('visibilitychange'));
      delete document.hidden;document.dispatchEvent(new Event('visibilitychange'));
      window.finishedAbandonedTone=releaseTestTone;holdTestTone=false;}""")
    await expect(tone).to_be_enabled()
    await expect(page.locator("#deviceToneStatus")).to_have_text("")
    assert await page.evaluate("()=>audioTrace.filter(v=>v===660).length")==1
    await tone.click()
    await expect(page.locator("#deviceToneStatus")).to_contain_text("Test tone finished")
    await page.evaluate("()=>finishedAbandonedTone()")
    await expect(tone).to_be_enabled()
    assert await page.evaluate("()=>audioTrace.filter(v=>v===660).length")==2
    assert await page.evaluate("()=>!originalMusic.paused&&originalMusic.src===musicSrc&&originalMusic.currentTime>=7&&musicEvents.length===0")
    await page.evaluate("()=>{holdTestTone=true;releaseTestTone=null;}")
    await tone.click()
    await page.wait_for_function("()=>!!window.releaseTestTone")
    await page.evaluate("()=>location.hash='train'")
    await expect(tone).to_have_count(0)
    await page.evaluate("()=>location.hash='help'")
    await expect(tone).to_be_enabled()
    await page.evaluate("()=>{holdTestTone=false;releaseTestTone();}")
    await expect(page.locator("#deviceToneStatus")).to_have_text("")
    assert await page.evaluate("()=>audioTrace.filter(v=>v===660).length")==2
    assert await read()==baseline and not bad,bad
    print("PASS abandoned Help tone isolated; fresh trusted retry works and workout/music are unchanged")
    await c.close()


async def bounded_wake_observation(browser):
    ctx=await browser.new_context(service_workers="block",viewport={"width":390,"height":844},is_mobile=True,has_touch=True)
    denied=[]
    async def local(r):
        if not r.request.url.startswith(BASE+"/") or r.request.method!="GET" or "/api/" in r.request.url and not r.request.url.endswith("/api/health"):
            denied.append(r.request.url)
            return await r.abort()
        if r.request.url.endswith("/api/health"):
            return await r.fulfill(json={"ok":True,"ai":False,"passcode":False})
        await r.continue_()
    await ctx.route("**/*",local)
    await ctx.add_init_script("""window.RW_NATIVE={platform:'ios',guidedCoach:true,coachWake:true};
      window.wakeCheckBridge=[]; window.ReactNativeWebView={postMessage:raw=>wakeCheckBridge.push(JSON.parse(raw))};""")
    page=await ctx.new_page()
    await page.clock.install()
    await page.goto(BASE+"/#help")
    button=page.get_by_role("button",name="Check the wake phrase",exact=True)
    status=page.locator("#deviceWakeStatus")
    dialog=page.locator("#liveCoachAudio")
    cancel=page.get_by_role("button",name="Cancel wake check",exact=True)
    await expect(button).to_have_count(0)
    await page.wait_for_function("()=>window.__brLaunch?.isReady()&&!!window.__rw.state.S")
    await page.evaluate("""async()=>{
      const s=window.__rw.state.S;
      Object.assign(s.settings,{coachWakeEnabled:true,coachMicMuted:false,coachName:'Steve'});
      await RWDB.put('kv','state',s);
    }""")
    await page.reload()
    await expect(button).to_be_enabled()
    durable=lambda:page.evaluate("()=>Promise.all([RWDB.get('kv','active'),RWDB.get('kv','state'),RWDB.all('sessions')])")
    snapshot=await durable()
    async def latest():
        await page.wait_for_function("()=>wakeCheckBridge.some(m=>m.type==='coachWakePoll')")
        return await page.evaluate("()=>wakeCheckBridge.findLast(m=>m.type==='coachWakePoll')")
    async def matched(message):
        await page.evaluate("""(detail)=>dispatchEvent(new CustomEvent('rw-coach-wake',{detail}))""",message)
    async def start():
        previous=await latest()
        await button.click()
        await expect(status).to_contain_text("Say “Hey Steve”")
        await expect(cancel).to_be_visible()
        await expect(page.get_by_role("button",name="Practice a spoken set",exact=True)).to_be_disabled()
        fresh=await latest()
        assert fresh["epoch"]!=previous["epoch"]
        return previous,fresh
    previous,fresh=await start()
    await matched(previous)
    await matched({**fresh,"name":"Coach"})
    await expect(status).not_to_contain_text("detected on this iPhone")
    await matched(fresh)
    await expect(status).to_contain_text("Wake phrase detected on this iPhone. Coach was not opened.")
    await page.clock.run_for(1200)
    await expect(dialog).to_have_count(0)
    await expect(button).to_be_enabled()
    _,fresh=await start()
    await cancel.click()
    await matched(fresh)
    await page.clock.run_for(1200)
    await expect(status).to_have_text("Wake phrase check cancelled.")
    await expect(dialog).to_have_count(0)
    _,fresh=await start()
    await page.clock.run_for(15100)
    await expect(status).to_contain_text("No wake phrase was detected")
    await matched(fresh)
    await page.clock.run_for(1200)
    await expect(dialog).to_have_count(0)
    _,fresh=await start()
    await page.evaluate("()=>location.hash='#settings/all'")
    await matched(fresh)
    await page.clock.run_for(1200)
    await expect(dialog).to_have_count(0)
    await page.evaluate("()=>location.hash='help'")
    await expect(status).to_have_text("")
    assert snapshot==await durable()
    assert await page.evaluate("()=>wakeCheckBridge.every(x=>!['guidedListen','guidedCue','appleMusic','coachWakePermission'].includes(x.type))")
    # Once the diagnostic exits, a new ordinary wake works as before.
    packet=await latest()
    await matched(packet)
    await page.clock.run_for(1200)
    await expect(dialog).to_have_count(1)
    assert not denied,denied
    await ctx.close()

async def iphone_timer_check_does_not_steal_music(browser):
    ctx=await browser.new_context(viewport={"width":390,"height":844},service_workers="block")
    rejected=[]
    async def route_request(route):
        request=route.request
        if not request.url.startswith(BASE+"/") or request.method!="GET":
            rejected.append((request.method,request.url))
            return await route.abort()
        if request.url.endswith("/api/health"):
            return await route.fulfill(json={"ok":True,"ai":False})
        await route.continue_()
    await ctx.route("**/*",route_request)
    await ctx.add_init_script("""window.RW_NATIVE={platform:'ios',guidedCoach:true,appleMusic:true};
      window.AudioContext=window.webkitAudioContext=undefined;
      window.helpTimerPackets=[];window.helpTimerMediaStarts=0;
      window.ReactNativeWebView={postMessage:s=>helpTimerPackets.push(JSON.parse(s))};
      window.Audio=class extends EventTarget{
        constructor(src){super();this.src=src;}
        play(){if(this.src?.startsWith('blob:'))helpTimerMediaStarts++;return Promise.resolve();}
        pause(){}
      };
    """)
    page=await ctx.new_page()
    await page.clock.install()
    await page.goto(BASE+"/#help")
    await page.evaluate("()=>window.__rw.state.S.settings.sound=true")
    snapshot=await page.evaluate("()=>Promise.all([RWDB.get('kv','active'),RWDB.all('sessions')])")
    await page.get_by_role("button",name="Start 10-second timer check").click()
    await page.clock.fast_forward(10500)
    await expect(page.locator("#deviceTimerStatus")).to_contain_text("Skipped the alternate chime to avoid interrupting music")
    assert await page.evaluate("()=>helpTimerMediaStarts===0&&!helpTimerPackets.some(p=>['appleMusic','guidedListen'].includes(p.type))")
    assert await page.evaluate("()=>Promise.all([RWDB.get('kv','active'),RWDB.all('sessions')])")==snapshot
    assert not rejected,rejected
    await ctx.close()

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        await iphone_timer_check_does_not_steal_music(browser)
        normal = await browser.new_context(viewport={"width": 390, "height": 844})
        await normal.route("**/*", lambda r:r.continue_() if r.request.url.startswith(BASE + "/") else r.abort())
        await normal.add_init_script("""window.timerDiagnosticTones=[]; const AC=window.AudioContext;
          window.timerContexts={created:0,closed:0};
          if(AC)window.AudioContext=class extends AC {
            constructor(...args){super(...args);window.timerContexts.created++;}
            close(){window.timerContexts.closed++;return super.close();}
            get state(){return window.timerResumePaused?"suspended":super.state;}
            resume(){
              if(!window.timerResumePaused)return super.resume();
              return new Promise(resolve=>{window.finishTimerResume=()=>{window.timerResumePaused=false;resolve();};});
            }
            createOscillator(){if(window.timerToneBlocked)throw Error('unavailable');const o=super.createOscillator(),start=o.start.bind(o);
              o.start=(...args)=>{window.timerDiagnosticTones.push(o.frequency.value);return start(...args);};return o;}
          };
          window.timerMediaStarts=[];window.timerMediaPauses=0;
          window.Audio=class extends EventTarget {
            constructor(src){super();this.src=src;}
            play(){
              if(window.timerMediaHangs) return new Promise(()=>{});
              if(!window.timerMediaAvailable)return Promise.reject(Error("playback blocked"));
              window.timerMediaStarts.push(this.src);
              return Promise.resolve();
            }
            pause(){window.timerMediaPauses++;}
          };""")
        web = await normal.new_page()
        web_requests=[]
        web.on("request",lambda request:web_requests.append(request.url))
        await web.goto(BASE + "/#help")
        await expect(web.get_by_role("region",name="Device voice check")).to_contain_text("This browser can type check-ins")
        assert not await web.get_by_role("button",name="Test microphone").count()
        await web.get_by_role("button",name="Play a short audio test").click()
        await expect(web.locator("#deviceToneStatus")).to_contain_text("Test tone finished")
        await web.clock.install()
        expected=await web.evaluate("()=>Promise.all([RWDB.get('kv','active'),RWDB.all('sessions')])")
        await normal.set_offline(True)
        timer=web.get_by_role("button",name="Start 10-second timer check")
        await timer.click()
        await expect(web.locator("#deviceTimerStatus")).to_contain_text("Timer check running")
        await web.clock.fast_forward(6000)
        await expect(web.locator("#deviceTimerCount")).to_have_text("0:04")
        await web.clock.fast_forward(4500)
        await expect(web.locator("#deviceTimerStatus")).to_contain_text("Timer check finished. No workout was started.")
        await expect(timer).to_be_enabled()
        await web.wait_for_function("()=>window.timerDiagnosticTones.length===2",timeout=5000)
        await expect(web.locator("#deviceTimerStatus")).to_contain_text("BeyondRep started the chime.")
        await timer.click()
        await web.get_by_role("button",name="Cancel timer check").click()
        await expect(web.locator("#deviceTimerStatus")).to_contain_text("Timer check cancelled")
        await web.clock.fast_forward(11000)
        assert len(await web.evaluate("()=>window.timerDiagnosticTones"))==2
        await web.evaluate("()=>{window.__rw.state.S.settings.sound=false;}")
        await timer.click()
        await web.clock.fast_forward(10500)
        await expect(web.locator("#deviceTimerStatus")).to_contain_text("Timer chimes are turned off")
        assert len(await web.evaluate("()=>window.timerDiagnosticTones"))==2
        await web.evaluate("()=>{window.__rw.state.S.settings.sound=true; window.timerToneBlocked=true;}")
        await timer.click()
        await web.clock.fast_forward(10500)
        await expect(web.locator("#deviceTimerStatus")).to_contain_text("couldn’t start the chime")
        assert len(await web.evaluate("()=>window.timerDiagnosticTones"))==2
        await web.evaluate("()=>{window.timerMediaAvailable=true;}")
        await timer.click()
        await web.clock.fast_forward(10500)
        await expect(web.locator("#deviceTimerStatus")).to_contain_text("alternate audio player")
        assert await web.evaluate("()=>window.timerMediaStarts.length")==1
        assert (await web.evaluate("()=>window.timerMediaStarts[0]")).startswith("blob:")
        assert len(await web.evaluate("()=>window.timerDiagnosticTones"))==2
        await web.evaluate("()=>{window.timerMediaHangs=true;window.timerMediaPauses=0;}")
        await timer.click()
        await web.clock.fast_forward(10500)
        await web.clock.run_for(750)
        await expect(web.locator("#deviceTimerStatus")).to_contain_text("couldn’t start the chime")
        assert await web.evaluate("()=>window.timerMediaPauses>=1")
        await web.evaluate("()=>{window.timerMediaHangs=false;}")
        await timer.click()
        await web.evaluate("()=>Object.defineProperty(document,'hidden',{configurable:true,get:()=>true})")
        await web.clock.fast_forward(10500)
        await web.evaluate("()=>delete document.hidden")
        await expect(web.locator("#deviceTimerStatus")).to_contain_text("didn’t play while BeyondRep was away or paused")
        assert len(await web.evaluate("()=>window.timerDiagnosticTones"))==2
        assert await web.evaluate("()=>window.timerMediaStarts.length")==1
        # A suspended audio engine can hang, not just reject. The actual Help
        # countdown should try the local media player promptly in that case.
        await timer.click()
        await web.evaluate("()=>{window.timerResumePaused=true;window.timerToneBlocked=false;}")
        await web.clock.fast_forward(10100)
        await expect(web.locator("#deviceTimerStatus")).to_contain_text("Timer check finished")
        await web.clock.run_for(550)
        status=await web.locator("#deviceTimerStatus").inner_text()
        assert "alternate audio player" in status,status
        assert await web.evaluate("()=>window.timerMediaStarts.length")==2
        await web.evaluate("()=>window.finishTimerResume()")
        await web.clock.run_for(800)
        assert await web.evaluate("()=>window.timerMediaStarts.length")==2
        assert len(await web.evaluate("()=>window.timerDiagnosticTones"))==2
        # Include a hide-and-show while primary resume is still stuck; neither
        # player should subsequently produce a stale foreground chime.
        await timer.click()
        await web.evaluate("()=>{window.timerResumePaused=true;}")
        await web.clock.fast_forward(10100)
        await expect(web.locator("#deviceTimerStatus")).to_contain_text("Timer check finished")
        await web.evaluate("""()=>{
            Object.defineProperty(document,'hidden',{configurable:true,get:()=>true});
            document.dispatchEvent(new Event('visibilitychange'));
            delete document.hidden;
            document.dispatchEvent(new Event('visibilitychange'));
        }""")
        await web.clock.run_for(550)
        await expect(web.locator("#deviceTimerStatus")).to_contain_text("didn’t play while BeyondRep was away or paused")
        await web.evaluate("()=>window.finishTimerResume()")
        assert await web.evaluate("()=>window.timerMediaStarts.length")==2
        assert len(await web.evaluate("()=>window.timerDiagnosticTones"))==2
        # Leaving Help while the chime is still unlocking must not produce a
        # stale diagnostic tone in Coach. Actual workout alarms are separate.
        await timer.click()
        await web.evaluate("()=>{window.timerResumePaused=true;}")
        await web.clock.fast_forward(10100)
        await expect(web.locator("#deviceTimerStatus")).to_contain_text("Timer check finished")
        await web.evaluate("()=>location.hash='coach'")
        await expect(web.locator("#deviceTimerStatus")).to_have_count(0)
        await web.evaluate("()=>window.finishTimerResume()")
        await web.clock.run_for(500)
        assert await web.evaluate("()=>window.timerMediaStarts.length")==2
        assert len(await web.evaluate("()=>window.timerDiagnosticTones"))==2, "a late Help chime must not play on Coach"
        await web.evaluate("()=>location.hash='help'")
        await expect(timer).to_be_enabled()
        # If the alternate media player is already pending, navigation stops
        # it promptly rather than leaving it holding this app's audio.
        await web.evaluate("()=>{window.timerToneBlocked=true;window.timerMediaHangs=true;}")
        pauses=await web.evaluate("()=>window.timerMediaPauses")
        await timer.click()
        await web.clock.fast_forward(10100)
        await expect(web.locator("#deviceTimerStatus")).to_contain_text("Timer check finished")
        await web.evaluate("()=>location.hash='coach'")
        await expect(web.locator("#deviceTimerStatus")).to_have_count(0)
        assert await web.evaluate("()=>window.timerMediaPauses")>pauses
        await web.evaluate("()=>location.hash='help'")
        # An actual workout fallback already owns the media element. The
        # diagnostic should leave it alone and report that the alarm took priority.
        await web.evaluate("()=>{window.timerToneBlocked=true;window.timerMediaHangs=true;}")
        await timer.click()
        await web.clock.fast_forward(9950)
        await web.evaluate("()=>{ void playTimerMedia(880); }")
        real_pauses=await web.evaluate("()=>window.timerMediaPauses")
        await web.clock.run_for(250)
        await expect(web.locator("#deviceTimerStatus")).to_contain_text("A workout alarm took priority")
        assert await web.evaluate("()=>window.timerMediaPauses")==real_pauses
        await web.clock.run_for(800)
        await web.evaluate("()=>{window.timerToneBlocked=false;window.timerMediaHangs=false;}")
        assert expected==await web.evaluate("()=>Promise.all([RWDB.get('kv','active'),RWDB.all('sessions')])")
        assert not any(path in url for url in web_requests for path in ("/api/ai","/api/voice","/api/guided-voice","/api/live-coach"))
        await normal.set_offline(False)
        before_audio=await web.evaluate("()=>({...window.timerContexts})")
        await web.evaluate("()=>location.hash='coach'")
        await web.get_by_role("button",name="Talk to Coach",exact=True).first.click()
        await expect(web.locator("#liveCoachAudio")).to_have_count(1)
        assert await web.evaluate("()=>({...window.timerContexts})")=={"created":before_audio["created"],"closed":before_audio["closed"]+1}
        await web.locator("#liveCoachClose").click()
        await expect(web.locator("#liveCoachAudio")).to_have_count(0)
        assert await web.evaluate("()=>window.timerContexts.created")==before_audio["created"]
        await web.goto(BASE + "/#connect")
        await expect(web.locator("main")).to_contain_text("Needs the native iPhone app")

        ctx = await browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
        requested = []
        async def route(r):
            requested.append(r.request.url)
            if r.request.url.startswith(BASE + "/"):
                await r.continue_()
            else:
                await r.abort()
        await ctx.route("**/*", route)
        await ctx.add_init_script("""window.RW_NATIVE={platform:'ios',guidedCoach:true,heartRateImport:true,version:'fixture'};
            window.bridge=[]; window.ReactNativeWebView={postMessage:m=>window.bridge.push(JSON.parse(m))};
            window.micCheckAlarmContexts=0;window.micCheckAlarmResumes=0;
            window.AudioContext=class{
              constructor(){window.micCheckAlarmContexts++;this.state="suspended";}
              resume(){window.micCheckAlarmResumes++;this.state="running";return Promise.resolve();}
              close(){this.state="closed";return Promise.resolve();}
            };""")
        page = await ctx.new_page()
        errors = []
        page.on("pageerror", lambda err: errors.append(str(err)))
        await page.goto(BASE + "/#help")
        region=page.get_by_role("region",name="Device voice check")
        button=region.get_by_role("button",name="Test microphone",exact=True)
        await expect(button).to_be_enabled()
        assert not await page.evaluate("()=>window.bridge.some(x=>x.type==='guidedListen')")
        await button.click()
        assert await page.evaluate("()=>[micCheckAlarmContexts,micCheckAlarmResumes]")==[0,0], "mic-only tap must not arm workout audio"
        await expect(region.locator("#deviceMicStatus")).to_contain_text("Say “Coach check” once")
        old_check=await page.evaluate("()=>window.bridge.findLast(x=>x.type==='guidedListen').id")
        await page.reload()
        await expect(button).to_be_enabled()
        assert not await page.evaluate("()=>window.bridge.some(x=>x.type==='guidedListen')")
        await button.click()
        fresh_check=await page.evaluate("()=>window.bridge.findLast(x=>x.type==='guidedListen').id")
        await page.evaluate("""id=>dispatchEvent(
            new CustomEvent('rw-guided-result',{detail:{id,text:'Coach check.'}}))""",old_check)
        await expect(region.locator("#deviceMicStatus")).to_contain_text("Say “Coach check” once",timeout=1500)
        await expect(button).to_be_disabled()
        assert old_check!=fresh_check and await page.evaluate("()=>window.bridge.filter(x=>x.type==='guidedListen').length")==1
        await page.evaluate("""id=>dispatchEvent(
            new CustomEvent('rw-guided-result',{detail:{id,text:'Coach check.'}}))""",fresh_check)
        await expect(region.locator("#deviceMicStatus")).to_contain_text("Microphone check passed")
        await expect(button).to_be_enabled()
        assert await page.evaluate("()=>window.bridge.some(x=>x.type==='guidedStop')")
        assert await page.evaluate("()=>RWDB.all('sessions')")==[]
        assert not any("/api/ai" in url or "/api/guided-voice" in url for url in requested)
        status=region.locator("#deviceMicStatus")
        await button.click()
        await expect(status).to_contain_text("not when listening starts")
        assert (await status.inner_text()).startswith("Microphone check requested.")
        await page.evaluate("""() => {
          const id=bridge.findLast(x=>x.type==='guidedListen').id;
          dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,
            notice:'Voice check-in was interrupted. Try again or type it.'}}));
        }""")
        await expect(status).to_contain_text("The iPhone interrupted dictation")
        await expect(button).to_be_enabled()

        # A supporting iPhone shell must confirm this exact start, including
        # the nonce. Neither a stale event nor arbitrary native text is shown.
        await page.evaluate("()=>RW_NATIVE.guidedCaptureReady=true")
        await button.click()
        await expect(status).to_have_text("Opening the microphone…")
        request=await page.evaluate("()=>bridge.findLast(x=>x.type==='guidedListen')")
        assert request["readyToken"] and len(request["readyToken"])==36
        await page.evaluate("""({id,readyToken})=>{
          const ready=(detail)=>dispatchEvent(new CustomEvent('rw-guided-capture-ready',{detail}));
          ready({id,token:'other-token'});
          ready({id:'stale',token:readyToken});
        }""",request)
        await expect(status).to_have_text("Opening the microphone…")
        await page.evaluate("""({id,readyToken})=>dispatchEvent(new CustomEvent(
          'rw-guided-capture-ready',{detail:{id,token:readyToken}}))""",request)
        await expect(status).to_have_text("Listening. Say “Coach check” once.")
        await page.evaluate("""({id,readyToken})=>{
          dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,notice:'PRIVATE_UNKNOWN_NOTICE'}}));
          dispatchEvent(new CustomEvent('rw-guided-capture-ready',{detail:{id,token:readyToken}}));
        }""",request)
        await expect(status).to_contain_text("this doesn’t identify the cause")
        await expect(status).not_to_contain_text("PRIVATE_UNKNOWN_NOTICE")
        await expect(button).to_be_enabled()

        # An explicit music test uses the same mixing capture route as
        # Guided, without opening a wake listener, a music player, or a workout.
        music_button=region.get_by_role("button",name="Test microphone with music",exact=True)
        await expect(music_button).to_be_enabled(timeout=4000)
        await expect(region.locator("#deviceMicMusicHelp")).to_contain_text("Start music in your usual app")
        snapshot=await page.evaluate("()=>Promise.all([RWDB.get('kv','active'),RWDB.all('sessions'),RWDB.get('kv','state')])")
        provider_before=len([url for url in requested if "/api/" in url and not url.endswith("/api/health")])
        await music_button.click()
        assert await page.evaluate("()=>[micCheckAlarmContexts,micCheckAlarmResumes]")==[0,0]
        await expect(music_button).to_be_disabled()
        await expect(button).to_be_disabled()
        music_request=await page.evaluate("()=>bridge.findLast(x=>x.type==='guidedListen')")
        assert music_request["source"]=="wake" and music_request["readyToken"]
        assert music_request["id"]!=request["id"]
        await page.evaluate("""({id,readyToken})=>dispatchEvent(new CustomEvent(
          'rw-guided-capture-ready',{detail:{id,token:readyToken}}))""",music_request)
        await expect(status).to_have_text("Listening. Say “Coach check” once.")
        await page.evaluate("""id=>dispatchEvent(new CustomEvent(
          'rw-guided-result',{detail:{id,text:'Coach check.'}}))""",music_request["id"])
        await expect(status).to_contain_text("On-device dictation heard the test phrase")
        await expect(status).to_contain_text("Only you can tell whether your music kept playing")
        assert await page.evaluate("()=>bridge.every(x=>!['appleMusic','guidedCue','coachWakePoll'].includes(x.type))")
        await expect(music_button).to_be_enabled()
        await button.click()
        assert await page.evaluate("()=>!bridge.findLast(x=>x.type==='guidedListen').source")
        await page.evaluate("""()=>{const id=bridge.findLast(x=>x.type==='guidedListen').id;
          dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text:'Coach check'}}));}""")
        await expect(status).not_to_contain_text("Only you can tell whether your music kept playing")
        assert snapshot==await page.evaluate("()=>Promise.all([RWDB.get('kv','active'),RWDB.all('sessions'),RWDB.get('kv','state')])")
        assert len([url for url in requested if "/api/" in url and not url.endswith("/api/health")])==provider_before
        practice=region.get_by_role("button",name="Practice a spoken set",exact=True)
        stop=region.get_by_role("button",name="Cancel microphone check",exact=True)
        await expect(practice).to_be_enabled()
        await practice.evaluate("button=>button.click()")
        await expect(status).not_to_contain_text("Opening the microphone")
        count=await page.evaluate("()=>bridge.filter(x=>x.type==='guidedListen').length")
        async def begin_practice():
            await practice.click()
            await expect(status).to_have_text("Opening the microphone…")
            await expect(stop).to_be_visible()
            await expect(button).to_be_disabled()
            await expect(music_button).to_be_disabled()
            current=await page.evaluate("()=>bridge.findLast(x=>x.type==='guidedListen')")
            assert current["source"]=="wake" and current["readyToken"]
            return current
        async def practice_reply(request,words):
            await page.evaluate("""([request,text])=>dispatchEvent(new CustomEvent('rw-guided-result',
              {detail:{id:request.id,text}}))""",[request,words])
        current=await begin_practice()
        assert await page.evaluate("()=>bridge.filter(x=>x.type==='guidedListen').length")==count+1
        await page.evaluate("""({id,readyToken})=>dispatchEvent(new CustomEvent('rw-guided-capture-ready',
          {detail:{id,token:readyToken}}))""",current)
        await expect(status).to_contain_text("I did eight reps at one hundred thirty-five pounds")
        await practice_reply(current,"I did eight reps at one hundred thirty-five pounds.")
        await expect(status).to_contain_text("Practice phrase understood: 8 reps at 135 pounds. Nothing was saved.")
        await expect(stop).to_be_hidden()
        confirm_practice=region.get_by_role("button",name="Practice saying confirm",exact=True)
        await expect(confirm_practice).to_be_visible()
        # A practice result does not reopen the mic. Only another tap may
        # test the separate confirmation capture; no actual save is offered.
        assert await page.evaluate("()=>bridge.filter(x=>x.type==='guidedListen').length")==count+1
        await confirm_practice.evaluate("button=>button.click()")
        assert await page.evaluate("()=>bridge.filter(x=>x.type==='guidedListen').length")==count+1
        await confirm_practice.click()
        confirmation=await page.evaluate("()=>bridge.findLast(x=>x.type==='guidedListen')")
        assert confirmation["source"]=="wake" and confirmation["id"]!=current["id"]
        await practice_reply(current,"confirm")
        await expect(status).to_have_text("Opening the microphone…")
        await page.evaluate("""({id,readyToken})=>dispatchEvent(new CustomEvent('rw-guided-capture-ready',
            {detail:{id,token:readyToken}}))""",confirmation)
        await expect(status).to_contain_text("Say “confirm” once")
        await practice_reply(confirmation,"Confirm.")
        await expect(status).to_contain_text("Both practice phrases were understood. Nothing was saved.")
        await expect(confirm_practice).to_be_hidden()
        current=await begin_practice()
        await practice_reply(current,"I did 8 reps at 135 pounds.")
        await expect(confirm_practice).to_be_visible()
        await confirm_practice.click()
        confirmation=await page.evaluate("()=>bridge.findLast(x=>x.type==='guidedListen')")
        await practice_reply(confirmation,"Confirm?")
        await expect(status).to_contain_text("No practice confirmation was detected")
        await expect(confirm_practice).to_be_hidden()
        current=await begin_practice()
        await practice_reply(current,"I did 8 reps at 135 pounds?")
        await expect(confirm_practice).to_be_hidden()
        await expect(status).to_contain_text("didn’t match the sample set")
        current=await begin_practice()
        await practice_reply(current,"A PRIVATE SAMPLE PHRASE")
        await expect(status).not_to_contain_text("PRIVATE SAMPLE PHRASE")
        await expect(status).to_contain_text("didn’t match the sample set")
        current=await begin_practice()
        await stop.click()
        await expect(status).to_have_text("Microphone check cancelled. Nothing was saved.")
        await practice_reply(current,"I did 8 reps at 135 pounds.")
        await expect(status).to_have_text("Microphone check cancelled. Nothing was saved.")
        await page.clock.install()
        current=await begin_practice()
        await practice_reply(current,"I did 8 reps at 135 pounds.")
        await expect(confirm_practice).to_be_visible()
        prior=await page.evaluate("()=>bridge.filter(x=>x.type==='guidedListen').length")
        await page.clock.run_for(45100)
        await expect(confirm_practice).to_be_hidden()
        await expect(status).to_contain_text("The practice review expired")
        assert await page.evaluate("()=>bridge.filter(x=>x.type==='guidedListen').length")==prior
        current=await begin_practice()
        await practice_reply(current,"I did 8 reps at 135 pounds.")
        await expect(confirm_practice).to_be_visible()
        await page.evaluate("""()=>{
            const descriptor=Object.getOwnPropertyDescriptor(document,"hidden");
            Object.defineProperty(document,"hidden",{value:true,configurable:true});
            document.dispatchEvent(new Event("visibilitychange"));
            if(descriptor)Object.defineProperty(document,"hidden",descriptor);else delete document.hidden;
            document.dispatchEvent(new Event("visibilitychange"));
        }""")
        await expect(confirm_practice).to_be_hidden()
        assert await page.evaluate("()=>bridge.every(x=>!['appleMusic','guidedCue','coachWakePoll'].includes(x.type))")
        assert await page.evaluate("()=>[micCheckAlarmContexts,micCheckAlarmResumes]")==[0,0]
        assert snapshot==await page.evaluate("()=>Promise.all([RWDB.get('kv','active'),RWDB.all('sessions'),RWDB.get('kv','state')])")
        assert len([url for url in requested if "/api/" in url and not url.endswith("/api/health")])==provider_before
        await page.evaluate("()=>{window.__rw.state.S.settings.coachMicMuted=true;render();}")
        await expect(music_button).to_have_count(0)
        await expect(practice).to_have_count(0)
        await expect(button).to_have_count(0)
        await page.evaluate("()=>{window.__rw.state.S.settings.coachMicMuted=false;render();}")
        await expect(music_button).to_be_enabled()

        # A disconnected bridge returns immediately rather than pretending to
        # listen or leaving the repair button disabled for fifteen seconds.
        await page.evaluate("""()=>{
          window.testSavedBridge=window.ReactNativeWebView;
          delete window.ReactNativeWebView;
        }""")
        await button.click()
        await expect(status).to_contain_text("Couldn’t reach the installed app’s microphone")
        await expect(button).to_be_enabled()
        await page.evaluate("()=>window.ReactNativeWebView=window.testSavedBridge")
        assert await page.evaluate("()=>RWDB.all('sessions')")==[]
        assert not any("/api/ai" in url or "/api/guided-voice" in url for url in requested)
        await button.click()
        await page.goto(BASE + "/#connect")
        await expect(page.locator("main")).to_contain_text("Heart-rate import available")
        await expect(page.locator("main")).to_contain_text("does not write workouts to Apple Health")
        assert await page.evaluate("()=>window.bridge.filter(x=>x.type==='guidedStop').length")>=2
        assert not errors, errors
        await rearm_existing_rest(browser)
        await interrupted_device_tone(browser)
        await bounded_wake_observation(browser)
        await browser.close()
    print("PASS Chromium: native microphone fixture isolated from workout/AI, browser capability labels, local timers and stale alarm cancellation")


asyncio.run(main())
