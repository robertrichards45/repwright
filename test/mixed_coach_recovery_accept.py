"""No-charge mixed workout recovery journey: synthetic hardware and provider streams."""
import asyncio,os,re
from playwright.async_api import async_playwright,expect

async def _finish_tap(pg, button):
    """Tap Finish; if the early-finish confirmation (#942) opens, confirm it. Otherwise behaves as before."""
    await button.click()
    confirm = pg.locator('#sheet [data-act="finishW"][data-confirmed="1"]')
    try: await confirm.wait_for(state="visible", timeout=1200)
    except Exception: return
    await confirm.click()

BASE=os.environ.get("REPWRIGHT_TEST_URL","http://127.0.0.1:3187").rstrip("/")

async def scenario(pw,width):
    browser=await pw.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
    context=await browser.new_context(viewport={"width":width,"height":844},is_mobile=True,has_touch=True,service_workers="block")
    posts=[]; blocked=[]; errors=[]; live_payloads=[]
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
                live_payloads.append(route.request.post_data or "")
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
    if width==390:
        await page.clock.install(time="2026-12-07T12:00:00Z")
    else:
        await page.clock.install()
    await page.goto(BASE)
    await page.get_by_role("button",name="Start blank workout",exact=True).wait_for()
    await page.evaluate("""async interval=> {
      const now=Date.now(), s=window.__rw.state.S;
      Object.assign(s.settings,{aiConsent:true,aiConsentProvider:'openai',liveVoiceConsent:false,restDefault:30});
      if(interval){
        const base=RW.makeStarterProgram(), day=base.blocks[0].days.find(d=>d.items.length);
        const monday={...day,dow:1,name:'Mixed training fixture',phaseTargets:{version:1,warmup:5,cooldown:4},items:[
          {exId:'prep',ex:'Warm-up',kind:'warmup',note:'Easy movement before working sets'},
          {exId:'barbell-bench-press',ex:'Barbell bench press',kind:'main',sets:2,reps:'8',rest:30},
          {exId:'spin-bike-intervals',ex:'Spin bike',kind:'cardio',sets:3,reps:'30 s hard',rest:60},
          {exId:'dumbbell-curl',ex:'Dumbbell curl',kind:'acc',sets:1,reps:'10',rest:0}]};
        const plan={...base,id:'mixed-coach-program',name:'Mixed fixture plan',weeksTotal:1,revisions:[],
          blocks:[{...base.blocks[0],weeks:[1],days:[monday]}]};
        await RWDB.put('programs',plan.id,plan);
        Object.assign(s,{activeProgramId:plan.id,startDate:'2026-12-07'});
        Object.assign(s.settings,{readinessCheckIn:false,guideAutoStart:false,guideSpoken:false,guideEffort:true,guideEachSetFeedback:true,guideHeartRate:true});
      }else{
        await RWDB.put('kv','active',{id:'mixed',name:'Mixed training fixture',start:now,swaps:[],
          exercises:[
            {uid:'lift',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',
              target:{sets:2,reps:'8',rest:30},sets:[{id:'s1',t:'n',w:'',r:'',u:'lb'},{id:'s2',t:'n',w:'',r:'',u:'lb'}]},
            {uid:'bike',exId:'spin-bike-steady',name:'Spin bike',kind:'cardio',
              target:{sets:1,reps:'10 min',rest:0},sets:[{id:'b1',t:'n'}]}
          ],phaseTargets:{version:1,warmup:5,cooldown:4}});
      }
      await RWDB.put('kv','state',s);
      if(interval){
        const before=new Date(now);before.setDate(before.getDate()-1);
        const localDay=new Date(+before-before.getTimezoneOffset()*60000).toISOString().slice(0,10);
        await RWDB.put('meals',localDay,[{id:'mixed-food-source',name:'Mixed route Turkey wrap',cal:360,protein:24,fat:0,src:'manual'}]);
      }
    }""",width==390)
    await page.goto(BASE+"/#settings")
    await page.reload()
    auto=page.get_by_label("Automatically request AI workout reviews")
    await expect(auto).to_be_checked()
    await auto.uncheck()
    await page.wait_for_function("async()=> (await RWDB.get('kv','state')).settings.automaticWorkoutReviews === false")
    status=page.locator("#guidedStatus")
    workout_id="mixed"
    if width==390:
        await page.goto(BASE+"/#today")
        await expect(page.get_by_role("button",name="Start workout: Mixed training fixture",exact=True)).to_be_visible()
        assert not await page.evaluate("()=>RWDB.get('kv','active')")
        await page.goto(BASE+"/#coach")
        await page.locator("#coachIn").fill("Start today’s guided workout")
        await page.locator("#coachForm").get_by_role("button",name="Send",exact=True).click()
        await expect(page).to_have_url(BASE+"/#train")
        await expect(page.locator(".toast")).to_contain_text("Started today’s guided workout.")
        await expect(status).to_contain_text("Start with your planned warm-up")
        started=await page.evaluate("()=>RWDB.get('kv','active')")
        workout_id=started["id"]
        assert (started["programId"],started["wk"],started["dow"])==("mixed-coach-program",1,1)
        assert [e["exId"] for e in started["exercises"]]==["barbell-bench-press","spin-bike-intervals","dumbbell-curl"]
        assert not started.get("prePost") and not started.get("phaseTimer") and not started.get("restEnd")
        assert not any(z.get("done") for e in started["exercises"] for z in e["sets"])
    else:
        await page.goto(BASE+"/#train")
        await page.get_by_role("button",name="Guided Coach",exact=True).click()
        await page.locator("#guideSpoken").uncheck()
        await page.locator("#guideEffort").check()
        await page.locator("#guideEachSetFeedback").check()
        await page.locator("#guideStart").click()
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
    await expect(page.locator("#view:has([data-phase-card])")).to_contain_text("Warm-up: 1 min")
    if width==390:
        before_progress=await page.evaluate("()=>RWDB.get('kv','active')")
        await one_command("How many sets do I have left in my workout?")
        await expect(status).to_contain_text("Not marked complete: 3 working sets and 3 cardio rounds")
        assert await page.evaluate("()=>RWDB.get('kv','active')")==before_progress
    if width==390:
        before=await page.evaluate("()=>RWDB.get('kv','active')")
        rest_events=lambda:page.evaluate("()=>bridge.filter(m=>m.type==='restStart')")
        before_rest=await rest_events()
        before_posts=list(posts)
        await one_command("First set done: eight reps at 135 pounds, then rest for 60 seconds")
        for exact_detail in ("Barbell bench press, set 1: 8 reps at 135 lb", "60-second rest timer", "Tap Confirm or Cancel"):
            await expect(status).to_contain_text(exact_detail)
        assert await page.evaluate("()=>RWDB.get('kv','active')")==before
        assert await page.evaluate("()=>window.__rw.restEnd()")==0
        assert await rest_events()==before_rest and posts==before_posts
        await page.locator('[data-act="guideConfirm"]').click()
        await expect(page.locator(".toast")).to_contain_text("Started one 60-second rest timer.")
        set_with_rest=await page.evaluate("()=>RWDB.get('kv','active')")
        lift=set_with_rest["exercises"][0]
        first=lift["sets"][0]
        assert (first["done"],first["r"],first["w"],first["u"])==(True,"8","135","lb")
        assert lift["target"]["rest"]==before["exercises"][0]["target"]["rest"]==30
        assert lift["sets"][1:]==before["exercises"][0]["sets"][1:]
        assert set_with_rest["exercises"][1:]==before["exercises"][1:]
        custom_deadline=first["at"]+60000
        assert set_with_rest["restEnd"]==custom_deadline
        assert set_with_rest["restSource"]=={"exercise":lift["uid"],"set":first["id"],"at":first["at"]}
        assert await page.evaluate("()=>window.__rw.restEnd()")==custom_deadline
        events=await rest_events()
        assert events[:-1]==before_rest and events[-1]["seconds"]==60,events
        assert posts==before_posts
    else:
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
        assert await page.evaluate("()=>window.__rw.restEnd()")==custom_deadline
        assert await page.evaluate("()=>RWDB.get('kv','active')")==set_with_rest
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
        assert await page.evaluate("()=>window.__rw.restEnd()")==custom_deadline
        rejoined=await page.evaluate("()=>RWDB.get('kv','active')")
        assert rejoined["restEnd"]==custom_deadline and rejoined["restSource"]==set_with_rest["restSource"]
        assert await rest_events()==events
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
    if width==390:
        # After the first effort reply, the original rest is still running
        # and the explicit Voice check-in is free to open a private food review.
        before_food=await page.evaluate("()=>RWDB.get('kv','active')")
        rest_deadline=await page.evaluate("()=>window.__rw.restEnd()")
        assert rest_deadline==before_food["restEnd"] and rest_deadline>await page.evaluate("()=>Date.now()")
        today=await page.evaluate("()=>{const now=new Date();return new Date(+now-now.getTimezoneOffset()*60000).toISOString().slice(0,10);}")
        assert not await page.evaluate("day=>RWDB.get('meals',day)",today)
        food_intent="I ate 1 saved portion of Mixed route Turkey wrap for lunch today"
        food_sheet=page.get_by_role("dialog",name="Coach check-in",exact=True)
        portion=food_sheet.get_by_role("region",name="Review saved food portion",exact=True)
        snapshot=food_sheet.get_by_role("region",name="Workout snapshot",exact=True)
        async def type_food_mix(words):
            await page.get_by_role("button",name="Type check-in",exact=True).click()
            switch=food_sheet.get_by_role("button",name="Enter a command instead",exact=True)
            if await switch.is_visible():
                await switch.click()
            await food_sheet.get_by_role("textbox",name="Command or question",exact=True).fill(words)
            await food_sheet.get_by_role("button",name="Send",exact=True).click()
        async def local_records():
            return await page.evaluate("()=>Promise.all([RWDB.get('kv','active'),RWDB.all('meals'),RWDB.all('sessions'),RWDB.all('programs')])")
        untouched, egress=await local_records(),list(posts)
        listens=await page.evaluate("()=>bridge.filter(m=>m.type==='guidedListen').length")
        await type_food_mix(food_intent+"; what's left in my workout?")
        await expect(portion).to_contain_text("Mixed route Turkey wrap")
        await expect(portion).to_contain_text("Lunch")
        for text in ("Not marked complete:", "Barbell bench press (1 set)", "Spin bike — intervals (3 rounds)", "Your rest timer has"):
            await expect(snapshot).to_contain_text(text)
        assert page.url.endswith("/#train") and await local_records()==untouched
        await portion.get_by_role("button",name="Cancel food review",exact=True).click()
        await expect(portion).to_have_count(0)
        await expect(snapshot).to_have_count(0)
        await expect(food_sheet.get_by_text("Food review canceled. Nothing was logged.",exact=True)).to_be_visible()
        assert await local_records()==untouched and await page.evaluate("()=>window.__rw.restEnd()")==rest_deadline
        await page.keyboard.press("Escape")
        await expect(food_sheet).to_have_count(0)
        await type_food_mix(food_intent+"; skip the rest timer")
        await expect(food_sheet.get_by_text("Nothing changed.",exact=False)).to_be_visible()
        await expect(portion).to_have_count(0)
        await expect(snapshot).to_have_count(0)
        assert await local_records()==untouched and await page.evaluate("()=>window.__rw.restEnd()")==rest_deadline
        await page.keyboard.press("Escape")
        await expect(food_sheet).to_have_count(0)
        await type_food_mix("What's left in my workout?; "+food_intent)
        await expect(snapshot).to_contain_text("Not marked complete:")
        await portion.get_by_role("button",name="Log this portion",exact=True).evaluate("(button)=>{button.click();button.click();}")
        await expect(food_sheet.get_by_text("Logged 1 saved portion of Mixed route Turkey wrap",exact=False)).to_be_visible()
        (typed_food,)=await page.evaluate("day=>RWDB.get('meals',day)",today)
        assert typed_food["coachIntake"]=={"version":1,"meal":"lunch","quantity":1}
        assert await page.evaluate("()=>RWDB.get('kv','active')")==before_food
        await food_sheet.get_by_role("button",name="Undo food entry",exact=True).click()
        await expect(snapshot).to_have_count(0)
        assert not await page.evaluate("day=>RWDB.get('meals',day)",today)
        assert await page.evaluate("()=>window.__rw.restEnd()")==rest_deadline
        assert posts==egress and await page.evaluate("()=>bridge.filter(m=>m.type==='guidedListen').length")==listens
        await page.keyboard.press("Escape")
        await expect(food_sheet).to_have_count(0)
        await one_command("I ate 1 saved portion of Mixed route Turkey wrap for lunch today")
        food_sheet=page.get_by_role("dialog",name="Coach check-in")
        portion=food_sheet.get_by_role("region",name="Review saved food portion",exact=True)
        await expect(portion).to_contain_text("Mixed route Turkey wrap")
        await expect(portion).to_contain_text("Lunch")
        assert page.url.endswith("/#train")
        assert not await page.evaluate("day=>RWDB.get('meals',day)",today),"voice review wrote before confirmation"
        log_food=portion.get_by_role("button",name="Log this portion",exact=True)
        await log_food.evaluate("(button)=>{button.click();button.click();}")
        await expect(food_sheet.get_by_text("Logged 1 saved portion of Mixed route Turkey wrap",exact=False)).to_be_visible()
        (food,)=await page.evaluate("day=>RWDB.get('meals',day)",today)
        assert food["coachIntake"]=={"version":1,"meal":"lunch","quantity":1} and food["protein"]==24,food
        assert food["id"]!="mixed-food-source" and food["fat"]==0 and "carbs" not in food,food
        assert await page.evaluate("()=>RWDB.get('kv','active')")==before_food
        assert await page.evaluate("()=>window.__rw.restEnd()")==rest_deadline
        await food_sheet.get_by_role("button",name="Done",exact=True).click()
        await page.keyboard.press("Escape")
        await expect(food_sheet).to_have_count(0)
    final_lift=page.locator('[data-act=doneSet][data-ei="0"][data-si="1"]')
    if width==390:
        remaining=custom_deadline-await page.evaluate("()=>Date.now()")
        assert remaining>0
        await page.clock.fast_forward(remaining+1000)
        before_bundle=await page.evaluate("()=>RWDB.get('kv','active')")
        await one_command("First set done: seven reps at 135 pounds, and it felt about right")
        await expect(status).to_contain_text("set number doesn’t match")
        await one_command("Second set done: seven reps at 135 pounds, and it felt about right, but the next machine is occupied")
        await expect(status).to_contain_text("Feedback for this set: it felt about right")
        assert await page.evaluate("()=>RWDB.get('kv','active')")==before_bundle
        await one_command("confirm")
        await expect(final_lift).to_have_attribute("aria-pressed","true")
        after_bundle=await page.evaluate("()=>RWDB.get('kv','active')")
        rows=after_bundle["exercises"][0]["sets"]
        assert (rows[1]["r"],rows[1]["w"],rows[1]["done"],rows[1]["feedback"])==("7","135",True,{"note":"it felt about right","effort":"right","stoppedEarly":False})
        assert rows[0]==before_bundle["exercises"][0]["sets"][0]
        assert [ex["uid"] for ex in after_bundle["exercises"]]==[ex["uid"] for ex in before_bundle["exercises"]]
        assert after_bundle["exercises"][1:]==before_bundle["exercises"][1:]
        rest_after_bundle=await page.evaluate("()=>window.__rw.restEnd()")
        assert rest_after_bundle==after_bundle["restEnd"] and rest_after_bundle>await page.evaluate("()=>Date.now()")
        handoff=page.get_by_role("region",name="Review occupied station",exact=True)
        await expect(handoff).to_contain_text("Set and feedback saved.")
        await expect(handoff).to_contain_text("Move Spin bike — intervals to the end of today’s workout?")
        await expect(handoff.get_by_role("button",name="Move this exercise",exact=True)).to_be_visible()
        # Distinct confirmation scopes: the ordinary set confirmation must
        # not spill over into the new optional equipment change.
        await page.clock.fast_forward(2200)
        await one_command("confirm")
        await expect(page.get_by_text("Use the occupied-station review buttons",exact=False).first).to_be_visible()
        await page.clock.fast_forward(2200)
        await one_command("correct")
        await expect(page.get_by_text("Use the occupied-station review buttons",exact=False).first).to_be_visible()
        assert await page.evaluate("()=>RWDB.get('kv','active')")==after_bundle
        assert await page.evaluate("()=>window.__rw.restEnd()")==rest_after_bundle
        await handoff.get_by_role("button",name="Keep workout order",exact=True).click()
        await expect(handoff).to_have_count(0)
        assert await page.evaluate("()=>RWDB.get('kv','active')")==after_bundle
        assert await page.evaluate("()=>window.__rw.restEnd()")==rest_after_bundle
    else:
        await page.locator('input[data-ei="0"][data-si="1"][data-in="r"]').fill("7")
        await page.locator('input[data-ei="0"][data-si="1"][data-in="w"]').fill("135")
        await final_lift.click()
    await expect(final_lift).to_have_attribute("aria-pressed","true")
    if width==390:
        await page.clock.fast_forward(31000)
        await page.get_by_label("Starting machine reading (optional)").fill("0.1 mi")
        await page.get_by_role("button",name="Save starting reading").click()
        await page.wait_for_function("async()=> (await RWDB.get('kv','active')).exercises[1].odometerStart==='0.1 mi'")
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
        first_distance=page.locator('input[data-ei="1"][data-si="0"][data-in="dist"]')
        await first_distance.fill("0.3 mi")
        await first_distance.press("Tab")
        await page.wait_for_function("async()=> (await RWDB.get('kv','active')).exercises[1].sets[0].dist==='0.3 mi'")
        before_metrics=await page.evaluate("()=>RWDB.get('kv','active')")
        confirm_metrics=page.locator('[data-act="guideConfirm"]')
        before_posts=posts.copy()
        paired="Record heart rate 155 BPM and cumulative distance 0.6 miles"
        await one_command(paired)
        await expect(status).to_contain_text("Finish or skip the current check-in first")
        await expect(confirm_metrics).to_have_count(0)
        assert await page.evaluate("()=>RWDB.get('kv','active')")==before_metrics
        await one_command("skip")
        await expect(status).to_contain_text("Feedback skipped.")
        await one_command(paired)
        await expect(status).to_contain_text("155 BPM and 0.6 mi as the machine total")
        await expect(status).to_contain_text("Confirm or cancel.")
        await expect(confirm_metrics).to_have_count(1)
        assert await page.evaluate("()=>RWDB.get('kv','active')")==before_metrics
        assert posts==before_posts
        await one_command("confirm")
        await expect(status).to_contain_text("Saved 155 BPM and 0.6 mi as the machine total.")
        await expect(confirm_metrics).to_have_count(0)
        updated=await page.evaluate("()=>RWDB.get('kv','active')")
        before_metrics["exercises"][1]["sets"][1].update(hr="155",dist="0.6 mi")
        assert updated==before_metrics, "only the second completed round's two reviewed readings may change"
        assert posts==before_posts
        reached=updated["exercises"][1]["sets"]
        assert [z.get("hr") for z in reached]==["146","155",None]
        assert not reached[2].get("done") and not reached[2].get("dist")
        await one_command("What’s left in my workout?")
        await expect(status).to_contain_text("Not marked complete: 1 working set and 1 cardio round")
        assert await page.evaluate("async()=>(await RWDB.get('kv','active')).exercises[1].sets")==reached
        await one_command("log cool-down for two minutes")
        await expect(status).to_contain_text("Confirm or cancel")
        await one_command("confirm")
        await expect(page.locator("#view:has([data-phase-card])")).to_contain_text("Cool-down: 2 min")
    else:
        # Enter a time different from the planned 10 minutes, so a missing
        # manual entry cannot pass just because the app fills the planned value.
        actual_minutes=page.locator('input[data-ei="1"][data-si="0"][data-in="min"]')
        await actual_minutes.fill("11.25")
        await expect(actual_minutes).to_have_value("11.25")
        cardio_set=page.locator('[data-act=doneSet][data-ei="1"][data-si="0"]')
        await cardio_set.click()
        await expect(cardio_set).to_have_attribute("aria-pressed","true")
    await _finish_tap(page, page.locator('[data-act=finishW]').first)
    await expect(page.get_by_role("dialog")).to_contain_text("Workout complete")
    await page.goto(BASE+"/#session/"+workout_id)
    await page.reload()
    await expect(page.get_by_role("heading",name="Mixed training fixture")).to_be_visible()
    saved=await page.evaluate("id=>RWDB.get('sessions',id)",workout_id)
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
        assert len(cardio)==2 and [z.get("hr") for z in cardio]==["146","155"]
        assert [z.get("dist") for z in cardio]==["0.3 mi","0.6 mi"]
        await expect(page.get_by_text("Distance covered from starting reading: 0.5 mi",exact=True)).to_be_visible()
        await expect(page.get_by_text("Avg. heart rate 146 bpm (entered)",exact=False)).to_be_visible()
        await expect(page.get_by_text("Avg. heart rate 155 bpm (entered)",exact=False)).to_be_visible()
        assert all(z["interval"]=={"work":30,"recovery":60} for z in cardio),cardio
        assert saved["prePost"]["cooldown"]["minutes"]==2
        projections=await page.evaluate("""id=>{
          const saved=window.__rw.state.SESS.find(s=>s.id===id);
          return [sessionText(saved),JSON.stringify(workoutReviewData(saved)),coachSystem('How was my workout?')];
        }""",workout_id)
        phases=("Warm-up: Planned 5 min · 1 min (reported performed)",
                "Cool-down: Planned 4 min · 2 min (reported performed)")
        for actual in phases:
            await expect(page.locator(".card",has=page.get_by_role("heading",name="Preparation and recovery",exact=True)).get_by_text(actual,exact=True)).to_be_visible()
        await expect(page.get_by_text("Round 3:",exact=False)).to_have_count(0)
        share=projections[0]
        assert all(actual in share.splitlines() for actual in phases),share
        assert "Avg. heart rate 146 bpm (entered)" in share and "Avg. heart rate 155 bpm (entered)" in share,share
        assert "Cumulative distance at this round 0.6 mi" in share and "Since previous round (work + recovery) 0.3 mi" in share,share
        assert "Distance covered from starting reading: 0.5 mi" in share and "Cool-down" in share and "Round 3:" not in share,share
        await page.get_by_role("button",name="Share workout",exact=True).click()
        await expect(page.locator("#shareText")).to_have_value(share)
        await page.locator("#sheet").get_by_role("button",name="Close",exact=True).click()
        assert all("Mixed route Turkey wrap" not in text and "coachIntake" not in text for text in [*projections,*live_payloads])
        assert await page.evaluate("day=>RWDB.get('meals',day)",today)==[food]

        # Use the real Nutrition UI after finishing, then ask for recorded
        # protein after a manual diary edit. No workout context or provider
        # call should be necessary to reflect the up-to-date total.
        await page.goto(BASE+"/#fuel")
        food_row=page.locator(".li").filter(has_text="Mixed route Turkey wrap")
        await expect(food_row).to_contain_text("Lunch · 1 saved portion")
        await expect(food_row).to_contain_text("Carbs not recorded")
        assert expected_note not in await page.locator("main").inner_text()
        await page.get_by_role("button",name="Manual entry",exact=True).first.click()
        for field,value in {"name":"Mixed journal yogurt","cal":"120","protein":"11","carbs":"8","fat":"0"}.items():
            await page.locator("#mf_"+field).fill(value)
        await page.locator('[data-act="saveManual"]').click()
        await expect(page.get_by_text("Mixed journal yogurt",exact=True)).to_be_visible()
        await page.goto(BASE+"/#coach")
        await page.locator("#coachIn").fill("How much protein did I log today?")
        await page.locator("#coachForm").get_by_role("button",name="Send",exact=True).click()
        answer=page.locator("#chat .msg.a").last
        await expect(answer).to_contain_text("Recorded protein today: 35 g from 2 of 2 saved food entries.")
        assert expected_note not in await answer.inner_text()
        assert await page.evaluate("id=>RWDB.get('sessions',id)",workout_id)==saved
    else:
        assert not second.get("feedback")
        actual=saved["exercises"][1]["sets"][0]
        assert float(actual["min"])==11.25, actual
    assert not await page.evaluate("()=>RWDB.get('kv','active')")
    if width==390:
        # Fresh local workouts in the same browser exercise explicit approval
        # and a concurrent edit without changing the mixed journey above.
        async def stage_station_move(workout_id):
            await page.evaluate("""async id=>{
              const station=(uid,name,exId,rest)=>({uid,name,exId,kind:'strength',
                target:{sets:1,reps:'8',rest},sets:[{id:uid+'-1',t:'n',w:'',r:'',u:'lb'}]});
              await RWDB.put('kv','active',{id,name:'Station handoff fixture',start:Date.now(),swaps:[],
                exercises:[station('lift','Barbell bench press','barbell-bench-press',30),
                  station('occupied','Dumbbell curl','dumbbell-curl',0),
                  station('later','Dumbbell shoulder press','dumbbell-shoulder-press',0)]});
            }""",workout_id)
            await page.goto(BASE+"/#train")
            await page.reload()
            start_guide=page.get_by_role("button",name="Guided Coach",exact=True)
            end_guide=page.get_by_role("button",name="End guidance",exact=True)
            await expect(start_guide.or_(end_guide)).to_be_visible()
            if await start_guide.is_visible():
                await start_guide.click()
                await page.locator("#guideSpoken").uncheck()
                await page.locator("#guideStart").click()
            await one_command("First set done: eight reps at 135 pounds, and it felt about right, but the next machine is occupied")
            await expect(status).to_contain_text("Feedback for this set: it felt about right")
            await one_command("confirm")
            station=page.get_by_role("region",name="Review occupied station",exact=True)
            await expect(station).to_contain_text("Move Dumbbell curl to the end")
            before=await page.evaluate("()=>RWDB.get('kv','active')")
            assert [row["uid"] for row in before["exercises"]]==["lift","occupied","later"]
            assert before["restEnd"]==await page.evaluate("()=>window.__rw.restEnd()")
            assert before["restEnd"]>await page.evaluate("()=>Date.now()")
            saved_set=before["exercises"][0]["sets"][0]
            assert (saved_set["r"],saved_set["w"],saved_set["done"],saved_set["feedback"]["note"])==("8","135",True,"it felt about right")
            return station,before

        station,before=await stage_station_move("station-approved")
        approve=station.get_by_role("button",name="Move this exercise",exact=True)
        await approve.evaluate("(button)=>{button.click();button.click();}")
        await expect(page.get_by_text("Moved Dumbbell curl to the end of this workout.",exact=True)).to_be_visible()
        await expect(station).to_have_count(0)
        after=await page.evaluate("()=>RWDB.get('kv','active')")
        assert after["exercises"]==[before["exercises"][0],before["exercises"][2],{**before["exercises"][1],"deferCount":1}],after
        assert after["restEnd"]==before["restEnd"]==await page.evaluate("()=>window.__rw.restEnd()")
        await page.reload()
        # The compact navigation can render a hidden duplicate label. Verify both
        # the actual exercise control and the rest dock's next-movement cue.
        await expect(page.get_by_role("button",name="Dumbbell shoulder press",exact=True)).to_be_visible()
        await expect(page.locator("#thumbbar .tb-info").get_by_text("Dumbbell shoulder press",exact=True)).to_be_visible()
        assert await page.evaluate("()=>RWDB.get('kv','active')")==after

        station,before=await stage_station_move("station-stale")
        competing=await page.evaluate("""async()=>{
          const fresh=await RWDB.get('kv','active');
          fresh.exercises[1].target.reps='12';
          await RWDB.put('kv','active',fresh);
          return fresh;
        }""")
        assert competing!=before and competing["restEnd"]==before["restEnd"]
        await station.get_by_role("button",name="Move this exercise",exact=True).click()
        await expect(page.get_by_text("I couldn’t move that exercise. Your logged set is unchanged.",exact=True)).to_be_visible()
        await expect(station).to_have_count(0)
        assert await page.evaluate("()=>RWDB.get('kv','active')")==competing
        assert await page.evaluate("()=>window.__rw.restEnd()")==before["restEnd"]
    assert posts==["/api/live-coach"] and not blocked and not errors,(posts,blocked,errors)
    await browser.close()
    nutrition=", offline food review and diary readback" if width==390 else ""
    print(f"PASS {width}px mixed guided recovery: exact set feedback, cardio, durable History{nutrition}; no provider call.")
async def paired_private_feedback_handoff(browser):
    """A recovered A1 answer stays with A1 after B1 becomes the latest set."""
    ctx=await browser.new_context(viewport={"width":390,"height":844},is_mobile=True,has_touch=True,service_workers="block")
    forbidden=[]
    async def local_only(route):
        url=route.request.url
        if not url.startswith(BASE+"/") or route.request.method!="GET":
            forbidden.append((route.request.method,url))
            return await route.abort()
        if url.endswith("/api/health"):
            return await route.fulfill(json={"ok":True,"ai":False,"passcode":False})
        await route.continue_()
    await ctx.route("**/*",local_only)
    await ctx.add_init_script("""window.pairBridge=[];window.RW_NATIVE={guidedCoach:true,platform:'ios'};
      window.ReactNativeWebView={postMessage:raw=>pairBridge.push(JSON.parse(raw))};""")
    page=await ctx.new_page()
    errors=[]
    page.on("pageerror",lambda e:errors.append(str(e)))
    await page.clock.install()
    await page.goto(BASE+"/#train")
    await page.wait_for_function("()=>!!window.__rw?.state.S")
    await page.evaluate("""async()=>{
      const s=(await RWDB.get('kv','state'))??window.__rw.state.S, now=Date.now();
      Object.assign(s.settings,{aiConsent:false,liveVoiceConsent:false,guideAutoStart:false,guideSpoken:false,
        guideEffort:false,guideConfirmationMic:false,deviceRoutineReadback:false,guidedWarmupOffer:false,automaticWorkoutReviews:false});
      await RWDB.put('kv','state',s);
      const row=id=>({id,t:'n',done:false,r:'',w:'',u:'lb'});
      await RWDB.put('kv','active',{id:'paired-private-feedback-handoff',name:'Paired training recovery',start:now-180000,swaps:[],
        exercises:[
          {uid:'pair-a',exId:'barbell-bench-press',kind:'strength',name:'Barbell bench press',group:'paired',
            target:{sets:2,reps:'8',rest:20},sets:[{...row('a1'),done:true,at:now-30000,r:'8',w:'135'},row('a2')]},
          {uid:'pair-b',exId:'barbell-bent-over-row',kind:'strength',name:'Barbell bent-over row',group:'paired',
            target:{sets:2,reps:'8',rest:40},sets:[row('b1'),row('b2')]}
        ]});
    }""")
    await page.reload()
    await page.get_by_role("button",name="Guided Coach",exact=True).click()
    await page.get_by_label("Speak workout cues",exact=True).uncheck()
    await page.get_by_role("button",name="Start guided workout",exact=True).click()
    status=page.locator("#guidedStatus")
    await expect(status).to_contain_text("Barbell bent-over row")
    read=lambda:page.evaluate("()=>Promise.all([RWDB.get('kv','active'),RWDB.all('sessions')])")
    before=await read()
    note="Hard near lockout on the bench. Private paired-workout note."
    await page.get_by_role("button",name="Talk to Coach",exact=True).first.click()
    panel=page.locator("#liveCoachText")
    await panel.fill("Save my last set feedback: "+note)
    await page.locator("#liveCoachSend").click()
    review=page.get_by_role("region",name="Review set feedback")
    await expect(review).to_contain_text("Barbell bench press, set 1")
    await expect(review).to_contain_text(note)
    assert await read()==before and not before[0].get("restEnd")
    await page.evaluate("""()=>{
      const writer=RWDB.compareAndPutActive;
      RWDB.compareAndPutActive=async(expected,draft)=>{
        if(draft?.exercises?.[0]?.sets?.[0]?.feedback)throw Error('fixture pre-commit write failure');
        return writer(expected,draft);
      };
    }""")
    await review.get_by_role("button",name="Save feedback",exact=True).click()
    await expect(page.locator("#liveCoachStatus")).to_contain_text("This feedback isn’t saved yet")
    assert await read()==before
    assert await page.evaluate("()=>!pairBridge.some(m=>m.type==='restStart'||m.type==='guidedListen')")
    await page.locator("#liveCoachClose").click()
    await page.reload()
    pending=page.get_by_role("button",name="Review Barbell bench press · Set 1",exact=True)
    await expect(pending).to_be_visible()
    await page.get_by_role("button",name="Resume Guided Coach",exact=True).click()
    await expect(status).to_contain_text("Barbell bent-over row")
    await page.get_by_role("button",name="Type check-in",exact=True).click()
    checkin=page.get_by_role("dialog",name="Coach check-in")
    await checkin.locator("#guideInput").fill("I did 8 reps at 95 pounds")
    await checkin.get_by_role("button",name="Send",exact=True).click()
    await expect(status).to_contain_text("Barbell bent-over row, set 1: 8 reps at 95 pounds")
    assert await read()==before
    await page.locator('[data-act="guideConfirm"]').click()
    await page.wait_for_function("async()=> (await RWDB.get('kv','active'))?.exercises[1].sets[0].done===true")
    b_saved=await read()
    b1=b_saved[0]["exercises"][1]["sets"][0]
    assert b_saved[0]["restEnd"]==b1["at"]+40000
    assert b_saved[0]["restSource"]=={"exercise":"pair-b","set":"b1","at":b1["at"]}
    assert b_saved[0]["exercises"][0]==before[0]["exercises"][0]
    await _finish_tap(page, page.locator('[data-act="finishW"]').first)
    editor=page.locator("#exerciseFeedbackForm")
    await expect(editor.locator("textarea")).to_have_value(note)
    assert await read()==b_saved
    await editor.get_by_role("button",name="Save feedback",exact=True).click()
    await page.wait_for_function("async()=>!!(await RWDB.get('kv','active'))?.exercises[0].sets[0].feedback")
    after=await read()
    saved_a1=after[0]["exercises"][0]["sets"][0]
    expected=before[0]["exercises"][0]["sets"][0]
    assert saved_a1["feedback"]["note"]==note
    assert {key:value for key,value in saved_a1.items() if key!="feedback"}==expected
    assert after[0]["exercises"][0]["sets"][1]==before[0]["exercises"][0]["sets"][1]
    assert after[0]["exercises"][1]==b_saved[0]["exercises"][1] and after[1]==before[1]
    assert after[0]["restEnd"]==b_saved[0]["restEnd"] and after[0]["restSource"]==b_saved[0]["restSource"]
    assert await page.evaluate("()=>pairBridge.filter(m=>m.type==='restStart').map(m=>m.seconds)")==[40]
    assert not await page.evaluate("()=>pairBridge.some(m=>m.type==='guidedListen')")
    await expect(pending).to_have_count(0)
    assert not forbidden and not errors,(forbidden,errors)
    await ctx.close()
    print("PASS offline pairing: recovering private A1 feedback after B1 leaves the exact pair rest and all other rows unchanged.")

async def natural_mixed_workout_finishes_in_history(browser, skip_cooldown=False, spoken=False):
    """Real Guided work, rest and natural cardio completion reach a confirmed cool-down and Share."""
    ctx=await browser.new_context(viewport={"width":390,"height":844},is_mobile=True,has_touch=True,
                                  service_workers="block",timezone_id="UTC")
    forbidden=[]
    async def local_only(route):
        url=route.request.url
        if not url.startswith(BASE+"/") or route.request.method!="GET":
            forbidden.append((route.request.method,url))
            return await route.abort()
        if url.endswith("/api/health"):
            return await route.fulfill(json={"ok":True,"ai":False,"passcode":False})
        return await route.continue_()
    await ctx.route("**/*",local_only)
    await ctx.add_init_script("""window.naturalMixedBridge=[];window.mixedSpoken=[];
      window.SpeechSynthesisUtterance=class {constructor(text){this.text=text}};
      speechSynthesis.getVoices=()=>[{name:'Installed fixture',localService:true,lang:'en-US',default:true}];
      speechSynthesis.speak=u=>{mixedSpoken.push(u.text);setTimeout(()=>u.onend?.(),20);};
      window.RW_NATIVE={guidedCoach:true,platform:'ios'};
      window.ReactNativeWebView={postMessage:raw=>naturalMixedBridge.push(JSON.parse(raw))};""")
    page=await ctx.new_page()
    page.set_default_timeout(8000)
    errors=[]
    page.on("pageerror",lambda error:errors.append(str(error)))
    await page.clock.install()
    await page.goto(BASE+"/#train")
    await page.wait_for_function("()=>!!window.__rw?.state.S")
    await page.evaluate("""async spoken=>{
      const s=(await RWDB.get('kv','state'))??window.__rw.state.S;
      Object.assign(s.settings,{units:'lb',aiConsent:false,liveVoiceConsent:false,guideAutoStart:false,
        guideSpoken:false,guideEffort:false,guideHeartRate:false,guideConfirmationMic:spoken,guideCardio:true,
        deviceVoiceFallback:spoken,deviceRoutineReadback:spoken,coachMicMuted:false,
        intervalCountdown:false,sound:false,automaticWorkoutReviews:false,announceRecords:false});
      await RWDB.put('kv','state',s);
      await RWDB.put('kv','active',{id:'natural-mixed-finish',name:'Natural mixed Guided workout',start:Date.now()-120000,
        phaseTargets:{version:1,warmup:1,cooldown:2},swaps:[],exercises:[
          {uid:'bench',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',target:{sets:1,reps:'8',rest:30},
            sets:[{id:'bench-actual',t:'n',done:false,w:'',u:'lb',r:''}]},
          {uid:'bike',exId:'spin-bike-intervals',name:'Spin bike',kind:'cardio',target:{sets:spoken?2:1,reps:'30 s hard',rest:60},
            sets:[{id:'true-round',t:'n',done:false,min:'',dist:''},...(spoken?[{id:'second-round',t:'n',done:false,min:'',dist:''}]:[])]}
        ]});
    }""",spoken)
    await page.reload()
    await page.get_by_role("button",name="Guided Coach",exact=True).click()
    await page.get_by_label("Speak workout cues",exact=True).set_checked(spoken)
    await page.get_by_label("Ask how each completed exercise felt",exact=True).uncheck()
    await page.get_by_label("Ask for my heart rate during cardio",exact=True).uncheck()
    await page.get_by_role("button",name="Start guided workout",exact=True).click()
    status=page.locator("#guidedStatus")
    confirm=page.locator('[data-act="guideConfirm"]')
    read=lambda:page.evaluate("()=>Promise.all([RWDB.get('kv','active'),RWDB.all('sessions')])")
    async def prepare(words,text):
        before=await read()
        await page.get_by_role("button",name="Type check-in",exact=True).click()
        view=page.get_by_role("dialog",name="Coach check-in")
        await view.locator("#guideInput").fill(words)
        await view.get_by_role("button",name="Send",exact=True).click()
        await expect(status).to_contain_text(re.compile(re.escape(text),re.I))
        await expect(confirm).to_be_visible()
        assert await read()==before, "a review is not a write"

    captures=lambda:page.evaluate("()=>naturalMixedBridge.filter(m=>m.type==='guidedListen').map(m=>m.id)")
    async def deliver(id,text):
        await page.evaluate("([id,text])=>dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text}}))",[id,text])
    async def spoken_review(words, approval, review_text):
        before=await read()
        previous=len(await captures())
        await page.evaluate("()=>dispatchEvent(new Event('rw-guided-wake'))")
        await page.wait_for_function("n=>naturalMixedBridge.filter(m=>m.type==='guidedListen').length===n",arg=previous+1)
        request=(await captures())[-1]
        await deliver(request,words)
        await page.wait_for_function("line=>mixedSpoken.some(x=>x.includes(line))",arg=review_text)
        await page.clock.run_for(450)
        await page.wait_for_function("n=>naturalMixedBridge.filter(m=>m.type==='guidedListen').length===n",arg=previous+2)
        answer=(await captures())[-1]
        assert request!=answer and await read()==before
        await deliver(request,approval)
        assert await read()==before
        await deliver(answer,approval)
        await deliver(answer,approval)

    await expect(status).to_contain_text("planned warm-up")
    if spoken:
        await spoken_review("Start a one-minute warm-up timer","confirm","Start a 1-minute warm-up timer? Confirm or cancel.")
        await page.wait_for_function("async()=> (await RWDB.get('kv','active'))?.phaseTimer?.phase==='warmup'")
        timed=(await read())[0]
        assert timed["phaseTimer"]["target"]==60 and not (timed.get("prePost") or {}).get("warmup")
        capture_count=len(await captures())
        left=await page.evaluate("()=>window.__rw.state.ACTIVE.phaseTimer.startedAt+60000-Date.now()")
        await page.clock.fast_forward(left+500)
        await page.clock.run_for(1800)
        await expect(status).to_contain_text("Warm-up timer’s up")
        await page.wait_for_function("()=>mixedSpoken.filter(x=>x.includes('Warm-up timer’s up')).length===1")
        assert len(await captures())==capture_count and await read()==[timed,[]], "timer alone never logs or starts listening"
        await spoken_review("Review warm-up time","confirm","Review elapsed warm-up time? Nothing will be logged yet.")
        await page.wait_for_function("async()=> (await RWDB.get('kv','active'))?.phaseTimer?.status==='review'")
        assert not ((await read())[0].get("prePost") or {}).get("warmup")
        await spoken_review("Log warm-up for one minute","confirm","of warm-up as completed? Confirm or cancel.")
    else:
        await prepare("Log warm-up for one minute","Confirm or cancel")
        await confirm.click()
    await expect(page.locator("#view:has([data-phase-card])")).to_contain_text("Warm-up: 1 min")
    if spoken:
        await spoken_review("First set done: eight reps at one hundred thirty-five pounds, then rest for ten seconds",
                            "confirm this set and rest","set 1: 8 reps at 135 lb. Start one 10-second rest timer?")
    else:
        await prepare("First set done: 8 reps at 135 pounds, then rest for 10 seconds","10-second rest timer")
        await confirm.click()
    await page.wait_for_function("async()=> (await RWDB.get('kv','active'))?.exercises[0].sets[0].done===true")
    await expect(status).to_contain_text("Started one 10-second rest timer.")
    rested=await read()
    a1=rested[0]["exercises"][0]["sets"][0]
    assert rested[0]["restEnd"]-a1["at"]==10000
    assert rested[0]["restSource"]=={"exercise":"bench","set":"bench-actual","at":a1["at"]}
    await page.clock.fast_forward((await page.evaluate("()=>window.__rw.restEnd()-Date.now()"))+500)
    await expect(status).to_contain_text("Next up, Spin bike")
    if spoken:
        await spoken_review("start the planned intervals","confirm these intervals","30 seconds work and 60 seconds recovery")
        await page.wait_for_function("()=>window.__rw.state.ACTIVE.interval?.phase==='work'")
    else:
        await page.locator("#ex-bike").get_by_role("button",name="Start intervals",exact=True).click()
    # The manual start is an asynchronous IndexedDB compare-and-put; wait for
    # both the exact persisted and mounted clock before advancing test time.
    await page.wait_for_function("""async()=>{
      const live=window.__rw.state.ACTIVE?.interval, saved=(await RWDB.get('kv','active'))?.interval;
      return !!live&&live.phase==='work'&&JSON.stringify(live)===JSON.stringify(saved);
    }""")
    remaining=lambda:page.evaluate("()=>window.__rw.state.ACTIVE.interval.end-Date.now()")
    await page.clock.fast_forward((await remaining())+500)
    await page.wait_for_function("()=>window.__rw.state.ACTIVE.interval?.phase==='recovery'")
    await page.clock.fast_forward((await remaining())+500)
    if spoken:
        await page.wait_for_function("()=>window.__rw.state.ACTIVE.interval?.phase==='work'")
        await page.clock.fast_forward((await remaining())+500)
        await page.wait_for_function("()=>window.__rw.state.ACTIVE.interval?.phase==='recovery'")
        await page.clock.fast_forward((await remaining())+500)
    await expect(page.locator("#cardioCompletion")).to_contain_text("Cardio intervals complete and logged.")
    await expect(status).to_contain_text("planned cool-down")
    await expect(status).to_contain_text("2 minutes")
    pending_cooldown=await read()
    assert not pending_cooldown[0].get("interval") and not pending_cooldown[0].get("phaseTimer")
    assert not pending_cooldown[0]["prePost"].get("cooldown") and pending_cooldown[1]==[]
    if spoken:
        await spoken_review("Log cool-down for two minutes","confirm","Log 2 minutes of cool-down as completed? Confirm or cancel.")
    else:
        await prepare("Skip cool-down" if skip_cooldown else "Log cool-down for two minutes","Confirm or cancel")
        await confirm.click()
    await expect(page.locator("#view:has([data-phase-card])")).to_contain_text(
        "Cool-down: skipped" if skip_cooldown else "Cool-down: 2 min")
    exact_before_finish=(await read())[0]["exercises"]
    if spoken:
        await spoken_review("Finish workout","confirm","Finish the workout and save your logged sets? Confirm or cancel.")
    else:
        await prepare("Finish workout","Finish the workout and save your logged sets?")
        await confirm.click()
    recap=page.locator("#sheet")
    await expect(recap.get_by_role("heading",name="Workout complete",exact=True)).to_be_visible()
    await expect(recap.locator(".kpi").filter(has_text="Working strength sets")).to_have_text(re.compile(r"^1\s*Working strength sets$"))
    await expect(recap.locator(".kpi").filter(has_text="Measured cardio entries")).to_have_text(re.compile(rf"^{2 if spoken else 1}\s*Measured cardio entries$"))
    await recap.get_by_role("link",name="View session",exact=True).click()
    await expect(page.get_by_role("heading",name="Natural mixed Guided workout",exact=True)).to_be_visible()
    await page.reload()
    await expect(page.get_by_role("heading",name="Natural mixed Guided workout",exact=True)).to_be_visible()
    await expect(page.get_by_text("Round time 1:30",exact=False).first).to_be_visible()
    await expect(page.locator(".fp-tile").filter(has_text="Working strength sets")).to_have_text(re.compile(r"^1\s*Working strength sets$"))
    await expect(page.locator(".fp-tile").filter(has_text="Measured cardio entries")).to_have_text(re.compile(rf"^{2 if spoken else 1}\s*Measured cardio entries$"))
    await page.get_by_role("button",name="Share workout",exact=True).click()
    share=await page.locator("#shareText").input_value()
    cooldown="Cool-down: Planned 2 min · "+("skipped" if skip_cooldown else "2 min (reported performed)")
    for line in ("Barbell bench press","Set 1: 135 lb","8 reps","Round 1: Work 0:30","Recovery 1:00","Round time 1:30",
                 "Warm-up: Planned 1 min · 1 min (reported performed)",cooldown):
        assert line in share,share
    active,sessions=await read()
    assert not active and len(sessions)==1
    _,saved=sessions[0]
    assert saved["id"]=="natural-mixed-finish" and saved["setCount"]==(3 if spoken else 2) and saved["volumeLb"]==1080
    assert [e["sets"] for e in saved["exercises"]]==[e["sets"] for e in exact_before_finish]
    assert saved["prePost"]["cooldown"]["status"]==("skipped" if skip_cooldown else "performed")
    review=await page.evaluate("saved=>workoutReviewData(saved)",saved)
    assert (review["workingSets"],review["cardioEntries"],review["otherWorkoutEntries"])==(1,2 if spoken else 1,0)
    assert "loggedEntries" not in review
    assert saved["exercises"][0]["sets"][0]["id"]=="bench-actual"
    rounds=saved["exercises"][1]["sets"]
    assert [row["id"] for row in rounds]==(["true-round","second-round"] if spoken else ["true-round"])
    for row in rounds:
        assert row["interval"]=={"work":30,"recovery":60}
        assert not row.get("hr") and not row.get("dist")
    assert not saved.get("restEnd") and not saved.get("phaseTimer")
    if not spoken: assert not await captures()
    if skip_cooldown:
        # Old aggregate-only logs are useful, but don't fabricate a split.
        await page.evaluate("""async()=>{
          const start=Date.now()-86400000;
          await RWDB.put('sessions','legacy-count',{id:'legacy-count',name:'Old count only',
            source:'past-workout',start,end:start+360000,exercises:[],setCount:7,volumeLb:0,prs:[]});
        }""")
        await page.goto(BASE+"/#session/legacy-count")
        await page.reload()
        await expect(page.get_by_role("heading",name="Old count only",exact=True)).to_be_visible()
        await expect(page.locator(".fp-tile").filter(has_text="Logged entries")).to_have_text(re.compile(r"^7\s*Logged entries$"))
        await expect(page.get_by_text("Working strength sets",exact=True)).to_have_count(0)
        await expect(page.get_by_text("Measured cardio entries",exact=True)).to_have_count(0)
        legacy=await page.evaluate("async()=>workoutReviewData(await RWDB.get('sessions','legacy-count'))")
        assert legacy["loggedEntries"]==7 and "workingSets" not in legacy and "cardioEntries" not in legacy
    assert not forbidden and not errors,(forbidden,errors)
    await ctx.close()
    print("PASS natural mixed Guided journey: warm-up, exact set/rest, full interval, cool-down, Finish, History and Share.")

async def main():
    async with async_playwright() as pw:
        for width in (320, 390, 430):
            await scenario(pw,width)
        browser=await pw.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        await paired_private_feedback_handoff(browser)
        await natural_mixed_workout_finishes_in_history(browser)
        await natural_mixed_workout_finishes_in_history(browser,spoken=True)
        await natural_mixed_workout_finishes_in_history(browser,skip_cooldown=True)
        await browser.close()

asyncio.run(main())
