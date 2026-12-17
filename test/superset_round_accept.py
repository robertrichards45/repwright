"""Train adds a reviewed two-exercise round without changing the current rows or rest."""
import asyncio, os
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
                  if(coords[0]==='kv'&&coords[1]==='active'&&failures>0){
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

async def main():
    async with async_playwright() as a:
        b=await a.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        for mode in ("save","finished","paused","stale","cancel","invalid","depart","read-failed","ack-lost","unverified"):
            await scenario(b,mode)
        await b.close()
if __name__=="__main__": asyncio.run(main())
