"""Native-mock Train: scoped removal must show review, then use a real trusted tap.
Run against the local fixture server, without an AI account or external traffic.
"""
import asyncio
import io
import os
import wave
from playwright.async_api import async_playwright, expect

BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")

async def spoken_active_removal(browser, mode):
    file_mode=mode.startswith("file-")
    ctx = await browser.new_context(service_workers="block", viewport={"width":390,"height":844}, has_touch=True, is_mobile=True)
    requests, errors = [], []
    async def local(route):
        req = route.request
        if not req.url.startswith(BASE+"/") or req.method != "GET":
            if any(path in req.url for path in ("/api/ai","/api/realtime","/api/voice","/api/tts")):
                requests.append(req.url)
            return await route.abort()
        if req.url.endswith("/api/health"):
            return await route.fulfill(json={"ok":True,"ai":False,"passcode":False,"diagnostics":False})
        return await route.continue_()
    await ctx.route("**/*",local)
    await ctx.add_init_script("""window.removalBridge=[];window.removalSpeech=[];
      window.removalSpeechEnded=[];window.removalSpeechInterrupted=[];window.removalPlayers=[];
      const AudioBase=window.Audio;
      window.Audio=function(...args){const player=new AudioBase(...args);removalPlayers.push(player);return player;};
      window.RW_NATIVE={guidedCoach:true,platform:'ios'};
      window.ReactNativeWebView={postMessage:raw=>removalBridge.push(JSON.parse(raw))};
      window.SpeechSynthesisUtterance=class{constructor(text){this.text=text;}};
      Object.defineProperty(window,'speechSynthesis',{value:{speaking:false,pending:false,
        getVoices(){return [{localService:true,lang:'en-US'}];},cancel(){},
        speak(cue){removalSpeech.push(cue.text);queueMicrotask(()=>{
          if(window.interruptRemovalSpeech&&cue.text.startsWith('Remove Dumbbell curl')){
            removalSpeechInterrupted.push(cue.text);cue.onerror?.();
          }else{removalSpeechEnded.push(cue.text);cue.onend?.();}
        });}
      }});""")
    page=await ctx.new_page()
    page.set_default_timeout(8000)
    page.on("pageerror",lambda error: errors.append(str(error)))
    await page.goto(BASE+"/#train")
    await page.wait_for_function("()=>!!window.__rw?.state.S")
    await page.evaluate("""async ()=>{
      const s=window.__rw.state.S,now=Date.now();s.voiceEngine='device';
      Object.assign(s.settings,{aiConsent:false,guideSpoken:true,guideConfirmationMic:true,
        deviceRoutineReadback:true,deviceVoiceFallback:true,guideAutoStart:false,guideEffort:false,
        guideQuiet:false,coachMicMuted:false,guidedWarmupOffer:false});
      await RWDB.put('kv','state',s);
      await RWDB.put('kv','active',{id:'spoken-removal',name:'Spoken removal fixture',start:now-60000,swaps:[],exercises:[
        {uid:'bench',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',
          sets:[{id:'saved-set',t:'n',done:true,r:'8',w:'125',u:'lb',at:now-20000}]},
        {uid:'curl',exId:'dumbbell-curl',name:'Dumbbell curl',kind:'strength',sets:[{id:'untouched',t:'n',done:false}]},
        {uid:'row',exId:'dumbbell-row',name:'Dumbbell row',kind:'strength',sets:[{id:'remaining',t:'n',done:false}]}
      ]});
    }""")
    await page.reload()
    await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
    await page.get_by_label("Speak workout cues",exact=True).check()
    await page.get_by_label("Listen briefly after Coach asks for confirmation",exact=True).check()
    await page.get_by_role("button",name="Start guided workout",exact=True).click()
    saved=lambda:page.evaluate("()=>Promise.all([RWDB.get('kv','active'),RWDB.all('sessions'),RWDB.all('programs')])")
    await page.wait_for_function("""async()=>{const s=(await RWDB.get('kv','state')).settings;
      return s.guideSpoken&&s.guideConfirmationMic&&s.deviceRoutineReadback;}""")
    if file_mode:
        wav=io.BytesIO()
        with wave.open(wav,"wb") as tone:
            tone.setparams((1,2,8000,0,"NONE","not compressed"))
            tone.writeframes(b"\0\0"*8000*90)
        music_button=page.get_by_role("button",name="Workout music",exact=True)
        music=page.get_by_role("dialog",name="Workout music")
        await music_button.click()
        await music.locator("#rwAudioFile").set_input_files([
            {"name":name,"mimeType":"audio/wav","buffer":wav.getvalue()} for name in ("Fixture one.wav","Fixture two.wav")
        ])
        await music.get_by_role("button",name="Play",exact=True).click()
        await expect(music.locator("#rwMusicStatus")).to_have_text("Playing: Fixture one.wav")
        await music.get_by_role("button",name="Done",exact=True).click()
        await page.evaluate("""()=>{
          window.removalTrack=removalPlayers.find(a=>a.src.startsWith('blob:'));
          const a=removalTrack;a.currentTime=5;window.removalTrackEvents=[];
          for(const name of ['pause','play','ended'])a.addEventListener(name,()=>removalTrackEvents.push(name));
        }""")
        await page.wait_for_function("()=>!removalTrack.paused&&removalTrack.currentTime>=5")
    baseline=await saved()
    async def shortcut(words):
        count=await page.evaluate("()=>removalBridge.filter(m=>m.type==='guidedListen').length")
        await page.evaluate("()=>dispatchEvent(new Event('rw-guided-wake'))")
        await page.wait_for_function("n=>removalBridge.filter(m=>m.type==='guidedListen').length===n+1",arg=count)
        return await page.evaluate("""words=>{
          const id=removalBridge.filter(m=>m.type==='guidedListen').at(-1).id;
          dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text:words}}));
          return id;
        }""",words)
    if mode=="interrupted-audio":
        await page.evaluate("()=>window.interruptRemovalSpeech=true")
    first=await shortcut("Remove Dumbbell curl from this workout")
    status=page.locator("#guidedStatus")
    if mode=="interrupted-audio":
        await page.wait_for_function("()=>removalSpeechInterrupted.some(x=>x.startsWith('Remove Dumbbell curl'))")
        assert not await page.evaluate("()=>removalSpeechEnded.some(x=>x.startsWith('Remove Dumbbell curl'))")
    else:
        await expect(status).to_contain_text("Or use a fresh Guided Shortcut")
        assert await page.evaluate("()=>removalSpeechEnded.some(x=>x.startsWith('Remove Dumbbell curl'))")
    assert await saved()==baseline, "opening the native review never removes the exercise"
    if mode in ("opt-out","file-opt-out"):
        # Same-page write changes only durable policy (no BroadcastChannel
        # pulse or in-memory opt-out). The transaction itself must deny it.
        await page.evaluate("""async()=>{const s=await RWDB.get('kv','state');
          s.settings.guideConfirmationMic=false;await RWDB.put('kv','state',s);}""")
        assert await page.evaluate("()=>window.__rw.state.S.settings.guideConfirmationMic") is True
    if mode=="peer-edit":
        peer=await ctx.new_page()
        await peer.goto(BASE+"/#train")
        await peer.wait_for_function("()=>!!window.__rw?.state.S")
        await peer.evaluate("""async()=>{const w=await RWDB.get('kv','active');
          w.workoutNote='Peer changed the active workout';await RWDB.put('kv','active',w);}""")
        await peer.close()
        await page.bring_to_front()
        assert (await saved())[0]["workoutNote"]=="Peer changed the active workout"
    if mode in ("file-track","file-pause"):
        await music_button.click()
        if mode=="file-track":
            await music.get_by_role("button",name="Next track",exact=True).click()
            await expect(music.locator("#rwMusicStatus")).to_have_text("Playing: Fixture two.wav")
        else:
            await music.get_by_role("button",name="Pause",exact=True).click()
            await page.wait_for_function("()=>removalTrack.paused")
        await music.get_by_role("button",name="Done",exact=True).click()
    if mode=="file-voice":
        await page.evaluate("()=>window.__rw.state.S.voiceEngine='coral'")
    if mode=="file-stale":
        await page.evaluate("""id=>dispatchEvent(new CustomEvent('rw-guided-result',
          {detail:{id,text:'Confirm this exercise removal'}}))""",first)
        assert await saved()==baseline
        assert await page.evaluate("()=>!removalTrack.paused&&removalTrackEvents.length===0")
        assert not requests and not errors,(requests,errors)
        await ctx.close()
        return
    if mode in ("file-track","file-pause","file-voice"):
        count=await page.evaluate("()=>removalBridge.filter(m=>m.type==='guidedListen').length")
        await page.evaluate("()=>dispatchEvent(new Event('rw-guided-wake'))")
        await expect(status).to_contain_text("Nothing was removed")
        assert await page.evaluate("()=>removalBridge.filter(m=>m.type==='guidedListen').length")==count
        assert await saved()==baseline
        assert await page.locator('[data-act="guideConfirm"]').count()<=1
        assert not requests and not errors,(requests,errors)
        await ctx.close()
        return
    confirmation=await shortcut("yes" if mode=="bare-yes" else "Confirm this exercise removal")
    assert confirmation != first
    if mode in ("saved","file-saved"):
        await expect(status).to_contain_text("Removed Dumbbell curl from this workout only")
        await page.wait_for_function("()=>removalSpeechEnded.includes('Removed the exercise from this workout only.')")
        final=await saved()
        assert final[0]["exercises"]==[baseline[0]["exercises"][0],baseline[0]["exercises"][2]]
        assert final[1:]==baseline[1:]
        if file_mode:
            assert await page.evaluate("""()=>!removalTrack.paused&&!removalTrack.ended&&removalTrack.currentTime>=5&&
              removalTrackEvents.length===0&&removalPlayers.filter(p=>p.src.startsWith('blob:')).length===1""")
        await page.reload()
        await page.wait_for_function("()=>window.__rw?.state.ACTIVE?.id==='spoken-removal'")
        assert await saved()==final
    else:
        await expect(status).to_contain_text("removed",ignore_case=True)
        final=await saved()
        assert final[0]["exercises"]==baseline[0]["exercises"] and final[1:]==baseline[1:]
        assert not await page.evaluate("()=>removalSpeechEnded.includes('Removed the exercise from this workout only.')")
    assert not requests and not errors,(requests,errors)
    await ctx.close()
    print(f"PASS actual Train Native Shortcut removal: {mode}")

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx = await browser.new_context(service_workers="block", viewport={"width": 390, "height": 844}, has_touch=True, is_mobile=True)
        unexpected = []
        async def local(route):
            url = route.request.url
            if not url.startswith(BASE+"/") or route.request.method != "GET":
                if any(path in url for path in ("/api/ai", "/api/realtime", "/api/voice", "/api/tts")):
                    unexpected.append(url)
                return await route.abort()
            if url.endswith("/api/health"):
                return await route.fulfill(json={"ok": True, "ai": False, "passcode": False, "diagnostics": False})
            await route.continue_()
        await ctx.route("**/*", local)
        await ctx.add_init_script("""window.removalBridge=[];
        window.RW_NATIVE={guidedCoach:true,platform:'ios'};
        window.ReactNativeWebView={postMessage:raw=>removalBridge.push(JSON.parse(raw))};""")
        page = await ctx.new_page()
        page.set_default_timeout(8000)
        errors=[]
        page.on("pageerror", lambda error: errors.append(str(error)))
        await page.goto(BASE+"/#train")
        await page.wait_for_function("()=>!!window.__rw?.state.S")
        await page.evaluate("""async ()=>{
          const s=window.__rw.state.S,n=Date.now();
          Object.assign(s.settings,{aiConsent:false,guideSpoken:false,guideAutoStart:false,guideEffort:false,
            guideQuiet:false,coachMicMuted:false,guidedWarmupOffer:false});
          await RWDB.put('kv','state',s);
          const next={id:'curl-next',t:'n',done:false,w:'',r:'',u:'lb'};
          const bench={id:'bench-1',t:'n',done:true,at:n-20000,r:'8',w:'125',u:'lb'};
          const row={id:'row-next',t:'n',done:false,w:'',r:'',u:'lb'};
          await RWDB.put('kv','active',{id:'guided-removal',name:'Removal test',start:n-60000,swaps:[],
            exercises:[
              {uid:'bench',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',sets:[bench]},
              {uid:'curl',exId:'dumbbell-curl',name:'Dumbbell curl',kind:'strength',sets:[next]},
              {uid:'row',exId:'dumbbell-row',name:'Dumbbell row',kind:'strength',sets:[row]}
            ]});
        }""")
        await page.reload()
        await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
        await page.get_by_role("button",name="Start guided workout",exact=True).click()
        read = lambda: page.evaluate("()=>Promise.all([RWDB.get('kv','active'),RWDB.all('sessions'),RWDB.all('programs')])")
        confirm = page.locator('[data-act="guideConfirm"]')
        status = page.locator("#guidedStatus")
        async def voice(words):
            starts = await page.evaluate("()=>removalBridge.filter(m=>m.type==='guidedListen').length")
            await page.get_by_role("button",name="Voice check-in",exact=True).click()
            await page.wait_for_function("n=>removalBridge.filter(m=>m.type==='guidedListen').length>n", arg=starts)
            await page.evaluate("""words=>{
              const id=removalBridge.filter(m=>m.type==='guidedListen').at(-1).id;
              dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text:words}}));
            }""", words)
        initial = await read()
        phrase = "Remove Dumbbell curl from this workout"
        await voice(phrase)
        await expect(status).to_contain_text("Remove Dumbbell curl from this workout only")
        await expect(confirm).to_be_visible()
        assert await read() == initial
        await confirm.evaluate("button=>button.click()")
        assert await read() == initial
        await voice("confirm")
        await expect(status).to_contain_text("Tap Confirm")
        assert await read() == initial
        await voice("Remove uncertain lift from this workout")
        await expect(status).to_contain_text("Nothing was removed")
        await expect(confirm).to_have_count(0)
        await voice("confirm")
        await expect(status).not_to_contain_text("Tap Confirm on that exact removal review")
        assert await read() == initial
        await voice(phrase)
        await expect(confirm).to_be_visible()
        await page.evaluate("""async()=>{const current=await RWDB.get('kv','active');
          current.workoutNote='A newer write';await RWDB.put('kv','active',current);}""")
        await confirm.click()
        await expect(status).to_contain_text("Nothing was removed")
        edited = await read()
        assert edited[0]["workoutNote"] == "A newer write" and edited[0]["exercises"] == initial[0]["exercises"]
        await page.reload()
        await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
        await page.get_by_role("button",name="Start guided workout",exact=True).click()
        await voice(phrase)
        await expect(confirm).to_be_visible()
        await confirm.click()
        await expect(status).to_contain_text("Removed Dumbbell curl from this workout only")
        final = await read()
        assert final[0]["exercises"] == [initial[0]["exercises"][0],initial[0]["exercises"][2]]
        await page.reload()
        await page.wait_for_function("()=>window.__rw?.state.ACTIVE?.id==='guided-removal'")
        assert await read() == final
        assert (await page.evaluate("()=>window.__rw.nextOpen()"))["exId"] == "dumbbell-row"
        assert final[0]["workoutNote"] == "A newer write" and final[1:] == initial[1:]
        assert not unexpected and not errors, (unexpected, errors)
        await ctx.close()
        for mode in ("saved","bare-yes","interrupted-audio","opt-out","peer-edit",
                     "file-saved","file-track","file-pause","file-voice","file-opt-out","file-stale"):
            await spoken_active_removal(browser,mode)
        await browser.close()
    print("PASS mock native Guided removal: visible review, stale refusal, durable exact removal, no AI")

if __name__ == "__main__":
    asyncio.run(main())
