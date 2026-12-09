"""Chromium acceptance for Coach previews (RW-VOICE.21/22). Voice endpoints are stubbed; no provider is called."""
import asyncio, json, os
from playwright.async_api import Error, async_playwright, expect
BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
CHROMIUM = os.environ.get("REPWRIGHT_CHROMIUM")

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=CHROMIUM)
        context = await browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
        bodies, handshakes = [], []
        hold_sample=False
        waiting,release,settled=(asyncio.Event() for _ in range(3))
        await context.add_init_script("""(()=>{
          const track={enabled:true,readyState:'live',stop(){}};
          const originalPlay=HTMLMediaElement.prototype.play;
          window.previewPlays=[];
          HTMLMediaElement.prototype.play=function(){
            if(this.id!=='liveCoachAudio'||!this.getAttribute('src'))return originalPlay.call(this);
            previewPlays.push(this.getAttribute('src'));return Promise.resolve();
          };
          Object.defineProperty(navigator.mediaDevices,'getUserMedia',{value:async()=>({
            getTracks:()=>[track],getAudioTracks:()=>[track]
          })});
          window.RTCPeerConnection=class {
            addTrack(){}
            createDataChannel(){return this.events={send(){},close(){}};}
            createOffer(){return {sdp:'mock-offer'};}
            setLocalDescription(o){this.localDescription=o;}
            setRemoteDescription(){this.events.onopen();}
            close(){}
          };
        })();""")
        async def route(r):
            nonlocal hold_sample
            url = r.request.url
            if not url.startswith(BASE + "/"): return await r.abort()
            if url.endswith("/api/health"):
                return await r.fulfill(json={"ok":True,"ai":True,"passcode":True,"model":"fixture","provider":"openai","reports":False})
            if url.endswith("/api/live-coach"):
                handshakes.append(json.loads(r.request.post_data))
                return await r.fulfill(body="mock-answer")
            if url.endswith("/api/voice") or url.endswith("/api/guided-voice"):
                bodies.append((url.rsplit("/",1)[1], json.loads(r.request.post_data)))
                if hold_sample:
                    hold_sample=False
                    waiting.set()
                    await release.wait()
                    try:
                        await r.fulfill(status=200,body=b"ID3 stale sample",content_type="audio/mpeg")
                    except Error:
                        if not r.request.failure:
                            raise
                    finally:
                        settled.set()
                    return
                return await r.fulfill(status=200, body=b"ID3fixture", headers={"content-type":"audio/mpeg"})
            await r.continue_()
        await context.route("**/*", route)
        page = await context.new_page(); page.set_default_timeout(8000)
        errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
        await page.goto(BASE)
        await page.evaluate("""async () => { const S = window.__rw.state.S; S.voiceStyle = 'drill'; S.voiceEngine = 'ash';
          Object.assign(S.settings, {aiPass:'fixture', aiConsent:true, aiConsentProvider:'openai', coachIntensity:'high', liveVoiceConsent:false}); await window.RWDB.put('kv','state',S); }""")
        await page.goto(BASE + "/#settings/coach"); await page.reload()
        await page.locator("[data-act=previewCoachVoice]").first.click()
        await expect(page.locator("#liveCoachSample")).to_be_visible()
        await page.locator("#liveCoachPreview").click()
        await page.wait_for_function("() => true"); await page.wait_for_timeout(400)
        await page.select_option("#liveCoachSample", "rally"); await page.locator("#liveCoachPreview").click(); await page.wait_for_timeout(400)
        await page.select_option("#liveCoachSample", "pain"); await page.locator("#liveCoachPreview").click(); await page.wait_for_timeout(400)
        await page.locator("#liveCoachPreviewStop").click()
        await expect(page.locator("#liveCoachStatus")).to_have_text("Stopped.")
        assert [b[0] for b in bodies] == ["voice","guided-voice","guided-voice"], bodies
        for _, body in bodies:
            assert body["style"] == "drill" and body["voice"] == "ash" and body["intensity"] == "high", body
        assert bodies[1][1]["text"] == "Set up. Eyes forward. Begin.", bodies[1]
        assert "Don’t push through pain" in bodies[2][1]["text"]

        async def saved():
            return await page.evaluate("""async()=>{const s=await RWDB.get("kv","state");return [s.voiceStyle,s.voiceEngine];}""")

        preview=page.get_by_role("dialog",name="Coach voice")
        # Audition both channels in the preview, then stop and abandon them.
        await page.select_option("#liveCoachStyle","calm")
        await page.select_option("#liveCoachVoice","cedar")
        await page.select_option("#liveCoachSample","rally")
        await page.locator("#liveCoachPreview").click()
        await page.wait_for_function("()=>document.querySelector('#liveCoachStatus').textContent.includes('Calm · cedar')")
        assert bodies[3][1]["style"] == "calm" and bodies[3][1]["voice"] == "cedar",bodies[3]
        await page.locator("#liveCoachPreviewStop").click()
        await expect(preview.get_by_role("status")).to_have_text("Stopped.")
        assert await saved()==["drill","ash"],"audition selectors and Stop cannot save settings"
        await preview.get_by_role("button",name="Close",exact=True).click()
        await page.locator("[data-act=previewCoachVoice]").first.click()
        await expect(page.locator("#liveCoachStyle")).to_have_value("drill")
        await expect(page.locator("#liveCoachVoice")).to_have_value("ash")
        await page.select_option("#liveCoachVoice","marin")
        await preview.get_by_role("button",name="Close",exact=True).click()
        assert await saved()==["drill","ash"],"abandoning a changed selection without Stop cannot save"
        await page.locator("[data-act=previewCoachVoice]").first.click()
        apply=preview.get_by_role("button",name="Use these settings",exact=True)
        await expect(apply).to_be_disabled()
        await page.select_option("#liveCoachStyle","calm")
        await page.select_option("#liveCoachVoice","cedar")
        await expect(apply).to_be_enabled()
        await apply.evaluate("(button)=>{button.click();button.click();}")
        await expect(apply).to_be_disabled()
        await page.wait_for_function("""async()=>{const s=await RWDB.get('kv','state');return s.voiceStyle==='calm'&&s.voiceEngine==='cedar';}""")
        assert len(bodies)==4,"using settings is local, not a new synthesis request"
        await preview.get_by_role("button",name="Close",exact=True).click()
        await page.reload()
        await expect(page.locator("#coachStyleSetting")).to_have_value("calm")
        await expect(page.locator("#coachVoiceSetting")).to_have_value("cedar")
        await page.get_by_role("button",name="Compare voice samples",exact=True).click()
        sample=preview.locator("#liveCoachSample")
        await sample.select_option("set")
        hold_sample=True
        await preview.get_by_role("button",name="Play voice sample",exact=True).click()
        await asyncio.wait_for(waiting.wait(),timeout=8)
        await expect(preview.get_by_role("status")).to_have_text("Generating sample…")
        assert "Logged." in bodies[4][1]["text"]
        await sample.select_option("rest")
        release.set()
        await asyncio.wait_for(settled.wait(),timeout=8)
        await expect(preview.get_by_role("status")).to_have_text("")
        assert await page.evaluate("()=>previewPlays")==[]
        assert not await page.locator("#liveCoachAudio").get_attribute("src")
        await preview.get_by_role("button",name="Play voice sample",exact=True).click()
        await expect(preview.get_by_role("status")).to_have_text("Calm · cedar")
        assert len(await page.evaluate("()=>previewPlays"))==1
        assert "Ninety seconds of rest." in bodies[5][1]["text"]
        await sample.select_option("pain")
        assert not await page.locator("#liveCoachAudio").get_attribute("src")
        await expect(preview.get_by_role("status")).to_have_text("")
        assert len(bodies)==6 and await saved()==["calm","cedar"]
        await preview.get_by_role("button",name="Close",exact=True).click()
        # Verify the actual next session receives what was explicitly selected.
        await page.goto(BASE+"/#coach")
        await page.get_by_role("button",name="Talk to Coach",exact=True).first.click()
        live=page.get_by_role("dialog",name="Talk to Coach")
        await live.get_by_role("button",name="Start live voice",exact=True).click()
        await expect(live.get_by_role("status").first).to_contain_text("Connected")
        assert len(handshakes)==1 and handshakes[0]["style"]=="calm" and handshakes[0]["voice"]=="cedar",handshakes
        await live.get_by_role("button",name="End conversation",exact=True).click()
        await live.get_by_role("button",name="Close",exact=True).click()
        await page.evaluate("""async()=>{const s=await RWDB.get('kv','state');delete s.settings.aiPass;await RWDB.put('kv','state',s);}""")
        await page.goto(BASE+"/#settings/coach")
        await page.reload()
        await page.locator("[data-act=previewCoachVoice]").first.click()
        await expect(preview.get_by_role("button",name="Play voice sample")).to_be_disabled()
        await expect(preview.get_by_role("status")).to_contain_text("needed for voice samples")
        assert len(bodies)==6 and len(handshakes)==1
        assert not errors, errors
        await browser.close()
    print("PASS Chromium 390px: Coach samples preserve exact request settings; abandoned auditions don't save; applying survives reload and is used by the next Coach")
asyncio.run(main())
