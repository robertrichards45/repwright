"""Finish remains durable when the originating Train screen can no longer show its recap."""
import asyncio
import os
from playwright.async_api import async_playwright, expect

async def _finish_tap(pg, button):
    """Tap Finish; if the early-finish confirmation (#942) opens, confirm it. Otherwise behaves as before."""
    await button.click()
    confirm = pg.locator('#sheet [data-act="finishW"][data-confirmed="1"]')
    try: await confirm.wait_for(state="visible", timeout=1200)
    except Exception: return
    await confirm.click()


BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")


async def check(browser, mode):
    context = await browser.new_context(viewport={"width":390,"height":844}, service_workers="block")
    try:
        blocked=[]
        async def offline(route):
            req=route.request
            if req.method!="GET" or not req.url.startswith(BASE+"/"):
                blocked.append(req.url)
                return await route.abort()
            if req.url.endswith("/api/health"):
                return await route.fulfill(json={"ok":True,"ai":False,"passcode":False})
            return await route.continue_()
        await context.route("**/*",offline)
        await context.add_init_script("""window.recordSpeech=[];
          window.SpeechSynthesisUtterance=class{constructor(text){this.text=text;}};
          speechSynthesis.speak=cue=>recordSpeech.push(cue.text);
          speechSynthesis.getVoices=()=>[{name:'Installed',lang:'en-US',default:true,localService:true}];""")
        page=await context.new_page()
        errors=[]
        page.on("pageerror", lambda err: errors.append(str(err)))
        await page.goto(BASE+"/#train")
        await page.wait_for_function("()=>window.__brLaunch?.isReady() && !!window.__rw?.state.S")
        await page.evaluate("""async()=>{
          const start=Date.now()-600000, s=__rw.state.S;
          s.voiceEngine='alloy';s.imported=true;s.welcomeDismissed=true;
          Object.assign(s.settings,{guideAutoStart:false,aiConsent:false,guideQuiet:false,announceRecords:true,
            deviceVoiceFallback:true,deviceRoutineReadback:true,automaticWorkoutReviews:false});
          const lift=(id,w,at)=>({uid:'lift',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',
            target:{sets:1,reps:'8',rest:0},sets:[{id,t:'n',done:true,at,w,r:'8',u:'lb'}]});
          const old=start-86400000;
          await RWDB.put('kv','state',s);
          await RWDB.put('sessions','prior',{id:'prior',name:'Prior workout',start:old,end:old+600000,source:'repwright',setCount:1,
            volumeLb:800,prs:[],exercises:[lift('prior-set','100',old+5000)]});
          await RWDB.put('kv','active',{id:'finish-visit',name:'Finish visit fixture',start,swaps:[],
            exercises:[lift('completed-set','135',start+3000)]});
        }""")
        await page.reload()
        await page.evaluate("""()=>{
          const commit=RWDB.commitFinishedWorkout;
          RWDB.commitFinishedWorkout=async(...args)=>{
            await new Promise(resolve=>{window.releaseFinish=resolve;});
            return commit(...args);
          };
        }""")
        await _finish_tap(page, page.locator('[data-act="finishW"]').first)
        await page.wait_for_function("()=>typeof window.releaseFinish==='function'")
        await page.evaluate("""()=>{recordSpeech.length=0;}""")
        async def move(path):
            await page.evaluate("""path=>new Promise(resolve=>{
              window.addEventListener('hashchange',()=>resolve(),{once:true});location.hash=path;
            })""",path)
            await expect(page).to_have_url(BASE+"/"+path)
        if mode in ("away","return"):
            await move("#settings")
            if mode=="return":
                await move("#train")
        if mode=="pagehide":
            await page.evaluate("()=>window.dispatchEvent(new Event('pagehide'))")
        await page.evaluate("()=>releaseFinish()")
        await page.wait_for_function("()=>!window.__rw.state.ACTIVE")
        recap=page.get_by_role("heading",name="Workout complete",exact=True)
        await expect(recap).to_have_count(1 if mode=="same" else 0)
        assert await page.evaluate("()=>recordSpeech")==(["New record on Barbell bench press."] if mode=="same" else [])
        durable=await page.evaluate("""async()=>({active:await RWDB.get('kv','active')??null,
          entries:(await RWDB.all('sessions')).map(([key,s])=>[key,s.setCount,s.exercises[0].sets[0].w])})""")
        assert durable["active"] is None
        assert sorted(durable["entries"])==[["finish-visit",1,"135"],["prior",1,"100"]]
        if mode=="same":
            await page.get_by_role("button",name="Done",exact=True).click()
        await move("#history")
        await page.get_by_role("link",name="Finish visit fixture").click()
        await expect(page.get_by_text("Heaviest yet",exact=False).first).to_be_visible()
        assert not blocked and not errors, (blocked,errors)
        print("PASS workout finish visit:",mode)
    finally:
        await context.close()


async def main():
    async with async_playwright() as p:
        browser=await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        for mode in ("same","away","return","pagehide"):
            await check(browser,mode)
        await browser.close()


if __name__=="__main__":
    asyncio.run(main())
