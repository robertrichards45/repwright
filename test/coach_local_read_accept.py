"""Active workout and history reads in typed Coach work offline without mutating records."""
import asyncio
import os
from playwright.async_api import async_playwright, expect

BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")

async def next_set_load_readback(browser, mode):
    """Exact saved unit and convention, no inferred warm-up or ranged weight."""
    ctx=await browser.new_context(viewport={"width":390,"height":844},service_workers="block")
    outside=[]
    async def local_only(route):
        q=route.request
        if not q.url.startswith(BASE+"/") or q.method!="GET":
            outside.append((q.method,q.url));return await route.abort()
        if q.url.endswith("/api/health"):
            return await route.fulfill(json={"ok":True,"ai":False})
        await route.continue_()
    await ctx.route("**/*",local_only)
    await ctx.add_init_script("""window.loadBridge=[];window.loadSpeech=[];
      window.RW_NATIVE={platform:'ios',guidedCoach:true};
      window.ReactNativeWebView={postMessage:raw=>loadBridge.push(JSON.parse(raw))};
      window.SpeechSynthesisUtterance=class{constructor(text){this.text=text}};
      Object.defineProperty(window,'speechSynthesis',{value:{
        getVoices:()=>[{name:'Installed',lang:'en-US',localService:true}],cancel(){},
        speak(u){loadSpeech.push(u.text);queueMicrotask(()=>u.onend?.());}
      }});""")
    page=await ctx.new_page(); errors=[]
    page.on("pageerror",lambda e:errors.append(str(e)))
    if mode=="near-rest": await page.clock.install()
    await page.goto(BASE+"/#coach")
    await expect(page.locator("#coachIn")).to_be_visible()
    await page.evaluate("""async mode=>{
      const t=Date.now(),s=window.__rw.state.S;
      s.voiceEngine='device';s.volumeBasisVersion=1;
      Object.assign(s.settings,{coachAutoApply:false,guideAutoStart:false,aiConsent:false,sound:false,guideEffort:false,
        guideSpoken:true,deviceVoiceFallback:true,deviceRoutineReadback:true,coachMicMuted:false});
      await RWDB.put('kv','state',s);
      const lift={uid:'lift',name:'Barbell bench press',exId:'barbell-bench-press',kind:'strength',
        target:{sets:3,reps:'8',load:'185 lb',rest:120},
        sets:[{id:'logged',t:'n',done:true,at:t-3000,r:'8',w:'150',u:'lb'},{id:'open',t:'n',done:false,r:'8',w:'145',u:'lb'}]};
      const next=lift.sets[1];
      if(mode==='default')next.w='';
      if(mode==='range'){next.w='';lift.target.load='145–185 lb';}
      if(mode==='warmup'||mode==='warmup-blank'){
        lift.sets.shift();next.t='w';next.w=mode==='warmup'?'95':'';
        lift.sets.push({id:'workafter',t:'n',done:false,r:'8',w:'185',u:'lb'});
      }
      if(mode==='invalid-unit')next.u='';
      if(mode==='over-limit')lift.workoutLoadLimit={weight:125,unit:'lb'};
      if(mode==='metric-each'||mode==='basis-unknown'){
        Object.assign(lift,{name:'Dumbbell bench press',exId:'dumbbell-bench-press'});
        if(mode==='metric-each')lift.loadBasis='each';
        next.w='12.5';next.u='kg';
      }
      if(mode==='individual-blank'){lift.plannedSetTargets=true;next.w='';}
      const w={id:'next-load',name:'Workout',start:t-300000,swaps:[],exercises:[lift]};
      if(mode==='near-rest'){w.restEnd=t+8000;w.restFor=lift.name;w.restSource={exercise:lift.uid,set:'logged',at:t-3000};}
      await RWDB.put('kv','active',w);
    }""",mode)
    await page.reload()
    field=page.locator("#coachIn")
    await expect(field).to_be_visible()
    state=lambda:page.evaluate("()=>Promise.all([RWDB.get('kv','active'),RWDB.all('programs'),RWDB.all('sessions')])")
    before=await state()
    target={
      "entered":"Entered weight for the next set: 145 lb",
      "default":"Planned weight for the next set: 185 lb",
      "range":"No single saved weight is verified",
      "individual-blank":"No single saved weight is verified",
      "warmup":"Entered weight for the next warm-up set: 95 lb",
      "warmup-blank":"No single saved weight is verified",
      "invalid-unit":"couldn’t verify one positive weight and unit",
      "over-limit":"saved weight needs an equipment limit check",
      "metric-each":"Entered weight for the next set: 12.5 kg each",
      "basis-unknown":"couldn’t verify this set’s load convention",
      "near-rest":"Entered weight for the next set: 145 lb",
    }[mode]
    question="What weight is set for my next set?"
    await field.fill(question);await field.press("Enter")
    reply=page.locator("#chat .msg.a").last
    await expect(reply).to_contain_text(target)
    assert await state()==before
    if mode in ("entered","metric-each","warmup","near-rest"):
        await page.goto(BASE+"/#train")
        await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
        await page.get_by_label("Speak workout cues",exact=True).check()
        await page.get_by_role("button",name="Start guided workout",exact=True).click()
        await page.evaluate("()=>{loadSpeech.length=0;dispatchEvent(new Event('rw-guided-wake'))}")
        await page.wait_for_function("()=>loadBridge.filter(x=>x.type==='guidedListen').length===1")
        await page.evaluate("""text=>{
          const {id}=loadBridge.findLast(x=>x.type==='guidedListen');
          dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text}}));
        }""",question)
        await expect(page.locator("#guidedStatus")).to_contain_text(target)
        speech={"entered":"145 pounds","metric-each":"12.5 kilograms each","warmup":"95 pounds"}.get(mode)
        if speech:
            await page.wait_for_function("phrase=>loadSpeech.some(x=>x.includes(phrase))",arg=speech,timeout=3500)
        else:
            assert not await page.evaluate("()=>loadSpeech.some(x=>x.includes('145 pounds'))")
        assert await state()==before
    assert not outside and not errors,(outside,errors)
    await ctx.close()
    print("PASS exact next-set load",mode)


async def next_set_prescription_readback(browser,mode="individual"):
    """The saved prefill beats the exercise default, and is never a logged set."""
    ctx=await browser.new_context(viewport={"width":390,"height":844},service_workers="block")
    outside=[]
    async def local_only(route):
        q=route.request
        if not q.url.startswith(BASE+"/") or q.method!="GET":
            outside.append((q.method,q.url));return await route.abort()
        if q.url.endswith("/api/health"):
            return await route.fulfill(json={"ok":True,"ai":False})
        await route.continue_()
    await ctx.route("**/*",local_only)
    await ctx.add_init_script("""window.targetBridge=[];window.targetSpeech=[];
      window.RW_NATIVE={platform:'ios',guidedCoach:true};
      window.ReactNativeWebView={postMessage:raw=>targetBridge.push(JSON.parse(raw))};
      window.SpeechSynthesisUtterance=class{constructor(text){this.text=text}};
      Object.defineProperty(window,'speechSynthesis',{value:{
        getVoices:()=>[{name:'Installed',lang:'en-US',localService:true}],cancel(){},
        speak(u){targetSpeech.push(u.text);queueMicrotask(()=>u.onend?.());}
      }});""")
    page=await ctx.new_page();errors=[]
    page.on("pageerror",lambda e:errors.append(str(e)))
    if mode=="near-rest":
        await page.clock.install()
    await page.goto(BASE+"/#coach")
    await expect(page.locator("#coachIn")).to_be_visible()
    await page.evaluate("""async mode=>{
      const t=Date.now(),s=window.__rw.state.S;
      s.voiceEngine='device';
      Object.assign(s.settings,{coachAutoApply:false,guideAutoStart:false,aiConsent:false,sound:false,guideEffort:false,
        guideSpoken:true,deviceVoiceFallback:true,deviceRoutineReadback:true,coachMicMuted:false,
        restDefault:mode==='no-default-rest'?0:75,restDefaultExplicit:true});
      await RWDB.put('kv','state',s);
      const e={uid:'lift',name:'Barbell bench press',exId:'barbell-bench-press',kind:'strength',plannedSetTargets:true,
        target:{sets:2,reps:'10',rest:95},sets:[{id:'old',t:'n',done:true,at:t-4000,r:'8',w:'135',u:'lb'},
          {id:'planned',t:'n',done:false,r:mode==='fallback'?'':mode==='bad'?'one plus':mode==='zero'?'0':'6',w:'145',u:'lb'}]};
      const w={id:'planned-prescription',name:'Workout',start:t-300000,swaps:[],exercises:[e]};
      if(mode==='no-rest')e.target.rest=0;
      if(['default-rest','no-default-rest'].includes(mode))delete e.target.rest;
      if(mode==='bad-rest')e.target.rest='0';
      if(['near-rest','no-rest','default-rest','no-default-rest','bad-rest'].includes(mode)){
        w.restEnd=t+(mode==='near-rest'?8000:95000);
        w.restFor=e.name;w.restSource={exercise:e.uid,set:'old',at:t-4000};
      }
      await RWDB.put('kv','active',w);
    }""",mode)
    await page.reload()
    field=page.locator("#coachIn")
    await expect(field).to_be_visible()
    state=lambda:page.evaluate("()=>Promise.all([RWDB.get('kv','active'),RWDB.all('programs'),RWDB.all('sessions')])")
    before=await state()
    rest_cases={
        "no-rest":("explicitly set to no rest","No rest is scheduled after this set."),
        "default-rest":("Workout default: 75 seconds","Default rest after this set: 75 seconds."),
        "no-default-rest":("workout default is no rest","No rest is scheduled after this set."),
        "bad-rest":("couldn’t verify how much rest",None),
    }
    expected_rest,rest_voice=rest_cases.get(mode,("Prescribed rest after this set: 95 seconds",None))
    question="How long do I rest after my next set?" if mode in rest_cases else "What are the reps and rest for my next set?"
    await field.fill(question);await field.press("Enter")
    reply=page.locator("#chat .msg.a").last
    if mode in rest_cases:
        await expect(reply).to_contain_text("Your current rest timer is running")
        await expect(reply).not_to_contain_text("95 seconds")
    elif mode in ("bad","zero"):
        await expect(reply).to_contain_text("couldn’t verify the entered rep target")
        await expect(reply).not_to_contain_text("Prescribed reps: 10")
    else:
        await expect(reply).to_contain_text("Prescribed reps: 10" if mode=="fallback" else "Entered reps for this set: 6")
    await expect(reply).to_contain_text(expected_rest)
    assert await state()==before
    if mode in ("voice","near-rest","bad") or mode in rest_cases:
        await page.goto(BASE+"/#train")
        await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
        await page.get_by_label("Speak workout cues",exact=True).check()
        await page.get_by_role("button",name="Start guided workout",exact=True).click()
        await page.evaluate("()=>{targetSpeech.length=0;dispatchEvent(new Event('rw-guided-wake'))}")
        await page.wait_for_function("()=>targetBridge.filter(x=>x.type==='guidedListen').length===1")
        await page.evaluate("""text=>{
          const {id}=targetBridge.findLast(x=>x.type==='guidedListen');
          dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text}}));
        }""",question)
        await expect(page.locator("#guidedStatus")).to_contain_text(expected_rest)
        if mode=="voice":
            await page.wait_for_function("()=>targetSpeech.some(x=>x.includes('6 reps')&&x.includes('95 seconds'))",timeout=3500)
        elif rest_voice:
            await page.wait_for_function("phrase=>targetSpeech.includes(phrase)",arg=rest_voice,timeout=3500)
        else:
            assert not await page.evaluate("()=>targetSpeech.some(x=>x.includes('6 reps')||x.includes('95 seconds')||x.includes('No rest')||x.includes('75 seconds'))")
        assert await page.evaluate("()=>targetBridge.filter(x=>x.type==='guidedListen').length")==1
        assert await state()==before
    assert not outside and not errors,(outside,errors)
    await ctx.close()
    print("PASS exact next-set prescription",mode)


async def current_lift_sets_readback(browser,mode="rest"):
    """A scoped count must follow the current lift, not sum the workout or advance it."""
    ctx=await browser.new_context(viewport={"width":390,"height":844},service_workers="block")
    outside=[]
    async def local_only(route):
        q=route.request
        if not q.url.startswith(BASE+"/") or q.method!="GET":
            outside.append((q.method,q.url));return await route.abort()
        if q.url.endswith("/api/health"):
            return await route.fulfill(json={"ok":True,"ai":False})
        await route.continue_()
    await ctx.route("**/*",local_only)
    await ctx.add_init_script("""window.liftReadBridge=[];window.liftReadSpeech=[];
      window.RW_NATIVE={platform:'ios',guidedCoach:true};
      window.ReactNativeWebView={postMessage:raw=>liftReadBridge.push(JSON.parse(raw))};
      window.SpeechSynthesisUtterance=class{constructor(text){this.text=text}};
      Object.defineProperty(window,'speechSynthesis',{value:{
        getVoices:()=>[{name:'Installed',lang:'en-US',localService:true}],cancel(){},
        speak(u){liftReadSpeech.push(u.text);queueMicrotask(()=>u.onend?.());}
      }});""")
    page=await ctx.new_page();errors=[]
    page.on("pageerror",lambda e:errors.append(str(e)))
    await page.goto(BASE+"/#coach")
    field=page.locator("#coachIn")
    await expect(field).to_be_visible()
    await page.evaluate("""async mode=>{
      const t=Date.now(),s=window.__rw.state.S;
      s.voiceEngine='device';
      Object.assign(s.settings,{coachAutoApply:false,guideAutoStart:false,aiConsent:false,sound:false,guideEffort:false,
        guideSpoken:true,deviceVoiceFallback:true,deviceRoutineReadback:true,coachMicMuted:false});
      await RWDB.put('kv','state',s);
      const lift={uid:'bench',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',
        target:{sets:3,reps:'8',rest:90},sets:[{id:'warm',t:'w',done:false},
          {id:'logged',t:'n',done:true,at:t-4000,w:'135',r:'8',u:'lb'},
          {id:'open-a',t:'n',done:mode==='finished',...(mode==='finished'?{at:t-3000,w:'135',r:'8',u:'lb'}:{})},
          {id:'open-b',t:'n',done:mode==='finished',...(mode==='finished'?{at:t-2000,w:'135',r:'8',u:'lb'}:{})}]};
      const next={uid:'curl',exId:'dumbbell-curl',name:'Dumbbell curl',kind:'strength',target:{sets:4,reps:'8',rest:60},
        sets:Array.from({length:4},(_,i)=>({id:'curl-'+i,t:'n',done:false}))};
      const w={id:'current-lift-count',name:'Workout',start:t-300000,swaps:[],exercises:[lift,next]};
      if(mode!=='unstarted'){w.restEnd=t+85000;w.restFor=lift.name;
        w.restSource={exercise:lift.uid,set:mode==='bad-owner'?'not-a-row':mode==='finished'?'open-b':'logged',
          at:mode==='finished'?t-2000:t-4000};}
      if(mode==='ambiguous')lift.sets[3].id='open-a';
      await RWDB.put('kv','active',w);
    }""",mode)
    await page.reload()
    await expect(page.locator("#coachIn")).to_be_visible()
    if mode=="stale":
        await page.evaluate("""async()=>{const w=await RWDB.get('kv','active');w.exercises[0].sets.pop();await RWDB.put('kv','active',w)}""")
    snapshot=lambda:page.evaluate("()=>Promise.all([RWDB.get('kv','active'),RWDB.all('sessions'),RWDB.all('programs')])")
    before=await snapshot()
    review=page.locator('#chat [data-act="coachChangeConfirm"]')
    if mode=="rest":
        await field.fill("Pause my rest timer")
        await field.press("Enter")
        await expect(review).to_have_count(1)
        assert await snapshot()==before
    await page.locator("#coachIn").fill("How many sets do I have left on this exercise?")
    await page.locator("#coachIn").press("Enter")
    reply=page.locator("#chat .msg.a").last
    if mode in ("rest","unstarted","voice"):
        await expect(reply).to_contain_text("2 working sets left for Barbell bench press",timeout=3500)
    elif mode=="finished":
        await expect(reply).to_contain_text("No working sets left for Barbell bench press",timeout=3500)
    else:
        await expect(reply).to_contain_text("couldn’t verify the working sets for this exercise",timeout=3500)
    await expect(reply).not_to_contain_text("Dumbbell curl")
    if mode=="rest":
        await expect(review).to_have_count(0)
        await field.fill("yes")
        await field.press("Enter")
        await expect(reply).to_contain_text("That was just a readback")
    assert await snapshot()==before
    if mode=="voice":
        await page.goto(BASE+"/#train")
        await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
        await page.get_by_label("Speak workout cues",exact=True).check()
        await page.get_by_role("button",name="Start guided workout",exact=True).click()
        await page.evaluate("()=>{liftReadSpeech.length=0;dispatchEvent(new Event('rw-guided-wake'))}")
        await page.wait_for_function("()=>liftReadBridge.filter(x=>x.type==='guidedListen').length===1")
        await page.evaluate("""()=>{
          const {id}=liftReadBridge.findLast(x=>x.type==='guidedListen');
          dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text:'How many sets are left on this lift?'}}));
        }""")
        await expect(page.locator("#guidedStatus")).to_contain_text("2 working sets left for Barbell bench press")
        await page.wait_for_function("()=>liftReadSpeech.some(x=>x.includes('2 working sets left for this exercise'))",timeout=3500)
        assert await page.evaluate("()=>liftReadBridge.filter(x=>x.type==='guidedListen').length")==1
        assert await snapshot()==before
    assert not outside and not errors,(outside,errors)
    await ctx.close()
    print("PASS local current-lift set count",mode)


async def phase_receipt_readback(browser,mode="expired"):
    """Timer elapsed is not a workout log receipt."""
    ctx=await browser.new_context(viewport={"width":390,"height":844},service_workers="block")
    outside=[]
    async def local_only(route):
        request=route.request
        if not request.url.startswith(BASE+"/") or request.method!="GET":
            outside.append((request.method,request.url));return await route.abort()
        if request.url.endswith("/api/health"):
            return await route.fulfill(json={"ok":True,"ai":False})
        await route.continue_()
    await ctx.route("**/*",local_only)
    await ctx.add_init_script("""window.phaseReadBridge=[];window.phaseReadSpeech=[];
      window.RW_NATIVE={platform:'ios',guidedCoach:true};
      window.ReactNativeWebView={postMessage:raw=>phaseReadBridge.push(JSON.parse(raw))};
      window.SpeechSynthesisUtterance=class{constructor(text){this.text=text}};
      Object.defineProperty(window,'speechSynthesis',{value:{
        getVoices:()=>[{name:'Installed',lang:'en-US',localService:true}],cancel(){},
        speak(u){phaseReadSpeech.push(u.text);queueMicrotask(()=>u.onend?.());}
      }});""")
    page=await ctx.new_page();errors=[]
    page.on("pageerror",lambda e:errors.append(str(e)))
    await page.goto(BASE+"/#coach")
    field=page.locator("#coachIn")
    await expect(field).to_be_visible()
    await page.evaluate("""async mode=>{
      const t=Date.now(),s=window.__rw.state.S;
      s.voiceEngine='device';
      Object.assign(s.settings,{coachAutoApply:false,guideAutoStart:false,guideSpoken:true,deviceRoutineReadback:true,
        deviceVoiceFallback:true,coachMicMuted:false,aiConsent:false,guideEffort:false,sound:false});
      await RWDB.put('kv','state',s);
      const done=mode==="skipped";
      const w={id:'phase-receipt',name:'Workout',start:t-320000,swaps:[],
        exercises:[{uid:'bench',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',
          target:{sets:1,reps:'8',rest:60},sets:[{id:'work',t:'n',done,...(done?{at:t-5000,w:'135',r:'8',u:'lb'}:{})}]}]};
      if(mode==="expired"||mode==="paused")w.phaseTimer={version:1,phase:'warmup',target:120,
        elapsed:mode==='paused'?25:0,status:mode==='paused'?'paused':'running',startedAt:mode==='paused'?null:t-135000};
      if(mode==="saved"||mode==="stale"||mode==="malformed")w.prePost={version:1,warmup:{status:'performed',
        category:'general',at:t-50000,minutes:mode==='malformed'?85:4.5}};
      if(mode==="skipped")w.prePost={version:1,cooldown:{status:'skipped',category:'general',at:t-3000}};
      await RWDB.put('kv','active',w);
    }""",mode)
    await page.reload()
    field=page.locator("#coachIn")
    await expect(field).to_be_visible()
    if mode=="stale":
        await page.evaluate("""async()=>{const w=await RWDB.get('kv','active');
          w.prePost.warmup.minutes=9;await RWDB.put('kv','active',w);
        }""")
    read=lambda:page.evaluate("()=>Promise.all([RWDB.get('kv','active'),RWDB.all('sessions')])")
    before=await read()
    question="Was my cool-down logged?" if mode=="skipped" else "Did you save my warm-up?"
    messages={"saved":"Warm-up: 4.5 minutes saved as reported completed","expired":"Warm-up timer reached zero, but no completed time has been saved",
      "paused":"Warm-up timer is paused. No completed time has been saved","skipped":"Cool-down was saved as skipped. No minutes were logged.",
      "stale":"couldn’t verify the saved phase record","malformed":"couldn’t verify the saved phase record",
      "none":"No completed warm-up time is saved"}
    await field.fill(question);await field.press("Enter")
    reply=page.locator("#chat .msg.a").last
    await expect(reply).to_contain_text(messages[mode],timeout=3500)
    await expect(reply).not_to_contain_text("85 minutes")
    await expect(reply).not_to_contain_text("9 minutes")
    assert await read()==before
    if mode=="saved":
        await page.goto(BASE+"/#train")
        await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
        await page.get_by_label("Speak workout cues",exact=True).check()
        await page.get_by_role("button",name="Start guided workout",exact=True).click()
        await page.evaluate("()=>{phaseReadSpeech.length=0;dispatchEvent(new Event('rw-guided-wake'))}")
        await page.evaluate("""()=>{
          const {id}=phaseReadBridge.findLast(x=>x.type==='guidedListen');
          dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text:'Did you save my warm-up?'}}));
        }""")
        await expect(page.locator("#guidedStatus")).to_contain_text(messages[mode])
        await page.wait_for_function("()=>phaseReadSpeech.some(x=>x.includes('Warm-up was saved'))")
        assert await page.evaluate("()=>phaseReadBridge.filter(x=>x.type==='guidedListen').length")==1
        assert await read()==before
    assert not outside and not errors,(outside,errors)
    await ctx.close()
    print("PASS saved workout phase answer",mode)


async def short_workout_clock(browser,mode="rest"):
    """Ask the active countdown in ordinary words, without starting or editing it."""
    ctx=await browser.new_context(viewport={"width":390,"height":844},service_workers="block")
    outside=[]
    async def local_only(route):
        q=route.request
        if not q.url.startswith(BASE+"/") or q.method!="GET":
            outside.append((q.method,q.url));return await route.abort()
        if q.url.endswith("/api/health"):
            return await route.fulfill(json={"ok":True,"ai":False})
        await route.continue_()
    await ctx.route("**/*",local_only)
    await ctx.add_init_script("""window.clockReadBridge=[];window.clockReadSpeech=[];
      window.RW_NATIVE={platform:'ios',guidedCoach:true};
      window.ReactNativeWebView={postMessage:raw=>clockReadBridge.push(JSON.parse(raw))};
      window.SpeechSynthesisUtterance=class{constructor(text){this.text=text}};
      Object.defineProperty(window,'speechSynthesis',{value:{
        getVoices:()=>[{name:'Installed',lang:'en-US',localService:true}],cancel(){},
        speak(u){clockReadSpeech.push(u.text);queueMicrotask(()=>u.onend?.());}
      }});""")
    page=await ctx.new_page();errors=[]
    page.on("pageerror",lambda e:errors.append(str(e)))
    await page.goto(BASE+"/#coach")
    field=page.locator("#coachIn")
    await expect(field).to_be_visible()
    await page.evaluate("""async mode=>{
      const t=Date.now(),s=window.__rw.state.S;
      s.voiceEngine='device';
      Object.assign(s.settings,{coachAutoApply:false,guideAutoStart:false,guideSpoken:true,deviceRoutineReadback:true,
        deviceVoiceFallback:true,coachMicMuted:false,aiConsent:false,guideEffort:false,sound:false,guideHeartRate:false});
      await RWDB.put('kv','state',s);
      const lift={uid:'bench',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',
        target:{sets:2,reps:'8',rest:65},sets:[{id:'done',t:'n',done:true,at:t-5000,r:'8',w:'135',u:'lb'},
          {id:'open',t:'n',done:false}]};
      const spin={uid:'spin',exId:mode==='steady'?'spin-bike-steady':'spin-bike-intervals',
        name:mode==='steady'?'Spin bike — steady':'Spin bike — intervals',kind:'cardio',
        target:mode==='steady'?{sets:1,reps:'5 min',rest:0}:{sets:2,reps:'90 s hard',rest:60},
        sets:[{id:'spin-open',t:'n',done:false},...(mode==='steady'?[]:[{id:'spin-later',t:'n',done:false}])]};
      const w={id:'short-workout-clock',name:'Workout',start:t-300000,swaps:[],exercises:[lift,spin]};
      if(mode==='rest'||mode==='conflict'||mode==='stale'){
        w.restEnd=t+60000;w.restFor=lift.name;w.restSource={exercise:lift.uid,set:'done',at:t-5000};
      }
      if(mode==='rest-paused'){
        w.restEnd=0;w.restPausedMs=22000;w.restFor=lift.name;
      }
      if(mode==='interval'||mode==='cardio-paused'||mode==='conflict'){
        w.interval={clockId:'clock-fixture',phase:'recovery',work:90,recovery:60,end:mode==='cardio-paused'?0:t+57000,
          sets:['spin-open','spin-later'],index:0,exercise:spin.uid,exId:spin.exId,...(mode==='cardio-paused'?{pausedMs:18750}:{})};
      }
      if(mode==='steady')w.interval={clockId:'steady-fixture',steady:true,phase:'work',work:300,recovery:0,end:t+175000,
        sets:['spin-open'],index:0,exercise:spin.uid,exId:spin.exId};
      if(['phase','cooldown'].includes(mode))w.phaseTimer={version:1,phase:mode==='phase'?'warmup':'cooldown',target:300,elapsed:40,status:'paused',startedAt:null};
      if(mode==='phase-ended')w.phaseTimer={version:1,phase:'cooldown',target:300,elapsed:40,status:'running',startedAt:t-265000};
      await RWDB.put('kv','active',w);
    }""",mode)
    await page.reload()
    await expect(field).to_be_visible()
    if mode=="stale":
        await page.evaluate("""async()=>{const w=await RWDB.get('kv','active');
          w.restEnd+=20000;await RWDB.put('kv','active',w);
        }""")
    read=lambda: page.evaluate("()=>Promise.all([RWDB.get('kv','active'),RWDB.all('sessions')])")
    before=await read()
    texts={"rest":"Lifting rest","rest-paused":"Lifting rest is paused with 22 seconds",
      "interval":"Cardio recovery, round 1","cardio-paused":"Cardio recovery, round 1, is paused with 19 seconds",
      "steady":"Steady cardio","phase":"Warm-up timer is paused with 4 minutes and 20 seconds",
      "cooldown":"Cool-down timer is paused with 4 minutes and 20 seconds",
      "phase-ended":"Cool-down timer reached zero",
      "conflict":"couldn’t verify one current workout countdown","stale":"couldn’t verify one current workout countdown",
      "idle":"No workout countdown is running"}
    review=page.locator('#chat [data-act="coachChangeConfirm"]')
    send=page.locator("#coachForm").get_by_role("button",name="Send",exact=True)
    replies=page.locator("#chat .msg.a")
    chat=lambda: page.evaluate("()=>RWDB.get('kv','chat').then(x=>x||[])")
    initial_chat=await chat()

    async def submit_turn(question,previous,answer=None):
        # DOM visibility and an enabled composer can precede completion of a
        # prior on-device turn. Use the durable user/reply pair as the boundary.
        await expect(send).to_be_enabled()
        await field.fill(question)
        await send.click()
        # Poll the resolved IndexedDB value and assert against that same snapshot.
        # A Promise returned to wait_for_function is not a readiness barrier.
        offset=len(previous)
        deadline=asyncio.get_running_loop().time()+5
        while True:
            actual=await chat()
            if len(actual)>=offset+2:
                break
            if asyncio.get_running_loop().time()>=deadline:
                raise AssertionError((mode,question,"no durable reply",[(m["role"],m["content"]) for m in actual]))
            await asyncio.sleep(.05)
        assert len(actual)==offset+2,(mode,question,[(m["role"],m["content"]) for m in actual])
        assert (actual[offset]["role"],actual[offset]["content"],actual[offset+1]["role"])==("user",question,"assistant")
        # A read can cancel an earlier confirmation card, not replace the
        # earlier user/Coach messages or duplicate the current answer.
        fields=lambda rows:[(m.get("mid"),m["role"],m["content"]) for m in rows]
        assert fields(actual[:-2])==fields(previous),(mode,question,fields(actual))
        await expect(replies).to_have_count(sum(m["role"]=="assistant" for m in actual))
        if answer is not None:
            assert answer in actual[-1]["content"],(mode,question,actual[-1]["content"])
            await expect(replies.last).to_contain_text(answer,timeout=3500)
        return actual

    if mode in ("rest","interval"):
        initial_chat=await submit_turn("Pause my rest timer" if mode=="rest" else "Pause my cardio interval",initial_chat)
        await expect(review).to_have_count(1)
        assert await read()==before
    generic_chat=await submit_turn("How much time is left?",initial_chat,texts[mode])
    named={
      "phase":("How much time is left on my warm-up timer?",texts[mode]),
      "phase-ended":("Did my cool-down timer finish?","Cool-down timer reached zero. That doesn’t log the cool-down."),
      "cooldown":("Did my cool-down timer finish?",texts[mode]),
      "interval":("What’s remaining on my cardio countdown?",texts[mode]),
      "cardio-paused":("How long is left on the cardio timer?",texts[mode]),
      "steady":("How much time is left on the cardio timer?",texts[mode]),
      "conflict":("How much time is left on the cardio timer?",texts[mode]),
      "rest":("How much time is left on the cool-down timer?","There isn’t a current cool-down timer")
    }.get(mode)
    named_chat=generic_chat
    if named:
        named_chat=await submit_turn(named[0],generic_chat,named[1])
        assert await read()==before
    if mode in ("rest","interval"):
        await expect(review).to_have_count(0)
        await submit_turn("yes",named_chat,"No rest timer change is waiting for confirmation")
    assert await read()==before
    if mode=="rest":
        await page.goto(BASE+"/#train")
        await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
        await page.get_by_label("Speak workout cues",exact=True).check()
        await page.get_by_role("button",name="Start guided workout",exact=True).click()
        await page.evaluate("()=>{clockReadSpeech.length=0;dispatchEvent(new Event('rw-guided-wake'))}")
        await page.evaluate("""()=>{
          const {id}=clockReadBridge.findLast(x=>x.type==='guidedListen');
          dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text:'How much time is left?'}}));
        }""")
        await expect(page.locator("#guidedStatus")).to_contain_text("Lifting rest")
        await page.wait_for_function("()=>clockReadSpeech.some(s=>s.includes('Lifting rest'))")
        assert await page.evaluate("()=>clockReadBridge.filter(x=>x.type==='guidedListen').length")==1
        from datetime import datetime, timezone
        await page.clock.install()
        await page.clock.set_system_time(datetime.fromtimestamp((before[0]["restEnd"]-4500)/1000,timezone.utc))
        await page.evaluate("()=>{clockReadSpeech.length=0;dispatchEvent(new Event('rw-guided-wake'))}")
        await page.evaluate("""()=>{
          const {id}=clockReadBridge.findLast(x=>x.type==='guidedListen');
          dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text:'How much time is left?'}}));
        }""")
        await expect(page.locator("#guidedStatus")).to_contain_text("seconds remaining")
        assert await page.evaluate("()=>clockReadBridge.filter(x=>x.type==='guidedListen').length")==2
        assert await page.evaluate("()=>clockReadSpeech.length===0")
        assert await read()==before
    if mode in ("phase","cooldown","phase-ended"):
        await page.goto(BASE+"/#train")
        await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
        await page.get_by_label("Speak workout cues",exact=True).check()
        await page.get_by_role("button",name="Start guided workout",exact=True).click()
        await page.evaluate("()=>{clockReadSpeech.length=0;dispatchEvent(new Event('rw-guided-wake'))}")
        await page.wait_for_function("()=>clockReadBridge.filter(x=>x.type==='guidedListen').length===1")
        await page.evaluate("""text=>{
          const {id}=clockReadBridge.findLast(x=>x.type==='guidedListen');
          dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text}}));
        }""",named[0])
        await expect(page.locator("#guidedStatus")).to_contain_text(named[1])
        await page.wait_for_function("line=>clockReadSpeech.some(s=>s.includes(line))",arg=named[1])
        assert await read()==before
        if mode=="phase-ended":
            from datetime import datetime, timezone
            clock=before[0]["phaseTimer"]
            due=clock["startedAt"]+(clock["target"]-clock["elapsed"])*1000
            await page.clock.install()
            await page.clock.set_system_time(datetime.fromtimestamp((due+1000)/1000,timezone.utc))
            check=await page.evaluate("()=>window.__rw.dispatch({type:'get_workout_countdown',timerScope:'cooldown',completionCheck:true})")
            assert "reached zero" in check["message"] and check["voiceSafe"] is False,check
            assert await read()==before
    assert not outside and not errors,(outside,errors)
    await ctx.close()
    print("PASS short countdown readback",mode)


async def short_cardio_readback(browser,mode="steady"):
    """An everyday saved-reading question checks one durable cardio record only."""
    ctx=await browser.new_context(viewport={"width":390,"height":844},service_workers="block")
    outside=[]
    async def local_only(route):
        q=route.request
        if not q.url.startswith(BASE+"/") or q.method!="GET":
            outside.append((q.method,q.url));return await route.abort()
        if q.url.endswith("/api/health"):
            return await route.fulfill(json={"ok":True,"ai":False})
        await route.continue_()
    await ctx.route("**/*",local_only)
    await ctx.add_init_script("""window.cardioReadBridge=[];window.cardioReadSpeech=[];
      window.RW_NATIVE={platform:'ios',guidedCoach:true};
      window.ReactNativeWebView={postMessage:raw=>cardioReadBridge.push(JSON.parse(raw))};
      window.SpeechSynthesisUtterance=class{constructor(text){this.text=text}};
      Object.defineProperty(window,'speechSynthesis',{value:{
        getVoices:()=>[{name:'Installed',lang:'en-US',localService:true}],cancel(){},
        speak(u){cardioReadSpeech.push(u.text);queueMicrotask(()=>u.onend?.());}
      }});""")
    page=await ctx.new_page();errors=[]
    page.on("pageerror",lambda e:errors.append(str(e)))
    await page.goto(BASE+"/#coach")
    await expect(page.locator("#coachIn")).to_be_visible()
    await page.evaluate("""async mode=>{
      const t=Date.now(),s=window.__rw.state.S;
      s.voiceEngine='device';
      Object.assign(s.settings,{coachAutoApply:false,guideAutoStart:false,guideSpoken:true,guideHeartRate:false,guideEffort:false,
        deviceRoutineReadback:true,deviceVoiceFallback:true,coachMicMuted:false,aiConsent:false});
      await RWDB.put('kv','state',s);
      const spin={uid:'spin',exId:'spin-bike-intervals',name:'Spin bike — intervals',kind:'cardio',
        target:{sets:2,reps:'90 s hard',rest:60},distanceMode:'round',distanceUnit:'km',
        sets:[{id:'interval-first',t:'n',at:t-10000,done:true,hr:'154',dist:'0.49',interval:{work:90,recovery:60}},
          {id:'uncompleted',t:'n',done:false,hr:'210',dist:'9.99'}]};
      const steady={uid:'steady',exId:'elliptical-steady',name:'Elliptical — steady',kind:'cardio',
        target:{sets:1,reps:'8 min',rest:0},distanceMode:'cumulative',distanceUnit:'mi',
        sets:[{id:'steady-finished',t:'n',done:true,at:mode==='tie'?t-10000:t-5000,min:'8',
          hr:mode==='missing'?'':142,dist:mode==='missing'?'':'3.4 mi',feedback:{note:'Private cardio note'}}]};
      const w={id:'short-cardio-receipt',name:'Workout',start:t-260000,exercises:mode==='round'?[spin]:[spin,steady]};
      const recovery=mode.startsWith('recover-');
      if(mode==='active'||recovery)w.interval={clockId:'short-cardio-readback',exercise:spin.uid,exId:spin.exId,
        sets:['interval-first','uncompleted'],index:1,phase:recovery?'recovery':'work',work:90,recovery:60,end:t+(recovery?50000:80000)};
      if(recovery){
        spin.sets[1].hr=mode==='recover-saved'?'166':'';
        if(mode.includes('draft')){
          sessionStorage.setItem('beyondrep.interval-heart-rate-retry.v1',JSON.stringify([{
            bpm:165,captured:t,started:w.start,row:1,round:1,deadline:w.interval.end,work:90,recovery:60,
            effort:'',workoutId:w.id,exerciseId:spin.uid,exId:spin.exId,setId:spin.sets[1].id,
            clockId:mode==='recover-draft'?w.interval.clockId:'different-cardio-clock'
          }]));
        }
      }
      if(mode.startsWith('history')){
        const cardio=(id,end,bpm,dist)=>({...w,id,source:'repwright',start:end-600000,end,
          exercises:[{...steady,sets:[{id:id+'-row',t:'n',done:true,at:end-3000,min:'8',hr:bpm,dist}]}]});
        const end=t-500000;
        await RWDB.put('sessions','older',cardio('older',end-500000,'120','2 mi'));
        const latest=cardio('latest',end,'161','4.2 mi');
        if(mode==="history-round-verified"||mode==="history-round-partial"){
          const recordedPosition={position:2,working:2,shared:2,...(mode==="history-round-verified"?{csv:2}:{})};
          latest.exercises=[{...spin,sets:[{...spin.sets[0],at:end-3000,hr:"161",recordedPosition}]}];
        }
        await RWDB.put('sessions','latest',latest);
        await RWDB.put('sessions','future',cardio('future',t+50000,'222','8.8 mi'));
        if(mode==='history-tie')await RWDB.put('sessions','other',cardio('other',end,'172','7.7 mi'));
      }
      if(mode!=='history-no-active')await RWDB.put('kv','active',w);
    }""",mode)
    await page.reload()
    field=page.locator("#coachIn")
    await expect(field).to_be_visible()
    read=lambda:page.evaluate("()=>Promise.all([RWDB.get('kv','active'),RWDB.all('sessions')])")
    if mode=="stale":
        await page.evaluate("""async()=>{const w=await RWDB.get('kv','active');
          w.exercises[1].sets[0].hr='199';
          await RWDB.put('kv','active',w);
        }""")
    before=await read()
    async def ask(text,*expected):
        messages=page.locator("#chat .msg.a")
        n=await messages.count()
        await field.fill(text);await field.press("Enter")
        reply=messages.nth(n)
        for part in expected:
            await expect(reply).to_contain_text(part,timeout=3500)
        content=await reply.inner_text()
        assert not any(v in content for v in ("210 BPM","9.99 km","Private cardio note","199 BPM")),content
        return content
    if mode.startswith("history"):
        question="Did you save my heart rate in my last workout?"
        if mode=="history-round-partial":
            answer=await ask(question,"couldn’t verify the latest saved cardio reading","History")
            assert "161 BPM" not in answer and "round 1" not in answer
        elif mode=="history-round-verified":
            answer=await ask(question,"Last completed workout","Spin bike — intervals, round 2","161 BPM")
            assert "round 1" not in answer
        elif mode=="history-tie":
            answer=await ask(question,"couldn’t verify which workout finished last","History")
            assert not any(v in answer for v in ("161 BPM","172 BPM","142 BPM"))
        else:
            answer=await ask(question,"Last completed workout","Elliptical — steady","161 BPM")
            assert not any(v in answer for v in ("142 BPM","120 BPM","222 BPM"))
            distance=await ask("What distance did I log in my last workout?","Last completed workout","4.2 mi","running total")
            assert "161 BPM" not in distance and "3.4 mi" not in distance
            await ask("Did you log my miles and heart rate in my last workout?","Last completed workout","4.2 mi","161 BPM")
        if mode=="history-no-active":
            await ask("Did you save my heart rate?","There isn’t an active workout")
    elif mode in ("steady","round"):
        label="Elliptical — steady" if mode=="steady" else "Spin bike — intervals, round 1"
        pulse="142 BPM" if mode=="steady" else "154 BPM"
        await ask("Did you save my heart rate?",label,pulse)
        distance=await ask("Did you log my miles?",label,"3.4 mi" if mode=="steady" else "0.49 km")
        assert ("running total, not distance for this cardio block" if mode=="steady" else "Distance for this round") in distance
        assert pulse not in distance
        combined=await ask("Did you save my heart rate and my miles?",label,pulse,"3.4 mi" if mode=="steady" else "0.49 km")
        assert ("running total, not distance for this cardio block" if mode=="steady" else "Distance for this round") in combined
    elif mode.startswith("recover-"):
        query="Did you save my heart rate?"
        if mode=="recover-saved":
            answer=await ask(query,"Spin bike — intervals, round 2","166 BPM","round is still open")
            assert "154 BPM" not in answer and "9.99" not in answer
        elif mode=="recover-draft":
            key="beyondrep.interval-heart-rate-retry.v1"
            prior=await page.evaluate("key=>sessionStorage.getItem(key)",key)
            answer=await ask(query,"unsaved heart-rate reading","No heart rate has been saved for this round")
            assert not any(v in answer for v in ("165 BPM","154 BPM","166 BPM"))
            assert await page.evaluate("key=>sessionStorage.getItem(key)",key)==prior and prior is not None
        else:
            await ask(query,"timer is active","last completed round")
    elif mode=="active":
        await ask("Did you save my heart rate?","timer is active","last completed round")
        await ask("Did you log my miles?","timer is active","last completed round")
        await ask("Did you save my heart rate and miles?","timer is active","last completed round")
    elif mode in ("tie","stale"):
        await ask("Did you save my heart rate?","couldn’t verify the latest saved cardio reading")
        await ask("Did you save my heart rate and miles?","couldn’t verify the latest saved cardio reading")
    else:
        await ask("Was my heart rate saved?","No heart rate is saved for the latest cardio entry")
        await ask("Did you log my miles?","No distance with a verified unit")
        await ask("Did you save my heart rate and miles?","No heart rate is saved","No distance with a verified unit")
    assert await read()==before
    if mode in ("steady","history"):
        await page.goto(BASE+"/#train")
        await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
        await page.get_by_label("Speak workout cues",exact=True).check()
        await page.get_by_role("button",name="Start guided workout",exact=True).click()
        await page.evaluate("""()=>{
          cardioReadSpeech.length=0;dispatchEvent(new Event('rw-guided-wake'));
        }""")
        await page.wait_for_function("()=>cardioReadBridge.filter(x=>x.type==='guidedListen').length===1")
        number="161" if mode=="history" else "142"
        words="Did you save my heart rate in my last workout?" if mode=="history" else "Did you save my heart rate and miles?"
        await page.evaluate("""text=>{
          const {id}=cardioReadBridge.findLast(x=>x.type==='guidedListen');
          dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text}}));
        }""",words)
        await expect(page.locator("#guidedStatus")).to_contain_text(number+" BPM")
        marker="Heart rate is saved" if mode=="history" else "Heart rate and distance are saved"
        await page.wait_for_function("marker=>cardioReadSpeech.some(x=>x.includes(marker))",arg=marker)
        assert await page.evaluate("n=>!cardioReadSpeech.some(x=>x.includes(n)||x.includes('3.4'))",number)
        assert await page.evaluate("()=>cardioReadBridge.filter(x=>x.type==='guidedListen').length")==1
        assert await read()==before
    assert not outside and not errors,(outside,errors)
    await ctx.close()
    print("PASS short cardio readback",mode)


async def next_set_plate_readback(browser, mode="ready"):
    """A spoken read-only question never guesses an unplanned load or writes a set."""
    ctx=await browser.new_context(viewport={"width":390,"height":844},service_workers="block")
    unexpected=[]
    async def local_only(route):
        req=route.request
        if not req.url.startswith(BASE+"/") or req.method!="GET":
            unexpected.append((req.method,req.url))
            return await route.abort()
        if req.url.endswith("/api/health"):
            return await route.fulfill(json={"ok":True,"ai":False,"passcode":False})
        await route.continue_()
    await ctx.route("**/*",local_only)
    await ctx.add_init_script("""window.plateReadSpeech=[];window.plateReadBridge=[];
      window.RW_NATIVE={platform:'ios',guidedCoach:true};
      window.ReactNativeWebView={postMessage:raw=>plateReadBridge.push(JSON.parse(raw))};
      window.SpeechSynthesisUtterance=class{constructor(text){this.text=text}};
      window.plateReadCanceled=0;
      Object.defineProperty(window,'speechSynthesis',{value:{
        getVoices:()=>[{name:'Local fixture',lang:'en-US',localService:true}],
        cancel(){if(window.pendingPlateRead){window.pendingPlateRead=null;plateReadCanceled++;}},
        speak(u){plateReadSpeech.push(u.text);
          if(window.holdPlateRead&&u.text.includes('plates at')){window.pendingPlateRead=u;return;}
          queueMicrotask(()=>u.onend?.());}
      }});""")
    page=await ctx.new_page()
    if mode in ("near-rest","cutoff"):
        await page.clock.install()
    await page.goto(BASE+"/#train")
    await page.wait_for_function("()=>!!window.__rw?.state.S")
    await page.evaluate("""async mode=>{
      const s=window.__rw.state.S;
      s.voiceEngine='device';
      Object.assign(s.settings,{coachAutoApply:false,bar:45,plates:[45,25,10,5,2.5],units:'lb',guideSpoken:true,
        guideAutoStart:false,guideEffort:false,guidedWarmupOffer:false,deviceVoiceFallback:true,
        deviceRoutineReadback:true,coachMicMuted:false,aiConsent:false});
      await RWDB.put('kv','state',s);
      const e=mode==='other'?{exId:'dumbbell-curl',name:'Dumbbell curl'}:
        {exId:'barbell-bench-press',name:'Barbell bench press'};
      const w=mode==='empty'?'':mode==='odd'?'224':mode==='bare'?'45':mode==='metric'?'100':'225';
      const at=Date.now()-(mode==='cutoff'?15000:55000), inRest=mode==='near-rest'||mode==='cutoff';
      await RWDB.put('kv','active',{id:'plate-read-fixture',name:'Plate fixture',start:Date.now()-90000,swaps:[],
        ...(mode==='unavailable'?{equipmentToday:{version:1,available:['db']}}:{}),
        ...(inRest?{restEnd:at+60000,restFor:'Barbell bench press',restSource:{exercise:'lift',set:'previous',at}}:{}),
        exercises:[{uid:'lift',...e,kind:'strength',target:{sets:inRest?2:1,reps:8,rest:60},
          ...(mode==='cap'?{workoutLoadLimit:{weight:200,unit:'lb'}}:{}),
          sets:[...(inRest?[{id:'previous',t:'n',r:'8',w:'185',u:'lb',done:true,at}]:[]),
            {id:'row',t:'n',r:'8',w,u:mode==='metric'?'kg':'lb',done:false}]}]});
    }""",mode)
    await page.reload()
    await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
    await page.get_by_label("Speak workout cues",exact=True).check()
    await page.get_by_role("button",name="Start guided workout",exact=True).click()
    before=await page.evaluate("()=>RWDB.get('kv','active')")
    if mode=="cutoff":
        await page.evaluate("()=>window.holdPlateRead=true")
    await page.evaluate("""()=>{
      window.plateReadSpeech=[];
      dispatchEvent(new Event('rw-guided-wake'));
    }""")
    await page.wait_for_function("()=>plateReadBridge.filter(x=>x.type==='guidedListen').length===1")
    if mode=="stale-setup":
        await page.evaluate("""()=>{
          const read=RWDB.get;
          RWDB.get=(store,key)=>{
            if(store!=='kv'||key!=='state')return read(store,key);
            RWDB.get=read;
            return read(store,key).then(value=>new Promise(resolve=>window.releasePlateSettings=()=>resolve(value)));
          };
        }""")
    await page.evaluate("""()=>{
      const request=plateReadBridge.findLast(x=>x.type==='guidedListen');
      dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id:request.id,text:'What plates do I need for my next set?'}}));
    }""")
    if mode=="stale-setup":
        await page.wait_for_function("()=>typeof releasePlateSettings==='function'")
        await page.evaluate("()=>{window.__rw.state.S.settings.bar=35;releasePlateSettings()}")
    status=page.locator("#guidedStatus")
    messages={"ready":"2 × 45 lb on each side","empty":"No entered weight","odd":"can’t make that exact weight",
      "other":"not a supported barbell set","unavailable":"barbell isn’t confirmed","cap":"Check today’s equipment limit",
      "metric":"uses your saved pound plates","bare":"No plates needed.","stale-setup":"couldn’t verify the saved bar and plate sizes",
      "near-rest":"2 × 45 lb on each side","cutoff":"2 × 45 lb on each side"}
    await expect(status).to_contain_text(messages[mode],timeout=3500)
    if mode=="ready":
        await page.wait_for_function("()=>plateReadSpeech.some(x=>x.includes('2 plates at 45 pounds on each side'))")
    elif mode=="bare":
        await page.wait_for_function("()=>plateReadSpeech.some(x=>x.includes('empty bar'))")
    elif mode=="cutoff":
        await page.wait_for_function("()=>!!window.pendingPlateRead")
        left=await page.evaluate("()=>window.__rw.restEnd()-Date.now()")
        assert left>10000
        await page.clock.fast_forward(left-2000)
        await page.clock.run_for(150)
        assert await page.evaluate("()=>plateReadCanceled===1&&!window.pendingPlateRead")
    else:
        if mode=="near-rest":
            await page.clock.run_for(300)
        assert not await page.evaluate("()=>plateReadSpeech.some(x=>x.includes('plates at'))")
    assert await page.evaluate("()=>plateReadBridge.filter(x=>x.type==='guidedListen').length")==1
    assert await page.evaluate("()=>RWDB.get('kv','active')")==before
    if mode=="ready":
        await page.goto(BASE+"/#coach")
        await page.locator("#coachIn").fill("Which plates go on each side for the next lifting set?")
        await page.get_by_role("button",name="Send",exact=True).click()
        await expect(page.get_by_text("2 × 45 lb on each side",exact=False)).to_be_visible()
        assert await page.evaluate("()=>RWDB.get('kv','active')")==before
    assert not unexpected,unexpected
    await ctx.close()
    print("PASS local plate readback",mode)

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        for mode in ("ready","empty","odd","other","unavailable","cap","metric","bare","stale-setup","near-rest","cutoff"):
            await next_set_plate_readback(browser,mode)
        for mode in ("entered","default","range","individual-blank","warmup","warmup-blank","invalid-unit","over-limit","metric-each","basis-unknown","near-rest"):
            await next_set_load_readback(browser,mode)
        for mode in ("individual","fallback","bad","zero","voice","near-rest","no-rest","default-rest","no-default-rest","bad-rest"):
            await next_set_prescription_readback(browser,mode)
        for mode in ("rest","unstarted","finished","bad-owner","ambiguous","stale","voice"):
            await current_lift_sets_readback(browser,mode)
        for mode in ("expired","paused","saved","skipped","stale","malformed","none"):
            await phase_receipt_readback(browser,mode)
        for mode in ("rest","rest-paused","interval","cardio-paused","steady","phase","cooldown","phase-ended","conflict","stale","idle"):
            await short_workout_clock(browser,mode)
        for mode in ("steady","round","active","tie","stale","missing","history","history-no-active","history-tie",
                     "recover-saved","recover-draft","recover-stale-draft"):
            await short_cardio_readback(browser,mode)
        ctx = await browser.new_context(viewport={"width":390,"height":844}, is_mobile=True, has_touch=True)
        paid = []
        voice_calls = []
        async def route(r):
            if not r.request.url.startswith(BASE + "/"):
                return await r.abort()
            if r.request.url.endswith("/api/health"):
                return await r.fulfill(json={"ok":True,"ai":True,"provider":"openai","passcode":False})
            if r.request.url.endswith("/api/ai"):
                paid.append(r.request.post_data_json)
                return await r.fulfill(json={"text":"Fixture general answer."})
            if r.request.url.endswith(("/api/guided-voice","/api/live-coach")):
                voice_calls.append(r.request.url)
                return await r.abort()
            await r.continue_()
        await ctx.route("**/*", route)
        page = await ctx.new_page()
        await page.goto(BASE+"/#today")
        await page.get_by_role("button",name="Start blank workout",exact=True).click()
        await page.get_by_role("button",name="Add exercise",exact=True).click()
        await page.locator("#pickSafe").uncheck()
        await page.locator("#pickQ").fill("Barbell bench press")
        await page.locator('#pickList [data-pick="barbell-bench-press"]').first.click()
        await page.evaluate("""async()=>{const t=Date.now()-2*86400000;
          const log={id:'logged-example',name:'Prior workout',start:t,end:t+60000,
            source:'repwright',volumeLb:500,setCount:1,prs:[],exercises:[{uid:'p',exId:'barbell-bench-press',
              name:'Barbell bench press',kind:'strength',sets:[{id:'p1',t:'n',w:'125',u:'lb',r:'4',done:true}]}]};
          await RWDB.put('sessions',log.id,log);
          await RWDB.put('sessions','future-session',{...log,id:'future-session',name:'Future fixture withheld',start:Date.now()+60000,end:Date.now()+120000});
        }""")
        await page.reload()
        await page.goto(BASE+"/#coach")
        field=page.locator("#coachIn")
        await expect(field).to_be_visible()
        prior=await page.evaluate("async()=>[await RWDB.get('kv','active'),await RWDB.all('sessions')]")
        assert prior[0] and prior[1]
        async def ask(words, answer):
            await field.fill(words)
            await page.get_by_role("button",name="Send",exact=True).click()
            await expect(page.get_by_text(answer,exact=False)).to_be_visible()
        await ctx.set_offline(True)
        await ask("Where am I in my workout?", "Next: Barbell bench press")
        await ask("What did I lift last time?", "4 reps, 125 lb")
        assert await page.get_by_text("On-device answer",exact=True).count()==2
        assert paid==[]
        assert await page.evaluate("async()=>[await RWDB.get('kv','active'),await RWDB.all('sessions')]")==prior
        await page.get_by_role("button",name="Edit a workout",exact=True).click()
        editor=page.get_by_role("dialog",name="Choose a workout to edit")
        await expect(editor.get_by_role("link",name="Open a completed workout",exact=False)).to_be_visible()
        await editor.get_by_role("button",name="Cancel",exact=True).click()
        await ask("Edit my last logged workout", "Open last completed workout")
        latest=editor.get_by_role("button",name="Open last completed workout",exact=False)
        await expect(latest).to_contain_text("Prior workout")
        await expect(editor).not_to_contain_text("Future fixture withheld")
        await latest.click()
        await expect(page).to_have_url(BASE+"/#session/logged-example")
        await expect(page.get_by_role("heading",name="Prior workout",exact=True)).to_be_visible()
        assert await page.evaluate("async()=>[await RWDB.get('kv','active'),await RWDB.all('sessions')]")==prior
        assert not paid
        await page.goto(BASE+"/#coach")
        await page.evaluate("""async()=>{
          const old=await RWDB.get('sessions','logged-example'), now=Date.now();
          await RWDB.put('sessions','removed-example',{...old,id:'removed-example',name:'Removed fixture',start:now-120000,end:now-60000});
        }""")
        await ask("Edit my last workout", "Open last completed workout")
        await expect(latest).to_contain_text("Removed fixture")
        await page.evaluate("()=>RWDB.del('sessions','removed-example')")
        await latest.click()
        await expect(editor.get_by_role("status")).to_contain_text("That workout is no longer saved")
        await expect(page).to_have_url(BASE+"/#coach")
        await editor.get_by_role("button",name="Cancel",exact=True).click()
        assert await page.evaluate("async()=>[await RWDB.get('kv','active'),await RWDB.all('sessions')]")==prior
        assert not paid
        # This part checks the rest review itself, so routine changes ask first here.
        await page.evaluate("async()=>{const s=await RWDB.get('kv','state');if(s){s.settings.coachAutoApply=false;await RWDB.put('kv','state',s);}if(window.__rw?.state?.S)window.__rw.state.S.settings.coachAutoApply=false;}")
        confirm=page.get_by_role("button",name="Confirm rest")
        await ask("Start rest for 2 seconds", "Choose a rest change from 5 seconds to 5 minutes.")
        await ask("Start rest for 30 seconds", "Start a 30-second rest timer?")
        assert await page.evaluate("async()=> (await RWDB.get('kv','active')).restEnd||0")==0
        await page.get_by_role("button",name="Cancel",exact=True).click()
        await expect(confirm).not_to_be_visible()
        await ask("Start rest for 30 seconds", "Start a 30-second rest timer?")
        await confirm.click()
        await expect(page.get_by_text("Rest is running",exact=False)).to_be_visible()
        ends=await page.evaluate("async()=> (await RWDB.get('kv','active')).restEnd")
        assert ends>await page.evaluate("Date.now()")
        await ask("Extend rest by 15 seconds", "Add 15 seconds to rest?")
        await confirm.click()
        assert await page.evaluate("async()=> (await RWDB.get('kv','active')).restEnd")==ends+15000
        await ask("Extend rest by 15 seconds", "Add 15 seconds to rest?")
        await page.evaluate("""async()=>{const w=await RWDB.get('kv','active');
          await RWDB.put('kv','active',{...w,workoutNote:'Saved by another view'});}""")
        await confirm.click()
        await expect(page.get_by_text("Nothing was applied.",exact=False)).to_be_visible()
        saved=await page.evaluate("async()=>RWDB.get('kv','active')")
        assert saved["restEnd"]==ends+15000 and saved["workoutNote"]=="Saved by another view"
        assert paid==[]
        async def recorded_work():
            return await page.evaluate("()=>Promise.all([RWDB.get('kv','active'),RWDB.all('sessions'),RWDB.all('programs')])")
        async def number_seed(mode):
            await ctx.set_offline(False)
            await page.evaluate("""async mode=>{
              const active=await RWDB.get('kv','active'), t=Date.now();
              const base={uid:'named-bench-one',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',
                target:{sets:2,reps:8,rest:60},sets:[
                  {id:'named-logged',t:'n',done:true,at:t-3000,r:'8',w:'135',u:'lb',rir:0,
                    feedback:{note:'Private named set note must never leave',effort:'hard',stoppedEarly:false}},
                  {id:'named-draft',t:'n',done:false,r:'17',w:'199',u:'lb',feedback:{note:'Never expose the unfinished draft note'}}]};
              const similar={...base,uid:'incline-unique',exId:'barbell-incline-bench-press',name:'Incline barbell bench press',
                sets:[{id:'incline-logged',t:'n',done:true,at:t-1000,r:'13',w:'165',u:'lb'}]};
              const duplicate={...base,uid:'named-bench-two',sets:[{id:'duplicate-logged',t:'n',done:true,at:t-2000,r:'5',w:'455',u:'lb'}]};
              active.exercises=mode==='similar-only'?[similar]:mode==='duplicate'?[base,similar,duplicate]:[base,similar];
              active.restEnd=0;active.restFor='';delete active.restSource;
              await RWDB.put('kv','active',active);
            }""",mode)
            await page.reload()
            await expect(field).to_be_visible()
            await ctx.set_offline(True)
        async def ask_numbered(words,*expected):
            replies=page.locator("#chat .msg.a")
            n=await replies.count()
            await field.fill(words)
            await page.get_by_role("button",name="Send",exact=True).click()
            reply=replies.nth(n)
            await expect(reply).to_contain_text("On-device answer")
            for marker in expected:
                await expect(reply).to_contain_text(marker)
            rendered=await reply.inner_text()
            assert "Private named set note must never leave" not in rendered
            return rendered
        async def open_note(words,*expected):
            chat=await page.evaluate("()=>RWDB.get('kv','chat')")
            await field.fill(words)
            await page.get_by_role("button",name="Send",exact=True).click()
            note=page.get_by_role("dialog",name="Saved set note",exact=True)
            body=note.locator("#coachSetNoteBody")
            for fragment in expected:
                await expect(body).to_contain_text(fragment)
            visible=await body.inner_text()
            await expect(note).to_contain_text("Not copied into Coach chat or sent to AI.")
            await note.get_by_role("button",name="Done",exact=True).click()
            assert await page.evaluate("()=>RWDB.get('kv','chat')")==chat
            assert "Private named set note must never leave" not in await page.locator("#chat").inner_text()
            return visible
        await number_seed("one")
        exact=await recorded_work()
        note_question="What did I say about set 1 of Barbell bench press?"
        note_value="Private named set note must never leave"
        await open_note(note_question,"Barbell bench press, set 1",note_value)
        not_done=await open_note(note_question.replace("set 1","set 2"),"hasn’t been logged")
        assert "Never expose" not in not_done and note_value not in not_done
        await open_note("Show my saved note for set 1 of Incline barbell bench press","There is no written note saved")
        for refused in ("Read aloud my note for set 1 of Barbell bench press",
                        "Show the saved note for set 1 of Barbell bench press in my last workout",
                        "Show the saved note for set 1 of Barbell bench press and start rest"):
            locked=await open_note(refused,"Notes aren’t read aloud or shared here.")
            assert note_value not in locked
        # Also exercise the privacy lane when general cloud chat is available
        # and expressly consented; the full local note must still stay in its dialog.
        await ctx.set_offline(False)
        await page.goto(BASE+"/#settings/all")
        ai_consent=page.get_by_label("Allow AI features to send the needed data to OpenAI")
        await ai_consent.check()
        await page.goto(BASE+"/#coach")
        await open_note(note_question,note_value)
        locked=await open_note("Share my note for set 1 of Barbell bench press","Notes aren’t read aloud or shared here.")
        assert note_value not in locked
        await page.goto(BASE+"/#settings/all")
        await ai_consent.uncheck()
        await page.goto(BASE+"/#coach")
        await ctx.set_offline(True)
        assert await recorded_work()==exact and not paid and not voice_calls
        question="What did I log for set 1 of Barbell bench press?"
        answer=await ask_numbered(question,"Barbell bench press","set 1","8 reps","135 lb","0 reps in reserve")
        assert "hard" in answer.lower() and "165" not in answer
        weight_q="What weight did I log for set 1 of Barbell bench press?"
        reps_q="How many reps did I record for set 1 of Barbell bench press?"
        rir_q="How many reps in reserve did I record for set 1 of Barbell bench press?"
        for words, metric, excluded in ((weight_q,"135 lb",("8 reps","0 reps in reserve")),
            (reps_q,"8 reps",("135 lb","0 reps in reserve")),(rir_q,"0 reps in reserve",("135 lb","8 reps"))):
            reply=await ask_numbered(words,"Barbell bench press, set 1",metric)
            assert not any(x in reply for x in (*excluded,"hard","165", "13 reps")), reply
        await ask_numbered("How many reps in reserve did I record for set 1 of Incline barbell bench press?",
            "No reps-in-reserve rating is saved","Incline barbell bench press, set 1")
        pending_metric=await ask_numbered(reps_q.replace("set 1","set 2"),"hasn’t been logged")
        assert "17 reps" not in pending_metric
        unfinished=await ask_numbered("What did I log for set 2 of Barbell bench press?","hasn’t been logged")
        assert not any(fragment in unfinished for fragment in ("199 lb","17 reps","135 lb"))
        planned_q="What are the prescribed reps and rest for my next set?"
        target=await ask_numbered(planned_q,"Barbell bench press, set 2","Prescribed reps: 8","Prescribed rest after this set: 60 seconds")
        assert "17" not in target and "199" not in target
        rest=await ask_numbered("What's my planned rest after the next set?","Prescribed rest after this set: 60 seconds")
        assert "Prescribed reps" not in rest
        planned_reps=await ask_numbered("How many reps are prescribed for my next set?","Prescribed reps: 8")
        assert "60 seconds" not in planned_reps
        assert await recorded_work()==exact and not paid
        await page.goto(BASE+"/#train")
        await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
        await page.get_by_label("Speak workout cues",exact=True).uncheck()
        await page.get_by_role("button",name="Start guided workout",exact=True).click()
        exact_guided=await recorded_work()
        await page.get_by_role("button",name="Type check-in",exact=True).click()
        await page.locator("#guideInput").fill(question)
        await page.locator("#guideForm").get_by_role("button",name="Send",exact=True).click()
        readback=page.locator("#guidedStatus")
        await expect(readback).to_contain_text("Barbell bench press, set 1: 8 reps, 135 lb, 0 reps in reserve")
        assert "Private named set note must never leave" not in await readback.inner_text()
        await page.get_by_role("button",name="Type check-in",exact=True).click()
        await page.locator("#guideInput").fill(rir_q)
        await page.locator("#guideForm").get_by_role("button",name="Send",exact=True).click()
        await expect(readback).to_contain_text("Logged 0 reps in reserve for Barbell bench press, set 1.")
        assert "135 lb" not in await readback.inner_text()
        await page.get_by_role("button",name="Type check-in",exact=True).click()
        await page.locator("#guideInput").fill(planned_q)
        await page.locator("#guideForm").get_by_role("button",name="Send",exact=True).click()
        await expect(readback).to_contain_text("Barbell bench press, set 2. Prescribed reps: 8. Prescribed rest after this set: 60 seconds.")
        await page.get_by_role("button",name="Type check-in",exact=True).click()
        await page.locator("#guideInput").fill(note_question)
        await page.locator("#guideForm").get_by_role("button",name="Send",exact=True).click()
        await expect(readback).to_contain_text("Type that request in Coach chat to open the private note on screen.")
        assert note_value not in await readback.inner_text()
        await page.get_by_role("button",name="Talk to Coach",exact=True).first.click()
        panel=page.get_by_role("dialog")
        await panel.locator("#liveCoachText").fill(note_question)
        await panel.locator("#liveCoachSend").click()
        await expect(panel.locator("#liveCoachStatus")).to_contain_text("Type that request in Coach chat to open the private note on screen.")
        assert note_value not in await panel.inner_text() and not voice_calls
        await panel.get_by_role("button",name="Close",exact=True).click()
        assert await recorded_work()==exact_guided and not paid
        await page.get_by_role("button",name="End guidance",exact=True).click()
        await page.goto(BASE+"/#coach")
        await number_seed("duplicate")
        exact=await recorded_work()
        ambiguous=await ask_numbered(question,"more than once")
        assert "135 lb" not in ambiguous and "455 lb" not in ambiguous
        ambiguous_metric=await ask_numbered(weight_q,"more than once")
        assert "135 lb" not in ambiguous_metric and "455 lb" not in ambiguous_metric
        refused=await open_note(note_question,"more than once")
        assert note_value not in refused
        assert await recorded_work()==exact and not paid
        for mode,markers in (
            ("first",("Bench press, set 1","Prescribed reps: 6–8","No rest between these paired lifts")),
            ("second",("Dumbbell curl, set 1","Prescribed reps: 12","Prescribed rest after this set: 75 seconds","current rest timer is paused")),
            ("broken",("couldn’t verify the next set in this superset",)),
            ("phase",("A warm-up or cool-down timer needs your attention first",)),
        ):
            await ctx.set_offline(False)
            await page.evaluate("""async mode=>{
              const w=await RWDB.get('kv','active'), t=Date.now();
              const e=(uid,exId,name,reps,rest,logged)=>({uid,exId,name,kind:'strength',group:'pair-fixture',
                target:{sets:2,reps,rest},sets:[{id:uid+'1',t:'n',r:'24',u:'lb',done:logged,...(logged?{at:t-1500}:{})},
                  {id:uid+'2',t:'n',r:'29',u:'lb'}]});
              w.exercises=[e('bench-paired','barbell-bench-press','Bench press','6-8',25,mode==='second'),
                e('curl-paired','dumbbell-curl','Dumbbell curl',12,75,mode==='broken')];
              w.restEnd=0;w.restFor=mode==='second'?'Current manual timer':'';
              delete w.restSource;delete w.restPausedMs;delete w.phaseTimer;
              if(mode==='second')w.restPausedMs=27000;
              if(mode==='phase')w.phaseTimer={phase:'warmup',end:t+300000};
              await RWDB.put('kv','active',w);
            }""",mode)
            await page.reload()
            await expect(field).to_be_visible()
            await ctx.set_offline(True)
            exact=await recorded_work()
            answer=await ask_numbered(planned_q,*markers)
            assert all(fragment not in answer for fragment in ('24 reps','29 reps','27 seconds','25 seconds'))
            assert await recorded_work()==exact and not paid
        await number_seed("similar-only")
        exact=await recorded_work()
        missing=await ask_numbered(question,"couldn’t find that exact exercise")
        assert "165 lb" not in missing and "13 reps" not in missing
        assert await recorded_work()==exact and not paid
        assert "Private named set note must never leave" not in await page.evaluate("async()=>JSON.stringify(await RWDB.get('kv','chat'))")
        await ctx.set_offline(False)
        await page.evaluate("""async()=>{
          const active=await RWDB.get('kv','active'), t=Date.now();
          active.start=t-200000;
          const row=(id,at,hr,work,recovery,dist,done=true)=>({id,t:'n',at,hr,dist,done,interval:{work,recovery}});
          active.exercises.push({uid:'unique-spin-interval',exId:'spin-bike-intervals',name:'Spin bike — intervals',kind:'cardio',
            target:{sets:5,reps:'30 s hard',rest:60},distanceMode:'cumulative',distanceUnit:'mi',sets:[
              row('first',t-90000,'',30,60,'0.25 mi'),
              {...row('chosen-second',t-40000,'154',43,77,'0.67 mi'),feedback:{note:'Private interval reflection withheld',effort:'hard'}},
              row('newest-third',t-1500,'183',40,50,'0.91 mi'),
              row('draft-fourth',t,'200',60,99,'0.99 mi',false),
              {id:'unverified-clock',t:'n',done:true,at:t-140000,hr:'129',min:'3',dist:'0.10 mi'}]});
          await RWDB.put('kv','active',active);
        }""")
        await page.reload()
        await expect(field).to_be_visible()
        await ctx.set_offline(True)
        exact=await recorded_work()
        round_question='What did I log for round 2 of Spin bike — intervals?'
        answer=await ask_numbered(round_question,'Spin bike — intervals, round 2','120 sec recorded (43 sec work, 77 sec recovery)','154 BPM')
        assert not any(s in answer for s in ('Private interval reflection withheld','0.67 mi','0.91 mi','183 BPM','200 BPM'))
        distance_question='What distance did I log for round 2 of Spin bike?'
        distance=await ask_numbered(distance_question,'Spin bike — intervals, round 2','0.67 mi','running total, not distance for this round')
        assert not any(s in distance for s in ('Private interval reflection withheld','154 BPM','120 sec','0.91 mi'))
        saved_distance=await ask_numbered('Did you save my distance for round 2 of Spin bike?', 'Spin bike — intervals, round 2', '0.67 mi', 'running total, not distance for this round')
        assert '154 BPM' not in saved_distance and '0.91 mi' not in saved_distance
        incomplete_dist=await ask_numbered('What distance did I log for round 4 of Spin bike?','hasn’t been logged as a complete round yet')
        assert '0.99 mi' not in incomplete_dist and '200 BPM' not in incomplete_dist
        heart=await ask_numbered('What was my heart rate for interval 2 on Spin bike?','Spin bike — intervals, round 2','154 BPM')
        assert 'sec recorded' not in heart and '0.67 mi' not in heart
        await ask_numbered('What was my average heart rate for round 1 of Spin bike?','Average heart rate wasn’t recorded')
        pending=await ask_numbered('What did I log for round 4 of Spin bike?','hasn’t been logged as a complete round yet')
        assert not any(s in pending for s in ('200 BPM','0.99 mi','99 sec recovery'))
        unverified=await ask_numbered('What did I log for round 5 of Spin bike?','doesn’t have a saved interval clock')
        assert '180 sec' not in unverified and '0.10 mi' not in unverified
        await ask_numbered('What did I log for round 6 of Spin bike?','That numbered round isn’t in this workout')
        await ask_numbered('What did I log for round 2 of Spin bike plus?','couldn’t find that exact interval exercise')
        newest=await ask_numbered('What did I log for my last cardio round?',
            'Spin bike — intervals, round 3','90 sec recorded','183 BPM','0.91 mi','running total, not distance for this round')
        assert not any(s in newest for s in ('200 BPM','0.99 mi','154 BPM','Private interval reflection withheld'))
        last_hr=await ask_numbered('Did you save my heart rate for my last round?', 'Spin bike — intervals, round 3','183 BPM')
        assert '90 sec' not in last_hr and '0.91 mi' not in last_hr
        last_dist=await ask_numbered('What distance did I log for my last cardio round?', 'Spin bike — intervals, round 3','0.91 mi','running total')
        assert '183 BPM' not in last_dist and '90 sec' not in last_dist
        await page.goto(BASE+"/#train")
        await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
        await page.get_by_label("Speak workout cues",exact=True).uncheck()
        await page.get_by_role("button",name="Start guided workout",exact=True).click()
        await page.get_by_role("button",name="Type check-in",exact=True).click()
        await page.locator("#guideInput").fill("Did you save my heart rate for my last round?")
        await page.locator("#guideForm").get_by_role("button",name="Send",exact=True).click()
        await expect(page.locator("#guidedStatus")).to_contain_text("Recorded average heart rate: 183 BPM")
        await page.get_by_role("button",name="Type check-in",exact=True).click()
        await page.locator("#guideInput").fill("Did you save my distance for round 2 of Spin bike?")
        await page.locator("#guideForm").get_by_role("button",name="Send",exact=True).click()
        await expect(page.locator("#guidedStatus")).to_contain_text("0.67 mi")
        await expect(page.locator("#guidedStatus")).to_contain_text("running total, not distance for this round")
        await page.get_by_role("button",name="End guidance",exact=True).click()
        await page.goto(BASE+"/#coach")
        assert await recorded_work()==exact and not paid and not voice_calls
        await ctx.set_offline(False)
        await page.evaluate("""async()=>{
          const w=await RWDB.get('kv','active'), rows=w.exercises.find(e=>e.uid==='unique-spin-interval').sets;
          rows[1].at=rows[2].at;
          await RWDB.put('kv','active',w);
        }""")
        await page.reload()
        await expect(field).to_be_visible()
        await ctx.set_offline(True)
        ambiguous_round=await ask_numbered('What did I log for my last cardio round?', 'couldn’t verify the last completed cardio round')
        assert '183 BPM' not in ambiguous_round and '154 BPM' not in ambiguous_round
        await ctx.set_offline(False)
        await page.evaluate("workout=>RWDB.put('kv','active',workout)",exact[0])
        await page.reload()
        await expect(field).to_be_visible()
        await ctx.set_offline(True)
        assert await recorded_work()==exact and not paid
        assert 'Private interval reflection withheld' not in await page.evaluate("async()=>JSON.stringify(await RWDB.get('kv','chat'))")
        for mode,unit,stored,expected in (
            ("round","km","0.4","Distance for this round: 0.4 km."),
            ("unknown","km","0.9 km","Recorded distance reading: 0.9 km; measurement mode wasn’t saved."),
            ("round","km","1.3 mi","No distance with a verified unit was recorded"),
            ("round",None,"0.8","No distance with a verified unit was recorded"),
        ):
            await ctx.set_offline(False)
            await page.evaluate("""async([mode,unit,value])=>{
              const w=await RWDB.get('kv','active'),e=w.exercises.find(z=>z.uid==='unique-spin-interval');
              e.distanceMode=mode;
              if(unit)e.distanceUnit=unit;else delete e.distanceUnit;
              e.sets.find(z=>z.id==='chosen-second').dist=value;
              await RWDB.put('kv','active',w);
            }""",[mode,unit,stored])
            await page.reload()
            await expect(field).to_be_visible()
            await ctx.set_offline(True)
            exact_mode=await recorded_work()
            text=await ask_numbered('What was my recorded distance for interval 2 on Spin bike?',expected)
            assert not any(x in text for x in ('154 BPM','Private interval reflection withheld','1.3 mi','0.8 mi'))
            assert await recorded_work()==exact_mode and not paid
        await ctx.set_offline(False)
        await page.evaluate("workout=>RWDB.put('kv','active',workout)",exact[0])
        await page.reload()
        await expect(field).to_be_visible()
        await ctx.set_offline(True)
        await page.goto(BASE+'/#train')
        await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
        await page.get_by_label('Speak workout cues',exact=True).uncheck()
        await page.get_by_role('button',name='Start guided workout',exact=True).click()
        exact_guided=await recorded_work()
        await page.get_by_role('button',name='Type check-in',exact=True).click()
        await page.locator('#guideInput').fill(round_question)
        await page.locator('#guideForm').get_by_role('button',name='Send',exact=True).click()
        round_read=page.locator('#guidedStatus')
        await expect(round_read).to_contain_text('120 sec recorded (43 sec work, 77 sec recovery). Recorded average heart rate: 154 BPM.')
        await expect(round_read).not_to_contain_text('Private interval reflection withheld')
        await expect(round_read).not_to_contain_text('0.67 mi')
        await page.get_by_role('button',name='Type check-in',exact=True).click()
        await page.locator('#guideInput').fill(distance_question)
        await page.locator('#guideForm').get_by_role('button',name='Send',exact=True).click()
        for marker in ('Spin bike — intervals, round 2','0.67 mi','running total, not distance for this round'):
            await expect(round_read).to_contain_text(marker)
        for withheld in ('Private interval reflection withheld','154 BPM','120 sec','0.91 mi'):
            await expect(round_read).not_to_contain_text(withheld)
        assert await recorded_work()==exact_guided and not paid
        async def seed_pair(stage):
            await ctx.set_offline(False)
            await page.evaluate("""async stage=>{
              const now=Date.now(), original=await RWDB.get('kv','active');
              const item=(uid,exId,name,group)=>({uid,exId,name,kind:'strength',group,
                sets:[{id:uid+'1',t:'n',done:false},{id:uid+'2',t:'n',done:false}]});
              const a=item('exact-a','barbell-bench-press','Barbell bench press','A'),
                b=item('exact-b','barbell-row','Barbell row','A'),
                next=item('after-pair','push-up','Push-up','');
              const workout={id:'paired-read-workout',name:'Paired workout',start:now-10000,
                exercises:[a,b,next],prePost:original.prePost,restEnd:0};
              Object.assign(a.sets[0],{done:true,at:now-7000,r:'8',w:'135',u:'lb'});
              if(stage==='pause'||stage==='stale-rest'){
                const at=now-4000;
                Object.assign(b.sets[0],{done:true,at,r:'8',w:'95',u:'lb'});
                workout.restPausedMs=40000;workout.restSource={exercise:b.uid,set:b.sets[0].id,at};
                if(stage==='stale-rest')Object.assign(a.sets[1],{done:true,at:now-2000,r:'8',w:'135',u:'lb'});
              }
              if(stage==='ambiguous')Object.assign(a.sets[1],{done:true,at:now-3000,r:'8',w:'135',u:'lb'});
              await RWDB.put('kv','active',workout);
            }""",stage)
            await page.goto(BASE+"/#coach")
            await page.reload()
            await expect(field).to_be_visible()
            await ctx.set_offline(True)
            return await recorded_work()
        snap=await seed_pair("open")
        await ask_numbered("Where am I in my workout?","Next: Barbell row, set 1.")
        await ask_numbered("What exercise comes after this exercise?",
                           "After Barbell row, the next saved movement is Barbell bench press.")
        assert await recorded_work()==snap and not paid
        snap=await seed_pair("pause")
        await ask_numbered("Where am I in my workout?","Next: Barbell bench press, set 2.",
                           "Your rest timer is paused with 40 seconds left.")
        await ask_numbered("What exercise comes after this exercise?",
                           "After Barbell row, the next saved movement is Barbell bench press.")
        assert await recorded_work()==snap and not paid
        snap=await seed_pair("stale-rest")
        await ask_numbered("What exercise comes after this exercise?",
                           "couldn’t verify the next movement in this superset")
        assert await recorded_work()==snap and not paid
        snap=await seed_pair("ambiguous")
        paused=await ask_numbered("Where am I in my workout?","couldn’t verify the next set in this superset")
        assert "no unfinished set" not in paused.lower()
        await ask_numbered("What exercise comes after this exercise?",
                           "couldn’t verify the next movement in this superset")
        assert await recorded_work()==snap and not paid
        await ctx.set_offline(False)
        await page.evaluate("""async()=>{
          const w=await RWDB.get('kv','active'),start=Date.now()-60000;
          w.id='partial-cardio-readback';w.start=start;w.name='Bike fixture';
          w.exercises=[{uid:'reading-bike',exId:'spin-bike-steady',name:'Spin bike',kind:'cardio',
            sets:[{id:'reading-1',t:'n',done:false,hr:'154'},
              {id:'ignored-reading',t:'n',done:false,hr:'190',excludeFromWorkout:true}]}];
          await RWDB.put('kv','active',w);
        }""")
        await page.reload()
        await expect(field).to_be_visible()
        await ctx.set_offline(True)
        partial_before=await recorded_work()
        read=await ask_numbered("How am I doing so far?","No completed working sets or cardio rows yet",
          "You entered cardio readings on 1 row that isn’t marked complete yet")
        assert "154" not in read and "190" not in read
        assert await recorded_work()==partial_before and not paid
        await ctx.set_offline(False)
        await page.goto(BASE+"/#settings/all")
        await page.get_by_label("Allow AI features to send the needed data to OpenAI").check()
        await page.goto(BASE+"/#coach")
        await ask("How can I improve my bench technique without a spotter?", "Fixture general answer.")
        assert len(paid)==1 and paid[0]["task"]=="coach"
        await short_cardio_readback(browser,"history-round-verified")
        await short_cardio_readback(browser,"history-round-partial")
        await browser.close()
    print("PASS Chromium: two typed Coach reads work offline, preserve history; confirmed rest commands stay local, and general chat stays on its existing route.")

if __name__=="__main__":
    asyncio.run(main())
