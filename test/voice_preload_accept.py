"""Chromium acceptance for preloaded recurring Coach audio (RW-VOICE.17). Voice requests are stubbed; synthetic data."""
import asyncio, json, os
from collections import Counter
from playwright.async_api import async_playwright, expect
BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
CHROMIUM = os.environ.get("REPWRIGHT_CHROMIUM")
SET_Q = "How did that set feel? Too easy, about right, too hard, or say skip."

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=CHROMIUM)
        ctx = await browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
        texts = []; lookups = []
        async def route(r):
            url = r.request.url
            if not url.startswith(BASE + "/"): return await r.abort()
            if url.endswith("/api/health"):
                return await r.fulfill(json={"ok":True,"ai":True,"passcode":True,"model":"fixture","provider":"openai","reports":False,"guidedCueLookup":True})
            if url.endswith("/api/guided-voice"):
                body=json.loads(r.request.post_data)
                if body.get("cacheOnly"):
                    lookups.append(body["text"])
                    if body["text"]!=SET_Q: return await r.fulfill(status=404,json={"error":"No cached cue."})
                else: texts.append(body["text"])
                return await r.fulfill(status=200, body=b"ID3fixture", headers={"content-type":"audio/mpeg"})
            await r.continue_()
        await ctx.route("**/*", route)
        page = await ctx.new_page(); page.set_default_timeout(8000)
        errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
        await page.goto(BASE)
        await page.evaluate("""async () => { const S = window.__rw.state.S;
          Object.assign(S.settings, {aiPass:'fixture', aiConsent:true, aiConsentProvider:'openai', guideSpoken:true, midWorkoutFeedback:true,guideEffort:true,guideEachSetFeedback:true, readinessCheckIn:false});
          await window.RWDB.put('kv','state',S); }""")
        await page.reload(); await page.wait_for_timeout(500)
        await page.get_by_role("button", name="Start blank workout", exact=True).click()
        await page.get_by_role("button", name="Add exercise", exact=True).click()
        await page.locator("#pickSafe").uncheck()
        await page.locator("#pickQ").fill("Barbell bench press")
        await page.locator('#pickList [data-pick="barbell-bench-press"]').first.click()
        await page.get_by_role("button",name="Add set",exact=True).click()
        await page.get_by_role("button",name="Add set",exact=True).click()
        await page.wait_for_timeout(300)
        if not await page.evaluate("() => !!document.querySelector('#guidedStatus')"):
            await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
            if await page.locator("#guideSpoken").count(): await page.locator("#guideSpoken").check()
            if await page.locator("#guideStart").count(): await page.locator("#guideStart").click()
        await page.wait_for_timeout(6000)   # preload starts a few seconds after the first cue
        lines = await page.evaluate("() => RWGuided.recurringCues")
        counts = Counter(lookups + texts)
        missing = [l for l in lines if counts[l] != 1]
        assert not missing, (missing, texts)

        asked = []
        # Completing two sets asks "How did that set feel?" twice; its audio comes from memory, not a new request.
        for si in (0, 1):
            await page.locator(f'input[data-ei="0"][data-si="{si}"][data-in="w"]').fill("135")
            await page.locator(f'input[data-ei="0"][data-si="{si}"][data-in="r"]').fill("8")
            await page.locator(f'[data-act=doneSet][data-ei="0"][data-si="{si}"]').click()
            await page.wait_for_timeout(1200)
            asked.append(await page.evaluate("() => document.querySelector('#guidedStatus')?.textContent || window.__rwGuideStatus || ''"))
            skip = page.get_by_role("button", name="Skip", exact=True)
            if await skip.count(): await skip.first.click()
        status = await page.evaluate("() => document.querySelector('#guidedStatus')?.textContent || ''")
        assert Counter(texts)[SET_Q] == 0, (Counter(texts)[SET_Q], status)
        assert asked == [SET_Q, SET_Q], asked   # the question was really asked after each set
        # Personal lines (exercise names, loads) are never part of the preload list.
        assert not any("Barbell" in l or "135" in l for l in lines)
        assert not errors, errors
        await ctx.close()
        await quiet_live_handoff(browser)
        await quiet_live_handoff(browser,resume_mode="recover")
        await quiet_live_handoff(browser,resume_mode="cancel")
        for mode in ("same", "changed", "held-change"):
            await quiet_live_handoff(browser,resume_mode="recover",native_receipt=mode)
        await quiet_live_handoff(browser,resume_mode="recover",native_receipt="same",resume_interleave="redraw")
        for displacement in ("away","changed"):
            await quiet_live_handoff(browser,resume_mode="recover",resume_interleave=displacement)
        await failed_checkin_voice(browser)
        for mode in ("denied", "cold-success", "device", "device-busy", "device-write-denied", "denied-final", "denied-offline"):
            await selected_heart_checkin(browser,mode)
        await final_effort_never_generates_audio(browser)
        await final_effort_never_generates_audio(browser,after_offline="nonfinal")
        await final_effort_never_generates_audio(browser,after_offline="final")
        await final_effort_never_generates_audio(browser,after_offline="switched")
        await final_effort_never_generates_audio(browser,after_offline="nonfinal",decode_change=True)
        await final_effort_never_generates_audio(browser,after_offline="final",decode_change=True)
        await final_effort_never_generates_audio(browser,panel_handoff="online")
        await final_effort_never_generates_audio(browser,panel_handoff="offline")
        await final_effort_never_generates_audio(browser,panel_handoff="close-during-playback")
        await final_effort_never_generates_audio(browser,after_offline="final",undo_feedback="listening")
        await final_effort_never_generates_audio(browser,after_offline="final",undo_feedback="loading")
        await final_effort_never_generates_audio(browser,private_review="blocked")
        await final_effort_never_generates_audio(browser,private_review="allowed")
        await browser.close()
    print("PASS Chromium 390px: generic Coach prefetch uses cache-only requests; cold clips add no generation and warm cues replay locally")

async def final_effort_never_generates_audio(browser,*,after_offline=None,panel_handoff=None,undo_feedback=None,private_review=None,decode_change=False):
    """A cache miss still offers exact written feedback without paid synthesis."""
    for warmed in ((True,) if after_offline=="switched" or panel_handoff=="close-during-playback" or undo_feedback or private_review or decode_change else (True, False)):
        ctx=await browser.new_context(viewport={"width":390,"height":844},is_mobile=True,service_workers="block")
        await ctx.add_init_script("""
          window.RW_NATIVE={guidedCoach:true};
          window.effortBridge=[];window.effortAudio=[];window.effortPlayed=[];window.effortPhone=[];
          window.ReactNativeWebView={postMessage(raw){effortBridge.push(JSON.parse(raw))}};
          window.SpeechSynthesisUtterance=class{constructor(text){this.text=text;}};
          Object.defineProperty(window,'speechSynthesis',{value:{getVoices(){return[{name:'Fixture',lang:'en-US',localService:true}]},
            cancel(){},speak(u){effortPhone.push(u.text);u.onend?.();}}});
          window.AudioContext=class{state='running';destination={};currentTime=0;
            resume(){return Promise.resolve();}
            decodeAudioData(buf){
              const fixtureTag=new TextDecoder().decode(buf), value={duration:.01,fixtureTag};
              effortAudio.push(fixtureTag);
              if(window.holdEffortDecode)return new Promise(resolve=>{window.releaseEffortDecode=()=>resolve(value)});
              return Promise.resolve(value);
            }
            createBufferSource(){return{connect(){},disconnect(){},stop(){},start(){if(this.buffer?.fixtureTag)effortPlayed.push(this.buffer.fixtureTag);queueMicrotask(()=>this.onended?.());}};}
          };
        """)
        voices=[]; errors=[]; preloaded=asyncio.Event(); preload_tail_seen=asyncio.Event()
        preload_tail=None
        overall="How did that exercise feel overall? Tell me what went well or why you stopped, or say skip."
        async def route(r):
            url=r.request.url.split("?")[0]
            if not url.startswith(BASE+"/"): return await r.abort()
            if url.endswith("/api/health"):
                return await r.fulfill(json={"ok":True,"ai":True,"passcode":True,"provider":"openai","guidedCueLookup":True})
            if url.endswith("/api/guided-voice"):
                body=r.request.post_data_json
                voices.append((body["text"],body.get("cacheOnly",False),body["voice"]))
                if {SET_Q,overall}.issubset({txt for txt,cached,voice in voices if cached and voice=="coral"}): preloaded.set()
                if body.get("cacheOnly") is True and body["voice"]=="coral" and body["text"]==preload_tail:
                    preload_tail_seen.set()
                if warmed and body.get("cacheOnly") and body["text"] in (SET_Q,overall):
                    return await r.fulfill(body=b"fixture-selected-coral",headers={"content-type":"audio/mpeg"})
                return await r.fulfill(status=404,json={"error":"Synthetic cache miss"})
            if r.request.method!="GET": return await r.abort()
            await r.continue_()
        await ctx.route("**/*",route)
        page=await ctx.new_page()
        page.set_default_timeout(8000)
        page.on("pageerror",lambda err:errors.append(str(err)))
        await page.clock.install()
        await page.goto(BASE+"/#today")
        await page.get_by_role("button",name="Start blank workout",exact=True).wait_for()
        await page.evaluate("""async mode=>{
          const s=window.__rw.state.S, now=Date.now(), more=mode==='nonfinal'||mode==='switched';
          s.voiceEngine='coral';s.voiceStyle='calm';
          Object.assign(s.settings,{aiPass:'fixture',aiConsent:true,aiConsentProvider:'openai',guideSpoken:true,
              midWorkoutFeedback:true,guideEffort:true,guideEachSetFeedback:true,guideAutoStart:false,guidedWarmupOffer:false,deviceRoutineReadback:false,deviceVoiceFallback:mode===null});
          await RWDB.put('kv','state',s);
          await RWDB.put('kv','active',{id:'final-effort-audio',start:now-5000,name:'Workout cue fixture',swaps:[],
            exercises:[{uid:'bench',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',
              target:{sets:more?2:1,reps:8,rest:90},sets:[{id:'set',t:'n',r:'8',w:'135',u:'lb'},
                ...(more?[{id:'later',t:'n',r:'8',w:'135',u:'lb'}]:[])]}]});
        }""",after_offline)
        await page.goto(BASE+"/#train")
        await page.reload()
        await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
        await page.locator("#guideSpoken").check()
        if private_review:
            preload_tail=await page.evaluate("()=>RWGuided.recurringCues.at(-1)")
            await page.locator("#guideEffort").uncheck()
            await page.locator("#guideConfirmationMic").check()
            await page.evaluate("""mode=>{
              const settings=window.__rw.state.S.settings;
              settings.deviceRoutineReadback=settings.deviceVoiceFallback=mode==='allowed';
            }""",private_review)
        else:
            await page.locator("#guideEffort").check()
            await page.locator("#guideEachSetFeedback").check()
        await page.locator("#guideStart").click()
        await page.clock.run_for(7000)
        try: await asyncio.wait_for(preloaded.wait(),timeout=6)
        except TimeoutError: raise AssertionError(voices) from None
        if private_review:
            # Recurring cache lookups are sequential and the first two do not
            # prove that the generic preload stopped issuing requests. Wait
            # for its final lookup before counting the private review's calls.
            try: await asyncio.wait_for(preload_tail_seen.wait(),timeout=8)
            except TimeoutError: raise AssertionError(voices) from None
        await page.clock.run_for(200)
        await page.evaluate("async()=>{await armWorkoutAudio(true);window.effortPhone=[];window.effortAudio=[];effortPlayed.length=0}")
        if private_review:
            before=await page.evaluate("()=>RWDB.get('kv','active')")
            voice_count=len(voices)
            await page.get_by_role("button",name="Type check-in",exact=True).click()
            checkin=page.get_by_role("dialog",name="Coach check-in")
            await checkin.locator("#guideInput").fill("I did 8 reps at 95 pounds, and it felt hard")
            await checkin.get_by_role("button",name="Send",exact=True).click()
            confirm=page.locator('[data-act="guideConfirm"]')
            await expect(confirm).to_be_visible()
            if private_review=="allowed":
                await expect(page.locator("#guidedStatus")).to_contain_text("Listening for confirm or cancel")
                assert await page.evaluate("()=>effortPhone.some(x=>x.includes('Feedback for this set'))")
                assert await page.evaluate("()=>effortBridge.filter(x=>x.type==='guidedListen').length")==1
            else:
                await page.clock.run_for(150)
                await expect(page.locator("#guidedStatus")).to_contain_text("Feedback for this set")
                assert await page.evaluate("()=>[effortPhone,effortBridge.filter(x=>x.type==='guidedListen')]")==[[],[]]
            assert await page.evaluate("()=>RWDB.get('kv','active')")==before
            assert len(voices)==voice_count,voices[voice_count:]
            await confirm.click()
            await page.wait_for_function("async()=>(await RWDB.get('kv','active')).exercises[0].sets[0].done===true")
            row=await page.evaluate("async()=>(await RWDB.get('kv','active')).exercises[0].sets[0]")
            assert (row["r"],row["w"],row["feedback"]["effort"])==("8","95","hard"),row
            assert not errors,errors
            await ctx.close()
            continue
        if after_offline:
            calls_before=list(voices)
            await page.evaluate("""()=>{
              const fetchBeforeDrop=window.fetch;window.afterDropVoice=[];window.healthDropSettled=false;
              window.fetch=(input,opts)=>{
                const url=String(input?.url??input);
                if(url.includes('/api/guided-voice'))afterDropVoice.push(JSON.parse(opts?.body||'{}'));
                if(url.includes('/api/health')){
                  window.healthDropSettled=true;
                  return Promise.reject(new TypeError('Fixture: connection unavailable after disconnect'));
                }
                return fetchBeforeDrop(input,opts);
              };
              effortBridge.length=0;
              window.dispatchEvent(new Event('offline'));
            }""")
            await ctx.set_offline(True)
            await page.wait_for_function("()=>navigator.onLine===false")
            if after_offline=="switched":
                # A previously warmed Coral clip must not speak for a new choice.
                await page.evaluate("()=>window.__rw.state.S.voiceEngine='cedar'")
            if after_offline=="final":
                # A resumed tab can recheck health even when its connection is still broken.
                await page.evaluate("()=>window.dispatchEvent(new Event('online'))")
                await page.wait_for_function("()=>window.healthDropSettled===true")
                await expect(page.locator("#netDot")).to_be_visible()
        if undo_feedback=="loading" or decode_change:
            await page.evaluate("()=>{window.holdEffortDecode=true}")
        await page.locator('[data-act=doneSet][data-ei="0"][data-si="0"]').click()
        status=page.locator("#guidedStatus")
        if decode_change:
            await page.wait_for_function("()=>typeof window.releaseEffortDecode==='function'")
            saved=await page.evaluate("()=>RWDB.get('kv','active')")
            await page.evaluate("()=>{window.__rw.state.S.voiceEngine='cedar';window.releaseEffortDecode()}")
            fallback=("Tap Voice check-in or type how this set or exercise felt." if after_offline=="nonfinal"
                      else "Tap Type check-in to answer or skip this final set.")
            await expect(status).to_contain_text(fallback)
            assert await page.evaluate("()=>effortAudio")==["fixture-selected-coral"]
            audio_mic_traffic=await page.evaluate("()=>[effortPlayed,effortPhone,effortBridge.filter(m=>m.type==='guidedListen'),afterDropVoice]")
            assert audio_mic_traffic==[[],[],[],[]],audio_mic_traffic
            assert await page.evaluate("()=>RWDB.get('kv','active')")==saved
            assert not errors,errors
            await ctx.close()
            continue
        if undo_feedback:
            if undo_feedback=="listening":
                await expect(status).to_contain_text("Listening for your feedback")
                assert await page.evaluate("()=>effortPlayed")==["fixture-selected-coral"]
            else:
                await page.wait_for_function("()=>typeof window.releaseEffortDecode==='function'")
                assert await page.evaluate("()=>effortPlayed")==[]
            saved=await page.evaluate("()=>RWDB.get('kv','active')")
            assert saved["restEnd"]>saved["exercises"][0]["sets"][0]["at"]
            heard=await page.evaluate("()=>effortBridge.filter(x=>x.type==='guidedListen')")
            assert len(heard)==int(undo_feedback=="listening")
            offset=await page.evaluate("()=>effortBridge.length")
            await page.get_by_role("button",name="Undo",exact=True).click()
            await expect(page.get_by_text("Set change undone.",exact=True)).to_be_visible()
            stored=await page.evaluate("()=>RWDB.get('kv','active')")
            assert not stored["exercises"][0]["sets"][0].get("done") and not stored.get("restEnd")
            changes=await page.evaluate("offset=>effortBridge.slice(offset).map(m=>m.type)",offset)
            assert "restCancel" in changes
            if heard:
                assert "guidedStop" in changes,changes
                await page.evaluate("""id=>dispatchEvent(new CustomEvent('rw-guided-result',
                    {detail:{id,text:'This set felt hard'}}))""",heard[0]["id"])
            else:
                await page.evaluate("()=>window.releaseEffortDecode()")
            await page.clock.run_for(250)
            await expect(status).to_contain_text("Feedback check-in closed")
            assert await page.evaluate("()=>RWDB.get('kv','active')")==stored
            assert await page.evaluate("()=>effortPlayed.length")==int(undo_feedback=="listening")
            assert await page.evaluate("()=>[effortPhone,afterDropVoice,effortBridge.filter(m=>m.type==='guidedListen')]")==[[],[],heard]
            assert not errors,errors
            await ctx.close()
            continue
        if panel_handoff:
            if warmed:
                await expect(status).to_contain_text("Listening for your feedback")
            else:
                await expect(status).to_contain_text("Tap Type check-in to answer or skip this final set.")
            if panel_handoff=="offline":
                await ctx.set_offline(True)
                await page.evaluate("()=>window.dispatchEvent(new Event('offline'))")
                await page.wait_for_function("()=>navigator.onLine===false")
            before=await page.evaluate("()=>[effortPlayed.length,effortBridge.filter(m=>m.type==='guidedListen').length]")
            voice_count=len(voices)
            if panel_handoff=="close-during-playback":
                await page.evaluate("()=>{window.holdEffortDecode=true}")
            await page.get_by_role("button",name="Talk to Coach",exact=True).first.click()
            panel=page.get_by_role("dialog")
            await expect(panel.locator("#liveCoachFeedbackQuestion")).to_contain_text("How did that set feel?")
            if panel_handoff=="close-during-playback":
                await page.wait_for_function("()=>!!window.releaseEffortDecode")
                await panel.get_by_role("button",name="Close",exact=True).click()
                await expect(panel).to_have_count(0)
                await page.evaluate("()=>window.releaseEffortDecode()")
                await page.clock.run_for(200)
                assert await page.evaluate("""()=>[effortPlayed.length,
                  effortBridge.filter(m=>m.type==='guidedListen').length,effortPhone]""")==[*before,[]]
                assert voices[voice_count:]==[] and not errors,voices
                await ctx.close()
                continue
            await expect(panel.locator("#liveCoachStatus")).to_contain_text(
                "Listening for your feedback" if warmed else "Tap to answer or type your feedback")
            played,listens,phone=await page.evaluate("()=>[effortPlayed,effortBridge.filter(m=>m.type==='guidedListen'),effortPhone]")
            assert played==["fixture-selected-coral"]*(before[0]+int(warmed))
            assert len(listens)==before[1]+int(warmed) and not phone
            assert voices[voice_count:]==[] and not errors,voices
            await panel.get_by_role("button",name="Close",exact=True).click()
            await expect(panel).to_have_count(0)
            assert await page.evaluate("()=>effortBridge.filter(m=>m.type==='guidedListen').length")==len(listens)
            assert not await page.evaluate("async()=>!!(await RWDB.get('kv','active')).exercises[0].sets[0].feedback")
            await ctx.close()
            continue
        if after_offline:
            if warmed and after_offline!="switched":
                await expect(status).to_contain_text("Listening for your feedback")
                assert await page.evaluate("()=>effortPlayed")==["fixture-selected-coral"]
                assert await page.evaluate("()=>effortBridge.filter(m=>m.type==='guidedListen').length")==1
            else:
                fallback="Tap Voice check-in or type how this set or exercise felt." if after_offline in ("nonfinal","switched") else "Tap Type check-in to answer or skip this final set."
                await expect(status).to_contain_text(fallback)
                assert not await page.evaluate("()=>effortPlayed.length || effortBridge.some(m=>m.type==='guidedListen')")
            rows=await page.evaluate("async()=>(await RWDB.get('kv','active')).exercises[0].sets")
            assert rows[0]["done"] and not rows[0].get("feedback")
            if after_offline in ("nonfinal","switched"): assert not rows[1].get("done")
            phone,requests=await page.evaluate("()=>[effortPhone,afterDropVoice]")
            # Cache-only fetches enqueued before the browser's disconnect can
            # reach the route callback later, but nothing may start after it.
            pending_lookups=voices[len(calls_before):]
            assert not phone and not requests and all(cache for _,cache,_ in pending_lookups) and not errors,(after_offline,warmed,phone,requests,pending_lookups,errors)
            await ctx.close()
            continue
        if warmed:
            await expect(status).to_contain_text("Listening for your feedback")
            assert await page.evaluate("()=>effortAudio")==["fixture-selected-coral"]
            await page.evaluate("""()=>{const id=effortBridge.findLast(x=>x.type==='guidedListen').id;
              dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text:'skip'}}))}""")
            await page.wait_for_function("()=>effortBridge.filter(x=>x.type==='guidedListen').length===2")
            assert await page.evaluate("()=>effortAudio")==["fixture-selected-coral","fixture-selected-coral"]
        else:
            await expect(status).to_contain_text("Tap Type check-in to answer or skip this final set.")
            assert await page.evaluate("()=>effortAudio")==[]
            assert not await page.evaluate("()=>effortBridge.some(x=>x.type==='guidedListen')")
        assert not await page.evaluate("()=>effortPhone")
        assert all(cache for text,cache,_ in voices if text in (SET_Q,overall)),voices
        assert not errors,errors
        await ctx.close()

async def quiet_live_handoff(browser,*,resume_mode=None,native_receipt=None,resume_interleave=None):
    # No native speech bridge: use normal browser controls, stubbed WebRTC
    # microphone, and Audio playback that records only the chosen clip bytes.
    ctx=await browser.new_context(viewport={"width":390,"height":844},is_mobile=True,
                                  has_touch=True,service_workers="block")
    await ctx.add_init_script("""window.voiceClips=[]; window.phoneWords=[];
      window.micCalls=0;window.micStops=0;
      const track=new EventTarget();
      Object.assign(track,{enabled:true,readyState:'live',stop(){window.micStops++;this.readyState='ended'}});
      Object.defineProperty(navigator.mediaDevices,'getUserMedia',{value:async()=>{
        window.micCalls++;
        return {getTracks:()=>[track],getAudioTracks:()=>[track]};
      }});
      window.RTCPeerConnection=class{
        constructor(){window.handoffPeer=this;}
        addTrack(){} createDataChannel(){return this.channel={send(){},close(){}};}
        async createOffer(){return {sdp:'mock offer'}}
        async setLocalDescription(offer){this.localDescription=offer;}
        async setRemoteDescription(){this.channel.onopen();}
        close(){}
      };
      const clips=new Map(), create=URL.createObjectURL.bind(URL);
      URL.createObjectURL=blob=>{const url=create(blob);clips.set(url,blob);return url;};
      HTMLMediaElement.prototype.play=async function(){
        const blob=clips.get(this.src);
        if(blob)voiceClips.push(await blob.text());
      };
      Object.defineProperty(window,'speechSynthesis',{value:{getVoices:()=>[{name:'Device fixture',lang:'en-US',localService:true}],
        cancel(){},speak(u){phoneWords.push(u.text);u.onend?.();}}});
    """)
    requested=[]; unexpected=[]; handshakes=[]
    async def route(r):
        url=r.request.url.split("?")[0]
        if not url.startswith(BASE+"/"):
            return await r.abort()
        if url.endswith("/api/health"):
            return await r.fulfill(json={"ok":True,"ai":True,"passcode":True,"provider":"openai","guidedCueLookup":True})
        if url.endswith("/api/guided-voice"):
            body=r.request.post_data_json
            requested.append(body)
            if body.get("cacheOnly") is not True:
                unexpected.append(body)
                return await r.abort()
            if body["text"]=="Set logged." and body["voice"]=="coral" and body["style"]=="calm":
                return await r.fulfill(body=b"ID3-selected-coral-ack",headers={"content-type":"audio/mpeg"})
            return await r.fulfill(status=404,json={"error":"Fixture cache miss"})
        if url.endswith("/api/live-coach"):
            handshakes.append(r.request.post_data_json if r.request.headers.get("content-type")=="application/json" else r.request.post_data)
            return await r.fulfill(body="mock-answer")
        if r.request.method=="POST":
            unexpected.append(url)
            return await r.abort()
        await r.continue_()
    await ctx.route("**/*",route)
    page=await ctx.new_page()
    page.set_default_timeout(8000)
    errors=[]
    page.on("pageerror",lambda error:errors.append(str(error)))
    await page.clock.install()
    await page.goto(BASE)
    await page.get_by_role("button",name="Start blank workout",exact=True).wait_for()
    await page.evaluate("""async()=>{
      const s=window.__rw.state.S,now=Date.now();
      s.voiceStyle='calm';s.voiceEngine='coral';
      Object.assign(s.settings,{aiPass:'fixture',aiConsent:true,aiConsentProvider:'openai',liveVoiceConsent:false,
        guideSpoken:true,guideEffort:false,guideAutoStart:false,guidedWarmupOffer:false,
        deviceRoutineReadback:false,deviceVoiceFallback:true,restDefault:30});
      await RWDB.put('kv','state',s);
      await RWDB.put('kv','active',{id:'local-handoff',name:'Selected voice handoff',start:now-10000,
        restEnd:now+25000,restFor:'Barbell bench press',swaps:[],
        exercises:[{uid:'bench',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',
          target:{sets:2,reps:'8',rest:30},sets:[{id:'first',t:'n',done:true,at:now-9000,r:'8',w:'130',u:'lb'},
            {id:'next',t:'n',r:'',w:'',u:'lb'}]}]});
    }""")
    await page.goto(BASE+"/#train")
    await page.reload()
    await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
    await page.locator("#guideSpoken").check()
    await page.locator("#guideEffort").uncheck()
    await page.locator("#guideStart").click()
    if resume_mode:
        await expect(page.get_by_role("button",name="End guidance",exact=True)).to_be_visible()
        await page.reload()
        active=await page.evaluate("()=>RWDB.get('kv','active')")
        resume=page.get_by_role("button",name="Resume Guided Coach",exact=True)
        await resume.wait_for()
        if resume_interleave:
            await page.wait_for_function("()=>window.__brLaunch?.isReady()===true")
            await page.evaluate("""()=>{
              const old=RWDB.get, snapshot=JSON.stringify(window.__rw.state.ACTIVE);
              const resume=document.querySelector('[data-act=guideResume]');
              const gate=new Promise(resolve=>window.releaseResume=resolve);
              RWDB.get=async function(store,key){
                if(store==='kv'&&key==='active'){
                  RWDB.get=old;
                  window.resumeReadStarted=true;
                  await gate;
                }
                return old.apply(this,arguments);
              };
              window.checkResume=()=>[resume.isConnected,snapshot===JSON.stringify(window.__rw.state.ACTIVE)];
            }""")
        await resume.click()
        if resume_interleave:
            await page.wait_for_function("()=>window.resumeReadStarted===true")
            if resume_interleave=="away":
                # Even a return to the same Train URL does not revive this tap.
                await page.evaluate("()=>{location.hash='today'}")
                await page.wait_for_function("()=>location.hash==='#today'&&!document.querySelector('[data-act=guideResume]')")
                await page.evaluate("()=>{location.hash='train'}")
                await resume.wait_for()
            else:
                await page.evaluate("()=>render()")
            assert await page.evaluate("()=>checkResume()")==[False,True]
            expected=active
            if resume_interleave=="changed":
                expected={**active,"name":"Different saved workout revision"}
                await page.evaluate("(row)=>RWDB.put('kv','active',row)",expected)
            await page.evaluate("()=>releaseResume()")
            if resume_interleave in ("away","changed"):
                if resume_interleave=="changed":
                    await expect(page.get_by_text("Couldn’t verify the active workout for Guided Coach.",exact=False)).to_be_visible()
                await page.clock.run_for(500)
                await expect(page.locator("#guidedStatus")).to_have_count(0)
                assert await page.evaluate("()=>RWDB.get('kv','active')")==expected
                assert await page.evaluate("()=>[voiceClips,phoneWords,micCalls]")==[[],[],0]
                assert not requested and not handshakes and not unexpected and not errors
                await ctx.close()
                print(f"PASS stale Guided Resume tap does not start guidance: {resume_interleave}")
                return
        await expect(page.locator("#guidedStatus")).to_contain_text("Your rest timer is running")
        await page.clock.fast_forward(1000)
        assert not requested and not handshakes and not unexpected
        assert await page.evaluate("()=>[voiceClips,phoneWords,micCalls]")==[[],[],0]
        assert await page.evaluate("()=>RWDB.get('kv','active')")==active
        if resume_mode=="cancel":
            await page.get_by_role("button",name="End guidance",exact=True).click()
            await page.clock.fast_forward(4500)
            assert not requested and not handshakes and not unexpected and not errors
            assert await page.evaluate("()=>[voiceClips,phoneWords,micCalls]")==[[],[],0]
            await ctx.close()
            return
    await page.clock.fast_forward(4100)
    await page.wait_for_function("()=>window.__rw.restEnd()>Date.now()")
    await page.wait_for_function("()=>window.RW_NATIVE?.guidedCoach!==true")
    await page.wait_for_function("()=>!!document.querySelector('#guidedStatus')")
    # Last allowed lookup means the selected cue's cache insertion completed
    # well before the handoff. A missing cache fill cannot pass playback.
    tail=await page.evaluate("()=>RWGuided.recurringCues.at(-1)")
    for _ in range(100):
        if any(call["text"]==tail for call in requested):
            break
        await asyncio.sleep(.05)
    assert any(call["text"]==tail for call in requested),requested
    assert len([call for call in requested if call["text"]=="Set logged." and call["voice"]=="coral"])==1,requested

    expected_mics=0 if resume_mode else 1
    if resume_mode:
        assert await page.evaluate("()=>[voiceClips,phoneWords,micCalls]")==[[],[],0]
        await ctx.set_offline(True)
        await page.evaluate("()=>window.dispatchEvent(new Event('offline'))")
        await page.clock.fast_forward(26000)
        await page.wait_for_function("()=>!window.__rw.restEnd()")
    else:
        await page.get_by_role("button",name="Talk to Coach",exact=True).first.click()
        panel=page.get_by_role("dialog")
        await panel.get_by_role("button",name="Start live voice",exact=True).click()
        await expect(panel.locator("#liveCoachStatus")).to_contain_text("Connected")
        assert len(handshakes)==1 and await page.evaluate("micCalls")==1
        # Rest ends under the Live owner. No new audio or mic belongs to
        # Guided until the person explicitly gives it a command.
        await page.clock.fast_forward(26000)
        await page.wait_for_function("()=>window.__rw.restEnd()<=Date.now()")
        await page.evaluate("()=>{handoffPeer.connectionState='failed';handoffPeer.onconnectionstatechange()}")
        await expect(panel.locator("#liveCoachStatus")).to_contain_text("voice connection dropped")
        assert await page.evaluate("micStops")==1
        await ctx.set_offline(True)
        await panel.get_by_role("button",name="Close",exact=True).click()
        await expect(panel).to_have_count(0)
    status=page.locator("#guidedStatus")
    await expect(status).to_contain_text("Next up, Barbell bench press")
    assert await page.evaluate("()=>[voiceClips,phoneWords,micCalls]")==[[],[],expected_mics]
    lookups_before=len(requested)
    async def select_ash():
        await page.evaluate("()=>{location.hash='#settings/coach';}")
        await page.locator("#coachVoiceSetting").select_option("ash")
        await page.evaluate("()=>{location.hash='#train';}")
        await expect(status).to_be_visible()
    async def speak(words):
        await page.evaluate("""text=>{
          const before=receiptBridge.filter(m=>m.type==='guidedListen').length;
          dispatchEvent(new CustomEvent('rw-guided-wake'));
          const windows=receiptBridge.filter(m=>m.type==='guidedListen');
          if(windows.length!==before+1)throw Error("No exact Shortcut listen opened");
          dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id:windows.at(-1).id,text}}));
        }""",words)
    if native_receipt:
        if native_receipt=="changed":
            await select_ash()
        await page.evaluate("()=>{window.receiptBridge=[];window.RW_NATIVE={guidedCoach:true,platform:'ios'}; "
                            "window.ReactNativeWebView={postMessage:raw=>receiptBridge.push(JSON.parse(raw))};}")
        await speak("I did seven at 135 pounds")
    else:
        await page.get_by_role("button",name="Type check-in",exact=True).click()
        checkin=page.get_by_role("dialog",name="Coach check-in")
        await checkin.get_by_role("textbox",name="Command or question").fill("I did seven at 135 pounds")
        await checkin.get_by_role("button",name="Send",exact=True).click()
    confirm=page.locator('[data-act="guideConfirm"]')
    await expect(confirm).to_be_visible()
    before=await page.evaluate("()=>RWDB.get('kv','active')")
    assert not before["exercises"][0]["sets"][1].get("done")
    assert await page.evaluate("()=>[voiceClips,phoneWords,micCalls]")==[[],[],expected_mics]
    if native_receipt:
        if native_receipt=="held-change":
            await page.evaluate("""()=>{
              const read=FileReader.prototype.readAsDataURL;
              FileReader.prototype.readAsDataURL=function(blob){
                window.releaseReceipt=()=>read.call(this,blob);
              };
            }""")
        await speak("confirm")
    else:
        await confirm.click()
    await expect(status).to_contain_text("Take 30 seconds")
    if native_receipt=="held-change":
        await page.wait_for_function("()=>!!window.releaseReceipt")
        # A settings update can also arrive without leaving this view. The
        # identity guard, not merely a route change, must stop native bytes.
        await page.evaluate("()=>{window.__rw.state.S.voiceEngine='ash';releaseReceipt();}")
    if not native_receipt:
        await page.wait_for_function("()=>voiceClips.length===1")
    elif native_receipt=="same":
        await page.wait_for_function("()=>receiptBridge.some(m=>m.type==='guidedCue')")
    else:
        await page.wait_for_timeout(150)
    after=await page.evaluate("()=>RWDB.get('kv','active')")
    row=after["exercises"][0]["sets"][1]
    assert (row["r"],row["w"],row["done"])==("7","135",True)
    assert after["exercises"][0]["sets"][0]==before["exercises"][0]["sets"][0]
    if native_receipt:
        native_cues=await page.evaluate("()=>receiptBridge.filter(m=>m.type==='guidedCue').map(m=>atob(m.audio))")
        assert native_cues==(["ID3-selected-coral-ack"] if native_receipt=="same" else []),(native_receipt,native_cues)
        assert await page.evaluate("()=>[voiceClips,phoneWords,micCalls,receiptBridge.filter(m=>m.type==='guidedListen').length]")==[[],[],0,2]
    else:
        assert await page.evaluate("()=>[voiceClips,phoneWords,micCalls]")==[["ID3-selected-coral-ack"],[],expected_mics]
    assert len(requested)==lookups_before and len(handshakes)==expected_mics and not unexpected and not errors,(requested,unexpected,errors)
    await ctx.close()
    if native_receipt:
        print("PASS Chromium mock native: spoken set + confirm, offline receipt policy:",native_receipt)
    elif resume_mode:
        print("PASS Chromium web: Guided resumes silently after reload; explicit offline set uses only the restored selected clip")
    else:
        print("PASS Chromium web: Live disconnect hands Guided back quietly; explicit offline set replays the selected cached voice only")

async def failed_checkin_voice(browser):
    ctx=await browser.new_context(viewport={"width":390,"height":844},is_mobile=True,has_touch=True,service_workers="block")
    attempts=[]; unexpected=[]
    async def route(r):
        url=r.request.url.split("?")[0]
        if not url.startswith(BASE+"/"):
            return await r.abort()
        if url.endswith("/api/health"):
            return await r.fulfill(json={"ok":True,"ai":True,"passcode":True,"provider":"openai","guidedCueLookup":True})
        if url.endswith("/api/guided-voice"):
            attempts.append(r.request.post_data_json)
            return await r.fulfill(status=503,json={"error":"Synthetic selected voice outage"})
        if r.request.method!="GET":
            unexpected.append(url)
            return await r.abort()
        await r.continue_()
    await ctx.route("**/*",route)
    await ctx.add_init_script("""
      window.effortBridge=[];window.phoneWords=[];
      window.RW_NATIVE={guidedCoach:true,platform:'ios'};
      window.ReactNativeWebView={postMessage:m=>effortBridge.push(JSON.parse(m))};
      window.SpeechSynthesisUtterance=class{constructor(text){this.text=text}};
      Object.defineProperty(window,'speechSynthesis',{value:{
        getVoices(){return [{name:'Device fixture',lang:'en-US',localService:true}]},cancel(){},
        speak(u){phoneWords.push({text:u.text,voice:u.voice?.name});setTimeout(()=>u.onend?.(),0);}
      }});
    """)
    page=await ctx.new_page()
    errors=[];page.on("pageerror",lambda err:errors.append(str(err)))
    await page.goto(BASE+"/#train")
    await page.wait_for_function("()=>!!window.__rw?.state.S")
    await page.evaluate("""async()=>{
      const s=window.__rw.state.S,now=Date.now();
      s.voiceStyle='calm';s.voiceEngine='coral';
      Object.assign(s.settings,{aiPass:'fixture',aiConsent:true,aiConsentProvider:'openai',
        liveVoiceConsent:false,guideAutoStart:false,guideSpoken:true,midWorkoutFeedback:true,guideEffort:true,guideEachSetFeedback:true,coachMicMuted:false,
        guidedWarmupOffer:false,deviceVoiceFallback:true,deviceRoutineReadback:false,restDefault:120});
      await RWDB.put('kv','state',s);
      await RWDB.put('kv','active',{id:'failed-selected-checkin',name:'Failed selected Coach cue',start:now-60000,swaps:[],
        workoutNote:'Do not edit',exercises:[{uid:'bench',exId:'barbell-bench-press',kind:'strength',name:'Barbell bench press',
          target:{sets:2,reps:'8',rest:120},sets:[{id:'first',t:'n',done:false,r:'8',w:'135',u:'lb'},
            {id:'next',t:'n',done:false,r:'',w:'',u:'lb'}]}]});
    }""")
    await page.reload()
    await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
    await page.locator("#guideSpoken").check()
    await page.locator("#guideEffort").check()
    await page.locator("#guideEachSetFeedback").check()
    await page.locator("#guideStart").click()
    await page.evaluate("()=>{phoneWords.length=0;effortBridge.length=0;}")
    await page.locator('[data-act=doneSet][data-ei="0"][data-si="0"]').click()
    status=page.locator("#guidedStatus")
    await expect(status).to_contain_text("Tap Voice check-in or type how this set or exercise felt.")
    assert any(call.get("text")==SET_Q and call.get("voice")=="coral" and not call.get("cacheOnly") for call in attempts),attempts
    spoken, listened=await page.evaluate("()=>[phoneWords.filter(x=>/how did that set feel/i.test(x.text)),effortBridge.filter(x=>x.type==='guidedListen')]")
    assert spoken==[] and listened==[]
    read=lambda:page.evaluate("()=>Promise.all([RWDB.get('kv','active'),RWDB.all('sessions')])")
    before=await read()
    first=before[0]["exercises"][0]["sets"][0]
    assert first["done"] and not first.get("feedback") and before[0]["restEnd"]>first["at"]
    await page.get_by_role("button",name="Type check-in",exact=True).click()
    dialog=page.get_by_role("dialog",name="Coach check-in")
    await expect(dialog).to_contain_text("Barbell bench press · Set 1")
    await dialog.get_by_role("textbox",name="Workout feedback").fill("This set felt good")
    await dialog.get_by_role("button",name="Save check-in",exact=True).click()
    await expect(status).to_contain_text("Saved feedback for Barbell bench press, set 1.")
    first["feedback"]={"note":"This set felt good","effort":"right","stoppedEarly":False}
    assert await read()==before
    assert await page.evaluate("()=>!effortBridge.some(x=>x.type==='guidedListen')")

    # A person explicitly choosing device readback can still hear the
    # question from the installed local voice under the same mock outage.
    await page.evaluate("""async()=>{
      const w=await RWDB.get('kv','active'), state=await RWDB.get('kv','state');
      state.settings.deviceRoutineReadback=true;
      state.voiceEngine='device';
      await RWDB.put('kv','state',state);
      const old=w.exercises[0].sets[0],{at,feedback,...unlogged}=old;
      w.id='approved-device-effort';w.start+=1;w.exercises[0].sets[0]={...unlogged,done:false};
      delete w.restEnd;delete w.restFor;delete w.restSource;
      await RWDB.put('kv','active',w);
    }""")
    await page.reload()
    await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
    await page.locator("#guideSpoken").check()
    await page.locator("#guideEffort").check()
    await page.locator("#guideEachSetFeedback").check()
    await page.locator("#guideStart").click()
    await page.evaluate("()=>{phoneWords.length=0;effortBridge.length=0;}")
    await page.locator('[data-act=doneSet][data-ei="0"][data-si="0"]').click()
    await expect(status).to_contain_text("Listening for your feedback")
    spoken=await page.evaluate("()=>phoneWords.filter(x=>/how did that set feel/i.test(x.text))")
    assert spoken==[{"text":SET_Q,"voice":"Device fixture"}],spoken
    assert await page.evaluate("()=>effortBridge.filter(x=>x.type==='guidedListen').length")==1
    assert not unexpected and not errors,(unexpected,errors)
    await ctx.close()


async def selected_heart_checkin(browser, mode):
    question="What was your average heart rate? Say the number, or say skip."
    attempts=[]; unexpected=[]
    ctx=await browser.new_context(service_workers="block",viewport={"width":390,"height":844},is_mobile=True,has_touch=True)
    async def route(r):
        url=r.request.url.split("?")[0]
        if not url.startswith(BASE+"/"): return await r.abort()
        if url.endswith("/api/health"):
            return await r.fulfill(json={"ok":True,"ai":True,"passcode":True,"provider":"openai","guidedCueLookup":True})
        if url.endswith("/api/guided-voice"):
            req=r.request.post_data_json
            attempts.append(req)
            if mode=="cold-success" and req.get("cacheOnly") is not True and req["voice"]=="coral" and req["text"]==question:
                return await r.fulfill(body=b"ID3-cold-coral-heart-checkin",content_type="audio/mpeg")
            return await r.fulfill(status=503,json={"error":"Synthetic selected voice outage"})
        if r.request.method!="GET":
            unexpected.append(url)
            return await r.abort()
        await r.continue_()
    await ctx.route("**/*",route)
    await ctx.add_init_script("""
      window.cueTrail=[];
      window.RW_NATIVE={guidedCoach:true,platform:'ios'};
      window.ReactNativeWebView={postMessage:m=>{const data=JSON.parse(m);if(data.type==='guidedListen')cueTrail.push(data);}};
      window.SpeechSynthesisUtterance=class{constructor(text){this.text=text}};
      Object.defineProperty(window,'speechSynthesis',{value:{
        getVoices(){return [{name:'Fixture installed voice',lang:'en-US',localService:true}]},cancel(){},
        speak(u){cueTrail.push({type:'phone',text:u.text,voice:u.voice?.name});setTimeout(()=>u.onend?.(),0);}
      }});
      window.AudioContext=class{
        state='running'; destination={}; currentTime=0;
        resume(){return Promise.resolve();}
        createGain(){return {gain:{value:1},connect(){},disconnect(){}};}
        async decodeAudioData(bytes){return {duration:.1,fixture:new TextDecoder().decode(bytes)};}
        createBufferSource(){return {connect(){},disconnect(){},stop(){},start(){
          cueTrail.push({type:'clip',fixture:this.buffer.fixture});setTimeout(()=>this.onended?.(),0);
        }};}
      };
    """)
    page=await ctx.new_page()
    page.on("pageerror",lambda err:unexpected.append(str(err)))
    await page.goto(BASE+"/#train")
    await page.wait_for_function("()=>!!window.__rw?.state.S")
    await page.evaluate("""async mode=>{
      const s=window.__rw.state.S,now=Date.now();
      s.voiceStyle='calm';s.voiceEngine='coral';
      Object.assign(s.settings,{aiPass:'fixture',aiConsent:true,aiConsentProvider:'openai',
        liveVoiceConsent:false,guideAutoStart:false,guideSpoken:true,guideEffort:mode==='denied-final',
        guideHeartRate:true,coachMicMuted:false,guidedWarmupOffer:false,
        deviceVoiceFallback:true,deviceRoutineReadback:mode.startsWith('device')});
      await RWDB.put('kv','state',s);
      await RWDB.put('kv','active',{id:'selected-heart-checkin',name:'Cardio cue workout',start:now-60000,swaps:[],
        exercises:[{uid:'bike',exId:'spin-bike',kind:'cardio',name:'Spin Bike',
          target:{sets:mode==='denied-final'?1:2,reps:'easy'},sets:[{id:'first',t:'n',done:false,min:'2',dist:'0.3'},
            ...(mode==='denied-final'?[]:[{id:'next',t:'n',done:false,min:'',dist:''}])]}]});
    }""",mode)
    await page.reload()
    await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
    await page.locator("#guideSpoken").check()
    await page.locator("#guideHeartRate").check()
    if mode=="denied-final": await page.locator("#guideEffort").check()
    await page.locator("#guideStart").click()
    assert not any(req.get("text")==question for req in attempts),attempts
    await page.evaluate("()=>{cueTrail.length=0;}")
    if mode=="denied-offline":
        await page.evaluate("()=>Object.defineProperty(navigator,'onLine',{get:()=>false})")
    await page.locator('[data-act=doneSet][data-ei="0"][data-si="0"]').click()
    await page.wait_for_function("q=>cueTrail.some(m=>m.type==='guidedListen')||document.querySelector('#guidedStatus')?.textContent.includes('Tap Heart rate')",arg=question)
    trace=await page.evaluate("()=>cueTrail.filter(m=>m.type!=='phone'||m.text.includes('average heart rate'))")
    if mode.startswith("denied"):
        assert trace==[],trace
        await page.get_by_role("button",name="Type check-in",exact=True).click()
        dialog=page.get_by_role("dialog",name="Coach check-in")
        await expect(dialog).to_contain_text("Spin Bike · Set 1")
        await dialog.get_by_role("textbox",name="Heart rate (BPM)").fill("148")
        await dialog.get_by_role("button",name="Save check-in",exact=True).click()
    else:
        assert [m["type"] for m in trace]==["clip" if mode=="cold-success" else "phone","guidedListen"],trace
        if mode=="cold-success": assert trace[0]["fixture"]=="ID3-cold-coral-heart-checkin",trace
        else: assert trace[0]["voice"]=="Fixture installed voice",trace
        if mode=="device-busy":
            await page.evaluate("()=>Object.defineProperty(speechSynthesis,'speaking',{value:true})")
        elif mode=="device-write-denied":
            await page.evaluate("()=>{RWDB.compareAndPutActive=async()=>false}")
        # Replay of the same native result must not save or announce twice.
        await page.evaluate("""id=>{for(let i=0;i<2;i++)dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text:'148 bpm'}}));}""",trace[1]["id"])
    if mode=="device-write-denied":
        await expect(page.locator("#guidedStatus")).to_contain_text("wasn’t saved")
        assert not await page.evaluate("async()=>(await RWDB.get('kv','active')).exercises[0].sets[0].hr")
    else:
        await page.wait_for_function("""async()=>String((await RWDB.get('kv','active'))?.exercises[0].sets[0].hr)==='148'""")
    first,*later=await page.evaluate("async()=>(await RWDB.get('kv','active')).exercises[0].sets")
    assert first["id"]=="first" and first["done"] and first["min"]=="2" and first["dist"]=="0.3",first
    if mode=="device":
        await page.wait_for_function("()=>cueTrail.some(m=>m.type==='phone'&&m.text==='Heart rate saved.')",timeout=3500)
        receipt=await page.evaluate("()=>cueTrail.filter(m=>m.type==='phone'&&m.text==='Heart rate saved.')")
        assert len(receipt)==1 and receipt[0]["voice"]=="Fixture installed voice",receipt
        assert await page.evaluate("()=>cueTrail.filter(m=>m.type==='guidedListen').length")==1
    elif mode=="cold-success":
        assert not await page.evaluate("()=>cueTrail.some(m=>m.type==='phone')")
    elif mode in ("device-busy","device-write-denied"):
        assert not await page.evaluate("()=>cueTrail.some(m=>m.text==='Heart rate saved.')")
    assert not any("saved" in req["text"].lower() or "148" in req["text"] for req in attempts if not req.get("cacheOnly")),attempts
    if mode=="denied-final":
        assert later==[],later
        await expect(page.locator("#guidedStatus")).to_contain_text("Tap Voice check-in or type how this set or exercise felt.")
        await page.get_by_role("button",name="Type check-in",exact=True).click()
        await expect(page.get_by_role("dialog",name="Coach check-in")).to_contain_text("Spin Bike · Overall exercise")
        assert await page.evaluate("()=>!cueTrail.some(m=>m.type==='guidedListen')")
    else:
        assert len(later)==1 and later[0]["id"]=="next" and not later[0]["done"] and not later[0].get("hr"),later
    requests=[req for req in attempts if req["text"]==question]
    if mode=="denied-offline":
        assert requests==[],requests
    else:
        assert len(requests)==1 and requests[0].get("cacheOnly") is not True and requests[0]["voice"]=="coral",requests
    assert not unexpected,unexpected
    await ctx.close()
    print("PASS selected BPM feedback:",mode)


asyncio.run(main())
