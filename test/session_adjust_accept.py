"""Chromium acceptance for readiness check-in, time budget and equipment deferral (RW-P47/P48/P49).
Run against a local server: PORT=3187 node server.js; REPWRIGHT_CHROMIUM=... python test/session_adjust_accept.py
Uses a fresh browser context, synthetic data and blocks every external host."""
import asyncio, datetime, os
from playwright.async_api import async_playwright, expect

BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
CHROMIUM = os.environ.get("REPWRIGHT_CHROMIUM")
DOW = (datetime.date.today().weekday() + 1) % 7

async def optional_phase_time_budget(browser):
    """A protected 14-minute lift does not fit 15 minutes with 10 more planned optional minutes."""
    context=await browser.new_context(viewport={"width":390,"height":844},is_mobile=True,has_touch=True,service_workers="block")
    attempted=[]
    async def local_only(route):
        if not route.request.url.startswith(BASE+"/") or route.request.method!="GET":
            attempted.append((route.request.method,route.request.url))
            return await route.abort()
        if route.request.url.endswith("/api/health"):
            return await route.fulfill(json={"ok":True,"ai":False,"passcode":False})
        return await route.continue_()
    await context.route("**/*",local_only)
    page=await context.new_page()
    errors=[]
    page.on("pageerror",lambda e:errors.append(str(e)))
    await page.goto(BASE+"/#today")
    await page.wait_for_function("()=>!!window.__rw?.state.S")
    await page.evaluate("""async()=>{
      const now=new Date(),dow=now.getDay();
      const date=new Date(+now-now.getTimezoneOffset()*60000).toISOString().slice(0,10);
      const id='phase-time-plan';
      await RWDB.put('programs',id,{id,name:'Phase time fixture',weeksTotal:1,blocks:[{name:'Build',weeks:[1],days:[
        {dow,name:'Protected strength',phaseTargets:{version:1,warmup:5,cooldown:5},items:[
          {exId:'barbell-back-squat',kind:'main',sets:4,reps:'5',rest:180}
        ]}
      ]}]});
      const state=await RWDB.get('kv','state') ?? window.__rw.state.S;
      Object.assign(state,{imported:true,activeProgramId:id,startDate:date});
      Object.assign(state.settings,{coachAutoApply:false,readinessCheckIn:true,guideAutoStart:false,aiConsent:false});
      await RWDB.put('kv','state',state);
    }""")
    await page.reload()
    read=lambda:page.evaluate("()=>Promise.all([RWDB.get('kv','active'),RWDB.get('programs','phase-time-plan'),RWDB.all('sessions')])")
    original=await read()
    await page.get_by_role("button",name="Start workout: Protected strength",exact=True).click()
    adjust=page.locator("#sheet")
    await expect(adjust.get_by_role("heading",name="Quick check-in")).to_be_visible()
    await expect(adjust.locator('#rcMinutes option[value=""]')).to_have_text(
        "Full session (about 24 min, including optional warm-up/cool-down)")
    await adjust.locator("#rcMinutes").select_option("15")
    await adjust.get_by_role("button",name="Continue",exact=True).click()
    await expect(adjust.locator("#rdKeep")).to_be_visible()
    assert await read()==original
    await adjust.locator("#rdKeep").click()
    await expect(page).to_have_url(BASE+"/#train")

    async def protected_review(minutes):
        await expect(adjust.get_by_role("heading",name="Review the 15-minute limit",exact=True)).to_be_visible()
        await expect(adjust).to_contain_text(f"About {minutes} min left")
        await expect(adjust).to_contain_text("optional")
        await expect(adjust).to_contain_text("The remaining work exceeds your time limit.")
        await expect(adjust.locator('[data-act="propAccept"], [data-act="propEdit"]')).to_have_count(0)
        await adjust.get_by_role("button",name="OK",exact=True).click()
    await protected_review(24)
    active=await read()
    assert active[1:]==original[1:] and not active[0].get("prePost")
    assert active[0]["phaseTargets"]=={"version":1,"warmup":5,"cooldown":5}
    (main,)=active[0]["exercises"]
    assert main["role"]=="main" and len(main["sets"])==4 and not any(row.get("done") for row in main["sets"])

    async def open_fit(minutes):
        await page.get_by_role("button",name="Adjust today",exact=True).click()
        await expect(adjust).to_contain_text(f"Currently about {minutes} min left including rest and optional")
        await adjust.locator("#adjMin").select_option("15")
        await adjust.get_by_role("button",name="Fit it",exact=True).click()
    await open_fit(24)
    await protected_review(24)
    assert await read()==active

    await page.goto(BASE+"/#coach")
    await page.locator("#coachIn").fill("I only have 15 minutes left in this workout")
    await page.locator("#coachForm button.pri").click()
    reply=page.locator("#chat .msg.a").last
    await expect(reply).to_contain_text("About 24 min left")
    await expect(reply).to_contain_text("optional warm-up/cool-down")
    await expect(reply).to_contain_text("The remaining work exceeds your time limit.")
    await expect(reply.locator('[data-act="coachChangeConfirm"]')).to_have_count(0)
    assert await read()==active

    await page.goto(BASE+"/#train")
    prep=page.locator("#view:has([data-phase-card])")
    await page.evaluate("()=>{for(const p of ['warmup','cooldown'])sessionStorage.setItem('br-phase-options-'+p,'1');document.querySelectorAll('details[data-phase-options]').forEach(d=>d.open=true)}")
    await page.evaluate("async()=>{document.querySelectorAll('.train-more,.phase-fold').forEach(d=>d.open=true);for(let i=0;i<40;i++){const b=document.querySelector('.exc-fold[aria-expanded=false]');if(!b)break;b.click();await new Promise(r=>setTimeout(r,30));}}")
    await prep.get_by_label("Warm-up actual minutes").fill("2")
    await prep.get_by_role("button",name="Log warm-up",exact=True).click()
    await expect(prep).to_contain_text("Warm-up: 2 min")
    reported=await read()
    assert reported[0]["prePost"]["warmup"]["minutes"]==2
    assert reported[0]["phaseTargets"]==active[0]["phaseTargets"]
    await open_fit(19)
    await protected_review(19)
    assert await read()==reported
    assert not attempted and not errors,(attempted,errors)
    await context.close()


async def paired_time_budget(browser):
    """Time fitting never gives a unilateral prescription with an orphan side."""
    context=await browser.new_context(viewport={"width":390,"height":844},is_mobile=True,has_touch=True,
                                      service_workers="block",timezone_id="UTC")
    attempted=[]
    async def local_only(route):
        if not route.request.url.startswith(BASE+"/") or route.request.method!="GET":
            attempted.append((route.request.method,route.request.url));return await route.abort()
        if route.request.url.endswith("/api/health"):
            return await route.fulfill(json={"ok":True,"ai":False,"passcode":False})
        return await route.continue_()
    await context.route("**/*",local_only)
    page=await context.new_page()
    errors=[]
    page.on("pageerror",lambda e:errors.append(str(e)))
    await page.clock.set_fixed_time("2026-12-07T12:00:00Z")
    await page.goto(BASE+"/#coach")
    field=page.locator("#coachIn")
    await expect(field).to_be_visible()
    await page.evaluate("""async()=>{
      const now=Date.now(),row=(id,side)=>({id,...(side?{side}:{}),t:'n',done:false,r:'',w:'',u:'lb'});
      const S=(await RWDB.get('kv','state'))??window.__rw.state.S;
      Object.assign(S.settings,{coachAutoApply:false,aiConsent:false,liveVoiceConsent:false,guideAutoStart:false,automaticWorkoutReviews:false});
      await RWDB.put('kv','state',S);
      await RWDB.put('programs','paired-time-plan',{id:'paired-time-plan',name:'Untouched plan',weeksTotal:1,
        blocks:[{name:'Week',weeks:[1],days:[{dow:1,name:'Lower',items:[{exId:'barbell-bench-press',kind:'main',sets:4,reps:'6',rest:240}]}]}]});
      const w={id:'budget-paired-exact',programId:'paired-time-plan',wk:1,dow:1,name:'Paired accessory fixture',start:now-180000,swaps:[],
        phaseTargets:{version:1,warmup:3,cooldown:2},prePost:{version:1,warmup:{status:'performed',minutes:3,at:now-160000,category:'general'}},
        exercises:[
          {uid:'prior',exId:'spin-bike-steady',name:'Spin bike',kind:'cardio',target:{sets:1,reps:'5 min',rest:0},
            sets:[{id:'finished',t:'n',done:true,min:'5',at:now-30000,hr:'145'}]},
          {uid:'main',exId:'barbell-bench-press',name:'Barbell bench press',role:'main',kind:'strength',
            target:{sets:4,reps:'6',rest:240},sets:[0,1,2,3].map(i=>row('bench-'+i))},
          {uid:'paired',exId:'single-arm-dumbbell-row-bench-supported',name:'Single-arm dumbbell row',role:'acc',sides:true,kind:'strength',
            target:{sets:2,reps:'8',rest:180},sets:[row('left1','L'),row('right1','R'),row('left2','L'),row('right2','R')]}]};
      await RWDB.put('kv','active',w);
    }""")
    await page.reload()
    await page.wait_for_function("()=>window.__rw?.state.ACTIVE?.id==='budget-paired-exact'")
    read=lambda:page.evaluate("()=>Promise.all([RWDB.get('kv','active'),RWDB.all('programs'),RWDB.all('sessions')])")
    baseline=await read()
    async def ask(minutes):
        answers=page.locator("#chat .msg.a")
        count=await answers.count()
        await field.fill(f"I only have {minutes} minutes left in this workout")
        await field.press("Enter")
        await expect(answers.nth(count)).to_be_visible()
        return answers.nth(count)

    exact=await ask(25)
    await expect(exact).to_contain_text("The remaining work exceeds your time limit.")
    await expect(exact.locator("[data-act=coachChangeConfirm]")).to_have_count(0)
    assert await read()==baseline

    positive=await ask(26)
    await expect(positive).to_contain_text("1 complete working set (both sides)")
    confirm=positive.get_by_role("button",name="Make this change",exact=True)
    await expect(confirm).to_be_visible()
    assert await read()==baseline
    await confirm.click()
    undo=positive.get_by_role("button",name="Undo",exact=True)
    await expect(undo).to_be_visible()
    done=await read()
    previous=baseline[0]["exercises"][2]
    assert done[0]["exercises"]==[*baseline[0]["exercises"][:2],{**previous,
        "sets":previous["sets"][:2],"target":{**previous["target"],"sets":1}}]
    assert done[0]["prePost"]==baseline[0]["prePost"] and done[0]["phaseTargets"]==baseline[0]["phaseTargets"]
    assert done[1:]==baseline[1:]
    await undo.click()
    await expect(undo).to_have_count(0)
    assert await read()==baseline

    # A partially logged pair keeps both rows and original ordinals. An
    # untouched pair after it can still be removed when the result fits.
    async def reseed(mode):
        await page.evaluate("""mode=>{
          return RWDB.get('kv','active').then(w=>{
            const row=w.exercises[2];
            if(mode==='partial'){
              Object.assign(row.sets[0],{done:true,w:'25',r:'8',at:Date.now()-10000,feedback:{note:'Logged left side'}});
            }else if(mode==='started group'){
              Object.assign(row.sets[0],{done:false,w:'',r:''});
              delete row.sets[0].at;delete row.sets[0].feedback;
              row.group='verified-superset';
              w.exercises.push({uid:'group-sibling',exId:'dumbbell-curl',name:'Dumbbell curl',kind:'strength',
                group:row.group,sets:[{id:'sibling',t:'n',done:true,w:'25',u:'lb',r:'10',at:Date.now()-8000}]});
            }
            return RWDB.put('kv','active',w);
          });
        }""",mode)
        await page.reload()
        await expect(page.locator("#chat")).to_contain_text("Fit today into 26 minutes")
        return await read()
    partial=await reseed("partial")
    partial_card=await ask(25)
    await expect(partial_card).to_contain_text("1 complete working set (both sides)")
    await partial_card.get_by_role("button",name="Make this change",exact=True).click()
    partial_undo=partial_card.get_by_role("button",name="Undo",exact=True)
    await expect(partial_undo).to_be_visible()
    after_partial=await read()
    assert after_partial[0]["exercises"][2]["sets"]==partial[0]["exercises"][2]["sets"][:2]
    assert after_partial[0]["exercises"][:2]==partial[0]["exercises"][:2] and after_partial[1:]==partial[1:]
    await partial_undo.click()
    await expect(partial_undo).to_have_count(0)
    assert await read()==partial

    group=await reseed("started group")
    group_card=await ask(26)
    await expect(group_card).to_contain_text("The remaining work exceeds your time limit.")
    await expect(group_card.locator("[data-act=coachChangeConfirm]")).to_have_count(0)
    assert await read()==group

    assert not attempted and not errors,(attempted,errors)
    await context.close()
    print("PASS Chromium: time-limited Coach edits preserve both sides, phase records, and exact Undo")


async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=CHROMIUM)
        context = await browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
        async def local_only(route):
            await (route.continue_() if route.request.url.startswith(BASE + "/") else route.abort())
        await context.route("**/*", local_only)
        page = await context.new_page(); page.set_default_timeout(8000)
        errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
        await page.goto(BASE)
        await page.evaluate("""async (dow) => {
          const id = 'adj-plan';
          await window.RWDB.put('programs', id, {id, name:'Adjust plan', weeksTotal:1, blocks:[{name:'Build', weeks:[1], days:[{dow, name:'Lower', items:[
            {exId:'barbell-back-squat', kind:'main', sets:4, reps:'5', rest:180},
            {exId:'leg-press', kind:'acc', sets:3, reps:'10', rest:90},
            {exId:'lying-leg-curl', kind:'acc', sets:3, reps:'12', rest:60},
            {exId:'standing-calf-raise', kind:'acc', sets:3, reps:'12', rest:60}]}]}]});
          const s = await window.RWDB.get('kv','state');
          await window.RWDB.put('kv','state', {...s, imported:true, activeProgramId:id, startDate:new Date(Date.now() - new Date().getTimezoneOffset()*60000).toISOString().slice(0,10)});
        }""", DOW)
        await page.reload()

        # 1. Skip leaves the plan untouched.
        await page.locator("[data-act=startDay]").first.click()
        await expect(page.locator(".sheet h3")).to_have_text("Quick check-in")
        await page.locator("#rcSkip").click()
        await expect(page).to_have_url(BASE + "/#train")
        active = await page.evaluate("async () => (await window.RWDB.get('kv','active'))")
        assert [len(e["sets"]) for e in active["exercises"]] == [4, 3, 3, 3], active
        assert "readiness" not in active
        await page.evaluate("async () => { await window.RWDB.del('kv','active'); }")
        await page.goto(BASE + "/#today"); await page.reload()

        # 2. Urgent symptom: no workout starts unless the athlete overrides.
        await page.locator("[data-act=startDay]").first.click()
        await page.locator("#rcText").fill("feeling dizzy and light headed")
        await page.locator("#rcGo").click()
        await expect(page.locator(".sheet h3")).to_have_text("Don’t train today")
        await page.locator("#rdStop").click()
        assert await page.evaluate("async () => !(await window.RWDB.get('kv','active'))")

        # 3. Low readiness applies conservative changes, keeps the main lift, and can be undone.
        await page.locator("[data-act=startDay]").first.click()
        await expect(page.locator("#rcText")).to_have_value("feeling dizzy and light headed")   # today's answers reused
        await page.locator("#rcText").fill("")
        await page.locator("label.chip", has_text="Poor").click()
        await page.locator("label.chip", has_text="Very sore").click()
        await page.locator("#rcGo").click()
        await expect(page.locator(".sheet h3")).to_have_text("Take it easier today")
        await page.locator("#rdUse").click()
        await expect(page).to_have_url(BASE + "/#train")
        active = await page.evaluate("async () => (await window.RWDB.get('kv','active'))")
        assert [len(e["sets"]) for e in active["exercises"]] == [4, 2, 2, 2], active
        assert active["readiness"]["applied"] is True
        assert active["exercises"][1]["plannedValues"]["sets"] == 3
        assert active["exercises"][0]["planned"] == "barbell-back-squat"
        await expect(page.locator("text=Adjusted today")).to_contain_text("Check-in")

        # 4. Typed Coach requests: defer an occupied station, then fit the time budget.
        await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
        await page.locator("#guideStart").click()
        async def say(words):
            await page.locator("#liveCoachText").fill(words)
            await page.locator("#liveCoachSend").click()
        if await page.locator("#liveCoachText").count() == 0:
            await page.get_by_role("button", name="Talk to Coach").first.click()
        await say("the squat rack is taken")
        await expect(page.locator("#liveCoachStatus")).to_contain_text("to the end")
        await page.locator("#liveCoachConfirm").click()
        await expect(page.locator("#liveCoachStatus")).to_contain_text("Moved")
        order = await page.evaluate("async () => (await window.RWDB.get('kv','active')).exercises.map(e => e.exId)")
        assert order[-1] == "barbell-back-squat" and order[0] == "leg-press", order
        await say("skip for now")
        await page.locator("#liveCoachConfirm").click()
        await say("I need to leave in fifteen minutes")
        # The existing short-on-time proposal opens for review in place of the Coach panel.
        await expect(page.locator(".sheet h3")).to_contain_text("15 minutes")
        assert await page.evaluate("async () => (await window.RWDB.get('kv','active')).exercises.every(e => !e.skipped)"), "nothing changes before Accept"
        assert not errors, errors
        await optional_phase_time_budget(browser)
        await paired_time_budget(browser)
        await browser.close()
    print("PASS Chromium 390px: check-in skip/urgent/ease/undo data, Coach defer, time budget proposal")

asyncio.run(main())
