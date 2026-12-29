"""Explicit on-device Guided rest controls. Real IndexedDB, no paid APIs."""
import asyncio
import os
import re
from datetime import datetime, timezone
from playwright.async_api import async_playwright, expect

BASE = os.environ.get("REPWRIGHT_TEST_URL", os.environ.get("RW_BASE", "http://127.0.0.1:3187")).rstrip("/")
SPEECH = """
  window.RW_NATIVE = {guidedCoach:true};
  window.fixtureNative = [];
  window.fixtureInstalled = false;
  window.fixturePhoneReadbacks = [];
  window.ReactNativeWebView = {postMessage(message){fixtureNative.push(JSON.parse(message));}};
  window.SpeechSynthesisUtterance = class {constructor(text){this.text=text;}};
  Object.defineProperty(window,'speechSynthesis',{value:{getVoices(){return fixtureInstalled ? [{name:'Fixture local',lang:navigator.language,localService:true}] : [];},cancel(){},
    speak(u){fixturePhoneReadbacks.push({text:u.text,voice:u.voice?.name});setTimeout(()=>u.onend?.(),0);}
  }});
  window.fixtureSpeak = (id,text) => dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text}}));
"""
SEED = """async mode=>{
  const s=(await RWDB.get('kv','state'))||window.__rw.state.S;
  Object.assign(s.settings,{coachAutoApply:false,aiConsent:false,guideAutoStart:false,guideHeartRate:false,
    guideEffort:false,guidedWarmupOffer:false,coachMicMuted:false,restDefault:120});
  await RWDB.put('kv','state',s);
  const now=Date.now(), workout={id:'rest-fixture-'+mode,name:'Session',start:now-15000,swaps:[],
    exercises:[{uid:'bench',name:'Barbell bench press',exId:'barbell-bench-press',kind:'strength',
      target:{sets:2,reps:8,rest:120},sets:[{id:'one',t:'n',done:true,at:now-5000,r:'8',w:'135',u:'lb',
        feedback:{note:'Right on target',effort:'right'}},{id:'two',t:'n',done:false,r:'',w:'',u:'lb'}]}]};
  if(mode==='rest'||mode==='stale'||mode==='combined'){
    Object.assign(workout,{restEnd:now+120000,restFor:'Barbell bench press',
      restSource:{exercise:'bench',set:'one',at:now-5000}});
    if(mode==='combined'){
      workout.exercises.push({uid:'curl',name:'Dumbbell curl',exId:'dumbbell-curl',kind:'strength',
        target:{sets:1,reps:8,rest:120},sets:[{id:'other',t:'n',done:false,r:'',w:'',u:'lb'}]});
      Object.assign(s.settings,{coachAutoApply:false,aiConsent:true,aiConsentProvider:'openai'});
      await RWDB.put('kv','state',s);
    }
  }else if(mode==='warmup'){
    workout.exercises[0].sets[0]={id:'one',t:'n',done:false,r:'',w:'',u:'lb'};
    workout.phaseTimer={version:1,phase:'warmup',target:180,elapsed:0,status:'running',startedAt:now};
  }else if(mode==='cardio'){
    workout.exercises=[{uid:'bike',exId:'spin-bike-intervals',name:'Spin bike — intervals',kind:'cardio',
      target:{sets:2,reps:'30 s hard',rest:60},sets:[{id:'r1',t:'n'},{id:'r2',t:'n'}]}];
  }
  await RWDB.put('kv','active',workout);
}"""

REST_AUDIO = """
window.__restAudio=[];
window.__tones=[];
window.__restMedia=null;
window.__restCase='';
window.__heldRestDecode=null;
window.__useRestMedia=false;
const mediaKinds=new Map(), makeURL=URL.createObjectURL.bind(URL);
URL.createObjectURL=blob=>{const url=makeURL(blob);mediaKinds.set(url,blob.type);return url;};
const f=window.fetch;
window.fetch=(url,opts)=>{if(typeof url==='string'&&url==='/api/guided-voice'){
  const payload=JSON.parse(opts.body);
  if(!payload.cacheOnly){
    window.__restAudio.push(['attempt',payload.text,payload.voice]);
    if(['selected','selected-fallback','held-change'].includes(window.__restCase)&&
       payload.text==='Rest is over. Time to get back to work.'&&payload.voice==='coral')
      return Promise.resolve({ok:true,status:200,blob:async()=>new Blob([Uint8Array.of(67)],{type:'audio/mpeg'})});
  }
  return Promise.resolve(new Response('',{status:404}));
}return f(url,opts);};
window.AudioContext=class {
  constructor(){this.currentTime=0;this.destination={}}
  get state(){return __useRestMedia||window.__holdRestResume?'suspended':'running';}
  resume(){
    if(!window.__holdRestResume)return Promise.resolve();
    return new Promise(resolve=>{
      window.__finishRestResume=()=>{
        window.__holdRestResume=false;
        resolve();
      };
    });
  }
  decodeAudioData(data){
    const buffer={duration:.2,voice:new Uint8Array(data)[0]===67?'coral':'unexpected'};
    if(window.__restCase==='held-change')return new Promise(resolve=>window.__heldRestDecode=()=>resolve(buffer));
    return Promise.resolve(buffer);
  }
  createBufferSource(){
    return {connect(){},disconnect(){},stop(){},start(){__restAudio.push(['selected',this.buffer.voice]);setTimeout(()=>this.onended?.(),0);}};
  }
  createOscillator(){
    if(window.__useRestMedia)throw new Error("Fixture fallback");
    const tone={frequency:{value:0},connect(){},disconnect(){},start(){if(this.frequency.value===880){__tones.push(this);__restAudio.push(['start']);}},stop(){}};
    return tone;
  }
  createGain(){return {gain:{setValueAtTime(){},exponentialRampToValueAtTime(){}},connect(){},disconnect(){}}}
};
const speak=speechSynthesis.speak;
speechSynthesis.speak=u=>{__restAudio.push(['speech',u.text]);speak(u);};
window.Audio=class extends EventTarget {
  constructor(src){super();this.src=src;this.paused=true;}
  play(){
    this.paused=false;
    if(mediaKinds.get(this.src)==='audio/mpeg'){
      __restAudio.push(['selected','coral']);
      setTimeout(()=>this.dispatchEvent(new Event('ended')),0);
    }else{
      if(window.__restCase==='audio-blocked'){__restAudio.push(['blocked']);this.paused=true;return Promise.reject(new Error('blocked'));}
      __restMedia=this;__restAudio.push(['start']);
    }
    return Promise.resolve();
  }
  pause(){this.paused=true;}
};
window.finishTone=()=>{
  __restAudio.push(['end']);
  if(__useRestMedia)__restMedia?.dispatchEvent(new Event('ended'));
  else __tones.at(-1)?.onended?.();
};
"""
async def natural_rest(browser, scenario='normal'):
    ctx=await browser.new_context(viewport={"width":390,"height":844},service_workers="block")
    posts=[]
    selected=scenario in ("selected","selected-fallback","cold","changed","style","consent","held-change","failed")
    async def route(r):
        if not r.request.url.startswith(BASE+"/"): return await r.abort()
        if r.request.url.endswith("/api/health"): return await r.fulfill(json={"ok":True,"ai":selected,"provider":"openai","passcode":False})
        if r.request.method!="GET": posts.append(r.request.url);return await r.abort()
        return await r.continue_()
    await ctx.route("**/*",route)
    await ctx.add_init_script(SPEECH + REST_AUDIO + ("window.RW_NATIVE.coachWake=true;" if scenario=="wake-handoff" else "window.RW_NATIVE.platform='ios';" if scenario in ("audio-blocked","media-no-ended") else ""))
    page=await ctx.new_page()
    page.set_default_timeout(6000)
    errors=[]
    page.on("pageerror",lambda e:errors.append(str(e)))
    await page.clock.install()
    await page.goto(BASE+'/#train')
    await expect(page.get_by_role("button",name="Blank workout",exact=True)).to_be_visible()
    await page.evaluate(SEED,"rest")
    await page.evaluate("""async ([kind,selected])=>{
      const s=await RWDB.get('kv','state');const w=await RWDB.get('kv','active');
      Object.assign(s.settings,{coachAutoApply:false,aiConsent:true,aiConsentProvider:'openai',deviceVoiceFallback:true,
        deviceRoutineReadback:!selected&&!['optout','wake-handoff'].includes(kind),sound:kind!=='disabled',guideQuiet:false,vibrate:['audio-blocked','media-no-ended'].includes(kind)});
      if(kind==='wake-handoff')Object.assign(s.settings,{coachAutoApply:false,coachWakeEnabled:true,coachName:'Steve'});
      if(selected){s.settings.deviceVoiceFallback=false;s.voiceEngine='coral';s.voiceStyle='calm';}
      if(kind==='offline-selected')s.voiceEngine='coral';
      await RWDB.put('kv','state',s);w.restEnd=Date.now()+25000;await RWDB.put('kv','active',w);
    }""",[scenario,selected])
    await page.reload()
    await page.evaluate("kind=>window.__restCase=kind",scenario)
    await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
    await page.locator("#guideEffort").uncheck()
    await page.locator("#guideSpoken").check()
    await page.locator("#guideConfirmationMic").uncheck()
    await page.locator("#guideStart").click()
    await expect(page.locator("#guidedStatus")).to_be_visible()
    await page.evaluate("kind=>{fixtureInstalled=true;__useRestMedia=['fallback','selected-fallback','audio-blocked','media-no-ended'].includes(kind);__restAudio.length=0;fixtureNative.length=0;}",scenario)
    held_peer_read=scenario=="peer-unrelated-held-read"
    peer=scenario.startswith("peer-")
    before_peer=await page.evaluate("()=>RWDB.get('kv','active')") if peer else None
    if peer:
        # The cross-window refresh may replace the natural completion receipt
        # with the already-elapsed receipt after the local chime decision.
        # Observe the actual local receipt instead of racing that redraw.
        await page.evaluate("""()=>{
          window.fixtureRestReceipts=[];
          const mapped=()=>{
            const text=document.querySelector('#restCompletion')?.textContent;
            if(text&&fixtureRestReceipts.at(-1)!==text)fixtureRestReceipts.push(text);
          };
          new MutationObserver(mapped).observe(document.body,{childList:true,subtree:true,characterData:true});
        }""")
    async def change_from_peer():
        second=await ctx.new_page()
        # A Settings tab cannot itself expire this fixture's timer.
        await second.add_init_script(f"Date.now=()=>{before_peer['restEnd']-9000};")
        await second.goto(BASE+"/#settings/all")
        if scenario in ("peer-unrelated","peer-unrelated-held-read"):
            await second.locator("#coachIntensitySetting").select_option("low")
            await second.wait_for_function("async()=> (await RWDB.get('kv','state')).settings.coachIntensity==='low'")
        else:
            await second.get_by_label("Timer chimes",exact=True).uncheck()
            await second.wait_for_function("async()=> (await RWDB.get('kv','state')).settings.sound===false")
        assert await page.evaluate("()=>!document.hidden&&window.__rw.state.S.settings.sound===true")
    if scenario in ("peer-off","peer-unrelated","peer-unrelated-held-read"):
        if held_peer_read:
            # Return the real pre-expiry active record only after the local
            # expiry has written durable zero and started its owned chime.
            await page.evaluate("""()=>{
              const get=RWDB.get, all=RWDB.all;
              window.fixturePeerRestRefreshes=0;
              RWDB.all=store=>{if(store==='sessions')window.fixturePeerRestRefreshes++;return all(store);};
              RWDB.get=(store,key)=>store==='kv'&&key==='active'
                ? get(store,key).then(snapshot=>{RWDB.get=get;window.fixturePeerRestSnapshot=snapshot.restEnd;
                    return new Promise(done=>window.releasePeerRestRead=()=>done(snapshot));})
                : get(store,key);
            }""")
        await change_from_peer()
        if held_peer_read:
            await page.wait_for_function("()=>typeof window.releasePeerRestRead==='function'")
            assert await page.evaluate("()=>window.fixturePeerRestSnapshot")==before_peer["restEnd"]
    elif scenario=="peer-held":
        pause_at=await page.evaluate("()=>Date.now()+1000")
        await page.clock.pause_at(datetime.fromtimestamp(pause_at/1000,timezone.utc))
        await page.evaluate("""()=>{
          const original=RWDB.readTimerChimeSetting;
          RWDB.readTimerChimeSetting=async()=>{
            const value=await original();
            if(value===false)window.fixtureRestSawOff=true;
            return value;
          };
          window.__holdRestResume=true;
        }""")
    if scenario=="hidden":
        await page.evaluate("""()=>{Object.defineProperty(document,'hidden',{value:true,configurable:true});document.dispatchEvent(new Event('visibilitychange'));}""")
    trace=lambda:page.evaluate("()=>__restAudio")
    if scenario=="cold":
        await ctx.set_offline(True)
        await page.evaluate("()=>dispatchEvent(new Event('offline'))")
    if scenario=="wake-handoff":
        # Keep the original verified deadline, then hand back the exact
        # wake-tagged local capture immediately before a *natural* expiry.
        before_wake=await page.evaluate("()=>RWDB.get('kv','active')")
        deadline=await page.evaluate("()=>window.__rw.restEnd()")
        now=await page.evaluate("()=>Date.now()")
        await page.clock.run_for(max(0,int(deadline-now-3500)))
        await page.wait_for_function("()=>fixtureNative.some(m=>m.type==='coachWakePoll'&&m.name==='Steve')")
        await page.evaluate("""()=>{
          window.restWake=fixtureNative.findLast(m=>m.type==='coachWakePoll');
          dispatchEvent(new CustomEvent('rw-coach-wake',{detail:{name:restWake.name,epoch:restWake.epoch}}));
        }""")
        await page.clock.run_for(900)
        panel=page.get_by_role("dialog",name="Talk to Steve",exact=True)
        await expect(panel).to_be_visible()
        await page.wait_for_function("()=>fixtureNative.filter(m=>m.type==='guidedListen'&&m.source==='wake').length===1")
        await page.evaluate("""()=>{
          window.restCapture=fixtureNative.find(m=>m.type==='guidedListen');
          fixtureSpeak(restCapture.id,'How much rest is left?');
        }""")
        await expect(panel.locator("#liveCoachStatus")).to_contain_text("Rest timer:")
        await panel.get_by_role("button",name="Close",exact=True).click()
        await expect(panel).to_have_count(0)
        assert await page.evaluate("()=>window.__rw.restEnd()")==deadline
        assert await trace()==[]
        await page.evaluate("""()=>{
          fixtureSpeak(restCapture.id,'Skip the rest timer');
          dispatchEvent(new CustomEvent('rw-coach-wake',{detail:{name:restWake.name,epoch:restWake.epoch}}));
        }""")
        remaining=await page.evaluate("deadline=>deadline-Date.now()",deadline)
        assert remaining>0,"capture must hand back before natural expiry"
        await page.clock.run_for(int(remaining+300))
        await expect(panel).to_have_count(0)
    elif scenario=="peer-held":
        # Move wall time only, leaving audio's 400 ms recovery budget untouched.
        await page.evaluate("""()=>{
          const now=Date.now, offset=window.__rw.restEnd()-now()+1;
          Date.now=()=>now()+offset;
        }""")
        await page.clock.run_for(250)
        await page.wait_for_function("()=>typeof __finishRestResume==='function'")
        await change_from_peer()
        await page.wait_for_function("()=>window.fixtureRestSawOff===true")
        await page.evaluate("()=>__finishRestResume()")
        await page.clock.run_for(250)
    else:
        # Cross the original deadline rather than adding the full duration
        # again after reload/setup. A late fake 'ended' cannot own a fallback
        # player that has already reached its real cleanup timeout.
        if scenario in ("fallback","selected-fallback"):
            pause_at=await page.evaluate("()=>Date.now()+1000")
            await page.clock.pause_at(datetime.fromtimestamp(pause_at/1000,timezone.utc))
        left=await page.evaluate("()=>window.__rw.restEnd()-Date.now()")
        assert left>0
        await page.clock.run_for(int(left+275))
    for _ in range(15):
        if await page.evaluate("async()=> (await RWDB.get('kv','active')).restEnd===0"):
            break
        if scenario in ("fallback","selected-fallback"):
            # Allow the real database transaction to settle without
            # consuming the virtual timer player's 1100ms lifetime.
            await asyncio.sleep(0.02)
        else:
            await page.clock.run_for(100)
    await page.clock.run_for(50)
    actual=await trace()
    assert not [x for x in actual if x[0]=='attempt'],actual
    if scenario in ("audio-blocked","media-no-ended"):
        await page.clock.run_for(1700)
        await expect(page.locator("#guidedStatus")).to_contain_text("Barbell bench press, set 2")
        if scenario=="audio-blocked":
            await expect(page.locator("#restCompletion")).to_contain_text("couldn’t start the chime")
        assert await page.evaluate("()=>fixtureNative.filter(x=>x.type==='haptic'&&x.style==='success').length")==1,await page.evaluate("()=>[fixtureNative,window.__rw.state.S.settings.vibrate,window.RW_NATIVE]")
        await page.clock.run_for(2200)
    elif scenario not in ("disabled","hidden","peer-off","peer-held"):
        assert actual==[['start']],actual
        await expect(page.locator("#guidedStatus")).to_contain_text("Barbell bench press, set 2")
        if scenario=="left":
            await page.goto(BASE+'/#today')
        if scenario in ("changed","style","consent"):
            await page.evaluate("""mode=>{
              const {S}=window.__rw.state;
              if(mode==='changed')S.voiceEngine='ash';
              if(mode==='style')S.voiceStyle='intense';
              if(mode==='consent')S.settings.aiConsent=false;
            }""",scenario)
        if held_peer_read:
            assert await page.evaluate("async()=> (await RWDB.get('kv','active')).restEnd===0")
            await page.evaluate("()=>releasePeerRestRead()")
            await page.wait_for_function("()=>window.fixturePeerRestRefreshes>=2")
            assert await page.evaluate("()=>window.__rw.state.ACTIVE.restEnd===0")
        if scenario in ("fallback","selected-fallback"):
            assert await page.evaluate("()=>__restMedia?.paused===false&&__restMedia.src.startsWith('blob:')")
        await page.evaluate("()=>finishTone()")
        if scenario=="held-change":
            await page.wait_for_function("()=>!!window.__heldRestDecode")
            await page.evaluate("()=>{window.__rw.state.S.voiceEngine='ash';__heldRestDecode();}")
        await page.clock.run_for(200)
    actual=await trace()
    if scenario in ("audio-blocked","media-no-ended"):
        assert actual==[[("blocked" if scenario=="audio-blocked" else "start")],['speech','Rest is over. Time to get back to work.']],actual
    elif scenario in ("normal","fallback","peer-unrelated","peer-unrelated-held-read"):
        assert actual==[['start'],['end'],['speech','Rest is over. Time to get back to work.']],actual
    elif scenario in ("selected","selected-fallback"):
        await page.wait_for_function("()=>__restAudio.some(x=>x[0]==='selected')")
        actual=await trace()
        assert actual==[['start'],['end'],['attempt','Rest is over. Time to get back to work.','coral'],['selected','coral']],actual
    elif scenario in ("held-change","failed"):
        assert actual==[['start'],['end'],['attempt','Rest is over. Time to get back to work.','coral']],actual
    elif scenario in ("disabled","peer-off","peer-held"):
        assert actual==[['speech','Rest is over. Time to get back to work.']],actual
        if peer:
            seen=await page.evaluate("()=>fixtureRestReceipts")
            assert any("Timer chimes were turned off in another window." in text for text in seen),seen
    elif scenario=="hidden":
        assert actual==[],actual
    else:
        assert actual==[['start'],['end']],actual
    captures=await page.evaluate("()=>fixtureNative.filter(x=>x.type==='guidedListen').map(m=>m.source)")
    assert captures==(["wake"] if scenario=="wake-handoff" else []),captures
    if scenario=="wake-handoff":
        assert await page.evaluate("()=>fixtureNative.some(m=>m.type==='coachWakePoll'&&m.epoch>restWake.epoch)")
        assert not await page.evaluate("()=>fixtureNative.some(m=>m.type==='guidedCue'||m.type==='restStart')")
    saved=await page.evaluate("()=>RWDB.get('kv','active')")
    assert saved.get("restEnd")==0 and saved['exercises'][0]['sets'][0]['done'] and not saved['exercises'][0]['sets'][1]['done']
    if peer:
        expected={key:value for key,value in before_peer.items() if key!="restSource"}
        expected["restEnd"]=0
        assert saved==expected,"peer Settings must not change any workout row or exact rest completion"
    if scenario=="wake-handoff":
        expected={key:value for key,value in before_wake.items() if key!="restSource"}
        expected["restEnd"]=0
        assert saved==expected,"wake readback and stale callback must not alter anything beyond natural rest expiry"
        await expect(page.locator("#restCompletion")).to_have_text("Rest is over.")
    assert not posts and not errors,(posts,errors)
    await ctx.close()
    print(f"PASS natural-rest chime sequencing: {scenario}")


async def trusted_timer_confirm_releases_capture(browser,interval=False,cancel=False,paused=False):
    c=await browser.new_context(service_workers='block',viewport={'width':390,'height':844});bad=[]
    async def guard(r):
       if not r.request.url.startswith(BASE+'/') or r.request.method!='GET':bad.append(r.request.url);return await r.abort()
       if r.request.url.endswith('/api/health'):return await r.fulfill(json={'ok':True,'ai':False})
       return await r.continue_()
    await c.route("**/*",guard)
    await c.add_init_script(SPEECH)
    pg=await c.new_page();await pg.clock.install();await pg.goto(BASE+"/#train")
    await pg.get_by_role("button",name="Blank workout",exact=True).wait_for()
    await pg.evaluate(SEED,'cardio' if interval else 'rest')
    await pg.evaluate("""async()=>{const s=(await RWDB.get('kv','state'));Object.assign(s.settings,{coachAutoApply:false,sound:false,
          deviceRoutineReadback:true,deviceVoiceFallback:true,guideConfirmationMic:true});await RWDB.put('kv','state',s);}""")
    await pg.reload()
    await pg.evaluate("()=>fixtureInstalled=true")
    await pg.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await pg.get_by_role("button",name="Guided Coach options",exact=True).click()
    await pg.locator("#guideSpoken").check();await pg.locator("#guideEffort").uncheck();await pg.locator("#guideConfirmationMic").check()
    await pg.locator("#guideStart").click()
    status=pg.locator("#guidedStatus");await expect(status).to_be_visible()
    ids=lambda:pg.evaluate("()=>fixtureNative.filter(x=>x.type==='guidedListen').map(x=>x.id)")
    read=lambda:pg.evaluate("()=>Promise.all([RWDB.get('kv','active'),RWDB.all('sessions')])")
    async def say(text):
       n=len(await ids())
       await pg.evaluate("()=>dispatchEvent(new Event('rw-guided-wake'))")
       await pg.wait_for_function("n=>fixtureNative.filter(m=>m.type==='guidedListen').length===n+1",arg=n,timeout=3000)
       id=(await ids())[-1]
       await pg.evaluate("([id,words])=>fixtureSpeak(id,words)",[id,text])
       return id
    if interval:
       await pg.locator('[data-act="startIntervals"]').first.click()
       await pg.wait_for_function("async()=>!!(await RWDB.get('kv','active'))?.interval")
    if paused:
       await say("Pause the cardio intervals" if interval else "Pause my rest timer")
       await expect(status).to_contain_text("Listening for confirm or cancel")
       await pg.locator('[data-act="guideConfirm"]').click()
       await expect(status).to_contain_text("Cardio interval paused." if interval else "Rest timer paused.")
    original=await read()
    command=(("Resume interval timer" if interval else "Resume my rest timer") if paused else
             ("Pause the cardio intervals" if interval else "Pause my rest timer"))
    await say(command)
    await expect(status).to_contain_text("Listening for confirm or cancel")
    old=(await ids())[-1]
    stops=lambda:pg.evaluate("()=>fixtureNative.filter(m=>m.type==='guidedStop').length")
    n=await stops()
    approve=pg.locator('[data-act="guideConfirm"]')
    await approve.evaluate("button=>button.click()")
    assert await read()==original and await stops()==n
    if cancel=="spoken":
       old_button=await approve.element_handle()
       await pg.evaluate("id=>fixtureSpeak(id,'cancel')",old)
       await expect(status).to_contain_text("Timer change canceled. The timer is unchanged.")
       assert await stops()==n and await approve.count()==0 and await read()==original
       await old_button.evaluate("button=>button.click()")
       await pg.evaluate("id=>fixtureSpeak(id,'confirm')",old)
       await say("yes")
       assert await approve.count()==0 and await read()==original
       await say("What’s next?" if interval else "Rest timer status")
       await expect(status).to_contain_text("paused" if paused else "Spin bike" if interval else "seconds remaining")
       assert await stops()==n and await read()==original and not bad,bad
       await say(command)
       await expect(status).to_contain_text("Listening for confirm or cancel")
       fresh=(await ids())[-1]
       assert fresh!=old
       await pg.evaluate("id=>fixtureSpeak(id,'cancel')",old)
       assert await approve.count()==1 and await read()==original
       await approve.click()
       await expect(status).to_contain_text("resumed." if paused else "paused.")
       changed=await read()
       assert changed!=original and changed[0]["exercises"]==original[0]["exercises"] and changed[1]==original[1]
       assert await stops()==n+1 and not bad,bad
       await c.close()
       print(f"PASS spoken {'interval' if interval else 'rest'} Cancel retires exact {'Resume' if paused else 'Pause'} review with no write")
       return
    if cancel:
       canceled=pg.locator('[data-act="guideCancel"]')
       await canceled.evaluate("button=>button.click()")
       assert await stops()==n and await approve.count()==1 and await read()==original
       old_button=await approve.element_handle()
       await canceled.click()
       await expect(status).to_contain_text("Timer change canceled. The timer is unchanged.")
       assert await stops()==n+1 and await approve.count()==0 and await read()==original
       await old_button.evaluate("button=>button.click()")
       await pg.evaluate("id=>fixtureSpeak(id,'confirm')",old)
       await say("yes")
       assert await stops()==n+1 and await approve.count()==0 and await read()==original
       await say("What’s next?" if interval else "Rest timer status")
       await expect(status).to_contain_text("Spin bike" if interval else "seconds remaining")
       assert await read()==original and not bad,bad
       await c.close()
       print(f"PASS trusted Guided {'interval' if interval else 'rest'} Cancel retires exact timer review with no write")
       return
    await approve.click()
    await expect(status).to_contain_text("Cardio interval paused." if interval else "Rest timer paused.")
    assert await stops()==n+1
    frozen=await read()
    assert frozen[0]["exercises"]==original[0]["exercises"] and frozen[1]==original[1]
    if interval:
       assert frozen[0]["interval"]["end"]==0 and frozen[0]["interval"]["pausedMs"]>0
    else:
       assert frozen[0]["restEnd"]==0 and frozen[0]["restPausedMs"]>0 and frozen[0]["restSource"]==original[0]["restSource"]
    prior=await ids()
    fresh=await say("What’s next?" if interval else "Rest timer status")
    assert fresh!=old and len(await ids())==len(prior)+1
    await expect(status).to_contain_text(re.compile(r"paused",re.I))
    await pg.evaluate("id=>fixtureSpeak(id,'confirm')",old)
    assert await read()==frozen and await stops()==n+1
    assert not await pg.evaluate("()=>window.__rw.state.S.settings.coachMicMuted")
    assert not bad,bad
    print(f"PASS trusted Guided {'interval' if interval else 'rest'} confirmation releases only its old microphone; fresh Shortcut works")
    await c.close()

async def main(combined_only=False, voice_pair=None, rest_lease_only=False):
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        context = await browser.new_context(viewport={"width":390, "height":844}, is_mobile=True, has_touch=True, service_workers="block" if voice_pair else "allow")
        blocked = []
        async def no_provider(route):
            request = route.request
            if request.url.startswith(BASE+"/") and request.url.endswith("/api/health"):
                return await route.fulfill(json={"ok":True,"ai":combined_only,"passcode":False,**({"provider":"openai"} if combined_only else {})})
            if "/api/" in request.url:
                if request.method == "POST":
                    blocked.append(request.url)
                return await route.abort()
            if not request.url.startswith(BASE+"/"):
                return await route.abort()
            return await route.continue_()
        await context.route("**/*", no_provider)
        await context.add_init_script(SPEECH)
        page = await context.new_page()
        page.set_default_timeout(8000)
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        await page.goto(BASE+"/#today")
        await page.get_by_role("button", name="Start blank workout", exact=True).wait_for()
        status = page.locator("#guidedStatus")
        confirm = page.locator('[data-act="guideConfirm"]')
        read = lambda: page.evaluate("()=>RWDB.get('kv','active')")
        cancellations = lambda: page.evaluate("()=>fixtureNative.filter(x=>x.type==='restCancel').length")

        async def guide(mode, spoken=False, routine_phone=False):
            await page.evaluate(SEED, mode)
            if spoken:
                await page.evaluate("""async value=>{
                  const s=await RWDB.get('kv','state');
                  Object.assign(s.settings,{coachAutoApply:false,deviceRoutineReadback:value,deviceVoiceFallback:true});
                  await RWDB.put('kv','state',s);
                }""",routine_phone)
            await page.goto(BASE+"/#train")
            await page.reload()
            await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
            await page.locator("#guideEffort").uncheck()
            await page.locator("#guideSpoken").set_checked(spoken)
            if spoken:
                await page.locator("#guideConfirmationMic").uncheck()
            await page.locator("#guideStart").click()
            await expect(status).to_be_visible()

        async def say(text):
            n = await page.evaluate("()=>fixtureNative.filter(x=>x.type==='guidedListen').length")
            await page.get_by_role("button", name="Voice check-in", exact=True).click()
            await page.wait_for_function("n=>fixtureNative.filter(x=>x.type==='guidedListen').length>n", arg=n)
            await page.evaluate("text=>fixtureSpeak(fixtureNative.findLast(x=>x.type==='guidedListen').id,text)", text)

        if rest_lease_only or (not combined_only and voice_pair is None):
            for action in ("Pause my rest timer","Resume my rest timer","Skip my rest timer","Skip paused rest"):
                await guide("rest")
                if action.startswith("Resume") or action=="Skip paused rest":
                    await say("Pause my rest timer")
                    await say("confirm")
                    await expect(status).to_contain_text("Rest timer paused.")
                before=await read()
                await say("Skip my rest timer" if action=="Skip paused rest" else action)
                await expect(confirm).to_be_visible()
                assert await read()==before
                c0=await cancellations()
                s0=await page.evaluate("()=>fixtureNative.filter(x=>x.type==='restStart').length")
                await page.evaluate("""()=>{
                  const write=RWDB.compareAndPutActive;
                  RWDB.compareAndPutActive=(...args)=>{
                    RWDB.compareAndPutActive=write;
                    return new Promise(resolve=>window.releaseRestClock=()=>{
                      const saving=write(...args);resolve(saving);return saving;
                    });
                  };
                }""")
                await say("confirm")
                await page.wait_for_function("()=>typeof window.releaseRestClock==='function'")
                result=await page.evaluate("""()=>{
                  for(const hidden of [true,false]){
                    Object.defineProperty(document,'hidden',{configurable:true,value:hidden});
                    document.dispatchEvent(new Event('visibilitychange'));
                  }
                  return releaseRestClock();
                }""")
                assert result is False and await read()==before, (action,result,await read())
                assert await cancellations()==c0
                assert await page.evaluate("()=>fixtureNative.filter(x=>x.type==='restStart').length")==s0
                print("PASS: queued Guided",action,"expires on rapid background and return")
            for action in ("Pause my rest timer","Skip my rest timer"):
                await guide("rest")
                before=await read()
                c0=await cancellations()
                await page.evaluate("""()=>{
                  const original=RWDB.compareAndPutActive;
                  delete RWDB.guardsActiveWriteLease;
                  window.fixtureOldRestWrites=0;
                  RWDB.compareAndPutActive=(expected,draft,{lease,...priorOptions}={})=>{
                    window.fixtureOldRestWrites++;
                    return original(expected,draft,priorOptions);
                  };
                }""")
                await say(action)
                await expect(confirm).to_be_visible()
                await say("confirm")
                await expect(status).to_contain_text("Settings → Reload app update")
                assert await read()==before and await cancellations()==c0
                assert await page.evaluate("()=>fixtureOldRestWrites")==0
                # The old writer still supports normal manual controls.
                await page.locator('#timer button[data-act="rest"][data-d="pause"]').click()
                await expect(page.locator("#timer")).to_contain_text("Rest paused")
                paused=await read()
                assert paused["restEnd"]==0 and paused["restPausedMs"]>0
                assert paused["exercises"]==before["exercises"]
                assert await page.evaluate("()=>fixtureOldRestWrites")==1
                print("PASS: old cached DB refuses Guided",action,"but manual timer still works")
            assert not blocked and not errors, (blocked, errors)
            if rest_lease_only:
                await browser.close()
                return

        if voice_pair:
            await guide("combined",spoken=True,routine_phone=voice_pair!="opted-out")
            await page.evaluate("()=>window.fixtureInstalled=true")
            if voice_pair=="private":
                await page.evaluate("""async()=>{
                  const w=window.__rw.state.ACTIVE;
                  w.exercises[1].name='Dumbbell curl (private marker pangolin)';
                  await RWDB.put('kv','active',w);
                }""")
            before=await read()
            listens=lambda:page.evaluate("()=>fixtureNative.filter(x=>x.type==='guidedListen').map(x=>x.id)")
            if voice_pair=="changed":
                await page.evaluate("""()=>{
                  const original=RWDB.get;
                  RWDB.get=(store,key)=>{
                    if(store!=='kv'||key!=='active')return original(store,key);
                    RWDB.get=original;
                    return new Promise(resolve=>window.releaseRestRead=()=>resolve(original(store,key)));
                  };
                }""")
            n=len(await listens())
            await page.evaluate("""()=>{
              dispatchEvent(new Event('rw-guided-wake'));
              fixtureSpeak(fixtureNative.findLast(x=>x.type==='guidedListen').id,
                'How much rest is left, and what exercise follows this exercise?');
            }""")
            assert len(await listens())==n+1
            if voice_pair=="changed":
                await page.wait_for_function("()=>typeof window.releaseRestRead==='function'")
                await page.evaluate("""async()=>{
                  const w=await RWDB.get('kv','active');
                  w.restEnd+=10000;w.exercises[1].name='Different later movement';
                  await RWDB.put('kv','active',w);
                }""")
                before=await read()
                await page.evaluate("()=>window.releaseRestRead()")
                await expect(status).to_contain_text("couldn’t verify the current lifting rest")
            else:
                await expect(status).to_contain_text("Dumbbell curl")
                if voice_pair=="private":
                    await expect(status).to_contain_text("private marker pangolin")
                    assert not await page.evaluate("()=>fixturePhoneReadbacks.some(x=>x.text.includes('pangolin'))")
            spoken="fixturePhoneReadbacks.some(x=>x.text.includes('remaining')&&x.text.includes('Following exercise: Dumbbell curl.')&&x.voice==='Fixture local')"
            if voice_pair=="saved":
                await page.wait_for_function("()=>"+spoken,timeout=2500)
            else:
                assert not await page.evaluate("()=>"+spoken)
            assert len(await listens())==n+1 and await read()==before and not blocked and not errors
            await browser.close()
            return

        await guide("combined")
        initial_pair=await read()
        before_pair_cancels=await cancellations()
        async def type_pair(text):
            await page.get_by_role("button",name="Type check-in",exact=True).click()
            form=page.get_by_role("dialog",name="Coach check-in")
            await form.locator("#guideInput").fill(text)
            await form.get_by_role("button",name="Send",exact=True).click()
            await expect(form).to_have_count(0)
        await say("Pause rest")
        await expect(confirm).to_be_visible()
        await say("How much rest is left, and what exercise follows this exercise?")
        await expect(status).to_contain_text(re.compile(r"Rest timer: [1-9]\d* seconds? remaining\."))
        await expect(status).to_contain_text("Dumbbell curl")
        await expect(confirm).to_have_count(0)
        await say("yes")
        await expect(status).to_contain_text("That was just a readback")
        assert await read()==initial_pair and await cancellations()==before_pair_cancels
        await type_pair("What exercise follows this exercise; rest timer status")
        await expect(status).to_contain_text("Dumbbell curl")
        await expect(status).to_contain_text("Rest timer:")
        await type_pair("What exercise follows this exercise, and skip the rest timer")
        await expect(status).to_contain_text("Ask separately to change the timer")
        await expect(confirm).to_have_count(0)
        assert await read()==initial_pair and await cancellations()==before_pair_cancels
        await say("Pause rest")
        await expect(confirm).to_be_visible()
        await confirm.click()
        await expect(status).to_contain_text("Rest timer paused.")
        paused=await read()
        assert paused["restEnd"]==0 and paused["restPausedMs"]>0
        assert paused["restSource"]==initial_pair["restSource"]
        assert paused["exercises"]==initial_pair["exercises"] and not paused.get("interval")
        await type_pair("What exercise follows this exercise; rest timer status")
        await expect(status).to_contain_text(re.compile(r"Rest timer paused: [1-9]\d* seconds? remaining\."))
        await expect(status).to_contain_text("Dumbbell curl")
        assert await read()==paused
        assert not blocked and not errors,(blocked,errors)

        # Ordinary typed Coach should use the same current saved owner,
        # without leaving an older timer card actionable or going to AI.
        await guide("combined")
        await page.goto(BASE+"/#coach")
        initial_chat=await read()
        before_chat_cancels=await cancellations()
        chat=page.locator("#chat")
        async def send_chat(text):
            await page.locator("#coachIn").fill(text)
            await page.locator("#coachForm").get_by_role("button",name="Send",exact=True).click()
        await send_chat("Pause rest")
        paused_card=chat.locator(".cc-card").filter(has_text="Pause the current rest timer").last
        await expect(paused_card.get_by_role("button",name="Make this change",exact=True)).to_be_visible()
        await send_chat("How much rest is left, and what exercise follows this exercise?")
        last_line=chat.locator(".msg.a").last
        await expect(last_line).to_contain_text(re.compile(r"Rest timer: [1-9]\d* seconds? remaining\."))
        await expect(last_line).to_contain_text("Dumbbell curl")
        await expect(last_line).to_contain_text("On-device answer")
        await expect(paused_card.get_by_role("button",name="Make this change",exact=True)).to_have_count(0)
        await expect(paused_card.get_by_role("status")).to_contain_text("Cancelled")
        await send_chat("yes")
        await expect(last_line).to_contain_text("That was just a readback")
        await send_chat("What exercise follows this exercise and skip the rest timer")
        await expect(last_line).to_contain_text("Ask separately to change the timer")
        assert await read()==initial_chat and await cancellations()==before_chat_cancels
        await send_chat("Pause rest")
        await expect(paused_card.get_by_role("button",name="Make this change",exact=True)).to_be_visible()
        await paused_card.get_by_role("button",name="Make this change",exact=True).click()
        await expect(last_line).to_contain_text("Rest timer paused.")
        chat_paused=await read()
        assert chat_paused["restEnd"]==0 and chat_paused["restPausedMs"]>0
        assert chat_paused["restSource"]==initial_chat["restSource"] and chat_paused["exercises"]==initial_chat["exercises"]
        await send_chat("What exercise follows this exercise; rest timer status")
        await expect(last_line).to_contain_text(re.compile(r"Rest timer paused: [1-9]\d* seconds? remaining\."))
        await expect(last_line).to_contain_text("Dumbbell curl")
        assert await read()==chat_paused and not blocked and not errors,(blocked,errors)
        if combined_only:
            await browser.close()
            print("PASS: combined lifting-rest and following movement reads stay local and cannot approve an old pause")
            return
        await guide("rest")
        initial = await read()
        before_native = await cancellations()
        await say("How much rest is left?")
        await expect(status).to_contain_text(re.compile(r"Rest timer: [1-9]\d* seconds? remaining\."))
        spoken_remaining = int(re.search(r"Rest timer: (\d+)", await status.inner_text()).group(1))
        current_remaining = await page.evaluate("deadline=>Math.ceil((deadline-Date.now())/1000)", initial["restEnd"])
        assert current_remaining <= spoken_remaining <= current_remaining+2
        assert await read() == initial
        assert await cancellations() == before_native
        await say("Can I skip the next exercise?")
        await expect(confirm).to_have_count(0)
        assert await read() == initial
        await say("Skip the rest timer")
        await expect(status).to_contain_text("Skip the current rest timer?")
        await expect(confirm).to_be_visible()
        assert await read() == initial
        assert await cancellations() == before_native
        await say("confirm")
        await expect(status).to_contain_text("Rest timer skipped. Your workout log is unchanged.")
        after = await read()
        assert after == {**{k:v for k,v in initial.items() if k!="restSource"}, "restEnd":0, "restFor":""}
        assert await cancellations() == before_native + 1

        # A later explicit rest request must supersede a pending Guided set
        # review, even if no timer is running.
        await say("I did seven reps at 135 pounds")
        await expect(confirm).to_be_visible()
        await say("Skip the rest timer")
        await expect(status).to_contain_text("No lifting rest timer is running.")
        await expect(confirm).to_have_count(0)
        await say("yes")
        await expect(status).to_contain_text("No rest timer change is waiting for confirmation.")
        assert await read() == after
        assert await cancellations() == before_native + 1

        # Ordinary Coach chat uses the same local action when Guided speech is unavailable.
        await guide("rest")
        await page.goto(BASE+"/#coach")
        initial = await read()
        before_native = await cancellations()
        async def ask(words):
            await page.locator("#coachIn").fill(words)
            await page.locator("#coachForm").get_by_role("button",name="Send",exact=True).click()
        chat=page.locator("#chat")
        await ask("How much rest is left?")
        await expect(chat.locator(".msg.a").last).to_contain_text(re.compile(r"Rest timer: [1-9]\d* seconds? remaining\."))
        assert await read()==initial
        await ask("Cancel the rest timer")
        card=chat.locator(".cc-card").filter(has_text="Skip the current rest timer").last
        await expect(card.get_by_role("button",name="Make this change",exact=True)).to_be_visible()
        assert await read()==initial
        await card.get_by_role("button",name="Cancel",exact=True).click()
        await expect(card.get_by_role("status")).to_contain_text("Cancelled")
        assert await read()==initial
        assert await cancellations()==before_native

        await page.evaluate("async()=>{const w=await RWDB.get('kv','active');w.restEnd=0;w.restFor='';delete w.restSource;await RWDB.put('kv','active',w)}")
        await page.reload()
        frozen=await read()
        await ask("Set today’s cool-down target to 7 minutes")
        older=chat.locator(".cc-card").filter(has_text="Cool-down target").last
        await expect(older.get_by_role("button",name="Make this change",exact=True)).to_be_visible()
        await ask("Skip the rest timer")
        await expect(chat.locator(".msg.a").last).to_contain_text("No lifting rest timer is running.")
        await ask("yes, go ahead")
        await expect(chat.locator(".msg.a").last).to_contain_text("No rest timer change is waiting for confirmation.")
        assert await read()==frozen
        await ask("Rest timer status")
        await expect(chat.locator(".msg.a").last).to_contain_text("No rest timer is running.")
        await ask("okay, go ahead")
        await expect(chat.locator(".msg.a").last).to_contain_text("No rest timer change is waiting for confirmation.")
        assert await read()==frozen
        await older.get_by_role("button",name="Cancel",exact=True).click()

        await guide("stale")
        before_native = await cancellations()
        initial = await read()
        await say("Skip the rest timer")
        await expect(confirm).to_be_visible()
        # Write straight to IndexedDB without updating the page's in-memory rest.
        # This simulates a competing transaction whose notification hasn't arrived.
        newer = {**initial, "restEnd":initial["restEnd"]+60000}
        await page.evaluate("w=>RWDB.put('kv','active',w)", newer)
        await confirm.click()
        await expect(page.get_by_text(re.compile(r"rest timer changed", re.I)).first).to_be_visible()
        assert await read() == newer
        assert await cancellations() == before_native

        await guide("rest")
        before_native=await cancellations()
        snapshot=await read()
        await say("Skip the rest timer")
        await expect(confirm).to_be_visible()
        # Model the clock crossing the deadline *inside* the queued IDB write;
        # no early-skip alarm cancellation may be sent if that happens.
        await page.evaluate("""()=>{
          const write=RWDB.compareAndPutActive, clock=Date.now;
          RWDB.compareAndPutActive=(expected,next,options)=>{
            if(!options?.restDeadline)return write(expected,next,options);
            Date.now=()=>options.restDeadline;
            return write(expected,next,options).finally(()=>{Date.now=clock});
          };
        }""")
        await confirm.click()
        await expect(page.get_by_text(re.compile(r"rest timer changed",re.I)).first).to_be_visible()
        assert await read()==snapshot and await cancellations()==before_native

        for mode in ("warmup", "cardio"):
            await guide(mode)
            if mode == "cardio":
                await page.locator('[data-act=startIntervals]').first.click()
                await page.wait_for_function("async()=>!!(await RWDB.get('kv','active'))?.interval")
            before = await read()
            assert before.get("phaseTimer" if mode=="warmup" else "interval")
            before_native = await cancellations()
            await say("How much rest is left?")
            await expect(status).to_contain_text("No lifting rest timer is running.")
            await say("Skip the rest timer")
            await expect(status).to_contain_text("No lifting rest timer is running.")
            await expect(confirm).to_have_count(0)
            assert await read() == before
            assert await cancellations() == before_native

        # Explicitly named cardio clocks are separate from lifting rest.
        # A deliberate Guided confirmation and a typed Coach confirmation
        # independently reach the same exact local persistence path.
        await say("Pause the cardio intervals")
        await expect(status).to_contain_text("Pause the current cardio interval?")
        await expect(confirm).to_have_count(1)
        assert await read()==before
        await say("confirm")
        await expect(status).to_contain_text("Cardio interval paused. No round was added.")
        paused_cardio=await read()
        assert paused_cardio["interval"]["pausedMs"]>0
        assert paused_cardio=={**before,"interval":{**before["interval"],
            "end":0,"pausedMs":paused_cardio["interval"]["pausedMs"],"hrSpanInterrupted":True}}
        assert await cancellations()==before_native
        await say("Resume interval timer")
        await expect(status).to_contain_text("Resume the paused cardio interval?")
        await say("cancel")
        assert await read()==paused_cardio
        await page.goto(BASE+"/#train")
        await page.reload()
        await page.goto(BASE+"/#coach")
        after_reload_native=await cancellations()
        await ask("Resume interval timer")
        interval_card=chat.locator(".cc-card").filter(has_text="Resume the paused cardio interval").last
        await expect(interval_card).to_be_visible()
        assert await read()==paused_cardio
        await interval_card.get_by_role("button",name="Make this change",exact=True).click()
        await expect(chat.locator(".msg.a").last).to_contain_text("Cardio interval resumed.")
        resumed_cardio=await read()
        assert resumed_cardio=={**before,"interval":{**before["interval"],"end":resumed_cardio["interval"]["end"],"hrSpanInterrupted":True}}
        assert resumed_cardio["interval"]["end"]>0 and await cancellations()==after_reload_native

        # Freeze the exact running deadline once; neither a reload nor the
        # former deadline passing may advance the paused clock or schedule audio.
        starts=lambda:page.evaluate("()=>fixtureNative.filter(x=>x.type==='restStart')")
        clock=lambda:page.evaluate("()=>Date.now()")
        await guide("rest")
        initial=await read()
        before_cancel=await cancellations()
        before_start=await starts()
        await say("Pause my rest timer")
        await expect(status).to_contain_text("Pause the current rest timer?")
        await expect(confirm).to_have_count(1)
        assert await read()==initial
        assert await cancellations()==before_cancel and await starts()==before_start
        before_pause=await clock()
        await say("confirm")
        await expect(status).to_contain_text("Rest timer paused.")
        after_pause=await clock()
        frozen=await read()
        remaining=frozen["restPausedMs"]
        assert initial["restEnd"]-after_pause <= remaining <= initial["restEnd"]-before_pause
        assert frozen=={**initial,"restEnd":0,"restPausedMs":remaining}
        assert await cancellations()==before_cancel+1 and await starts()==before_start
        await say("I did seven reps at 135 pounds")
        await expect(status).to_contain_text("Resume or skip the paused rest timer before logging another set.")
        assert await read()==frozen and await starts()==before_start
        await page.add_init_script("""(()=>{const future=Number(sessionStorage.getItem('fixtureFuture'));
          if(future){const original=Date.now;Date.now=()=>original()+future;}})()""")
        await page.evaluate("()=>sessionStorage.setItem('fixtureFuture','180000')")
        await page.reload()
        await expect(page.locator("#timer")).to_contain_text("Rest paused")
        await expect(page.locator("#restCompletion")).to_be_hidden()
        assert await clock()>initial["restEnd"]
        assert await read()==frozen and not await starts()
        await page.goto(BASE+"/#coach")
        await ask("Rest timer status")
        await expect(chat.locator(".msg.a").last).to_contain_text("Rest timer paused:")
        await ask("Resume rest")
        card=chat.locator(".cc-card").filter(has_text="Resume the paused rest timer").last
        apply=card.get_by_role("button",name="Make this change",exact=True)
        await expect(apply).to_be_visible()
        assert await read()==frozen and not await starts()
        before_resume=await clock()
        await apply.click()
        await expect(chat.locator(".msg.a").last).to_contain_text("Rest timer resumed.")
        after_resume=await clock()
        resumed=await read()
        assert before_resume+remaining <= resumed["restEnd"] <= after_resume+remaining
        assert resumed=={**initial,"restEnd":resumed["restEnd"]}
        native_resume=await starts()
        assert len(native_resume)==1 and native_resume[0]["title"]==initial["restFor"]
        assert abs(native_resume[0]["seconds"]*1000-remaining)<2000
        await page.goto(BASE+"/#train")
        await page.set_viewport_size({"width":320,"height":744})
        await page.evaluate("()=>document.documentElement.style.setProperty('--ts','1.5')")
        pause=page.locator('#timer button[data-act="rest"][data-d="pause"]')
        resume=page.locator('#timer button[data-act="rest"][data-d="resume"]')
        assert await page.locator("#timer").evaluate("""timer=>{
          const box=timer.getBoundingClientRect();
          return timer.scrollWidth<=timer.clientWidth+1&&[...timer.querySelectorAll('button')].every(button=>{
            const region=button.getBoundingClientRect();
            return region.left>=box.left&&region.right<=box.right&&region.width>=44;
          });
        }""")
        await pause.click()
        await expect(resume).to_be_visible()
        train_frozen=await read()
        assert train_frozen["restEnd"]==0 and train_frozen["restPausedMs"]>0
        await resume.click()
        await expect(pause).to_be_visible()
        assert (await read())["exercises"]==initial["exercises"]
        await page.evaluate("()=>sessionStorage.removeItem('fixtureFuture')")
        await page.set_viewport_size({"width":390,"height":844})
        await page.reload()

        await guide("rest")
        current=await read()
        await say("Pause my rest timer")
        await expect(confirm).to_have_count(1)
        newer={**current,"restEnd":current["restEnd"]+45000}
        await page.evaluate("w=>RWDB.put('kv','active',w)",newer)
        c0,s0=await cancellations(),await starts()
        await confirm.click()
        await expect(page.get_by_text(re.compile(r"rest timer changed", re.I)).first).to_be_visible()
        assert await read()==newer and await cancellations()==c0 and await starts()==s0

        # Install a mock phone voice so a fallback cannot go unnoticed.
        # Offline detailed rest text must not leave the device or use the
        # phone voice unless routine readbacks were explicitly enabled.
        for opted_in in (False,True):
            await guide("rest",spoken=True,routine_phone=opted_in)
            await page.evaluate("()=>{fixturePhoneReadbacks.length=0;fixtureInstalled=true;}")
            initial=await read()
            await say("How much rest is left?")
            await expect(status).to_contain_text("Rest timer:")
            assert await read()==initial
            await say("Skip the rest timer")
            await expect(confirm).to_be_visible()
            assert await read()==initial
            await say("confirm")
            await expect(status).to_contain_text("Rest timer skipped. Your workout log is unchanged.")
            assert await read()=={**{k:v for k,v in initial.items() if k!="restSource"}, "restEnd":0,"restFor":""}
            phone=await page.evaluate("()=>fixturePhoneReadbacks")
            if opted_in:
                assert len(phone)==3 and all(line["voice"]=="Fixture local" for line in phone),phone
                assert "Rest timer:" in phone[0]["text"]
                assert "Skip the current rest timer?" in phone[1]["text"]
                assert phone[2]["text"]=="Rest timer skipped. Your workout log is unchanged."
            else:
                assert phone==[],phone

        assert not blocked and not errors, (blocked, errors)
        print("PASS: offline spoken rest readback, reviewed early skip, stale deadline and timer isolation")
        await context.close()
        if not combined_only and voice_pair is None:
            for scenario in ("audio-blocked","media-no-ended","normal","fallback","disabled","optout","left","hidden","selected","selected-fallback","offline-selected","cold","changed","style","consent","held-change","failed","wake-handoff","peer-off","peer-unrelated","peer-held","peer-unrelated-held-read"):
                await natural_rest(browser,scenario)
        await trusted_timer_confirm_releases_capture(browser)
        await trusted_timer_confirm_releases_capture(browser,interval=True)
        await trusted_timer_confirm_releases_capture(browser,cancel=True)
        await trusted_timer_confirm_releases_capture(browser,interval=True,cancel=True)
        for interval in (False,True):
            for paused in (False,True):
                await trusted_timer_confirm_releases_capture(browser,interval=interval,cancel="spoken",paused=paused)
        await browser.close()

asyncio.run(main())
