"""The camera countdowns use the same local chime, without uploading frames or logging a workout."""
import asyncio, os
from playwright.async_api import async_playwright, expect

BASE=os.environ.get("REPWRIGHT_TEST_URL","http://127.0.0.1:3187").rstrip("/")
SETUP="""(()=>{
 window.cameraChimes=[];
 window.cameraResumeQueue=[];
 window.AudioContext=class {
   constructor(){this.state="suspended";this.currentTime=0;this.destination={};window.cameraAudioContext=this;}
   resume(){
     if(window.cameraDeferResume)return new Promise(resolve=>cameraResumeQueue.push(()=>{this.state="running";resolve();}));
     this.state="running";return Promise.resolve();
   }
   createGain(){return {connect(){},gain:{setValueAtTime(){},exponentialRampToValueAtTime(){}}};}
   createOscillator(){const ctx=this;return {frequency:{},connect(){},start(){if(ctx.state==="running")window.cameraChimes.push(this.frequency.value);},stop(){}};}
 };
 Object.defineProperty(navigator.mediaDevices, "getUserMedia",{configurable:true,value:async()=>{
   const canvas=document.createElement("canvas");canvas.width=320;canvas.height=240;
   const context=canvas.getContext("2d");context.fillRect(0,0,320,240);
   const stream=canvas.captureStream(25);
   const track=stream.getVideoTracks()[0];
   const timer=setInterval(()=>{
     if(track.readyState==="ended"){clearInterval(timer);return;}
     context.fillStyle=Date.now()%2?"#111":"#222";context.fillRect(0,0,320,240);track.requestFrame?.();
   },40);
   return stream;
 }});
})();"""
MODEL="""
export const FilesetResolver={forVisionTasks:async()=>({})};
const landmarks=Array.from({length:33},()=>({x:.50,y:.5,visibility:1}));
for(const [i,y] of [[0,.12],[11,.2],[12,.2],[23,.45],[24,.45],[25,.65],[26,.65],[27,.85],[28,.85],[29,.9],[30,.9]])landmarks[i].y=y;
export const PoseLandmarker={createFromOptions:async()=>({detectForVideo:()=>({landmarks:[landmarks]})})};
"""

async def main():
    async with async_playwright() as p:
        b=await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx=await b.new_context(viewport={"width":390,"height":844},service_workers="block")
        posts=[]
        camera_voice_fixture=False
        consented_voice_fixture=False
        allowed_cues=[]
        async def route(q):
            if not q.request.url.startswith(BASE+"/"):return await q.abort()
            if q.request.url.split("?")[0]==BASE+"/api/health":
                flags={"formCheck":True}
                if camera_voice_fixture: flags.update(ai=True,provider="openai",passcode=True)
                actual=await q.fetch()
                return await q.fulfill(response=actual,json={**(await actual.json()),**flags})
            if consented_voice_fixture and q.request.method=="POST" and q.request.url==BASE+"/api/guided-voice":
                allowed_cues.append(q.request.post_data_json)
                return await q.fulfill(status=503,json={"error":"Loopback fixture: no audio"})
            if "/vendor/mediapipe/vision_bundle.mjs" in q.request.url:
                return await q.fulfill(content_type="application/javascript",body=MODEL)
            if q.request.method not in ("GET","HEAD"):
                posts.append(q.request.url)
                return await q.abort()
            return await q.continue_()
        await ctx.route("**/*",route)
        await ctx.add_init_script(SETUP)
        page=await ctx.new_page()
        page.set_default_timeout(7500)
        await page.goto(BASE+"/#photos")
        await page.get_by_role("button",name="Take photo",exact=True).click()
        immediate=page.get_by_role("dialog",name="Progress photo camera")
        await immediate.get_by_role("button",name="Capture photo").click()
        await expect(immediate.get_by_role("img",name="Captured photo preview")).to_be_visible()
        assert await page.evaluate("window.cameraChimes")==[]
        await immediate.get_by_role("button",name="Cancel").click()
        assert await page.evaluate("()=>RWDB.all('progressPhotos')")==[]
        await page.get_by_role("button",name="Timed camera").click()
        dialog=page.get_by_role("dialog")
        start=dialog.get_by_role("button",name="Start 10-second timer")
        await expect(start).to_be_enabled()
        await page.clock.install()
        await start.click()
        await page.clock.run_for(10500)
        await expect(dialog.get_by_text("Photo captured. Save it or cancel.")).to_be_visible()
        assert await page.evaluate("window.cameraChimes")==[880]
        await dialog.get_by_role("button",name="Cancel",exact=True).click()
        assert await page.evaluate("()=>RWDB.all('progressPhotos')")==[]
        await page.get_by_role("button",name="Timed camera").click()
        await page.clock.run_for(550)
        await expect(start).to_be_enabled()
        await start.click()
        await dialog.get_by_role("button",name="Cancel",exact=True).click()
        await page.clock.run_for(10500)
        assert await page.evaluate("window.cameraChimes")==[880]
        await page.get_by_role("button",name="Timed camera").click()
        await page.clock.run_for(550)
        await expect(start).to_be_enabled()
        await start.click()
        await page.clock.run_for(9900)
        await page.evaluate("()=>{cameraAudioContext.state='suspended';window.cameraDeferResume=true;}")
        await page.clock.run_for(150)
        assert await page.evaluate("()=>cameraResumeQueue.length===1")
        assert await page.evaluate("()=>cameraChimes")==[880]
        await dialog.get_by_role("button",name="Cancel",exact=True).evaluate("button=>button.click()")
        await expect(dialog).to_have_count(0)
        await page.evaluate("""async()=>{
          window.cameraDeferResume=false;
          for(const resume of cameraResumeQueue.splice(0))resume();
          for(let i=0;i<8;i++)await Promise.resolve();
        }""")
        assert await page.evaluate("()=>cameraChimes")==[880], "a canceled photo cannot play an already pending deadline tone"
        assert await page.evaluate("()=>RWDB.all('progressPhotos')")==[]
        await page.goto(BASE+"/#settings/all")
        mute=page.get_by_label("Timer chimes",exact=True)
        await expect(mute).to_be_checked()
        await mute.uncheck()
        await page.wait_for_function("async()=>(await RWDB.get('kv','state'))?.settings?.sound===false")
        await page.goto(BASE+"/#photos")
        await page.get_by_role("button",name="Timed camera").click()
        await page.clock.run_for(550)
        await expect(start).to_be_enabled()
        await start.click()
        await page.clock.run_for(10500)
        await expect(dialog.get_by_text("Photo captured. Save it or cancel.")).to_be_visible()
        assert await page.evaluate("window.cameraChimes")==[880]
        await dialog.get_by_role("button",name="Cancel",exact=True).click()
        await page.goto(BASE+"/#settings/all")
        await mute.check()
        await page.wait_for_function("async()=>(await RWDB.get('kv','state'))?.settings?.sound===true")
        await page.evaluate("()=>location.hash='camera'")
        await page.get_by_role("checkbox",name="Voice countdown and short cues").uncheck()
        await page.get_by_role("button",name="Open camera").click()
        await page.clock.run_for(1000)
        counter=page.get_by_role("button",name="Start set (5 s countdown)")
        await expect(counter).to_be_enabled()
        await counter.click()
        await expect(counter).to_be_disabled()
        await page.clock.run_for(5200)
        await expect(page.get_by_role("button",name="End set")).to_be_visible()
        assert await page.evaluate("window.cameraChimes")==[880,880]
        # At Go, browser audio may still be waiting for activation. Closing
        # or replacing that exact camera must silence the old pending tone.
        for action in ("Close","Switch camera"):
            await page.evaluate("()=>location.hash='today'")
            await page.evaluate("()=>location.hash='camera'")
            await page.get_by_role("checkbox",name="Voice countdown and short cues").uncheck()
            await page.get_by_role("button",name="Open camera").click()
            await page.clock.run_for(1000)
            await expect(counter).to_be_enabled()
            await counter.click()
            await page.clock.run_for(4900)
            await page.evaluate("()=>{cameraAudioContext.state='suspended';window.cameraDeferResume=true;}")
            await page.clock.run_for(150)
            await expect(page.get_by_role("button",name="End set")).to_be_visible()
            assert await page.evaluate("()=>cameraResumeQueue.length===1")
            await page.get_by_role("button",name=action,exact=True).evaluate("button=>button.click()")
            await page.evaluate("""async()=>{
              window.cameraDeferResume=false;
              for(const resume of cameraResumeQueue.splice(0))resume();
              for(let i=0;i<8;i++)await Promise.resolve();
            }""")
            assert await page.evaluate("()=>cameraChimes")==[880,880], f"old Go chime played after {action}"
        # Leave a second countdown before completion; no off-route tone or workout is saved.
        await page.evaluate("()=>location.hash='today'")
        await page.evaluate("()=>location.hash='camera'")
        await page.get_by_role("checkbox",name="Voice countdown and short cues").uncheck()
        await page.get_by_role("button",name="Open camera").click()
        await page.clock.run_for(1000)
        await expect(counter).to_be_enabled()
        await counter.click()
        await page.evaluate("()=>location.hash='today'")
        await page.clock.run_for(6500)
        assert await page.evaluate("window.cameraChimes")==[880,880]
        assert await page.evaluate("()=>RWDB.all('sessions')")==[] and not posts

        # A remembered passcode is not approval to send camera cue text.
        camera_voice_fixture=True
        for consent,provider in [(False,"openai"),(True,"gemini")]:
            await page.evaluate("""async ([consent,provider])=>{
              const state=await RWDB.get('kv','state');
              Object.assign(state.settings,{aiPass:'fixture-only',aiConsent:consent,aiConsentProvider:provider,voiceCues:true});
              await RWDB.put('kv','state',state);
            }""",[consent,provider])
            await page.goto(BASE+"/#camera")
            async with page.expect_response(lambda res:res.url==BASE+"/api/health" and res.status==200) as health:
                await page.reload()
            assert (await (await health.value).json())["provider"]=="openai"
            await page.get_by_role("checkbox",name="Voice countdown and short cues").check()
            await page.get_by_role("button",name="Open camera").click()
            await page.clock.run_for(1000)
            await expect(counter).to_be_enabled()
            await counter.click()
            await page.clock.run_for(5200)
            await expect(page.get_by_role("button",name="End set")).to_be_visible()
            assert not [url for url in posts if "/api/guided-voice" in url],(consent,provider,posts)
            await page.get_by_role("button",name="Close",exact=True).click()
        assert await page.evaluate("()=>RWDB.all('sessions')")==[] and not posts
        # Matching consent can send a cue's text, never media, to this stub.
        consented_voice_fixture=True
        await page.evaluate("""async()=>{
          const state=await RWDB.get('kv','state');
          state.settings.aiConsent=true;state.settings.aiConsentProvider='openai';state.settings.coachIntensity='normal';
          await RWDB.put('kv','state',state);
        }""")
        async with page.expect_response(lambda res:res.url==BASE+"/api/health" and res.status==200) as health:
            await page.reload()
        assert (await (await health.value).json())["provider"]=="openai"
        intro=page.get_by_text("Camera footage and analysis stay on this device.",exact=False)
        await expect(intro).to_contain_text("If you allow OpenAI voice, BeyondRep sends the short cue text, not footage or clips.")
        await page.get_by_role("checkbox",name="Voice countdown and short cues").check()
        async with page.expect_request(lambda req:req.url==BASE+"/api/guided-voice" and req.method=="POST"):
            await page.get_by_role("button",name="Open camera").click()
        await page.clock.run_for(1000)
        await expect(counter).to_be_enabled()
        assert len(allowed_cues)==1 and allowed_cues[0]["text"]=="Camera coach ready.",allowed_cues
        assert set(allowed_cues[0])=={"text","style","voice","intensity","adult"},allowed_cues
        assert not posts
        await page.get_by_role("button",name="Close",exact=True).click()
        await b.close()
    print("PASS Chromium: timed photo and camera set countdowns chime once, cancellation stays silent and nothing uploads or saves automatically.")

if __name__=="__main__":
    asyncio.run(main())
