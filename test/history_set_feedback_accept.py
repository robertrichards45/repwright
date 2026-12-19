"""An athlete can repair missed check-in notes in History without changing the recorded set."""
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

async def finished_sparse_set_preserves_label(browser):
    """Completing the original Set 2 must not turn it into a different set in History or Share."""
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
    page=await ctx.new_page()
    page.set_default_timeout(8000)
    errors=[]
    page.on("pageerror",lambda error:errors.append(str(error)))
    await page.clock.set_fixed_time("2026-12-07T12:00:00Z")
    await page.goto(BASE+"/#train")
    await page.wait_for_function("()=>!!window.__rw?.state.S")
    await page.evaluate("""async()=>{
      const s=(await RWDB.get('kv','state'))??window.__rw.state.S;
      Object.assign(s.settings,{units:'lb',aiConsent:false,guideAutoStart:false,guideSpoken:false,guideEffort:false,
        restDefault:0,automaticWorkoutReviews:false,announceRecords:false});
      await RWDB.put('kv','state',s);
      const set=id=>({id,t:'n',r:'',w:'',u:'lb',done:false});
      await RWDB.put('kv','active',{id:'sparse-finish',name:'Sparse finished lifting fixture',start:Date.now()-120000,swaps:[],
        exercises:[{uid:'sparse-bench',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',
          target:{sets:2,reps:'8',rest:0},sets:[set('unrecorded-set-1'),set('recorded-set-2')]}]});
    }""")
    await page.reload()
    bench=page.locator("#ex-sparse-bench")
    weight=bench.locator('input[data-in="w"][data-si="1"]')
    reps=bench.locator('input[data-in="r"][data-si="1"]')
    await weight.fill("135")
    await weight.press("Tab")
    await reps.fill("8")
    await reps.press("Tab")
    await bench.get_by_role("button",name="Complete set 2",exact=True).click()
    await page.wait_for_function("async()=> (await RWDB.get('kv','active'))?.exercises[0].sets[1].done===true")
    private_note="Hard near lockout. Private sparse-set note."
    await page.get_by_role("button",name="How the set felt",exact=True).click()
    editor=page.locator("#exerciseFeedbackForm")
    await expect(page.get_by_role("heading",name="Barbell bench press · Set 2 feedback",exact=True)).to_be_visible()
    await editor.locator("textarea").fill(private_note)
    await editor.get_by_role("button",name="Save feedback",exact=True).click()
    await expect(editor).to_have_count(0)
    active=await page.evaluate("()=>RWDB.get('kv','active')")
    empty,actual=active["exercises"][0]["sets"]
    assert empty=={"id":"unrecorded-set-1","t":"n","r":"","w":"","u":"lb","done":False}
    assert (actual["id"],actual["r"],actual["w"],actual["feedback"]["note"])==("recorded-set-2","8","135",private_note)
    assert not active.get("restEnd")
    await _finish_tap(page, page.locator('[data-act="finishW"]').first)
    recap=page.locator("#sheet")
    await expect(recap.get_by_role("heading",name="Workout complete",exact=True)).to_be_visible()
    await recap.get_by_role("link",name="View session",exact=True).click()
    await expect(page.get_by_role("heading",name="Sparse finished lifting fixture",exact=True)).to_be_visible()
    await page.reload()
    feedback=page.locator("[data-set-feedback]")
    await expect(feedback).to_have_count(1)
    await expect(feedback).to_contain_text("Set 2 feedback:")
    await expect(feedback).to_contain_text(private_note)
    await page.get_by_role("button",name="Share workout",exact=True).click()
    shared=await page.locator("#shareText").input_value()
    set_lines=[line for line in shared.splitlines() if line.startswith("Set ")]
    assert len(set_lines)==1 and set_lines[0].startswith("Set 2:") and "135 lb" in set_lines[0] and "8 reps" in set_lines[0],shared
    assert private_note not in shared
    await recap.get_by_role("button",name="Close",exact=True).click()
    await page.get_by_text("Correct logged weight or reps",exact=True).click()
    await expect(page.get_by_role("button",name="Correct Barbell bench press, set 1",exact=True)).to_have_count(0)
    await page.get_by_role("button",name="Correct Barbell bench press, set 2",exact=True).click()
    await expect(page.get_by_text("Barbell bench press · Set 2 ·",exact=False)).to_be_visible()
    await page.get_by_label("Recorded reps",exact=True).fill("9")
    await page.get_by_role("button",name="Save corrected set",exact=True).click()
    await expect(page.get_by_role("heading",name="Correct a logged set",exact=True)).to_have_count(0)
    saved=await page.evaluate("()=>RWDB.get('sessions','sparse-finish')")
    only,=saved["exercises"][0]["sets"]
    assert (saved["setCount"],only["id"],only["r"],only["w"],only["feedback"]["note"])==(1,"recorded-set-2","9","135",private_note)

    # Coach must use the displayed original number now that Set 1 was omitted.
    await page.goto(BASE+"/#coach")
    field=page.locator("#coachIn")
    reply=page.locator("#chat .msg.a").last
    confirm=page.locator('[data-act="coachChangeConfirm"]')
    async def ask(words):
        await field.fill(words)
        await field.press("Enter")
    await ask("Earlier today on my first barbell bench press set, I did 145 pounds for 10 reps.")
    await expect(reply).to_contain_text("No set was changed")
    await expect(confirm).to_have_count(0)
    assert await page.evaluate("()=>RWDB.get('sessions','sparse-finish')")==saved
    await ask("Earlier today on my second barbell bench press set, I did 145 pounds for 10 reps.")
    await expect(reply).to_contain_text("set 2",ignore_case=True)
    await expect(confirm).to_have_count(1)
    assert await page.evaluate("()=>RWDB.get('sessions','sparse-finish')")==saved
    await confirm.click()
    await page.wait_for_function("async()=> (await RWDB.get('sessions','sparse-finish'))?.exercises[0]?.sets[0]?.w==='145'")
    corrected=await page.evaluate("()=>RWDB.get('sessions','sparse-finish')")
    assert corrected["exercises"][0]["sets"]==[{**only,"w":"145","r":"10"}],corrected
    assert "unrecorded-set-1" not in str(corrected)

    # Two genuinely distinct compacted rounds with original labels 2 and 3.
    await page.evaluate("""async()=>{
      const start=Date.now()-86400000-120000;
      const row=(n,hr)=>({id:'sparse-round-'+n,t:'n',done:true,hr:String(hr),min:'1.50',interval:{work:30,recovery:60},
        recordedPosition:{position:n,working:n,shared:n,csv:n}});
      await RWDB.put('sessions','sparse-bike',{id:'sparse-bike',source:'repwright',name:'Sparse rounds',
        start,end:start+60000,setCount:2,prs:[],
        exercises:[{uid:'bike',exId:'spin-bike-intervals',name:'Spin bike intervals',kind:'cardio',
          sets:[row(2,140),row(3,145)]}]});
    }""")
    await page.reload()
    before_bike=await page.evaluate("()=>RWDB.get('sessions','sparse-bike')")
    await ask("Yesterday on my first spin bike intervals set, average heart rate was 152.")
    await expect(reply).to_contain_text("No set was changed")
    await expect(confirm).to_have_count(0)
    assert await page.evaluate("()=>RWDB.get('sessions','sparse-bike')")==before_bike
    await ask("Yesterday on my second spin bike intervals set, average heart rate was 152.")
    await expect(reply).to_contain_text("round 2",ignore_case=True)
    await expect(confirm).to_have_count(1)
    await confirm.click()
    await page.wait_for_function("async()=> (await RWDB.get('sessions','sparse-bike'))?.exercises[0]?.sets[0]?.hr==='152'")
    await page.reload()
    old_rounds=before_bike["exercises"][0]["sets"]
    after_bike=await page.evaluate("()=>RWDB.get('sessions','sparse-bike')")
    assert after_bike["exercises"][0]["sets"]==[{**old_rounds[0],"hr":"152"},old_rounds[1]]
    assert not forbidden and not errors,(forbidden,errors)
    await ctx.close()
    print("PASS sparse History and Share preserve the exact original set number and its private note boundary.")

async def sided_history_keeps_exact_row(browser):
    ctx=await browser.new_context(viewport={"width":390,"height":844},is_mobile=True,has_touch=True,
                                  service_workers="block",timezone_id="UTC")
    forbidden=[]
    async def local_only(route):
        url=route.request.url
        if not url.startswith(BASE+"/") or route.request.method!="GET":
            forbidden.append((route.request.method,url))
            return await route.abort()
        if url.endswith("/api/health"):
            return await route.fulfill(json={"ok":True,"ai":True,"provider":"openai","passcode":False})
        await route.continue_()
    await ctx.route("**/*",local_only)
    page=await ctx.new_page()
    errors=[]
    page.on("pageerror",lambda error:errors.append(str(error)))
    await page.clock.set_fixed_time("2026-12-07T12:00:00Z")
    await page.goto(BASE+"/#today")
    await page.evaluate("""async()=>{
      const state=window.__rw.state.S, now=Date.now(), day=86400000;
      Object.assign(state.settings,{aiConsent:true,aiConsentProvider:'openai',automaticWorkoutReviews:false});
      await RWDB.put('kv','state',state);
      const start=now-day, prior=now-2*day;
      const row=(id,w,at,side)=>({id,t:'n',done:true,w:String(w),r:'8',u:'lb',at,...(side?{side}:{})});
      const lift=sets=>({uid:'bench',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',sets});
      await RWDB.put('sessions','side-history',{id:'side-history',source:'repwright',name:'Sided workout',start,end:start+60000,
        setCount:2,prs:[],exercises:[{...lift([row('l1',20,start+10000,'L'),row('r1',25,start+20000,'R'),
          row('l2',30,start+30000,'L'),row('r2',35,start+40000,'R')]),sides:true}]});
      await RWDB.put('sessions','ordinary-history',{id:'ordinary-history',source:'repwright',name:'Another workout',start:prior,end:prior+60000,
        setCount:1,prs:[],exercises:[lift([row('unrelated',50,prior+10000)])]});
    }""")
    await page.goto(BASE+"/#coach")
    await page.reload()
    await expect(page.locator("#coachIn")).to_be_visible()
    read=lambda:page.evaluate("()=>Promise.all([RWDB.get('sessions','side-history'),RWDB.get('sessions','ordinary-history')])")
    before=await read()
    assert before[0]["exercises"][0]["sets"][0]["side"]=="L"
    async def ask(text,answer):
        await page.locator("#coachIn").fill(text)
        await page.locator("#coachForm button.pri").click()
        await expect(page.locator("#chat .msg.a").last).to_contain_text(answer)
    await ask("Two days ago on my first bench press set, I did 55 pounds for 8 reps.", "55 lb")
    reviews=page.locator('[data-act="coachChangeConfirm"]')
    await expect(reviews).to_have_count(1)
    for text in (
        "Yesterday on my first bench press set, on the right side I did 45 pounds for 8 reps.",
        "Yesterday on my first bench press set, I did 45 pounds for 8 reps.",
    ):
        await ask(text,"choose the exact left or right row. No set was changed.")
        await expect(reviews).to_have_count(1)
        await ask("yes","use the button on its review")
        assert await read()==before
    await ask("Two days ago on my first sparklestone set, I did 99 pounds for 8 reps.",
              "I couldn’t match the exercise you named.")
    await expect(reviews).to_have_count(1)
    await ask("yes","use the button on its review")
    assert await read()==before
    await page.goto(BASE+"/#session/side-history")
    await page.get_by_text("Correct logged weight or reps",exact=True).click()
    await page.get_by_role("button",name="Correct Barbell bench press, set 1R",exact=True).click()
    dialog=page.get_by_role("dialog")
    await expect(dialog).to_contain_text("Set 1R")
    await dialog.get_by_label("Recorded weight (lb)",exact=True).fill("45")
    await dialog.get_by_label("Recorded reps",exact=True).fill("9")
    await dialog.get_by_role("button",name="Save corrected set",exact=True).click()
    await expect(page.locator(".toast")).to_contain_text("Corrected set saved")
    await page.reload()
    after=await read()
    old=before[0]["exercises"][0]["sets"]
    rows=after[0]["exercises"][0]["sets"]
    assert rows==[old[0],{**old[1],"w":"45","r":"9"},*old[2:]]
    assert after[1]==before[1] and forbidden==[] and errors==[],(forbidden,errors)
    await ctx.close()


async def named_sided_history_correction_requires_exact_new_evidence(browser):
    """A freshly finished sided lift can be corrected on one trusted exact row."""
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
    page=await ctx.new_page()
    page.set_default_timeout(8000)
    errors=[]
    page.on("pageerror",lambda error:errors.append(str(error)))
    await page.clock.set_fixed_time("2026-12-07T12:00:00Z")
    await page.goto(BASE+"/#train")
    await page.wait_for_function("()=>!!window.__rw?.state.S")
    await page.evaluate("""async()=>{
      const state=(await RWDB.get('kv','state'))??window.__rw.state.S, now=Date.now();
      Object.assign(state.settings,{units:'lb',aiConsent:false,liveVoiceConsent:false,guideAutoStart:false,
        automaticWorkoutReviews:false,announceRecords:false});
      await RWDB.put('kv','state',state);
      const row=(id,side,at,w)=>({id,t:'n',done:true,side,at,w:String(w),r:'8',u:'lb'});
      const lift={uid:'finished-cable-row',exId:'single-arm-cable-row',name:'Single-arm cable row',kind:'strength',sides:true,
        target:{sets:2,reps:'8',rest:0},sets:[row('proof-l1','L',now-90000,30),row('proof-r1','R',now-80000,35),
          row('proof-l2','L',now-70000,40),row('proof-r2','R',now-60000,40)]};
      lift.sets[1].feedback={effort:'right',note:'Private right side note'};
      await RWDB.put('kv','active',{id:'exact-sided-finish',name:'Exact sided workout',start:now-120000,swaps:[],
        exercises:[lift,{uid:'peer-bench',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',
          target:{sets:1,reps:'8',rest:0},sets:[{id:'peer-bench-set',t:'n',done:true,at:now-50000,w:'100',r:'8',u:'lb'}]}]});
      const start=now-86400000-120000;
      const legacy={...structuredClone(lift),sets:[row('legacy-l1','L',start+30000,20),row('legacy-r1','R',start+40000,25)]};
      await RWDB.put('sessions','legacy-sided',{id:'legacy-sided',source:'repwright',name:'Legacy sided workout',start,end:start+60000,
        setCount:1,prs:[],exercises:[legacy]});
    }""")
    await page.reload()
    await _finish_tap(page, page.get_by_role("button",name="Finish",exact=True).first)
    recap=page.get_by_role("dialog")
    await expect(recap.get_by_role("heading",name="Workout complete",exact=True)).to_be_visible()
    await recap.get_by_role("link",name="View session",exact=True).click()
    await expect(page.get_by_role("heading",name="Exact sided workout",exact=True)).to_be_visible()
    await page.goto(BASE+"/#coach")
    field=page.locator("#coachIn")
    await expect(field).to_be_visible()
    read=lambda:page.evaluate("""()=>Promise.all([RWDB.get('sessions','exact-sided-finish'),
      RWDB.get('sessions','legacy-sided'),RWDB.get('kv','active')])""")
    before=await read()
    assert not before[2],"Finish actually ended the local active workout"
    assert before[0]["exercises"][0]["sidedHistoryEvidence"]=={
        "version":1,"rowIds":["proof-l1","proof-r1","proof-l2","proof-r2"]}
    assert "sidedHistoryEvidence" not in before[0]["exercises"][1] and "sidedHistoryEvidence" not in before[1]["exercises"][0]
    async def ask(words):
        await field.fill(words)
        await field.press("Enter")
    def command(day,reps=9):
        return f"Correct recorded set 1 right of Single-arm cable row on {day} to {reps} reps at 45 pounds"
    review=page.get_by_role("dialog",name="Review exact History correction",exact=True)
    save=review.get_by_role("button",name="Save exact correction",exact=True)
    answers=page.locator("#chat .msg.a")

    old_count=await answers.count()
    await ask(command("2026-12-06"))
    await expect(answers).to_have_count(old_count+1)
    await expect(review).to_have_count(0)
    assert await read()==before,"an unproven legacy pair remains manual-only"

    await ask(command("2026-12-07"))
    await expect(review).to_contain_text("Set 1R",ignore_case=True)
    await expect(save).to_be_visible()
    assert await read()==before
    await save.evaluate("button=>button.click()")
    await expect(review).to_be_visible()
    assert await read()==before,"a script-generated click is not approval"

    await page.keyboard.press("Escape")
    await expect(review).to_have_count(0)
    old_count=await answers.count()
    await ask("yes")
    await expect(answers).to_have_count(old_count+1)
    assert await read()==before,"generic chat assent cannot approve the named side correction"

    # A different saved workout with an identical date/name can appear
    # after preview, even with no changes to the original session itself.
    await ask(command("2026-12-07"))
    await expect(review).to_contain_text("Set 1R",ignore_case=True)
    await page.evaluate("""async()=>{
      const entry=await RWDB.get('sessions','exact-sided-finish');
      entry.id='conflicting-session';
      await RWDB.put('sessions',entry.id,entry);
    }""")
    await save.click()
    await expect(review.get_by_role("status")).to_contain_text("That workout changed")
    assert await read()==before
    await review.get_by_role("button",name="Cancel",exact=True).click()
    await page.evaluate("()=>RWDB.del('sessions','conflicting-session')")
    await page.reload()

    # A late edit of the opposite row wins and cannot be overwritten.
    await ask(command("2026-12-07"))
    await expect(review).to_contain_text("Set 1R",ignore_case=True)
    await page.evaluate("""async()=>{
      const entry=await RWDB.get('sessions','exact-sided-finish');
      entry.exercises[0].sets[0].w='33';
      await RWDB.put('sessions',entry.id,entry);
    }""")
    newer=await read()
    await save.click()
    await expect(review.get_by_role("status")).to_contain_text("That workout changed")
    assert await read()==newer
    await review.get_by_role("button",name="Cancel",exact=True).click()
    await page.reload()

    await ask(command("2026-12-07"))
    await expect(review).to_contain_text("Set 1R",ignore_case=True)
    await save.click()
    await expect(review).to_have_count(0)
    await page.wait_for_function("async()=> (await RWDB.get('sessions','exact-sided-finish'))?.exercises[0]?.sets[1]?.r==='9'")
    await page.reload()
    after=await read()
    expected=[*newer[0]["exercises"]]
    old=expected[0]["sets"]
    expected[0]={**expected[0],"sets":[old[0],{**old[1],"w":"45","r":"9"},*old[2:]]}
    assert after[0]["exercises"]==expected,"only exact 1R reps and load should change"
    assert after[1:]==before[1:] and not forbidden and not errors,(forbidden,errors)
    await ctx.close()
    print("PASS newly finished sided evidence, exact trusted 1R correction, legacy no-write and no outbound requests.")

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=CHROMIUM)
        ctx = await browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True)
        posts = []
        async def route(r):
            if not r.request.url.startswith(BASE + "/"):
                return await r.abort()
            if r.request.method == "POST":
                posts.append(r.request.url)
                return await r.abort()
            return await r.continue_()
        await ctx.route("**/*",route)
        page = await ctx.new_page()
        errors = []
        page.on("pageerror",lambda e:errors.append(str(e)))
        await page.goto(BASE)
        await page.get_by_role("button",name="Start blank workout",exact=True).wait_for()
        await page.evaluate("""async () => {
          const now=Date.now()-60000;
          await RWDB.put('sessions','repair',{id:'repair',name:'Past session',source:'repwright',
            start:now,end:now+32000,setCount:2,volumeLb:2025,prs:[],
            coachReview:{status:"ready",summary:"Prior saved review."},exercises:[{uid:'bench',
              name:'Bench press',kind:'strength',sets:[{id:'one',t:'n',r:'8',w:'135',u:'lb',done:true},
              {id:'two',t:'n',r:'7',w:'135',u:'lb',done:true}]}]});
        }""")
        await page.goto(BASE + "/#session/repair")
        await page.reload()
        await expect(page.get_by_role("heading",name="Past session")).to_be_visible()
        await page.get_by_text("Log or edit set feedback",exact=True).click()
        edit = page.get_by_role("button",name="Bench press, set 2 feedback")
        await edit.click()
        await expect(page.get_by_role("heading",name="Bench press · Set 2 feedback")).to_be_visible()
        await page.locator("#exerciseFeedbackForm textarea").fill("Too hard after rep six; missed voice check-in")
        await page.get_by_role("button",name="Save feedback",exact=True).click()
        await expect(page.locator("[data-set-feedback]")).to_contain_text("missed voice check-in")
        baseline = await page.evaluate("() => RWDB.get('sessions','repair')")
        assert baseline["exercises"][0]["sets"][1]["feedback"]["effort"] == "hard"
        assert baseline["exercises"][0]["sets"][1]["r"] == "7" and baseline["volumeLb"] == 2025
        assert not baseline["exercises"][0]["sets"][0].get("feedback")
        assert baseline["coachReview"] == {"status":"stale","summary":"Prior saved review."}
        await page.get_by_text("Previous AI review, before the workout log was edited",exact=True).click()
        await expect(page.get_by_text("Prior saved review.",exact=True)).to_be_visible()

        # A stale editor cannot overwrite a workout changed by another tab.
        await page.get_by_text("Log or edit set feedback",exact=True).click()
        await edit.click()
        await page.evaluate("""async () => {
          const w=await RWDB.get('sessions','repair');w.exercises[0].sets[0].r='9';
          await RWDB.put('sessions','repair',w);
        }""")
        await page.locator("#exerciseFeedbackForm textarea").fill("This stale draft must not replace the note")
        await page.get_by_role("button",name="Save feedback",exact=True).click()
        await expect(page.get_by_text("The set changed. Your feedback wasn’t saved.",exact=True)).to_be_visible()
        saved = await page.evaluate("() => RWDB.get('sessions','repair')")
        assert saved["exercises"][0]["sets"][0]["r"] == "9"
        assert saved["exercises"][0]["sets"][1]["feedback"] == baseline["exercises"][0]["sets"][1]["feedback"]
        await page.locator("#sheet").get_by_role("button",name="Cancel",exact=True).click()
        await page.evaluate("""async()=>{
          const now=Date.now();
          const seed=(id,days,w,r,extra={})=>{
            const start=now-days*86400000;
            return {id,name:id,source:'repwright',start,end:start+60000,setCount:1,volumeLb:w*r,prs:[],
              exercises:[{uid:id+'-ex',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',
                sets:[{id:id+'-set',t:'n',w:String(w),r:String(r),u:'lb',done:true,at:start+5000}]}],...extra};
          };
          await RWDB.put('sessions','set-reference',seed('set-reference',3,100,8));
          await RWDB.put('sessions','set-correct',seed('set-correct',2,120,8,{workoutNote:'Original note',
            prs:[{exId:'barbell-bench-press',name:'Barbell bench press',type:'load',text:'Old record'}],
            coachReview:{status:'ready',summary:'Review before correction'}}));
          await RWDB.put('sessions','set-later',seed('set-later',1,115,8,{workoutNote:'Later note'}));
          await RWDB.put('kv','active',{id:'unrelated-active',name:'Unrelated active workout',start:now,exercises:[],swaps:[]});
        }""")
        await page.goto(BASE+"/#session/set-correct")
        await page.reload()
        async def enter_correction():
            await page.get_by_text("Correct logged weight or reps",exact=True).click()
            await page.get_by_role("button",name="Correct Barbell bench press, set 1",exact=True).click()
            await page.get_by_label("Recorded weight (lb)",exact=True).fill("100")
            await page.get_by_label("Recorded reps",exact=True).fill("7")
        await enter_correction()
        await page.evaluate("""async()=>{
          const stored=await RWDB.get('sessions','set-correct');
          stored.workoutNote='Newer note to keep';await RWDB.put('sessions',stored.id,stored);
        }""")
        await page.get_by_role("button",name="Save corrected set",exact=True).click()
        await expect(page.get_by_text("This workout changed. Reopen History before making your correction.",exact=True)).to_be_visible()
        assert (await page.evaluate("()=>RWDB.get('sessions','set-correct')"))["volumeLb"]==960
        await page.reload()
        await enter_correction()
        await page.get_by_role("button",name="Save corrected set",exact=True).click()
        await expect(page.get_by_text("Corrected set saved.",exact=True)).to_be_visible()
        corrected,later,active=await page.evaluate("""async()=>[await RWDB.get('sessions','set-correct'),
          await RWDB.get('sessions','set-later'),await RWDB.get('kv','active')]""")
        assert corrected["volumeLb"]==700 and corrected["setCount"]==1 and corrected["prs"]==[]
        assert corrected["workoutNote"]=="Newer note to keep" and corrected["coachReview"]["status"]=="stale"
        assert (corrected["exercises"][0]["sets"][0]["w"],corrected["exercises"][0]["sets"][0]["r"])==("100","7")
        assert later["workoutNote"]=="Later note" and later["volumeLb"]==920
        assert "115 lb × 8" in later["prs"][0]["text"] and "previous best 100 lb" in later["prs"][0]["text"]
        assert active["id"]=="unrelated-active"
        await page.add_init_script("""window.RW_NATIVE={heartRateImport:true};window.healthMessages=[];
          window.ReactNativeWebView={postMessage:x=>healthMessages.push(JSON.parse(x))};""")
        await page.evaluate("""async()=>{
          const start=Date.now()-1800000;
          await RWDB.put('sessions','health-correct',{id:'health-correct',name:'Test run',source:'repwright',start,
            end:start+120000,setCount:1,volumeLb:0,prs:[],exercises:[{uid:'bike',name:'Spin bike',exId:'spin-bike-intervals',
              kind:'cardio',sets:[{id:'bike-first',t:'n',done:true,min:'2',at:start+120000}]}]});
        }""")
        await page.goto(BASE+"/#session/health-correct")
        await page.reload()
        import_hr=page.get_by_role("button",name="Import Apple Watch heart rate",exact=True)
        await import_hr.click()
        await page.evaluate("""async()=>{
          const row=await RWDB.get('sessions','health-correct');
          row.workoutNote='Newer Apple Health workout note';
          await RWDB.put('sessions',row.id,row);
          const request=healthMessages.findLast(item=>item.type==='importHeartRate');
          dispatchEvent(new CustomEvent('rw-heart-rate',{detail:{id:request.id,bpm:142}}));
        }""")
        await expect(page.get_by_text("This workout changed. Reopen it before importing heart rate.",exact=True)).to_be_visible()
        stale=await page.evaluate("()=>RWDB.get('sessions','health-correct')")
        assert stale["workoutNote"]=="Newer Apple Health workout note" and not stale["exercises"][0]["sets"][0].get("hr")
        await page.reload()
        await import_hr.click()
        await page.evaluate("""()=>{
          const request=healthMessages.findLast(item=>item.type==='importHeartRate');
          dispatchEvent(new CustomEvent('rw-heart-rate',{detail:{id:request.id,bpm:142}}));
        }""")
        await expect(page.get_by_text("Avg. heart rate 142 bpm (Apple Health)",exact=False)).to_be_visible()
        measured=await page.evaluate("()=>RWDB.get('sessions','health-correct')")
        assert measured["workoutNote"]=="Newer Apple Health workout note"
        assert measured["exercises"][0]["sets"][0]["hrSource"]=="health"
        async def edit_bpm():
            await page.get_by_text("Log or edit cardio heart rate",exact=True).click()
            await page.get_by_role("button",name="Edit heart rate for Spin bike, set 1",exact=True).click()
        await edit_bpm()
        bpm=page.get_by_label("Average heart rate (bpm)",exact=True)
        await expect(bpm).to_have_value("142")
        save=page.get_by_role("button",name="Save heart rate",exact=True)
        await bpm.fill("301")
        await save.click()
        await expect(page.get_by_text("Enter a recorded average from 1 to 300 bpm.",exact=True)).to_be_visible()
        await bpm.fill("151")
        await page.evaluate("""async()=>{
          const row=await RWDB.get('sessions','health-correct');row.workoutNote='Concurrent cardio note';
          row.exercises[0].sets[0].dist='2.4';await RWDB.put('sessions',row.id,row);
        }""")
        await save.click()
        await expect(page.get_by_text("This workout changed. Reopen History before saving heart rate.",exact=True)).to_be_visible()
        await page.reload()
        await edit_bpm()
        await bpm.fill("151")
        await save.click()
        await expect(page.get_by_text("Avg. heart rate 151 bpm (entered)",exact=False)).to_be_visible()
        await expect(page.get_by_text("Saved 151 bpm in History.",exact=True)).to_be_visible()
        fixed=await page.evaluate("()=>RWDB.get('sessions','health-correct')")
        assert fixed["workoutNote"]=="Concurrent cardio note"
        assert fixed["exercises"][0]["sets"][0]["dist"]=="2.4" and fixed["exercises"][0]["sets"][0]["min"]=="2"
        assert fixed["exercises"][0]["sets"][0]["hr"]=="151" and "hrSource" not in fixed["exercises"][0]["sets"][0]
        await page.reload()
        await expect(page.get_by_text("Avg. heart rate 151 bpm (entered)",exact=False)).to_be_visible()
        await page.evaluate("""async()=>{
          const t=Date.now()-3600000;
          await RWDB.put('sessions','rir-history',{id:'rir-history',name:'Private rating fixture',
            source:'repwright',start:t,end:t+180000,workoutNote:'Private workout note',
            setCount:2,volumeLb:2025,prs:[],coachReview:{status:'ready',summary:'Prior unchanged Coach review'},
            exercises:[{uid:'b',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',sets:[
              {id:'a',t:'n',done:true,at:t+30000,w:'135',r:'8',u:'lb',rir:3},
              {id:'b',t:'n',done:true,at:t+60000,w:'135',r:'7',u:'lb',rpe:'8',
                feedback:{effort:'hard',note:'Private existing set note'}}]}]});
        }""")
        await page.goto(BASE+"/#session/rir-history")
        await page.reload()
        read_rir=lambda:page.evaluate("()=>RWDB.get('sessions','rir-history')")
        unaffected=lambda:page.evaluate("async()=>[await RWDB.get('kv','active'),(await RWDB.all('sessions')).filter(([k])=>k!=='rir-history')]")
        initial=await read_rir()
        siblings=await unaffected()
        opening=page.get_by_role("button",name="Barbell bench press, set 2 reps in reserve",exact=True)
        modal=page.get_by_role("dialog",name="Edit reps in reserve")
        rating=modal.get_by_role("combobox",name="Reps in reserve",exact=True)
        save_rating=modal.get_by_role("button",name="Save rating",exact=True)
        async def edit_rir():
            await expect(page.get_by_role("heading",name="Private rating fixture")).to_be_visible()
            if not await opening.is_visible():
                await page.get_by_text("Log or edit set feedback",exact=True).click()
            await opening.click()
            await expect(modal).to_be_visible()
        await edit_rir()
        await expect(rating).to_have_value("none")
        await rating.select_option("0")
        assert await read_rir()==initial
        await modal.get_by_role("button",name="Cancel",exact=True).click()
        await expect(modal).not_to_be_visible()
        assert await read_rir()==initial
        await edit_rir()
        await rating.select_option("0")
        await save_rating.click()
        await expect(modal).not_to_be_visible()
        with_zero=await read_rir()
        expected={**initial,"exercises":[{**initial["exercises"][0],"sets":[
            initial["exercises"][0]["sets"][0],{**initial["exercises"][0]["sets"][1],"rir":0}]}]}
        assert with_zero==expected and type(with_zero["exercises"][0]["sets"][1]["rir"]) is int
        await page.reload()
        await expect(page.locator("[data-set-feedback]").filter(has_text="Private existing set note")).to_contain_text("0 reps in reserve")
        await edit_rir()
        await expect(rating).to_have_value("0")
        await rating.select_option("none")
        await save_rating.click()
        await expect(modal).not_to_be_visible()
        assert await read_rir()==initial
        await page.reload()
        await expect(page.locator("[data-set-feedback]").filter(has_text="Private existing set note")).not_to_contain_text("0 reps in reserve")
        await edit_rir()
        await rating.select_option("9")
        winner=await page.evaluate("""async()=>{
          const row=await RWDB.get('sessions','rir-history');
          row.exercises[0].sets[1].rir=4;row.workoutNote='Newer private workout note';
          await RWDB.put('sessions',row.id,row);return row;
        }""")
        await save_rating.click()
        await expect(modal.get_by_role("status")).to_contain_text("This workout changed")
        assert await read_rir()==winner and await unaffected()==siblings
        assert not posts, posts
        assert not errors, errors
        await finished_sparse_set_preserves_label(browser)
        await sided_history_keeps_exact_row(browser)
        await named_sided_history_correction_requires_exact_new_evidence(browser)
        await browser.close()
    print("PASS History: repair only the exact recorded set, keep metrics, reject stale edits; no AI requests.")

asyncio.run(main())
