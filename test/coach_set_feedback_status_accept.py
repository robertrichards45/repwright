"""Typed Coach checks exactly the latest set, without exposing notes or using AI."""
import asyncio
import os
from playwright.async_api import async_playwright, expect

BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
CHROMIUM = os.environ.get("REPWRIGHT_CHROMIUM")

async def unfinished_manual_row_revokes_its_live_feedback(browser):
    """A failed unmark preserves the listening target; a committed unmark revokes only it."""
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
        await route.continue_()
    await ctx.route("**/*",local_only)
    await ctx.add_init_script("""window.unmarkMic=[];window.RW_NATIVE={guidedCoach:true,platform:'ios'};
      window.ReactNativeWebView={postMessage:m=>unmarkMic.push(JSON.parse(m))};""")
    page=await ctx.new_page()
    page.set_default_timeout(8000)
    errors=[]
    page.on("pageerror",lambda error:errors.append(str(error)))
    await page.clock.set_fixed_time("2026-12-07T12:00:00Z")
    await page.goto(BASE+"/#train")
    await page.wait_for_function("()=>!!window.__rw?.state.S")
    await page.evaluate("""async()=>{
      const s=(await RWDB.get('kv','state'))??window.__rw.state.S;
      Object.assign(s.settings,{units:'lb',aiConsent:false,liveVoiceConsent:false,guideAutoStart:false,
        guideSpoken:false,midWorkoutFeedback:true,guideEffort:true,guideEachSetFeedback:true,guidedWarmupOffer:false,guideConfirmationMic:false,restDefault:90});
      await RWDB.put('kv','state',s);
      const set=id=>({id,t:'n',r:'8',w:'135',u:'lb',done:false});
      await RWDB.put('kv','active',{id:'scoped-unmark-fixture',name:'Manual unmark fixture',start:Date.now()-120000,swaps:[],
        exercises:[{uid:'unmark-bench',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',
          target:{sets:2,reps:'8',rest:90},sets:[set('unmark-first'),set('unmark-next')]}]});
    }""")
    await page.reload()
    await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
    await page.get_by_label("Speak workout cues",exact=True).uncheck()
    await page.get_by_label("Ask how each completed exercise felt",exact=True).check()
    await page.get_by_role("button",name="Start guided workout",exact=True).click()
    await page.get_by_role("button",name="Complete set 1",exact=True).click()
    status=page.locator("#guidedStatus")
    await expect(status).to_contain_text("How did that set feel?")
    await page.get_by_role("button",name="Voice check-in",exact=True).click()
    await expect(status).to_contain_text("Listening for your feedback")
    listened=await page.evaluate("()=>unmarkMic.findLast(m=>m.type==='guidedListen').id")
    stop_count=lambda:page.evaluate("()=>unmarkMic.filter(m=>m.type==='guidedStop').length")
    before_stops=await stop_count()
    read=lambda:page.evaluate("()=>Promise.all([RWDB.get('kv','active'),RWDB.all('sessions')])")
    before=await read()
    await page.evaluate("""()=>{
      window.rejectUnmarkWriter=RWDB.compareAndPutActive;
      RWDB.compareAndPutActive=async (expected,next)=>{
        if(next?.exercises?.[0]?.sets?.[0]?.done===false)return false;
        return rejectUnmarkWriter(expected,next);
      };
    }""")
    undo=page.get_by_role("button",name="Undo set 1",exact=True)
    await undo.click()
    await expect(page.locator(".toast")).to_contain_text("The workout changed. This set wasn’t updated.")
    await expect(undo).to_be_visible()
    assert await read()==before and await stop_count()==before_stops
    await expect(status).to_contain_text("Listening for your feedback")
    await page.evaluate("()=>RWDB.compareAndPutActive=rejectUnmarkWriter")
    await undo.click()
    await page.wait_for_function("async()=> (await RWDB.get('kv','active'))?.exercises[0].sets[0].done===false")
    await page.wait_for_function("count=>unmarkMic.filter(m=>m.type==='guidedStop').length===count+1",arg=before_stops)
    await expect(status).not_to_contain_text("Listening for your feedback")
    after=await read()
    assert not after[0]["restEnd"] and not after[0]["exercises"][0]["sets"][0].get("feedback")
    assert after[0]["exercises"][0]["sets"][1]==before[0]["exercises"][0]["sets"][1] and after[1]==before[1]
    await page.evaluate("""id=>dispatchEvent(new CustomEvent('rw-guided-result',
      {detail:{id,text:'This set felt too hard; stale mock answer'}}))""",listened)
    await expect(page.get_by_role("button",name="Complete set 1",exact=True)).to_be_visible()
    await expect(status).not_to_contain_text("Saved feedback")
    assert await read()==after and await stop_count()==before_stops+1
    assert not forbidden and not errors,(forbidden,errors)
    await ctx.close()
    print("PASS manual unmark closes only committed stale feedback listening; a failed CAS leaves it open.")

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=CHROMIUM)
        ctx = await browser.new_context(viewport={"width":390,"height":844}, is_mobile=True)
        requests = []
        async def route(r):
            if not r.request.url.startswith(BASE + "/"):
                return await r.abort()
            if r.request.method == "POST":
                requests.append(r.request.url); return await r.abort()
            await r.continue_()
        await ctx.route("**/*",route)
        await ctx.add_init_script("""window.__feedbackNative = []; window.RW_NATIVE = {guidedCoach:true};
          window.ReactNativeWebView = {postMessage:m=>window.__feedbackNative.push(JSON.parse(m))};""")
        page = await ctx.new_page()
        errors = []
        page.on("pageerror",lambda e:errors.append(str(e)))
        await page.goto(BASE+"/#today")
        await page.get_by_role("button",name="Start blank workout",exact=True).click()
        await page.get_by_role("button",name="Add exercise",exact=True).click()
        await page.locator("#pickSafe").uncheck()
        await page.locator("#pickQ").fill("Barbell bench press")
        await page.locator('#pickList [data-pick="barbell-bench-press"]').first.click()
        await page.get_by_role("button",name="Add set",exact=True).click()
        await page.evaluate("""async () => {
          const t=Date.now(), active=await RWDB.get('kv','active');
          active.start=t-12000;
          active.exercises[0].feedback={stoppedEarly:true}; // an automatic flag is not a saved rating
          const [a,b] = active.exercises[0].sets;
          Object.assign(a,{done:true,at:t-3000,feedback:{effort:'easy',note:'Private old active note'}});
          Object.assign(b,{done:true,at:t-2000,r:"8",w:"135",u:"lb",rpe:"7"});
          await RWDB.put('kv','active',active);
          const saved={id:'last-session',name:'Prior workout',start:t-90000,end:t-60000,source:'repwright',
            setCount:2,volumeLb:0,prs:[],exercises:[{uid:'squat',exId:'barbell-back-squat',
              name:'Barbell back squat',kind:'strength',sets:[{id:'one',t:'n',done:true,at:t-85000,r:'5'},
                {id:'two',t:'n',done:true,at:t-80000,r:'5',feedback:{effort:'hard',note:'Private previous session note'}}]}]};
          await RWDB.put('sessions',saved.id,saved);
          await RWDB.put('sessions','future',{...saved,id:'future',start:t+60000,end:t+90000});
        }""")
        await page.reload()
        await page.goto(BASE+"/#coach")
        field=page.locator("#coachIn")
        baseline=await page.evaluate("async()=>[await RWDB.get('kv','active'),await RWDB.all('sessions')]")
        # Wait for the offline event to redraw Coach before opening the
        # disclosure. A redraw between the two clicks closes it again.
        await ctx.set_offline(True)
        await expect(page.locator(".coach-offline-note")).to_be_visible()
        async def ask(words, answer):
            await field.fill(words)
            await page.get_by_role("button",name="Send",exact=True).click()
            question=page.locator("#chat .msg.u").last
            await expect(question).to_have_text(words)
            reply=question.locator("xpath=following-sibling::*[1][contains(concat(' ',normalize-space(@class),' '),' a ')]")
            await expect(reply).to_contain_text(answer)
            await expect(reply).to_contain_text("On-device answer")
        await page.get_by_text("Coach shortcuts that work offline",exact=True).click()
        await page.get_by_role("button",name="Check last set feedback",exact=True).click()
        reply=page.locator("#chat .msg.a").last
        await expect(reply).to_contain_text("No feedback is saved for Barbell bench press, set 2")
        await expect(reply).to_contain_text("On-device answer")
        await ask("What did I log for my last set?", "Logged Barbell bench press, set 2: 8 reps, 135 lb, RPE 7. No feedback")
        await ask("Did you save my weight and reps for my last set?", "8 reps, 135 lb")
        await ask("Did you log my weight for that set?", "8 reps, 135 lb")
        await ask("What weight did I just log?", "8 reps, 135 lb")
        await ask("How many reps did I just log?", "8 reps, 135 lb")
        await ask("Did you save my last exercise feedback?", "No exercise feedback is saved for Barbell bench press")
        await ask("Did you save how that set felt?", "No feedback is saved for Barbell bench press, set 2")
        await ask("Did you save how that exercise felt?", "No exercise feedback is saved for Barbell bench press")
        rir_question="How many reps in reserve did I log for my last set?"
        await ask(rir_question,"No reps-in-reserve rating")
        await expect(reply).to_contain_text("Barbell bench press, set 2")
        await ask("Last set feedback from my last workout", "Too hard; written note saved")
        await expect(page.locator("#chat .msg.a").last).to_contain_text("Barbell back squat, set 2")
        await ask("Show me my last logged set from my last workout", "5 reps. Feedback is saved")
        await ask("Did you record the reps and weight on my last set from my last workout?", "5 reps. Feedback is saved")
        await expect(page.locator("#chat .msg.a").last).to_contain_text("Barbell back squat, set 2")
        await expect(page.locator("#chat .msg.a").last).not_to_contain_text("135 lb")
        chat=await page.evaluate("async()=>JSON.stringify(await RWDB.get('kv','chat'))")
        assert "Private old active note" not in chat and "Private previous session note" not in chat
        await field.fill("Show my saved note for my last set in my last workout")
        await page.get_by_role("button",name="Send",exact=True).click()
        note=page.get_by_role("dialog",name="Saved set note")
        await expect(note.locator("#coachSetNoteBody")).to_contain_text("Private previous session note")
        await note.get_by_role("button",name="Done",exact=True).click()
        await expect(field).to_be_focused()
        assert await page.evaluate("async()=>JSON.stringify(await RWDB.get('kv','chat'))")==chat
        assert await page.evaluate("async()=>[await RWDB.get('kv','active'),await RWDB.all('sessions')]")==baseline
        await page.goto(BASE+"/#train")
        await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
        await page.locator("#guideSpoken").uncheck()
        await page.locator("#guideStart").click()
        await page.get_by_role("button",name="Voice check-in",exact=True).click()
        await page.evaluate("""() => { const {id} = __feedbackNative.findLast(m=>m.type==='guidedListen');
          dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text:'Did Coach save my last set feedback?'}})); }""")
        await expect(page.locator("#guidedStatus")).to_contain_text("No feedback is saved for Barbell bench press, set 2")
        await page.get_by_role("button",name="Voice check-in",exact=True).click()
        await page.evaluate("""() => { const {id} = __feedbackNative.findLast(m=>m.type==='guidedListen');
          dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text:'Did you log my weight for that set?'}})); }""")
        await expect(page.locator("#guidedStatus")).to_contain_text("Barbell bench press, set 2: 8 reps, 135 lb")
        assert await page.evaluate("async()=>[await RWDB.get('kv','active'),await RWDB.all('sessions')]")==baseline
        await page.get_by_role("button",name="Talk to Coach",exact=True).first.click()
        await page.locator("#liveCoachText").fill("Last set feedback from my last workout")
        await page.locator("#liveCoachSend").click()
        await expect(page.locator("#liveCoachStatus")).to_contain_text("Too hard; written note saved")
        await page.locator("#liveCoachClose").click()
        await page.goto(BASE+"/#coach")
        # The persisted note is newer than this view. The Coach should trust the store,
        # not the prior in-memory copy, without waiting for a cross-tab refresh message.
        await page.evaluate("""async()=>{
          const saved=await RWDB.get('kv','active');
          saved.exercises[0].sets[1].feedback={effort:'right',note:'Saved elsewhere, not copied into chat'};
          await RWDB.put('kv','active',saved);
          if(window.__rw.state.ACTIVE.exercises[0].sets[1].feedback)throw Error('fixture no longer has a stale view');
        }""")
        await ask("Did Coach save my last set feedback?", "About right; written note saved")
        await ask("Did you save how that set felt?", "About right; written note saved")
        chat=await page.evaluate("async()=>JSON.stringify(await RWDB.get('kv','chat'))")
        assert "Saved elsewhere, not copied into chat" not in chat
        await field.fill("What did I say about my last set?")
        await page.get_by_role("button",name="Send",exact=True).click()
        await expect(note.locator("#coachSetNoteBody")).to_contain_text("Saved elsewhere, not copied into chat")
        await note.get_by_role("button",name="Done",exact=True).click()
        assert await page.evaluate("async()=>JSON.stringify(await RWDB.get('kv','chat'))")==chat
        await page.evaluate("""async()=>{
          const active=await RWDB.get('kv','active');
          active.exercises[0].sets[1].rir=0;
          await RWDB.put('kv','active',active);
        }""")
        rir_baseline=await page.evaluate("async()=>[await RWDB.get('kv','active'),await RWDB.all('sessions')]")
        await ask(rir_question,"0 reps in reserve")
        await expect(reply).to_contain_text("Barbell bench press, set 2")
        await ask("How many reps did I have left in the tank on my last set?","0 reps in reserve")
        await ask("What was my reported RIR on the last set?","0 reps in reserve")
        await ask("What did I log for my last set?","0 reps in reserve")
        await expect(reply).to_contain_text("8 reps, 135 lb, RPE 7")
        await expect(reply).not_to_contain_text("Saved elsewhere, not copied into chat")
        await ask("How many reps in reserve did I log for my last set in my last workout?","No reps-in-reserve rating")
        await expect(reply).to_contain_text("Barbell back squat, set 2")
        await page.goto(BASE+"/#train")
        voice=page.get_by_role("button",name="Voice check-in",exact=True)
        if not await voice.is_visible():
            await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
            await page.locator("#guideSpoken").uncheck()
            await page.locator("#guideStart").click()
        opens=await page.evaluate("()=>__feedbackNative.filter(m=>m.type==='guidedListen').length")
        await voice.click()
        await page.wait_for_function("n=>__feedbackNative.filter(m=>m.type==='guidedListen').length>n",arg=opens)
        await page.evaluate("""text=>{
          const {id}=__feedbackNative.findLast(m=>m.type==='guidedListen');
          dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text}}));
        }""",rir_question)
        await expect(page.locator("#guidedStatus")).to_contain_text("0 reps in reserve")
        await expect(page.locator("#guidedStatus")).to_contain_text("Barbell bench press, set 2")
        await page.goto(BASE+"/#coach")
        assert await page.evaluate("async()=>[await RWDB.get('kv','active'),await RWDB.all('sessions')]")==rir_baseline
        await page.evaluate("""async()=>{
          const active=await RWDB.get('kv','active');
          active.exercises[0].sets[0].at=active.exercises[0].sets[1].at;
          await RWDB.put('kv','active',active);
        }""")
        await ask("Show my last logged set", "doesn’t show the order those sets were completed")
        await ask(rir_question,"doesn’t show the order those sets were completed")
        await field.fill("Show the saved note for my last set")
        await page.get_by_role("button",name="Send",exact=True).click()
        await expect(note.locator("#coachSetNoteBody")).to_contain_text("doesn’t reliably show which set was last")
        await expect(note.locator("#coachSetNoteBody")).not_to_contain_text("Private old active note")
        await expect(note.locator("#coachSetNoteBody")).not_to_contain_text("Saved elsewhere")
        await note.get_by_role("button",name="Done",exact=True).click()
        await page.evaluate("""async()=>{
          const active=await RWDB.get('kv','active');
          active.exercises[0].feedback={effort:'right',note:'Private overall exercise note'};
          await RWDB.put('kv','active',active);
        }""")
        await page.reload()
        # Wait for the real offline shell and retrieve the durable row. The
        # app's service-worker takeover may replace the page once during boot.
        for read_attempt in range(3):
            await expect(field).to_be_visible()
            try:
                exact_with_overall=await page.evaluate("""async()=>{
                    const active=await RWDB.get('kv','active');
                    return [active,await RWDB.all('sessions')];
                }""")
                break
            except Exception as error:
                if "Execution context was destroyed" not in str(error) or read_attempt==2:
                    raise
        assert exact_with_overall[0]["exercises"][0]["feedback"]["effort"]=="right"
        await ask("Was my exercise feedback saved?", "Exercise feedback was saved for Barbell bench press")
        await expect(page.locator("#chat .msg.a").last).not_to_contain_text("Private overall exercise note")
        await page.goto(BASE+"/#train")
        voice=page.get_by_role("button",name="Voice check-in",exact=True)
        if not await voice.is_visible():
            await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
            await page.locator("#guideSpoken").uncheck()
            await page.locator("#guideStart").click()
        await voice.click()
        await page.evaluate("""()=>{const {id}=__feedbackNative.findLast(m=>m.type==='guidedListen');
          dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text:'Did you save how that exercise felt?'}}));}""")
        await expect(page.locator("#guidedStatus")).to_contain_text("Exercise feedback was saved for Barbell bench press")
        assert await page.evaluate("async()=>[await RWDB.get('kv','active'),await RWDB.all('sessions')]")==exact_with_overall
        await page.evaluate("""async()=>{
          const active=await RWDB.get('kv','active'), stamp=active.exercises[0].sets[1].at;
          active.exercises.push({uid:'tied-lift',exId:'barbell-back-squat',name:'Barbell back squat',kind:'strength',
            sets:[{id:'tie-set',t:'n',done:true,at:stamp,r:'5'}]});
          await RWDB.put('kv','active',active);
        }""")
        await page.reload()
        await page.goto(BASE+"/#coach")
        await ask("Was my exercise feedback saved?", "couldn’t verify the last completed exercise")
        assert not requests and not errors, (requests,errors)
        await unfinished_manual_row_revokes_its_live_feedback(browser)
        await browser.close()
    print("PASS typed Coach and mocked device voice check exact latest feedback, preserve notes, and work offline.")

asyncio.run(main())
