"""Read-only microphone diagnostic and accurate platform capability labels."""
import asyncio
import os

from playwright.async_api import async_playwright, expect

BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")


async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        normal = await browser.new_context(viewport={"width": 390, "height": 844})
        await normal.route("**/*", lambda r:r.continue_() if r.request.url.startswith(BASE + "/") else r.abort())
        await normal.add_init_script("""window.timerDiagnosticTones=[]; const AC=window.AudioContext;
          window.timerContexts={created:0,closed:0};
          if(AC)window.AudioContext=class extends AC {
            constructor(...args){super(...args);window.timerContexts.created++;}
            close(){window.timerContexts.closed++;return super.close();}
            get state(){return window.timerResumePaused?"suspended":super.state;}
            resume(){
              if(!window.timerResumePaused)return super.resume();
              return new Promise(resolve=>{window.finishTimerResume=()=>{window.timerResumePaused=false;resolve();};});
            }
            createOscillator(){if(window.timerToneBlocked)throw Error('unavailable');const o=super.createOscillator(),start=o.start.bind(o);
              o.start=(...args)=>{window.timerDiagnosticTones.push(o.frequency.value);return start(...args);};return o;}
          };
          window.timerMediaStarts=[];window.timerMediaPauses=0;
          window.Audio=class extends EventTarget {
            constructor(src){super();this.src=src;}
            play(){
              if(window.timerMediaHangs) return new Promise(()=>{});
              if(!window.timerMediaAvailable)return Promise.reject(Error("playback blocked"));
              window.timerMediaStarts.push(this.src);
              return Promise.resolve();
            }
            pause(){window.timerMediaPauses++;}
          };""")
        web = await normal.new_page()
        web_requests=[]
        web.on("request",lambda request:web_requests.append(request.url))
        await web.goto(BASE + "/#help")
        await expect(web.get_by_role("region",name="Device voice check")).to_contain_text("This browser can type check-ins")
        assert not await web.get_by_role("button",name="Test microphone").count()
        await web.get_by_role("button",name="Play a short audio test").click()
        await expect(web.locator("#deviceToneStatus")).to_contain_text("Test tone finished")
        await web.clock.install()
        expected=await web.evaluate("()=>Promise.all([RWDB.get('kv','active'),RWDB.all('sessions')])")
        await normal.set_offline(True)
        timer=web.get_by_role("button",name="Start 10-second timer check")
        await timer.click()
        await expect(web.locator("#deviceTimerStatus")).to_contain_text("Timer check running")
        await web.clock.fast_forward(6000)
        await expect(web.locator("#deviceTimerCount")).to_have_text("0:04")
        await web.clock.fast_forward(4500)
        await expect(web.locator("#deviceTimerStatus")).to_contain_text("Timer check finished. No workout was started.")
        await expect(timer).to_be_enabled()
        await web.wait_for_function("()=>window.timerDiagnosticTones.length===2",timeout=5000)
        await expect(web.locator("#deviceTimerStatus")).to_contain_text("BeyondRep started the chime.")
        await timer.click()
        await web.get_by_role("button",name="Cancel timer check").click()
        await expect(web.locator("#deviceTimerStatus")).to_contain_text("Timer check cancelled")
        await web.clock.fast_forward(11000)
        assert len(await web.evaluate("()=>window.timerDiagnosticTones"))==2
        await web.evaluate("()=>{window.__rw.state.S.settings.sound=false;}")
        await timer.click()
        await web.clock.fast_forward(10500)
        await expect(web.locator("#deviceTimerStatus")).to_contain_text("Timer chimes are turned off")
        assert len(await web.evaluate("()=>window.timerDiagnosticTones"))==2
        await web.evaluate("()=>{window.__rw.state.S.settings.sound=true; window.timerToneBlocked=true;}")
        await timer.click()
        await web.clock.fast_forward(10500)
        await expect(web.locator("#deviceTimerStatus")).to_contain_text("couldn’t start the chime")
        assert len(await web.evaluate("()=>window.timerDiagnosticTones"))==2
        await web.evaluate("()=>{window.timerMediaAvailable=true;}")
        await timer.click()
        await web.clock.fast_forward(10500)
        await expect(web.locator("#deviceTimerStatus")).to_contain_text("alternate audio player")
        assert await web.evaluate("()=>window.timerMediaStarts.length")==1
        assert (await web.evaluate("()=>window.timerMediaStarts[0]")).startswith("blob:")
        assert len(await web.evaluate("()=>window.timerDiagnosticTones"))==2
        await web.evaluate("()=>{window.timerMediaHangs=true;window.timerMediaPauses=0;}")
        await timer.click()
        await web.clock.fast_forward(10500)
        await web.clock.run_for(750)
        await expect(web.locator("#deviceTimerStatus")).to_contain_text("couldn’t start the chime")
        assert await web.evaluate("()=>window.timerMediaPauses>=1")
        await web.evaluate("()=>{window.timerMediaHangs=false;}")
        await timer.click()
        await web.evaluate("()=>Object.defineProperty(document,'hidden',{configurable:true,get:()=>true})")
        await web.clock.fast_forward(10500)
        await web.evaluate("()=>delete document.hidden")
        await expect(web.locator("#deviceTimerStatus")).to_contain_text("didn’t play while BeyondRep was away or paused")
        assert len(await web.evaluate("()=>window.timerDiagnosticTones"))==2
        assert await web.evaluate("()=>window.timerMediaStarts.length")==1
        # A suspended audio engine can hang, not just reject. The actual Help
        # countdown should try the local media player promptly in that case.
        await timer.click()
        await web.evaluate("()=>{window.timerResumePaused=true;window.timerToneBlocked=false;}")
        await web.clock.fast_forward(10100)
        await expect(web.locator("#deviceTimerStatus")).to_contain_text("Timer check finished")
        await web.clock.run_for(550)
        status=await web.locator("#deviceTimerStatus").inner_text()
        assert "alternate audio player" in status,status
        assert await web.evaluate("()=>window.timerMediaStarts.length")==2
        await web.evaluate("()=>window.finishTimerResume()")
        await web.clock.run_for(800)
        assert await web.evaluate("()=>window.timerMediaStarts.length")==2
        assert len(await web.evaluate("()=>window.timerDiagnosticTones"))==2
        # Include a hide-and-show while primary resume is still stuck; neither
        # player should subsequently produce a stale foreground chime.
        await timer.click()
        await web.evaluate("()=>{window.timerResumePaused=true;}")
        await web.clock.fast_forward(10100)
        await expect(web.locator("#deviceTimerStatus")).to_contain_text("Timer check finished")
        await web.evaluate("""()=>{
            Object.defineProperty(document,'hidden',{configurable:true,get:()=>true});
            document.dispatchEvent(new Event('visibilitychange'));
            delete document.hidden;
            document.dispatchEvent(new Event('visibilitychange'));
        }""")
        await web.clock.run_for(550)
        await expect(web.locator("#deviceTimerStatus")).to_contain_text("didn’t play while BeyondRep was away or paused")
        await web.evaluate("()=>window.finishTimerResume()")
        assert await web.evaluate("()=>window.timerMediaStarts.length")==2
        assert len(await web.evaluate("()=>window.timerDiagnosticTones"))==2
        # Leaving Help while the chime is still unlocking must not produce a
        # stale diagnostic tone in Coach. Actual workout alarms are separate.
        await timer.click()
        await web.evaluate("()=>{window.timerResumePaused=true;}")
        await web.clock.fast_forward(10100)
        await expect(web.locator("#deviceTimerStatus")).to_contain_text("Timer check finished")
        await web.evaluate("()=>location.hash='coach'")
        await expect(web.locator("#deviceTimerStatus")).to_have_count(0)
        await web.evaluate("()=>window.finishTimerResume()")
        await web.clock.run_for(500)
        assert await web.evaluate("()=>window.timerMediaStarts.length")==2
        assert len(await web.evaluate("()=>window.timerDiagnosticTones"))==2, "a late Help chime must not play on Coach"
        await web.evaluate("()=>location.hash='help'")
        await expect(timer).to_be_enabled()
        # If the alternate media player is already pending, navigation stops
        # it promptly rather than leaving it holding this app's audio.
        await web.evaluate("()=>{window.timerToneBlocked=true;window.timerMediaHangs=true;}")
        pauses=await web.evaluate("()=>window.timerMediaPauses")
        await timer.click()
        await web.clock.fast_forward(10100)
        await expect(web.locator("#deviceTimerStatus")).to_contain_text("Timer check finished")
        await web.evaluate("()=>location.hash='coach'")
        await expect(web.locator("#deviceTimerStatus")).to_have_count(0)
        assert await web.evaluate("()=>window.timerMediaPauses")>pauses
        await web.evaluate("()=>location.hash='help'")
        # An actual workout fallback already owns the media element. The
        # diagnostic should leave it alone and report that the alarm took priority.
        await web.evaluate("()=>{window.timerToneBlocked=true;window.timerMediaHangs=true;}")
        await timer.click()
        await web.clock.fast_forward(9950)
        await web.evaluate("()=>{ void playTimerMedia(880); }")
        real_pauses=await web.evaluate("()=>window.timerMediaPauses")
        await web.clock.run_for(250)
        await expect(web.locator("#deviceTimerStatus")).to_contain_text("A workout alarm took priority")
        assert await web.evaluate("()=>window.timerMediaPauses")==real_pauses
        await web.clock.run_for(800)
        await web.evaluate("()=>{window.timerToneBlocked=false;window.timerMediaHangs=false;}")
        assert expected==await web.evaluate("()=>Promise.all([RWDB.get('kv','active'),RWDB.all('sessions')])")
        assert not any(path in url for url in web_requests for path in ("/api/ai","/api/voice","/api/guided-voice","/api/live-coach"))
        await normal.set_offline(False)
        before_audio=await web.evaluate("()=>({...window.timerContexts})")
        await web.evaluate("()=>location.hash='coach'")
        await web.get_by_role("button",name="Talk to Coach",exact=True).first.click()
        await expect(web.locator("#liveCoachAudio")).to_have_count(1)
        assert await web.evaluate("()=>({...window.timerContexts})")=={"created":before_audio["created"],"closed":before_audio["closed"]+1}
        await web.locator("#liveCoachClose").click()
        await expect(web.locator("#liveCoachAudio")).to_have_count(0)
        assert await web.evaluate("()=>window.timerContexts.created")==before_audio["created"]
        await web.goto(BASE + "/#connect")
        await expect(web.locator("main")).to_contain_text("Needs the native iPhone app")

        ctx = await browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
        requested = []
        async def route(r):
            requested.append(r.request.url)
            if r.request.url.startswith(BASE + "/"):
                await r.continue_()
            else:
                await r.abort()
        await ctx.route("**/*", route)
        await ctx.add_init_script("""window.RW_NATIVE={platform:'ios',guidedCoach:true,heartRateImport:true,version:'fixture'};
            window.bridge=[]; window.ReactNativeWebView={postMessage:m=>window.bridge.push(JSON.parse(m))};""")
        page = await ctx.new_page()
        errors = []
        page.on("pageerror", lambda err: errors.append(str(err)))
        await page.goto(BASE + "/#help")
        region=page.get_by_role("region",name="Device voice check")
        button=region.get_by_role("button",name="Test microphone")
        await expect(button).to_be_enabled()
        assert not await page.evaluate("()=>window.bridge.some(x=>x.type==='guidedListen')")
        await button.click()
        await expect(region.locator("#deviceMicStatus")).to_contain_text("Say “Coach check” once")
        assert await page.evaluate("()=>window.bridge.some(x=>x.type==='guidedListen')")
        await page.evaluate("""()=>{const m=window.bridge.findLast(x=>x.type==='guidedListen');
            dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id:m.id,text:'Coach check.'}}));}""")
        await expect(region.locator("#deviceMicStatus")).to_contain_text("Microphone check passed")
        await expect(button).to_be_enabled()
        assert await page.evaluate("()=>window.bridge.some(x=>x.type==='guidedStop')")
        assert await page.evaluate("()=>RWDB.all('sessions')")==[]
        assert not any("/api/ai" in url or "/api/guided-voice" in url for url in requested)
        await button.click()
        await page.goto(BASE + "/#connect")
        await expect(page.locator("main")).to_contain_text("Heart-rate import available")
        await expect(page.locator("main")).to_contain_text("does not write workouts to Apple Health")
        assert await page.evaluate("()=>window.bridge.filter(x=>x.type==='guidedStop').length")>=2
        assert not errors, errors
        await browser.close()
    print("PASS Chromium: native microphone fixture isolated from workout/AI, browser capability labels, local timer and cancellation")


asyncio.run(main())
