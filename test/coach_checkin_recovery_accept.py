"""An interrupted set check-in can be retried after rest, without a provider call."""
import asyncio
import os

from playwright.async_api import async_playwright, expect

async def _finish_tap(pg, button):
    """Tap Finish; if the early-finish confirmation (#942) opens, confirm it. Otherwise behaves as before."""
    await button.click()
    confirm = pg.locator('#sheet [data-act="finishW"][data-confirmed="1"]')
    try: await confirm.wait_for(state="visible", timeout=1200)
    except Exception: return
    await confirm.click()


BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
CHROMIUM = os.environ.get("REPWRIGHT_CHROMIUM")

async def paired_automatic_feedback(browser):
    ctx=await browser.new_context(service_workers="block")
    unexpected=[]
    async def local_only(route):
        request=route.request
        if not request.url.startswith(BASE+"/") or request.method!="GET":
            unexpected.append(request.url)
            return await route.abort()
        if request.url.split("?")[0].endswith("/api/health"):
            return await route.fulfill(json={"ok":True,"ai":False})
        return await route.continue_()
    await ctx.route("**/*",local_only)
    await ctx.add_init_script("""window.__bridge=[];window.__utterances=[];
      window.RW_NATIVE={guidedCoach:true,platform:'ios'};
      window.ReactNativeWebView={postMessage:raw=>__bridge.push(JSON.parse(raw))};
      window.SpeechSynthesisUtterance=class{constructor(text){this.text=text}};
      Object.defineProperty(window,'speechSynthesis',{value:{
        getVoices(){return [{name:'Fixture local',lang:'en-US',localService:true}]},
        cancel(){},speak(u){__utterances.push(u.text);queueMicrotask(()=>u.onend?.());}
      }});""")
    page=await ctx.new_page()
    await page.goto(BASE)
    await page.get_by_role("button",name="Start blank workout",exact=True).wait_for()
    await page.evaluate("""async()=>{
      const s=window.__rw.state.S;
      Object.assign(s.settings,{restDefault:90,guideAutoStart:false,guideQuiet:false,
        guideSpoken:true,midWorkoutFeedback:true,guideEffort:true,guideEachSetFeedback:true,deviceRoutineReadback:true,deviceVoiceFallback:true,
        automaticWorkoutReviews:false,coachMicMuted:false,aiConsent:false});
      await RWDB.put('kv','state',s);
    }""")
    await page.reload()
    await page.get_by_role("button",name="Start blank workout",exact=True).click()
    await page.get_by_role("button",name="Add exercise",exact=True).click()
    await page.locator("#pickSafe").uncheck()
    await page.locator("#pickQ").fill("Barbell bench press")
    await page.locator('#pickList [data-pick="barbell-bench-press"]').first.click()
    await page.get_by_role("button",name="Add set",exact=True).click()
    await page.get_by_role("button",name="Add set",exact=True).click()
    await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
    await page.locator("#guideEffort").check()
    await page.locator("#guideEachSetFeedback").check()
    await page.locator("#guideSpoken").check()
    await page.locator("#guideStart").click()
    active=lambda: page.evaluate("()=>RWDB.get('kv','active')")
    await page.evaluate("""()=>{
      const write=RWDB.compareAndPutActive;
      window.__pairWrites=[];
      RWDB.compareAndPutActive=async(expected,draft,options)=>{
        if(typeof options?.lease==='function'){
          __pairWrites.push(draft);
          await new Promise(resolve=>{window.releasePairedFeedback=resolve;});
        }
        return write(expected,draft,options);
      };
    }""")
    for index,words in enumerate(["This set felt hard, and I had eleven reps left",
                                  "This set felt hard, and I had zero reps left"]):
        for col,value in [("w","135"),("r","8")]:
            await page.locator(f'input[data-in="{col}"][data-ei="0"][data-si="{index}"]').fill(value)
        await page.locator(f'[data-act=doneSet][data-ei="0"][data-si="{index}"]').click()
        await page.wait_for_function("n=>__bridge.filter(m=>m.type==='guidedListen').length===n",arg=index+1,timeout=3000)
        assert "How did that set feel" in await page.evaluate("()=>__utterances.at(-1)")
        previous=await active()
        await page.evaluate("""text=>{
          const id=__bridge.findLast(m=>m.type==='guidedListen').id;
          dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text}}))
        }""",words)
        status=page.locator("#guidedStatus")
        if index==0:
            await expect(status).to_contain_text("Nothing was saved",timeout=2000)
            assert await active()==previous
        else:
            await page.wait_for_function("()=>typeof window.releasePairedFeedback==='function'")
            assert await active()==previous
            assert not await page.evaluate("()=>__utterances.some(line=>/feedback saved/i.test(line))")
            await page.evaluate("()=>releasePairedFeedback()")
            await expect(status).to_contain_text("0 reps in reserve",timeout=2000)
            await page.wait_for_function("()=>__utterances.filter(line=>line.toLowerCase()==='feedback saved.').length===1",timeout=3000)
            saved=await active()
            assert saved["restEnd"]==previous["restEnd"] and saved["restSource"]==previous["restSource"]
            row=saved["exercises"][0]["sets"][index]
            assert row["feedback"]["effort"]=="hard" and row["rir"]==0 and not row["feedback"]["note"],row
            assert await page.evaluate("()=>__pairWrites.length")==1
            assert saved["exercises"][0]["sets"][0]==previous["exercises"][0]["sets"][0]
            assert await page.evaluate("()=>__bridge.filter(m=>m.type==='guidedListen').length")==2
    assert not unexpected,unexpected
    await ctx.close()

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=CHROMIUM)
        ctx = await browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True, service_workers="block")
        requests = []
        async def route(r):
            url = r.request.url
            if not url.startswith(BASE + "/"):
                return await r.abort()
            if url.split("?")[0].endswith("/api/health"):
                return await r.fulfill(json={"ok": True, "ai": False})
            if "/api/" in url:
                requests.append(url)
                return await r.abort()
            return await r.continue_()
        await ctx.route("**/*", route)
        await ctx.add_init_script("""window.__mic = []; window.RW_NATIVE = {guidedCoach:true};
          window.ReactNativeWebView = {postMessage:m=>window.__mic.push(JSON.parse(m))};""")
        page = await ctx.new_page()
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        await page.clock.install()
        await page.goto(BASE)
        await page.get_by_role("button", name="Start blank workout", exact=True).wait_for()
        await page.evaluate("""async () => {
          const s = window.__rw.state.S;
          s.settings.restDefault = 12;
          s.settings.automaticWorkoutReviews = false;
          await RWDB.put('kv','state',s);
        }""")
        await page.reload()
        await page.get_by_role("button", name="Start blank workout", exact=True).click()
        await page.get_by_role("button", name="Add exercise", exact=True).click()
        await page.locator("#pickSafe").uncheck()
        await page.locator("#pickQ").fill("Barbell bench press")
        await page.locator('#pickList [data-pick="barbell-bench-press"]').first.click()
        await page.get_by_role("button",name="Add set",exact=True).click()
        await page.get_by_role("button",name="Add set",exact=True).click()
        await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
        await page.locator("#guideEffort").check()
        await page.locator("#guideEachSetFeedback").check()
        await page.locator("#guideSpoken").uncheck()
        await page.locator("#guideStart").click()

        def done(n):
            return page.locator(f'[data-act=doneSet][data-ei="0"][data-si="{n}"]')

        async def voice_id():
            await page.get_by_role("button", name="Voice check-in",exact=True).click()
            return await page.evaluate("()=>__mic.findLast(m=>m.type==='guidedListen').id")

        async def late_result(ident, words):
            await page.evaluate("""([id,text])=>dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text}}))""",[ident,words])

        async def bridge_count(kind):
            return await page.evaluate("type=>__mic.filter(m=>m.type===type).length",kind)

        async def move_tab(name, route):
            # The tab bar steps aside during a workout; elsewhere the tabs are there.
            if await page.locator("body.in-workout").count(): await page.evaluate("r=>{location.hash=r}",route)
            else: await page.get_by_role("link",name=name,exact=True).last.click()
            await expect(page).to_have_url(BASE+"/#"+route)

        # A still-active workout does not authorize a microphone callback from
        # an abandoned Train visit, even if the athlete returns immediately.
        original = await page.evaluate("()=>RWDB.get('kv','active')")
        stale_voice = await voice_id()
        stops = await bridge_count("guidedStop")
        await move_tab("Progress","progress")
        await page.wait_for_function("count=>__mic.filter(m=>m.type==='guidedStop').length>count",arg=stops,timeout=2000)
        await late_result(stale_voice, "First set done: eight reps at 135 pounds")
        listen_count = await bridge_count("guidedListen")
        await move_tab("Plan","train")
        await expect(page.locator("#guidedStatus")).to_contain_text("Mic off.")
        await late_result(stale_voice, "First set done: eight reps at 135 pounds")
        await expect(page.locator('[data-act="guideConfirm"]')).to_have_count(0)
        assert await bridge_count("guidedListen") == listen_count
        assert await page.evaluate("()=>RWDB.get('kv','active')") == original
        assert not requests, requests
        new_voice = await voice_id()
        assert new_voice != stale_voice
        await late_result(new_voice, "First set done: eight reps at 135 pounds")
        await expect(page.locator('[data-act="guideConfirm"]')).to_be_visible()
        await expect(page.locator("#guidedStatus")).to_contain_text("Confirm or cancel.")
        assert await page.evaluate("()=>RWDB.get('kv','active')") == original
        await page.locator('[data-act="guideCancel"]').click()

        for col, value in [("w","135"),("r","8")]:
            await page.locator(f'input[data-in="{col}"][data-ei="0"][data-si="0"]').fill(value)
        await done(0).click()
        stale_feedback = await voice_id()
        stops = await bridge_count("guidedStop")
        before_feedback = await page.evaluate("()=>RWDB.get('kv','active')")
        await move_tab("Progress","progress")
        await page.wait_for_function("count=>__mic.filter(m=>m.type==='guidedStop').length>count",arg=stops,timeout=2000)
        await move_tab("Plan","train")
        await late_result(stale_feedback, "Too easy")
        assert await page.evaluate("()=>RWDB.get('kv','active')") == before_feedback
        assert not requests, requests
        await page.get_by_role("button", name="Talk to Coach").first.click()
        question = page.locator("#liveCoachFeedbackQuestion")
        status = page.locator("#liveCoachStatus")
        await expect(question).to_contain_text("How did that set feel")
        await expect(question).to_contain_text("Set 1 feedback")
        await page.locator("#liveCoachFeedbackSpeak").click()
        await page.evaluate("""() => { const {id} = __mic.findLast(m => m.type === 'guidedListen');
          dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id, notice:'Voice interrupted.'}})); }""")
        await expect(status).to_contain_text("No feedback was saved")
        assert not await page.evaluate("async () => (await RWDB.get('kv','active')).exercises[0].sets[0].feedback || null")
        await page.clock.fast_forward(13000)
        await expect(status).to_contain_text("Rest is over")
        await expect(question).to_contain_text("How did that set feel")

        await page.locator("#liveCoachText").fill("Good morning")
        await page.locator("#liveCoachSend").click()
        await expect(status).to_contain_text("General questions need an internet connection")
        assert not await page.evaluate("async () => (await RWDB.get('kv','active')).exercises[0].sets[0].feedback || null")
        await page.locator("#liveCoachText").fill("About right")
        await page.locator("#liveCoachSend").click()
        await expect(status).to_contain_text("Saved feedback for Barbell bench press, set 1.")
        saved = await page.evaluate("async () => (await RWDB.get('kv','active')).exercises[0].sets")
        assert saved[0]["feedback"]["effort"] == "right" and saved[0]["feedback"]["note"] == "About right"
        assert not saved[1].get("feedback")
        assert not await page.evaluate("() => sessionStorage.getItem('beyondrep.set-feedback-retry.v1')")
        assert not requests, requests
        await page.locator("#liveCoachClose").click()
        await expect(page.locator("[data-set-feedback]")).to_contain_text("About right")
        await page.reload()
        await expect(page.locator("[data-set-feedback]")).to_contain_text("About right")

        # A failed local save cannot claim success, and the same check-in remains retryable.
        for col, value in [("w","135"),("r","7")]:
            await page.locator(f'input[data-in="{col}"][data-ei="0"][data-si="1"]').fill(value)
        await done(1).click()
        await page.get_by_role("button", name="Talk to Coach").first.click()
        await expect(question).to_contain_text("How did that set feel")
        await page.evaluate("() => { window.__putActive = RWDB.compareAndPutActive; RWDB.compareAndPutActive = async () => { throw Error('test write failure'); }; }")
        await page.locator("#liveCoachFeedbackSpeak").click()
        await page.evaluate("""() => { const {id}=__mic.findLast(m=>m.type==='guidedListen');
            dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text:'Last two reps slowed down'}})); }""")
        await expect(status).to_contain_text("Couldn’t save your feedback")
        await expect(status).to_contain_text("Your answer is still here to edit or retry")
        draft=page.locator("#liveCoachFeedbackText")
        await expect(draft).to_have_value("Last two reps slowed down")
        assert not await page.evaluate("async () => (await RWDB.get('kv','active')).exercises[0].sets[1].feedback || null")
        # Retrying with storage still down keeps the typed edit; no second dictation.
        await draft.fill("Last two reps slowed down near lockout.")
        retry = page.locator("#liveCoachFeedbackSave")
        await retry.click()
        # The previous retry message may still be visible while Coach checks
        # whether the second attempted write actually reached storage.
        await expect(retry).to_be_enabled()
        await expect(status).to_contain_text("Your answer is still here to edit or retry")
        await expect(draft).to_have_value("Last two reps slowed down near lockout.")
        # Leaving the foreground shuts down listening, not the exact recognized retry draft.
        await page.evaluate("""() => {
            Object.defineProperty(document,'hidden',{configurable:true,get:()=>true});
            document.dispatchEvent(new Event('visibilitychange'));
        }""")
        await expect(draft).to_be_hidden()
        await page.evaluate("""() => {
            delete document.hidden;
            document.dispatchEvent(new Event('visibilitychange'));
        }""")
        await expect(draft).to_have_value("Last two reps slowed down near lockout.")
        await expect(question).to_contain_text("Unsaved answer")
        # A closed panel is recoverable from the set card or by opening Coach again.
        await page.locator("#liveCoachClose").click()
        await page.clock.fast_forward(13000)
        pending = page.get_by_role("button",name="Review Barbell bench press · Set 2",exact=True)
        await expect(pending).to_be_visible()
        await page.get_by_role("button", name="Talk to Coach").first.click()
        await page.locator("#liveCoachText").fill("Finish workout")
        await page.locator("#liveCoachSend").click()
        await expect(status).to_contain_text("There’s unsaved set feedback in Plan")
        await page.locator("#liveCoachClose").click()
        await _finish_tap(page, page.locator('[data-act=finishW]').first)
        await expect(page.locator("#exerciseFeedbackForm textarea")).to_have_value("Last two reps slowed down near lockout.")
        assert not await page.evaluate("async () => (await RWDB.all('sessions')).length")
        await page.locator("#exerciseFeedbackForm").get_by_role("button",name="Cancel",exact=True).click()
        await pending.click()
        await expect(page.locator("#exerciseFeedbackForm textarea")).to_have_value("Last two reps slowed down near lockout.")
        await page.locator("#exerciseFeedbackForm").get_by_role("button",name="Cancel",exact=True).click()
        latest = page.get_by_role("button",name="How the set felt",exact=True)
        await latest.click()
        editor=page.locator("#exerciseFeedbackForm")
        await expect(editor.get_by_role("status")).to_contain_text("it wasn’t saved")
        await expect(editor.locator("textarea")).to_have_value("Last two reps slowed down near lockout.")
        await editor.get_by_role("button",name="Cancel",exact=True).click()
        await page.get_by_role("button", name="Talk to Coach").first.click()
        await expect(draft).to_have_value("Last two reps slowed down near lockout.")
        await page.evaluate("() => { RWDB.compareAndPutActive = window.__putActive; }")
        await expect(question).to_contain_text("How did that set feel")
        await page.locator("#liveCoachFeedbackSave").click()
        await expect(status).to_contain_text("Saved feedback for Barbell bench press, set 2.")
        await expect(pending).to_have_count(0)
        second = await page.evaluate("async () => (await RWDB.get('kv','active')).exercises[0].sets[1].feedback")
        assert second["note"] == "Last two reps slowed down near lockout." and second["effort"] == ""
        assert not requests, requests
        await page.locator("#liveCoachClose").click()
        await page.clock.fast_forward(13000)
        await page.get_by_role("button", name="How the set felt", exact=True).click()
        await expect(page.locator("#exerciseFeedbackForm textarea")).to_have_value("Last two reps slowed down near lockout.")
        await expect(page.locator("#discardSetFeedbackDraft")).to_have_count(0)
        await page.locator("#exerciseFeedbackForm textarea").fill("Too hard after rep six")
        await page.get_by_role("button", name="Save feedback", exact=True).click()
        await expect(page.locator("[data-set-feedback]").nth(1)).to_contain_text("after rep six")

        for col, value in [("w","135"),("r","6")]:
            await page.locator(f'input[data-in="{col}"][data-ei="0"][data-si="2"]').fill(value)
        await done(2).click()
        await page.clock.fast_forward(13000)
        await page.get_by_role("button", name="How the set felt", exact=True).click()
        await page.get_by_role("button", name="Answer by voice", exact=True).click()
        await page.evaluate("""() => { const {id}=__mic.findLast(m=>m.type==='guidedListen');
            // Simulate the page reloading before persistence can report success or failure.
            RWDB.compareAndPutActive = async () => { window.__saveStarted = true; await new Promise(()=>{}); };
            dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text:'I slowed down before lockout'}})); }""")
        await page.wait_for_function("() => window.__saveStarted === true")
        third_draft=page.get_by_role("button",name="Review Barbell bench press · Set 3",exact=True)
        assert "I slowed down before lockout" in await page.evaluate("() => sessionStorage.getItem('beyondrep.set-feedback-retry.v1') || ''")
        await expect(third_draft).to_have_count(0)
        # The draft still isn't part of the workout, but survives a real reload of this tab.
        assert not await page.evaluate("async () => (await RWDB.get('kv','active')).exercises[0].sets[2].feedback || null")
        other = await ctx.new_page()
        await other.goto(BASE + "/#train")
        await expect(other.locator('[data-act="finishW"]').first).to_be_visible()
        await expect(other.get_by_text("Unsaved set feedback",exact=True)).to_have_count(0)
        await other.close()
        await page.reload()
        await expect(third_draft).to_be_visible()
        await _finish_tap(page, page.locator('[data-act=finishW]').first)
        await expect(editor.locator("textarea")).to_have_value("I slowed down before lockout")
        await expect(editor.get_by_role("status")).to_contain_text("it wasn’t saved")
        assert not await page.evaluate("async () => (await RWDB.all('sessions')).length")
        await editor.get_by_role("button",name="Discard unsaved answer",exact=True).click()
        await page.reload()
        await expect(page.locator('[data-act="finishW"]').first).to_be_visible()
        await expect(third_draft).to_have_count(0)
        assert not await page.evaluate("async () => (await RWDB.get('kv','active')).exercises[0].sets[2].feedback || null")
        assert not await page.evaluate("() => sessionStorage.getItem('beyondrep.set-feedback-retry.v1')")
        await page.get_by_role("button", name="How the set felt", exact=True).click()
        await expect(editor.locator("textarea")).to_have_value("")
        await page.get_by_role("button", name="Answer by voice", exact=True).click()
        await page.evaluate("""() => { const {id}=__mic.findLast(m=>m.type==='guidedListen');
            dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text:'Grip slipped on the last rep'}})); }""")
        await expect(page.locator("#guidedStatus")).to_contain_text("Saved feedback for Barbell bench press, set 3.")
        await expect(page.locator("[data-set-feedback]").nth(2)).to_contain_text("Grip slipped on the last rep")
        await _finish_tap(page, page.locator('[data-act=finishW]').first)
        await page.wait_for_function("async () => (await RWDB.all('sessions')).some(s=>s[1].exercises?.[0]?.sets[1]?.feedback?.effort === 'hard')")
        sid = await page.evaluate("async () => (await RWDB.all('sessions')).find(s=>s[1].exercises?.[0]?.sets[1]?.feedback?.effort === 'hard')[1].id")
        await page.goto(BASE + "/#session/" + sid)
        await expect(page.locator("[data-set-feedback]").first).to_contain_text("About right")
        await expect(page.locator("[data-set-feedback]").nth(1)).to_contain_text("Too hard after rep six")
        await expect(page.locator("[data-set-feedback]").nth(2)).to_contain_text("Grip slipped on the last rep")
        # Muting during recognition must stop the mic but leave the exact
        # question available for an explicit typed answer, including free text.
        await page.evaluate("""async () => {
            const s = window.__rw.state.S;
            Object.assign(s.settings,{guideAutoStart:false,guideQuiet:false,coachMicMuted:false,restDefault:60});
            await RWDB.put('kv','state',s);
            await RWDB.put('kv','active',{id:'mute-fixture',name:'Muted check-in',start:Date.now(),swaps:[],
              exercises:[{uid:'bench',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',
                target:{sets:2,reps:8,rest:60},sets:[{id:'one',t:'n'},{id:'two',t:'n'},{id:'three',t:'n'}]}]});
        }""")
        await page.goto(BASE + "/#train")
        await page.reload()
        await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
        await page.locator("#guideEffort").check()
        await page.locator("#guideEachSetFeedback").check()
        await page.locator("#guideSpoken").uncheck()
        await page.locator("#guideStart").click()
        for col,value in [("w","115"),("r","8")]:
            await page.locator(f'input[data-in="{col}"][data-ei="0"][data-si="0"]').fill(value)
        await done(0).click()
        guided=page.locator("#guidedStatus")
        await expect(guided).to_contain_text("How did that set feel")
        await page.get_by_role("button",name="Voice check-in",exact=True).click()
        await expect(guided).to_contain_text("Listening for your feedback")
        await page.get_by_role("button",name="Mute microphone",exact=True).click()
        assert (await page.evaluate("()=>__mic.at(-1).type"))=="guidedStop"
        await expect(page.get_by_role("button",name="Voice check-in",exact=True)).to_have_count(0)
        await page.evaluate("""() => {const {id}=__mic.findLast(m=>m.type==='guidedListen');
            dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text:'Too easy'}}));
            dispatchEvent(new Event('rw-guided-wake'));
        }""")
        assert not (await page.evaluate("async()=>(await RWDB.get('kv','active')).exercises[0].sets[0].feedback"))
        assert (await page.evaluate("()=>__mic.filter(m=>m.type==='guidedListen').length"))==1
        await page.get_by_role("button",name="Type check-in",exact=True).click()
        sheet=page.locator("#sheet")
        await expect(sheet).to_contain_text("Barbell bench press · Set 1")
        await sheet.get_by_role("button",name="Enter a command instead").click()
        await sheet.get_by_label("Command or question",exact=True).fill("What’s next?")
        await sheet.get_by_role("button",name="Send",exact=True).click()
        await expect(guided).to_contain_text("Next up")
        await page.get_by_role("button",name="Type check-in",exact=True).click()
        await expect(sheet).to_contain_text("Barbell bench press · Set 1")
        await sheet.get_by_label("Workout feedback",exact=True).fill("Grip shifted on the last rep.")
        # A workout-wide edit lands after the question and just before its write.
        await page.evaluate("""() => {
          const compare = RWDB.compareAndPutActive;
          window.__feedbackWriteAttempts = 0;
          RWDB.compareAndPutActive = async (before,after) => {
            if (++__feedbackWriteAttempts === 1) {
              const current = await RWDB.get('kv','active');
              current.workoutNote = 'Worked out during lunch';
              await RWDB.put('kv','active',current);
            }
            return compare(before,after);
          };
        }""")
        await sheet.get_by_role("button",name="Save check-in",exact=True).click()
        await expect(guided).to_contain_text("Saved feedback for Barbell bench press, set 1.")
        sets=await page.evaluate("async()=>(await RWDB.get('kv','active')).exercises[0].sets")
        assert sets[0]["feedback"]["note"]=="Grip shifted on the last rep." and not sets[1].get("feedback"),sets
        assert (await page.evaluate("()=>__mic.filter(m=>m.type==='guidedListen').length"))==1
        await page.get_by_role("button",name="Type check-in",exact=True).click()
        await expect(sheet.get_by_label("Command or question",exact=True)).to_be_visible()
        assert await page.evaluate("() => __feedbackWriteAttempts") == 2
        assert await page.evaluate("async () => (await RWDB.get('kv','active')).workoutNote") == "Worked out during lunch"
        await expect(page.locator("[data-set-feedback]").first).to_contain_text("Grip shifted on the last rep.")
        await page.keyboard.press("Escape")
        # The same set changing is not safe to retry. Another window's newer
        # answer must never be overwritten by Coach's stale prompt.
        await page.reload()
        await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
        await page.locator("#guideEffort").check()
        await page.locator("#guideEachSetFeedback").check()
        await page.locator("#guideSpoken").uncheck()
        await page.locator("#guideStart").click()
        for col,value in [("w","115"),("r","7")]:
            await page.locator(f'input[data-in="{col}"][data-ei="0"][data-si="1"]').fill(value)
        await done(1).click()
        await expect(guided).to_contain_text("How did that set feel")
        await page.get_by_role("button",name="Type check-in",exact=True).click()
        await sheet.get_by_label("Workout feedback",exact=True).fill("This came from an old prompt")
        await page.evaluate("""() => {
          const compare = RWDB.compareAndPutActive;
          window.__feedbackWriteAttempts = 0;
          RWDB.compareAndPutActive = async (before,after) => {
            if (++__feedbackWriteAttempts === 1) {
              const active = await RWDB.get('kv','active');
              active.exercises[0].sets[1].feedback = {effort:'hard',note:'Newer exact set answer'};
              await RWDB.put('kv','active',active);
            }
            return compare(before,after);
          };
        }""")
        await sheet.get_by_role("button",name="Save check-in",exact=True).click()
        await expect(guided).to_contain_text("Your answer wasn’t saved")
        assert await page.evaluate("() => __feedbackWriteAttempts") == 1
        sets = await page.evaluate("async () => (await RWDB.get('kv','active')).exercises[0].sets")
        assert sets[0]["feedback"]["note"] == "Grip shifted on the last rep."
        assert sets[1]["feedback"]["note"] == "Newer exact set answer"
        assert not await page.evaluate("() => sessionStorage.getItem('beyondrep.set-feedback-retry.v1')")
        # A save in another window can refresh the workout while Coach is
        # already listening. With the exact set untouched, keep that check-in.
        await page.evaluate("""async () => {
          const cfg=await RWDB.get('kv','state');
          Object.assign(cfg.settings,{guideAutoStart:false,guideQuiet:false,coachMicMuted:false,restDefault:60});
          await RWDB.put('kv','state',cfg);
          await RWDB.put('kv','active',{id:'note-handoff',name:'Note handoff',start:Date.now(),swaps:[],
            exercises:[{uid:'bench',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',
              target:{sets:3,reps:8,rest:60},sets:[{id:'one',t:'n'},{id:'two',t:'n'},{id:'three',t:'n'}]}]});
        }""")
        await page.reload()
        await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
        await page.locator("#guideEffort").check()
        await page.locator("#guideEachSetFeedback").check()
        await page.locator("#guideSpoken").uncheck()
        await page.locator("#guideStart").click()
        for col,value in [("w","115"),("r","8")]:
            await page.locator(f'input[data-in="{col}"][data-ei="0"][data-si="0"]').fill(value)
        await done(0).click()
        passive=await ctx.new_page()
        await passive.route("**/passive-coach-writer", lambda r:r.fulfill(content_type="text/html",body='<script src="/db.js"></script>'))
        await passive.goto(BASE+"/passive-coach-writer")
        await page.bring_to_front()
        await page.get_by_role("button",name="Voice check-in",exact=True).click()
        await expect(guided).to_contain_text("Listening for your feedback")
        await passive.evaluate("""async()=>{
          const workout=await RWDB.get('kv','active');
          workout.workoutNote='Warm-up note from the other tab';
          await RWDB.put('kv','active',workout);
        }""")
        await page.wait_for_function("()=>window.__rw.state.ACTIVE?.workoutNote==='Warm-up note from the other tab'")
        await page.evaluate("""() => {const {id}=__mic.findLast(m=>m.type==='guidedListen');
          dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text:'About right'}}));
        }""")
        await expect(guided).to_contain_text("Saved feedback for Barbell bench press, set 1.")
        saved_both=await page.evaluate("()=>RWDB.get('kv','active')")
        assert saved_both["workoutNote"]=="Warm-up note from the other tab"
        assert saved_both["exercises"][0]["sets"][0]["feedback"]["note"]=="About right"
        assert not saved_both["exercises"][0]["sets"][1].get("feedback")
        # A different stored set does invalidate the old microphone target.
        for col,value in [("w","115"),("r","7")]:
            await page.locator(f'input[data-in="{col}"][data-ei="0"][data-si="1"]').fill(value)
        await done(1).click()
        await page.get_by_role("button",name="Voice check-in",exact=True).click()
        await expect(guided).to_contain_text("Listening for your feedback")
        await passive.evaluate("""async()=>{
          const workout=await RWDB.get('kv','active');
          workout.exercises[0].sets[1].r='9';
          await RWDB.put('kv','active',workout);
        }""")
        await page.wait_for_function("()=>window.__rw.state.ACTIVE?.exercises[0].sets[1].r==='9'")
        await page.evaluate("""() => {const {id}=__mic.findLast(m=>m.type==='guidedListen');
          dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text:'Too hard'}}));
        }""")
        await expect(guided).to_contain_text("Your answer wasn’t saved")
        changed_set=await page.evaluate("async()=>(await RWDB.get('kv','active')).exercises[0].sets[1]")
        assert changed_set["r"]=="9" and not changed_set.get("feedback")
        await passive.close()
        assert not errors, errors
        assert not requests, requests
        await paired_automatic_feedback(browser)
        await browser.close()
    print("PASS Coach: interrupted local voice, late feedback after rest, failed save and retry, reload and workout History, and a muted mic preserves an exact typed set check-in; unrelated notes also leave an active check-in intact; no AI requests.")

asyncio.run(main())
