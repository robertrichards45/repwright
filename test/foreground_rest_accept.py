"""Exercise actual IndexedDB and native bridge under audio errors, offline and a reload."""
import asyncio, os
from playwright.async_api import async_playwright, expect
BASE=os.environ.get("REPWRIGHT_TEST_URL","http://127.0.0.1:3187").rstrip("/")
SEED = """async(restVoice)=>{const now=Date.now();const s=await RWDB.get('kv','state')||window.__rw.state.S;
 Object.assign(s,{imported:true,welcomeDismissed:true});
 Object.assign(s.settings,{guideAutoStart:false,units:'lb',sound:true,vibrate:true,restVoice,coachWakeEnabled:false});
 await RWDB.put('kv','state',s);
 const set=id=>({id,t:'n',w:'185',u:'lb',r:'8',rpe:'',min:'',dist:'',done:false});
 await RWDB.put('kv','active',{id:'w1',name:'Upper',start:now-600e3,swaps:[],exercises:[
  {uid:'b',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',target:{sets:3,reps:'8',rest:5},sets:[set('b1'),set('b2'),set('b3')]}]});}"""

INIT = """window.sent=[];
window.RW_NATIVE={platform:'ios',guidedCoach:true,foregroundRest:true,audioOwner:true};
window.ReactNativeWebView={postMessage(raw){
 const m=JSON.parse(raw);sent.push(m);
 if(m.type==='restStart')setTimeout(()=>dispatchEvent(new CustomEvent('rw-rest-voice',{detail:{at:0,voice:false}})),0);
 if(m.type==='audioSpeak')setTimeout(()=>dispatchEvent(new CustomEvent('rw-native-audio',{detail:{id:m.id,ok:window.voiceOK===true}})),100);
}};"""

async def main():
    async with async_playwright() as pw:
        browser=await pw.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx=await browser.new_context(viewport={"width":390,"height":844}, service_workers="block")
        await ctx.route("**/*",lambda route:route.continue_() if route.request.url.startswith(BASE+"/") else route.abort())
        await ctx.add_init_script(INIT)
        page=await ctx.new_page()
        errors=[]
        page.on("pageerror",lambda e:errors.append(str(e)))
        await page.goto(BASE+"/#train")
        await page.wait_for_function("()=>!!window.__rw?.state.S")
        await page.evaluate(SEED,True)
        await page.evaluate("""async()=>{const s=await RWDB.get('kv','state');s.settings.guideQuiet=false;await RWDB.put('kv','state',s)}""")
        await page.reload()
        await page.wait_for_function("()=>!!window.__rw?.state.ACTIVE")
        await ctx.set_offline(True)
        for i in range(2):
            await page.evaluate("ok=>{window.sent=[];window.voiceOK=ok}",i==1)
            await page.locator(f'[data-act="doneSet"][data-ei="0"][data-si="{i}"]').click()
            await page.wait_for_function("()=>sent.some(m=>m.type==='restStart')",timeout=4000)
            assert await page.evaluate("()=>sent.find(m=>m.type==='restStart').foregroundVoice")
            saved=await page.evaluate("()=>RWDB.get('kv','active')")
            assert len([z for z in saved["exercises"][0]["sets"] if z["done"]])==i+1
            await expect(page.locator("#restCompletion")).to_contain_text("Coach told you" if i else "couldn’t play", timeout=9000)
            msgs=await page.evaluate("()=>sent.filter(m=>['audioSpeak','audioTone','appleMusic','audioClip'].includes(m.type))")
            assert len(msgs)==1 and msgs[0]['type']=='audioSpeak' and msgs[0]["duck"], msgs
            assert "185 pounds" in msgs[0]["text"] and "8 reps" in msgs[0]["text"], msgs
        await ctx.set_offline(False)
        await page.reload()
        await page.wait_for_function("()=>!!window.__rw?.state.ACTIVE")
        rows=await page.evaluate("async()=>(await RWDB.get('kv','active')).exercises[0].sets")
        assert [(z["id"],z["w"],z["r"]) for z in rows if z["done"]]==[("b1","185","8"),("b2","185","8")]
        assert not errors,errors
        await browser.close()
        print("PASS two offline sets, rejected and successful speech, no music command or beep, exact rows after reload")

if __name__=="__main__":
    asyncio.run(main())
