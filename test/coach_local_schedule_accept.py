"""Exact schedule and log-count questions work with AI disabled or offline."""
import asyncio
from datetime import datetime, timezone
import json, os, re
from playwright.async_api import async_playwright, expect
from unfold import UNFOLD

BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")

async def local_profile_context(browser, mode="configured"):
    ctx=await browser.new_context(service_workers="block",viewport={"width":390,"height":844})
    await ctx.add_init_script(UNFOLD)
    traffic=[]
    async def no_provider(r):
        if not r.request.url.startswith(BASE+"/") or r.request.method!="GET":
            traffic.append(r.request.url);return await r.abort()
        if r.request.url.endswith("/api/health"):
            return await r.fulfill(json={"ok":True,"ai":False,"passcode":False})
        return await r.continue_()
    await ctx.route("**/*",no_provider)
    await ctx.add_init_script("""window.RW_NATIVE={guidedCoach:true};window.profileBridge=[];window.profileSpeech=[];
      window.ReactNativeWebView={postMessage:raw=>profileBridge.push(JSON.parse(raw))};
      window.SpeechSynthesisUtterance=class{constructor(text){this.text=text}};
      Object.defineProperty(window,'speechSynthesis',{value:{getVoices:()=>[{localService:true,lang:'en-US'}],
        cancel(){},speak(u){profileSpeech.push(u.text);queueMicrotask(()=>u.onend?.());}}});""")
    page=await ctx.new_page()
    await page.goto(BASE+"/#coach")
    field=page.locator("#coachIn")
    await expect(field).to_be_visible()
    await page.evaluate("""async mode=>{
      const s=window.__rw.state.S, n=Date.now();
      Object.assign(s.settings,{aiConsent:false,guideAutoStart:false,guideEffort:false,
        guidedWarmupOffer:false,guideSpoken:true,deviceVoiceFallback:true,deviceRoutineReadback:true});
      s.profile={...s.profile,equipment:['bb'],limitNotes:'Private note Alpha-413',avoid:'Private advice Beta-547'};
      if(mode==='unset')delete s.profile.limits;
      else s.profile.limits=mode==='empty'?[]:['spine','knee','Secret private imported string'];
      await RWDB.put('kv','state',s);
      const w={id:'local-profile-active',name:'Workout',start:n-120000,swaps:[],exercises:[
        {uid:'curl',exId:'dumbbell-curl',name:'Dumbbell curl',kind:'strength',target:{sets:1,reps:'8',rest:90},
        sets:[{id:'one',t:'n',done:false,r:'',w:'',u:'lb'}]}]};
      if(mode!=='unset')w.equipmentToday={version:1,available:mode==='empty'?[]:['db'],
        gym:{id:'PRIVATE-GYM-ID',label:'Private named gym'}};
      await RWDB.put('kv','active',w);
    }""",mode)
    await page.reload()
    before=await page.evaluate("()=>Promise.all([RWDB.get('kv','active'),RWDB.get('kv','state'),RWDB.all('sessions'),RWDB.all('programs')])")
    async def ask(text):
        await field.fill(text);await field.press("Enter")
        dialog=page.get_by_role("dialog",name="Private profile readback")
        await expect(dialog).to_be_visible()
        text=await dialog.inner_text()
        await dialog.get_by_role("button",name="Done").click()
        return text
    limits=await ask("What training restrictions are saved?")
    expected={"configured":"Spine loading, Knee stress","unset":"No structured training restriction list is saved",
        "empty":"No structured training restrictions are selected","guided":"Spine loading, Knee stress","stale":"Spine loading, Knee stress"}[mode]
    assert expected in limits,limits
    if mode=="stale":
        await page.evaluate("""async()=>{const w=await RWDB.get('kv','active');w.equipmentToday.available=['bk'];
          await RWDB.put('kv','active',w);}""")
        before[0]=await page.evaluate("()=>RWDB.get('kv','active')")
    equipment=await ask("What equipment do I have for this workout?")
    assert {"configured":"dumbbells","guided":"dumbbells","unset":"no equipment has been confirmed","empty":"bodyweight only","stale":"couldn’t verify the equipment"}[mode] in equipment.lower(),equipment
    await expect(page.locator("#chat .msg")).to_have_count(0)
    chat=(await page.locator("#chat").inner_text())+limits+equipment
    assert not any(secret in chat for secret in ("Alpha-413","Beta-547","Secret private","PRIVATE-GYM-ID","Private named gym"))
    if mode=="guided":
        await page.goto(BASE+"/#train")
        await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
        await page.get_by_label("Speak workout cues",exact=True).check()
        await page.get_by_role("button",name="Start guided workout",exact=True).click()
        await page.get_by_role("button",name="Type check-in",exact=True).click()
        await page.locator("#guideInput").fill("What training restrictions are saved?")
        await page.locator("#guideForm").get_by_role("button",name="Send",exact=True).click()
        await expect(page.locator("#guidedStatus")).to_contain_text(expected)
        assert not await page.evaluate("()=>profileSpeech.some(t=>t.includes('Spine loading')||t.includes('Knee stress'))")
        assert not await page.evaluate("()=>profileBridge.some(m=>m.type==='guidedListen')")
    after=await page.evaluate("()=>Promise.all([RWDB.get('kv','active'),RWDB.get('kv','state'),RWDB.all('sessions'),RWDB.all('programs')])")
    assert after[0]==before[0] and after[2:]==before[2:]
    assert after[1]["profile"]==before[1]["profile"] and not traffic,traffic
    await ctx.close()


async def local_physical_profile(browser, mode="configured"):
    ctx=await browser.new_context(service_workers="block",viewport={"width":390,"height":844})
    await ctx.add_init_script(UNFOLD)
    traffic=[]
    async def no_provider(r):
        if not r.request.url.startswith(BASE+"/") or r.request.method!="GET":
            traffic.append(r.request.url);return await r.abort()
        if r.request.url.endswith("/api/health"):
            return await r.fulfill(json={"ok":True,"ai":False,"passcode":False})
        return await r.continue_()
    await ctx.route("**/*",no_provider)
    await ctx.add_init_script("""window.RW_NATIVE={guidedCoach:true,platform:"ios",coachWake:true};window.profileBridge=[];window.profileSpeech=[];
      window.ReactNativeWebView={postMessage:raw=>profileBridge.push(JSON.parse(raw))};
      window.SpeechSynthesisUtterance=class{constructor(text){this.text=text}};
      Object.defineProperty(window,'speechSynthesis',{value:{getVoices:()=>[{localService:true,lang:'en-US'}],
        cancel(){},speak(u){profileSpeech.push(u.text);queueMicrotask(()=>u.onend?.());}}});""")
    page=await ctx.new_page()
    await page.goto(BASE+"/#coach")
    field=page.locator("#coachIn")
    await expect(field).to_be_visible()
    await page.evaluate("""async mode=>{
      const s=window.__rw.state.S, n=Date.now();
      Object.assign(s.settings,{aiConsent:false,guideAutoStart:false,guideEffort:false,
        guidedWarmupOffer:false,guideSpoken:true,deviceVoiceFallback:true,deviceRoutineReadback:true,
        coachWakeEnabled:mode.startsWith('home'),coachMicMuted:false,coachName:'Coach'});
      s.profile={...s.profile,equipment:['bb'],limitNotes:'Private note Alpha-413',avoid:'Private advice Beta-547'};
      Object.assign(s.profile,{age:44,heightIn:70,weightLb:173.2,goalWeightLb:160,bodyFatPct:14.8,dob:'SECRET-DOB'});
      if(mode==='unset')delete s.profile.age;
      if(mode==='invalid')s.profile.age='44.8';
      await RWDB.put('kv','state',s);
      const w={id:'local-profile-active',name:'Workout',start:n-120000,swaps:[],exercises:[
        {uid:'curl',exId:'dumbbell-curl',name:'Dumbbell curl',kind:'strength',target:{sets:1,reps:'8',rest:90},
        sets:[{id:'one',t:'n',done:false,r:'',w:'',u:'lb'}]}]};
      if(mode!=='unset')w.equipmentToday={version:1,available:mode==='empty'?[]:['db'],
        gym:{id:'PRIVATE-GYM-ID',label:'Private named gym'}};
      if(!mode.startsWith('home'))await RWDB.put('kv','active',w);
    }""",mode)
    await page.reload()

    async def replace_profile_in_another_window():
        writer=await ctx.new_page()
        await writer.route("**/profile-local-writer",lambda r:r.fulfill(content_type="text/html",body='<script src="/db.js"></script>'))
        await writer.goto(BASE+"/profile-local-writer")
        await writer.wait_for_function("()=>!!window.RWDB")
        await writer.evaluate("""async()=>{
          const state=await RWDB.get('kv','state');
          await RWDB.put('kv','state',{...state,profile:{age:51,profileUpdatedAt:Date.now()}});
        }""")
        await writer.close()

    if mode in ("home","home-replaced"):
        await page.goto(BASE+"/#today")
        await page.wait_for_function("()=>profileBridge.some(m=>m.type==='coachWakePoll'&&m.name==='Coach')")
        await page.evaluate("""()=>{
          const arm=profileBridge.findLast(m=>m.type==='coachWakePoll');
          dispatchEvent(new CustomEvent('rw-coach-wake',{detail:{name:arm.name,epoch:arm.epoch}}));
        }""")
        panel=page.get_by_role("dialog",name="Talk to Coach",exact=True)
        await expect(panel).to_be_visible()
        await page.wait_for_function("()=>profileBridge.filter(m=>m.type==='guidedListen'&&m.source==='wake').length===1")
        await page.evaluate("""()=>dispatchEvent(new CustomEvent('rw-guided-result',{detail:{
          id:profileBridge.findLast(m=>m.type==='guidedListen').id,text:'How old am I?'}}))""")
        status=panel.locator("#liveCoachStatus")
        await expect(status).to_have_text("Saved age: 44 years.")
        assert not await page.evaluate("()=>profileSpeech.length")
        if mode=="home-replaced":
            await replace_profile_in_another_window()
            await expect(status).to_have_text("Private profile readback closed.")
            await expect(status).not_to_contain_text("51 years")
        else:
            await page.evaluate("""()=>{Object.defineProperty(document,'hidden',{configurable:true,value:true});
              document.dispatchEvent(new Event('visibilitychange'));}""")
            await expect(status).not_to_contain_text("44 years")
        assert await page.evaluate("()=>profileBridge.filter(m=>m.type==='guidedListen').length") == 1
        assert await page.evaluate("async age=>!(await RWDB.get('kv','chat'))?.length && (await RWDB.get('kv','state')).profile.age===age",51 if mode=="home-replaced" else 44)
        assert not traffic,traffic
        await ctx.close()
        print("PASS exact native Home wake age answer stays written, private, and clears on background")
        return

    async def ask(question):
        await field.fill(question);await field.press("Enter")
    dialog=page.get_by_role("dialog",name="Private profile readback")
    if mode in ("changed","hidden"):
        await page.evaluate("""()=>{const get=RWDB.get;
          RWDB.get=async (store,key)=>{
            const result=await get(store,key);
            if(store==='kv'&&key==='state'){
              RWDB.get=get;
              await new Promise(resolve=>window.releaseProfile=resolve);
            }
            return result;
          };
        }""")
    await ask("How old am I?")
    if mode in ("changed","hidden"):
        await page.wait_for_function("()=>!!window.releaseProfile")
        await page.evaluate("""async mode=>{
          if(mode==='changed'){
            const state=await RWDB.get("kv","state");
            state.profile={age:49,profileUpdatedAt:Date.now()};
            await RWDB.put("kv","state",state);
          }else {
            Object.defineProperty(document,"hidden",{value:true,configurable:true});
            document.dispatchEvent(new Event("visibilitychange"));
          }
          window.releaseProfile();
        }""",mode)
        if mode=="changed":
            await expect(dialog).to_contain_text("couldn’t verify")
            await expect(dialog).not_to_contain_text("44 years")
            await expect(dialog).not_to_contain_text("49 years")
        else:
            await expect(dialog).to_have_count(0)
    else:
        await expect(dialog).to_contain_text("44 years" if mode!="unset" and mode!="invalid" else "No valid age is saved")
        await expect(dialog).not_to_contain_text("SECRET-DOB")
        await expect(dialog).not_to_contain_text("Alpha-413")
        await expect(dialog).not_to_contain_text("173.2")
        await dialog.get_by_role("button",name="Done").click()
    if mode=="saved":
        for question,value in (("How tall am I?","70 inches"),("How much do I weigh?","173.2 lb"),
            ("What is my goal weight?","160 lb"),("What is my body fat percentage?","14.8%")):
            await ask(question)
            await expect(dialog).to_contain_text(value)
            await dialog.get_by_role("button",name="Done").click()
    if mode in ("guided","guided-replaced"):
        await page.goto(BASE+"/#train")
        await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
        await page.get_by_label("Speak workout cues",exact=True).check()
        await page.get_by_role("button",name="Start guided workout",exact=True).click()
        await page.evaluate("()=>dispatchEvent(new Event('rw-guided-wake'))")
        await page.wait_for_function("()=>profileBridge.filter(m=>m.type==='guidedListen').length===1")
        await page.evaluate("""()=>dispatchEvent(new CustomEvent("rw-guided-result",
          {detail:{id:profileBridge.find(m=>m.type==='guidedListen').id,text:"How old am I?"}}))""")
        await expect(page.locator("#guidedStatus")).to_contain_text("44 years")
        assert not await page.evaluate("()=>profileSpeech.some(t=>t.includes('44 years'))")
        assert await page.evaluate("()=>profileBridge.filter(m=>m.type==='guidedListen').length===1")
        if mode=="guided-replaced":
            await replace_profile_in_another_window()
            await expect(page.locator("#guidedStatus")).to_have_text("Private profile readback closed.")
            await expect(page.locator("#guidedStatus")).not_to_contain_text("51 years")
            assert not await page.evaluate("()=>profileSpeech.some(t=>t.includes('51 years'))")
    assert await page.evaluate("async()=>!(await RWDB.get('kv','chat'))?.length")
    assert not traffic,traffic
    await ctx.close()


async def next_saved_movement_readback(browser):
    """Read the following saved block without advancing, skipping, or calling a provider."""
    ctx=await browser.new_context(viewport={"width":390,"height":844},is_mobile=True,has_touch=True,service_workers="block")
    await ctx.add_init_script(UNFOLD)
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
    await ctx.add_init_script("""
      window.RW_NATIVE={guidedCoach:true,platform:'ios'};
      window.nextNative=[];
      window.ReactNativeWebView={postMessage:m=>nextNative.push(JSON.parse(m))};
      window.nextDictate=(id,text)=>dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text}}));
    """)
    page=await ctx.new_page()
    page.set_default_timeout(8000)
    errors=[]
    page.on("pageerror",lambda err:errors.append(str(err)))
    await page.goto(BASE+"/#coach")
    field=page.get_by_role("textbox",name="Message")
    await expect(field).to_be_visible()
    await page.evaluate("""async()=>{
      const start=Date.now()-3600000;
      await RWDB.put('sessions','readback-history',{id:'readback-history',start,end:start+180000,
        name:'Neighboring workout',source:'repwright',exercises:[],setCount:0,prs:[]});
    }""")
    question="What comes after this exercise?"

    async def seed(mode):
        await page.evaluate("""async mode=>{
          const state=(await RWDB.get('kv','state'))??window.__rw.state.S;
          Object.assign(state.settings,{guideAutoStart:false,guidedWarmupOffer:false,guideHeartRate:false,
            guideEffort:false,coachMicMuted:false,aiConsent:false});
          await RWDB.put('kv','state',state);
          if(mode==='no-active'){await RWDB.del('kv','active');return;}
          const now=Date.now(), cardio=(uid,exId,name,minutes)=>({uid,exId,name,kind:'cardio',
            target:{sets:1,reps:minutes+' min',rest:0},sets:[{id:uid+'-set',t:'n'}]});
          const e=cardio('elliptical','elliptical-steady','Elliptical',7);
          const b=cardio('bike','spin-bike-steady','Spin bike',7);
          const r=cardio('row','rowing-machine-steady','Rowing machine',6);
          if(['logged','last','finished'].includes(mode))Object.assign(e.sets[0],{done:true,at:now-10000,min:'7.00'});
          if(mode==='skipped')e.skipped='busy';
          if(['last','finished'].includes(mode))Object.assign(b.sets[0],{done:true,at:now-5000,min:'7.00'});
          if(mode==='finished')r.skipped='busy';
          const workout={id:'cardio-split-'+mode,name:'Saved cardio split',start:now-30000,
            exercises:[e,b,r],swaps:[]};
          if(mode==='same-catalog'){
            workout.exercises.splice(1,0,cardio('elliptical-second','elliptical-steady','Elliptical',4));
          }
          if(mode.startsWith('later-after-split')){
            const earlier=cardio('earlier-bike','spin-bike-steady','Spin bike (earlier block)',4);
            Object.assign(earlier.sets[0],{done:true,at:now-20000,min:'4.00',hr:'128'});
            workout.exercises.unshift(earlier);
            if(mode.endsWith('interval'))Object.assign(b,{exId:'spin-bike-intervals',target:{sets:1,reps:'30 s hard',rest:60}});
          }
          if(mode==='duplicate-id')b.uid=e.uid;
          if(mode==='running'){
            workout.interval={steady:true,work:420,recovery:0,exercise:b.uid,exId:b.exId,
              sets:['bike-set'],index:0,phase:'work',end:now+390000};
          }
          await RWDB.put('kv','active',workout);
        }""",mode)
        await page.reload()

    async def read():
        return await page.evaluate("()=>Promise.all([RWDB.get('kv','active'),RWDB.all('sessions'),RWDB.all('programs')])")

    async def ask_typed(expected, text=question):
        before=await read()
        await field.fill(text)
        await field.press("Enter")
        reply=page.locator("#chat .msg.a").last
        await expect(reply).to_contain_text(expected)
        await expect(reply).to_contain_text("On-device answer")
        assert await read()==before

    for mode, expected in [
        ("initial",re.compile(r"Spin bike.*7 (?:min|minutes)",re.I)),
        ("logged",re.compile(r"Rowing machine.*6 (?:min|minutes)",re.I)),
        ("skipped",re.compile(r"Rowing machine.*6 (?:min|minutes)",re.I)),
        ("running","After Spin bike, the next saved movement is Rowing machine (6 min)."),
        ("last","There’s no unfinished movement after Rowing machine in this workout."),
        ("finished","There are no unfinished movements in this workout."),
        ("no-active","There isn’t a workout in progress. Open Train to continue a workout."),
    ]:
        await seed(mode)
        await ask_typed(expected)

    await seed("same-catalog")
    await ask_typed("After Elliptical, the next saved cardio block is Elliptical (4 min).",
                    "What’s the next cardio block after this cardio block?")
    await seed("duplicate-id")
    await ask_typed("I couldn’t verify which movement is current. Check Train before continuing.")

    await seed("initial")
    await field.fill("Change spin bike to 9 minutes for this workout only")
    await field.press("Enter")
    review=page.get_by_role("button",name="Make this change",exact=True).last
    await expect(review).to_be_visible()
    await ask_typed("After Elliptical, the next saved movement is Spin bike (7 min).")
    await ask_typed("That was just a readback.", "Yes, go ahead")
    # Readback and broad assent did not change the plan; the separately
    # labeled review still works if the athlete deliberately selects it.
    await expect(review).to_be_visible()
    await review.click()
    await expect(page.locator("#chat .msg.a").last).to_contain_text("Saved Spin bike")
    assert (await read())[0]["exercises"][1]["target"]["reps"]=="9 min"

    await seed("initial")
    await page.goto(BASE+"/#train")
    await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
    await page.locator("#guideSpoken").uncheck()
    await page.locator("#guideEffort").uncheck()
    await page.locator("#guideStart").click()
    before=await read()
    status=page.locator("#guidedStatus")

    async def speak(text):
        previous=await page.evaluate("()=>nextNative.filter(m=>m.type==='guidedListen').length")
        await page.get_by_role("button",name="Voice check-in",exact=True).click()
        await page.wait_for_function("n=>nextNative.filter(m=>m.type==='guidedListen').length>n",arg=previous)
        await page.evaluate("text=>nextDictate(nextNative.findLast(m=>m.type==='guidedListen').id,text)",text)

    await speak(question)
    await expect(status).to_contain_text(re.compile(r"Spin bike.*7 (?:min|minutes)",re.I))
    assert await read()==before
    await speak("What’s next?")
    await expect(status).to_contain_text("Elliptical")
    await expect(status).not_to_contain_text("Spin bike")
    assert await read()==before

    # A person may deliberately start a later split block without
    # logging an earlier one. The live timer, not the first open row,
    # anchors both versions of the read-only next question.
    await page.goto(BASE+"/#coach")
    await seed("later-after-split")
    await page.goto(BASE+"/#train")
    await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
    await page.locator("#guideSpoken").uncheck()
    await page.locator("#guideEffort").uncheck()
    await page.locator("#guideStart").click()
    before_start=await read()
    await page.evaluate("async()=>{document.querySelectorAll('.train-more,.phase-fold').forEach(d=>d.open=true);for(let i=0;i<40;i++){const b=document.querySelector('.exc-fold[aria-expanded=false]');if(!b)break;b.click();await new Promise(r=>setTimeout(r,30));}}"); await page.locator("#ex-bike").get_by_role("button",name="Start cardio",exact=True).click()
    await page.wait_for_function("async()=> (await RWDB.get('kv','active'))?.interval?.exercise==='bike'")
    underway=await read()
    assert [s["uid"] for s in underway[0]["exercises"]]==["earlier-bike","elliptical","bike","row"]
    assert underway[0]["exercises"] == before_start[0]["exercises"]
    assert underway[0]["exercises"][0]["sets"][0]["hr"]=="128"
    assert not underway[0]["exercises"][1]["sets"][0].get("done")
    assert underway[1:]==before_start[1:]
    await speak(question)
    await expect(status).to_contain_text("After Spin bike, the next saved movement is Rowing machine (6 min).")
    await speak("What’s next?")
    await expect(status).to_contain_text("Your cardio timer is on Spin bike.")
    await expect(status).to_contain_text("Rowing machine")
    await expect(status).to_contain_text("An earlier movement is still unfinished.")
    assert await read()==underway
    await page.goto(BASE+"/#coach")
    await seed("later-after-split-interval")
    await page.goto(BASE+"/#train")
    await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
    await page.locator("#guideSpoken").uncheck()
    await page.locator("#guideEffort").uncheck()
    await page.locator("#guideStart").click()
    await page.locator("#ex-bike").get_by_role("button",name="Start intervals",exact=True).click()
    await page.get_by_role("button",name="Pause cardio intervals",exact=True).click()
    await expect(page.get_by_role("button",name="Resume cardio intervals",exact=True)).to_be_visible()
    paused=await read()
    await speak("What’s next?")
    await expect(status).to_contain_text("Your paused cardio timer is on Spin bike.")
    await expect(status).to_contain_text("Rowing machine")
    assert await read()==paused
    assert not posts and not errors,(posts,errors)
    await ctx.close()

async def resume_saved_workout_readback(browser):
    """Resume means one verified existing workout, never a new session."""
    ctx=await browser.new_context(viewport={"width":390,"height":844},is_mobile=True,has_touch=True,service_workers="block")
    await ctx.add_init_script(UNFOLD)
    requests=[]
    async def no_provider(r):
        if not r.request.url.startswith(BASE+"/"):
            return await r.abort()
        if r.request.url.endswith("/api/health"):
            return await r.fulfill(json={"ok":True,"ai":False,"passcode":False})
        if r.request.method!="GET":
            requests.append(r.request.url)
            return await r.abort()
        return await r.continue_()
    await ctx.route("**/*",no_provider)
    await ctx.add_init_script("""
      window.RW_NATIVE={guidedCoach:true,platform:'ios'};
      window.resumeNative=[];
      window.ReactNativeWebView={postMessage:m=>resumeNative.push(JSON.parse(m))};
    """)
    writer=await ctx.new_page()
    await writer.route("**/passive-resume-writer",lambda r:r.fulfill(content_type="text/html",body='<script src="/db.js"></script>'))
    await writer.goto(BASE+"/passive-resume-writer")
    page=await ctx.new_page()
    page.set_default_timeout(8000)
    errors=[]
    page.on("pageerror",lambda err:errors.append(str(err)))
    await page.clock.set_fixed_time(datetime(2026,12,7,12,tzinfo=timezone.utc))
    await page.goto(BASE+"/#coach")
    field=page.get_by_role("textbox",name="Message")
    reply=page.locator("#chat .msg.a").last
    await expect(field).to_be_visible()
    await page.evaluate("""async()=>{
      const now=Date.now();
      await RWDB.put('sessions','prior-workout',{id:'prior-workout',name:'Archived activity',start:now-7200000,end:now-5400000,
        exercises:[],source:'repwright',setCount:0,prs:[]});
    }""")

    async def seed(mode):
        await ctx.set_offline(False)
        await page.goto(BASE+"/#coach")
        await expect(field).to_be_visible()
        await page.evaluate("""async mode=>{
          const state=(await RWDB.get('kv','state'))??window.__rw.state.S;
          Object.assign(state.settings,{guideAutoStart:false,coachMicMuted:false,aiConsent:false,readinessCheckIn:true});
          await RWDB.put('kv','state',state);
          if(mode==='absent'){await RWDB.del('kv','active');return;}
          const now=Date.now(), at=now-15000;
          const workout={id:'resume-'+mode,name:'Exact unfinished training',start:now-180000,
            restEnd:now+120000,restFor:'Barbell bench press',restSource:{exercise:'bench',set:'first',at},
            swaps:[],exercises:[{uid:'bench',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',
              target:{sets:2,reps:'8',rest:120},sets:[{id:'first',t:'n',w:'135',u:'lb',r:'8',done:true,at,
                feedback:{note:'Keep the logged effort',effort:'right',stoppedEarly:false}},{id:'second',t:'n',done:false}]}]};
          if(mode==='contextual-buttons')workout.exercises.push({uid:'bike',exId:'spin-bike-steady',name:'Spin bike',kind:'cardio',
            target:{sets:1,reps:'7 min',rest:0},sets:[{id:'following',t:'n',done:false}]});
          await RWDB.put('kv','active',workout);
        }""",mode)
        await page.reload()
        await expect(field).to_be_visible()
        await page.evaluate("""()=>{
          window.resumeWrites=[];
          for(const key of ['put','compareAndPutActive','compareAndStartScheduledWorkout']){
            const original=RWDB[key];
            if(typeof original!=='function')continue;
            RWDB[key]=(...args)=>{
              if(key!=='put'||args[0]==='kv'&&args[1]==='active')resumeWrites.push(key);
              return original(...args);
            };
          }
        }""")
        await ctx.set_offline(True)

    async def ask():
        await field.fill("Resume my workout")
        await field.press("Enter")

    read=lambda:page.evaluate("""()=>Promise.all([RWDB.get('kv','active'),RWDB.all('sessions'),RWDB.all('programs')])""")
    await seed("saved")
    before=await read()
    await ask()
    await expect(page).to_have_url(BASE+"/#train")
    await expect(page.locator(".toast")).to_contain_text("Resumed your saved workout.")
    await expect(page.get_by_role("heading",name="Exact unfinished training",exact=True)).to_be_visible()
    await expect(page.locator("#timer")).to_have_attribute("data-until",str(before[0]["restEnd"]))
    assert await read()==before
    assert await page.evaluate("()=>resumeWrites")==[]
    assert not await page.evaluate("()=>resumeNative.some(m=>m.type==='guidedListen')")

    await seed("absent")
    before=await read()
    await ask()
    await expect(reply).to_contain_text("There isn’t a saved workout in progress. Nothing was started.")
    await expect(reply).to_contain_text("On-device answer")
    await expect(page).to_have_url(BASE+"/#coach")
    assert await read()==before
    assert await page.evaluate("()=>resumeWrites")==[]

    # The hero methods are only present when there is an active workout,
    # and use the existing local handlers without entering any chat text.
    contextual=page.get_by_role("group",name="Workout in progress",exact=True)
    await expect(contextual).to_have_count(0)
    await seed("contextual-buttons")
    before=await read()
    await expect(contextual).to_be_visible()
    await expect(field).to_have_value("")
    await contextual.get_by_role("button",name="Following exercise",exact=True).click()
    await expect(reply).to_contain_text("After Barbell bench press, the next saved movement is Spin bike (7 min).")
    await expect(reply).to_contain_text("On-device answer")
    await expect(page).to_have_url(BASE+"/#coach")
    await expect(field).to_have_value("")
    assert await read()==before
    await contextual.get_by_role("button",name="Resume workout",exact=True).click()
    await expect(page).to_have_url(BASE+"/#train")
    await expect(page.locator("#timer")).to_have_attribute("data-until",str(before[0]["restEnd"]))
    assert await read()==before
    assert await page.evaluate("()=>resumeWrites")==[]
    assert not await page.evaluate("()=>resumeNative.some(m=>m.type==='guidedListen')")

    for mode in ("route-left","route-returned","active-replaced"):
        await seed(mode)
        before=await read()
        await page.evaluate("""()=>{
          const read=RWDB.get;
          RWDB.get=async(store,key)=>{
            if(store==='kv'&&key==='active'){
              RWDB.get=read;
              await new Promise(resolve=>{window.releaseResumeVerification=resolve;});
              const active=await read(store,key);
              window.finishedResumeVerification=true;
              return active;
            }
            return read(store,key);
          };
        }""")
        await ask()
        await page.wait_for_function("()=>!!window.releaseResumeVerification")
        expected_route="/#coach"
        if mode.startswith("route-"):
            await page.locator('#tabs a[href="#progress"]').click()
            await expect(page).to_have_url(BASE+"/#progress")
            if mode=="route-returned":
                await page.goto(BASE+"/#coach")
                await expect(field).to_be_visible()
            else:
                expected_route="/#progress"
        else:
            await writer.evaluate("""async()=>{
              const active=await RWDB.get('kv','active');
              active.id='newer-resume-workout';active.name='Replacement training';
              await RWDB.put('kv','active',active);
            }""")
            before=await read()
        await page.evaluate("()=>releaseResumeVerification()")
        await page.wait_for_function("()=>window.finishedResumeVerification")
        if mode=="active-replaced":
            await expect(reply).to_contain_text("The saved workout changed while I was checking.")
        elif mode=="route-returned":
            await expect(reply).to_contain_text("The screen changed. I didn’t open a workout.")
        else:
            await page.evaluate("()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))")
        await expect(page).to_have_url(BASE+expected_route)
        assert await read()==before
        assert await page.evaluate("()=>resumeWrites")==[]
        assert not await page.evaluate("()=>resumeNative.some(m=>m.type==='guidedListen')")

    # The local command field in the Voice panel is also explicit, even
    # without a live connection; it must close before showing the same Train.
    await seed("panel")
    before=await read()
    await page.get_by_role("button",name="Talk to Coach",exact=True).first.click()
    panel=page.get_by_role("dialog",name="Talk to Coach",exact=True)
    local_field=panel.get_by_role("textbox",name="Command or question",exact=True)
    await local_field.fill("Resume my workout")
    await local_field.press("Enter")
    await expect(page).to_have_url(BASE+"/#train")
    await expect(panel).to_have_count(0)
    assert await read()==before
    assert await page.evaluate("()=>resumeWrites")==[]
    assert not await page.evaluate("()=>resumeNative.some(m=>m.type==='guidedListen')")

    await ctx.add_init_script("""window.resumeSpeech=[];
      window.SpeechSynthesisUtterance=class{constructor(text){this.text=text;}};
      Object.defineProperty(window,'speechSynthesis',{value:{
        getVoices(){return[{name:'Fixture local',lang:'en-US',localService:true}]},
        cancel(){},speak(u){resumeSpeech.push(u.text);setTimeout(()=>u.onend?.(),0);}
      }});
    """)
    async def reopen_train():
        await ctx.set_offline(False)  # the existing route filter still permits only loopback
        await page.goto(BASE+"/#train")
        await page.reload()
        await expect(page.locator("#timer")).to_be_visible()
    prefs=lambda:page.evaluate("async()=>(await RWDB.get('kv','state')).settings")
    start_guided=page.get_by_role("button",name="Guided Coach options",exact=True)
    resume_guided=page.get_by_role("button",name="Resume Guided Coach",exact=True)
    end_guided=page.get_by_role("button",name="End guidance",exact=True)
    async def deliberately_start():
        await start_guided.click()
        await page.locator("#guideSpoken").check()
        await page.locator("#guideEffort").uncheck()
        await page.locator("#guideStart").click()
        await expect(end_guided).to_be_visible()
    expect_silent=lambda:page.evaluate("()=>resumeSpeech.length===0&&!resumeNative.some(m=>m.type==='guidedListen')")

    await seed("manual-guidance")
    await reopen_train()
    exercise=await read()
    assert not (await prefs())["guideAutoStart"]
    await expect(resume_guided).not_to_be_visible()
    await deliberately_start()
    assert await page.evaluate("()=>JSON.parse(sessionStorage.getItem('beyondrep.guided-resume.v1'))")==[exercise[0]["id"],exercise[0]["start"]]
    baseline_prefs=await prefs()
    assert not baseline_prefs["guideAutoStart"] and await read()==exercise
    await reopen_train()
    await expect(end_guided).not_to_be_visible()
    await expect(resume_guided).to_be_visible()
    await expect(start_guided).to_be_visible()  # reopening setup is still possible
    assert await expect_silent() and await read()==exercise and await prefs()==baseline_prefs
    await page.evaluate("""()=>{
      const get=RWDB.get;
      RWDB.get=async(store,key)=>{
        if(store!=='kv'||key!=='active')return get(store,key);
        RWDB.get=get;
        const exact=await get(store,key);
        return {...exact,start:exact.start+1};
      };
    }""")
    await resume_guided.click()
    await expect(page.locator(".toast")).to_contain_text("Couldn’t verify the active workout for Guided Coach.")
    await expect(end_guided).not_to_be_visible()
    assert await expect_silent() and await read()==exercise and await prefs()==baseline_prefs
    await resume_guided.click()
    await expect(end_guided).to_be_visible()
    await expect(page.locator("#guidedStatus")).to_contain_text(re.compile("rest",re.I))
    await expect(page.locator("#timer")).to_have_attribute("data-until",str(exercise[0]["restEnd"]))
    assert await expect_silent() and await read()==exercise and await prefs()==baseline_prefs
    # The resumed guide accepts a deliberate local check-in without
    # discarding the existing rest deadline or replaying an older intent.
    async def resumed_dictate(words):
        count=await page.evaluate("()=>resumeNative.filter(m=>m.type==='guidedListen').length")
        await page.get_by_role("button",name="Voice check-in",exact=True).click()
        await page.wait_for_function("n=>resumeNative.filter(m=>m.type==='guidedListen').length>n",arg=count)
        await page.evaluate("""words=>dispatchEvent(new CustomEvent('rw-guided-result',{
          detail:{id:resumeNative.findLast(m=>m.type==='guidedListen').id,text:words}}))""",words)
    await resumed_dictate("This set felt hard, and I had two reps left")
    await expect(page.locator("#guidedStatus")).to_contain_text("2 reps in reserve")
    assert await read()==exercise
    await resumed_dictate("confirm")
    await expect(page.locator("#guidedStatus")).to_contain_text("Saved the effort rating and 2 reps in reserve")
    exercise[0]["exercises"][0]["sets"][0]["feedback"]["effort"]="hard"
    exercise[0]["exercises"][0]["sets"][0]["rir"]=2
    assert await read()==exercise and await prefs()==baseline_prefs
    await end_guided.click()
    await expect(end_guided).not_to_be_visible()
    await reopen_train()
    await expect(resume_guided).not_to_be_visible()
    await expect(start_guided).to_be_visible()
    assert await page.evaluate("()=>sessionStorage.getItem('beyondrep.guided-resume.v1')") is None
    # Ending guidance records the pre-existing user opt-out only. It must
    # not rewrite the active clock, settings, saved sets or session history.
    assert await expect_silent() and await read()==[{**exercise[0],"guidanceOff":True},*exercise[1:]]
    assert await prefs()==baseline_prefs
    await deliberately_start()
    await reopen_train()
    await expect(resume_guided).to_be_visible()
    # A replacement can intentionally reuse an ID; its start still differs.
    await writer.evaluate("""async()=>{
      const active=await RWDB.get('kv','active');
      await RWDB.put('kv','active',{...active,start:active.start+1,name:'New workout with reused fixture ID'});
    }""")
    await reopen_train()
    await expect(page.get_by_role("heading",name="New workout with reused fixture ID")).to_be_visible()
    await expect(start_guided).to_be_visible()
    await expect(resume_guided).not_to_be_visible()
    assert await expect_silent() and await prefs()==baseline_prefs
    after_replace=await read()
    assert after_replace==[{**exercise[0],"start":exercise[0]["start"]+1,"name":"New workout with reused fixture ID"},*exercise[1:]]

    assert not requests and not errors,(requests,errors)
    await ctx.close()

async def wake_after_reopening_manual_guidance(browser, invalid=None, *, keep_open=False, spoken=False):
    """Physical-style installed wake restores only a previously opted-in, exact Train workout."""
    ctx=await browser.new_context(viewport={"width":390,"height":844},is_mobile=True,has_touch=True,service_workers="block")
    await ctx.add_init_script(UNFOLD)
    outside=[]
    async def local(r):
        if not r.request.url.startswith(BASE+"/") or r.request.method!="GET":
            outside.append((r.request.method,r.request.url));return await r.abort()
        if r.request.url.endswith("/api/health"):
            return await r.fulfill(json={"ok":True,"ai":False,"passcode":False})
        await r.continue_()
    await ctx.route("**/*",local)
    bridge="""window.reopenedWakePackets=[];
      window.RW_NATIVE={platform:'ios',guidedCoach:true,coachWake:true,appleMusic:true};
      window.ReactNativeWebView={postMessage:raw=>{
        const packet=JSON.parse(raw);reopenedWakePackets.push(packet);
        if(packet.type==='appleMusic'&&packet.action==='status')queueMicrotask(()=>dispatchEvent(
          new CustomEvent('rw-apple-music',{detail:{id:packet.id,ok:true,state:'playing',title:'Continuing music'}})));
      }};"""
    await ctx.add_init_script(bridge.replace("appleMusic:true","appleMusic:false") if keep_open else bridge)
    page=await ctx.new_page()
    errors=[];page.on("pageerror",lambda e:errors.append(str(e)))
    await page.goto(BASE+"/#train")
    await page.wait_for_function("()=>window.__brLaunch?.isReady()&&!!window.__rw?.state.S")
    await page.evaluate("""async spoken=>{
      const s=window.__rw.state.S,n=Date.now();
      s.voiceEngine='device';
      Object.assign(s.settings,{coachWakeEnabled:true,coachMicMuted:false,guideAutoStart:false,guideSpoken:spoken,
        guideEffort:false,guideConfirmationMic:false,guideQuiet:false,aiConsent:false,readinessCheckIn:false,sound:false});
      await RWDB.put('kv','state',s);
      await RWDB.put('kv','active',{id:'manual-coach-wake',name:'Exact reopened workout',start:n-10000,swaps:[],
        exercises:[{uid:'bench',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',
          target:{sets:2,reps:'8',rest:60},sets:[{id:'bench-a',t:'n',done:false},{id:'bench-b',t:'n',done:false}]}]});
    }""",spoken)
    await page.reload()
    await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
    await page.locator("#guideSpoken").set_checked(spoken)
    if keep_open and spoken:
        preferred=page.get_by_role("checkbox",name="Use Hey Coach for lifting set check-ins",exact=True)
        await expect(preferred).not_to_be_checked()
        await preferred.check()
    await page.locator("#guideEffort").uncheck()
    await page.get_by_role("button",name="Start guided workout").click()
    end=page.get_by_role("button",name="End guidance",exact=True)
    resume=page.get_by_role("button",name="Resume Guided Coach",exact=True)
    await expect(end).to_be_visible()
    if not keep_open:
        await page.reload()
        await expect(resume).to_be_visible()
        await expect(end).to_have_count(0)
    saved=lambda:page.evaluate("()=>Promise.all([RWDB.get('kv','active'),RWDB.all('sessions'),RWDB.get('kv','state')])")
    if keep_open and spoken:
        await page.wait_for_function("async()=> (await RWDB.get('kv','state'))?.settings.guideWakeSetCheckIn===true")
    before=await saved()
    if keep_open and spoken:
        # An explicit tap still opens general Coach while the same lift is open.
        await page.get_by_role("button",name="Talk to Coach",exact=True).click()
        panel=page.get_by_role("dialog",name="Talk to Coach",exact=True)
        await expect(panel).to_be_visible()
        await expect(panel.get_by_role("textbox",name="Command or question",exact=True)).to_be_visible()
        await panel.get_by_role("button",name="Close",exact=True).click()
        await expect(panel).to_have_count(0)
        await expect(end).to_be_visible()
        assert before==await saved()
    if not keep_open:
        await page.get_by_role("button",name="Workout music",exact=True).click()
        panel=page.get_by_role("dialog",name="Workout music",exact=True)
        await panel.get_by_role("button",name="Refresh",exact=True).click()
        await expect(panel.locator("#rwAppleStatus")).to_have_text("Playing: Continuing music")
        await panel.get_by_role("button",name="Done",exact=True).click()
    assert not await page.evaluate("()=>reopenedWakePackets.some(x=>x.type==='guidedListen')")
    await page.wait_for_function("()=>reopenedWakePackets.some(m=>m.type==='coachWakePoll')")
    if invalid:
        await page.evaluate("""()=>{
          const read=RWDB.get;
          RWDB.get=async(store,key)=>{
            const exact=await read(store,key);
            if(store!=='kv'||key!=='active')return exact;
            RWDB.get=read;
            return new Promise(complete=>{window.resolveReopenedWorkout=(mismatch=false)=>complete(mismatch?{...exact,start:exact.start+1}:exact);});
          };
        }""")
    async def wake(previous=-1):
        await page.wait_for_function("previous=>reopenedWakePackets.some(m=>m.type==='coachWakePoll'&&m.epoch>previous)",arg=previous)
        return await page.evaluate("""()=>{
          const {name,epoch}=reopenedWakePackets.findLast(m=>m.type==='coachWakePoll');
          dispatchEvent(new CustomEvent('rw-coach-wake',{detail:{name,epoch}}));return epoch;
        }""")
    epoch=await wake()
    if invalid:
        await page.wait_for_function("()=>typeof window.resolveReopenedWorkout==='function'",timeout=4000)
        if invalid=="muted":
            await page.evaluate("()=>{window.__rw.state.S.settings.coachMicMuted=true;resolveReopenedWorkout();}")
        elif invalid=="navigated":
            await page.evaluate("()=>{location.hash='today';resolveReopenedWorkout();}")
            await expect(page).to_have_url(BASE+"/#today")
        else:
            await page.evaluate("()=>resolveReopenedWorkout(true)")
            await expect(page.locator(".toast")).to_contain_text("Couldn’t verify the active workout for Guided Coach.")
            await expect(resume).to_be_visible()
        await page.wait_for_timeout(550)
        assert not await page.evaluate("()=>reopenedWakePackets.some(x=>x.type==='guidedListen')")
        await expect(page.locator("#liveCoachAudio")).to_have_count(0)
        assert before==await saved()
    else:
        await expect(end).to_be_visible(timeout=4000)
        first_capture=page.wait_for_function("()=>reopenedWakePackets.some(m=>m.type==='guidedListen')||document.querySelector('#liveCoachAudio')")
        await first_capture
        await expect(page.locator("#liveCoachAudio")).to_have_count(0)
        assert await page.evaluate("()=>reopenedWakePackets.findLast(m=>m.type==='guidedListen').source")=="wake"
        await expect(page.locator("#liveCoachAudio")).to_have_count(0)
        assert before==await saved()
        async def speak(words):
            await page.evaluate("""text=>{
              const {id}=reopenedWakePackets.findLast(m=>m.type==='guidedListen');
              dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text}}));
            }""",words)
        await speak("I got eight reps with 135 pounds" if spoken else "First set done: 8 reps at 135 pounds")
        await expect(page.locator("#guidedStatus")).to_contain_text("135")
        assert before==await saved()
        await wake(epoch)
        await page.wait_for_function("()=>reopenedWakePackets.filter(m=>m.type==='guidedListen').length===2")
        assert await page.evaluate("()=>reopenedWakePackets.filter(m=>m.type==='guidedListen').every(m=>m.source==='wake')")
        assert before==await saved()
        await speak("confirm")
        await page.wait_for_function("async()=> (await RWDB.get('kv','active'))?.exercises[0].sets[0].done===true")
        after=await saved()
        assert after[0]["id"]==before[0]["id"] and after[0]["start"]==before[0]["start"]
        first,second=after[0]["exercises"][0]["sets"]
        assert first["id"]=="bench-a" and (first["w"],first["r"],first["u"])==("135","8","lb")
        assert second==before[0]["exercises"][0]["sets"][1] and after[1:]==before[1:]
        assert after[0]["restSource"]["set"]=="bench-a"
        if keep_open:
            assert not await page.evaluate("()=>reopenedWakePackets.some(m=>m.type==='appleMusic')")
            await page.locator("#thumbbar").get_by_role("button",name="Talk to Coach",exact=True).click()
            await expect(page.locator("#liveCoachAudio")).to_have_count(1)
            assert after==await saved()
    assert await page.evaluate("()=>reopenedWakePackets.filter(m=>m.type==='appleMusic').every(m=>m.action==='status')")
    assert not outside and not errors,(outside,errors)
    await ctx.close()
    print("PASS installed wake on the open set without observed music" if keep_open else "PASS installed wake after manual Guided reload",invalid,"spoken" if spoken else "written")


async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx = await browser.new_context(viewport={"width":390,"height":844}, is_mobile=True, has_touch=True, locale="en-US", timezone_id="UTC")
        await ctx.add_init_script(UNFOLD)
        sent = []
        async def route(r):
            if not r.request.url.startswith(BASE+"/"):
                return await r.abort()
            if r.request.url.endswith("/api/health"):
                return await r.fulfill(json={"ok":True,"ai":True,"provider":"openai","passcode":False})
            if r.request.url.endswith("/api/ai"):
                sent.append(r.request.post_data_json)
                return await r.fulfill(json={"text":"Fixture personalized schedule advice."})
            await r.continue_()
        await ctx.route("**/*", route)
        page = await ctx.new_page()
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        await page.clock.set_fixed_time(datetime(2026,12,7,12,tzinfo=timezone.utc))
        await page.goto(BASE+"/#coach")
        await page.evaluate("()=>navigator.serviceWorker.ready")
        await page.reload()
        async def ask(question, answer, local=True):
            field = page.get_by_role("textbox", name="Message")
            # Wait for this turn’s own reply, not whichever assistant message
            # happened to be last when Enter was pressed.
            before = await page.locator("#chat .msg.a").count()
            await field.fill(question)
            await field.press("Enter")
            await page.wait_for_function("n => document.querySelectorAll('#chat .msg.a').length > n", arg=before)
            reply = page.locator("#chat .msg.a").last
            await expect(reply).to_contain_text(answer)
            if local:
                await expect(reply).to_contain_text("On-device answer")
            else:
                await expect(reply).not_to_contain_text("On-device answer")
        async def offline(on):
            await ctx.set_offline(on)
            await page.wait_for_timeout(350)
        await offline(True)
        shortcuts=page.get_by_label("On-device Coach shortcuts",exact=True)
        await shortcuts.get_by_text("Coach shortcuts that work offline",exact=True).click()
        await shortcuts.get_by_role("button",name="Today’s workout log",exact=True).click()
        await expect(page.locator("#chat .msg.a").last).to_contain_text("You haven’t logged a workout today on this device.")
        await expect(page.locator("#chat .msg.a").last).to_contain_text("On-device answer")
        assert sent==[]
        await ask("What's today's workout?", "There isn’t an active program on this device")
        await ask("Start today’s guided workout", "There isn’t an active program on this device.")
        assert not await page.evaluate("()=>RWDB.get('kv','active')")
        await ask("How many workouts did I log today?", "0 workouts logged today")
        await ask("What workouts did I log today?", "You haven’t logged a workout today on this device.")
        await ask("What was my last logged workout?", "There are no logged workouts on this device.")
        await ask("What are my workout targets?", "No workout targets are saved on this device")
        await ask("List my saved reminder schedules", "No reminder schedule presets are saved on this device")
        await page.evaluate("""async()=>{
          const now=new Date(),start=Date.parse('2026-12-07T10:00Z');
          await RWDB.put('sessions','workout-target-fixture',{id:'workout-target-fixture',start,end:start+60000,
            name:'Counted fixture',exercises:[]});
          await RWDB.put('kv','workoutTargets',RWWorkoutTargets.add(null,{
            id:"offline-target",name:"Holiday consistency",start:"2026-12-06",end:"2026-12-14",count:3},[],now));
          await RWDB.put('kv','workoutReminderPresets',RWWorkoutReminders.savePreset(null,"Night preset",{
            ...RWWorkoutReminders.defaults,mode:"custom",days:[1],start:"22:00",end:"02:00"}));
        }""")
        await page.reload()
        target_presets=lambda:page.evaluate("async()=>JSON.stringify([await RWDB.get('kv','workoutTargets'),await RWDB.get('kv','workoutReminderPresets')])")
        originals=await target_presets()
        await ask("What are my workout targets?", "Holiday consistency: 1 of 3 logged")
        await ask("How many workouts are left for Holiday consistency?", "2 workouts left by 2026-12-14")
        await ask("List my saved reminder schedules", "Night preset (22:00 to 02:00 local time, overnight)")
        assert await target_presets()==originals and sent==[]
        await page.evaluate("()=>RWDB.del('sessions','workout-target-fixture')")
        await page.reload()
        await ask("What are my saved meal times?", "There are no meal times saved on this device.")
        await page.evaluate("""async()=>{
          const state=(await RWDB.get('kv','state'))||window.__rw.state.S;
          const mealOutline=[["first","second","third"]];
          await RWDB.put('kv','state',{...state,mealOutline,mealOutlineTimes:{
            outlineKey:JSON.stringify(mealOutline),slots:["22:00","01:15",""]}});
        }""")
        await page.reload()
        await ask("When is meal two?", "Meal 2 is set for 01:15 local time in your saved outline.")
        await ask("What are my saved meal times?", "meal 1 at 22:00; meal 2 at 01:15")
        await expect(page.locator("#chat .msg.a").last).to_contain_text("These aren’t reminders.")
        assert sent==[]
        await ask("How many food entries did I log today?", "You haven’t logged any food today on this device.")
        await ask("Are my workout reminders on?", "Workout reminders are off on this device")
        await page.evaluate("""async()=>{
          const settings=RWWorkoutReminders.normalize({...RWWorkoutReminders.defaults,enabled:true,
            mode:'rotation',start:'22:00',end:'02:00',rotation:{anchor:'2026-12-07',pattern:'train, rest'}});
          await RWDB.put('kv','workoutReminders',{settings,action:null});
        }""")
        await page.reload()
        reminders=lambda:page.evaluate("()=>RWDB.get('kv','workoutReminders')")
        original_reminders=await reminders()
        await ask("What time are my workout reminders?", "your repeating rotation, 22:00 to 02:00 local time, with the cutoff the next morning")
        await expect(page.locator("#chat .msg.a").last).to_contain_text("They don't send phone notifications.")
        assert await reminders()==original_reminders and sent==[]
        await page.evaluate("""async()=>{
          const current=await RWDB.get('kv','workoutReminders');
          await RWDB.put('kv','workoutReminders',{...current,settings:{...current.settings,pauseThrough:'2026-12-12'}});
        }""")
        await page.reload()
        await ask("Workout reminder status", "windows that start through December 12, 2026 are paused")
        await page.clock.set_fixed_time(datetime(2026,12,13,1,15,tzinfo=timezone.utc))
        await ask("Workout reminder status", "windows that start through December 12, 2026 are paused")
        await page.clock.set_fixed_time(datetime(2026,12,7,12,tzinfo=timezone.utc))


        await offline(False)
        await page.evaluate("""async()=>{
          const base=RW.makeStarterProgram(),d=base.blocks[0].days.find(day=>day.items.length);
          const monday={...d,dow:1,name:'Monday plan',phaseTargets:{version:1,warmup:7,cooldown:4},items:[
            {exId:'prep',ex:'Warm-up',kind:'warmup',note:'Easy practice before lifting'},
            {exId:'barbell-bench-press',ex:'Barbell bench press',kind:'main',sets:3,reps:'8',load:'125 lb',rest:90},
            {exId:'spin-bike-intervals',ex:'Spin bike',kind:'cardio',sets:2,reps:'30 s hard',rest:60}]};
          const p={...base,id:'schedule-fixture',name:'Fixture plan',weeksTotal:2,revisions:[],
            blocks:[{...base.blocks[0],weeks:[1,2],days:[monday,{...d,dow:3,name:'Wednesday plan'}]}]};
          await RWDB.put('programs',p.id,p);
          const s=(await RWDB.get('kv','state'))||window.__rw.state.S;
          await RWDB.put('kv','state',{...s,activeProgramId:p.id,startDate:'2026-12-07'});
          const today=Date.parse('2026-12-07T09:00:00Z');
          for (const [id,start] of [['today',today],['previous-week',today-86400000]]) {
            await RWDB.put('sessions',id,{id,name:'Logged '+id,start,end:start+3600000,source:'repwright',
              exercises:[],prs:[],setCount:0,volumeLb:0,completionOnly:true});
          }
        }""")
        await page.reload()
        snapshot=lambda:page.evaluate("()=>Promise.all([RWDB.get('programs','schedule-fixture'),RWDB.all('sessions'),RWDB.get('kv','active'),RWDB.get('kv','state')])")
        original=await snapshot()
        await offline(True)
        await ask("What workout is scheduled today?", "today: Monday plan")
        await ask("What’s my training for today?", "Scheduled today: Monday plan.")
        brief=page.locator("#chat .msg.a").last
        for fact in ["Warm-up: 7 min optional target; Easy practice before lifting",
                     "Barbell bench press: 3 sets, 8 reps, target 125 lb, 90 sec rest",
                     "Spin bike: 2 rounds, 30 s hard, 60 sec recovery",
                     "Cool-down: 4 min optional target"]:
            await expect(brief).to_contain_text(fact)
        await page.get_by_role("button",name="Talk to Coach",exact=True).first.click()
        panel=page.get_by_role("dialog",name="Talk to Coach")
        await panel.get_by_role("textbox",name="Command or question",exact=True).fill("Show me my full workout for today")
        await panel.get_by_role("button",name="Send",exact=True).click()
        await expect(panel.locator("#liveCoachStatus")).to_contain_text("Cool-down: 4 min optional target")
        await panel.get_by_role("button",name="Close",exact=True).click()
        assert await snapshot()==original and sent==[]
        await ask("How many workouts have I logged this week?", "1 workout logged this week")
        await ask("Which workouts have I logged today?", "Logged today on this device: Logged today (marked done).")
        await expect(page.locator("#chat .msg.a").last).not_to_contain_text("previous-week")
        await ask("What workouts did I log yesterday?", "Logged yesterday on this device: Logged previous-week (marked done).")
        await ask("What was my last logged workout?", "Last logged workout on this device: Logged today (marked done) on Monday, Dec 7, 2026.")


        assert await snapshot()==original and sent==[]
        await offline(False)
        await page.goto(BASE+"/#today")
        await page.get_by_role("button",name="Not today?").click()
        await page.get_by_role("button",name="Move to another day").click()
        dialog=page.get_by_role("dialog",name="Move today’s workout?")
        await dialog.get_by_label("Move to").select_option("2026-12-08")
        await dialog.get_by_role("button",name="Move this workout").click()
        await expect(page.locator(".toast")).to_contain_text("moved to")
        await page.goto(BASE+"/#coach")
        await offline(True)
        await ask("Do I have a workout scheduled today?", "There isn’t an uncompleted workout scheduled for today")
        await ask("When is my next scheduled workout?", "Monday plan on Tuesday, Dec 8")
        await ask("Walk me through tomorrow's workout", "Monday plan")
        await expect(page.locator("#chat .msg.a").last).to_contain_text("Main work estimate")
        await expect(page.locator("#chat .msg.a").last).not_to_contain_text("To begin")
        await ask("Walk me through my next scheduled workout", "Monday plan")
        original=await snapshot()
        async def pick_next():
            field=page.get_by_role("textbox",name="Message")
            await field.fill("Edit my next scheduled workout")
            await field.press("Enter")
            return page.get_by_role("dialog",name="Choose a workout to edit")
        picker=await pick_next()
        next_edit=picker.get_by_role("button",name="Open next scheduled workout",exact=False)
        await expect(next_edit).to_contain_text("Monday plan · Tue, Dec 8 · Week 1")
        await expect(next_edit).to_contain_text("Moved workout")
        # A changed saved schedule cannot silently open a different day.
        await page.evaluate("""async()=>{
          const s=await RWDB.get('kv','state');
          await RWDB.put('kv','state',{...s,dayOverrides:{}});
        }""")
        await next_edit.click()
        await expect(picker.get_by_role("status")).to_contain_text("The schedule changed")
        await expect(page).to_have_url(BASE+"/#coach")
        await picker.get_by_role("button",name="Cancel",exact=True).click()
        await page.evaluate("(state)=>RWDB.put('kv','state',state)",original[3])
        await page.reload()
        picker=await pick_next()
        await picker.get_by_role("button",name="Open next scheduled workout",exact=False).click()
        await expect(page).to_have_url(BASE+"/#edit/1:1:week:schedule-fixture")
        await expect(page.get_by_label("Apply changes to")).to_have_value("week")
        await page.reload()
        await expect(page.get_by_label("Apply changes to")).to_have_value("week")
        assert await snapshot()==original and not sent
        await page.get_by_label("Name",exact=True).fill("Monday edit for week one")
        await page.get_by_role("button",name="Save changes",exact=True).click()
        await expect(page.locator(".toast")).to_contain_text("Saved for week 1 only")
        changed=await snapshot()
        assert changed[1:]==original[1:]
        assert [block["weeks"] for block in changed[0]["blocks"]]==[[1],[2]]
        assert [block["days"][0]["name"] for block in changed[0]["blocks"]]==["Monday edit for week one","Monday plan"]
        assert not sent
        await page.goto(BASE+"/#coach")
        await offline(False)
        await page.evaluate("""async()=>{
          const s=await RWDB.get('kv','state');
          await RWDB.put('kv','state',{...s,pause:{from:Date.now(),why:'fixture'}});
        }""")
        await page.reload()
        await ask("Next scheduled workout", "Your program is paused")
        await page.goto(BASE+"/#settings/all")
        await page.get_by_label("Allow AI features to send the needed data to OpenAI").check()
        await page.goto(BASE+"/#coach")
        # Old saves marked only the assistant. Both turns must remain on this device.
        await page.evaluate("""async()=>{
          const before=await RWDB.get('kv','chat')||[];
          before.push({role:'user',content:'Legacy local-only question'}, {role:'assistant',content:'Legacy local-only reply',local:true});
          await RWDB.put('kv','chat',before);
        }""")
        await page.reload()
        cloud_question="What's today's workout, and should I change it if my knee hurts?"
        await ask(cloud_question, "Fixture personalized schedule advice.", local=False)
        assert sent[0]["messages"]==[{"role":"user","content":cloud_question}]
        assert any(turn["content"]=="Legacy local-only reply" for turn in await page.evaluate("()=>RWDB.get('kv','chat')"))

        await ask("Machine distance so far", "There isn’t an active workout")
        await ask("How many sets do I have left in my workout?", "There isn’t a workout in progress")
        followup="Can you explain that training advice in plain language?"
        await ask(followup, "Fixture personalized schedule advice.", local=False)
        assert len(sent)==2 and all(req["task"]=="coach" for req in sent) and not errors
        assert all("Holiday consistency" not in json.dumps(req) and "Night preset" not in json.dumps(req) for req in sent)
        assert sent[1]["messages"]==[{"role":"user","content":cloud_question},{"role":"assistant","content":"Fixture personalized schedule advice."},{"role":"user","content":followup}]
        await page.evaluate("""async()=>{
          await RWDB.put('kv','active',{id:'counter',name:'Bike workout',start:Date.now(),swaps:[],
            phaseTargets:{version:1,warmup:5,cooldown:3},prePost:{version:1,warmup:{status:'performed',at:Date.now(),category:'cardio',minutes:2}},
            exercises:[
            {exId:'spin-bike-intervals',uid:'m1',name:'Spin bike',kind:'cardio',distanceMode:'cumulative',distanceUnit:'mi',odometerStart:'0.1 mi',
             target:{sets:3,reps:'30 s hard',rest:60},
             sets:[{id:'a',done:true,min:'1.5',dist:'0.2'},{id:'b',done:true,min:'1.5',dist:'0.9'},{id:'c',dist:'99'}]},
            {exId:'barbell-bench-press',uid:'lift',name:'Bench press',kind:'strength',target:{sets:2,reps:'6'},sets:[
              {id:'warm',t:'w'},{id:'lift1',t:'n',done:true,r:'6',w:'135'},{id:'lift2',t:'n',r:'6',w:'135'}]},
            {exId:'barbell-back-squat',uid:'skip',name:'Squat',kind:'strength',skipped:'busy',target:{sets:1,reps:'5'},sets:[{id:'skip1',t:'n'}]}
          ]});
        }""")
        await page.reload()
        await offline(True)
        active=await page.evaluate("()=>RWDB.get('kv','active')")
        await ask("Show me my full workout for today", "In progress: Bike workout.")
        brief=page.locator("#chat .msg.a").last
        await expect(brief).to_contain_text("Warm-up: 5 min optional target; 2 min reported performed")
        await expect(brief).to_contain_text("3 rounds, 30 s hard, 60 sec recovery, 2 working sets or rounds logged")
        await expect(brief).to_contain_text("Cool-down: 3 min optional target")
        await ask("Hey Coach, what’s left in my workout?", "Not marked complete: 1 working set and 1 cardio round.")
        await expect(page.locator("#chat .msg.a").last).to_contain_text("Spin bike (1 round); Bench press (1 set)")
        await expect(page.locator("#chat .msg.a").last).to_contain_text("1 skipped exercise isn’t counted.")
        await expect(page.locator("#chat .msg.a").last).to_contain_text("Cool-down is optional and not logged.")
        await expect(page.locator("#chat .msg.a").last).not_to_contain_text("99")
        await ask("How far have I gone on this machine?", "Spin bike: 0.8 mi covered")
        assert await page.evaluate("()=>RWDB.get('kv','active')")==active
        await offline(False)
        await page.evaluate("""async()=>{
          const a=await RWDB.get('kv','active');a.exercises[0].sets[1].dist='0.9 km';
          await RWDB.put('kv','active',a);
        }""")
        # A second tab's durable correction must win without a reload.
        assert await page.evaluate("()=>window.__rw.state.ACTIVE.exercises[0].sets[1].dist")=="0.9"
        await ask("What’s my machine distance so far?", "readings don’t support a reliable distance covered")
        await expect(page.locator("#chat .msg.a").last).to_contain_text("last machine reading 0.9 km")
        await page.evaluate("""async()=>{
          const a=await RWDB.get('kv','active');const e=a.exercises[0];
          e.sets[1].dist='0.9';
          e.sets.splice(1,0,{id:'missing-middle'});
          await RWDB.put('kv','active',a);
        }""")
        await page.reload()
        await ask("Machine distance so far", "readings don’t support a reliable distance covered")
        await page.evaluate("""async()=>{
          const a=await RWDB.get('kv','active');a.exercises.push({...a.exercises[0],uid:'m2',name:'Elliptical'});await RWDB.put('kv','active',a);
        }""")
        await page.reload()
        await ask("Machine distance so far", "There’s more than one cardio exercise")
        await offline(False)
        await page.evaluate("""async()=>{
          for(let i=0;i<5;i++){
            const start=Date.parse('2026-12-07T10:00:00Z')+i*60000,id='record-'+i;
            await RWDB.put('sessions',id,{id,name:'Coaching test workout '+i,start,end:start+60000,source:'repwright',exercises:[],prs:[],setCount:0,volumeLb:0});
          }
          const future=Date.parse('2026-12-07T13:00:00Z');
          await RWDB.put('sessions','future',{id:'future',name:'Future dummy workout',start:future,end:future+60000,exercises:[],prs:[],setCount:0,volumeLb:0});
        }""")
        await page.reload()
        before=await page.evaluate("()=>RWDB.all('sessions')")
        await offline(True)
        await ask("Show my logged workouts today", "Coaching test workout 4; Coaching test workout 3; Coaching test workout 2; Coaching test workout 1. See History for the rest.")
        await expect(page.locator("#chat .msg.a").last).not_to_contain_text("Future dummy workout")
        await ask("Show my last logged workout", "Last logged workout on this device: Coaching test workout 4 on Monday, Dec 7, 2026.")

        assert await page.evaluate("()=>RWDB.all('sessions')")==before
        await offline(False)
        await page.evaluate("""async()=>{
          await RWDB.put("meals","2026-12-07",[
            {id:"a",name:"Synthetic breakfast",src:"manual",protein:24},
            {id:"b",name:"Synthetic lunch",src:"photo estimate (reviewed)",protein:16.5},
            {id:"c",name:"Unspecified nutrient",src:"import",protein:0}
          ]);
          await RWDB.put("meals","2026-12-06",[{id:"prior",name:"Prior day",src:"manual",protein:90}]);
        }""")
        await page.reload()
        constMeals=await page.evaluate("()=>RWDB.all('meals')")
        await offline(True)
        await ask("How much protein did I log today?", "Recorded protein today: 40.5 g from 2 of 3 saved food entries.")
        await expect(page.locator("#chat .msg.a").last).to_contain_text("1 entry has no confirmed protein amount. 1 food entry is an estimate.")
        await ask("How many food entries have I logged today?", "You have 3 food entries logged today on this device.")
        assert await page.evaluate("()=>RWDB.all('meals')")==constMeals
        assert len(sent)==2 and all(req["task"]=="coach" for req in sent) and not errors
        assert all("Holiday consistency" not in json.dumps(req) and "Night preset" not in json.dumps(req) for req in sent)
        # A local start command is distinct from a schedule question. An
        # existing real workout always wins; asking again must never reset it.
        start_today="Start today’s guided workout"
        async def send_start(words=start_today):
            field=page.get_by_role("textbox",name="Message")
            await field.fill(words)
            await field.press("Enter")

        existing=await page.evaluate("()=>RWDB.get('kv','active')")
        archive=await page.evaluate("()=>RWDB.all('sessions')")
        await ask(start_today,"You already have a workout in progress. Nothing new was started.")
        assert await page.evaluate("()=>RWDB.get('kv','active')")==existing
        assert await page.evaluate("()=>RWDB.all('sessions')")==archive

        await page.evaluate("""async()=>{
          await RWDB.del('kv','active');
          const s=await RWDB.get('kv','state');
          Object.assign(s,{dayOverrides:{},startDate:'2026-12-07'});
          Object.assign(s.settings,{readinessCheckIn:true,guideAutoStart:false,guideSpoken:false});
          await RWDB.put('kv','state',s);
        }""")
        await page.goto(BASE+"/#coach")
        await page.reload()
        await ask(start_today,"Your program is paused. Nothing was started.")
        assert not await page.evaluate("()=>RWDB.get('kv','active')"),"paused program started"
        await page.evaluate("""async()=>{
          const s=await RWDB.get('kv','state');
          delete s.pause;
          await RWDB.put('kv','state',s);
        }""")
        await page.reload()
        await ask("Start tomorrow’s guided workout","I can only start today’s scheduled workout here. Nothing was started.")
        await expect(page.get_by_role("dialog",name="Quick check-in",exact=True)).to_have_count(0)
        assert not await page.evaluate("()=>RWDB.get('kv','active')"),"future workout started"
        await page.clock.set_fixed_time(datetime(2026,12,8,12,tzinfo=timezone.utc))
        await ask(start_today,"There isn’t an uncompleted workout scheduled for today.")
        assert not await page.evaluate("()=>RWDB.get('kv','active')"),"rest day started a workout"
        await page.clock.set_fixed_time(datetime(2026,12,7,12,tzinfo=timezone.utc))

        # A lab fixture for a real archived instance of this exact program day.
        await page.evaluate("""async()=>{
          const start=Date.parse('2026-12-07T08:00:00Z');
          await RWDB.put('sessions','same-program-day',{id:'same-program-day',name:'Already completed Monday plan',
            start,end:start+60000,source:'repwright',programId:'schedule-fixture',wk:1,dow:1,
            exercises:[],prs:[],setCount:0,volumeLb:0,completionOnly:true});
        }""")
        await page.reload()
        last_archive=await page.evaluate("()=>RWDB.all('sessions')")
        await ask(start_today,re.compile("already|completed|uncompleted",re.I))
        assert not await page.evaluate("()=>RWDB.get('kv','active')"),"archived workout was restarted"
        assert await page.evaluate("()=>RWDB.all('sessions')")==last_archive
        await page.evaluate("()=>RWDB.del('sessions','same-program-day')")
        await page.reload()

        await ask("Hey Coach, what do I have planned today?", "Scheduled today: Monday edit for week one.")
        await expect(page.locator("#chat .msg.a").last).to_contain_text("Main work estimate")

        async def saved_monday(week):
            return await page.evaluate(
                "async week => (await RWDB.get('programs','schedule-fixture')).blocks.find(b=>b.weeks.includes(week))?.days.find(d=>d.dow===1)",week
            )

        future_monday=await saved_monday(2)
        assert future_monday is not None
        await ask("Set today's cool-down to seven minutes", "7 minutes")
        proposed=page.locator("#chat .cc-card").last
        await expect(proposed.get_by_role("button",name="Save to my plan",exact=True)).to_be_visible()
        await ask("Let’s start my workout", "Confirm or cancel the proposed plan change before starting")
        assert not await page.evaluate("()=>RWDB.get('kv','active')"),"unapproved change allowed a launch"
        await proposed.get_by_role("button",name="Save to my plan",exact=True).click()
        await expect(proposed.get_by_role("status")).to_have_text("Saved")

        await ask("Set today's warm-up to five minutes", "5 minutes")
        await proposed.get_by_role("button",name="Save to my plan",exact=True).click()
        await expect(proposed.get_by_role("status")).to_have_text("Saved")
        edited_monday=await saved_monday(1)
        assert edited_monday["phaseTargets"]=={"version":1,"warmup":5,"cooldown":7}
        assert await saved_monday(2)==future_monday
        assert await page.evaluate("()=>RWDB.all('sessions')")==archive

        async def open_readiness():
            await send_start()
            checkin=page.get_by_role("dialog",name="Quick check-in",exact=True)
            await expect(checkin).to_be_visible()
            assert not await page.evaluate("()=>RWDB.get('kv','active')"),"optional check-in saved an unfinished draft"
            return checkin

        checkin=await open_readiness()
        # Pause the scheduled program from another writer between review and Skip.
        await page.evaluate("""async()=>{
          const s=await RWDB.get('kv','state');
          s.pause={from:Date.now(),why:'pause from another window'};
          await RWDB.put('kv','state',s);
        }""")
        await checkin.get_by_role("button",name="Skip",exact=True).click()
        await expect(page.locator(".toast")).to_contain_text("Your schedule changed. Reopen Coach before starting today’s workout.")
        assert not await page.evaluate("()=>RWDB.get('kv','active')"),"stale check-in started the old schedule"
        assert await page.evaluate("()=>RWDB.all('sessions')")==archive
        await page.evaluate("""async()=>{
          const s=await RWDB.get('kv','state');
          delete s.pause;
          await RWDB.put('kv','state',s);
        }""")
        await page.goto(BASE+"/#coach")
        await page.reload()

        checkin=await open_readiness()
        await checkin.get_by_role("button",name="Skip",exact=True).click()
        await expect(page).to_have_url(BASE+"/#train")
        await expect(page.locator(".toast")).to_contain_text("Started today’s guided workout.")
        await expect(page.get_by_role("heading",name="Monday edit for week one",exact=True)).to_be_visible()
        guidance=page.locator("#guidedStatus")
        await expect(guidance).to_contain_text(re.compile("warm.up",re.I))
        await expect(guidance).not_to_contain_text("Next up, Barbell bench press")
        started=await page.evaluate("()=>RWDB.get('kv','active')")
        assert started["programId"]=="schedule-fixture" and started["wk"]==1 and started["dow"]==1,started
        assert started["phaseTargets"]==edited_monday["phaseTargets"],started
        assert [e["exId"] for e in started["exercises"]]==["barbell-bench-press","spin-bike-intervals"],started
        assert all(not z.get("done") for e in started["exercises"] for z in e["sets"])
        assert not started.get("prePost") and not started.get("restEnd") and not started.get("phaseTimer"),started
        assert await page.evaluate("()=>RWDB.all('sessions')")==archive
        await page.goto(BASE+"/#coach")
        await ask(start_today,"You already have a workout in progress. Nothing new was started.")
        assert await page.evaluate("()=>RWDB.get('kv','active')")==started
        assert await page.evaluate("()=>RWDB.all('sessions')")==archive
        # Existing deliberate on-device check-in can start the same exact
        # workout without an active Voice call or any new AI request.
        await ctx.add_init_script("""window.__startNative=[];
          window.RW_NATIVE={guidedCoach:true,platform:'ios',coachWake:true};
          window.ReactNativeWebView={postMessage:m=>__startNative.push(JSON.parse(m))};
        """)
        await page.evaluate("""async()=>{
          await RWDB.del('kv','active');
          const s=await RWDB.get('kv','state');
          Object.assign(s.settings,{readinessCheckIn:false,aiConsent:true,aiConsentProvider:'openai',liveVoiceConsent:false});
          await RWDB.put('kv','state',s);
        }""")
        await page.goto(BASE+"/#today")
        await page.reload()
        await page.get_by_role("button",name="Talk to Coach",exact=True).first.click()
        panel=page.get_by_role("dialog",name="Talk to Coach",exact=True)
        speak=panel.get_by_role("button",name="Tap to speak",exact=True)
        await expect(speak).to_be_visible()
        assert not await page.evaluate("()=>__startNative.some(m=>m.type==='guidedListen')")
        await speak.click()
        await page.evaluate("""()=>{
          const listen=__startNative.findLast(m=>m.type==='guidedListen');
          dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id:listen.id,text:'Hey Coach, let’s start my workout.'}}));
        }""")
        await expect(page).to_have_url(BASE+"/#train")
        await expect(guidance).to_contain_text(re.compile("warm.up",re.I))
        second=await page.evaluate("()=>RWDB.get('kv','active')")
        assert second["id"]!=started["id"] and second["programId"]=="schedule-fixture" and second["dow"]==1,second
        assert not second.get("prePost") and not second.get("phaseTimer"),second
        assert await page.evaluate("()=>RWDB.all('sessions')")==archive
        assert len(sent)==2 and not errors,(sent,errors)

        # A genuine mocked Hey Coach wake can explicitly skip the optional
        # readiness sheet for this start without turning future check-ins off.
        await page.evaluate("""async()=>{
          await RWDB.del('kv','active');
          const s=await RWDB.get('kv','state');
          Object.assign(s.settings,{readinessCheckIn:true,aiConsent:false,coachWakeEnabled:true,coachMicMuted:false});
          delete s.readinessToday;
          await RWDB.put('kv','state',s);
        }""")
        await page.goto(BASE+"/#today")
        await page.reload()
        await page.wait_for_function("()=>__startNative.some(m=>m.type==='coachWakePoll')")
        assert not await page.evaluate("()=>RWDB.get('kv','active')")
        assert not await page.evaluate("()=>__startNative.some(m=>m.type==='guidedListen')")
        await page.evaluate("""()=>{
          const {name,epoch}=__startNative.findLast(m=>m.type==='coachWakePoll');
          dispatchEvent(new CustomEvent('rw-coach-wake',{detail:{name,epoch}}));
        }""")
        await page.wait_for_function("()=>__startNative.some(m=>m.type==='guidedListen'&&m.source==='wake')")
        assert not await page.evaluate("()=>RWDB.get('kv','active')")
        words="Start today's guided workout and skip the optional readiness check-in."
        async def start_result(stale):
            await page.evaluate("""([stale,text])=>{
              const listen=__startNative.findLast(m=>m.type==='guidedListen'&&m.source==='wake');
              dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id:stale?'stale':listen.id,text}}));
            }""",[stale,words])
        await start_result(True)
        assert not await page.evaluate("()=>RWDB.get('kv','active')")
        await start_result(False)
        await start_result(False)
        await expect(page).to_have_url(BASE+"/#train")
        await expect(guidance).to_contain_text(re.compile("warm.up",re.I))
        await expect(page.get_by_role("dialog",name="Quick check-in",exact=True)).to_have_count(0)
        third=await page.evaluate("()=>RWDB.get('kv','active')")
        assert third["id"] not in {second["id"],started["id"]} and (third["programId"],third["wk"],third["dow"])==("schedule-fixture",1,1),third
        assert third["phaseTargets"]==edited_monday["phaseTargets"] and not third.get("phaseTimer") and not third.get("prePost")
        assert await page.evaluate("""async()=>{const s=await RWDB.get('kv','state');
          return s.settings.readinessCheckIn===true&&!s.readinessToday;}""")
        assert await page.evaluate("()=>RWDB.all('sessions')")==archive
        assert len(sent)==2 and not errors,(sent,errors)

        for mode in ("saved","unset","invalid","changed","hidden","guided","home","guided-replaced","home-replaced"):
            await local_physical_profile(browser,mode)
        for mode in ("configured","unset","empty","guided","stale"):
            await local_profile_context(browser,mode)
        await next_saved_movement_readback(browser)
        await resume_saved_workout_readback(browser)
        for reopen in (None,"muted","navigated","replaced"):
            await wake_after_reopening_manual_guidance(browser,reopen)
        await wake_after_reopening_manual_guidance(browser,keep_open=True)
        await wake_after_reopening_manual_guidance(browser,keep_open=True,spoken=True)
        await browser.close()
    print("PASS Chromium: exact local saved-resume, next-movement, machine distance, schedule and count questions honor local dates, paused programs and real overrides without a provider call.")

if __name__=="__main__":
    asyncio.run(main())
