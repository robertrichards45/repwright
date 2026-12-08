"""No-charge mixed workout recovery journey: synthetic hardware and provider streams."""
import asyncio,os
from playwright.async_api import async_playwright,expect
BASE=os.environ.get("REPWRIGHT_TEST_URL","http://127.0.0.1:3187").rstrip("/")

async def scenario(pw,width):
    browser=await pw.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
    context=await browser.new_context(viewport={"width":width,"height":844},is_mobile=True,has_touch=True,service_workers="block")
    posts=[]; blocked=[]; errors=[]
    async def fixture(route):
        url=route.request.url.split("?")[0]
        if not url.startswith(BASE+"/"):
            blocked.append(url)
            return await route.abort()
        if url==BASE+"/api/health":
            return await route.fulfill(json={"ok":True,"ai":True,"provider":"openai","passcode":False})
        if route.request.method=="POST":
            posts.append(url[len(BASE):])
            if url.endswith("/api/live-coach"):
                return await route.fulfill(body="simulated-answer")
            return await route.abort()
        return await route.continue_()
    await context.route("**/*",fixture)
    await context.add_init_script("""window.bridge=[]; window.mic=false;
      window.RW_NATIVE={guidedCoach:true};
      window.ReactNativeWebView={postMessage:x=>bridge.push(JSON.parse(x))};
      const track=new EventTarget();
          Object.assign(track,{enabled:true,readyState:'live',stop(){window.mic=false;this.readyState='ended'}});
          window.fixtureTrack=track;
      Object.defineProperty(navigator.mediaDevices,'getUserMedia',{value:async()=>{
        window.mic=true; return {getTracks:()=>[track], getAudioTracks:()=>[track]};
      }});
      window.RTCPeerConnection=class{
        constructor(){window.mockPeer=this;}
        addTrack(){} createDataChannel(){return this.channel={send(){},close(){}};}
        async createOffer(){return {sdp:'local offer'}}
        async setLocalDescription(value){this.localDescription=value}
        async setRemoteDescription(){this.channel.onopen()}
        close(){}
      };""")
    page=await context.new_page()
    page.set_default_timeout(7500)
    page.on("pageerror",lambda e:errors.append(str(e)))
    await page.goto(BASE)
    await page.get_by_role("button",name="Start blank workout",exact=True).wait_for()
    await page.evaluate("""async()=> {
      const now=Date.now(), s=window.__rw.state.S;
      Object.assign(s.settings,{aiConsent:true,aiConsentProvider:'openai',liveVoiceConsent:false,restDefault:30});
      await RWDB.put('kv','state',s);
      await RWDB.put('kv','active',{id:'mixed',name:'Mixed training fixture',start:now,swaps:[],
        exercises:[
          {uid:'lift',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',
            target:{sets:2,reps:'8',rest:30},sets:[{id:'s1',t:'n',w:'',r:'',u:'lb'},{id:'s2',t:'n',w:'',r:'',u:'lb'}]},
          {uid:'bike',exId:'spin-bike-steady',name:'Spin bike',kind:'cardio',
            target:{sets:1,reps:'10 min',rest:0},sets:[{id:'b1',t:'n'}]}
        ]});
    }""")
    await page.goto(BASE+"/#settings")
    await page.reload()
    auto=page.get_by_label("Automatically request AI workout reviews")
    await expect(auto).to_be_checked()
    await auto.uncheck()
    await page.wait_for_function("async()=> (await RWDB.get('kv','state')).settings.automaticWorkoutReviews === false")
    await page.goto(BASE+"/#train")
    await page.get_by_role("button",name="Guided Coach",exact=True).click()
    await page.locator("#guideSpoken").uncheck()
    await page.locator("#guideEffort").check()
    await page.locator("#guideStart").click()
    status=page.locator("#guidedStatus")
    async def one_command(words):
        await page.get_by_role("button",name="Voice check-in",exact=True).click()
        await page.evaluate("""words=>{
          const op=bridge.findLast(x=>x.type==='guidedListen');
          if(!op)throw Error('No dictation');
          dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id:op.id,text:words}}));
        }""",words)
    await one_command("log warm-up for one minute")
    await expect(status).to_contain_text("Confirm or cancel")
    await one_command("confirm")
    await expect(page.get_by_role("region",name="Workout preparation and recovery")).to_contain_text("Warm-up: 1 min")
    await one_command("I did eight at one hundred thirty-five pounds")
    await expect(status).to_contain_text("Confirm or cancel")
    await one_command("confirm")
    await expect(status).to_contain_text("How did")
    await page.get_by_role("button",name="Talk to Coach",exact=True).first.click()
    panel=page.get_by_role("dialog")
    await expect(panel.locator("#liveCoachFeedbackQuestion")).to_contain_text("How did")
    await panel.get_by_role("button",name="Start live voice").click()
    await expect(panel.locator("#liveCoachStatus")).to_contain_text("Connected")
    if width==390:
        await page.evaluate("()=>{mockPeer.connectionState='failed';mockPeer.onconnectionstatechange()}")
        await expect(panel.locator("#liveCoachStatus")).to_contain_text("voice connection dropped")
    else:
        await page.evaluate("""()=>{mockPeer.connectionState='connected';fixtureTrack.readyState='ended';
          fixtureTrack.dispatchEvent(new Event('ended'));}""")
        await expect(panel.locator("#liveCoachStatus")).to_contain_text("microphone stopped")
    assert not await page.evaluate("mic")
    assert await page.evaluate("async()=>!(await RWDB.get('kv','active')).exercises[0].sets[0].feedback")
    await panel.get_by_role("textbox",name="Workout feedback").fill("My grip slipped on the last rep")
    await panel.get_by_role("button",name="Save feedback").click()
    await expect(panel.locator("#liveCoachStatus")).to_contain_text("Saved")
    await panel.get_by_role("button",name="Close",exact=True).click()
    await page.locator('input[data-ei="0"][data-si="1"][data-in="r"]').fill("7")
    await page.locator('input[data-ei="0"][data-si="1"][data-in="w"]').fill("135")
    final_lift=page.locator('[data-act=doneSet][data-ei="0"][data-si="1"]')
    await final_lift.click()
    await expect(final_lift).to_have_attribute("aria-pressed","true")
    # Enter a time different from the planned 10 minutes, so a missing
    # manual entry cannot pass just because the app fills the planned value.
    actual_minutes=page.locator('input[data-ei="1"][data-si="0"][data-in="min"]')
    await actual_minutes.fill("11.25")
    await expect(actual_minutes).to_have_value("11.25")
    cardio_set=page.locator('[data-act=doneSet][data-ei="1"][data-si="0"]')
    await cardio_set.click()
    await expect(cardio_set).to_have_attribute("aria-pressed","true")
    await page.locator('[data-act=finishW]').first.click()
    await expect(page.get_by_role("dialog")).to_contain_text("Workout complete")
    await page.goto(BASE+"/#session/mixed")
    await page.reload()
    await expect(page.get_by_role("heading",name="Mixed training fixture")).to_be_visible()
    saved=await page.evaluate("()=>RWDB.get('sessions','mixed')")
    first, second=saved["exercises"][0]["sets"]
    assert (first["r"],first["w"],second["r"],second["w"])==("8","135","7","135"),(first,second)
    assert first["feedback"]["note"]=="My grip slipped on the last rep" and not second.get("feedback")
    assert saved["setCount"]==3 and saved["volumeLb"]==2025 and saved["prePost"]["warmup"]["minutes"]==1
    actual=saved["exercises"][1]["sets"][0]
    assert float(actual["min"])==11.25, actual
    assert not await page.evaluate("()=>RWDB.get('kv','active')")
    assert posts==["/api/live-coach"] and not blocked and not errors,(posts,blocked,errors)
    await browser.close()
    print(f"PASS {width}px mixed guided recovery: one exact note, cardio, and durable History; no provider call.")
async def main():
    async with async_playwright() as pw:
        for width in (320, 390, 430):
            await scenario(pw,width)

asyncio.run(main())
