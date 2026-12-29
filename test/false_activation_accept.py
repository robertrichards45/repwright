"""Chromium acceptance: false activations (RW-08.03) and everyday phrasings (RW-06.01/.03, RW-09.03) in the
Guided Coach. A stray wake word or filler sends no AI request and changes nothing; a real question does reach
the AI (control); "did 8 at 135" proposes the set, and the spoken acknowledgment comes only after the save;
"undo that" removes it; "be quiet" pauses coaching. Synthetic data; AI is mocked and every request recorded."""
import asyncio, os, json
from playwright.async_api import async_playwright, expect
BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
CHROMIUM = os.environ.get("REPWRIGHT_CHROMIUM")
CONSENT = """async () => { const st = (await RWDB.get('kv','state')) || JSON.parse(JSON.stringify(window.__rw.state.S));
  st.settings.aiConsent = true; st.settings.aiConsentProvider = 'openai'; st.settings.aiPass = 'pw'; await RWDB.put('kv','state', st); }"""

async def scoped_confirmation_does_not_overhear(browser, mode):
    ctx=await browser.new_context(viewport={"width":390,"height":844},is_mobile=True,service_workers="block")
    unexpected=[]
    async def local_only(route):
        req=route.request
        if not req.url.startswith(BASE+"/") or req.method!="GET":
            unexpected.append((req.method,req.url))
            return await route.abort()
        if req.url.endswith("/api/health"):
            return await route.fulfill(json={"ok":True,"ai":False,"passcode":False})
        return await route.continue_()
    await ctx.route("**/*",local_only)
    await ctx.add_init_script("""window.scopedCoachBridge=[];window.scopedCoachSpeech=[];
      window.RW_NATIVE={guidedCoach:true,platform:'ios'};
      window.ReactNativeWebView={postMessage:raw=>scopedCoachBridge.push(JSON.parse(raw))};
      window.SpeechSynthesisUtterance=class{constructor(text){this.text=text}};
      Object.defineProperty(window,'speechSynthesis',{value:{
        getVoices(){return [{name:'Fixture installed',lang:'en-US',localService:true}]},
        cancel(){},speak(u){scopedCoachSpeech.push(u.text);queueMicrotask(()=>window.forceInaudible?u.onerror?.():u.onend?.());}
      }});""")
    page=await ctx.new_page()
    errors=[]
    page.on("pageerror",lambda e:errors.append(str(e)))
    await page.clock.install()
    await page.goto(BASE+"/#train")
    await page.wait_for_function("()=>!!window.__rw?.state.S")
    await page.evaluate("""async mode=>{
      const s=window.__rw.state.S,now=Date.now();s.voiceEngine='coral';
      Object.assign(s.settings,{aiConsent:false,guideEffort:false,guideSpoken:true,
        guideQuiet:false,guideAutoStart:false,guidedWarmupOffer:false,coachMicMuted:false,
        guideConfirmationMic:mode!=='mic-opt-out',deviceRoutineReadback:mode!=='private-voice-off',
        deviceVoiceFallback:mode!=='private-voice-off'});
      await RWDB.put('kv','state',s);
      await RWDB.put('kv','active',{id:'handsfree-negative',start:now-3000,name:'Exact local check-in',swaps:[],
        exercises:[{uid:'press',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',
          target:{sets:1,reps:'8',rest:30},sets:[{id:'first',t:'n',done:false,w:'',r:'',u:'lb'}]}]});
    }""",mode)
    await page.reload()
    await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
    await page.locator("#guideSpoken").check()
    await page.locator("#guideStart").click()
    status=page.locator("#guidedStatus")
    await expect(status).to_be_visible()
    if mode=="resume-and-save":
        await page.reload()
        await expect(page.get_by_role("button",name="Resume Guided Coach",exact=True)).to_be_visible()
        assert not await page.evaluate("()=>scopedCoachBridge.some(m=>m.type==='guidedListen')||scopedCoachSpeech.length")
    await page.evaluate("mode=>{window.forceInaudible=mode==='audio-failed';scopedCoachBridge.length=0;scopedCoachSpeech.length=0;}",mode)
    before=await page.evaluate("()=>RWDB.get('kv','active')")
    messages=lambda:page.evaluate("()=>scopedCoachBridge.filter(m=>m.type==='guidedListen').map(m=>m.id)")
    async def received(id,text):
        await page.evaluate("([id,text])=>dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text}}))",[id,text])

    # This is the native Shortcut entry point under test, not acoustic wake-word proof.
    await page.evaluate("()=>dispatchEvent(new Event('rw-guided-wake'))")
    await page.wait_for_function("()=>scopedCoachBridge.filter(m=>m.type==='guidedListen').length===1")
    first=(await messages())[0]
    await received(first,"First set done: 7 reps at 135 pounds, then rest for 45 seconds")
    confirm=page.locator('[data-act="guideConfirm"]')
    await expect(confirm).to_be_visible()
    assert await page.evaluate("()=>RWDB.get('kv','active')")==before

    if mode in ("mic-opt-out","private-voice-off","audio-failed"):
        await page.clock.run_for(1200)
        assert await messages()==[first], "No audible, opted-in review may open another listener"
        await received(first,"confirm this set and rest")
        await confirm.evaluate("button=>button.click()")
        assert await page.evaluate("()=>RWDB.get('kv','active')")==before, "Synthetic confirmation must not authorize a set or timer"
        assert not await page.evaluate("()=>window.__rw.restEnd()")
        if mode=="private-voice-off":
            assert not await page.evaluate("()=>scopedCoachSpeech.length")
    else:
        await page.wait_for_function("()=>scopedCoachBridge.filter(m=>m.type==='guidedListen').length===2")
        followup=(await messages())[-1]
        assert followup!=first
        if mode=="resume-and-save":
            await received(followup,"confirm this set and rest")
            await page.wait_for_function("async()=> (await RWDB.get('kv','active'))?.exercises[0].sets[0].done===true")
            after=await page.evaluate("()=>RWDB.get('kv','active')")
            row=after["exercises"][0]["sets"][0]
            assert (row["id"],row["r"],row["w"],row["u"])==("first","7","135","lb")
            assert after["id"]==before["id"] and after["start"]==before["start"]
            assert after["exercises"][0]["target"]==before["exercises"][0]["target"]
            assert after["restEnd"]==row["at"]+45000
            assert after["restSource"]=={"exercise":"press","set":"first","at":row["at"]}
            await page.wait_for_function("()=>scopedCoachBridge.filter(m=>m.type==='restStart').length===1")
            assert await messages()==[first,followup]
            await page.reload()
            await expect(page.locator("#timer")).to_be_visible()
            assert await page.evaluate("()=>RWDB.get('kv','active')")==after
            assert not await page.evaluate("()=>scopedCoachBridge.some(m=>m.type==='guidedListen'||m.type==='restStart')")
            assert not unexpected and not errors,(unexpected,errors)
            await ctx.close()
            return
        if mode=="queued-mute":
            await page.evaluate("""()=>{
              const write=RWDB.compareAndPutActive;
              window.scopedWriteReached=false;window.scopedWriteFinished=false;
              RWDB.compareAndPutActive=async(...args)=>{
                await new Promise(resolve=>{window.releaseScopedWrite=resolve;scopedWriteReached=true;});
                try{return await write(...args);}
                finally{scopedWriteFinished=true;}
              };
            }""")
            await received(followup,"confirm this set and rest")
            await page.wait_for_function("()=>scopedWriteReached")
            await page.get_by_role("button",name="Mute microphone",exact=True).click()
            await page.evaluate("()=>releaseScopedWrite()")
            await page.wait_for_function("()=>scopedWriteFinished")
        else:
            if mode=="muted":
                await page.get_by_role("button",name="Mute microphone",exact=True).click()
            else:
                await page.evaluate("()=>location.hash='#today'")
                await expect(page).to_have_url(BASE+"/#today")
            await received(followup,"confirm this set and rest")
        await page.clock.run_for(700)
        assert await messages()==[first,followup], "Cancelled voice work must not restart the microphone"
        assert await page.evaluate("()=>RWDB.get('kv','active')")==before
        assert not await page.evaluate("()=>window.__rw.restEnd()")
    assert not await page.evaluate("()=>scopedCoachBridge.some(m=>m.type==='restStart')")
    assert not unexpected and not errors,(unexpected,errors)
    await ctx.close()


async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=CHROMIUM)
        for mode in ("mic-opt-out","private-voice-off","audio-failed","muted","left-train","queued-mute","resume-and-save"):
            await scoped_confirmation_does_not_overhear(browser,mode)
        ctx = await browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
        await ctx.add_init_script("""window.__listen = []; window.RW_NATIVE = {guidedCoach:true};
          window.ReactNativeWebView = {postMessage(m) { window.__listen.push(JSON.parse(m)); }};""")
        ai = []
        async def handle(route):
            u = route.request.url
            if u.endswith("/api/ai"):
                ai.append(json.loads(route.request.post_data or "{}"))
                return await route.fulfill(status=200, content_type="application/json", body='{"text":"Rest about two minutes."}')
            if u.endswith("/api/health"):
                return await route.fulfill(status=200, content_type="application/json", body='{"ok":true,"ai":true,"provider":"openai","passcode":true}')
            return await route.continue_() if u.startswith(BASE + "/") else await route.abort()
        await ctx.route("**/*", handle)
        page = await ctx.new_page(); page.set_default_timeout(8000)
        errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
        await page.goto(BASE); await page.wait_for_timeout(300)
        await page.evaluate(CONSENT); await page.reload(); await page.wait_for_timeout(500)
        await page.get_by_role("button", name="Start blank workout", exact=True).click()
        await page.get_by_role("button", name="Add exercise", exact=True).click()
        await page.locator("#pickSafe").uncheck(); await page.locator("#pickQ").fill("Barbell bench press")
        await page.locator('#pickList [data-pick="barbell-bench-press"]').first.click(); await page.wait_for_timeout(300)
        await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
        if await page.locator("#guideStart").count(): await page.locator("#guideStart").click()
        if await page.locator("#liveCoachText").count() == 0:
            await page.get_by_role("button", name="Talk to Coach").first.click()
        panel = page.locator("#sheet")
        async def say(words, wait=400):
            await page.locator("#liveCoachText").fill(words)
            await page.locator("#liveCoachSend").click()
            await page.wait_for_timeout(wait)
        active = lambda: page.evaluate("async () => JSON.stringify((await RWDB.get('kv','active')).exercises)")

        voice_calls = lambda: page.evaluate("() => performance.getEntriesByType('resource').filter(e => /\\/api\\/(voice|guided-voice)/.test(e.name)).length")
        before_text, before_active, before_voice = await panel.inner_text(), await active(), await voice_calls()
        for noise in ["um", "hey coach", "Hey coach.", "hmm", "coach"]:
            await say(noise)
        assert ai == [], f"false activation reached the AI: {ai}"
        assert "didn’t catch a question" in await panel.inner_text()
        assert await voice_calls() == before_voice, "filler triggered a cloud voice request"
        assert await active() == before_active, "false activation changed the workout"
        for phrase in ["Training questions", "Confirm or cancel"]:
            assert (await panel.inner_text()).count(phrase) == before_text.count(phrase), f"false activation produced a reply: {phrase}"

        # Control: a real question does reach the AI, so the empty list above means something.
        await say("how long should I rest between bench sets", 900)
        assert len(ai) == 1, ai
        # A bare "no" with nothing waiting for confirmation is a reply to the coach, so it reaches the AI.
        await say("no", 900)
        assert len(ai) == 2, ai

        # "did 8 at 135" proposes the set; nothing is saved until confirmed; the acknowledgment follows the save.
        await say("did 8 at 135")
        assert "Confirm or cancel" in await panel.inner_text()
        s0 = lambda: page.evaluate("async () => (await RWDB.get('kv','active')).exercises[0].sets[0]")
        assert not (await s0()).get("done"), "set saved before confirmation"
        await say("yeah", 600)   # natural follow-up, no button (RW-06.02)
        z = await s0()
        assert z.get("done") and z.get("w") == "135" and z.get("r") == "8", z
        # "undo that" asks first, then removes the logged set.
        await say("undo that", 500)
        assert "Unmark your last logged set" in await panel.inner_text(); assert (await s0()).get("done"), "undo applied before confirm"
        await say("confirm", 500)
        assert not (await s0()).get("done"), ("undo that did not undo the set", (await panel.inner_text())[-500:], await s0())
        after_undo = await active()
        # "be quiet" pauses coaching.
        await say("be quiet")
        assert await page.evaluate("async () => (await RWDB.get('kv','state')).settings.guideQuiet") is True
        # RW-09.03 silence: the wake opens one listen; an empty result says so, sends nothing, changes nothing.
        async def heard(text):
            lid = await page.evaluate("() => { window.dispatchEvent(new Event('rw-guided-wake')); const l = window.__listen.filter(m => m.type === 'guidedListen').at(-1); return l && l.id; }")
            assert lid, "wake did not open the listener"
            await page.evaluate("([id, text]) => window.dispatchEvent(new CustomEvent('rw-guided-result', {detail:{id, text}}))", [lid, text])
            await page.wait_for_timeout(400)
        await page.keyboard.press("Escape"); await page.wait_for_timeout(300)   # wake listening is off while the Coach panel is open
        assert await page.locator("#liveCoachText").count() == 0
        await heard("")
        guided = lambda: page.evaluate("() => document.querySelector('#guidedStatus')?.textContent || ''")
        assert "didn’t hear anything" in await guided(), await guided()
        await heard("um")
        assert len(ai) == 2 and await active() == after_undo
        # RW-08.01 self-echo: the coach's own recent line coming back through the mic is dropped, while a real
        # reply that shares some words still works; the same result twice within two seconds is dropped too.
        own = await guided()   # the coach's latest line, as the mic would hear it
        assert len(own.split()) >= 3, own
        await heard(own)
        assert "my own voice" in await guided(), await guided()
        assert len(ai) == 2 and await active() == after_undo
        await heard("did 8 at 135")
        assert "Confirm or cancel" in await guided(), await guided()
        await heard("did 8 at 135")
        assert "my own voice" in await guided(), "a duplicate result within two seconds was not dropped"
        await heard("cancel")
        assert (await page.evaluate("async () => (await RWDB.get('kv','active')).exercises[0].sets[0].done")) in (False, None)

        # Spoken "stop listening" mutes the mic, and a later wake opens nothing.
        await heard("stop listening")
        assert await page.evaluate("async () => (await RWDB.get('kv','state')).settings.coachMicMuted") is True
        n = await page.evaluate("() => window.__listen.filter(m => m.type === 'guidedListen').length")
        await page.evaluate("() => window.dispatchEvent(new Event('rw-guided-wake'))"); await page.wait_for_timeout(200)
        assert await page.evaluate("() => window.__listen.filter(m => m.type === 'guidedListen').length") == n, "wake reopened a muted mic"
        assert len(ai) == 2, f"commands made AI calls: {len(ai)}"
        assert not errors, errors
        await browser.close()
    print("PASS Chromium: 'um', 'hey coach', 'hmm' and 'coach' send no AI request and change nothing; a real question and a bare 'no' with nothing pending reach the AI; 'yeah' confirms a pending set; 'did 8 at 135' proposes and saves only after confirm; 'undo that' removes it; 'be quiet' pauses coaching; silence says it heard nothing and sends nothing; the coach's own line coming back is dropped while a real 'did 8 at 135' still works, and a duplicate result within 2 s is dropped; spoken 'stop listening' mutes and a later wake opens no mic; no command made an AI call")

asyncio.run(main())
