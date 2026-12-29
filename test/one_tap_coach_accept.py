"""Voice never asks for microphone access without permission; returning users get one tap."""
import asyncio, os
from playwright.async_api import async_playwright, expect

BASE=os.environ.get("REPWRIGHT_TEST_URL","http://127.0.0.1:3187").rstrip("/")

async def main():
    async with async_playwright() as p:
        b=await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx=await b.new_context(viewport={"width":390,"height":844},is_mobile=True,has_touch=True)
        network=[]
        async def route(r):
            if not r.request.url.startswith(BASE+"/"): return await r.abort()
            if r.request.url.endswith("/api/health"):
                return await r.fulfill(json={"ok":True,"ai":True,"passcode":False,"provider":"openai"})
            if r.request.method=="POST": network.append(r.request.url);return await r.abort()
            await r.continue_()
        await ctx.route("**/*",route)
        await ctx.add_init_script("""window.fixtureMicCalls=0;
          Object.defineProperty(navigator.mediaDevices,'getUserMedia',{configurable:true,
          value:async()=>{window.fixtureMicCalls++;throw new DOMException('Synthetic denial','NotAllowedError');}});
        """)
        page=await ctx.new_page()
        errors=[]
        page.on("pageerror",lambda e:errors.append(str(e)))
        await page.goto(BASE+"/#settings/all")
        enable=page.get_by_label("Allow AI features to send the needed data to OpenAI")
        await expect(enable).to_be_visible()
        await page.goto(BASE+"/#today")
        await page.get_by_role("button",name="Talk to Coach",exact=True).click()
        status=page.locator("#liveCoachStatus")
        await expect(status).to_contain_text("Live voice is off.")
        await expect(page.get_by_role("button",name="Start live voice")).to_be_disabled()
        assert await page.evaluate("fixtureMicCalls")==0
        await page.get_by_role("button",name="Use text").click()
        await expect(page.locator("#coachIn")).to_be_visible()
        await expect(page.get_by_text("Live voice uses your mic while connected",exact=True)).to_be_visible()
        await expect(page.get_by_text("Mic on only while you talk",exact=True)).to_have_count(0)
        await page.goto(BASE+"/#settings/all")
        await enable.check()
        await expect(enable).to_be_checked()
        await page.goto(BASE+"/#today")
        await page.get_by_role("button",name="Talk to Coach",exact=True).click()
        await expect(page.get_by_role("button",name="Start live voice")).to_be_enabled()
        assert await page.evaluate("fixtureMicCalls")==0
        await page.get_by_role("button",name="Start live voice").click()
        await expect(status).to_contain_text("Microphone access was blocked")
        assert await page.evaluate("fixtureMicCalls")==1
        await page.get_by_role("button",name="Close",exact=True).click()
        await page.wait_for_function("async()=> (await RWDB.get('kv','state'))?.settings?.liveVoiceConsent===true")
        await page.reload()
        await page.goto(BASE+"/#settings/all")
        await expect(enable).to_be_checked()
        await page.goto(BASE+"/#today")
        await page.get_by_role("button",name="Talk to Coach",exact=True).click()
        await expect(status).to_contain_text("Microphone access was blocked")
        assert await page.evaluate("fixtureMicCalls")==1
        await page.get_by_role("button",name="Close",exact=True).click()
        await page.goto(BASE+"/#settings/all")
        await enable.uncheck()
        await expect(enable).not_to_be_checked()
        await page.goto(BASE+"/#today")
        await page.get_by_role("button",name="Talk to Coach",exact=True).click()
        await expect(status).to_contain_text("Live voice is off.")
        assert await page.evaluate("fixtureMicCalls")==1
        await page.wait_for_function("async()=> (await RWDB.get('kv','state'))?.settings?.liveVoiceConsent===false")
        assert not network, network
        assert not errors, errors
        # A separate synthetic session proves one tap reaches the conversation handshake.
        allowed=await b.new_context(viewport={"width":390,"height":844})
        handshake=[]; typed_context=[]
        async def mock(r):
            if not r.request.url.startswith(BASE+"/"): return await r.abort()
            if r.request.url.endswith("/api/health"):
                return await r.fulfill(json={"ok":True,"ai":True,"passcode":False,"provider":"openai"})
            if r.request.url.endswith("/api/live-coach"):
                handshake.append(r.request.post_data_json.get("context",""))
                return await r.fulfill(status=200,body="fixture-answer")
            if r.request.url.endswith("/api/ai"):
                typed_context.append(r.request.post_data_json.get("system",""))
                return await r.fulfill(json={"text":"Fixture comparison."})
            return await r.continue_()
        await allowed.route("**/*",mock)
        await allowed.add_init_script("""window.trackStopped=false;
          const track={enabled:true,stop(){window.trackStopped=true;}};
          Object.defineProperty(navigator.mediaDevices,'getUserMedia',{value:async()=>({
            getTracks:()=>[track], getAudioTracks:()=>[track]})});
          window.RTCPeerConnection=class{
            createDataChannel(){return window.fixtureVoiceEvents=this.events={send(){},close(){}};}
            addTrack(){}
            createOffer(){return {sdp:'fixture-offer'};}
            setLocalDescription(offer){this.localDescription=offer;}
            setRemoteDescription(){this.events.onopen();}
            close(){}
          };
        """)
        caller=await allowed.new_page()
        caller.on("pageerror",lambda e:errors.append(str(e)))
        await caller.goto(BASE+"/#settings/all")
        caller_enable=caller.get_by_label("Allow AI features to send the needed data to OpenAI")
        await expect(caller_enable).to_be_visible()
        await caller.evaluate("""async()=>{const s=window.__rw.state.S;
          Object.assign(s.settings,{aiConsent:true,aiConsentProvider:'openai',liveVoiceConsent:true});
          await RWDB.put('kv','state',s);
          await RWDB.put('kv','active',{id:'privacy-active',name:'Training now',start:Date.now()-20000,swaps:[],
            workoutNote:'PRIVATE_ACTIVE_WORKOUT_NOTE',exercises:[{uid:'current-e',exId:'barbell-bench-press',
              name:'Barbell bench press',kind:'strength',target:{sets:2,reps:'8',note:'PRIVATE_ACTIVE_TARGET_NOTE'},
              feedback:{effort:'right',note:'PRIVATE_ACTIVE_EXERCISE_NOTE'},sets:[
                {id:'done',t:'n',done:true,at:Date.now()-15000,w:'45',r:'8',u:'lb',feedback:{effort:'hard',note:'PRIVATE_ACTIVE_SET_NOTE'}},
                {id:'open',t:'n',done:false}]}]});
          for(let i=1;i<=8;i++){
            const id='context-fixture-'+i,t=Date.now()-(i+2)*86400000;
            await RWDB.put('sessions',id,{id,name:'Synthetic context workout '+i,start:t,end:t+60000,
              source:'repwright',volumeLb:45,setCount:1,prs:[],workoutNote:'PRIVATE_PRIOR_WORKOUT_NOTE',
              exercises:[{uid:'e',exId:'barbell-bench-press',
                name:'Barbell bench press',kind:'strength',target:{sets:1,reps:'1',note:'PRIVATE_PRIOR_TARGET_NOTE'},
                feedback:{effort:'easy',note:'PRIVATE_PRIOR_EXERCISE_NOTE'},
                sets:[{id:'s',t:'n',w:'45',r:'1',u:'lb',done:true,feedback:{note:'PRIVATE_PRIOR_SET_NOTE reported swelling'}}]}]});
          }
        }""")
        await caller.reload()
        await expect(caller_enable).to_be_checked()
        await caller.goto(BASE+"/#coach")
        await expect(caller.get_by_text("up to 5 recent workouts.",exact=False)).to_be_visible()
        await caller.locator("#coachIn").fill("How did those sessions compare?")
        await caller.get_by_role("button",name="Send",exact=True).click()
        await expect(caller.get_by_text("Fixture comparison.",exact=True)).to_be_visible()
        assert len(typed_context)==1
        await caller.goto(BASE+"/#today")
        await caller.get_by_role("button",name="Talk to Coach",exact=True).click()
        await expect(caller.locator("#liveCoachStatus")).to_have_text("Connected. Ask your coach a question.")
        assert len(handshake)==1
        for payload in [typed_context[0],handshake[0]]:
            assert "PRIVATE_ACTIVE_" not in payload and "PRIVATE_PRIOR_" not in payload and "reported swelling" not in payload
            assert '"effort":"right"' in payload and '"effort":"hard"' in payload and '"effort":"easy"' in payload
            assert '"reportedWarning":true' in payload and '"name":"Training now"' in payload
            for i in range(1,9):
                assert (f'"name":"Synthetic context workout {i}"' in payload)==(i<=5), (i,payload[-2800:])
        assert await caller.evaluate("async()=> (await RWDB.all('sessions')).length")==8
        await caller.get_by_role("button",name="End conversation").click()
        assert await caller.evaluate("trackStopped") is True
        # Check the existing absolute 12-minute cutoff under activity without real voice traffic.
        await caller.clock.install()
        await caller.get_by_role("button",name="Start live voice").click()
        await expect(caller.locator("#liveCoachStatus")).to_have_text("Connected. Ask your coach a question.")
        limit=caller.locator("#liveCoachLimitNotice")
        await expect(limit).to_be_hidden()
        async def activity():
            # Productive mock answers renew the idle timer. Raw VAD is tested below.
            await caller.evaluate("""()=>{
              for(const type of ['output_audio_buffer.started','output_audio_buffer.stopped'])
                fixtureVoiceEvents.onmessage({data:JSON.stringify({type})});
            }""")
        for _ in range(14):
            await caller.clock.fast_forward(45_000)
            await activity()
        await caller.clock.fast_forward(29_000)
        await expect(limit).to_be_hidden()
        await caller.clock.fast_forward(1000)
        await expect(limit).to_contain_text("call limit in about a minute")
        await expect(caller.get_by_role("button",name="End conversation")).to_be_visible()
        await activity()
        await caller.clock.fast_forward(59_000)
        await activity()
        await expect(limit).to_be_visible()
        await caller.clock.fast_forward(1000)
        await expect(caller.locator("#liveCoachStatus")).to_contain_text("reached its conversation limit")
        await expect(limit).to_be_hidden()
        # Repeated VAD without any actual answer gets at most one short grace.
        await caller.get_by_role("button",name="Start live voice").click()
        await expect(caller.locator("#liveCoachStatus")).to_have_text("Connected. Ask your coach a question.")
        for _ in range(3):
            await caller.clock.fast_forward(20_000)
            await caller.evaluate("()=>fixtureVoiceEvents.onmessage({data:JSON.stringify({type:'input_audio_buffer.speech_started'})})")
        await caller.clock.fast_forward(11_000)
        await expect(caller.get_by_role("button",name="End conversation")).to_be_visible()
        await caller.clock.fast_forward(1000)
        await expect(caller.locator("#liveCoachStatus")).to_contain_text("ended after a minute without conversation")
        await expect(limit).to_be_hidden()
        assert len(handshake)==3 and len(typed_context)==1
        assert not errors, errors
        await b.close()
    print("PASS Chromium: first-use voice disclosure, one-tap return, opt-out, permission denial and text fallback; text and Live voice send at most five recent workouts without deleting history")

if __name__=="__main__":
    asyncio.run(main())
