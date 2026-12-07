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
        await page.goto(BASE+"/#settings")
        routine=page.get_by_label("Use my phone’s voice for routine commands")
        await expect(routine).not_to_be_checked()
        await routine.check()
        await page.reload()
        await expect(routine).to_be_checked()
        await routine.uncheck()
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
        await page.goto(BASE+"/#settings")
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
        await page.goto(BASE+"/#settings")
        await expect(enable).to_be_checked()
        await page.goto(BASE+"/#today")
        await page.get_by_role("button",name="Talk to Coach",exact=True).click()
        await expect(status).to_contain_text("Microphone access was blocked")
        assert await page.evaluate("fixtureMicCalls")==1
        await page.get_by_role("button",name="Close",exact=True).click()
        await page.goto(BASE+"/#settings")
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
        handshake=[]
        async def mock(r):
            if not r.request.url.startswith(BASE+"/"): return await r.abort()
            if r.request.url.endswith("/api/health"):
                return await r.fulfill(json={"ok":True,"ai":True,"passcode":False,"provider":"openai"})
            if r.request.url.endswith("/api/live-coach"):
                handshake.append(r.request.method)
                return await r.fulfill(status=200,body="fixture-answer")
            return await r.continue_()
        await allowed.route("**/*",mock)
        await allowed.add_init_script("""window.trackStopped=false;
          const track={enabled:true,stop(){window.trackStopped=true;}};
          Object.defineProperty(navigator.mediaDevices,'getUserMedia',{value:async()=>({
            getTracks:()=>[track], getAudioTracks:()=>[track]})});
          window.RTCPeerConnection=class{
            createDataChannel(){return this.events={send(){},close(){}};}
            addTrack(){}
            createOffer(){return {sdp:'fixture-offer'};}
            setLocalDescription(offer){this.localDescription=offer;}
            setRemoteDescription(){this.events.onopen();}
            close(){}
          };
        """)
        caller=await allowed.new_page()
        caller.on("pageerror",lambda e:errors.append(str(e)))
        await caller.goto(BASE+"/#settings")
        caller_enable=caller.get_by_label("Allow AI features to send the needed data to OpenAI")
        await expect(caller_enable).to_be_visible()
        await caller.evaluate("""async()=>{const s=window.__rw.state.S;
          Object.assign(s.settings,{aiConsent:true,aiConsentProvider:'openai',liveVoiceConsent:true});
          await RWDB.put('kv','state',s);}""")
        await caller.reload()
        await expect(caller_enable).to_be_checked()
        await caller.goto(BASE+"/#today")
        await caller.get_by_role("button",name="Talk to Coach",exact=True).click()
        await expect(caller.locator("#liveCoachStatus")).to_have_text("Connected. Ask your coach a question.")
        assert handshake==["POST"], handshake
        await caller.get_by_role("button",name="End conversation").click()
        assert await caller.evaluate("trackStopped") is True
        assert not errors, errors
        await b.close()
    print("PASS Chromium: first-use voice disclosure, one-tap return, opt-out, permission denial and text fallback")

if __name__=="__main__":
    asyncio.run(main())
