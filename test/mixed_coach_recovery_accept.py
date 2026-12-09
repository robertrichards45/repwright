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
    await page.clock.install()
    await page.goto(BASE)
    await page.get_by_role("button",name="Start blank workout",exact=True).wait_for()
    await page.evaluate("""async interval=> {
      const now=Date.now(), s=window.__rw.state.S;
      Object.assign(s.settings,{aiConsent:true,aiConsentProvider:'openai',liveVoiceConsent:false,restDefault:30});
      await RWDB.put('kv','state',s);
      await RWDB.put('kv','active',{id:'mixed',name:'Mixed training fixture',start:now,swaps:[],
        exercises:[
          {uid:'lift',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',
            target:{sets:2,reps:'8',rest:30},sets:[{id:'s1',t:'n',w:'',r:'',u:'lb'},{id:'s2',t:'n',w:'',r:'',u:'lb'}]},
          {uid:'bike',exId:interval?'spin-bike-intervals':'spin-bike-steady',name:'Spin bike',kind:'cardio',
            target:interval?{sets:3,reps:'30 s hard',rest:60}:{sets:1,reps:'10 min',rest:0},
            sets:interval?[{id:'b1',t:'n'},{id:'b2',t:'n'},{id:'b3',t:'n'}]:[{id:'b1',t:'n'}]}
        ],phaseTargets:{version:1,warmup:5,cooldown:4}});
    }""",width==390)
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
    if width==390:
        await page.get_by_label("Ask for my heart rate during cardio",exact=True).check()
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
    if width==390:
        before_progress=await page.evaluate("()=>RWDB.get('kv','active')")
        await one_command("How many sets do I have left in my workout?")
        await expect(status).to_contain_text("Not marked complete: 2 working sets and 3 cardio rounds")
        assert await page.evaluate("()=>RWDB.get('kv','active')")==before_progress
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
    if width==390:
        spoken="Good, but the weight was too light. I think the app should show my previous weight while I exercise, and your voice just cut off."
        timer_before=await page.evaluate("()=>window.__rw.restEnd()")
        await panel.get_by_role("button",name="Tap to answer",exact=True).click()
        await page.evaluate("""text=>{
          const op=bridge.findLast(x=>x.type==='guidedListen');
          if(!op)throw Error('No dictation');
          dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id:op.id,text}}));
        }""",spoken)
        receipt=panel.locator("#liveCoachStatus")
        await expect(receipt).to_contain_text("Saved feedback for set 1")
        await expect(receipt).to_contain_text("keep the remaining weight")
        await expect(receipt).to_contain_text("Previous column")
        await expect(receipt).to_contain_text("I noted the voice cutoff")
        assert await page.evaluate("()=>window.__rw.restEnd()")==timer_before
        journal=await page.evaluate("()=>RWDB.get('kv','incidents')")
        recorded=[g for g in journal["groups"].values() if g["code"]=="voice.playback"]
        assert len(recorded)==1 and recorded[0]["count"]==1,recorded
        assert "too light" not in str(recorded)
    elif width==430:
        sentence="My grip slipped on the last rep; could you show me my previous load? Your audio went silent."
        text_box=panel.get_by_role("textbox",name="Workout feedback")
        submit=panel.get_by_role("button",name="Save feedback")
        await page.evaluate("""()=>{window.originalBundleWrite=RWDB.compareAndPutActive;
          RWDB.compareAndPutActive=async()=>{throw Error('fixture rejected storage');};}""")
        await text_box.fill(sentence)
        await submit.click()
        receipt=panel.locator("#liveCoachStatus")
        await expect(receipt).to_contain_text("Your set feedback wasn’t saved")
        await expect(receipt).to_contain_text("Previous column")
        await expect(receipt).to_contain_text("I noted the voice cutoff")
        assert not await page.evaluate("async()=>!!(await RWDB.get('kv','active')).exercises[0].sets[0].feedback")
        await page.evaluate("()=>RWDB.compareAndPutActive=window.originalBundleWrite")
        await text_box.fill(sentence)
        await submit.click()
        await expect(receipt).to_contain_text("Saved feedback for set 1")
        journal=await page.evaluate("()=>RWDB.get('kv','incidents')")
        reported=[g for g in journal["groups"].values() if g["code"]=="voice.playback"]
        assert len(reported)==1 and reported[0]["count"]==1,reported
        assert "grip slipped" not in str(reported)
    else:
        await panel.get_by_role("textbox",name="Workout feedback").fill("My grip slipped on the last rep")
        await panel.get_by_role("button",name="Save feedback").click()
        await expect(panel.locator("#liveCoachStatus")).to_contain_text("Saved")
    await panel.get_by_role("button",name="Close",exact=True).click()
    final_lift=page.locator('[data-act=doneSet][data-ei="0"][data-si="1"]')
    if width==390:
        await page.clock.fast_forward(31000)
        before_bundle=await page.evaluate("()=>RWDB.get('kv','active')")
        await one_command("First set done: seven reps at 135 pounds, and it felt about right")
        await expect(status).to_contain_text("set number doesn’t match")
        await one_command("Second set done: seven reps at 135 pounds, and it felt about right")
        await expect(status).to_contain_text("Feedback for this set: it felt about right")
        assert await page.evaluate("()=>RWDB.get('kv','active')")==before_bundle
        await one_command("confirm")
        await expect(final_lift).to_have_attribute("aria-pressed","true")
        rows=await page.evaluate("async()=>(await RWDB.get('kv','active')).exercises[0].sets")
        assert (rows[1]["r"],rows[1]["w"],rows[1]["done"],rows[1]["feedback"])==("7","135",True,{"note":"it felt about right","effort":"right","stoppedEarly":False})
        assert rows[0]==before_bundle["exercises"][0]["sets"][0]
    else:
        await page.locator('input[data-ei="0"][data-si="1"][data-in="r"]').fill("7")
        await page.locator('input[data-ei="0"][data-si="1"][data-in="w"]').fill("135")
        await final_lift.click()
    await expect(final_lift).to_have_attribute("aria-pressed","true")
    if width==390:
        await page.clock.fast_forward(31000)
        await page.locator('[data-act=startIntervals]').first.click()
        await page.wait_for_function("async()=>!!(await RWDB.get('kv','active'))?.interval")
        for round_no,bpm in [(1,"146"),(2,"154")]:
            await page.clock.fast_forward(30500)
            await expect(page.get_by_text(f"Recover · Round {round_no} of 3",exact=True)).to_be_visible()
            await page.get_by_role("button",name="Heart rate",exact=True).click()
            heart=page.get_by_role("dialog",name="Log heart rate")
            await expect(heart).to_contain_text(f"Round {round_no}")
            if round_no==1:
                async def heart_words(words):
                    await heart.get_by_role("button",name="Answer by voice",exact=True).click()
                    await page.evaluate("""text=>{
                      const op=bridge.findLast(x=>x.type==='guidedListen');
                      if(!op)throw Error('No interval check-in dictation');
                      dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id:op.id,text}}));
                    }""",words)
                await heart_words("one hundred one four eight")
                await expect(status).to_contain_text("Say your heart rate as a number")
                assert not await page.evaluate("async()=>(await RWDB.get('kv','active')).exercises[1].sets[0].hr")
                await page.get_by_role("button",name="Heart rate",exact=True).click()
                await heart_words(f"It was {bpm} bpm")
                await expect(status).to_contain_text(f"Saved {bpm} bpm")
            else:
                await heart.get_by_label("Average heart rate (bpm)",exact=True).fill(bpm)
                await heart.get_by_role("button",name="Save heart rate",exact=True).click()
            await expect(heart).to_have_count(0)
            await page.clock.fast_forward(60500)
            await expect(page.get_by_text(f"Go hard · Round {round_no+1} of 3",exact=True)).to_be_visible()
        await page.locator('[data-act=stopIntervals]').first.click()
        await expect(page.locator("#intervalTimer")).to_have_count(0)
        reached=await page.evaluate("async()=>(await RWDB.get('kv','active')).exercises[1].sets")
        assert [z.get("hr") for z in reached]==["146","154",None],reached
        assert not reached[2].get("done"),reached
        await one_command("What’s left in my workout?")
        await expect(status).to_contain_text("Not marked complete: 1 cardio round. Spin bike (1 round).")
        assert await page.evaluate("async()=>(await RWDB.get('kv','active')).exercises[1].sets")==reached
        await one_command("log cool-down for two minutes")
        await expect(status).to_contain_text("Confirm or cancel")
        await one_command("confirm")
        await expect(page.get_by_role("region",name="Workout preparation and recovery")).to_contain_text("Cool-down: 2 min")
    else:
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
    expected_note="Good, but the weight was too light" if width==390 else "My grip slipped on the last rep"
    assert first["feedback"]["note"]==expected_note
    if width==390:
        assert second["feedback"]=={"note":"it felt about right","effort":"right","stoppedEarly":False}
        assert first["feedback"]["effort"]=="easy"
        assert saved["volumeLb"]==2025
    assert saved["setCount"]==(4 if width==390 else 3) and saved["volumeLb"]==2025 and saved["prePost"]["warmup"]["minutes"]==1
    if width==390:
        cardio=saved["exercises"][1]["sets"]
        assert len(cardio)==2 and [z.get("hr") for z in cardio]==["146","154"]
        assert all(z["interval"]=={"work":30,"recovery":60} for z in cardio),cardio
        assert saved["prePost"]["cooldown"]["minutes"]==2
        share=await page.evaluate("()=>sessionText(window.__rw.state.SESS.find(s=>s.id==='mixed'))")
        assert "146" in share and "154" in share and "Cool-down" in share,share
    else:
        assert not second.get("feedback")
        actual=saved["exercises"][1]["sets"][0]
        assert float(actual["min"])==11.25, actual
    assert not await page.evaluate("()=>RWDB.get('kv','active')")
    assert posts==["/api/live-coach"] and not blocked and not errors,(posts,blocked,errors)
    await browser.close()
    print(f"PASS {width}px mixed guided recovery: exact set feedback, cardio, and durable History; no provider call.")
async def main():
    async with async_playwright() as pw:
        for width in (320, 390, 430):
            await scenario(pw,width)

asyncio.run(main())
