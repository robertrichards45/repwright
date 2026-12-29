"""Train adds a reviewed two-exercise round without changing the current rows or rest."""
import asyncio, io, os, wave
from playwright.async_api import async_playwright, expect

BASE = os.environ.get("REPWRIGHT_TEST_URL","http://127.0.0.1:3187").rstrip("/")
async def scenario(browser, mode):
    c = await browser.new_context(viewport={"width":390,"height":844},is_mobile=True,has_touch=True,service_workers="block")
    rejected=[]
    async def route(r):
        url=r.request.url
        if r.request.method!="GET" or not url.startswith(BASE+"/"):
            rejected.append(url)
            return await r.abort()
        if url==BASE+"/api/health":
            return await r.fulfill(json={"ok":True,"ai":False,"passcode":False})
        await r.continue_()
    await c.route("**/*",route)
    await c.add_init_script("""window.pairEvents=[];window.RW_NATIVE={platform:'ios',guidedCoach:true};
      window.ReactNativeWebView={postMessage:raw=>pairEvents.push(JSON.parse(raw))};""")
    p=await c.new_page()
    failures=[];p.on("pageerror",lambda e:failures.append(str(e)))
    await p.goto(BASE+"/#train");await p.wait_for_function("()=>window.__brLaunch?.isReady()&&!!window.__rw?.state.S")
    await p.evaluate("""async mode=>{
      const now=Date.now(), S=window.__rw.state.S;
      Object.assign(S.settings,{sound:false,notify:false,vibrate:false,guideAutoStart:false,coachWakeEnabled:false,aiConsent:false});
      const row=(id,w,at)=>({id,t:'n',w,u:'lb',r:at?'8':'',done:!!at,...(at?{at}:{})});
      const lift=(uid,exId,name,w,at)=>({uid,exId,name,kind:'strength',group:'A',target:{sets:2,reps:'8',rest:90},
        sets:[row(uid+'1',w,at),row(uid+'2',w)]});
      await RWDB.put('kv','state',S);
      const exercises=[lift('A','barbell-bench-press','Barbell bench press','95',now-20000),
        lift('B','barbell-bent-over-row','Barbell bent-over row','55',now-10000)];
      if(mode==='invalid')exercises[1].sets.pop();
      if(mode==='finished')for(let i=0;i<2;i++)Object.assign(exercises[i].sets[1],{done:true,r:'8',at:now-6000+i*1000});
      const last=exercises[1].sets[mode==='finished'?1:0];
      await RWDB.put('kv','active',{id:'workout',name:'Fixture',start:now-180000,swaps:[],restEnd:mode==='paused'?0:now+90000,...(mode==='paused'?{restPausedMs:90000}:{}),
        restFor:'Barbell bent-over row',restSource:{exercise:'B',set:last.id,at:last.at},exercises});
    }""", mode)
    await p.reload();await expect(p.locator("#timer")).to_be_visible()
    read=lambda:p.evaluate("()=>Promise.all([RWDB.get('kv','active'),RWDB.all('sessions')])")
    await p.evaluate("""()=>{const original=RWDB.compareAndPutActive; window.roundWrites=0;
      RWDB.compareAndPutActive=(...args)=>{roundWrites++;return original(...args);};
      pairEvents.length=0;}""")
    before=await read()
    await p.locator("#ex-B [data-act=addSet]").click()
    review=p.get_by_role("dialog",name="Add a superset round?")
    if mode=="invalid":
        await expect(p.locator(".toast")).to_contain_text("No sets were added.")
        await expect(review).to_have_count(0)
        assert await read()==before and await p.evaluate("()=>roundWrites===0")
        assert not rejected and not failures,(rejected,failures)
        await c.close()
        print("PASS reviewed paired round: invalid pair makes no write")
        return
    await expect(review).to_contain_text("Barbell bench press")
    await expect(review).to_contain_text("Barbell bent-over row")
    assert await read()==before and await p.evaluate("()=>roundWrites===0")
    approve=review.get_by_role("button",name="Add one round",exact=True)
    if mode=="cancel":
        await review.get_by_role("button",name="Cancel",exact=True).click()
        await expect(review).to_have_count(0)
        assert await read()==before and await p.evaluate("()=>roundWrites===0")
    elif mode=="depart":
        await p.evaluate("""()=>{const original=RWDB.compareAndPutActive;
          RWDB.compareAndPutActive=(...args)=>new Promise((resolve,reject)=>{
            window.releaseRound=()=>original(...args).then(resolve,reject);
          });}""")
        await approve.click()
        await p.wait_for_function("()=>typeof releaseRound==='function'")
        await p.evaluate("()=>location.hash='history'")
        await p.wait_for_function("()=>location.hash==='#history'")
        await expect(p.get_by_role("heading",name="History",exact=True)).to_be_visible()
        await p.evaluate("()=>releaseRound()")
        await expect(review).to_have_count(0)
        assert await read()==before
        await expect(p.locator(".toast")).to_have_count(0)
    elif mode=="stale":
        await p.evaluate("""async()=>{const w=await RWDB.get('kv','active');w.exercises[0].sets[1].w='105';await RWDB.put('kv','active',w);}""")
        changed=await read()
        await approve.click()
        await expect(p.locator(".toast")).to_contain_text("No sets were added.")
        assert await read()==changed and [len(e["sets"]) for e in changed[0]["exercises"]]==[2,2]
    else:
        if mode in ("read-failed","ack-lost","unverified"):
            await p.evaluate("""mode=>{
              const original=RWDB.compareAndPutActive;
              RWDB.compareAndPutActive=async(...args)=>{
                const committed=await original(...args);
                if(!committed)return committed;
                if(mode==='ack-lost')throw Error('fixture: write acknowledgement lost');
                const get=RWDB.get;
                let failures=mode==='unverified'?2:1;
                RWDB.get=(...coords)=>{
                  // Only the round's own read-back fails. A background reader (workout sync, rest timer) that
                  // happens to read in between must not use up the injected failures (CI flake 2026-12-22).
                  if(coords[0]==='kv'&&coords[1]==='active'&&failures>0&&/readBack/.test(new Error().stack||'')){
                    if(--failures===0)RWDB.get=get;
                    return Promise.reject(Error('fixture: read failed after write'));
                  }
                  return get(...coords);
                };
                return committed;
              };
            }""",mode)
        await approve.evaluate("el=>el.click()")
        assert await read()==before and await p.evaluate("()=>roundWrites===0")
        await approve.click()
        if mode=="unverified":
            await expect(p.locator(".toast")).to_contain_text("I couldn’t verify the save.")
            await p.wait_for_function("()=>window.__rw.state.ACTIVE.exercises.every(e=>e.sets.length===3)")
        else:
            await expect(p.locator(".toast")).to_contain_text("Added one superset round.")
        after=await read()
        assert await p.evaluate("()=>roundWrites===1")
        assert [len(e["sets"]) for e in after[0]["exercises"]]==[3,3]
        assert after[1]==before[1]
        for i,(prev,new) in enumerate(zip(before[0]["exercises"],after[0]["exercises"])):
            assert prev["sets"]==new["sets"][:2]
            assert new["target"]=={**prev["target"],"sets":3}
            assert new["sets"][2]["done"] is False and new["sets"][2]["w"]=="" and new["sets"][2]["u"]=="lb"
            assert new["sets"][2]["id"] not in {"A1","A2","B1","B2"}
        assert after[0]["exercises"][0]["sets"][2]["id"]!=after[0]["exercises"][1]["sets"][2]["id"]
        assert {k:v for k,v in after[0].items() if k!="exercises"}=={k:v for k,v in before[0].items() if k!="exercises"}
        expected = after[0]["exercises"][0]["sets"][2]["id"] if mode=="finished" else "A2"
        assert await p.evaluate("""async expected=>{const w=await RWDB.get('kv','active'), n=RWGuided.resolvePairedGuidedSet(w.exercises,0);
           return w.exercises[n.ei].sets[n.si].id===expected;}""", expected)
        await expect(p.locator("#timer")).to_be_visible()
    assert not await p.evaluate("()=>pairEvents.some(m=>['restStart','restCancel','guidedListen'].includes(m.type))")
    assert not rejected and not failures,(rejected,failures)
    await c.close()
    print(f"PASS reviewed paired round: {mode}")

async def spoken(browser, mode):
    c=await browser.new_context(viewport={"width":390,"height":844},is_mobile=True,has_touch=True,service_workers="block")
    rejected=[]
    async def loopback(r):
        url=r.request.url
        if r.request.method!="GET" or not url.startswith(BASE+"/"):
            rejected.append(url)
            return await r.abort()
        if url.endswith("/api/health"):
            return await r.fulfill(json={"ok":True,"ai":False,"passcode":False})
        await r.continue_()
    await c.route("**/*",loopback)
    await c.add_init_script("""window.voiceRounds=[];window.roundBridge=[];
      window.RW_NATIVE={platform:'ios',guidedCoach:true};
      window.ReactNativeWebView={postMessage:raw=>roundBridge.push(JSON.parse(raw))};
      window.SpeechSynthesisUtterance=class{constructor(text){this.text=text}};
      Object.defineProperty(window,'speechSynthesis',{value:{speaking:false,pending:false,
        getVoices(){return [{name:'Fixture device',localService:true,lang:'en-US'}]},cancel(){},
        speak(u){voiceRounds.push(u.text);queueMicrotask(()=>u.onend?.())}}});
    """)
    page=await c.new_page()
    errors=[]
    page.on("pageerror",lambda e:errors.append(str(e)))
    await page.clock.install()
    await page.goto(BASE+"/#train")
    await page.wait_for_function("()=>window.__brLaunch?.isReady()&&!!window.__rw?.state.S")
    await page.evaluate("""mode=>{
      const s=__rw.state.S, now=Date.now();
      Object.assign(s.settings,{sound:false,notify:false,vibrate:false,guideAutoStart:false,coachWakeEnabled:false,aiConsent:false,
        guideSpoken:true,guideConfirmationMic:true,deviceRoutineReadback:true,deviceVoiceFallback:true,guideEffort:false});
      s.voiceEngine=mode==='unselected'?'coral':'device';
      const rows=(uid,load,at)=>[{id:uid+'1',t:'n',done:true,w:load,r:'8',u:'lb',at},{id:uid+'2',t:'n',done:false,w:load,u:'lb',r:''}];
      const lift=(uid,exId,name,load,at)=>({uid,exId,name,kind:'strength',role:'main',group:'g',target:{sets:2,reps:'8',rest:70},sets:rows(uid,load,at)});
      return Promise.all([RWDB.put('kv','state',s),RWDB.put('kv','active',{id:'round-voice',name:'Paired strength',start:now-180000,swaps:[],
        restEnd:now+(mode==='near'?12000:95000),restFor:'Barbell bent-over row',restSource:{exercise:'B',set:'B1',at:now-10000},exercises:[
          lift('A','barbell-bench-press','Barbell bench press','95',now-20000),
          lift('B','barbell-bent-over-row','Barbell bent-over row','55',now-10000)
        ]})]);
    }""",mode)
    await page.reload()
    await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
    await page.get_by_label("Speak workout cues",exact=True).check()
    await page.get_by_label("Listen briefly after Coach asks for confirmation",exact=True).check()
    await page.get_by_label("Ask how each completed exercise felt",exact=True).uncheck()
    await page.get_by_role("button",name="Start guided workout",exact=True).click()
    if mode=="music":
        buffer=io.BytesIO()
        with wave.open(buffer,"wb") as wav:
            wav.setparams((1,2,8000,0,"NONE","not compressed"))
            wav.writeframes(bytes(2*8000*30))
        await page.get_by_role("button",name="Workout music",exact=True).click()
        music=page.get_by_role("dialog",name="Workout music",exact=True)
        await music.locator("#rwAudioFile").set_input_files({"name":"Fixture music.wav","mimeType":"audio/wav","buffer":buffer.getvalue()})
        await music.get_by_role("button",name="Play",exact=True).click()
        await expect(music.get_by_role("status")).to_have_text("Playing: Fixture music.wav")
        await music.get_by_role("button",name="Done",exact=True).click()
    await page.evaluate("()=>{voiceRounds.length=0;roundBridge.length=0;}")
    stored=lambda:page.evaluate("()=>Promise.all([RWDB.get('kv','active'),RWDB.all('sessions')])")
    captured=lambda:page.evaluate("()=>roundBridge.filter(m=>m.type==='guidedListen').map(m=>m.id)")
    async def checkin():
        count=len(await captured())
        await page.evaluate("()=>dispatchEvent(new Event('rw-guided-wake'))")
        await page.wait_for_function("n=>roundBridge.filter(m=>m.type==='guidedListen').length===n",arg=count+1)
        return (await captured())[-1]
    async def say(id,words,notice=""):
        await page.evaluate("([id,text,notice])=>dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text,notice}}))",[id,words,notice])
    status=page.locator("#guidedStatus")
    before=await stored()
    first=await checkin()
    await say(first,"Add one superset round")
    if mode in ("near","unselected","music"):
        await expect(status).to_contain_text("Use Add round in Train")
        assert await stored()==before and await page.evaluate("()=>voiceRounds.length===0")
        if mode=="music":
            await page.get_by_role("button",name="Workout music",exact=True).click()
            music=page.get_by_role("dialog",name="Workout music",exact=True)
            await expect(music.get_by_role("status")).to_have_text("Playing: Fixture music.wav")
            await music.get_by_role("button",name="Done",exact=True).click()
    else:
        await expect(status).to_contain_text("Use another Workout Coach Check-in")
        assert await stored()==before and len(await captured())==1
        assert await page.locator('[data-act="guideConfirm"]').count()==0
        preview=await page.evaluate("()=>voiceRounds")
        assert len(preview)==1 and "Barbell bench press and Barbell bent-over row" in preview[0],preview
        if mode=="optout":
            await page.evaluate("""async()=>{const s=await RWDB.get('kv','state');
              s.settings.guideConfirmationMic=false;await RWDB.put('kv','state',s);}""")
        if mode=="away":
            await page.evaluate("()=>location.hash='today'")
            await expect(page).to_have_url(BASE+"/#today")
            await page.evaluate("()=>location.hash='train'")
            await expect(page).to_have_url(BASE+"/#train")
        await page.clock.run_for(250)
        second=await checkin()
        await say(first,"confirm this superset round")
        assert await stored()==before
        if mode=="interrupt":
            await say(second,"confirm this superset round","Voice check-in was interrupted. Try again or type it.")
            await expect(status).to_contain_text("interrupted")
        elif mode in ("generic","cancel","echo","away"):
            await say(second,{"generic":"yes","cancel":"cancel this superset round","echo":preview[0],"away":"confirm this superset round"}[mode])
            await expect(status).to_contain_text("That sounded like my own voice" if mode=="echo" else "No sets were added")
        else:
            await say(second,"confirm this superset round")
            if mode=="optout":
                await expect(status).to_contain_text("No sets were added")
            else:
                await expect(status).to_contain_text("Added one superset round.")
                after=await stored()
                assert [len(e["sets"]) for e in after[0]["exercises"]]==[3,3]
                assert after[0]["restEnd"]==before[0]["restEnd"] and after[0]["restSource"]==before[0]["restSource"]
                assert [e["sets"][:2] for e in after[0]["exercises"]]==[e["sets"] for e in before[0]["exercises"]]
                assert after[1]==before[1]
                await say(second,"confirm this superset round")
                assert await stored()==after
                await page.wait_for_function("()=>voiceRounds.includes('Added one superset round.')")
        if mode!="save":
            assert await stored()==before
        assert len(await captured())==2
    assert not rejected and not errors,(rejected,errors)
    assert not await page.evaluate("()=>roundBridge.some(m=>['restStart','restCancel'].includes(m.type))")
    await c.close()
    print(f"PASS spoken paired round: {mode}")

async def main():
    async with async_playwright() as a:
        b=await a.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        for mode in ("save","finished","paused","stale","cancel","invalid","depart","read-failed","ack-lost","unverified"):
            await scenario(b,mode)
        for mode in ("save","generic","cancel","echo","away","optout","interrupt","near","unselected","music"):
            await spoken(b,mode)
        await b.close()
if __name__=="__main__": asyncio.run(main())
