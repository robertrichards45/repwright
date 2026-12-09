"""Chromium acceptance for preloaded recurring Coach audio (RW-VOICE.17). Voice requests are stubbed; synthetic data."""
import asyncio, json, os
from collections import Counter
from playwright.async_api import async_playwright, expect
BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
CHROMIUM = os.environ.get("REPWRIGHT_CHROMIUM")
SET_Q = "How did that set feel? Too easy, about right, too hard, or say skip."

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=CHROMIUM)
        ctx = await browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
        texts = []; lookups = []
        async def route(r):
            url = r.request.url
            if not url.startswith(BASE + "/"): return await r.abort()
            if url.endswith("/api/health"):
                return await r.fulfill(json={"ok":True,"ai":True,"passcode":True,"model":"fixture","provider":"openai","reports":False,"guidedCueLookup":True})
            if url.endswith("/api/guided-voice"):
                body=json.loads(r.request.post_data)
                if body.get("cacheOnly"):
                    lookups.append(body["text"])
                    if body["text"]!=SET_Q: return await r.fulfill(status=404,json={"error":"No cached cue."})
                else: texts.append(body["text"])
                return await r.fulfill(status=200, body=b"ID3fixture", headers={"content-type":"audio/mpeg"})
            await r.continue_()
        await ctx.route("**/*", route)
        page = await ctx.new_page(); page.set_default_timeout(8000)
        errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
        await page.goto(BASE)
        await page.evaluate("""async () => { const S = window.__rw.state.S;
          Object.assign(S.settings, {aiPass:'fixture', aiConsent:true, aiConsentProvider:'openai', guideSpoken:true, guideEffort:true, readinessCheckIn:false});
          await window.RWDB.put('kv','state',S); }""")
        await page.reload(); await page.wait_for_timeout(500)
        await page.get_by_role("button", name="Start blank workout", exact=True).click()
        await page.get_by_role("button", name="Add exercise", exact=True).click()
        await page.locator("#pickSafe").uncheck()
        await page.locator("#pickQ").fill("Barbell bench press")
        await page.locator('#pickList [data-pick="barbell-bench-press"]').first.click()
        await page.wait_for_timeout(300)
        if not await page.evaluate("() => !!document.querySelector('#guidedStatus')"):
            await page.get_by_role("button", name="Guided Coach", exact=True).click()
            if await page.locator("#guideSpoken").count(): await page.locator("#guideSpoken").check()
            if await page.locator("#guideStart").count(): await page.locator("#guideStart").click()
        await page.wait_for_timeout(6000)   # preload starts a few seconds after the first cue
        lines = await page.evaluate("() => RWGuided.recurringCues")
        counts = Counter(lookups + texts)
        missing = [l for l in lines if counts[l] != 1]
        assert not missing, (missing, texts)

        asked = []
        # Completing two sets asks "How did that set feel?" twice; its audio comes from memory, not a new request.
        for si in (0, 1):
            await page.locator(f'input[data-ei="0"][data-si="{si}"][data-in="w"]').fill("135")
            await page.locator(f'input[data-ei="0"][data-si="{si}"][data-in="r"]').fill("8")
            await page.locator(f'[data-act=doneSet][data-ei="0"][data-si="{si}"]').click()
            await page.wait_for_timeout(1200)
            asked.append(await page.evaluate("() => document.querySelector('#guidedStatus')?.textContent || window.__rwGuideStatus || ''"))
            skip = page.get_by_role("button", name="Skip", exact=True)
            if await skip.count(): await skip.first.click()
        status = await page.evaluate("() => document.querySelector('#guidedStatus')?.textContent || ''")
        assert Counter(texts)[SET_Q] == 0, (Counter(texts)[SET_Q], status)
        assert asked == [SET_Q, SET_Q], asked   # the question was really asked after each set
        # Personal lines (exercise names, loads) are never part of the preload list.
        assert not any("Barbell" in l or "135" in l for l in lines)
        assert not errors, errors
        await ctx.close()
        await quiet_live_handoff(browser)
        await browser.close()
    print("PASS Chromium 390px: generic Coach prefetch uses cache-only requests; cold clips add no generation and warm cues replay locally")

async def quiet_live_handoff(browser):
    # No native speech bridge: use normal browser controls, stubbed WebRTC
    # microphone, and Audio playback that records only the chosen clip bytes.
    ctx=await browser.new_context(viewport={"width":390,"height":844},is_mobile=True,
                                  has_touch=True,service_workers="block")
    await ctx.add_init_script("""window.voiceClips=[]; window.phoneWords=[];
      window.micCalls=0;window.micStops=0;
      const track=new EventTarget();
      Object.assign(track,{enabled:true,readyState:'live',stop(){window.micStops++;this.readyState='ended'}});
      Object.defineProperty(navigator.mediaDevices,'getUserMedia',{value:async()=>{
        window.micCalls++;
        return {getTracks:()=>[track],getAudioTracks:()=>[track]};
      }});
      window.RTCPeerConnection=class{
        constructor(){window.handoffPeer=this;}
        addTrack(){} createDataChannel(){return this.channel={send(){},close(){}};}
        async createOffer(){return {sdp:'mock offer'}}
        async setLocalDescription(offer){this.localDescription=offer;}
        async setRemoteDescription(){this.channel.onopen();}
        close(){}
      };
      const clips=new Map(), create=URL.createObjectURL.bind(URL);
      URL.createObjectURL=blob=>{const url=create(blob);clips.set(url,blob);return url;};
      HTMLMediaElement.prototype.play=async function(){
        const blob=clips.get(this.src);
        if(blob)voiceClips.push(await blob.text());
      };
      Object.defineProperty(window,'speechSynthesis',{value:{getVoices:()=>[{name:'Device fixture',lang:'en-US',localService:true}],
        cancel(){},speak(u){phoneWords.push(u.text);u.onend?.();}}});
    """)
    requested=[]; unexpected=[]; handshakes=[]
    async def route(r):
        url=r.request.url.split("?")[0]
        if not url.startswith(BASE+"/"):
            return await r.abort()
        if url.endswith("/api/health"):
            return await r.fulfill(json={"ok":True,"ai":True,"passcode":True,"provider":"openai","guidedCueLookup":True})
        if url.endswith("/api/guided-voice"):
            body=r.request.post_data_json
            requested.append(body)
            if body.get("cacheOnly") is not True:
                unexpected.append(body)
                return await r.abort()
            if body["text"]=="Set logged." and body["voice"]=="coral" and body["style"]=="calm":
                return await r.fulfill(body=b"ID3-selected-coral-ack",headers={"content-type":"audio/mpeg"})
            return await r.fulfill(status=404,json={"error":"Fixture cache miss"})
        if url.endswith("/api/live-coach"):
            handshakes.append(r.request.post_data_json if r.request.headers.get("content-type")=="application/json" else r.request.post_data)
            return await r.fulfill(body="mock-answer")
        if r.request.method=="POST":
            unexpected.append(url)
            return await r.abort()
        await r.continue_()
    await ctx.route("**/*",route)
    page=await ctx.new_page()
    page.set_default_timeout(8000)
    errors=[]
    page.on("pageerror",lambda error:errors.append(str(error)))
    await page.clock.install()
    await page.goto(BASE)
    await page.get_by_role("button",name="Start blank workout",exact=True).wait_for()
    await page.evaluate("""async()=>{
      const s=window.__rw.state.S,now=Date.now();
      s.voiceStyle='calm';s.voiceEngine='coral';
      Object.assign(s.settings,{aiPass:'fixture',aiConsent:true,aiConsentProvider:'openai',liveVoiceConsent:false,
        guideSpoken:true,guideEffort:false,guideAutoStart:false,guidedWarmupOffer:false,
        deviceRoutineReadback:false,deviceVoiceFallback:true,restDefault:30});
      await RWDB.put('kv','state',s);
      await RWDB.put('kv','active',{id:'local-handoff',name:'Selected voice handoff',start:now-10000,
        restEnd:now+25000,restFor:'Barbell bench press',swaps:[],
        exercises:[{uid:'bench',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',
          target:{sets:2,reps:'8',rest:30},sets:[{id:'first',t:'n',done:true,at:now-9000,r:'8',w:'130',u:'lb'},
            {id:'next',t:'n',r:'',w:'',u:'lb'}]}]});
    }""")
    await page.goto(BASE+"/#train")
    await page.reload()
    await page.get_by_role("button",name="Guided Coach",exact=True).click()
    await page.locator("#guideSpoken").check()
    await page.locator("#guideEffort").uncheck()
    await page.locator("#guideStart").click()
    await page.clock.fast_forward(4100)
    await page.wait_for_function("()=>window.__rw.restEnd()>Date.now()")
    await page.wait_for_function("()=>window.RW_NATIVE?.guidedCoach!==true")
    await page.wait_for_function("()=>!!document.querySelector('#guidedStatus')")
    # Last allowed lookup means the selected cue's cache insertion completed
    # well before the handoff. A missing cache fill cannot pass playback.
    tail=await page.evaluate("()=>RWGuided.recurringCues.at(-1)")
    for _ in range(100):
        if any(call["text"]==tail for call in requested):
            break
        await asyncio.sleep(.05)
    assert any(call["text"]==tail for call in requested),requested
    assert len([call for call in requested if call["text"]=="Set logged." and call["voice"]=="coral"])==1,requested

    await page.get_by_role("button",name="Talk to Coach",exact=True).first.click()
    panel=page.get_by_role("dialog")
    await panel.get_by_role("button",name="Start live voice",exact=True).click()
    await expect(panel.locator("#liveCoachStatus")).to_contain_text("Connected")
    assert len(handshakes)==1 and await page.evaluate("micCalls")==1
    # Rest ends under the Live owner. No new audio or mic belongs to
    # Guided until the person explicitly gives it a command.
    await page.clock.fast_forward(26000)
    await page.wait_for_function("()=>window.__rw.restEnd()<=Date.now()")
    await page.evaluate("()=>{handoffPeer.connectionState='failed';handoffPeer.onconnectionstatechange()}")
    await expect(panel.locator("#liveCoachStatus")).to_contain_text("voice connection dropped")
    assert await page.evaluate("micStops")==1
    await ctx.set_offline(True)
    await panel.get_by_role("button",name="Close",exact=True).click()
    await expect(panel).to_have_count(0)
    status=page.locator("#guidedStatus")
    await expect(status).to_contain_text("Next up, Barbell bench press")
    assert await page.evaluate("()=>[voiceClips,phoneWords,micCalls]")==[[],[],1]
    lookups_before=len(requested)
    await page.get_by_role("button",name="Type check-in",exact=True).click()
    checkin=page.get_by_role("dialog",name="Coach check-in")
    await checkin.get_by_role("textbox",name="Command or question").fill("I did seven at 135 pounds")
    await checkin.get_by_role("button",name="Send",exact=True).click()
    confirm=page.locator('[data-act="guideConfirm"]')
    await expect(confirm).to_be_visible()
    before=await page.evaluate("()=>RWDB.get('kv','active')")
    assert not before["exercises"][0]["sets"][1].get("done")
    assert await page.evaluate("()=>[voiceClips,phoneWords,micCalls]")==[[],[],1]
    await confirm.click()
    await expect(status).to_contain_text("Take 30 seconds")
    await page.wait_for_function("()=>voiceClips.length===1")
    after=await page.evaluate("()=>RWDB.get('kv','active')")
    row=after["exercises"][0]["sets"][1]
    assert (row["r"],row["w"],row["done"])==("7","135",True)
    assert after["exercises"][0]["sets"][0]==before["exercises"][0]["sets"][0]
    assert await page.evaluate("()=>[voiceClips,phoneWords,micCalls]")==[["ID3-selected-coral-ack"],[],1]
    assert len(requested)==lookups_before and len(handshakes)==1 and not unexpected and not errors,(requested,unexpected,errors)
    await ctx.close()
    print("PASS Chromium web: Live disconnect hands Guided back quietly; explicit offline set replays the selected cached voice only")

asyncio.run(main())
