"""Live audio is mocked; a real local save works without sending the feedback to AI."""
import asyncio
import io
import json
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
CHROMIUM = os.environ.get("REPWRIGHT_CHROMIUM")

async def direct_coach_entry_focus(browser):
    """A keyboard user enters and leaves the local Coach dialog without losing their place."""
    ctx=await browser.new_context(viewport={"width":390,"height":844},is_mobile=True,service_workers="block")
    posts=[]
    async def local(route):
        url=route.request.url
        if not url.startswith(BASE+"/") or route.request.method!="GET":
            posts.append((route.request.method,url))
            return await route.abort()
        if url.endswith("/api/health"):
            return await route.fulfill(json={"ok":True,"ai":False,"passcode":False})
        await route.continue_()
    await ctx.route("**/*",local)
    # A boot-time health response remounts Today. Observe the app event
    # from before navigation, then test the keyboard on the settled view.
    await ctx.add_init_script("""window.addEventListener('rw-coach-readiness',
      ()=>{window.fixtureCoachReady=true},{once:true})""")
    page=await ctx.new_page()
    await page.goto(BASE+"/#today")
    await page.wait_for_function("()=>window.fixtureCoachReady===true")
    opener=page.get_by_role("button",name="Talk to Coach",exact=True)
    panel=page.get_by_role("dialog",name="Talk to Coach",exact=True)
    async def open_panel():
        await opener.focus()
        await expect(opener).to_be_focused()
        await page.keyboard.press("Enter")
        await expect(panel).to_be_visible()
        await expect(panel.get_by_role("heading",name="Talk to Coach",exact=True)).to_be_focused()
    await open_panel()
    await panel.get_by_role("button",name="Close",exact=True).click()
    await expect(panel).to_have_count(0)
    await expect(opener).to_be_focused()
    await open_panel()
    await page.keyboard.press("Escape")
    await expect(panel).to_have_count(0)
    await expect(opener).to_be_focused()
    # A navigation is different from dismissing the modal on the same screen.
    await open_panel()
    await panel.get_by_role("link",name="Coach settings",exact=True).click()
    await expect(page).to_have_url(BASE+"/#settings/coach")
    await expect(panel).to_have_count(0)
    assert await opener.count()==0 and not posts,posts
    await ctx.close()


async def selected_reply_voice_outage(browser):
    """A failed selected-voice request must not bypass the phone fallback preference."""
    for allow,installed in ((False,True),(True,True),(True,False)):
        ctx=await browser.new_context(viewport={"width":390,"height":844},is_mobile=True,service_workers="block")
        chat_calls, voice_calls=[], []
        blocked=[]
        async def mock(route):
            url=route.request.url.split("?")[0]
            if not url.startswith(BASE+"/"):
                blocked.append(("egress",url))
                return await route.abort()
            if url.endswith("/api/health"):
                return await route.fulfill(json={"ok":True,"ai":True,"provider":"openai","passcode":False})
            if url.endswith("/api/ai"):
                chat_calls.append(route.request.post_data_json)
                return await route.fulfill(json={"text":"Fixture advice stays readable."})
            if url.endswith("/api/guided-voice"):
                voice_calls.append(route.request.post_data_json)
                return await route.fulfill(status=503,json={"error":"Fixture voice outage"})
            if route.request.method!="GET":
                blocked.append((route.request.method,url))
                return await route.abort()
            await route.continue_()
        await ctx.route("**/*",mock)
        await ctx.add_init_script("""window.RW_NATIVE={guidedCoach:true,platform:'ios'};
          window.fixtureTurns=[];window.fixtureFallback=[];
          window.ReactNativeWebView={postMessage:raw=>fixtureTurns.push(JSON.parse(raw))};
          window.SpeechSynthesisUtterance=class{constructor(text){this.text=text}};
          Object.defineProperty(window,'speechSynthesis',{value:{
            getVoices(){return [{name:'Remote fixture',lang:'en-US',localService:false},
              ...(window.fixtureInstalled===false?[]:[{name:'Installed fixture',lang:'en-US',localService:true}])]},
            cancel(){},speak(u){fixtureFallback.push([u.text,u.voice?.name]);queueMicrotask(()=>u.onend?.());}
          }});""")
        page=await ctx.new_page()
        errors=[]
        page.on("pageerror",lambda e:errors.append(str(e)))
        await page.goto(BASE+"/#today")
        await page.wait_for_function("()=>!!window.__rw?.state.S")
        await page.evaluate("""async()=>{
          const s=window.__rw.state.S;s.voiceEngine='cedar';
          Object.assign(s.settings,{coachAutoApply:false,aiConsent:true,aiConsentProvider:'openai',liveVoiceConsent:false,
              guideAutoStart:false,deviceRoutineReadback:false});
          await RWDB.put('kv','state',s);
        }""")
        await page.goto(BASE+"/#settings/coach")
        await page.reload()
        fallback=page.get_by_label("Use my phone’s voice if the AI voice is unavailable",exact=True)
        await fallback.set_checked(allow)
        await page.wait_for_function("""async allow=>((await RWDB.get('kv','state')).settings.deviceVoiceFallback !== false) === allow""",arg=allow)
        await page.goto(BASE+"/#today")
        await page.evaluate("value=>window.fixtureInstalled=value",installed)
        await page.get_by_role("button",name="Talk to Coach",exact=True).click()
        panel=page.get_by_role("dialog",name="Talk to Coach",exact=True)
        tap=panel.get_by_role("button",name="Tap to speak",exact=True)
        await tap.click()
        await page.evaluate("""()=>{const id=fixtureTurns.findLast(e=>e.type==='guidedListen').id;
          dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text:'How can I improve my foot placement?'}}));
        }""")
        await expect(panel.locator("#liveCoachStatus")).to_have_text("Fixture advice stays readable.")
        await expect(tap).to_be_enabled()
        assert len(chat_calls)==len(voice_calls)==1 and voice_calls[0]["voice"]=="cedar",(chat_calls,voice_calls)
        actual=await page.evaluate("()=>fixtureFallback")
        assert actual==([["Fixture advice stays readable.","Installed fixture"]] if allow and installed else []),actual
        assert await page.evaluate("()=>fixtureTurns.filter(m=>m.type==='guidedListen').length")==1
        assert not blocked and not errors,(blocked,errors)
        await ctx.close()


async def delayed_health_enables_explicit_start(browser):
    """A health response updates an open Live dialog without starting a call."""
    ctx=await browser.new_context(viewport={"width":390,"height":844},is_mobile=True,service_workers="block")
    hold_health=False
    health_requested=asyncio.Event()
    health_release=asyncio.Event()
    handshakes=[]; unexpected=[]
    async def route(r):
        url=r.request.url.split("?",1)[0]
        if not url.startswith(BASE+"/"):
            return await r.abort()
        if url.endswith("/api/health"):
            if hold_health:
                health_requested.set()
                await health_release.wait()
            return await r.fulfill(json={"ok":True,"ai":True,"provider":"openai","passcode":False})
        if url.endswith("/api/live-coach"):
            handshakes.append(r.request.post_data_json["sdp"])
            return await r.fulfill(body="mock-answer")
        if r.request.method!="GET":
            unexpected.append(url)
            return await r.abort()
        await r.continue_()
    await ctx.route("**/*",route)
    await ctx.add_init_script("""window.delayedHealthMic=0;
      const track={enabled:true,stop(){}};
      Object.defineProperty(navigator.mediaDevices,'getUserMedia',{value:async()=>{
        delayedHealthMic++;return {getTracks:()=>[track],getAudioTracks:()=>[track]};
      }});
      window.RTCPeerConnection=class{
        addTrack(){}
        createDataChannel(){return this.events={send(){},close(){}};}
        createOffer(){return {sdp:'delayed-health-offer'};}
        setLocalDescription(offer){this.localDescription=offer;}
        setRemoteDescription(){this.events.onopen();}
        close(){}
      };""")
    page=await ctx.new_page()
    page.set_default_timeout(5000)
    errors=[]
    page.on("pageerror",lambda e:errors.append(str(e)))
    await page.goto(BASE+"/#coach")
    opener=page.get_by_role("button",name="Talk to Coach",exact=True).first
    await expect(opener).to_be_visible()
    await page.evaluate("""async()=>{
      const state=window.__rw.state.S;
      Object.assign(state.settings,{aiConsent:true,aiConsentProvider:'openai',liveVoiceConsent:true,coachMicMuted:false});
      await RWDB.put('kv','state',state);
    }""")
    hold_health=True
    try:
        await page.reload()
        await asyncio.wait_for(health_requested.wait(),timeout=5)
        await opener.click()
        panel=page.get_by_role("dialog",name="Talk to Coach",exact=True)
        status=panel.locator("#liveCoachStatus")
        start=panel.get_by_role("button",name="Start live voice",exact=True)
        field=panel.get_by_role("textbox",name="Command or question",exact=True)
        await expect(status).to_contain_text("checking",ignore_case=True)
        await expect(start).to_be_disabled()
        await expect(field).to_be_enabled()
        await field.fill("Keep my unfinished typed question")
        await panel.evaluate("el=>{window.originalDelayedHealthDialog=el;}")
        assert not handshakes and not unexpected and await page.evaluate("()=>delayedHealthMic") == 0
        async with page.expect_response(lambda response:response.url.endswith("/api/health") and response.ok):
            health_release.set()
        await expect(start).to_be_enabled()
        await expect(field).to_have_value("Keep my unfinished typed question")
        assert await panel.evaluate("el=>el===window.originalDelayedHealthDialog")
        await start.evaluate("el=>el.click()")  # An untrusted event must not bill or open the mic.
        assert not handshakes and not unexpected and await page.evaluate("()=>delayedHealthMic") == 0
        await start.click()
        await expect(status).to_contain_text("Connected")
        assert handshakes==["delayed-health-offer"] and await page.evaluate("()=>delayedHealthMic") == 1,(handshakes,await page.evaluate("()=>delayedHealthMic"))
        assert not unexpected and not errors,(unexpected,errors)
    finally:
        health_release.set()
        await ctx.close()


async def live_emergency_pause(browser,mode):
    """A successful local health response can revoke only the active call."""
    ctx=await browser.new_context(viewport={"width":390,"height":844},is_mobile=True,service_workers="block")
    calls=[]; health=[]; errors=[]; unexpected=[]
    policy={"paused":False,"hold":False,"failed":False,"malformed":False}
    requested=asyncio.Event(); attempted=asyncio.Event(); released=asyncio.Event()
    async def route(r):
        url=r.request.url.split("?",1)[0]
        if not url.startswith(BASE+"/"): return await r.abort()
        if url.endswith("/api/health"):
            health.append(r.request.method)
            snapshot=policy.copy()
            if snapshot["paused"]: attempted.set()
            if snapshot["hold"]:
                requested.set()
                await released.wait()
            try:
                return await r.fulfill(status=503 if snapshot["failed"] else 200,
                    json={"ok":not snapshot["failed"],"ai":not snapshot["paused"],"aiPaused":"true" if snapshot["malformed"] else snapshot["paused"],"provider":"openai","passcode":False})
            except Exception:
                if not snapshot["hold"]: raise
                return
        if url.endswith("/api/live-coach"):
            calls.append(r.request.post_data_json)
            return await r.fulfill(body="local mock SDP")
        if r.request.method!="GET":
            unexpected.append(url)
            return await r.abort()
        return await r.continue_()
    await ctx.route("**/*",route)
    await ctx.add_init_script("""window.fixturePeers=[];window.fixtureTracks=[];window.fixtureMusic=[];
      const AudioBase=window.Audio;
      window.Audio=function(...args){const player=new AudioBase(...args);fixtureMusic.push(player);return player;};
      Object.defineProperty(navigator.mediaDevices,'getUserMedia',{value:async()=>{
        const t={enabled:true,stops:0, stop(){this.stops++;}};
        fixtureTracks.push(t);
        if(window.holdFixtureMic)await new Promise(resolve=>{window.giveFixtureMic=resolve;});
        return {getTracks:()=>[t],getAudioTracks:()=>[t]};}});
      window.RTCPeerConnection=class{
        constructor(){this.closed=0;fixturePeers.push(this);}
        addTrack(){}
        createDataChannel(){return this.events={closed:0,send(){},close(){this.closed++;}};}
        async createOffer(){return {sdp:'emergency mock offer'};}
        async setLocalDescription(offer){this.localDescription=offer;}
        async setRemoteDescription(){this.events.onopen();}
        close(){this.closed++;}
        emit(type){this.events.onmessage({data:JSON.stringify({type})});}
      };""")
    page=await ctx.new_page()
    page.set_default_timeout(6000)
    page.on("pageerror",lambda error:errors.append(str(error)))
    await page.clock.install()
    await page.goto(BASE+"/#train")
    await page.wait_for_function("()=>!!window.__rw?.state.S")
    await page.evaluate("""async()=>{
      const s=window.__rw.state.S,now=Date.now();
      Object.assign(s.settings,{coachAutoApply:false,aiConsent:true,aiConsentProvider:'openai',liveVoiceConsent:false,
        guideSpoken:false,guideEffort:false,guideAutoStart:false,coachMicMuted:false,automaticWorkoutReviews:false});
      await RWDB.put('kv','state',s);
      await RWDB.put('kv','active',{id:'budget-workout',name:'Keep the workout',start:now-60000,restEnd:0,swaps:[],
        exercises:[{uid:'bench',exId:'barbell-bench-press',kind:'strength',name:'Barbell bench press',target:{sets:2,reps:'8',rest:90},
          sets:[{id:'one',t:'n',done:true,at:now-1000,r:'8',w:'135',u:'lb'},{id:'two',t:'n',done:false,r:'',w:'',u:'lb'}]}]});
    }""")
    await page.reload()
    peer_mode=mode.startswith("peer-")
    if mode in ("peer-music","peer-unverified","music-route","music-route-finished","music-route-paused","music-route-paused"):
        await page.get_by_role("button",name="Workout music",exact=True).first.click()
        music=page.get_by_role("dialog",name="Workout music",exact=True)
        clip=io.BytesIO()
        with wave.open(clip,"wb") as fp:
            fp.setnchannels(1);fp.setsampwidth(2);fp.setframerate(8000)
            fp.writeframes(b"\x00\x00"*8000*12)
        await music.locator("#rwAudioFile").set_input_files({"name":"Peer mute track.wav","mimeType":"audio/wav","buffer":clip.getvalue()})
        await music.get_by_role("button",name="Play",exact=True).click()
        await expect(music.get_by_role("status")).to_have_text("Playing: Peer mute track.wav")
        if mode=="music-route-paused":
            await music.get_by_role("button",name="Pause",exact=True).click()
        await music.get_by_role("button",name="Done",exact=True).click()
        await page.evaluate("""()=>{const a=window.ownedMusic=fixtureMusic.find(a=>a.src.startsWith('blob:'));
          window.ownedMusicSrc=a.src; a.currentTime=3;window.ownedMusicPlays=0;
          const play=a.play.bind(a);a.play=(...args)=>{ownedMusicPlays++;return play(...args);};}""")
        await page.wait_for_function("()=>ownedMusic.currentTime>=3")
    if mode=="peer-connecting":
        await page.evaluate("()=>window.holdFixtureMic=true")
    if mode=="peer-connected":
        await page.evaluate("""()=>{window.RW_NATIVE={guidedCoach:true,platform:'ios'};
          window.peerNativeCommands=[];window.ReactNativeWebView={postMessage:raw=>peerNativeCommands.push(JSON.parse(raw))};}""")
    opener=page.get_by_role("button",name="Talk to Coach",exact=True).first
    await opener.click()
    panel=page.get_by_role("dialog",name="Talk to Coach",exact=True)
    start=panel.get_by_role("button",name="Start live voice",exact=True)
    status=panel.locator("#liveCoachStatus")
    field=panel.get_by_role("textbox",name="Command or question",exact=True)
    await field.fill("Keep my unsent workout question")
    if mode=="peer-unverified":
        await page.evaluate("""()=>{const get=RWDB.get;RWDB.get=(store,key)=>store==='kv'&&key==='state'?
          Promise.reject(new Error('fixture unavailable consent settings')):get(store,key); }""")
    await start.click()
    if mode!="peer-unverified":
        await page.wait_for_function("async()=> (await RWDB.get('kv','state')).settings.liveVoiceConsent===true")
    if mode=="peer-unverified":
        await expect(status).to_contain_text("couldn’t verify access to its microphone")
        await expect(start).to_be_disabled()
        await expect(field).to_have_value("Keep my unsent workout question")
        assert await page.evaluate("()=>!ownedMusic.paused&&ownedMusicPlays===0&&fixtureTracks.length===0&&fixturePeers.length===0")
        assert not calls and not unexpected and not errors,(calls,unexpected,errors)
        await ctx.close()
        print("PASS Live peer mute:",mode)
        return
    if mode=="peer-connecting":
        await expect(status).to_contain_text("Waiting for microphone access")
        await page.wait_for_function("()=>typeof window.giveFixtureMic==='function'")
    else:
        await expect(status).to_contain_text("Connected")
    before=await page.evaluate("()=>RWDB.get('kv','active')")
    health_start=len(health)
    try:
        if mode in ("music-route","music-route-finished","music-route-paused"):
            held=await page.evaluate("()=>ownedMusic.currentTime")
            assert await page.evaluate("()=>ownedMusic.paused&&ownedMusicPlays===0")
            await page.evaluate("()=>{location.hash='today';}")
            await expect(panel).to_have_count(0)
            await page.wait_for_function("()=>fixtureTracks[0].stops===1&&fixturePeers[0].closed===1")
            assert await page.evaluate("at=>ownedMusic.paused&&ownedMusicPlays===0&&ownedMusic.currentTime===at",held)
            await page.evaluate("()=>{location.hash='train';}")
            resume=page.get_by_role("button",name="Resume workout music",exact=True)
            if mode=="music-route-paused":
                await expect(resume).to_have_count(0)
                assert await page.evaluate("()=>ownedMusic.paused&&ownedMusicPlays===0")
                assert await page.evaluate("()=>RWDB.get('kv','active')")==before
                assert len(calls)==1 and not unexpected and not errors,(calls,unexpected,errors)
                print("PASS deliberately paused file stays paused when leaving Live Coach")
                return
            await expect(resume).to_be_visible()
            assert await page.evaluate("()=>RWDB.get('kv','active')")==before
            if mode=="music-route-finished":
                await _finish_tap(page, page.get_by_role("button",name="Finish",exact=True).first)
                await expect(page.get_by_role("dialog")).to_contain_text("Workout complete")
                assert not await page.evaluate("()=>RWDB.get('kv','active')")
                await page.get_by_role("dialog").get_by_role("button",name="Done",exact=True).click()
                await page.evaluate("()=>{location.hash='today';}")
                await page.get_by_role("button",name="Start blank workout",exact=True).click()
                await page.wait_for_function("async id=>{const w=await RWDB.get('kv','active');return !!w?.id&&w.id!==id}",arg=before["id"])
                await expect(resume).to_have_count(0)
                assert await page.evaluate("()=>ownedMusic.paused&&ownedMusicPlays===0")
            else:
                await resume.click()
                await page.wait_for_function("()=>!ownedMusic.paused&&ownedMusic.src===ownedMusicSrc&&ownedMusicPlays===1")
                assert 0<=await page.evaluate("()=>ownedMusic.currentTime")-held<1
                await expect(resume).to_have_count(0)
            assert len(calls)==1 and not unexpected and not errors,(calls,unexpected,errors)
            print("PASS file playback when leaving Live Coach:",mode)
            return
        if mode.startswith("consent-"):
            settings_page=await ctx.new_page()
            await settings_page.goto(BASE+"/#settings/all")
            consent=settings_page.get_by_label("Allow AI features to send the needed data to OpenAI",exact=True)
            await expect(consent).to_be_checked()
            memory_only=mode=="consent-live-grant"
            if memory_only:
                # OpenAI remains allowed here. Only the durable Live setting changed.
                await settings_page.evaluate("""async()=>{const state=await RWDB.get('kv','state');
                  state.settings.liveVoiceConsent=false;await RWDB.put('kv','state',state);}""")
            else:
                await consent.uncheck()
            await settings_page.wait_for_function("""async memoryOnly=>{const s=(await RWDB.get('kv','state')).settings;
              return !s.coachMicMuted&&s.liveVoiceConsent===false&&s.aiConsent===memoryOnly&&
                s.aiConsentProvider===(memoryOnly?'openai':null);}""",arg=memory_only)
            assert not await page.evaluate("()=>document.hidden")
            await expect(status).to_contain_text("Live voice permission was removed" if memory_only else "OpenAI was turned off")
            await expect(start).to_be_disabled()
            await expect(field).to_have_value("Keep my unsent workout question")
            assert await page.evaluate("()=>fixturePeers.map(p=>[p.closed,p.events.closed])")==[[1,1]]
            assert await page.evaluate("()=>fixtureTracks.map(t=>t.stops)")==[1]
            await page.evaluate("()=>fixturePeers[0].emit('output_audio_buffer.started')")
            await field.fill("Convert 135 lb to kg")
            await panel.get_by_role("button",name="Send",exact=True).click()
            await expect(status).to_contain_text("135 lb is about 61.235 kg.")
            if mode=="consent-active":
                await field.fill("Tell me a joke about blue elephants.")
                await panel.get_by_role("button",name="Send",exact=True).click()
                await expect(status).to_contain_text("AI permission")
                await consent.check()
                await settings_page.wait_for_function("async()=> (await RWDB.get('kv','state')).settings.aiConsent===true")
                await page.evaluate("()=>dispatchEvent(new Event('online'))")
                await expect(start).to_be_disabled()
            else:
                await panel.get_by_role("button",name="Close",exact=True).click()
                # A stale originating screen still claims both former grants.
                await page.evaluate("""()=>Object.assign(window.__rw.state.S.settings,
                  {aiConsent:true,aiConsentProvider:'openai',liveVoiceConsent:true,coachMicMuted:false})""")
                await opener.click()
                await expect(status).to_contain_text("Live voice permission isn’t saved" if memory_only else "OpenAI is off")
                await expect(start).to_be_disabled()
                assert len(calls)==1 and await page.evaluate("()=>fixtureTracks.map(t=>t.stops)")==[1]
                assert await page.evaluate("async()=> (await RWDB.get('kv','state')).settings.liveVoiceConsent===false")
                if memory_only:
                    # An explicit fresh Start, unlike auto-start, can grant
                    # only Live consent while OpenAI is still allowed.
                    await panel.get_by_role("button",name="Close",exact=True).click()
                    await page.evaluate("()=>window.__rw.state.S.settings.liveVoiceConsent=false")
                    await opener.click()
                    await start.click()
                    await expect(status).to_contain_text("Connected")
                    assert await page.evaluate("""async()=>{const s=(await RWDB.get('kv','state')).settings;
                      return s.liveVoiceConsent===true&&s.aiConsent===true&&s.aiConsentProvider==='openai'&&!s.coachMicMuted;}""")
            assert len(calls)==(2 if memory_only else 1)
            assert await page.evaluate("()=>RWDB.get('kv','active')")==before
            assert not unexpected and not errors,(unexpected,errors)
            print("PASS Live saved AI/Live permission:",mode)
            return
        if peer_mode:
            if mode!="peer-connecting":
                await panel.get_by_role("button",name="Mute mic",exact=True).click()
                assert await page.evaluate("()=>!fixtureTracks[0].enabled&&!fixtureTracks[0].stops&&!fixturePeers[0].closed")
                assert not await page.evaluate("async()=> (await RWDB.get('kv','state')).settings.coachMicMuted")
                await panel.get_by_role("button",name="Unmute mic",exact=True).click()
                assert await page.evaluate("()=>fixtureTracks[0].enabled")
            settings_page=await ctx.new_page()
            await settings_page.goto(BASE+"/#settings/all")
            switch=settings_page.get_by_label("Mute Coach microphone",exact=True)
            await expect(switch).to_be_visible()
            await settings_page.evaluate("()=>RWDB.put('kv','fixture-unrelated','no privacy setting changed')")
            await page.clock.run_for(200)
            assert await page.evaluate("()=>fixtureTracks[0].stops===0")
            if mode=="peer-music":
                held=await page.evaluate("()=>ownedMusic.currentTime")
                assert await page.evaluate("()=>ownedMusic.paused&&ownedMusicPlays===0")
            await switch.check()
            await settings_page.wait_for_function("async()=> (await RWDB.get('kv','state'))?.settings.coachMicMuted===true")
            assert not await page.evaluate("()=>document.hidden")
            await expect(status).to_contain_text("Coach’s microphone was muted in another window")
            await expect(start).to_be_disabled()
            if mode=="peer-connected":
                await expect(panel.get_by_role("button",name="Tap to speak",exact=True)).not_to_be_visible()
                assert not await page.evaluate("()=>peerNativeCommands.some(m=>m.type==='guidedStop'||m.type==='guidedListen')")
            await expect(field).to_be_enabled()
            await expect(field).to_have_value("Keep my unsent workout question")
            if mode=="peer-connecting":
                await page.evaluate("()=>giveFixtureMic()")
                await page.wait_for_function("()=>fixtureTracks[0].stops===1")
                assert await page.evaluate("()=>fixturePeers.length===0")
            else:
                assert await page.evaluate("()=>fixturePeers.map(p=>[p.closed,p.events.closed])")==[[1,1]]
                assert await page.evaluate("()=>fixtureTracks.map(t=>t.stops)")==[1]
                await page.evaluate("()=>fixturePeers[0].emit('output_audio_buffer.started')")
            if mode=="peer-reopen":
                await panel.get_by_role("button",name="Close",exact=True).click()
                # Exercise a stale originating tab rather than relying on a
                # redraw to import the second tab’s newer settings in time.
                await page.evaluate("""()=>{const st=window.__rw.state.S.settings;
                  st.coachMicMuted=false;st.liveVoiceConsent=false;}""")
                await opener.click()
                await expect(start).to_be_enabled()
                await start.click()
                await expect(status).to_contain_text("Coach’s microphone is muted.")
                await expect(start).to_be_disabled()
                assert await page.evaluate("async()=> (await RWDB.get('kv','state')).settings.coachMicMuted===true")
                assert len(calls)==1 and await page.evaluate("()=>fixtureTracks.map(t=>t.stops)")==[1]
                assert await page.evaluate("()=>RWDB.get('kv','active')")==before
                assert not unexpected and not errors,(unexpected,errors)
                print("PASS Live peer mute:",mode)
                return
            await switch.uncheck()
            await settings_page.wait_for_function("async()=> (await RWDB.get('kv','state'))?.settings.coachMicMuted===false")
            await page.evaluate("()=>dispatchEvent(new Event('online'))")
            await start.evaluate("el=>el.click()")
            await page.clock.run_for(350)
            await expect(start).to_be_disabled()
            await expect(status).to_contain_text("Coach’s microphone was muted in another window")
            assert len(calls)==(0 if mode=="peer-connecting" else 1)
            assert await page.evaluate("()=>fixtureTracks.map(t=>t.stops)") == [1]
            assert await page.evaluate("()=>RWDB.get('kv','active')")==before
            if mode=="peer-music":
                assert await page.evaluate("at=>ownedMusic.src===ownedMusicSrc&&ownedMusic.paused&&ownedMusic.currentTime===at&&ownedMusicPlays===0",held)
                await panel.get_by_role("button",name="Close",exact=True).click()
                resume=page.get_by_role("button",name="Resume workout music",exact=True).first
                await expect(resume).to_be_visible()
                await resume.click()
                await page.wait_for_function("()=>!ownedMusic.paused&&ownedMusic.src===ownedMusicSrc&&ownedMusicPlays===1")
                assert await page.evaluate("()=>ownedMusic.currentTime")>=held
            assert not unexpected and not errors,(unexpected,errors)
            print("PASS Live peer mute:",mode)
            return
        if mode=="observed":
            policy.update(paused=True)
            await page.evaluate("()=>dispatchEvent(new Event('online'))")
        else:
            policy.update(paused=True,hold=mode in ("stale","coalesced","route"),failed=mode=="failed",malformed=mode=="malformed")
            await page.clock.fast_forward(35000)
            await page.evaluate("()=>fixturePeers[0].emit('output_audio_buffer.started')")
            if mode in ("failed","malformed"):
                async with page.expect_response(lambda response:response.url.endswith("/api/health")):
                    await page.clock.fast_forward(26000)
                await page.clock.run_for(200)
            else:
                await page.clock.fast_forward(26000)
            await asyncio.wait_for(attempted.wait(),timeout=5)
            if mode in ("stale","coalesced","route"):
                await asyncio.wait_for(requested.wait(),timeout=5)
                if mode=="coalesced":
                    await page.evaluate("()=>dispatchEvent(new Event('online'))")
                    await page.clock.run_for(200)
                    assert len(health)==health_start+1
                elif mode=="route":
                    await page.evaluate("()=>{location.hash='today';}")
                    await expect(panel).to_have_count(0)
                    policy.update(paused=False,hold=False)
                    released.set()
                    await page.clock.fast_forward(121000)
                    assert await page.evaluate("()=>fixturePeers.map(p=>[p.closed,p.events.closed])")==[[1,1]]
                    assert await page.evaluate("()=>fixtureTracks.map(t=>t.stops)")==[1]
                    assert len(calls)==1 and len(health)==health_start+1
                    assert await page.evaluate("()=>RWDB.get('kv','active')")==before
                    assert not unexpected and not errors,(unexpected,errors)
                    print("PASS Live emergency pause:",mode)
                    return
                else:
                    await panel.locator("#liveCoachEnd").click()
                    policy.update(paused=False,hold=False)
                    released.set()
                    await page.clock.run_for(200)
                    await start.click()
                    await expect(status).to_contain_text("Connected")
                    assert await page.evaluate("()=>fixturePeers.map(p=>p.closed)")==[1,0]
                    assert await page.evaluate("()=>fixtureTracks.map(t=>t.stops)")==[1,0]
                    assert len(calls)==2 and len(health)==health_start+1
                    assert await page.evaluate("()=>RWDB.get('kv','active')")==before
                    assert not unexpected and not errors,(unexpected,errors)
                    print("PASS Live emergency pause:",mode)
                    return
                released.set()
            if mode in ("failed","malformed"):
                await page.wait_for_function("()=>fixturePeers.length===1")
                assert len(health)==health_start+1
                assert await page.evaluate("()=>fixturePeers[0].closed===0 && fixtureTracks[0].stops===0")
                assert await page.evaluate("()=>RWDB.get('kv','active')")==before
                assert not unexpected and not errors,(unexpected,errors)
                print("PASS Live emergency pause:",mode)
                return
        await expect(status).to_contain_text("Live voice was paused")
        await expect(start).to_be_disabled()
        await expect(field).to_be_enabled()
        await expect(field).to_have_value("Keep my unsent workout question")
        assert await page.evaluate("()=>fixturePeers.map(p=>[p.closed,p.events.closed])")==[[1,1]]
        assert await page.evaluate("()=>fixtureTracks.map(t=>t.stops)")==[1]
        await page.evaluate("()=>fixturePeers[0].emit('output_audio_buffer.started')")
        await page.clock.fast_forward(121000)
        await expect(status).to_contain_text("Live voice was paused")
        assert len(calls)==1 and len(health)==health_start+1
        assert await page.evaluate("()=>RWDB.get('kv','active')")==before
        assert not unexpected and not errors,(unexpected,errors)
    finally:
        released.set()
        await ctx.close()
    print("PASS Live emergency pause:",mode)


async def typed_timed_hold_in_talk(browser,*,stale=False,spoken=False):
    context=await browser.new_context(service_workers="block")
    calls=[]
    async def local(r):
        if not r.request.url.startswith(BASE+"/") or r.request.method!="GET":
            calls.append(r.request.url)
            return await r.abort()
        if r.request.url.endswith("/api/health"):
            return await r.fulfill(json={"ok":True,"ai":False,"passcode":False})
        await r.continue_()
    await context.route("**/*",local)
    if spoken:
        await context.add_init_script("""window.RW_NATIVE={guidedCoach:true,platform:'ios'};
          window.timedBridge=[];
          window.ReactNativeWebView={postMessage:raw=>timedBridge.push(JSON.parse(raw))};""")
    page=await context.new_page()
    await page.goto(BASE+"/#train")
    await page.wait_for_function("()=>!!window.__rw?.state.S")
    await page.evaluate("""async()=>{
      const now=Date.now(), s=window.__rw.state.S;
      Object.assign(s.settings,{coachAutoApply:false,aiConsent:false,guideEffort:false,guideSpoken:false,guideAutoStart:false});
      await RWDB.put('kv','state',s);
      await RWDB.put('kv','active',{id:'talk-hold',start:now-3000,name:'Exact timed hold',swaps:[],
        exercises:[{uid:'hold',exId:'front-plank',name:'Front plank',kind:'time',
          target:{sets:1,reps:'30 sec',rest:0},sets:[{id:'work',t:'n',done:false}]}]});
    }""")
    await page.reload()
    await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
    await page.get_by_role("button",name="Start guided workout",exact=True).click()
    await page.get_by_role("button",name="Talk to Coach",exact=True).first.click()
    panel=page.get_by_role("dialog",name="Talk to Coach")
    field=panel.get_by_role("textbox",name="Command or question")
    confirm=panel.get_by_role("button",name="Confirm set",exact=True)
    status=panel.locator("#liveCoachStatus")
    read=lambda:page.evaluate("()=>RWDB.get('kv','active')")
    before=await read()
    await field.fill("Second set done: 45 seconds")
    await field.press("Enter")
    await expect(status).to_contain_text("doesn’t match the next unfinished timed set")
    await expect(confirm).to_be_hidden()
    assert await read()==before
    if spoken:
        tap=panel.get_by_role("button",name="Tap to speak",exact=True)
        await tap.evaluate("b=>b.click()")
        assert await page.evaluate("()=>!timedBridge.some(m=>m.type==='guidedListen')")
        await tap.click()
        await page.evaluate("""()=>dispatchEvent(new CustomEvent('rw-guided-result',{detail:{
          id:timedBridge.findLast(m=>m.type==='guidedListen').id,text:'First set done: 45.5 seconds'}}))""")
        await expect(status).to_contain_text("actual whole seconds")
        await expect(confirm).to_be_hidden()
        assert await read()==before
        assert await page.evaluate("()=>timedBridge.filter(m=>m.type==='guidedListen').length===1")
        await tap.click()
        await page.evaluate("""()=>{
          const op=timedBridge.findLast(m=>m.type==='guidedListen');
          const reply=(id,text)=>dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text}}));
          reply('not-the-current-id','First set done: 31 seconds');
          reply(op.id,'First set done: 45 seconds');
          reply(op.id,'First set done: 77 seconds');
        }""")
    else:
        await field.fill("First set done: 45 seconds")
        await field.press("Enter")
    await expect(panel.locator("#liveCoachSetSummary")).to_contain_text("Front plank, set 1: 45 seconds")
    await expect(confirm).to_be_visible()
    await confirm.evaluate("button=>button.click()")
    await field.fill("yes")
    await field.press("Enter")
    await expect(status).to_contain_text("Nothing was logged")
    assert await read()==before
    if stale:
        changed=await page.evaluate("""async()=>{
          const active=await RWDB.get('kv','active');
          active.workoutNote='Changed after preview';
          await RWDB.put('kv','active',active);
          return active;
        }""")
        await confirm.click()
        await expect(status).to_contain_text("timed set changed")
        assert await read()==changed and not calls,calls
        await context.close()
        return
    await confirm.click()
    await expect(status).to_contain_text("Saved Front plank, set 1: 45 seconds")
    saved=await read()
    row=saved["exercises"][0]["sets"][0]
    assert row["done"] and row["sec"]=="45" and not row.get("r")
    assert saved["exercises"][0]["target"]==before["exercises"][0]["target"] and not calls,calls
    if spoken:
        assert await page.evaluate("()=>timedBridge.filter(m=>m.type==='guidedListen').length===2")
    await context.close()


async def numbered_pair_in_talk(browser,*,stale=False):
    context=await browser.new_context(service_workers="block")
    calls=[]
    async def local(r):
        if not r.request.url.startswith(BASE+"/") or r.request.method!="GET":
            calls.append(r.request.url)
            return await r.abort()
        if r.request.url.endswith("/api/health"):
            return await r.fulfill(json={"ok":True,"ai":False,"passcode":False})
        await r.continue_()
    await context.route("**/*",local)
    page=await context.new_page()
    await page.clock.install()
    await page.goto(BASE+"/#train")
    await page.wait_for_function("()=>!!window.__rw?.state.S")
    await page.evaluate("""async()=>{
      const now=Date.now(), s=window.__rw.state.S;
      Object.assign(s.settings,{coachAutoApply:false,aiConsent:false,guideEffort:false,guideSpoken:false,guideAutoStart:false});
      await RWDB.put('kv','state',s);
      await RWDB.put('kv','active',{id:'talk-sides',start:now-3000,name:'Exact numbered sides',swaps:[],
        exercises:[{uid:'sides',exId:'one-arm-dumbbell-row',name:'One-arm dumbbell row',kind:'strength',sides:true,loadBasis:null,
          target:{sets:1,reps:'8',rest:40},sets:[{id:'left',t:'n',side:'L',done:false},{id:'right',t:'n',side:'R',done:false}]}]});
    }""")
    await page.reload()
    await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
    await page.get_by_role("button",name="Start guided workout",exact=True).click()
    await page.get_by_role("button",name="Talk to Coach",exact=True).first.click()
    panel=page.get_by_role("dialog",name="Talk to Coach")
    field=panel.get_by_role("textbox",name="Command or question")
    confirm=panel.get_by_role("button",name="Confirm set",exact=True)
    status=panel.locator("#liveCoachStatus")
    read=lambda:page.evaluate("()=>RWDB.get('kv','active')")
    before=await read()
    async def say(text):
        await field.fill(text)
        await field.press("Enter")
    await say("Log set 1 right: 8 reps at 35 pounds")
    await expect(status).to_contain_text("don’t match the next unfinished left/right strength set")
    await expect(confirm).to_be_hidden()
    assert await read()==before

    await say("Log set 1 left: 8 reps at 35 pounds")
    await expect(panel.locator("#liveCoachSetSummary")).to_contain_text("set 1 left: 8 reps at 35 lb")
    await confirm.evaluate("button=>button.click()")
    await say("yes")
    await expect(status).to_contain_text("Nothing was logged")
    assert await read()==before
    await say("Log set 2 left: 9 reps at 55 pounds")
    await expect(status).to_contain_text("don’t match the next unfinished left/right strength set")
    await expect(confirm).to_be_hidden()
    assert await read()==before
    await say("Log set 1 left: 8 reps at 35 pounds")
    await expect(confirm).to_be_visible()
    if stale:
        changed=await page.evaluate("""async()=>{
          const w=await RWDB.get('kv','active');
          w.exercises[0].sets[1].w='99';
          await RWDB.put('kv','active',w);
          return w;
        }""")
        await confirm.click()
        await expect(status).to_contain_text("The workout changed")
        assert await read()==changed and not calls,calls
        await context.close()
        return
    await confirm.click()
    await expect(status).to_contain_text("Logged One-arm dumbbell row, set 1 left")
    left=await read()
    assert left["restSource"]["set"]=="left" and left["exercises"][0]["sets"][1]==before["exercises"][0]["sets"][1]
    await say("Log set 1 right: 7 reps at 35 pounds")
    await expect(status).to_contain_text("timer is still running")
    assert await read()==left
    await page.clock.fast_forward(left["restEnd"]-await page.evaluate("()=>Date.now()")+500)
    await say("Log set 1 right: 7 reps at 35 pounds")
    await expect(panel.locator("#liveCoachSetSummary")).to_contain_text("set 1 right: 7 reps at 35 lb")
    await confirm.click()
    await expect(status).to_contain_text("Logged One-arm dumbbell row, set 1 right")
    paired=await read()
    row=paired["exercises"][0]["sets"][1]
    assert (row["r"],row["w"],row["done"])==("7","35",True)
    assert paired["exercises"][0]["sets"][0]==left["exercises"][0]["sets"][0]
    assert paired["restSource"]["set"]=="right" and paired["restEnd"]>row["at"]
    await say("Log set 1 right: 7 reps at 35 pounds")
    await expect(status).to_contain_text("timer is still running")
    assert await read()==paired and not calls,calls
    await context.close()


async def atomic_set_rest_in_talk(browser,*,stale=False,effort=False,spoken=False):
    context=await browser.new_context(service_workers="block")
    calls=[]
    async def local(r):
        if not r.request.url.startswith(BASE+"/") or r.request.method!="GET":
            calls.append(r.request.url)
            return await r.abort()
        if r.request.url.endswith("/api/health"):
            return await r.fulfill(json={"ok":True,"ai":False,"passcode":False})
        await r.continue_()
    await context.route("**/*",local)
    await context.add_init_script("""window.RW_NATIVE={guidedCoach:true,platform:'ios'};
      window.talkRestBridge=[];
      window.ReactNativeWebView={postMessage:raw=>talkRestBridge.push(JSON.parse(raw))};""")
    page=await context.new_page()
    await page.clock.install()
    await page.goto(BASE+"/#train")
    await page.wait_for_function("()=>!!window.__rw?.state.S")
    await page.evaluate("""async()=>{
      const now=Date.now(), s=window.__rw.state.S;
      Object.assign(s.settings,{coachAutoApply:false,aiConsent:false,guideEffort:false,guideSpoken:false,guideAutoStart:false});
      await RWDB.put('kv','state',s);
      await RWDB.put('kv','active',{id:'talk-set-rest',start:now-3000,name:'Exact set and rest',swaps:[],
        exercises:[{uid:'bench',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',
          target:{sets:2,reps:'8',rest:30},sets:[{id:'first',t:'n',done:true,at:now-2000,r:'8',w:'125',u:'lb'},
            {id:'second',t:'n',done:false,r:'',w:'',u:'lb'}]}]});
    }""")
    await page.reload()
    await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
    await page.get_by_role("button",name="Start guided workout",exact=True).click()
    await page.get_by_role("button",name="Talk to Coach",exact=True).first.click()
    panel=page.get_by_role("dialog",name="Talk to Coach")
    field=panel.get_by_role("textbox",name="Command or question")
    confirm=panel.get_by_role("button",name="Confirm set",exact=True)
    status=panel.locator("#liveCoachStatus")
    read=lambda:page.evaluate("()=>RWDB.get('kv','active')")
    before=await read()
    async def say(text):
        await field.fill(text)
        await field.press("Enter")
    await say("First set done: 7 reps at 135 pounds, then rest for 90 seconds")
    await expect(status).to_contain_text("doesn’t match the next unfinished set")
    await expect(confirm).to_be_hidden()
    await say("Second set done: 7 reps at 135 pounds, then rest for 90 seconds, then rest for 30 seconds")
    await expect(status).to_contain_text("one rest duration")
    await expect(confirm).to_be_hidden()
    plain="Second set done: 7 reps at 135 pounds, then rest for 90 seconds"
    with_effort="Second set done: 7 reps at 135 pounds, this set felt hard, and I had zero reps left, then rest for 90 seconds"
    if effort:
        await say("Second set done: 7 reps at 135 pounds, this set felt hard, then rest for 90 seconds")
        await expect(confirm).to_be_hidden()
        assert await read()==before
    if spoken:
        tap=panel.get_by_role("button",name="Tap to speak",exact=True)
        await tap.evaluate("button=>button.click()")
        assert not await page.evaluate("()=>talkRestBridge.some(m=>m.type==='guidedListen')")
        await tap.click()
        await page.evaluate("""()=>dispatchEvent(new CustomEvent('rw-guided-result',{detail:{
          id:talkRestBridge.findLast(op=>op.type==='guidedListen').id,
          text:'Second set done: 7 reps at 135 pounds, then rest for 90 seconds and start another rest timer'}}))""")
        await expect(status).to_contain_text("Nothing was logged or started")
        await expect(confirm).to_be_hidden()
        assert await read()==before
        await tap.click()
        await page.evaluate("""words=>{
          const id=talkRestBridge.findLast(op=>op.type==='guidedListen').id;
          const reply=(id,text)=>dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text}}));
          reply('expired-token','Second set done: 7 reps at 135 pounds, then rest for 45 seconds');
          reply(id,words);
          reply(id,'Second set done: 7 reps at 135 pounds, then rest for 120 seconds');
        }""",with_effort if effort else plain)
    else:
        await say(with_effort if effort else plain)
    review=panel.locator("#liveCoachSetSummary")
    fragments=("set 2: 7 reps at 135 lb","90-second rest timer")
    if effort:
        fragments+=("felt hard","0 reps in reserve")
    for fragment in fragments:
        await expect(review).to_contain_text(fragment)
    await confirm.evaluate("button=>button.click()")
    await say("yes")
    await expect(status).to_contain_text("Nothing was logged")
    assert await read()==before and not await page.evaluate("()=>window.__rw.restEnd()")
    if stale:
        changed=await page.evaluate("""async()=>{
          const w=await RWDB.get('kv','active');w.workoutNote='Changed after review';
          await RWDB.put('kv','active',w);return w;
        }""")
        await confirm.click()
        await expect(status).to_contain_text("exact set, or timer changed")
        assert await read()==changed and not await page.evaluate("()=>window.__rw.restEnd()") and not calls,calls
        await context.close()
        return
    await confirm.click()
    await expect(status).to_contain_text("Started one 90-second rest timer")
    after=await read()
    first,row=after["exercises"][0]["sets"]
    assert first==before["exercises"][0]["sets"][0]
    assert (row["done"],row["r"],row["w"],row["u"])==(True,"7","135","lb")
    if effort:
        assert row["feedback"]["effort"]=="hard" and type(row["rir"]) is int and row["rir"]==0
    assert after["restEnd"]==row["at"]+90000
    assert after["restSource"]=={"exercise":"bench","set":"second","at":row["at"]}
    assert after["exercises"][0]["target"]==before["exercises"][0]["target"]
    await say("Second set done: 7 reps at 135 pounds, then rest for 90 seconds")
    await expect(status).to_contain_text("Finish the current timer")
    await expect(confirm).to_be_hidden()
    assert await read()==after and not calls,calls
    await page.wait_for_function("()=>talkRestBridge.some(m=>m.type==='restStart')")
    expected_native=await page.evaluate("()=>talkRestBridge.filter(m=>['restStart','guidedListen'].includes(m.type))")
    assert [(m["type"],m.get("seconds")) for m in expected_native]==([("guidedListen",None)]*2 if spoken else [])+[("restStart",90)],expected_native
    await context.close()


async def exact_named_swap_in_talk(browser,*,stale=False,closed_before_write=False,another_first=False):
    context=await browser.new_context(service_workers="block")
    calls=[]
    async def local(r):
        if not r.request.url.startswith(BASE+"/") or r.request.method!="GET":
            calls.append(r.request.url)
            return await r.abort()
        if r.request.url.endswith("/api/health"):
            return await r.fulfill(json={"ok":True,"ai":False,"passcode":False})
        await r.continue_()
    await context.route("**/*",local)
    await context.add_init_script("""window.RW_NATIVE={guidedCoach:true,platform:'ios'};
      window.talkRestBridge=[];
      window.ReactNativeWebView={postMessage:raw=>talkRestBridge.push(JSON.parse(raw))};""")
    page=await context.new_page()
    await page.clock.install()
    await page.goto(BASE+"/#train")
    await page.wait_for_function("()=>!!window.__rw?.state.S")
    await page.evaluate("""async anotherFirst=>{
      const now=Date.now(),s=window.__rw.state.S;
      Object.assign(s.settings,{coachAutoApply:false,aiConsent:false,guideAutoStart:false,guideEffort:false,guideSpoken:false});
      await RWDB.put('kv','state',s);
      await RWDB.put('programs','named-swap-plan',{id:'named-swap-plan',name:'Keep this plan',blocks:[]});
      const workout={id:'talk-swap',start:now-10000,name:'Exact swap fixture',swaps:[],
        restEnd:now+90000,restFor:'Barbell bench press',restSource:{exercise:'bench',set:'first',at:now-4000},
        equipmentToday:{available:['bb','bn','db'],version:1},
        exercises:[
          {uid:'bench',exId:'barbell-bench-press',name:'Barbell bench press',role:'main',kind:'strength',
            target:{sets:2,reps:'8',rest:30},sets:[{id:'first',t:'n',done:true,at:now-4000,r:'8',w:'125',u:'lb'},
              {id:'second',t:'n',done:false,r:'',w:'',u:'lb'}]},
          {uid:'other',exId:'dumbbell-curl',name:'Dumbbell curl',kind:'strength',target:{sets:1,reps:'10'},
            sets:[{id:'other-s',t:'n',done:false,r:'',w:'',u:'lb'}]}
        ]};
      if(anotherFirst)workout.exercises.reverse();
      await RWDB.put('kv','active',workout);
    }""",another_first)
    await page.reload()
    await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}")
    await page.get_by_role("button",name="Talk to Coach",exact=True).first.click()
    panel=page.get_by_role("dialog",name="Talk to Coach")
    field=panel.get_by_role("textbox",name="Command or question")
    confirm=panel.get_by_role("button",name="Make this change",exact=True)
    status=panel.locator("#liveCoachStatus")
    read=lambda:page.evaluate("()=>RWDB.get('kv','active')")
    before=await read()
    plan=lambda:page.evaluate("()=>RWDB.get('programs','named-swap-plan')")
    program=await plan()
    assert not await page.get_by_role("button",name="End guidance",exact=True).count()
    async def say(text):
        await field.fill(text)
        await field.press("Enter")
    await say("Replace incline bench press with dumbbell bench press in this workout only")
    await expect(status).to_contain_text("one exact exercise")
    await expect(confirm).to_be_hidden()
    assert await read()==before
    await say("Replace barbell bench press with dumbbell bench press in this workout only")
    await expect(panel.get_by_role("region",name="Review workout replacement")).to_contain_text("This workout only")
    await expect(panel.get_by_role("button",name="Cancel replacement review")).to_be_visible()
    await expect(confirm).to_be_visible()
    await confirm.evaluate("button=>button.click()")
    await say("yes")
    await expect(status).to_contain_text("Nothing changed")
    assert await read()==before and await plan()==program
    if closed_before_write:
        await page.evaluate("""()=>{
          const original=RWDB.compareAndPutActive;
          window.fixtureSwapWriteEntered=false;window.fixtureSwapWriteFinished=false;
          RWDB.compareAndPutActive=async(...args)=>{
            await new Promise(resolve=>{window.releaseFixtureSwapWrite=resolve;fixtureSwapWriteEntered=true;});
            try{return await original(...args);}
            finally{fixtureSwapWriteFinished=true;}
          };
        }""")
        await confirm.click()
        await page.wait_for_function("()=>fixtureSwapWriteEntered")
        await panel.get_by_role("button",name="Close",exact=True).click()
        await expect(panel).to_have_count(0)
        await page.evaluate("()=>releaseFixtureSwapWrite()")
        await page.wait_for_function("()=>fixtureSwapWriteFinished")
        assert await read()==before and await plan()==program and not calls,calls
        await context.close()
        return
    if stale:
        changed=await page.evaluate("""async()=>{
          const w=await RWDB.get('kv','active');w.workoutNote='Other tab won';
          await RWDB.put('kv','active',w);return w;
        }""")
        await confirm.click()
        await expect(status).to_contain_text("changed")
        assert await read()==changed and await plan()==program and not calls,calls
        await context.close()
        return
    await confirm.click()
    await expect(status).to_contain_text("for this workout only")
    await expect(status).not_to_contain_text("Your next")
    after=await read()
    if another_first:
        other,orig,swap=after["exercises"]
        assert other==before["exercises"][0]
    else:
        orig,swap,other=after["exercises"]
        assert other==before["exercises"][1]
    source_before=before["exercises"][1 if another_first else 0]
    assert orig["exId"]=="barbell-bench-press" and orig["sets"]==source_before["sets"][:1]
    assert swap["exId"]=="dumbbell-bench-press" and len(swap["sets"])==1 and not swap["sets"][0].get("w")
    assert all(after[key]==before[key] for key in ("restEnd","restFor","restSource"))
    assert await plan()==program and not calls,calls
    assert not await page.evaluate("()=>talkRestBridge.some(x=>x.type==='guidedListen')")
    await context.close()


async def workout_guided_switch(browser):
    """The workout switch is independent of Ask Coach, music, microphone, and rest."""
    ctx=await browser.new_context(viewport={"width":390,"height":844},service_workers="block")
    outside=[]
    async def local(r):
        if not r.request.url.startswith(BASE+"/") or r.request.method!="GET":
            outside.append((r.request.method,r.request.url))
            return await r.abort()
        if r.request.url.endswith("/api/health"):
            return await r.fulfill(json={"ok":True,"ai":False,"passcode":False})
        await r.continue_()
    await ctx.route("**/*",local)
    await ctx.add_init_script("""window.toggleBridge=[];window.toggleMusic=[];
        window.RW_NATIVE={platform:'ios',guidedCoach:true};
        window.ReactNativeWebView={postMessage:m=>toggleBridge.push(JSON.parse(m))};
        const AudioPlayer=window.Audio;
        window.Audio=function(...args){const player=new AudioPlayer(...args);toggleMusic.push(player);return player;};
    """)
    page=await ctx.new_page()
    await page.goto(BASE+"/#train")
    await page.wait_for_function("()=>!!window.__rw?.state.S")
    await page.evaluate("""async()=>{
      const now=Date.now(),s=window.__rw.state.S;
      Object.assign(s.settings,{coachAutoApply:false,guideAutoStart:true,guideSpoken:true,coachMicMuted:true,coachWakeEnabled:false});
      await RWDB.put('kv','state',s);
      await RWDB.put('kv','active',{id:'guide-toggle',name:'Workout',start:now-20000,guidanceOff:true,
        restEnd:now+120000,restFor:'Barbell bench press',restSource:{exercise:'bench',set:'first',at:now-5000},
        exercises:[{uid:'bench',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',
        target:{sets:2,reps:'8',rest:120},sets:[{id:'first',t:'n',done:true,at:now-5000,r:'8',w:'135',u:'lb'},
          {id:'second',t:'n',done:false,r:'',w:'',u:'lb'}]}]});
    }""")
    await page.reload()
    await page.locator(".train-more>summary").click(); switch=page.get_by_role("switch",name="Guided Coach",exact=True)
    await expect(switch).to_have_attribute("aria-checked","false")
    before=await page.evaluate("()=>RWDB.get('kv','active')")
    await page.get_by_role("button",name="Workout music",exact=True).click()
    music=page.get_by_role("dialog",name="Workout music",exact=True)
    b=io.BytesIO()
    with wave.open(b,"wb") as audio:
        audio.setnchannels(1);audio.setsampwidth(2);audio.setframerate(8000);audio.writeframes(bytes(2*8000*35))
    await music.locator("#rwAudioFile").set_input_files({"name":"Music.wav","mimeType":"audio/wav","buffer":b.getvalue()})
    await music.get_by_role("button",name="Play",exact=True).click()
    await expect(music.get_by_role("status")).to_have_text("Playing: Music.wav")
    await music.get_by_role("button",name="Done",exact=True).click()
    await page.evaluate("""()=>{
      window.playing=toggleMusic.find(m=>m.src.startsWith('blob:'));
      window.musicPauseCount=0;
      playing.addEventListener('pause',()=>musicPauseCount++);
    }""")
    # Programmatic clicks cannot start the microphone or change the workout.
    await switch.dispatch_event("click")
    await expect(switch).to_have_attribute("aria-checked","false")
    assert await page.evaluate("()=>RWDB.get('kv','active')")==before
    await switch.focus()
    await page.keyboard.press("Enter")
    await expect(switch).to_have_attribute("aria-checked","true")
    await expect(switch).to_be_focused()
    await expect(page.get_by_role("dialog")).to_have_count(0)
    await expect(page.get_by_role("button",name="Unmute microphone",exact=True)).to_be_visible()
    on={k:v for k,v in before.items() if k!="guidanceOff"}
    assert await page.evaluate("()=>RWDB.get('kv','active')")==on
    await switch.click()
    await expect(switch).to_have_attribute("aria-checked","false")
    await page.wait_for_function("async()=> (await RWDB.get('kv','active')).guidanceOff===true")
    assert await page.evaluate("()=>RWDB.get('kv','active')")==before
    assert await page.evaluate("()=>!playing.paused&&musicPauseCount===0")
    blocked={"guidedListen","guidedCue","musicPause","restCancel","restSchedule"}
    assert blocked.isdisjoint(await page.evaluate("()=>toggleBridge.map(m=>m.type)"))
    await page.reload(); await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}")
    await expect(switch).to_have_attribute("aria-checked","false")
    # Opening a separate question is still possible with guidance off.
    await page.get_by_role("button",name="Talk to Coach",exact=True).first.click()
    ask=page.get_by_role("dialog",name="Talk to Coach",exact=True)
    await expect(ask).to_be_visible()
    await ask.get_by_role("button",name="Close",exact=True).click()
    assert await page.evaluate("()=>RWDB.get('kv','active')")==before
    # If another window advanced the timer after Train rendered, newer
    # saved workout data wins and the switch doesn't start an old session.
    await page.evaluate("""async()=>{
      const latest=await RWDB.get('kv','active');
      latest.restEnd+=20000;
      await RWDB.put('kv','active',latest);
    }""")
    latest={**before,"restEnd":before["restEnd"]+20000}
    await switch.click()
    await expect(page.get_by_text("Couldn’t update Guided Coach. Reopen the workout and try again.",exact=True)).to_be_visible()
    await expect(switch).to_have_attribute("aria-checked","false")
    assert await page.evaluate("()=>RWDB.get('kv','active')")==latest
    assert not outside,outside
    await ctx.close()


async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=CHROMIUM)
        await workout_guided_switch(browser)
        await typed_timed_hold_in_talk(browser)
        await typed_timed_hold_in_talk(browser,stale=True)
        await typed_timed_hold_in_talk(browser,spoken=True)
        await numbered_pair_in_talk(browser)
        await numbered_pair_in_talk(browser,stale=True)
        await atomic_set_rest_in_talk(browser)
        await atomic_set_rest_in_talk(browser,stale=True)
        await atomic_set_rest_in_talk(browser,effort=True)
        await atomic_set_rest_in_talk(browser,spoken=True)
        await atomic_set_rest_in_talk(browser,effort=True,spoken=True)
        await atomic_set_rest_in_talk(browser,stale=True,spoken=True)
        await exact_named_swap_in_talk(browser)
        await exact_named_swap_in_talk(browser,stale=True)
        await exact_named_swap_in_talk(browser,closed_before_write=True)
        await exact_named_swap_in_talk(browser,another_first=True)
        await direct_coach_entry_focus(browser)
        await delayed_health_enables_explicit_start(browser)
        for mode in ("observed","poll","stale","coalesced","failed","malformed","route",
                     "peer-connected","peer-connecting","peer-music","peer-reopen","peer-unverified","music-route","music-route-finished",
                     "consent-active","consent-reopen","consent-live-grant"):
            await live_emergency_pause(browser,mode)
        await selected_reply_voice_outage(browser)
        ctx = await browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True)
        handshakes, other_calls = [], []
        async def route(r):
            u = r.request.url.split("?")[0]
            if not u.startswith(BASE + "/"):
                return await r.abort()
            if u.endswith("/api/health"):
                return await r.fulfill(json={"ok": True, "ai": True, "provider": "openai"})
            if u.endswith("/api/live-coach"):
                handshakes.append(r.request.post_data)
                return await r.fulfill(body="mock-answer")
            if r.request.method == "POST":
                other_calls.append(u)
                return await r.abort()
            await r.continue_()
        await ctx.route("**/*", route)
        await ctx.add_init_script("""window.fixtureMicOpened=0; window.fixtureMicStopped=0;
          window.fixtureCoachReadiness=false;
          window.addEventListener("rw-coach-readiness",()=>{window.fixtureCoachReadiness=true;});
          const OriginalAudio=window.Audio;
          window.fixtureWorkoutPlayers=[];
          window.Audio=function(...args){
            const player=new OriginalAudio(...args), play=player.play.bind(player);
            player.fixturePlayCalls=0;
            player.play=()=>{player.fixturePlayCalls++;return play();};
            fixtureWorkoutPlayers.push(player);
            return player;
          };
          const track=window.fixtureMic={enabled:true,stop(){window.fixtureMicStopped++;}};
          window.fixtureOnline=true;
          Object.defineProperty(navigator,'onLine',{get:()=>window.fixtureOnline});
          window.fixtureSetOnline=online=>{
            window.fixtureOnline=online;
            dispatchEvent(new Event(online?'online':'offline'));
          };
          window.fixtureVoiceEvent=(type,more={})=>
            fixtureCoachPeer.events.onmessage({data:JSON.stringify({type,...more})});
          Object.defineProperty(navigator.mediaDevices,'getUserMedia',{value:async()=>{window.fixtureMicOpened++;
            return {getTracks:()=>[track],getAudioTracks:()=>[track]};}});
          window.fixtureCoachEvents=[];
          window.RTCPeerConnection=class{
            constructor(){window.fixtureCoachPeer=this;}
            createDataChannel(){return this.events={send(data){window.fixtureCoachEvents.push(JSON.parse(data));},close(){}};}
            addTrack(){}
            createOffer(){return {sdp:'mock-offer'};}
            setLocalDescription(offer){this.localDescription=offer;}
            setRemoteDescription(){this.events.onopen();}
            close(){}
          };""")
        page = await ctx.new_page()
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        await page.goto(BASE)
        await page.get_by_role("button", name="Start blank workout", exact=True).wait_for()
        await page.evaluate("""async () => {
          const s = window.__rw.state.S;
          Object.assign(s.settings,{coachAutoApply:false,aiConsent:true, aiConsentProvider:'openai', liveVoiceConsent:true,restDefault:30});
          await RWDB.put('kv','state',s);
        }""")
        await page.reload()
        await page.get_by_role("button", name="Start blank workout", exact=True).click()
        await page.get_by_role("button", name="Add exercise", exact=True).click()
        await page.locator("#pickSafe").uncheck()
        await page.locator("#pickQ").fill("Barbell bench press")
        await page.locator('#pickList [data-pick="barbell-bench-press"]').first.click()
        await page.get_by_role("button",name="Add set",exact=True).click()
        await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
        await page.locator("#guideEffort").check()
        await page.locator("#guideEachSetFeedback").check()
        await page.locator("#guideSpoken").uncheck()
        await page.locator("#guideStart").click()
        await page.locator('input[data-in="r"][data-ei="0"][data-si="0"]').fill("8")
        await page.locator('[data-act=doneSet][data-ei="0"][data-si="0"]').click()
        await page.get_by_role("button", name="Talk to Coach").first.click()
        await expect(page.locator("#liveCoachFeedbackQuestion")).to_contain_text("How did that set feel")
        assert await page.evaluate("fixtureMicOpened") == 0 and not handshakes

        await page.get_by_role("button", name="Start live voice").click()
        await expect(page.locator("#liveCoachStatus")).to_contain_text("Connected")
        await page.evaluate("""() => {
          const audio=document.querySelector('#liveCoachAudio');
          window.fixtureOldRemoteStream=new MediaStream();
          window.fixtureRemotePlays=[];
          audio.play=()=>{
            fixtureRemotePlays.push({old:audio.srcObject===fixtureOldRemoteStream,muted:audio.muted});
            return Promise.resolve();
          };
          fixtureCoachPeer.ontrack({streams:[fixtureOldRemoteStream]});
          fixtureVoiceEvent('response.created',{response:{id:'pre-drop-response'}});
          fixtureVoiceEvent('output_audio_buffer.started',{response_id:'pre-drop-response'});
          fixtureCoachPeer.connectionState='connected';
          fixtureSetOnline(false);
        }""")
        await expect(page.locator("#liveCoachStatus")).to_contain_text("mic is paused")
        assert not await page.evaluate("fixtureMic.enabled")
        await page.evaluate("""() => {
          fixtureCoachPeer.connectionState='disconnected';
          fixtureCoachPeer.onconnectionstatechange();
          fixtureSetOnline(true);
          fixtureVoiceEvent('response.function_call_arguments.done',{
            name:'beyondrep_review_feedback',call_id:'stale-offline',arguments:JSON.stringify({
              request:'Answer my workout check-in: Too hard after the sixth rep'})});
        }""")
        await expect(page.locator("#liveCoachSetReview")).to_be_hidden()
        assert not await page.evaluate("fixtureMic.enabled")
        await page.get_by_role("button",name="Mute mic",exact=True).click()
        await page.evaluate("() => { fixtureCoachPeer.connectionState='connected'; fixtureCoachPeer.onconnectionstatechange(); }")
        await expect(page.locator("#liveCoachStatus")).to_contain_text("Voice connection restored")
        assert not await page.evaluate("fixtureMic.enabled"), "recovery preserves the member’s mute"
        await page.get_by_role("button",name="Unmute mic",exact=True).click()
        assert await page.evaluate("fixtureMic.enabled")
        await page.evaluate("""() => fixtureVoiceEvent('response.function_call_arguments.done',{
          name:'beyondrep_review_feedback',call_id:'stale-restored',arguments:JSON.stringify({
            request:'Answer my workout check-in: Too hard after the sixth rep'})})""")
        await expect(page.locator("#liveCoachSetReview")).to_be_hidden()
        async def assert_old_audio_quiet():
            state=await page.evaluate("""()=>{
              const audio=document.querySelector('#liveCoachAudio');
              return {audibleOld:audio.srcObject===fixtureOldRemoteStream&&!audio.muted,plays:fixtureRemotePlays};
            }""")
            assert not state["audibleOld"] and not any(p["old"] and not p["muted"] for p in state["plays"]),state
        await page.evaluate("""() => {
          fixtureRemotePlays.length=0;
          fixtureVoiceEvent('input_audio_buffer.speech_started',{item_id:'after-drop-input'});
          fixtureVoiceEvent('input_audio_buffer.speech_stopped',{item_id:'stale-before-drop-input'});
          fixtureVoiceEvent('input_audio_buffer.committed',{item_id:'stale-before-drop-input'});
        }""")
        await assert_old_audio_quiet()
        await page.evaluate("""()=>{
          fixtureVoiceEvent('input_audio_buffer.speech_stopped',{item_id:'after-drop-input'});
          fixtureVoiceEvent('output_audio_buffer.started',{response_id:'pre-drop-response'});
        }""")
        await assert_old_audio_quiet()
        await page.evaluate("""()=>{
          fixtureVoiceEvent('input_audio_buffer.committed',{item_id:'after-drop-input'});
          fixtureVoiceEvent('response.created',{response:{id:'after-drop-response'}});
          fixtureVoiceEvent('response.created',{response:{id:'pre-drop-response'}});
          fixtureVoiceEvent('output_audio_buffer.started',{response_id:'pre-drop-response'});
        }""")
        await assert_old_audio_quiet()
        await page.evaluate("""()=>fixtureVoiceEvent('output_audio_buffer.started',
          {response_id:'after-drop-response'})""")
        await expect(page.locator("#liveCoachStatus")).to_contain_text("Coach is speaking")
        assert await page.evaluate("()=>!document.querySelector('#liveCoachAudio').muted && fixtureRemotePlays.length===1")
        await page.evaluate("""()=>fixtureVoiceEvent('output_audio_buffer.stopped',
          {response_id:'pre-drop-response'})""")
        await expect(page.locator("#liveCoachStatus")).to_contain_text("Coach is speaking")
        assert await page.evaluate("fixtureMicStopped") == 0 and len(handshakes) == 1
        # A simulated model tool may not read local machine data or stage
        # a paired update. Both remain available from explicit local Coach.
        before_metrics=await page.evaluate("()=>RWDB.get('kv','active')")
        for call_id,name,field,words,message in [
            ("private-machine-read","beyondrep_change","request","How far have I gone on this machine?","on-device Coach check-in"),
            ("private-machine-confirm","beyondrep_confirm","heard","Machine distance so far","on-device Coach check-in"),
            ("private-metrics","beyondrep_change","request","Record heart rate 148 BPM and round distance 0.3 miles","written review"),
        ]:
            await page.evaluate("""([call_id,name,field,words])=>fixtureVoiceEvent('response.function_call_arguments.done',{
              name,call_id,response_id:'after-drop-response',arguments:JSON.stringify({[field]:words})})""",[call_id,name,field,words])
            await page.wait_for_function("id=>fixtureCoachEvents.some(e=>e.item?.call_id===id)",arg=call_id)
            tool_reply=await page.evaluate("id=>JSON.parse(fixtureCoachEvents.find(e=>e.item?.call_id===id).item.output)",call_id)
            assert tool_reply["saved"] is False and message in tool_reply["say"] and "0.3" not in tool_reply["say"]
        assert await page.evaluate("()=>RWDB.get('kv','active')")==before_metrics
        assert not await page.evaluate("async () => (await RWDB.get('kv','active')).exercises[0].sets[0].feedback || null")
        await expect(page.locator("#liveCoachFeedbackSpeak")).to_be_hidden()
        # The model can stage the explicitly addressed pending check-in,
        # not save it or choose a different workout. The answer stays local
        # in the app response, even though the user's audio was live.
        await page.evaluate("""()=>{
          fixtureCoachPeer.events.onmessage({data:JSON.stringify({type:'response.function_call_arguments.done',
            name:'beyondrep_review_feedback',call_id:'exact-checkin',response_id:'after-drop-response',arguments:JSON.stringify({
              request:'Answer my workout check-in: Too hard after the sixth rep'})})});
        }""")
        exact_checkin=page.get_by_role("region",name="Review set feedback")
        await expect(exact_checkin).to_contain_text("Set 1 feedback")
        await expect(exact_checkin).to_contain_text("Too hard after the sixth rep")
        await expect(page.get_by_label("Workout feedback",exact=True)).to_be_hidden()
        assert not await page.evaluate("async () => (await RWDB.get('kv','active')).exercises[0].sets[0].feedback || null")
        result=await page.evaluate("()=>JSON.parse(fixtureCoachEvents.find(e=>e.item?.call_id==='exact-checkin').item.output)")
        assert result["saved"] is False and "sixth" not in result["say"]
        await exact_checkin.get_by_role("button",name="Save feedback",exact=True).click()
        await expect(page.locator("#liveCoachStatus")).to_contain_text("Saved feedback for Barbell bench press, set 1.")
        row = await page.evaluate("async () => (await RWDB.get('kv','active')).exercises[0].sets[0]")
        assert row["feedback"]["note"] == "Too hard after the sixth rep"
        assert await page.evaluate("fixtureMicStopped") == 0
        assert await page.evaluate("fixtureMicOpened") == 1 and len(handshakes) == 1
        assert not await page.evaluate("()=>JSON.stringify(fixtureCoachEvents).includes('sixth rep')")
        await page.get_by_role("button",name="End conversation",exact=True).click()
        assert await page.evaluate("fixtureMicStopped") == 1
        await page.get_by_role("button",name="Close",exact=True).click()
        await expect(page.locator("[data-set-feedback]")).to_contain_text("sixth rep")

        # A live conversation can stage a real set even when Guided Coach
        # is not running. Model tool calls cannot commit it.
        await page.evaluate("""async()=>{
          const s=await RWDB.get('kv','state');
          s.voiceEngine='cedar';s.settings.guideAutoStart=false;s.settings.restDefault=0;s.settings.automaticWorkoutReviews=false;
          await RWDB.put('kv','state',s);
          await RWDB.put('kv','active',{id:'live-set-test',name:'Live logging',start:Date.now(),swaps:[],
            exercises:[{uid:'bench',name:'Barbell bench press',exId:'barbell-bench-press',kind:'strength',
              target:{sets:2,reps:8,rest:0},sets:[{id:'one',t:'n',done:false,w:""},{id:'two',t:'n',done:false,w:""}]}]});
        }""")
        await page.reload()
        await page.goto(BASE+"/#coach")
        # This case exercises the existing ready-at-open auto-start path.
        await page.wait_for_function("()=>window.fixtureCoachReadiness===true")
        await page.get_by_role("button",name="Talk to Coach",exact=True).first.click()
        await expect(page.locator("#liveCoachStatus")).to_contain_text("Connected")
        assert len(handshakes)==2 and json.loads(handshakes[-1])["setCapture"] is True
        assert json.loads(handshakes[-1])["voice"]=="cedar"
        async def tool(name,call_id,words,key="request"):
            # A real call transcribes what the athlete said before the model relays a set; the app checks the set's
            # numbers against that transcript (spoken-numbers.js), so the fixture sends it first.
            await page.evaluate("""([name,call_id,words,key])=>{
              if(name==='beyondrep_review_set')fixtureCoachPeer.events.onmessage({data:JSON.stringify({
                type:'conversation.item.input_audio_transcription.completed',item_id:'said-'+call_id,transcript:words})});
              fixtureCoachPeer.events.onmessage({data:JSON.stringify({type:'response.function_call_arguments.done',
                name,call_id,arguments:JSON.stringify({[key]:words})})});
            }""",[name,call_id,words,key])
        async def sets():
            return await page.evaluate("async()=>(await RWDB.get('kv','active')).exercises[0].sets")
        await tool("beyondrep_review_set","set-review","First set done: eight reps at 135 pounds")
        review=page.get_by_role("region",name="Review set to log")
        await expect(review).to_contain_text("Barbell bench press, set 1: 8 reps at 135 lb.")
        assert not any(z["done"] for z in await sets())
        await tool("beyondrep_confirm","model-confirm","yes","heard")
        await page.wait_for_function("()=>fixtureCoachEvents.some(e=>e.item?.call_id==='model-confirm')")
        assert not any(z["done"] for z in await sets())
        async def readback(call_id):
            await page.evaluate("""id=>fixtureCoachPeer.events.onmessage({data:JSON.stringify({
              type:'response.function_call_arguments.done',name:'beyondrep_latest_set',call_id:id,arguments:'{}'
            })})""",call_id)
            await page.wait_for_function("id=>fixtureCoachEvents.some(e=>e.item?.call_id===id)",arg=call_id)
            return await page.evaluate("id=>JSON.parse(fixtureCoachEvents.find(e=>e.item?.call_id===id).item.output)",call_id)
        assert "No set is saved" in (await readback("latest-before-confirm"))["say"]
        await review.get_by_role("button",name="Confirm set",exact=True).click()
        await expect(page.locator("#liveCoachStatus")).to_contain_text("Logged Barbell bench press, set 1")
        assert (await sets())[0]["r"]=="8" and (await sets())[0]["w"]=="135"
        assert len(handshakes)==2 and await page.evaluate("fixtureMicStopped")==0
        assert "Barbell bench press, set 1: 8 reps at 135 lb" in (await readback("latest-after-confirm"))["say"]
        await tool("beyondrep_review_feedback","unsolicited-feedback","That last set was hard.")
        await page.wait_for_function("()=>fixtureCoachEvents.some(e=>e.item?.call_id==='unsolicited-feedback')")
        await expect(review).to_be_hidden()
        await tool("beyondrep_review_feedback","review-feedback","Save my last set feedback: Hard after the seventh rep")
        feedback_review=page.get_by_role("region",name="Review set feedback")
        await expect(feedback_review).to_contain_text("Hard after the seventh rep")
        assert not (await sets())[0].get("feedback")
        result=await page.evaluate("()=>JSON.parse(fixtureCoachEvents.find(e=>e.item?.call_id==='review-feedback').item.output)")
        assert result["saved"] is False and "seventh" not in result["say"]
        await feedback_review.get_by_role("button",name="Save feedback",exact=True).click()
        await expect(page.locator("#liveCoachStatus")).to_contain_text("Feedback saved for")
        assert (await sets())[0]["feedback"]["note"]=="Hard after the seventh rep"
        assert len(handshakes)==2 and await page.evaluate("fixtureMicStopped")==0
        await tool("beyondrep_review_feedback","existing-feedback","Save my last set feedback: Change that to easy")
        await expect(page.locator("#liveCoachStatus")).to_contain_text("already has feedback")
        assert (await sets())[0]["feedback"]["note"]=="Hard after the seventh rep"
        # A spoken weight step uses the same validated preview as typed Coach.
        # The model's request only stages it; the athlete's yes applies it.
        async def output(call_id):
            await page.wait_for_function("id=>fixtureCoachEvents.some(e=>e.item?.call_id===id)",arg=call_id)
            return await page.evaluate("id=>JSON.parse(fixtureCoachEvents.find(e=>e.item?.call_id===id).item.output)",call_id)
        await tool("beyondrep_change","load-step","Put another five pounds on there")
        staged=await output("load-step")
        assert "from 135 to 140 pounds" in staged["say"] and staged["saved"] is False and staged["awaitingAnswer"] is True,staged
        assert (await sets())[1]["w"]=="","'no' changes nothing"
        # The model cannot supply its own approval. Keep the exact review pending
        # until a separately transcribed athlete turn answers it.
        await tool("beyondrep_confirm","load-step-premature","yes","heard")
        premature=await output("load-step-premature")
        assert premature["saved"] is False and premature["awaitingAnswer"] is True,premature
        assert (await sets())[1]["w"]==""
        async def spoken_answer(item_id,words):
            await page.evaluate("""([item_id,transcript])=>{
              for(const type of ["speech_started","speech_stopped","committed"])
                fixtureVoiceEvent("input_audio_buffer."+type,{item_id});
              fixtureVoiceEvent("conversation.item.input_audio_transcription.completed",{item_id,transcript});
            }""",[item_id,words])
        await spoken_answer("weight-approval","yes")
        await tool("beyondrep_confirm","load-step-yes","yes","heard")
        applied=await output("load-step-yes")
        assert applied["saved"] is True and "now 140 lb" in applied["say"],applied
        assert (await sets())[1]["w"]=="140" and (await sets())[0]["w"]=="135" and not (await sets())[1]["done"]
        await page.evaluate("""async()=>{const e=await RWDB.get('kv','active');e.exercises[0].sets[1].w='';await RWDB.put('kv','active',e);}""")
        # "That felt too heavy" stages one smaller step on the same yes/no path; "no" changes nothing.
        await tool("beyondrep_change","too-heavy","That last set felt too heavy")
        heavy=await output("too-heavy")
        import re as _re
        step=_re.search(r"from (\d+) to (\d+) pounds",heavy["say"])
        assert step and int(step[1])-int(step[2])==5 and heavy["saved"] is False and heavy["awaitingAnswer"] is True,heavy
        await spoken_answer("weight-decline","no")
        # A mistaken model paraphrase must not override the spoken refusal.
        await tool("beyondrep_confirm","too-heavy-no","yes","heard")
        declined=await output("too-heavy-no")
        assert declined["saved"] is False and declined["awaitingAnswer"] is False,declined
        assert (await sets())[1]["w"]==""
        saved_workout = await page.evaluate("()=>RWDB.get('kv','active')")
        # The answer comes from the current saved log, not the conversation's
        # opening snapshot or a copy of the earlier staged set.
        await page.evaluate("""async()=>{
          const entry=await RWDB.get('kv','active');
          entry.exercises[0].sets[0].r='10';
          entry.exercises[0].sets[0].feedback={note:'Private written feedback'};
          await RWDB.put('kv','active',entry);
        }""")
        live_result=await readback("latest-after-correction")
        assert "10 reps at 135 lb" in live_result["say"] and "Private written feedback" not in str(live_result)
        assert live_result["saved"] is False
        assert len(handshakes)==2

        await tool("beyondrep_review_set","stale-review","Second set done: seven reps at 140 pounds")
        await expect(review).to_contain_text("set 2: 7 reps at 140 lb")
        await page.evaluate("""async()=>{
          const entry=await RWDB.get('kv','active');
          entry.exercises[0].sets[1].r="9";
          await RWDB.put('kv','active',entry);
        }""")
        await review.get_by_role("button",name="Confirm set",exact=True).click()
        await expect(page.locator("#liveCoachStatus")).to_contain_text("Nothing was logged")
        assert not (await sets())[1]["done"] and (await sets())[1]["r"]=="9"
        await page.evaluate("""async()=>{
          const entry=await RWDB.get('kv','active');
          entry.exercises[0].sets[1].done=true;
          delete entry.exercises[0].sets[1].at;
          await RWDB.put('kv','active',entry);
        }""")
        assert "doesn’t show the order" in (await readback("latest-unknown-order"))["say"]
        await page.evaluate("""async()=>{
          const entry=await RWDB.get('kv','active');
          entry.exercises[0].sets[1].at=entry.exercises[0].sets[0].at;
          await RWDB.put('kv','active',entry);
        }""")
        assert "doesn’t show the order" in (await readback("latest-tied-order"))["say"]
        await page.evaluate("""async()=>{
          const entry=await RWDB.get('kv','active');
          await RWDB.put('kv','active',{...entry,id:'replacement-workout'});
        }""")
        assert "active workout changed" in (await readback("latest-replacement"))["say"]
        # Exercise the user-visible finish/history flow on the original,
        # confirmed workout, not the later synthetic conflict snapshots.
        await page.evaluate("entry=>RWDB.put('kv','active',entry)", saved_workout)
        await page.reload()
        await page.goto(BASE+"/#train")
        await _finish_tap(page, page.locator('[data-act="finishW"]').first)
        await expect(page.get_by_role("heading",name="Workout complete",exact=True)).to_be_visible()
        await expect(page.get_by_text("You logged 1 working set",exact=False)).to_be_visible()
        await expect(page.get_by_text("1 of 2 planned sets logged",exact=False)).to_be_visible()
        persisted = await page.evaluate("()=>RWDB.get('sessions','live-set-test')")
        assert persisted["exercises"][0]["sets"][0]["feedback"]["note"]=="Hard after the seventh rep"
        assert len(persisted["exercises"][0]["sets"])==1
        assert not await page.evaluate("()=>RWDB.get('kv','active')")
        await page.get_by_role("link",name="View session",exact=True).click()
        await expect(page.get_by_text("Hard after the seventh rep",exact=False)).to_be_visible()
        await page.reload()
        await expect(page.get_by_text("Hard after the seventh rep",exact=False)).to_be_visible()
        assert len(handshakes)==2

        # Dropping the live connection after a set is staged used to erase
        # the local preview. Simulate the loss before tapping Confirm.
        await page.evaluate("""async entry=>{
          const next={...entry,id:'dropped-with-review',start:Date.now(),exercises:[{...entry.exercises[0],
            sets:[{id:'drop-one',t:'n',done:false,w:''}]}]};
          await RWDB.put('kv','active',next);
        }""",saved_workout)
        await page.reload()
        await page.goto(BASE+"/#coach")
        # This case exercises the existing ready-at-open auto-start path.
        await page.wait_for_function("()=>window.fixtureCoachReadiness===true")
        await page.get_by_role("button",name="Talk to Coach",exact=True).first.click()
        await expect(page.locator("#liveCoachStatus")).to_contain_text("Connected")
        await tool("beyondrep_review_set","dropped-review","First set done: eight reps at 135 pounds, and it felt too light")
        await expect(review).to_contain_text("set 1: 8 reps at 135 lb")
        await expect(review).to_contain_text("Feedback: it felt too light")
        await page.evaluate("""()=>{fixtureCoachPeer.connectionState='failed';fixtureCoachPeer.onconnectionstatechange()}""")
        await expect(page.locator("#liveCoachStatus")).to_contain_text("unsaved review is still here")
        assert len(handshakes)==3 and await page.evaluate("fixtureMicStopped")==1
        assert not (await sets())[0]["done"]
        await review.get_by_role("button",name="Confirm set",exact=True).click()
        await expect(page.locator("#liveCoachStatus")).to_contain_text("Logged Barbell bench press")
        assert (await sets())[0]["r"]=="8" and (await sets())[0]["w"]=="135"
        assert (await sets())[0]["feedback"]=={"note":"it felt too light","effort":"easy","stoppedEarly":False}
        assert len(handshakes)==3 and await page.evaluate("fixtureMicOpened")==1
        await page.locator("#liveCoachText").fill("What’s left in my workout?")
        await page.locator("#liveCoachSend").click()
        await expect(page.locator("#liveCoachStatus")).to_contain_text("No working sets or cardio blocks are left")
        assert len(handshakes)==3
        # Confirming a compound Live set reviews the busy station separately
        # in Train. Neither the tool nor the Confirm set button changes order.
        await page.evaluate("""async()=>{
          const s=await RWDB.get('kv','state');
          Object.assign(s.settings,{coachAutoApply:false,guideAutoStart:false,restDefault:30,guideEffort:false});
          await RWDB.put('kv','state',s);
          const station=(uid,name,exId,kind,reps,rest)=>({uid,name,exId,kind,
            target:{sets:1,reps,rest},sets:[{id:uid+'-set',t:'n',done:false,w:'',r:'',u:'lb'}]});
          await RWDB.put('kv','active',{id:'live-occupied',name:'Live occupied station',start:Date.now(),swaps:[],
            exercises:[station('bench','Barbell bench press','barbell-bench-press','strength','8',30),
              station('bike','Spin bike','spin-bike-steady','cardio','10 min',0),
              station('curl','Dumbbell curl','dumbbell-curl','strength','10',0)]});
        }""")
        await page.goto(BASE+"/#train")
        await page.reload()
        await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
        await page.locator("#guideEffort").uncheck()
        await page.locator("#guideSpoken").uncheck()
        await page.locator("#guideStart").click()
        before=await page.evaluate("()=>RWDB.get('kv','active')")
        await page.get_by_role("button",name="Talk to Coach",exact=True).first.click()
        status=page.locator("#liveCoachStatus")
        await expect(status).to_contain_text("Connected")
        await tool("beyondrep_review_set","busy-station-set",
                   "First set done: seven reps at 135 pounds, and it felt about right, but the next machine is occupied")
        await expect(review).to_contain_text("Barbell bench press, set 1: 7 reps at 135 lb.")
        await expect(review).to_contain_text("Feedback: it felt about right")
        assert await page.evaluate("()=>RWDB.get('kv','active')")==before
        await tool("beyondrep_confirm","busy-station-model-confirm","yes","heard")
        await page.wait_for_function("()=>fixtureCoachEvents.some(e=>e.item?.call_id==='busy-station-model-confirm')")
        assert await page.evaluate("()=>RWDB.get('kv','active')")==before
        await review.get_by_role("button",name="Confirm set",exact=True).click()
        await expect(status).to_contain_text("Close this panel to review the occupied station in Train.")
        after=await page.evaluate("()=>RWDB.get('kv','active')")
        saved_set=after["exercises"][0]["sets"][0]
        assert (saved_set["r"],saved_set["w"],saved_set["done"],saved_set["feedback"])==(
            "7","135",True,{"note":"it felt about right","effort":"right","stoppedEarly":False})
        assert [e["uid"] for e in after["exercises"]]==["bench","bike","curl"]
        assert after["exercises"][1:]==before["exercises"][1:]
        rest=await page.evaluate("()=>window.__rw.restEnd()")
        assert rest==after["restEnd"] and rest>await page.evaluate("()=>Date.now()")
        await page.get_by_role("button",name="Close",exact=True).click()
        choice=page.get_by_role("region",name="Review occupied station",exact=True)
        await expect(choice).to_contain_text("Move Spin bike to the end of today’s workout?")
        await choice.get_by_role("button",name="Keep workout order",exact=True).click()
        await expect(choice).to_have_count(0)
        assert await page.evaluate("()=>RWDB.get('kv','active')")==after
        assert await page.evaluate("()=>window.__rw.restEnd()")==rest
        assert len(handshakes)==4
        assert not await page.evaluate("()=>JSON.stringify(fixtureCoachEvents).includes('it felt about right')")
        assert not other_calls, other_calls
        assert not errors, errors
        await foreground_dismissal(page)
        await page.goto(BASE+"/#train")
        await page.evaluate("""async()=>{
          const now=Date.now(), s=await RWDB.get('kv','state');
          Object.assign(s.settings,{coachAutoApply:false,guideAutoStart:false,guideEffort:false,restDefault:120});
          await RWDB.put('kv','state',s);
          await RWDB.put('kv','active',{id:'live-explicit-whole-set',name:'One exact review',start:now-10000,swaps:[],
            exercises:[{uid:'bench',exId:'barbell-bench-press',kind:'strength',name:'Barbell bench press',
              target:{sets:2,reps:'8',rest:120},sets:[{id:'one',t:'n'},{id:'next',t:'n'}]}]});
        }""")
        await page.reload()
        await page.goto(BASE+"/#coach")
        # This case exercises the existing ready-at-open auto-start path.
        await page.wait_for_function("()=>window.fixtureCoachReadiness===true")
        await page.get_by_role("button",name="Talk to Coach",exact=True).first.click()
        await expect(page.locator("#liveCoachStatus")).to_contain_text("Connected")
        count=len(handshakes)
        before=await page.evaluate("()=>RWDB.get('kv','active')")
        await tool("beyondrep_review_set","full-set-review",
                   "First set done: eight reps at 135 pounds, this set felt hard, and I had two reps left")
        await expect(review).to_contain_text("8 reps at 135 lb.")
        await expect(review).to_contain_text("2 reps in reserve.")
        await tool("beyondrep_confirm","full-set-model-confirm","yes","heard")
        await page.wait_for_function("()=>fixtureCoachEvents.some(e=>e.item?.call_id==='full-set-model-confirm')")
        assert await page.evaluate("()=>RWDB.get('kv','active')")==before
        await review.get_by_role("button",name="Confirm set",exact=True).click()
        await expect(page.locator("#liveCoachStatus")).to_contain_text("Logged Barbell bench press, set 1")
        after=await page.evaluate("()=>RWDB.get('kv','active')")
        one,neighbor=after["exercises"][0]["sets"]
        assert (one["r"],one["w"],one["feedback"]["effort"],one["rir"])==("8","135","hard",2)
        assert neighbor==before["exercises"][0]["sets"][1] and after["restSource"]["set"]=="one"
        assert len(handshakes)==count
        assert not await page.evaluate("()=>JSON.stringify(fixtureCoachEvents).includes('This set felt hard')")
        assert not other_calls and not errors,(other_calls,errors)
        # Live voice must stage an actual local plan edit and show the exact review.
        await page.get_by_role("button",name="Close",exact=True).click()
        await page.evaluate("""async()=>{
          const state=await RWDB.get('kv','state'), date=new Date();
          date.setDate(date.getDate()+1);
          const start=new Date(+date-date.getTimezoneOffset()*60000).toISOString().slice(0,10);
          const program={id:'live-plan-fixture',name:'Live Coach plan fixture',weeksTotal:1,revisions:[],
            blocks:[{name:'Fixture',weeks:[1],days:[{dow:date.getDay(),name:'Strength',items:[
              {exId:'barbell-bench-press',ex:'Barbell bench press',kind:'main',sets:4,reps:'10',load:'135 lb',rest:120},
              {exId:'dumbbell-curl',ex:'Dumbbell curl',kind:'acc',sets:2,reps:'12',load:'25 lb',rest:60}
            ]}]}]};
          state.activeProgramId=program.id; state.startDate=start; state.pause=null; state.dayOverrides={};
          await RWDB.put('programs',program.id,program);
          await RWDB.put('kv','state',state);
        }""")
        await page.reload()
        await page.wait_for_function("()=>window.fixtureCoachReadiness===true")
        await page.get_by_role("button",name="Talk to Coach",exact=True).first.click()
        await expect(page.locator("#liveCoachStatus")).to_contain_text("Connected")
        read_plan=lambda:page.evaluate("()=>RWDB.get('programs','live-plan-fixture')")
        original=await read_plan()
        workout=await page.evaluate("()=>RWDB.get('kv','active')")
        await tool("beyondrep_change","future-plan-request",
                   "Change all my barbell bench presses to three sets of eight at 185 pounds")
        review_button=page.get_by_role("button",name="Review plan change",exact=True)
        await expect(review_button).to_be_visible()
        assert await read_plan()==original, "staging cannot write the plan"
        await tool("beyondrep_confirm","future-plan-cloud-approval","yes","heard")
        await page.wait_for_function("()=>fixtureCoachEvents.some(e=>e.item?.call_id==='future-plan-cloud-approval')")
        result=await page.evaluate("""()=>JSON.parse(fixtureCoachEvents.find(
          e=>e.item?.call_id==='future-plan-cloud-approval').item.output)""")
        assert result["saved"] is False and await read_plan()==original, result
        await review_button.click()
        await expect(page.locator("#liveCoachStatus")).to_have_count(0)
        save=page.get_by_role("button",name="Save to my plan",exact=True)
        await expect(save).to_have_count(1)
        await expect(save).to_be_focused()
        assert await page.evaluate("()=>fixtureMicStopped")>=1
        await save.click()
        await page.wait_for_function("""async()=>{
          const p=await RWDB.get('programs','live-plan-fixture');
          return p.blocks[0].days[0].items[0].load==='185 lb';
        }""")
        saved=await read_plan()
        bench,curl=saved["blocks"][0]["days"][0]["items"]
        assert (bench["sets"],bench["reps"],bench["load"],bench["rest"])==(3,"8","185 lb",120)
        assert curl==original["blocks"][0]["days"][0]["items"][1]
        assert await page.evaluate("()=>RWDB.get('kv','active')")==workout
        assert not other_calls and not errors,(other_calls,errors)
        await ctx.close()
        await automatic_feedback(browser)
        await disconnected_typed_rest_and_following(browser)
        await disconnected_typed_assisted_set(browser)
        await disconnected_typed_assisted_set(browser,spoken=True)
        await retry_local_set_with_effort(browser)
        for mode in ("prewrite", "held", "false-success"):
            await recover_explicit_live_set_feedback(browser,mode)
        await browser.close()
    print("PASS Live Voice handoff, local set retry and automatic effort guard (mock mic, no paid calls).")

async def disconnected_typed_rest_and_following(browser):
    """Two exact local reads do not leave the old pause mode armed."""
    ctx=await browser.new_context(viewport={"width":390,"height":844},is_mobile=True,has_touch=True,service_workers="block")
    traffic=[]
    async def route(r):
        q=r.request
        if not q.url.startswith(BASE+"/") or q.method!="GET":
            traffic.append((q.method,q.url))
            return await r.abort()
        if q.url.endswith("/api/health"):
            return await r.fulfill(json={"ok":True,"ai":True,"provider":"openai","passcode":False})
        await r.continue_()
    await ctx.route("**/*",route)
    await ctx.add_init_script("""window.fixtureRestFollowMics=0;
      if(navigator.mediaDevices)Object.defineProperty(navigator.mediaDevices,'getUserMedia',{value:()=>{fixtureRestFollowMics++;throw Error('no mic')}});
    """)
    page=await ctx.new_page()
    await page.clock.set_fixed_time("2026-12-07T12:20:00Z")
    await page.goto(BASE+"/#today")
    await page.get_by_role("button",name="Start blank workout",exact=True).wait_for()
    await page.evaluate("""async()=>{
      const s=window.__rw.state.S,n=Date.now();
      Object.assign(s.settings,{coachAutoApply:false,aiConsent:true,aiConsentProvider:'openai',liveVoiceConsent:false,guideAutoStart:false});
      await RWDB.put('kv','state',s);
      await RWDB.put('kv','active',{id:'typed-talk-rest-following',name:'Exact local workout',start:n-15000,swaps:[],
       restEnd:n+120000,restFor:'Barbell bench press',restSource:{exercise:'bench',set:'logged',at:n-5000},
       exercises:[{uid:'bench',name:'Barbell bench press',exId:'barbell-bench-press',kind:'strength',
        target:{sets:2,reps:8,rest:120},sets:[{id:'logged',t:'n',done:true,at:n-5000,r:'8',w:'135',u:'lb',feedback:{note:'Private exact note'}},{id:'open',t:'n',done:false,r:'',w:'',u:'lb'}]},
        {uid:'curl',name:'Dumbbell curl',exId:'dumbbell-curl',kind:'strength',target:{sets:1,reps:8,rest:120},sets:[{id:'curl-open',t:'n',done:false}]}]});
    }""")
    await page.goto(BASE+"/#train")
    await page.reload()
    await page.get_by_role("button",name="Talk to Coach",exact=True).first.click()
    panel=page.get_by_role("dialog",name="Talk to Coach",exact=True)
    field=panel.get_by_role("textbox",name="Command or question",exact=True)
    status=panel.locator("#liveCoachStatus")
    pending=panel.locator("#liveCoachPending")
    async def say(words):
        await field.fill(words)
        await field.press("Enter")
    saved=lambda:page.evaluate("()=>RWDB.get('kv','active')")
    before=await saved()
    await say("Pause rest")
    await expect(pending).to_be_visible()
    await field.fill("How much rest is left, and what exercise follows this exercise?")
    await field.evaluate("node=>node.form.dispatchEvent(new Event('submit',{cancelable:true}))")
    await expect(pending).to_be_visible()
    assert await saved()==before
    await say("How much rest is left, and what exercise follows this exercise?")
    await expect(status).to_contain_text("Rest timer: 120 seconds remaining.")
    await expect(status).to_contain_text("Dumbbell curl")
    await expect(status).not_to_contain_text("Private exact note")
    await expect(pending).to_be_hidden()
    await say("yes")
    await expect(status).to_contain_text("That was just a readback")
    assert await saved()==before
    await say("What exercise follows this exercise, and how much rest is left?")
    await expect(status).to_contain_text("Rest timer: 120 seconds remaining.")
    await expect(status).to_contain_text("Dumbbell curl")
    await say("Skip rest, and what exercise follows this exercise?")
    await expect(status).to_contain_text("Ask separately to change the timer")
    assert await saved()==before
    await say("Pause rest")
    await expect(pending).to_be_visible()
    await pending.get_by_role("button",name="Confirm",exact=True).click()
    await page.wait_for_function("async()=>(await RWDB.get('kv','active'))?.restPausedMs>0")
    after=await saved()
    assert after["restSource"]==before["restSource"] and after["exercises"]==before["exercises"]
    assert not traffic and await page.evaluate("()=>fixtureRestFollowMics===0"),traffic
    await ctx.close()


async def disconnected_typed_assisted_set(browser, spoken=False):
    ctx=await browser.new_context(viewport={"width":390,"height":844},is_mobile=True,has_touch=True,service_workers="block")
    requests=[]
    async def local(r):
        url=r.request.url
        if not url.startswith(BASE+"/") or r.request.method!="GET":
            requests.append((r.request.method,url))
            return await r.abort()
        if url.endswith("/api/health"):
            return await r.fulfill(json={"ok":True,"ai":True,"provider":"openai","passcode":False})
        return await r.continue_()
    await ctx.route("**/*",local)
    await ctx.add_init_script("""
      window.assistedRealCalls=0;window.assistedPosts=[];
      window.RW_NATIVE={guidedCoach:true};
      window.ReactNativeWebView={postMessage:raw=>assistedPosts.push(JSON.parse(raw))};
      navigator.mediaDevices.getUserMedia=()=>{assistedRealCalls++;return new Promise(()=>{});};
    """)
    page=await ctx.new_page()
    if spoken: await page.clock.install()
    errors=[]
    page.on("pageerror",lambda e:errors.append(str(e)))
    await page.goto(BASE+"/#train")
    await page.wait_for_function("()=>window.__rw?.state.S")
    await page.evaluate("""async()=>{
      const s=(await RWDB.get('kv','state'))??window.__rw.state.S;
      Object.assign(s.settings,{coachAutoApply:false,aiConsent:true,aiConsentProvider:'openai',liveVoiceConsent:false,guideAutoStart:false,
        guideEffort:false,guideSpoken:false,units:'lb',restDefault:120,automaticWorkoutReviews:false,announceRecords:false});
      await RWDB.put('kv','state',s);
      const row=id=>({id,t:'n',done:false,w:'',r:'',u:'lb'});
      await RWDB.put('kv','active',{id:'typed-assistance',start:Date.now()-60000,name:'Local assisted workout',swaps:[],
        exercises:[{uid:'pull',exId:'pull-up',name:'Assisted pull-up',kind:'strength',assisted:true,
          target:{sets:2,reps:'8',rest:120},sets:[row('chosen'),row('sibling')]}]});
    }""")
    await page.reload()
    read=lambda:page.evaluate("()=>RWDB.get('kv','active')")
    original=await read()
    await page.get_by_role("button",name="Talk to Coach",exact=True).click()
    panel=page.get_by_role("dialog",name="Talk to Coach")
    status=panel.locator("#liveCoachStatus")
    review=panel.locator("#liveCoachSetReview")
    confirm=review.get_by_role("button",name="Confirm set",exact=True)
    words="first set done, eight reps with forty pounds of assistance"
    async def submit(text):
        await panel.locator("#liveCoachText").fill(text)
        await panel.locator("#liveCoachSend").click()
    if spoken:
        tap=panel.get_by_role("button",name="Tap to speak",exact=True)
        async def listen():
            await tap.click()
            await expect(status).to_contain_text("Listening for one check-in")
            return await page.evaluate("()=>assistedPosts.findLast(m=>m.type==='guidedListen').id")
        async def heard(id,text):
            await page.evaluate("([id,text])=>dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text}}))",[id,text])
        await heard("unmatched-start",words)
        await expect(review).to_be_hidden()
        first=await listen()
        await heard("wrong-id",words)
        await expect(review).to_be_hidden()
        await heard(first,words)
        await expect(review).to_contain_text("Assisted pull-up, set 1: 8 reps with 40 lb of assistance.")
        await heard(first,"first set done, eight reps with sixty pounds of assistance")
        await expect(review).to_contain_text("40 lb of assistance")
        await confirm.evaluate("element=>element.click()")
        await expect(status).to_contain_text("Tap Confirm set")
        assent=await listen()
        await heard(assent,"yes, go ahead")
        await expect(status).to_contain_text("Tap Confirm set")
        assert await read()==original
        await review.get_by_role("button",name="Cancel set review",exact=True).click()
        native_count=await page.evaluate("()=>assistedPosts.filter(m=>m.type==='guidedListen').length")
        await tap.evaluate("element=>element.click()")
        assert await page.evaluate("()=>assistedPosts.filter(m=>m.type==='guidedListen').length")==native_count
        await expect(review).to_be_hidden()
        late=await listen()
        await page.clock.run_for(18100)
        await heard(late,words)
        await expect(review).to_be_hidden()
        assert await read()==original
        focused=await listen()
        await page.evaluate("""()=>{
          let hidden=false;
          Object.defineProperty(document,'hidden',{configurable:true,get:()=>hidden});
          window.assistedVisibility=value=>{hidden=value;document.dispatchEvent(new Event('visibilitychange'));};
          assistedVisibility(true);
        }""")
        await heard(focused,words)
        await page.evaluate("()=>assistedVisibility(false)")
        await expect(review).to_be_hidden()
        assert await read()==original
        accepted=await listen()
        await heard(accepted,words)
        await expect(review).to_contain_text("40 lb of assistance")
        assert await read()==original
        await confirm.click()
        await expect(status).to_contain_text("Logged Assisted pull-up, set 1: 8 reps with 40 lb of assistance.")
        logged=await read()
        row=logged["exercises"][0]["sets"][0]
        assert (row["id"],row["done"],row["r"],row["w"],row["u"])==("chosen",True,"8","40","lb")
        assert logged["exercises"][0]["sets"][1]==original["exercises"][0]["sets"][1]
        assert logged["restEnd"]-row["at"]==120000
        await heard(accepted,words)
        assert await read()==logged
        assert await page.evaluate("()=>assistedRealCalls===0")
        assert not requests and not errors,(requests,errors)
        await ctx.close()
        return
    await submit(words)
    await expect(review).to_contain_text("Assisted pull-up, set 1: 8 reps with 40 lb of assistance.")
    assert await read()==original and await page.evaluate("()=>assistedRealCalls===0&&!assistedPosts.some(m=>m.type==='guidedListen')")
    await confirm.evaluate("button=>button.click()")
    await expect(status).to_contain_text("Tap Confirm set")
    await submit("yes")
    await expect(status).to_contain_text("Tap Confirm set")
    assert await read()==original
    for wrong in ("second set done, eight reps with forty pounds of assistance",
                  "first set done, eight reps with forty kilograms of assistance",
                  "first set done, eight reps with forty pounds assistance"):
        await submit(wrong)
        await expect(review).to_be_hidden()
        await expect(status).to_contain_text("Nothing was logged")
        assert await read()==original
    # The same ordinary tool-facing resolver cannot stage the assisted draft.
    tool=await page.evaluate("text=>liveCoachSetDraft(window.__rw.state.ACTIVE,text)",words)
    assert not tool or not tool.get("summary")
    await submit(words)
    await expect(review).to_be_visible()
    old_confirm=await confirm.element_handle()
    await page.evaluate("""()=>{
      let hidden=false;
      Object.defineProperty(document,'hidden',{configurable:true,get:()=>hidden});
      window.assistedVisibility=value=>{hidden=value;document.dispatchEvent(new Event('visibilitychange'));};
      assistedVisibility(true);
    }""")
    await expect(review).to_be_hidden()
    await old_confirm.evaluate("button=>button.click()")
    await page.evaluate("()=>assistedVisibility(false)")
    assert await read()==original
    await submit(words)
    await expect(review).to_be_visible()
    # A real attempt to enter Live invalidates the disconnected review.
    # Media access here is a held fixture promise; no actual mic or API request.
    await panel.get_by_role("button",name="Start live voice",exact=True).click()
    await expect(review).to_be_hidden()
    await expect(status).to_contain_text("Waiting for microphone access")
    await panel.get_by_role("button",name="End conversation",exact=True).click()
    assert await read()==original
    await submit(words)
    await expect(review).to_be_visible()
    await confirm.click()
    await expect(status).to_contain_text("Logged Assisted pull-up, set 1: 8 reps with 40 lb of assistance.")
    logged=await read()
    row=logged["exercises"][0]["sets"][0]
    assert (row["id"],row["done"],row["r"],row["w"],row["u"])==("chosen",True,"8","40","lb")
    assert logged["exercises"][0]["sets"][1]==original["exercises"][0]["sets"][1]
    assert logged["restEnd"]-row["at"]==120000
    assert await page.evaluate("()=>assistedRealCalls===1&&!assistedPosts.some(m=>m.type==='guidedListen')")
    await panel.get_by_role("button",name="Close",exact=True).click()
    await page.reload()
    assert await read()==logged
    await _finish_tap(page, page.locator('[data-act="finishW"]').first)
    await expect(page.get_by_role("heading",name="Workout complete",exact=True)).to_be_visible()
    saved=await page.evaluate("()=>RWDB.get('sessions','typed-assistance')")
    assert saved["volumeLb"]==0 and saved["prs"]==[] and saved["exercises"][0]["sets"]==[row]
    # Only the intentionally clicked Live start requested the mocked
    # permission. Typed review and save never opened the real/local mic.
    assert await page.evaluate("()=>assistedRealCalls===0")  # reload resets the fixture
    assert not requests and not errors,(requests,errors)
    await ctx.close()

async def retry_local_set_with_effort(browser):
    """A transient local rollback retains one exact review; stale scope never logs."""
    ctx=await browser.new_context(viewport={"width":390,"height":844},is_mobile=True,has_touch=True,service_workers="block")
    requests=[]
    async def route(r):
        if not r.request.url.startswith(BASE+"/"):
            return await r.abort()
        if r.request.url.endswith("/api/health"):
            return await r.fulfill(json={"ok":True,"ai":False,"passcode":False})
        if r.request.method!="GET":
            requests.append(r.request.url)
            return await r.abort()
        return await r.continue_()
    await ctx.route("**/*",route)
    await ctx.add_init_script("""
      window.RW_NATIVE={guidedCoach:true};
      window.retryNative=[];
      window.ReactNativeWebView={postMessage:m=>retryNative.push(JSON.parse(m))};
      window.retryDictate=(id,text)=>dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text}}));
    """)
    page=await ctx.new_page()
    page.set_default_timeout(8000)
    errors=[]
    page.on("pageerror",lambda err:errors.append(str(err)))
    await page.goto(BASE+"/#today")
    await page.get_by_role("button",name="Start blank workout",exact=True).wait_for()
    read=lambda:page.evaluate("()=>Promise.all([RWDB.get('kv','active'),RWDB.all('sessions')])")
    status=page.locator("#liveCoachStatus")
    review=page.locator("#liveCoachSetReview")
    confirm=review.get_by_role("button",name="Confirm set",exact=True)
    retry=review.get_by_role("button",name="Retry saving set",exact=True)
    words="First set done: seven reps at 135 pounds, and it felt about right"

    for mode in ("retry","stale","uncertain"):
        await page.evaluate("""async mode=>{
          const s=(await RWDB.get('kv','state'))??window.__rw.state.S;
          Object.assign(s.settings,{coachAutoApply:false,aiConsent:false,liveVoiceConsent:false,deviceRoutineReadback:false,
            guideAutoStart:false,guideEffort:false,guidedWarmupOffer:false,coachMicMuted:false,
            restDefault:90,units:'lb'});
          await RWDB.put('kv','state',s);
          await RWDB.put('kv','active',{id:'set-retry-'+mode,name:'Local rollback',start:Date.now()-1000,swaps:[],
            exercises:[{uid:'bench',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',
              target:{sets:2,reps:8,rest:90},
              sets:[{id:'entry',t:'n',done:false,w:'',r:'',u:'lb'},{id:'untouched',t:'n',done:false,w:'',r:'',u:'lb'}]}]});
        }""",mode)
        await page.goto(BASE+"/#coach")
        await page.reload()
        await page.get_by_role("button",name="Talk to Coach",exact=True).first.click()
        before=await read()
        await page.get_by_role("button",name="Tap to speak",exact=True).click()
        await page.wait_for_function("()=>retryNative.some(m=>m.type==='guidedListen')")
        await page.evaluate("text=>retryDictate(retryNative.findLast(m=>m.type==='guidedListen').id,text)",words)
        await expect(review).to_contain_text("Barbell bench press, set 1: 7 reps at 135 lb.")
        await expect(review).to_contain_text("Feedback: it felt about right")
        assert await read()==before

        # Reject one actual application CAS *before* it reaches IndexedDB.
        # Count physical successful saves as well as calls, not just UI state.
        await page.evaluate("""mode=>{
          const write=RWDB.compareAndPutActive;
          window.retryWrites={attempted:0,committed:0};
          RWDB.compareAndPutActive=async(expected,draft)=>{
            if(!draft?.exercises?.[0]?.sets?.[0]?.done)return write(expected,draft);
            if(++retryWrites.attempted===1&&mode!=='uncertain')throw Error('transient pre-commit storage failure');
            const saved=await write(expected,draft);
            if(saved)retryWrites.committed++;
            if(mode==='uncertain')throw Error('synthetic lost acknowledgment after durable commit');
            return saved;
          };
        }""",mode)
        await confirm.click()
        if mode=="uncertain":
            await expect(status).to_contain_text("I couldn’t verify the save. Check Train before logging this set again.")
            await expect(review).to_be_hidden()
            await expect(retry).to_have_count(0)
            assert await page.evaluate("()=>retryWrites")=={"attempted":1,"committed":1}
            uncertain=await read()
            assert uncertain[0]["exercises"][0]["sets"][0]["feedback"]["note"]=="it felt about right"
            assert uncertain[0]["exercises"][0]["sets"][1:]==before[0]["exercises"][0]["sets"][1:]
            assert uncertain[1]==before[1]
            await page.reload()
            assert await read()==uncertain
            continue
        await expect(status).to_contain_text("The set wasn’t saved. Your review is still here. Tap Retry saving set.")
        assert await read()==before, "failure changed the set, its rest timer, or History"
        assert await page.evaluate("()=>retryWrites")=={"attempted":1,"committed":0}
        assert not await page.evaluate("()=>retryNative.some(m=>m.type==='restStart')")
        await expect(review).to_be_visible()
        await expect(review).to_contain_text("Barbell bench press, set 1: 7 reps at 135 lb.")
        await expect(review).to_contain_text("Feedback: it felt about right")
        await expect(retry).to_be_enabled()

        if mode=="stale":
            # A competing edit replaces the reviewed set while the local
            # card is open. The old exact draft must not log into either set.
            await page.evaluate("""async()=>{
              const active=await RWDB.get('kv','active');
              active.exercises[0].sets[0]={id:'replacement',t:'n',done:false,w:'95',r:'9',u:'lb'};
              await RWDB.put('kv','active',active);
            }""")
            newer=await read()
            await retry.click()
            await expect(status).to_contain_text("Nothing was logged")
            await expect(review).to_be_hidden()
            assert await read()==newer
            assert (await page.evaluate("()=>retryWrites"))["committed"]==0
            assert not await page.evaluate("()=>retryNative.some(m=>m.type==='restStart')")
            continue

        await retry.click()
        await expect(status).to_contain_text("Logged Barbell bench press, set 1: 7 reps at 135 lb.")
        await expect(review).to_be_hidden()
        assert await page.evaluate("()=>retryWrites")=={"attempted":2,"committed":1}
        after=await read()
        assert after[1]==before[1]
        active=after[0]
        set_row=active["exercises"][0]["sets"][0]
        assert (set_row["id"],set_row["r"],set_row["w"],set_row["u"],set_row["done"])==("entry","7","135","lb",True)
        assert set_row["feedback"]=={"note":"it felt about right","effort":"right","stoppedEarly":False}
        assert not active["exercises"][0].get("feedback")
        assert active["exercises"][0]["sets"][1:]==before[0]["exercises"][0]["sets"][1:]
        assert active["restEnd"]>set_row["at"] and active["restSource"]=={"exercise":"bench","set":"entry","at":set_row["at"]}
        assert await page.evaluate("()=>retryNative.filter(m=>m.type==='restStart').length")==1
        await page.reload()
        assert await read()==after
    assert not requests and not errors,(requests,errors)
    await ctx.close()

async def recover_explicit_live_set_feedback(browser,mode):
    """Only explicitly accepted Live feedback is recoverable when its write remains unverified."""
    ctx=await browser.new_context(viewport={"width":390,"height":844},is_mobile=True,has_touch=True,service_workers="block")
    attempts=[]
    async def local_only(r):
        url=r.request.url
        if not url.startswith(BASE+"/") or r.request.method!="GET":
            attempts.append((r.request.method,url))
            return await r.abort()
        if url.endswith("/api/health"):
            return await r.fulfill(json={"ok":True,"ai":False,"passcode":False})
        return await r.continue_()
    await ctx.route("**/*",local_only)
    await ctx.add_init_script("""window.RW_NATIVE={guidedCoach:true};
      window.exactFeedbackBridge=[]; window.ReactNativeWebView={postMessage:raw=>exactFeedbackBridge.push(JSON.parse(raw))};""")
    page=await ctx.new_page()
    page.set_default_timeout(8000)
    errors=[]
    page.on("pageerror",lambda error:errors.append(str(error)))
    await page.goto(BASE+"/#train")
    await page.wait_for_function("()=>!!window.__rw?.state.S")
    await page.evaluate("""async()=>{
      const s=(await RWDB.get('kv','state'))??window.__rw.state.S,now=Date.now();
      Object.assign(s.settings,{coachAutoApply:false,aiConsent:false,liveVoiceConsent:false,guideAutoStart:false,guideSpoken:false,
        guideEffort:false,deviceRoutineReadback:false,automaticWorkoutReviews:false,restDefault:0});
      await RWDB.put('kv','state',s);
      await RWDB.put('kv','active',{id:'standalone-live-feedback-recovery',name:'Live feedback recovery',start:now-120000,swaps:[],
        exercises:[{uid:'bench',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',
          target:{sets:2,reps:'8',rest:0},sets:[
            {id:'saved-set',t:'n',done:true,at:now-45000,r:'8',w:'135',u:'lb'},
            {id:'unrelated-set',t:'n',done:false,r:'',w:'',u:'lb'}]}]});
    }""")
    await page.goto(BASE+"/#coach")
    await page.reload()
    await page.get_by_role("button",name="Talk to Coach",exact=True).first.click()
    read=lambda:page.evaluate("()=>Promise.all([RWDB.get('kv','active'),RWDB.all('sessions')])")
    before=await read()
    note="Hard after the seventh rep; private fixture note."
    await page.locator("#liveCoachText").fill("Save my last set feedback: "+note)
    await page.locator("#liveCoachSend").click()
    review=page.get_by_role("region",name="Review set feedback")
    await expect(review).to_contain_text(note)
    private_draft=lambda:page.evaluate("()=>window.sessionStorage.getItem('beyondrep.set-feedback-retry.v1')")
    assert await read()==before and await private_draft() is None
    await page.evaluate("""mode=>{
      window.explicitFeedbackWriteCount=0;
      const writer=RWDB.compareAndPutActive;
      RWDB.compareAndPutActive=async(expected,draft)=>{
        if(draft?.exercises?.[0]?.sets?.[0]?.feedback){
          explicitFeedbackWriteCount++;
          if(mode==="held")await new Promise(()=>{window.explicitFeedbackHeld=true;});
          if(mode==="false-success")return true;
          throw Error('synthetic pre-commit failure');
        }
        return writer(expected,draft);
      };
    }""",mode)
    await review.get_by_role("button",name="Save feedback",exact=True).click()
    await page.wait_for_function("()=>explicitFeedbackWriteCount===1")
    status=page.locator("#liveCoachStatus")
    if mode=="held":
        await page.wait_for_function("()=>window.explicitFeedbackHeld===true")
    else:
        await expect(status).to_contain_text("This feedback isn’t saved yet")
    await expect(status).not_to_contain_text("Feedback saved for")
    assert await read()==before and note in (await private_draft() or ""),mode
    assert not await page.evaluate("()=>exactFeedbackBridge.some(m=>m.type==='guidedListen')")
    await page.locator("#liveCoachClose").click()
    await page.goto(BASE+"/#train")
    if mode=="held":
        # No synthetic callback or second Save can release the held writer.
        # Reload abandons it; the explicitly staged private answer remains local.
        await _finish_tap(page, page.locator('[data-act="finishW"]').first)
        await expect(page.locator(".toast")).to_contain_text("Finish the current save first.")
        await expect(page.locator("#discardSetFeedbackDraft")).to_have_count(0)
        assert await read()==before and note in (await private_draft() or "")
        assert await page.evaluate("()=>explicitFeedbackWriteCount")==1
    await page.reload()
    pending=page.get_by_role("button",name="Review Barbell bench press · Set 1",exact=True)
    await expect(pending).to_be_visible()
    assert await read()==before
    await _finish_tap(page, page.locator('[data-act="finishW"]').first)
    editor=page.locator("#exerciseFeedbackForm")
    await expect(editor.locator("textarea")).to_have_value(note)
    assert await read()==before
    await page.evaluate("""()=>{
      const writer=RWDB.compareAndPutActive;
      window.confirmedTrainWrites=0;
      RWDB.compareAndPutActive=async (expected,draft)=>{
        if(draft?.exercises?.[0]?.sets?.[0]?.feedback)confirmedTrainWrites++;
        return writer(expected,draft);
      };
    }""")
    await editor.get_by_role("button",name="Save feedback",exact=True).click()
    await page.wait_for_function("async()=>!!(await RWDB.get('kv','active'))?.exercises[0].sets[0].feedback")
    after=await read()
    assert after[0]["exercises"][0]["sets"][0]["feedback"]["note"]==note
    assert after[0]["exercises"][0]["sets"][1]==before[0]["exercises"][0]["sets"][1]
    assert await page.evaluate("()=>confirmedTrainWrites")==1
    assert not await page.evaluate("()=>exactFeedbackBridge.some(m=>m.type==='guidedListen')")
    assert after[1]==before[1] and attempts==[] and errors==[],(mode,attempts,errors)
    await page.reload()
    await expect(pending).to_have_count(0)
    assert await read()==after
    await ctx.close()

async def foreground_dismissal(page):
    # Use the same app-owned HTMLAudioElement, not a simulated external player.
    # All Live handshakes and the microphone use the existing mock routes.
    await page.goto(BASE + "/#train")
    await page.wait_for_function("()=>Boolean(window.__rw?.state.ACTIVE)")
    await page.evaluate("""async ()=>{
      const st=await RWDB.get('kv','state');
      st.settings.guidedWarmupOffer=false;
      st.settings.guideAutoStart=false;
      st.settings.liveVoiceConsent=false;
      await RWDB.put('kv','state',st);
      const now=Date.now();
      await RWDB.put('kv','active',{id:'dismissal-workout',name:'Coach dismissal workout',
        start:now-20000,restEnd:now+180000,restFor:'Bench',swaps:[],exercises:[{
          uid:'bench',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',
          target:{sets:2,reps:'8',rest:60},sets:[{id:'done',t:'n',w:'95',r:'8',u:'lb',done:true,at:now-1000},
            {id:'next',t:'n',done:false}]}]});
    }""")
    await page.reload()
    music_button=page.get_by_role("button",name="Workout music",exact=True)
    await music_button.click()
    music=page.get_by_role("dialog",name="Workout music")
    clip=io.BytesIO()
    with wave.open(clip,"wb") as wav:
        wav.setnchannels(1)
        wav.setsampwidth(2)
        wav.setframerate(8000)
        wav.writeframes(bytes(16_000 * 45))
    await music.locator("#rwAudioFile").set_input_files(
        {"name":"Dismissal fixture.wav","mimeType":"audio/wav","buffer":clip.getvalue()})
    await music.get_by_role("button",name="Play",exact=True).click()
    await expect(music.get_by_role("status")).to_have_text("Playing: Dismissal fixture.wav")
    await music.get_by_role("button",name="Done",exact=True).click()
    await page.evaluate("""()=>{
      window.fixtureDismissPlayer=fixtureWorkoutPlayers.find(p=>p.src.startsWith('blob:'));
      fixtureDismissPlayer.currentTime=4;
    }""")
    await page.wait_for_function("()=>fixtureDismissPlayer.currentTime>=4")
    coach=page.get_by_role("dialog",name="Talk to Coach")
    before=await page.evaluate("()=>RWDB.get('kv','active')")

    async def hold():
        talk=page.get_by_role("button",name="Talk to Coach",exact=True).first
        if not await talk.is_visible():
            await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}")
        await talk.click()
        start=coach.get_by_role("button",name="Start live voice",exact=True)
        if await start.is_visible():
            await start.click()
        await expect(coach.locator("#liveCoachStatus")).to_contain_text("Connected")
        assert await page.evaluate("()=>fixtureDismissPlayer.paused")
        return await page.evaluate("""()=>({
          src:fixtureDismissPlayer.src, offset:fixtureDismissPlayer.currentTime,
          calls:fixtureDismissPlayer.fixturePlayCalls, stops:fixtureMicStopped
        })""")

    async def expect_release(snapshot, deliberate):
        await expect(coach).to_have_count(0)
        await page.wait_for_function("n=>fixtureMicStopped===n",arg=snapshot["stops"]+1)
        if deliberate:
            await page.wait_for_function("()=>!fixtureDismissPlayer.paused",timeout=3000)
        assert await page.evaluate("""([s,resume])=>fixtureDismissPlayer.src===s.src
          && fixtureDismissPlayer.currentTime>=s.offset
          && fixtureDismissPlayer.paused!==resume
          && fixtureDismissPlayer.fixturePlayCalls===s.calls+Number(resume)""",[snapshot,deliberate])
        assert await page.evaluate("()=>RWDB.get('kv','active')")==before

    snapshot=await hold()
    await page.locator("#sheet").click(position={"x":4,"y":4})
    await expect_release(snapshot,True)
    snapshot=await hold()
    await page.keyboard.press("Escape")
    await expect_release(snapshot,True)
    snapshot=await hold()
    await coach.get_by_role("button",name="Use text",exact=True).click()
    await expect(page.locator("#coachIn")).to_be_visible()
    await expect_release(snapshot,True)

    await page.goto(BASE + "/#train")
    snapshot=await hold()
    await page.evaluate("()=>{location.hash='history';}")
    await expect_release(snapshot,False)
    await page.goto(BASE + "/#train")
    recover=page.get_by_role("button",name="Resume workout music",exact=True)
    await expect(recover).to_be_visible()
    await recover.click()
    await page.wait_for_function("()=>!fixtureDismissPlayer.paused")
    await expect(recover).to_have_count(0)
    snapshot=await hold()
    await page.evaluate("""()=>{
      Object.defineProperty(document,'hidden',{configurable:true,get:()=>true});
      document.dispatchEvent(new Event('visibilitychange'));
    }""")
    await expect(coach.locator("#liveCoachStatus")).to_contain_text("left the foreground")
    await page.evaluate("""()=>{
      delete document.hidden;
      document.dispatchEvent(new Event('visibilitychange'));
    }""")
    await coach.get_by_role("button",name="Close",exact=True).click()
    await expect_release(snapshot,False)
    print("PASS existing local file resumes once on deliberate dismissal, never on route or background teardown.")

async def automatic_feedback(browser,assisted_only=False):
    # Exercise the real Live sheet, Guided target and IndexedDB using a mocked
    # speech bridge. AI traffic is intercepted: a receipt may probe selected
    # cached audio but must never send the athlete’s words or generate speech.
    assisted_case=[("first set done, eight reps with forty pounds of assistance",
                    "Grip slipped on the last rep","Grip slipped on the last rep",None)]
    for automatic, fallback, expected, cache in assisted_case if assisted_only else assisted_case+[
        ("I left my keys in the car", "Grip slipped on the last rep", "Grip slipped on the last rep", None),
        ("It felt cold outside", None, "Last two reps slowed down", None),
        ("Too hard after the seventh rep", None, "Too hard after the seventh rep", "cold"),
        ("Good, but the weight was too light", None, "Good, but the weight was too light", "warm"),
        ("About right", None, "About right", "phone"),
    ]:
        ctx = await browser.new_context(viewport={"width":390,"height":844}, is_mobile=True)
        posts, receipts, general_speech, general_chat = [], [], [], []
        async def route(r):
            if not r.request.url.startswith(BASE+"/"):
                return await r.abort()
            if r.request.url.endswith("/api/health"):
                return await r.fulfill(json={"ok":True,"ai":bool(cache),"provider":"openai"})
            if r.request.url.endswith("/api/guided-voice") and cache:
                body=r.request.post_data_json
                if body["text"]=="Feedback saved.":
                    receipts.append(body)
                    if cache=="warm":
                        return await r.fulfill(body=b"ID3 synthetic cached cue",content_type="audio/mpeg")
                elif body["text"]=="Fixture general coaching reply.":
                    general_speech.append(body)
                    return await r.fulfill(body=b"ID3 synthetic new reply",content_type="audio/mpeg")
                elif not body["text"].startswith(("How did that set feel?", "Barbell bench press. How did that set feel?",
                                                  "Rest is over.", "Next up, Barbell bench press, set 1.")):
                    posts.append(body)
                return await r.fulfill(status=404,json={"error":"Fixture cache miss"})
            if r.request.url.endswith("/api/ai") and cache=="warm":
                general_chat.append(r.request.post_data_json)
                return await r.fulfill(json={"text":"Fixture general coaching reply."})
            if r.request.method == "POST":
                posts.append(r.request.url)
                return await r.abort()
            await r.continue_()
        await ctx.route("**/*",route)
        await ctx.add_init_script("""window.RW_NATIVE={guidedCoach:true};
          window.fixtureLocalTurns=[]; window.fixtureDeviceWords=[]; window.fixtureLivePlayback=[];
          const mediaPlay=HTMLMediaElement.prototype.play;
          HTMLMediaElement.prototype.play=function(){
            if(this.id!=='liveCoachAudio')return mediaPlay.call(this);
            fixtureLivePlayback.push(this.src); setTimeout(()=>this.dispatchEvent(new Event('ended')),0);
            return Promise.resolve();
          };
          window.ReactNativeWebView={postMessage(msg){window.fixtureLocalTurns.push(JSON.parse(msg));}};
          window.SpeechSynthesisUtterance=class{constructor(text){this.text=text;}};
          Object.defineProperty(window,'speechSynthesis',{value:{getVoices(){return[{name:"Installed fixture",lang:"en-US",localService:true}];},cancel(){},
            speak(u){fixtureDeviceWords.push(u.text);setTimeout(()=>u.onend?.(),0);}
          }});
          window.fixtureReply=(id,text)=>dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text}}));
        """)
        page=await ctx.new_page()
        page.set_default_timeout(8000)
        errors=[]
        page.on("pageerror",lambda error:errors.append(str(error)))
        await page.goto(BASE+"/#today")
        blank=page.get_by_role("button",name="Start blank workout",exact=True)
        if cache:
            await blank.wait_for()
            await page.evaluate("""async cache=>{
              const s=window.__rw.state.S;
              Object.assign(s.settings,{coachAutoApply:false,aiConsent:true,aiConsentProvider:'openai',
                liveVoiceConsent:false,guidedWarmupOffer:false,deviceRoutineReadback:cache==='phone'});
              s.voiceEngine='cedar';
              await RWDB.put('kv','state',s);
            }""",cache)
            await page.reload()
        await blank.click()
        await page.get_by_role("button",name="Add exercise",exact=True).click()
        await page.locator("#pickSafe").uncheck()
        await page.locator("#pickQ").fill("Barbell bench press")
        await page.locator('#pickList [data-pick="barbell-bench-press"]').first.click()
        await page.get_by_role("button",name="Add set",exact=True).click()
        await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
        await page.locator("#guideEffort").check()
        await page.locator("#guideEachSetFeedback").check()
        await page.locator("#guideSpoken").check()
        await page.locator("#guideStart").click()
        await page.locator('input[data-in="r"][data-ei="0"][data-si="0"]').fill("8")
        await page.locator('[data-act=doneSet][data-ei="0"][data-si="0"]').click()
        await page.get_by_role("button",name="Talk to Coach").first.click()
        status=page.locator("#liveCoachStatus")
        if cache in ("warm","cold"):
            # The selected question was deliberately unavailable. No
            # surprise phone voice or auto mic; the explicit answer still
            # exercises the same cached receipt policy below.
            await expect(status).to_contain_text("Tap to answer or type your feedback.")
            assert not await page.evaluate("()=>fixtureLocalTurns.some(m=>m.type==='guidedListen')")
            assert not await page.evaluate("()=>fixtureDeviceWords.some(t=>/how did that set feel/i.test(t))")
            await page.get_by_role("button",name="Tap to answer",exact=True).click()
        await expect(status).to_contain_text("Listening for your feedback")
        guided_id=await page.evaluate("()=>fixtureLocalTurns.filter(m=>m.type==='guidedListen').at(-2)?.id")
        if guided_id:
            await page.evaluate("id=>fixtureReply(id,'Too easy')",guided_id)
            await expect(status).to_contain_text("Listening for your feedback")
        auto_id=await page.evaluate("()=>fixtureLocalTurns.findLast(m=>m.type==='guidedListen').id")
        await page.evaluate("([id,text])=>fixtureReply(id,text)",[auto_id,automatic])
        async def recorded():
            return await page.evaluate("async()=> (await RWDB.get('kv','active')).exercises[0].sets.map(s=>s.feedback?.note??null)")
        if automatic != expected:
            await expect(status).to_contain_text("Nothing was saved. Tap to answer or type")
            await page.evaluate("id=>fixtureReply(id,'Too easy')",auto_id)
            assert all(v is None for v in await recorded())
            await expect(page.locator("#liveCoachFeedbackQuestion")).to_contain_text("Set 1 feedback")
            await expect(page.get_by_label("Workout feedback",exact=True)).to_have_value("")
            if fallback:
                if automatic.endswith("of assistance"):
                    await expect(page.locator("#liveCoachSetReview")).to_be_hidden()
                    await page.get_by_role("button",name="Tap to answer",exact=True).click()
                    await expect(status).to_contain_text("Listening for your feedback")
                    await page.evaluate("text=>fixtureReply(fixtureLocalTurns.findLast(m=>m.type==='guidedListen').id,text)",automatic)
                    await expect(status).to_contain_text("Nothing was logged")
                    await expect(page.locator("#liveCoachSetReview")).to_be_hidden()
                    assert all(v is None for v in await recorded())
                n=await page.evaluate("()=>fixtureLocalTurns.filter(m=>m.type==='guidedListen').length")
                await page.get_by_role("button",name="Tap to answer",exact=True).click()
                await page.wait_for_function("n=>fixtureLocalTurns.filter(m=>m.type==='guidedListen').length>n",arg=n)
                await page.evaluate("text=>fixtureReply(fixtureLocalTurns.findLast(m=>m.type==='guidedListen').id,text)",fallback)
            else:
                await page.get_by_label("Workout feedback",exact=True).fill(expected)
                await page.get_by_role("button",name="Save feedback",exact=True).click()
        await expect(status).to_contain_text("Saved feedback for Barbell bench press, set 1.")
        notes=await recorded()
        assert notes[0]==expected and all(v is None for v in notes[1:]),notes
        if cache:
            await expect(page.get_by_role("button",name="Tap to speak",exact=True)).to_be_enabled()
            if cache=="phone":
                await page.wait_for_function("()=>fixtureDeviceWords.includes('Feedback saved.')")
                assert not receipts
            else:
                assert len(receipts)==1 and receipts[0].get("cacheOnly") is True,receipts
                assert receipts[0]["voice"]=="cedar" and expected not in json.dumps(receipts),receipts
                assert "Feedback saved." not in await page.evaluate("()=>fixtureDeviceWords")
            assert len(await page.evaluate("()=>fixtureLivePlayback"))==(1 if cache=="warm" else 0)
            if cache=="warm":
                assert await page.evaluate("async()=> (await RWDB.get('kv','active')).exercises[0].sets[0].feedback.effort")=="easy"
                snapshot=await page.evaluate("()=>RWDB.get('kv','active')")
                calls_before=(len(general_chat),len(general_speech),len(receipts))
                await page.locator("#liveCoachText").fill("How many reps did I record for set 1 of Barbell bench press?")
                await page.locator("#liveCoachSend").click()
                await expect(status).to_contain_text("Logged 8 reps for Barbell bench press, set 1.")
                assert expected not in await status.inner_text()
                assert await page.evaluate("()=>RWDB.get('kv','active')")==snapshot
                assert (len(general_chat),len(general_speech),len(receipts))==calls_before
                # General, explicit paid-capable speech still uses its original
                # generation path (mocked response here, no provider egress).
                n=await page.evaluate("()=>fixtureLocalTurns.length")
                await page.get_by_role("button",name="Tap to speak",exact=True).click()
                await page.wait_for_function("n=>fixtureLocalTurns.length>n",arg=n)
                await page.evaluate("()=>fixtureReply(fixtureLocalTurns.findLast(m=>m.type==='guidedListen').id,'How can I improve my foot placement?')")
                await expect(status).to_contain_text("Fixture general coaching reply.")
                await page.wait_for_function("()=>fixtureLivePlayback.length===2")
                assert len(general_chat)==1 and len(general_speech)==1,general_speech
                assert not general_speech[0].get("cacheOnly")
        assert not posts and not errors,(posts,errors)
        await ctx.close()

asyncio.run(main())
