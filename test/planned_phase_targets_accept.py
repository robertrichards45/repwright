"""Optional timer targets follow a saved plan without being recorded as workout activity."""
import asyncio, os
from datetime import datetime, timedelta, timezone
from playwright.async_api import async_playwright, expect

async def _finish_tap(pg, button):
    """Tap Finish; if the early-finish confirmation (#942) opens, confirm it. Otherwise behaves as before."""
    await button.click()
    confirm = pg.locator('#sheet [data-act="finishW"][data-confirmed="1"]')
    try: await confirm.wait_for(state="visible", timeout=1200)
    except Exception: return
    await confirm.click()

BASE=os.environ.get("REPWRIGHT_TEST_URL","http://127.0.0.1:3187").rstrip("/")

async def main():
    async with async_playwright() as p:
        browser=await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx=await browser.new_context(viewport={"width":390,"height":844},is_mobile=True,has_touch=True,timezone_id="UTC")
        requests=[]
        async def route(r):
            if not r.request.url.startswith(BASE+"/"): return await r.abort()
            requests.append(r.request.url)
            return await r.continue_()
        await ctx.route("**/*",route)
        page=await ctx.new_page(); errors=[]
        page.on("pageerror",lambda e:errors.append(str(e)))
        await page.clock.set_fixed_time(datetime(2026,12,7,12,tzinfo=timezone.utc))
        await page.goto(BASE+"/#build")
        await page.wait_for_selector("#rwBuildCustomize"); await page.evaluate("()=>{const d=document.querySelector(\'#rwBuildCustomize\');if(!d.open)d.querySelector(\'summary\').click()}")  # Quick Build folds the full form
        await page.evaluate("()=>navigator.serviceWorker.ready")
        await page.reload()
        await ctx.set_offline(True)
        await page.reload()
        await page.locator("#rwBuildMinutes").select_option("30")
        await page.wait_for_function("()=>{const d=document.querySelector('#rwBuildCustomize');if(d)d.open=true;return !!d}"); await page.locator(".builder-build [data-premium=buildRules]").first.click()
        await expect(page.get_by_role("heading",name="Review your plan")).to_be_visible()
        warm=page.get_by_label("Warm-up target minutes",exact=True)
        cool=page.get_by_label("Cool-down target minutes",exact=True)
        await warm.fill("16")
        await page.get_by_role("button",name="Save for later").click()
        await expect(page.locator(".toast")).to_contain_text("whole number from 1 to 15")
        assert await page.evaluate("()=>RWDB.all('programs')")==[]
        await warm.fill("15"); await cool.fill("15")
        await page.get_by_role("button",name="Save for later").click()
        await expect(page.locator(".toast")).to_contain_text("exceeds your 30-minute session limit")
        await expect(page.get_by_role("heading",name="Review your plan")).to_be_visible()
        assert await page.evaluate("()=>RWDB.all('programs')")==[]
        await expect(page.locator("#rwBuilderTimeBudget")).to_contain_text("30 min for phase targets")
        await page.locator("#rwBuildMinutes").select_option("120")
        await page.wait_for_function("()=>{const d=document.querySelector('#rwBuildCustomize');if(d)d.open=true;return !!d}"); await page.locator(".builder-build [data-premium=buildRules]").first.click()
        await expect(page.get_by_role("heading",name="Review your plan")).to_be_visible()
        await page.locator("#rwPlanName").fill("Fixture phase targets")
        await warm.fill("7"); await cool.fill("4")
        await expect(page.locator("#rwBuilderTimeBudget")).to_contain_text("11 min for phase targets")
        await page.get_by_role("button",name="Save & start plan").click()
        await expect(page.get_by_role("button",name="Start workout:",exact=False)).to_be_visible()
        saved=(await page.evaluate("()=>RWDB.all('programs')"))[0][1]
        def days(blocks): return [d for b in blocks for d in b["days"]]
        assert saved["name"]=="Fixture phase targets"
        assert all(d["phaseTargets"]=={"version":1,"warmup":7,"cooldown":4} for d in days(saved["blocks"])+days(saved["original"]))
        assert not await page.evaluate("()=>RWDB.get('kv','active')")
        # The warm-up card is one of Today's optional cards.
        await page.evaluate("async()=>{const st=await RWDB.get('kv','state');await RWDB.put('kv','state',{...st,settings:{...st.settings,dashboardLayout:{order:[],hidden:[]}}})}"); await page.reload()
        preview=page.locator('details[aria-label="Optional warm-up and cool-down preview"]')
        await preview.locator("summary").click()
        await expect(preview).to_contain_text("Optional planned target: 7 min.")
        await page.evaluate("""async()=>{const s=window.__rw.state.S;
          // This scenario exercises automatic guidance after an explicit opt-in.
          s.settings.guideAutoStart=true;
          s.settings.guideEffort=true;
          s.settings.guideSpoken=false;
          s.profile.equipment=[...(s.profile.equipment||[]),'rw','bk'];
          await RWDB.put('kv','state',s);
          const [id,plan]=(await RWDB.all('programs'))[0];
          if(plan.preferences)plan.preferences.gear=[...(plan.preferences.gear||[]),'rw','bk'];
          for(const block of plan.blocks)for(const day of block.days){
            day.phaseActivities={version:1,warmup:'rowing-machine-steady',cooldown:null};
            if(day.items.some(x=>['main','strength','power','acc','superset'].includes(x.kind))){
              if(!day.items.some(x=>x.kind==='cardio'))day.items.push({exId:'spin-bike-steady',ex:'Spin bike',kind:'cardio',sets:1,reps:'8 min',rest:0});
              day.phaseStepOrder={version:1,warmup:['opening','cardio','lift']};
            }
          }
          await RWDB.put('programs',id,plan);
        }""")
        await page.reload()
        order=page.get_by_role("region",name="Workout order")
        await expect(order.locator("ol > li").first).to_contain_text("Warm-up: rowing machine, 7 min")
        assert not await page.evaluate("()=>RWDB.get('kv','active')")
        # A saved plan renders the same optional named phases as the
        # first and last rows of the schedule, without creating a workout.
        bookend_before=await page.evaluate("()=>RWDB.all('programs')")
        await page.evaluate("""async()=>{
          const [id,p]=(await RWDB.all('programs'))[0];
          const day=p.blocks[0].days.find(d=>d.dow===1);
          day.phaseActivities={version:1,warmup:'rowing-machine-steady',cooldown:'spin-bike-steady'};
          await RWDB.put('programs',id,p);
        }""")
        bookend_saved=await page.evaluate("()=>RWDB.all('programs')")
        monday=next(d for d in bookend_saved[0][1]["blocks"][0]["days"] if d["dow"]==1)
        await page.goto(BASE+"/#plan")
        await page.reload()
        schedule=page.locator('.plan-session').filter(has=page.locator('[data-act="startDay"][data-dow="1"]'))
        rows=schedule.locator('.plan-exercises > .li')
        await expect(rows.first).to_contain_text("Warm-up")
        await expect(rows.first).to_contain_text("rowing machine, 7 min")
        await expect(rows.nth(1)).to_contain_text(monday["items"][0]["ex"])
        await expect(rows.last).to_contain_text("Cool-down")
        await expect(rows.last).to_contain_text("stationary bike, 4 min")
        await expect(rows.first).to_contain_text("Optional")
        await expect(rows.last).to_contain_text("Optional")
        await expect(schedule.locator('[data-planned-phase]')).to_have_count(2)
        assert "Warm-up target:" not in await schedule.inner_text()
        assert "Cool-down opening activity:" not in await schedule.inner_text()
        assert await page.evaluate("()=>RWDB.all('programs')")==bookend_saved
        assert not await page.evaluate("()=>RWDB.get('kv','active')")
        await page.evaluate("async ([[id,p]])=>RWDB.put('programs',id,p)",bookend_before)
        await page.reload()
        # Stage one exact lift for one named week before saving the day.
        plans_before=await page.evaluate("()=>RWDB.all('programs')")
        seeded=plans_before[0][1]
        target_day=next(d for d in seeded["blocks"][0]["days"] if d["dow"]==1)
        await page.goto(BASE+"/#edit/1:1:week")
        first=page.get_by_role("button",name="Add lift warm-up steps",exact=True).first
        # Open the first eligible lift's collapsed section before activating.
        await page.locator('summary',has_text='Optional lift steps').first.click()
        exercise_index=int(await first.get_attribute("data-i"))
        phase_name=target_day["items"][exercise_index]["ex"]
        await first.click()
        drawer=page.get_by_role("dialog",name=f"Plan {phase_name} warm-up steps")
        await drawer.get_by_label("Activity 1",exact=True).select_option("spin-bike-steady")
        await drawer.get_by_label("Step 1 planned minutes",exact=True).fill("2")
        await drawer.get_by_label("Activity 2",exact=True).select_option("rowing-machine-steady")
        await drawer.get_by_label("Step 2 planned minutes",exact=True).fill("3")
        await drawer.get_by_role("button",name="Review steps").click()
        review=page.get_by_role("dialog",name=f"Review planned {phase_name} warm-up")
        await expect(review).to_contain_text("2 min easy stationary bike")
        await expect(review).to_contain_text("3 min easy rowing machine")
        await review.get_by_role("button",name="Keep in plan draft").click()
        assert await page.evaluate("()=>RWDB.all('programs')")==plans_before
        assert await page.evaluate("()=>RWDB.get('kv','active')") is None
        await page.get_by_role("button",name="Save changes",exact=True).click()
        await expect(page.locator(".toast")).to_contain_text("Saved for week 1 only")
        planned=(await page.evaluate("()=>RWDB.all('programs')"))[0][1]
        week1=next(d for d in planned["blocks"][0]["days"] if d["dow"]==1)
        recipe=week1["items"][exercise_index]["exercisePhaseRoutines"]
        assert recipe["warmup"]==[{"id":"spin-bike-steady","minutes":2},{"id":"rowing-machine-steady","minutes":3}]
        assert {**week1, "items":target_day["items"]}==target_day
        assert target_day["items"][:exercise_index]+target_day["items"][exercise_index+1:]==week1["items"][:exercise_index]+week1["items"][exercise_index+1:]
        assert all("exercisePhaseRoutines" not in it for b in planned["blocks"] if 1 not in b["weeks"] for d in b["days"] for it in d["items"])
        await page.goto(BASE+"/#today")
        await page.get_by_role("button",name="Start workout:",exact=False).click()
        skip=page.locator("#rcSkip")
        phases=page.locator("#view:has([data-phase-card])")
        # Starting now checks the persisted plan asynchronously before opening readiness.
        await expect(skip.or_(phases).first).to_be_visible(timeout=10000)
        if await skip.is_visible(): await skip.click()
        await expect(phases.locator("#phaseTarget_warmup")).to_have_value("7")
        rows=(await page.evaluate("()=>RWDB.get('kv','active')"))["exercises"]
        assert sum(row.get("exercisePhaseRoutines",{}).get("warmup")==recipe["warmup"] for row in rows)==1,rows
        await expect(page.locator("#guidedStatus")).to_contain_text("Start with your planned warm-up")
        await expect(page.locator("#guidedStatus")).not_to_contain_text("Next up,")
        assert not (await page.evaluate("()=>RWDB.get('kv','active')")).get("prePost")
        assert (await page.evaluate("()=>RWDB.get('kv','active')"))["phaseActivities"]["warmup"]=="rowing-machine-steady"
        assert (await page.evaluate("()=>RWDB.get('kv','active')"))["phaseStepOrder"]["warmup"]==["opening","cardio","lift"]
        await expect(page.locator("#guidedStatus")).to_contain_text("rowing machine")
        before_edit=await page.evaluate("()=>RWDB.get('kv','active')")
        # Timer and editing controls sit under "Timer and options" on the warm-up and cool-down cards.
        await page.evaluate("()=>{for(const p of ['warmup','cooldown'])sessionStorage.setItem('br-phase-options-'+p,'1');document.querySelectorAll('details[data-phase-options]').forEach(d=>d.open=true)}")
        await phases.get_by_role("button",name="Edit warm-up opening",exact=True).click()
        opener=page.get_by_label("Warm-up opening activity",exact=True)
        await opener.select_option("spin-bike-steady")
        assert await page.evaluate("()=>RWDB.get('kv','active')")==before_edit
        await page.get_by_role("button",name="Save activity",exact=True).click()
        await expect(phases).to_contain_text("stationary bike")
        after_edit=await page.evaluate("()=>RWDB.get('kv','active')")
        assert after_edit["phaseActivities"]["warmup"]=="spin-bike-steady"
        assert {k:v for k,v in after_edit.items() if k!="phaseActivities"}=={k:v for k,v in before_edit.items() if k!="phaseActivities"}
        await page.locator(".toast").get_by_role("button",name="Undo",exact=True).click()
        await expect(phases).to_contain_text("rowing machine")
        assert await page.evaluate("()=>RWDB.get('kv','active')")==before_edit
        await page.reload()
        await expect(phases.locator("#phaseTarget_warmup")).to_have_value("7")
        await expect(page.locator("#guidedStatus")).to_contain_text("Start with your planned warm-up")
        # Turn automatic guidance off without changing the effort-prompt preference.
        await page.goto(BASE+"/#settings/all")
        automatic = page.get_by_label("Start Guided Coach automatically")
        await expect(automatic).to_be_checked() # preserve the previous effective preference
        await automatic.uncheck()
        await page.wait_for_function("async()=>{const s=(await RWDB.get('kv','state')).settings;return s.guideAutoStart===false&&s.guideEffort===true}")
        await page.goto(BASE+"/#train")
        await page.reload()
        await expect(page.locator("#guidedStatus")).to_have_count(0)
        # Automatic guidance can be enabled when optional effort prompts are off.
        await page.evaluate("""async()=>{const s=window.__rw.state.S;s.settings.guideEffort=false;await RWDB.put('kv','state',s)}""")
        await page.goto(BASE+"/#settings/all")
        await expect(automatic).not_to_be_checked()
        await automatic.check()
        await page.wait_for_function("async()=>{const s=(await RWDB.get('kv','state')).settings;return s.guideAutoStart===true&&s.guideEffort===false}")
        await page.goto(BASE+"/#train")
        await page.reload()
        await expect(page.locator("#guidedStatus")).to_contain_text("Start with your planned warm-up")
        await page.get_by_role("button",name="End guidance",exact=True).click()
        await page.wait_for_function("async()=>!!(await RWDB.get('kv','active')).guidanceOff")
        await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
        await page.locator("#guideSpoken").uncheck()
        await page.locator("#guideEffort").uncheck()
        await page.locator("#guideStart").click()
        status=page.locator("#guidedStatus")
        await expect(status).to_contain_text("Start with your planned warm-up")
        await expect(status).to_contain_text("7 minutes")
        assert "guidanceOff" not in (await page.evaluate("()=>RWDB.get('kv','active')"))
        await expect(status).not_to_contain_text("Next up,")
        assert not (await page.evaluate("()=>RWDB.get('kv','active')")).get("phaseTimer")
        async def typed(words):
            await page.get_by_role("button",name="Type check-in").click()
            await page.locator("#guideInput").fill(words)
            await page.locator("#guideForm").get_by_role("button",name="Send").click()
        active=lambda:page.evaluate("()=>RWDB.get('kv','active')")
        await typed("what is next")
        await expect(status).to_contain_text("planned warm-up")
        await typed("start warm-up")
        await expect(status).to_contain_text("Start a 7-minute warm-up timer")
        assert not (await active()).get("phaseTimer")
        await typed("confirm")
        await expect(status).to_contain_text("timer started for 7 minutes")
        assert (await active())["phaseTimer"]["target"]==420
        assert not (await active()).get("prePost")
        await typed("discard warm-up timer")
        await typed("confirm")
        await expect(status).to_contain_text("Timer discarded")
        await typed("start warm-up for two minutes")
        await expect(status).to_contain_text("Start a 2-minute warm-up timer")
        await typed("confirm")
        await expect(status).to_contain_text("timer started for 2 minutes")
        assert (await active())["phaseTimer"]["target"]==120
        await typed("discard warm-up timer")
        await typed("confirm")
        await expect(status).to_contain_text("Timer discarded")
        await phases.get_by_label("Warm-up actual minutes").fill("3")
        await phases.get_by_role("button",name="Log warm-up",exact=True).click()
        await expect(phases).to_contain_text("Warm-up: 3 min (reported performed)")
        await expect(status).to_contain_text("Next up,")
        active=await page.evaluate("()=>RWDB.get('kv','active')")
        assert active["phaseTargets"]["warmup"]==7 and active["prePost"]["warmup"]["minutes"]==3
        await page.goto(BASE+"/#plan")
        await page.get_by_role("button",name="Share Fixture phase targets").click()
        sharing=await page.locator("#shareText").input_value()
        assert "Warm-up target: 7 min (optional)" in sharing and "reported performed" not in sharing
        assert "Warm-up opening activity: rowing machine (optional)" in sharing
        await page.locator("#sheet").get_by_role("button",name="Close",exact=True).click()
        await page.goto(BASE+"/#edit/1:1")
        await warm.fill("6"); await cool.fill("")
        await page.get_by_label("Warm-up opening activity",exact=True).select_option("")
        await page.get_by_label("Cool-down opening activity",exact=True).select_option("spin-bike-steady")
        await expect(page.get_by_label("Warm-up sequence",exact=True)).to_have_value("cardio-first")
        await page.get_by_label("Warm-up sequence",exact=True).select_option("")
        planned_routine=page.locator('details[data-plan-phase-routine="cooldown"]')
        await planned_routine.locator("summary").click()
        await planned_routine.get_by_label("Activity 1",exact=True).select_option("spin-bike-steady")
        await planned_routine.get_by_label("Step 1 planned minutes",exact=True).fill("2")
        await planned_routine.get_by_label("Activity 2",exact=True).select_option("rowing-machine-steady")
        await planned_routine.get_by_label("Step 2 planned minutes",exact=True).fill("3")
        await page.get_by_role("button",name="Save changes").click()
        await expect(page.locator(".toast")).to_contain_text("Saved")
        program=(await page.evaluate("()=>RWDB.all('programs')"))[0][1]
        assert next(d for d in days(program["blocks"]) if d["dow"]==1)["phaseTargets"]=={"version":1,"warmup":6,"cooldown":None}
        assert next(d for d in days(program["revisions"][0]["blocks"]) if d["dow"]==1)["phaseTargets"]["warmup"]==7
        assert next(d for d in days(program["blocks"]) if d["dow"]==1)["phaseActivities"]=={"version":1,"warmup":None,"cooldown":"spin-bike-steady"}
        assert "phaseStepOrder" not in next(d for d in days(program["blocks"]) if d["dow"]==1)
        selected_routine=next(d for d in days(program["blocks"]) if d["dow"]==1)["phaseRoutines"]
        assert selected_routine=={"version":1,"cooldown":[{"id":"spin-bike-steady","minutes":2},{"id":"rowing-machine-steady","minutes":3}]}
        assert all("phaseRoutines" not in d for d in days(program["blocks"]) if d["dow"]!=1)
        assert "phaseRoutines" not in (await page.evaluate("()=>RWDB.get('kv','active')"))
        assert (await page.evaluate("()=>RWDB.get('kv','active')"))["phaseStepOrder"]["warmup"]==["opening","cardio","lift"]
        assert (await page.evaluate("()=>RWDB.get('kv','active')"))["phaseActivities"]["warmup"]=="rowing-machine-steady"
        assert (await page.evaluate("()=>RWDB.get('kv','active')"))["phaseTargets"]["warmup"]==7
        assert not await page.evaluate("()=>RWDB.all('sessions')")
        await page.goto(BASE+"/#train")
        await page.locator('[data-act="doneSet"]').first.click()
        await _finish_tap(page, page.locator('[data-act="finishW"]').first)
        await expect(page.locator("#sheet")).to_contain_text("Workout complete")
        sessions=await page.evaluate("()=>RWDB.all('sessions')")
        assert len(sessions)==1
        sid, result=sessions[0]
        assert result["setCount"]==1 and result["phaseTargets"]["warmup"]==7
        assert result["prePost"]["warmup"]["minutes"]==3 and "cooldown" not in result["prePost"]
        await page.reload()
        await page.goto(BASE+"/#session/"+sid)
        await expect(page.get_by_text("Warm-up: Planned 7 min · 3 min (reported performed)",exact=True).first).to_be_visible()
        await expect(page.get_by_text("Cool-down: Planned 4 min · not logged",exact=True).first).to_be_visible()
        # A legacy plan may list warm-up movements in plan rows with no
        # authored note or phase target. Start must still cue them first.
        await page.evaluate("""async p=>{
          p.id="fixture-listed-warmup";p.name="Listed warm-up only";p.weeksTotal=3;
          if(p.preferences)p.preferences.gear=[...(p.preferences.gear||[]),'rw','bk'];
          for(const key of ["blocks","original"]){p[key]=p[key].slice(0,1);p[key][0].weeks=[1,2,3];}
          for(const group of [p.blocks,p.original])for(const block of group)for(const day of block.days){
            delete day.phaseTargets;
            day.phaseRoutines={version:1,cooldown:[{id:"spin-bike-steady",minutes:2},{id:"rowing-machine-steady",minutes:3}]};
            day.items=[
              {kind:"warmup",ex:"Easy bike spin",sets:1,reps:"6 min",load:"Easy",rest:0,note:""},
              {kind:"warmup",ex:"Light practice sets",sets:2,reps:"5 reps",rest:0},
              ...day.items.filter(row=>row.kind!=="warmup")
            ];
          }
          await RWDB.put("programs",p.id,p);
          const s=await RWDB.get("kv","state");
          Object.assign(s,{activeProgramId:p.id,startDate:"2026-12-07",pause:null});
          Object.assign(s.settings,{guideAutoStart:true,guideSpoken:false,readinessCheckIn:false});
          await RWDB.put("kv","state",s);
        }""",saved)
        await page.goto(BASE+"/#today")
        await page.reload()
        await page.get_by_role("button",name="Start workout:",exact=False).click()
        await expect(status).to_contain_text("Start with your planned warm-up")
        await expect(status).not_to_contain_text("Next up,")
        note=phases.get_by_role("region",name="Plan warm-up note")
        await expect(note).to_contain_text("Easy bike spin")
        await expect(note).to_contain_text("6 min")
        await expect(note).to_contain_text("Light practice sets")
        data=await page.evaluate("()=>RWDB.get('kv','active')")
        assert not data.get("phaseTargets") and not data.get("phaseTimer") and not data.get("prePost")
        assert data.get("phaseRoutines",{}).get("cooldown")==selected_routine["cooldown"]
        assert all(row["name"] not in {"Easy bike spin","Light practice sets"} for row in data["exercises"])
        await typed("skip warm-up")
        await typed("confirm")
        await expect(status).to_contain_text("Next up,")
        assert (await page.evaluate("()=>RWDB.get('kv','active')"))["prePost"]["warmup"]["status"]=="skipped"
        # Offline mixed phase: preview and reorder optional instructions,
        # then go one at a time without logging a set, timer, or duration.
        await page.evaluate("""async()=>{
          const e=(id,name,kind)=>({uid:id,exId:id,name,kind,target:{sets:1,reps:8},sets:[{id:id,t:'n',done:false,w:''}]});
          await RWDB.put('kv','active',{id:'walkthrough-fixture',name:'Mixed guidance',start:Date.now(),swaps:[],
            equipmentToday:{version:1,available:['bb','rw','bk']},
            phaseTargets:{version:1,warmup:7,cooldown:4},
            exercises:[e('barbell-bench-press','Barbell bench press','strength'),e('spin-bike-steady','Spin bike','cardio')]});
        }""")
        await page.reload()
        await page.goto(BASE+"/#train")
        guide_before=await page.evaluate("()=>RWDB.get('kv','active')")
        await phases.get_by_role("button",name="Go through warm-up steps",exact=True).click()
        walk=page.get_by_role("dialog",name="Warm-up steps")
        await expect(walk.get_by_role("button",name="Move step 2 up",exact=True)).to_be_disabled()
        await walk.get_by_role("button",name="Move step 3 up",exact=True).click()
        await walk.get_by_role("button",name="Start steps",exact=True).click()
        step=walk.get_by_role("status")
        await expect(step).to_contain_text("Step 1 of 3")
        await expect(step).not_to_contain_text("Barbell bench press")
        await expect(walk.get_by_role("button",name="Start step timer",exact=True)).to_have_count(0)
        await walk.get_by_role("button",name="Next step",exact=True).click()
        await expect(step).to_contain_text("Step 2 of 3")
        await expect(step).to_contain_text("easy pace")
        await walk.get_by_role("button",name="Skip step",exact=True).click()
        await expect(step).to_contain_text("Barbell bench press")
        await walk.get_by_role("button",name="Finish guide",exact=True).click()
        await expect(step).to_contain_text("Nothing was recorded")
        await walk.get_by_role("button",name="Close guide",exact=True).click()
        assert await page.evaluate("()=>RWDB.get('kv','active')")==guide_before
        await phases.get_by_role("button",name="Go through warm-up steps",exact=True).click()
        await walk.get_by_role("button",name="Move step 3 up",exact=True).click()
        await walk.get_by_role("button",name="Save order for this workout",exact=True).click()
        await expect(page.locator(".toast")).to_contain_text("Step order saved for this workout only")
        ordered=await page.evaluate("()=>RWDB.get('kv','active')")
        assert ordered["phaseStepOrder"]=={"version":1,"warmup":["opening","cardio","lift"]}
        assert {k:v for k,v in ordered.items() if k!="phaseStepOrder"}==guide_before
        await page.reload()
        await page.evaluate("""()=>{
          window.RW_NATIVE={guidedCoach:true};window.guideStepBridge=[];
          window.ReactNativeWebView={postMessage:raw=>guideStepBridge.push(JSON.parse(raw))};
        }""")
        await typed("Show my warm-up steps")
        async def guide_voice(words):
            await walk.get_by_role("button",name="Speak a guide command",exact=True).click()
            await page.evaluate("""text=>{
              const id=guideStepBridge.findLast(m=>m.type==="guidedListen")?.id;
              if(!id)throw Error("Missing local instruction window");
              dispatchEvent(new CustomEvent("rw-guided-result",{detail:{id,text}}));
            }""",words)
        await guide_voice("Start steps")
        await expect(walk.get_by_role("status")).to_contain_text("Step 1 of 3")
        await guide_voice("Next step")
        await expect(walk.get_by_role("status")).to_contain_text("Step 2 of 3")
        await expect(walk.get_by_role("status")).to_contain_text("easy pace")
        await walk.get_by_role("button",name="Close guide",exact=True).click()
        await phases.get_by_role("button",name="Go through warm-up steps",exact=True).click()
        await walk.get_by_role("button",name="Restore default order",exact=True).click()
        await expect(page.locator(".toast")).to_contain_text("Default step order restored")
        assert await page.evaluate("()=>RWDB.get('kv','active')")==guide_before
        await page.locator(".toast").get_by_role("button",name="Undo",exact=True).click()
        await page.wait_for_function("async()=>(await RWDB.get('kv','active'))?.phaseStepOrder?.warmup?.[1]==='cardio'")
        assert await page.evaluate("()=>RWDB.get('kv','active')")==ordered
        # Replace only the opening with a real two-activity sequence, without
        # touching the independent timer, saved plan, working sets, or logs.
        plan_before_routine=await page.evaluate("()=>RWDB.all('programs')")
        await phases.get_by_role("button",name="Edit warm-up activity sequence",exact=True).click()
        routine=page.get_by_role("dialog",name="Edit warm-up activity sequence")
        await routine.get_by_label("Activity 1",exact=True).select_option("rowing-machine-steady")
        await routine.get_by_label("Step 1 planned minutes",exact=True).fill("4")
        await routine.get_by_label("Activity 2",exact=True).select_option("spin-bike-steady")
        await routine.get_by_label("Step 2 planned minutes",exact=True).fill("12")
        await routine.get_by_role("button",name="Save sequence",exact=True).click()
        await expect(page.locator(".toast")).to_contain_text("at most 15 minutes total")
        assert await page.evaluate("()=>RWDB.get('kv','active')")==ordered
        await routine.get_by_label("Step 2 planned minutes",exact=True).fill("2")
        await routine.get_by_role("button",name="Save sequence",exact=True).click()
        await expect(page.locator(".toast")).to_contain_text("Activity sequence saved for this workout")
        saved_routine=await page.evaluate("()=>RWDB.get('kv','active')")
        assert saved_routine["phaseRoutines"]=={"version":1,"warmup":[{"id":"rowing-machine-steady","minutes":4},{"id":"spin-bike-steady","minutes":2}]}
        assert {k:v for k,v in saved_routine.items() if k!="phaseRoutines"}==ordered
        assert await page.evaluate("()=>RWDB.all('programs')")==plan_before_routine
        await page.reload()
        await expect(phases.locator("#phaseTarget_warmup")).to_have_value("7")
        await expect(status).to_contain_text("4 min on the rowing machine, then 2 min on the stationary bike")
        await phases.get_by_role("button",name="Go through warm-up steps",exact=True).click()
        await walk.get_by_role("button",name="Start steps",exact=True).click()
        await expect(walk.get_by_role("status")).to_contain_text("Planned: 4 min on the rowing machine")
        baseline_time=datetime.fromtimestamp((await page.evaluate("Date.now()"))/1000,tz=timezone.utc)
        await page.evaluate("""()=>{
          window.phaseGuideTones=0;
          window.RW_NATIVE={guidedCoach:true};window.guideStepBridge=[];
          window.ReactNativeWebView={postMessage:raw=>guideStepBridge.push(JSON.parse(raw))};
          window.__rw.state.S.settings.sound=true;
          const proto=window.AudioContext.prototype, create=proto.createOscillator;
          proto.createOscillator=function(...args){window.phaseGuideTones++;return create.apply(this,args);};
        }""")
        await walk.get_by_role("button",name="Close guide",exact=True).click()
        await phases.get_by_role("button",name="Go through warm-up steps",exact=True).click()
        await walk.get_by_role("button",name="Start steps",exact=True).click()
        await guide_voice("Start step timer")
        clock=walk.get_by_role("timer",name="Step time left")
        await expect(clock).to_have_text("4:00")
        await page.clock.set_fixed_time(baseline_time+timedelta(seconds=239))
        await expect(clock).to_have_text("0:01")
        assert await page.evaluate("phaseGuideTones")==0
        await page.clock.set_fixed_time(baseline_time+timedelta(seconds=240))
        await expect(walk.get_by_role("status")).to_contain_text("Step time is up")
        await expect(walk.get_by_role("status")).to_contain_text("Planned: 4 min on the rowing machine")
        await page.wait_for_function("phaseGuideTones===1")
        await expect(walk.locator("#phaseStepTimerMessage")).to_contain_text("started the in-app chime")
        assert await page.evaluate("()=>RWDB.get('kv','active')")==saved_routine
        await walk.get_by_role("button",name="Next step",exact=True).click()
        await expect(walk.get_by_role("status")).to_contain_text("Planned: 2 min on the stationary bike")
        await walk.get_by_role("button",name="Start step timer",exact=True).click()
        await expect(clock).to_have_text("2:00")
        await guide_voice("Cancel step timer")
        await expect(clock).to_be_empty()
        await walk.get_by_role("button",name="Start step timer",exact=True).click()
        await walk.get_by_role("button",name="Close guide",exact=True).click()
        await page.clock.set_fixed_time(baseline_time+timedelta(seconds=361))
        await phases.get_by_role("button",name="Go through warm-up steps",exact=True).click()
        await walk.get_by_role("button",name="Start steps",exact=True).click()
        await expect(walk.get_by_role("status")).not_to_contain_text("Step time is up")
        assert await page.evaluate("phaseGuideTones")==1
        await walk.get_by_role("button",name="Start step timer",exact=True).click()
        await expect(clock).to_have_text("4:00")
        await page.clock.set_fixed_time(baseline_time+timedelta(seconds=612))
        await expect(walk.get_by_role("status")).to_contain_text("Step time is up")
        assert await page.evaluate("phaseGuideTones")==1, "A suspended guide chirped long after its deadline"
        step_status=walk.locator("#phaseStepTimerMessage")
        await expect(step_status).to_contain_text("didn’t play while BeyondRep was away or paused")
        # A deliberate sound-off setting is different from blocked playback.
        await page.evaluate("()=>window.__rw.state.S.settings.sound=false")
        await walk.get_by_role("button",name="Restart step timer",exact=True).click()
        await page.clock.set_fixed_time(baseline_time+timedelta(seconds=852))
        await expect(step_status).to_contain_text("Timer chimes are off in Settings")
        assert await page.evaluate("phaseGuideTones")==1
        # Browser returns no oscillator and rejects the independent fallback.
        await page.evaluate("""()=>{
          window.__rw.state.S.settings.sound=true; window.phaseFallbackAttempts=0;
          const context=AudioContext.prototype, media=HTMLMediaElement.prototype;
          window.originalStepOscillator=context.createOscillator;window.originalStepMediaPlay=media.play;
          context.createOscillator=()=>{throw Error("Fixture audio engine unavailable");};
          media.play=()=>{phaseFallbackAttempts++;return Promise.reject(Error("Fixture media playback blocked"));};
        }""")
        await walk.get_by_role("button",name="Restart step timer",exact=True).click()
        await page.clock.set_fixed_time(baseline_time+timedelta(seconds=1092))
        await expect(step_status).to_contain_text("BeyondRep couldn’t start the chime")
        assert await page.evaluate("phaseGuideTones===1 && phaseFallbackAttempts===1")
        # Moving on while fallback is pending revokes both its sound and its
        # eventual result. It cannot write a receipt onto the following step.
        await page.evaluate("""()=>{
          HTMLMediaElement.prototype.play=()=>new Promise(r=>{window.finishRevokedStepAudio=r;});
        }""")
        await walk.get_by_role("button",name="Restart step timer",exact=True).click()
        await page.clock.set_fixed_time(baseline_time+timedelta(seconds=1332))
        await page.wait_for_function("()=>typeof window.finishRevokedStepAudio==='function'")
        await walk.get_by_role("button",name="Next step",exact=True).click()
        await page.evaluate("""()=>{
          finishRevokedStepAudio();
          AudioContext.prototype.createOscillator=originalStepOscillator;
          HTMLMediaElement.prototype.play=originalStepMediaPlay;
        }""")
        await expect(walk.get_by_role("status")).to_contain_text("Planned: 2 min on the stationary bike")
        await expect(step_status).to_be_empty()
        assert await page.evaluate("phaseGuideTones")==1
        await walk.get_by_role("button",name="Close guide",exact=True).click()
        assert await page.evaluate("()=>RWDB.get('kv','active')")==saved_routine
        await phases.get_by_role("button",name="Edit warm-up activity sequence",exact=True).click()
        await routine.get_by_role("button",name="Restore Coach suggestion",exact=True).click()
        await expect(page.locator(".toast")).to_contain_text("suggested activities restored")
        assert await page.evaluate("()=>RWDB.get('kv','active')")==ordered
        await page.locator(".toast").get_by_role("button",name="Undo",exact=True).click()
        await expect(phases).to_contain_text("Planned: 4 min on the rowing machine")
        assert await page.evaluate("()=>RWDB.get('kv','active')")==saved_routine
        await typed("Change today's warm-up sequence to five minutes on the rowing machine, then two minutes on the stationary bike")
        await expect(status).to_contain_text("activity sequence to 5 min rowing machine; 2 min stationary bike")
        assert await page.evaluate("()=>RWDB.get('kv','active')")==saved_routine
        await typed("confirm")
        await expect(status).to_contain_text("activity sequence saved for this workout only")
        voice_recipe=await page.evaluate("()=>RWDB.get('kv','active')")
        assert voice_recipe["phaseRoutines"]["warmup"][0]["minutes"]==5
        assert {k:v for k,v in voice_recipe.items() if k!="phaseRoutines"}==ordered
        await typed("Change today's warm-up sequence to five minutes stationary bike and four minutes stationary bike")
        await expect(status).to_contain_text("different activities")
        assert await page.evaluate("()=>RWDB.get('kv','active')")==voice_recipe
        before_future=await page.evaluate("()=>RWDB.get('programs','fixture-listed-warmup')")
        await typed("Change Monday's warm-up sequence to four minutes rowing machine then two minutes stationary bike going forward")
        await expect(status).to_contain_text("2 future Monday workouts")
        assert await page.evaluate("()=>RWDB.get('programs','fixture-listed-warmup')")==before_future
        await typed("confirm")
        await expect(status).to_contain_text("Saved")
        future=await page.evaluate("()=>RWDB.get('programs','fixture-listed-warmup')")
        on=lambda b:next(d for d in b["days"] if d["dow"]==1)
        assert on(future["blocks"][0])==on(before_future["blocks"][0])
        assert future["blocks"][0]["weeks"]==[1]
        assert future["blocks"][1]["weeks"]==[2,3]
        assert on(future["blocks"][1])["phaseRoutines"]["warmup"]==[{"id":"rowing-machine-steady","minutes":4},{"id":"spin-bike-steady","minutes":2}]
        assert on(future["blocks"][1])["phaseRoutines"]["cooldown"]==selected_routine["cooldown"]
        assert await page.evaluate("()=>RWDB.get('kv','active')")==voice_recipe
        # One explicit review owns both changes. The preexisting warm-up
        # sequence is replaced, and Undo restores it without touching the plan.
        await page.evaluate("""async()=>{
          const entry=await RWDB.get('kv','active');
          entry.equipmentToday.available.push('el');
          await RWDB.put('kv','active',entry);
        }""")
        await page.goto(BASE+"/#coach")
        await page.reload()
        async def ask_phase(words):
            await page.locator("#coachIn").fill(words)
            await page.locator("#coachForm").get_by_role("button",name="Send",exact=True).click()
        async def phase_snapshot():
            return await page.evaluate("""async()=>({
              active:await RWDB.get('kv','active'), programs:await RWDB.all('programs'), history:await RWDB.all('sessions')
            })""")
        dual="Set today’s warm-up sequence to 4 minutes stationary bike, then 2 minutes elliptical; and set the cool-down sequence to 3 minutes rowing machine then 2 minutes stationary bike"
        before_dual=await phase_snapshot()
        await ask_phase(dual)
        chat=page.locator("#chat")
        card=chat.locator(".cc-card").filter(has_text="Warm-up and cool-down activity sequences").last
        await expect(card.locator(".cc-after")).to_have_text([
            "4 min stationary bike; 2 min elliptical",
            "3 min rowing machine; 2 min stationary bike",
        ])
        await expect(chat.get_by_role("button",name="Make this change",exact=True)).to_have_count(1)
        assert await phase_snapshot()==before_dual
        await card.get_by_role("button",name="Cancel",exact=True).click()
        await expect(card.get_by_role("button",name="Make this change",exact=True)).to_have_count(0)
        assert await phase_snapshot()==before_dual
        await ask_phase(dual)
        await card.get_by_role("button",name="Make this change",exact=True).click()
        await expect(card.get_by_role("status")).to_have_text("Saved")
        await expect(chat.locator(".msg.a").last).to_contain_text("Warm-up and cool-down activity sequences saved for this workout only.")
        after_dual=await phase_snapshot()
        expected={"version":1,"warmup":[{"id":"spin-bike-steady","minutes":4},{"id":"elliptical-steady","minutes":2}],
                  "cooldown":[{"id":"rowing-machine-steady","minutes":3},{"id":"spin-bike-steady","minutes":2}]}
        assert after_dual=={**before_dual,"active":{**before_dual["active"],"phaseRoutines":expected}}
        await card.get_by_role("button",name="Undo",exact=True).click()
        await page.wait_for_function("async()=>(await RWDB.get('kv','active')).phaseRoutines?.warmup?.[0]?.minutes===5")
        assert await phase_snapshot()==before_dual

        # If both sequences are explicit but their scope is not, Coach must
        # ask before preparing a change. A leftover yes cannot apply another card.
        unscoped="Set the warm-up sequence to 4 minutes stationary bike then 2 minutes rowing machine; and set the cool-down sequence to 3 minutes rowing machine then 2 minutes stationary bike"
        once=chat.get_by_role("button",name="This workout only",exact=True)
        forward=chat.get_by_role("button",name="Future workouts",exact=True)
        current_scope_card=chat.locator(".cc-card").filter(has_text="Warm-up and cool-down activity sequences").last
        future_scope_card=chat.locator(".cc-card").filter(has_text="Warm-up and cool-down activity sequences on future Mondays").last
        await ask_phase("Change my cool-down target to seven minutes for this workout only")
        old_card=chat.locator(".cc-card").filter(has_text="Cool-down target").last
        old_approve=old_card.get_by_role("button",name="Make this change",exact=True)
        await expect(old_approve).to_be_visible()
        await ask_phase(unscoped)
        await expect(once).to_be_visible()
        await expect(forward).to_be_visible()
        assert await phase_snapshot()==before_dual
        await ask_phase("yes, do it")
        await expect(once).to_be_visible()
        await expect(old_approve).to_be_visible()
        assert await phase_snapshot()==before_dual
        await ask_phase("cancel")
        await expect(chat.locator(".msg.a").last).to_contain_text("No phase changes were made.")
        await ask_phase("okay, go ahead")
        await expect(chat.locator(".msg.a").last).to_contain_text("Neither phase change is waiting for confirmation.")
        await expect(old_approve).to_be_visible()
        assert await phase_snapshot()==before_dual

        await ask_phase(unscoped)
        await expect(once).to_be_visible()
        # Keep an actual async storage read pending as a second reply arrives.
        await page.evaluate("""()=>{
          const read=RWDB.get;
          RWDB.get=(store,key)=>{
            if(store!=='kv'||key!=='active')return read(store,key);
            RWDB.get=read;
            return new Promise(resolve=>{window.releaseScopeRead=async()=>resolve(await read(store,key));});
          };
        }""")
        await once.click()
        await page.wait_for_function("()=>typeof window.releaseScopeRead==='function'")
        await ask_phase("yes, go ahead")
        await expect(chat.locator(".msg.a").last).to_contain_text("I’m checking that scope. Nothing changed.")
        await expect(old_approve).to_be_visible()
        assert await phase_snapshot()==before_dual
        await page.evaluate("()=>releaseScopeRead()")
        await expect(current_scope_card.locator(".cc-after")).to_have_text([
            "4 min stationary bike; 2 min rowing machine",
            "3 min rowing machine; 2 min stationary bike",
        ])
        await expect(current_scope_card).to_contain_text("This workout only")
        assert await phase_snapshot()==before_dual
        await current_scope_card.get_by_role("button",name="Cancel",exact=True).click()
        await expect(current_scope_card.get_by_role("status")).to_have_text("Cancelled — nothing changed")
        await old_card.get_by_role("button",name="Cancel",exact=True).click()

        await ask_phase(unscoped)
        await forward.click()
        await expect(chat.locator(".msg.a").last).to_contain_text("Which weekday should get both sequences going forward?")
        assert await phase_snapshot()==before_dual
        await chat.get_by_role("button",name="Monday",exact=True).click()
        await expect(future_scope_card).to_contain_text("Future Monday workouts only")
        await expect(future_scope_card).to_contain_text("4 min stationary bike; 2 min rowing machine")
        await expect(future_scope_card).to_contain_text("3 min rowing machine; 2 min stationary bike")
        assert await phase_snapshot()==before_dual
        await future_scope_card.get_by_role("button",name="Cancel",exact=True).click()
        await expect(future_scope_card.get_by_role("status")).to_have_text("Cancelled — nothing changed")

        await ask_phase(unscoped)
        await expect(once).to_be_visible()
        await page.evaluate("""async()=>{
          const active=await RWDB.get('kv','active');
          active.name='Changed in another window';
          await RWDB.put('kv','active',active);
        }""")
        changed_scope=await phase_snapshot()
        assert changed_scope!=before_dual
        await once.click()
        await expect(chat.locator(".msg.a").last).to_contain_text("The workout changed. Ask again before choosing a scope.")
        await expect(chat.get_by_role("button",name="Make this change",exact=True)).to_have_count(0)
        assert await phase_snapshot()==changed_scope
        await page.evaluate("active=>RWDB.put('kv','active',active)",before_dual["active"])
        await page.reload()
        assert await phase_snapshot()==before_dual

        await ask_phase(unscoped)
        await forward.click()
        monday_scope=chat.get_by_role("button",name="Monday",exact=True)
        await expect(monday_scope).to_be_visible()
        await page.evaluate("""async()=>{
          const id='fixture-listed-warmup', plan=await RWDB.get('programs',id);
          const future=plan.blocks.find(b=>b.weeks.includes(2)).days.find(d=>d.dow===1);
          future.phaseRoutines.warmup[0].minutes=6;
          await RWDB.put('programs',id,plan);
        }""")
        changed_schedule=await phase_snapshot()
        assert changed_schedule!=before_dual
        await monday_scope.click()
        await expect(chat.locator(".msg.a").last).to_contain_text("The saved plan or schedule changed. Ask again before choosing a scope.")
        await expect(chat.get_by_role("button",name="Save to my plan",exact=True)).to_have_count(0)
        assert await phase_snapshot()==changed_schedule
        await page.evaluate("""async programs=>{
          const [id,plan]=programs.find(([id])=>id==='fixture-listed-warmup');
          await RWDB.put('programs',id,plan);
        }""",before_dual["programs"])
        await page.reload()
        assert await phase_snapshot()==before_dual

        # Deliberately open the local Voice check-in twice: the first turn
        # proposes both routines, and only the second turn confirms the pair.
        await page.add_init_script("""window.RW_NATIVE={guidedCoach:true}; window.dualPhaseBridge=[];
          window.ReactNativeWebView={postMessage:raw=>dualPhaseBridge.push(JSON.parse(raw))};""")
        await page.goto(BASE+"/#train")
        await page.reload()
        voice_checkin=page.get_by_role("button",name="Voice check-in",exact=True)
        start_guided=page.get_by_role("button",name="Guided Coach options",exact=True)
        await expect(voice_checkin.or_(start_guided)).to_be_visible()
        if await start_guided.is_visible():
            await start_guided.click()
            await page.locator("#guideSpoken").uncheck()
            await page.locator("#guideStart").click()
        async def phase_words(words):
            n=await page.evaluate("()=>dualPhaseBridge.filter(m=>m.type==='guidedListen').length")
            await voice_checkin.click()
            await page.wait_for_function("n=>dualPhaseBridge.filter(m=>m.type==='guidedListen').length>n",arg=n)
            await page.evaluate("""text=>{
              const id=dualPhaseBridge.findLast(m=>m.type==='guidedListen').id;
              dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text}}));
            }""",words)
        await phase_words(dual)
        await expect(status).to_contain_text("4 min stationary bike; 2 min elliptical")
        await expect(status).to_contain_text("3 min rowing machine; 2 min stationary bike")
        assert await phase_snapshot()==before_dual
        await phase_words("confirm")
        await expect(status).to_contain_text("Warm-up and cool-down activity sequences saved for this workout only.")
        assert await phase_snapshot()==after_dual
        await page.goto(BASE+"/#coach")
        await card.get_by_role("button",name="Undo",exact=True).click()
        await page.wait_for_function("async()=>(await RWDB.get('kv','active')).phaseRoutines?.warmup?.[0]?.minutes===5")
        assert await phase_snapshot()==before_dual

        # An unavailable machine in either half blocks the entire review.
        await page.evaluate("""async()=>{
          const entry=await RWDB.get('kv','active');
          entry.equipmentToday.available=entry.equipmentToday.available.filter(id=>id!=='el');
          await RWDB.put('kv','active',entry);
        }""")
        await page.reload()
        missing_elliptical=await phase_snapshot()
        await ask_phase(dual)
        await expect(chat.locator(".msg.a").last).to_contain_text("Choose an available machine")
        await expect(chat.get_by_role("button",name="Make this change",exact=True)).to_have_count(0)
        assert await phase_snapshot()==missing_elliptical
        await page.evaluate("active=>RWDB.put('kv','active',active)",before_dual["active"])
        await page.reload()

        # With one phase already logged, neither phase is editable by a paired
        # review, even though the cool-down itself has never been performed.
        await page.goto(BASE+"/#train")
        await phases.get_by_role("button",name="Start warm-up timer",exact=True).click()
        await expect(phases.get_by_label("Phase timer",exact=True)).to_be_visible()
        await page.goto(BASE+"/#coach")
        await page.reload()
        timing=await phase_snapshot()
        assert timing["active"]["phaseTimer"]["phase"]=="warmup"
        await ask_phase(dual)
        await expect(chat.locator(".msg.a").last).to_contain_text("The warm-up can’t be edited right now, so I didn’t change either phase.")
        await expect(chat.get_by_role("button",name="Make this change",exact=True)).to_have_count(0)
        assert await phase_snapshot()==timing

        await page.goto(BASE+"/#train")
        await phases.get_by_role("button",name="Discard timer",exact=True).click()
        await expect(page.locator(".toast")).to_contain_text("Timer discarded")
        await phases.locator("#phaseMinutes_warmup").fill("2")
        await phases.get_by_role("button",name="Log warm-up",exact=True).click()
        await expect(page.locator(".toast")).to_contain_text("Warm-up saved")
        await page.goto(BASE+"/#coach")
        await page.reload()
        completed_warmup=await phase_snapshot()
        assert completed_warmup["active"]["prePost"]["warmup"]["status"]=="performed"
        await ask_phase(dual)
        await expect(chat.locator(".msg.a").last).to_contain_text("The warm-up can’t be edited right now, so I didn’t change either phase.")
        await expect(chat.get_by_role("button",name="Make this change",exact=True)).to_have_count(0)
        assert await phase_snapshot()==completed_warmup
        # A recurring pair updates only the eligible next Mondays, with
        # one proposal/revision and one exact Undo for both phases.
        recurring="Change Monday’s warm-up sequence to 5 minutes stationary bike then 2 minutes rowing machine; and change Monday’s cool-down sequence to 3 minutes rowing machine then 2 minutes stationary bike going forward"
        recurring_title="Warm-up and cool-down activity sequences on future Mondays"
        bundle_card=chat.locator(".cc-card").filter(has_text=recurring_title).last
        bundle_save=bundle_card.get_by_role("button",name="Save to my plan",exact=True)
        after_rows=[
            "5 min stationary bike; 2 min rowing machine",
            "3 min rowing machine; 2 min stationary bike",
        ]
        read_plan=lambda:page.evaluate("()=>RWDB.get('programs','fixture-listed-warmup')")
        before_recurring=await phase_snapshot()
        old_plan=await read_plan()
        await ask_phase(recurring)
        await expect(bundle_save).to_be_visible()
        for row in after_rows:
            await expect(bundle_card).to_contain_text(row)
        assert await phase_snapshot()==before_recurring
        await bundle_save.click()
        await expect(bundle_card.get_by_role("status")).to_have_text("Saved")
        await expect(chat.locator(".msg.a").last).to_contain_text("Saved to your plan:")
        new_plan=await read_plan()
        expected_pair={"version":1,"warmup":[{"id":"spin-bike-steady","minutes":5},{"id":"rowing-machine-steady","minutes":2}],
                       "cooldown":[{"id":"rowing-machine-steady","minutes":3},{"id":"spin-bike-steady","minutes":2}]}
        def weekly_days(plan):
            return {week:{day["dow"]:day for day in block["days"]} for block in plan["blocks"] for week in block["weeks"]}
        old_days,new_days=weekly_days(old_plan),weekly_days(new_plan)
        assert old_days.keys()==new_days.keys()
        for week in old_days:
            assert new_days[week].keys()==old_days[week].keys()
            for weekday,old_day in old_days[week].items():
                expected_day={**old_day,"phaseRoutines":expected_pair} if week in (2,3) and weekday==1 else old_day
                assert new_days[week][weekday]==expected_day,(week,weekday)
        assert len(new_plan.get("revisions",[]))==len(old_plan.get("revisions",[]))+1
        assert new_plan["original"]==old_plan["original"]
        after_recurring=await phase_snapshot()
        assert after_recurring["active"]==before_recurring["active"] and after_recurring["history"]==before_recurring["history"]
        await bundle_card.get_by_role("button",name="Undo",exact=True).click()
        await expect(bundle_card.get_by_role("status")).to_have_text("Undone")
        undone_plan=await read_plan()
        assert {k:v for k,v in undone_plan.items() if k!="revisions"}=={k:v for k,v in old_plan.items() if k!="revisions"}
        assert undone_plan["revisions"][1:]==new_plan["revisions"]
        undone=await phase_snapshot()
        assert undone["active"]==before_recurring["active"] and undone["history"]==before_recurring["history"]

        # A concurrent edit to one of the proposed future routines is
        # authoritative. The original review cannot partially save the other.
        await ask_phase(recurring)
        await expect(bundle_save).to_be_visible()
        original_card=chat.locator(f'[data-change="{await bundle_card.get_attribute("data-change")}"]')
        await page.evaluate("""async()=>{
          const id='fixture-listed-warmup', plan=await RWDB.get('programs',id);
          const monday=plan.blocks.find(b=>b.weeks.includes(2)).days.find(d=>d.dow===1);
          monday.phaseRoutines.warmup[0].minutes=6;
          await RWDB.put('programs',id,plan);
        }""")
        concurrent=await phase_snapshot()
        assert concurrent!=undone
        await original_card.get_by_role("button",name="Save to my plan",exact=True).click()
        await expect(original_card.get_by_role("status")).to_have_text("Not saved — the records changed")
        await expect(chat).to_contain_text("Nothing was saved because the records changed.")
        assert await phase_snapshot()==concurrent

        # A future occurrence that was logged early in another tab also makes
        # this one preview stale, even when the actual program didn't change.
        await page.reload()
        await ask_phase(recurring)
        await expect(bundle_save).to_be_visible()
        occurrence_card=chat.locator(f'[data-change="{await bundle_card.get_attribute("data-change")}"]')
        await page.evaluate("""async()=>{
          const id='future-monday-recorded-in-another-tab';
          const start=Date.now()-60*1000;
          await RWDB.put('sessions',id,{id,name:'Monday performed early',programId:'fixture-listed-warmup',
            wk:2,dow:1,start,end:start+1000,completionOnly:true,exercises:[]});
        }""")
        snapshot=await phase_snapshot()
        assert snapshot["programs"]==concurrent["programs"]
        await occurrence_card.get_by_role("button",name="Save to my plan",exact=True).click()
        await expect(occurrence_card.get_by_role("status")).to_have_text("Not saved — the records changed")
        assert await phase_snapshot()==snapshot
        assert not any("/api/ai" in u for u in requests)
        assert not errors,errors
        await browser.close()
    print("PASS Chromium: optional targets in offline builder and Plan editor, snapshot, actual minutes and history stay separate")

if __name__=="__main__":
    asyncio.run(main())
