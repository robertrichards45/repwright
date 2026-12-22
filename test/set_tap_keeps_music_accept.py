"""Owner report 2026-12-22: "At the end of every set it's still pausing the music, even if Coach is on or off."
The set checkmark woke the page's audio engine on every tap, and in the iPhone app that took audio focus from
Spotify or Apple Music playing in their own apps (music BeyondRep didn't start, so it wasn't protected). In the
iPhone app no tap wakes the engine any more; the rest alarm starts it itself, after its music checks.

Simulated here as the iPhone app (RW_NATIVE.platform ios + the native bridge) with music playing in another app,
on a build that answers the music check and on an older one that doesn't."""
import asyncio, os
from playwright.async_api import async_playwright, expect

BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
INIT = """window.audioClaims=[];window.sent=[];
window.AudioContext=window.webkitAudioContext=class{constructor(){audioClaims.push('create');this.state='suspended';this.currentTime=0;this.destination={};}
  resume(){audioClaims.push('resume');this.state='running';return Promise.resolve();}
  close(){this.state='closed';return Promise.resolve();}
  createOscillator(){audioClaims.push('tone');return {frequency:{},connect(){},disconnect(){},start(){},stop(){}};}
  createGain(){return {gain:{setValueAtTime(){},exponentialRampToValueAtTime(){}},connect(){},disconnect(){}};}};
const RealAudio=window.Audio;window.Audio=function(...a){audioClaims.push('media');return new RealAudio(...a);};
window.RW_NATIVE={platform:'ios',guidedCoach:true,appleMusic:true};
window.ReactNativeWebView={postMessage:raw=>{const m=JSON.parse(raw);sent.push(m);
  if(m.type==='audioProbe'&&window.probeAnswers)setTimeout(()=>window.dispatchEvent(new CustomEvent('rw-audio-probe',{detail:{id:m.id,other:true}})),10);}};"""
SEED = """async(coach)=>{const now=Date.now();const s=await RWDB.get('kv','state')||window.__rw.state.S;
 Object.assign(s,{imported:true,welcomeDismissed:true});
 Object.assign(s.settings,{guideAutoStart:false,units:'lb',sound:true,vibrate:true,coachWakeEnabled:false,guideSpoken:coach,guideQuiet:!coach});
 await RWDB.put('kv','state',s);
 const set=(id,w)=>({id,t:'n',w,u:'lb',r:'8',rpe:'',min:'',dist:'',done:false});
 await RWDB.put('kv','active',{id:'w1',name:'Upper',start:now-600e3,swaps:[],exercises:[
  {uid:'b',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',target:{sets:3,reps:'8',rest:60},sets:[set('b1','185'),set('b2','185'),set('b3','185')]}]});}"""

async def run(browser, probe_answers, coach):
    ctx = await browser.new_context(viewport={"width":390,"height":844}, service_workers="block")
    await ctx.route("**/*", lambda r: r.continue_() if r.request.url.startswith(BASE + "/") else r.abort())
    await ctx.add_init_script(INIT + f"window.probeAnswers={'true' if probe_answers else 'false'};")
    page = await ctx.new_page(); errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
    await page.goto(BASE + "/#train"); await page.wait_for_function("()=>!!window.__rw?.state.S")
    await page.evaluate(SEED, coach); await page.reload(); await page.wait_for_function("()=>!!window.__rw?.state.ACTIVE")
    await page.wait_for_timeout(800)
    await page.evaluate("()=>{audioClaims.length=0}")
    for si in (0, 1):
        await page.locator(f'[data-act="doneSet"][data-ei="0"][data-si="{si}"]').click()
        await page.wait_for_function(f"async()=>(await RWDB.get('kv','active')).exercises[0].sets[{si}].done", timeout=4000)
        await page.wait_for_timeout(400)
    claims = await page.evaluate("()=>audioClaims.slice()")
    label = f"{'Coach on' if coach else 'Coach off'}, {'current' if probe_answers else 'older'} iPhone build"
    assert claims == [], f"{label}: checking off a set must not touch audio while other music plays: {claims}"
    assert await page.evaluate("async()=>(await RWDB.get('kv','active')).restEnd>Date.now()"), "the rest timer still starts"
    if probe_answers:
        # With the music check answering, the rest alarm leaves the music alone too: no tone over it.
        await page.evaluate("async()=>{const a=await RWDB.get('kv','active');a.restEnd=Date.now()+1200;await RWDB.put('kv','active',a);}")
        await page.reload(); await page.wait_for_function("()=>!!window.__rw?.state.ACTIVE"); await page.wait_for_timeout(900)
        await page.evaluate("()=>{audioClaims.length=0}")
        await expect(page.locator("#restCompletion")).to_contain_text("Rest is over", timeout=8000)
        await page.wait_for_timeout(600)
        claims = await page.evaluate("()=>audioClaims.slice()")
        assert "resume" not in claims and "media" not in claims, f"{label}: the rest alarm took audio focus over other music: {claims}"
    assert not errors, errors
    await ctx.close()
    print(f"  ok {label}: set checkmarks leave other apps' music playing")

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        for probe in (True, False):
            for coach in (False, True):
                await run(browser, probe, coach)
        await browser.close()
    print("PASS Chromium: in the iPhone app, checking off sets never pauses music playing in another app (Coach on or off)")

asyncio.run(main())
