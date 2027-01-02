"""Owner request 2026-12-22: "I want Coach to say the rest time is over every time ... still get a notification ...
and then I want the music to resume after he's done talking."

Simulated iPhone app. With spoken reminders enabled, every rest asks the app for Coach's spoken line (restStart voice:true); the app answers
whether it will play it (rw-rest-voice). When it will, the end of rest plays no chime, no phone speech and no
media player on top (those stopped or doubled up on the music), still vibrates and says "Coach told you". When the
app can't (older build, voice off), the earlier chime behaviour stays. The setting turns the voice off."""
import asyncio, os
from playwright.async_api import async_playwright, expect

BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
INIT = """window.claims=[];window.sent=[];window.spoken=[];
window.AudioContext=window.webkitAudioContext=class{constructor(){claims.push('create');this.state='suspended';this.currentTime=0;this.destination={};}
  resume(){claims.push('resume');this.state='running';return Promise.resolve();}close(){return Promise.resolve();}
  createOscillator(){claims.push('tone');return {frequency:{},connect(){},disconnect(){},start(){},stop(){}};}
  createGain(){return {gain:{setValueAtTime(){},exponentialRampToValueAtTime(){}},connect(){},disconnect(){}};}};
const RealAudio=window.Audio;window.Audio=function(...a){claims.push('media');return new RealAudio(...a);};
window.SpeechSynthesisUtterance=class{constructor(t){this.text=t}};
Object.defineProperty(window,'speechSynthesis',{value:{getVoices:()=>[],cancel(){},speak(u){spoken.push(u.text);}}});
window.RW_NATIVE={platform:'ios',guidedCoach:true};
window.ReactNativeWebView={postMessage:raw=>{const m=JSON.parse(raw);sent.push(m);
  if(m.type==='restStart'&&window.appVoices!==undefined)setTimeout(()=>dispatchEvent(new CustomEvent('rw-rest-voice',
    {detail:{at:Date.now()+m.seconds*1000,voice:window.appVoices&&m.voice===true}})),30);}};"""
SEED = """async(restVoice)=>{const now=Date.now();const s=await RWDB.get('kv','state')||window.__rw.state.S;
 Object.assign(s,{imported:true,welcomeDismissed:true});
 Object.assign(s.settings,{guideAutoStart:false,units:'lb',sound:true,vibrate:true,restVoice,coachWakeEnabled:false});
 if(restVoice===null)delete s.settings.restVoice;
 await RWDB.put('kv','state',s);
 const set=id=>({id,t:'n',w:'185',u:'lb',r:'8',rpe:'',min:'',dist:'',done:false});
 await RWDB.put('kv','active',{id:'w1',name:'Upper',start:now-600e3,swaps:[],exercises:[
  {uid:'b',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',target:{sets:3,reps:'8',rest:5},sets:[set('b1'),set('b2'),set('b3')]}]});}"""

async def run(browser, app_voices, rest_voice=True, gym=False):
    ctx = await browser.new_context(viewport={"width":390,"height":844}, service_workers="block")
    await ctx.route("**/*", lambda r: r.continue_() if r.request.url.startswith(BASE + "/") else r.abort())
    await ctx.add_init_script(INIT + ("" if app_voices is None else f"window.appVoices={'true' if app_voices else 'false'};"))
    page = await ctx.new_page(); errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
    await page.goto(BASE + "/#train"); await page.wait_for_function("()=>!!window.__rw?.state.S")
    seed = SEED.replace("imported:true", "voiceEngine:'verse',voiceStyle:'gymBro',imported:true") if gym else SEED
    await page.evaluate(seed, rest_voice); await page.reload(); await page.wait_for_function("()=>!!window.__rw?.state.ACTIVE")
    await page.wait_for_timeout(700)
    await page.evaluate("()=>{claims.length=0;sent.length=0;spoken.length=0;}")
    await page.locator('[data-act="doneSet"][data-ei="0"][data-si="0"]').click()
    await page.wait_for_function("()=>sent.some(m=>m.type==='restStart')", timeout=4000)
    start = await page.evaluate("()=>sent.find(m=>m.type==='restStart')")
    assert start["voice"] is (rest_voice is True and not gym), start
    await expect(page.locator("#restCompletion")).to_contain_text("Rest is over", timeout=12000)
    await page.wait_for_timeout(1500)
    claims = await page.evaluate("()=>claims.slice()"); spoken = await page.evaluate("()=>spoken.slice()")
    text = (await page.locator("#restCompletion").text_content() or "").lower()
    haptic = await page.evaluate("()=>sent.some(m=>m.type==='haptic')")
    if gym:
        assert not spoken and not start.get("foregroundVoice") and claims, (start, spoken, claims)
        label = "Gym Bro keeps the timer signal without requesting iPhone speech"
    elif app_voices and rest_voice:
        assert claims == [] and spoken == [], f"nothing plays on top of Coach's voice: {claims} {spoken}"
        assert "coach told you" in text, text
        assert haptic, "still vibrates"
        label = "app plays Coach's voice: no chime or second voice, still vibrates"
    else:
        assert "coach told you" not in text, text
        assert claims, "without Coach's voice the rest still ends with the chime"
        label = ("older iPhone build" if app_voices is None else "voice turned off" if not rest_voice else "voice couldn't be made") + ": the chime stays"
    assert not errors, errors
    await ctx.close()
    print("  ok", label)

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        await run(browser, True)
        await run(browser, False)
        await run(browser, None)
        await run(browser, True, rest_voice=False)
        await run(browser, True, rest_voice=None)
        await run(browser, True, gym=True)
        await browser.close()
    print("PASS Chromium: spoken rest reminders are opt-in in the iPhone app, with nothing playing over it")

asyncio.run(main())
