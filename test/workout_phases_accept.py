"""Actual offline UI: optional pre/post activity records, not working-set credit."""
import asyncio,os
from playwright.async_api import async_playwright,expect
from unfold import UNFOLD

async def _finish_tap(pg, button):
    """Tap Finish; if the early-finish confirmation (#942) opens, confirm it. Otherwise behaves as before."""
    await button.click()
    confirm = pg.locator('#sheet [data-act="finishW"][data-confirmed="1"]')
    try: await confirm.wait_for(state="visible", timeout=1200)
    except Exception: return
    await confirm.click()

BASE=os.environ.get("REPWRIGHT_TEST_URL","http://127.0.0.1:3187").rstrip("/")
async def saved_set_survives_partial_exercise_skip(browser):
    ctx=await browser.new_context(viewport={"width":390,"height":844},is_mobile=True,has_touch=True)
    await ctx.add_init_script(UNFOLD)
    await ctx.route("**/*",lambda r:r.continue_() if r.request.url.startswith(BASE+"/") and r.request.method=="GET" else r.abort())
    page=await ctx.new_page(); await page.clock.install(); await page.goto(BASE)
    await page.get_by_role("button",name="Start blank workout",exact=True).click()
    await page.get_by_role("button",name="Add exercise",exact=True).click()
    await page.locator("#pickSafe").uncheck(); await page.locator("#pickQ").fill("Barbell bench press")
    await page.locator('#pickList [data-pick="barbell-bench-press"]').first.click()
    await page.evaluate("""()=>{
      const put=RWDB.put;
      RWDB.put=async(store,key,data)=>{
        if(store==="kv"&&key==="active"&&data?.exercises[0]?.sets.length===2&&!window.releaseFixtureAddSet){
          await new Promise(resolve=>{window.releaseFixtureAddSet=resolve});
        }
        return put(store,key,data);
      };
    }""")
    await page.locator('button[data-act="addSet"][data-ei="0"]').click()
    await page.wait_for_function("()=>typeof window.releaseFixtureAddSet==='function'")
    first_load=page.locator('[data-in=w][data-ei="0"][data-si="0"]')
    await expect(first_load).to_be_disabled()
    await expect(page.get_by_role("button",name="Adding set…",exact=True)).to_be_disabled()
    assert await page.evaluate("async()=> (await RWDB.get('kv','active')).exercises[0].sets.length")==1
    await page.evaluate("()=>{location.hash='today';}")
    await expect(first_load).to_have_count(0)
    await page.evaluate("()=>{location.hash='train';}")
    await expect(first_load).to_be_disabled()
    await page.evaluate("()=>window.releaseFixtureAddSet()")
    # Add set writes asynchronously and then replaces the logger rows.
    # Wait for the second row before entering data in the already-visible first row.
    await expect(page.locator('[data-in=w][data-ei="0"][data-si="1"]')).to_be_visible()
    await expect(first_load).to_be_enabled()
    await first_load.fill("135")
    await page.locator('[data-in=r][data-ei="0"][data-si="0"]').fill("8")
    await page.wait_for_function("""async()=>{
      const set=(await RWDB.get('kv','active'))?.exercises[0]?.sets[0];
      return set?.w==='135'&&set?.r==='8'&&set?.u==='lb'&&!set?.done;
    }""")
    await page.locator('[data-act=doneSet][data-ei="0"][data-si="0"]').click()
    await page.wait_for_function("async()=> (await RWDB.get('kv','active')).exercises[0].sets[0].done===true")
    await page.locator(".exc-current [data-act=exMenu]").click(); await page.locator("#sheet [data-act=busy]").click()
    await page.get_by_role("button",name="Skip it today",exact=True).click()
    workout=await page.evaluate("()=>RWDB.get('kv','active')")
    assert workout["exercises"][0]["sets"][0]["done"] and workout["exercises"][0]["skipped"]=="busy"
    await page.clock.fast_forward(max(0,workout.get("restEnd",0)-await page.evaluate("()=>Date.now()"))+1000)
    gates=await page.evaluate("()=>['warmup','cooldown'].map(p=>RWWorkoutPhases.canChange(window.__rw.state.ACTIVE,p))")
    assert gates==[False,True],gates
    await page.evaluate("()=>{for(const p of ['warmup','cooldown'])sessionStorage.setItem('br-phase-options-'+p,'1');document.querySelectorAll('details[data-phase-options]').forEach(d=>d.open=true)}")
    section=page.locator("#view:has([data-phase-card])")
    await section.locator("#phaseMinutes_cooldown").fill("3")
    await section.get_by_role("button",name="Log cool-down",exact=True).click()
    await expect(section).to_contain_text("Cool-down: 3 min")
    await _finish_tap(page, page.locator("[data-act=finishW]").first)
    await expect(page.locator("#sheet")).to_contain_text("Workout complete")
    sessions=await page.evaluate("async()=> (await RWDB.all('sessions')).map(x=>x[1])")
    assert len(sessions)==1 and sessions[0]["setCount"]==1 and sessions[0]["prePost"]["cooldown"]["minutes"]==3,sessions
    previous=sessions[0]["exercises"][0]
    assert previous["skipped"]=="busy" and len(previous["sets"])==1
    await page.locator("#sheet").get_by_role("button",name="Done",exact=True).click()
    await page.goto(BASE)
    await page.get_by_role("button",name="Start blank workout",exact=True).click()
    await page.get_by_role("button",name="Add exercise",exact=True).click()
    await page.locator("#pickSafe").uncheck()
    await page.locator("#pickQ").fill("Barbell bench press")
    await page.locator('#pickList [data-pick="barbell-bench-press"]').first.click()
    # A more recent wholly skipped or unverified entry must not hide it.
    await page.evaluate("""async()=>{
      const w=await RWDB.get('kv','active'), start=w.start-100;
      await RWDB.put('sessions','unverified-skip',{id:'unverified-skip',start,end:start+50,exercises:[
        {uid:'history-skip',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',skipped:'busy',
         sets:[{id:'skip-no-time',t:'n',done:true,r:'10',w:'900',u:'lb'},
               {id:'skip-draft',t:'n',done:false,r:'10',w:'800',u:'lb',at:start+20}]}]});
    }""")
    saved=lambda:page.evaluate("()=>Promise.all([RWDB.get('kv','active'),RWDB.all('sessions')])")
    before=await saved()
    previous=await page.evaluate("(a) => window.__rw.dispatch(a)",{"type":"get_exercise_history","exercise":"Barbell bench press"})
    assert previous["ok"] and (previous["w"],previous["r"],previous["u"])==("135","8","lb"),previous
    await page.reload()
    summary=page.locator("[data-last-before-skip]")
    await expect(summary).to_have_text("Last recorded before skipping: 8 reps at 135 lb.")
    assert not (await page.evaluate("()=>RWDB.get('kv','active')"))["exercises"][0]["sets"][0]["w"]
    assert await saved()==before
    await ctx.close()

async def main():
    async with async_playwright() as p:
        browser=await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx=await browser.new_context(viewport={"width":390,"height":844},is_mobile=True,has_touch=True)
        await ctx.add_init_script(UNFOLD)
        await ctx.route("**/*",lambda r:r.continue_() if r.request.url.startswith(BASE+"/") else r.abort())
        await ctx.add_init_script("""window.timerTones=[];window.audioResumeCount=0;
        // Deliberately block the alternate player in this failure-path fixture.
        window.Audio=class extends EventTarget {play(){return Promise.reject(Error("media blocked"));}pause(){}};
        window.AudioContext=class {
          constructor(){this.state="suspended";this.currentTime=0;this.destination={};window.mockWorkoutAudio=this;}
          resume(){window.audioResumeCount++;
            if(window.blockWorkoutAudio)return Promise.reject(Error("simulated audio interruption"));
            if(window.deferPhaseUnlock)return new Promise(resolve=>{window.finishPhaseUnlock=()=>{this.state="running";resolve();};});
            this.state="running";return Promise.resolve();}
          createGain(){return {connect(){},gain:{setValueAtTime(){},exponentialRampToValueAtTime(){}}};}
          createOscillator(){const ctx=this;return {frequency:{},connect(){},disconnect(){},
            start(){if(ctx.state==="running")window.timerTones.push(this.frequency.value);},
            stop(){queueMicrotask(()=>this.onended?.());}};}
        };""")
        page=await ctx.new_page();errors=[];page.on("pageerror",lambda e:errors.append(str(e)))
        await page.clock.install()
        await page.goto(BASE);await page.evaluate("()=>navigator.serviceWorker.ready");await page.reload()
        await ctx.set_offline(True);await page.reload()
        await page.get_by_role("button",name="Start blank workout",exact=True).click()
        await page.get_by_role("button",name="Add exercise",exact=True).click()
        await page.locator("#pickSafe").uncheck();await page.locator("#pickQ").fill("Barbell bench press")
        await page.locator('#pickList [data-pick="barbell-bench-press"]').first.click()
        await page.locator('button[data-act="addSet"][data-ei="0"]').click()
        # Timer and editing controls sit under "Timer and options" on the warm-up and cool-down cards.
        await page.evaluate("()=>{for(const p of ['warmup','cooldown'])sessionStorage.setItem('br-phase-options-'+p,'1');document.querySelectorAll('details[data-phase-options]').forEach(d=>d.open=true)}")
        g=page.locator("#view:has([data-phase-card])")
        await expect(g).to_contain_text("confirmed working weight")
        await page.evaluate("""async()=>{
          const before=await RWDB.get('kv','active');
          const state=(await RWDB.get('kv','state'))??window.__rw.state.S;state.profile={...state.profile,equipment:[...new Set([...(state.profile?.equipment||[]),'bk'])],limits:[]};await RWDB.put('kv','state',state);
          await RWDB.put('kv','active',{...before,phaseActivities:{version:1,warmup:'spin-bike-steady'},warmupNote:'<b>Legacy warm-up reference</b>'});
        }""")
        await page.reload()
        note=g.get_by_label("Plan warm-up note",exact=True)
        await note.locator("summary").click()
        await expect(note).to_contain_text("<b>Legacy warm-up reference</b>")
        await expect(note.locator("p b")).to_have_count(0)
        await expect(page.locator("main")).not_to_contain_text("· 10 min")
        assert not (await page.evaluate("()=>RWDB.get('kv','active')")).get("prePost")

        await g.locator("#phaseMinutes_warmup").fill("5")
        await page.evaluate("()=>{window.oldPhaseWrite=RWDB.compareAndPutActive;RWDB.compareAndPutActive=async()=>false}")
        await g.get_by_role("button",name="Log warm-up",exact=True).click()
        await expect(page.locator(".toast")).to_contain_text("changed in another tab")
        assert not (await page.evaluate("()=>window.__rw.state.ACTIVE")).get("prePost")
        await page.evaluate("()=>RWDB.compareAndPutActive=window.oldPhaseWrite")
        await g.get_by_role("button",name="Log warm-up",exact=True).click()
        await expect(g).to_contain_text("Warm-up: 5 min")
        await g.get_by_role("button",name="Undo warm-up record").click()
        await expect(g.locator("#phaseMinutes_warmup")).to_be_visible()
        await expect(g.get_by_text("Rehearse Barbell bench press",exact=False)).to_be_visible()
        # A strength-only warm-up stays timerless. Exercise the phase timer
        # with an explicit cardio warm-up, including the mixed-session case.
        await page.evaluate("""async()=>{
          const w=await RWDB.get('kv','active');
          w.phaseActivities={version:1,warmup:'spin-bike-steady'};
          await RWDB.put('kv','active',w);
        }""")
        await page.reload()
        await g.locator("#phaseTarget_warmup").fill("1")
        await g.get_by_role("button",name="Start warm-up timer").click()
        await expect(g.locator("#phaseClock")).to_be_visible()
        # A delayed browser audio unlock must not sound after the completed
        # phase timer was explicitly discarded.
        await page.evaluate("()=>{window.timerTones=[];window.deferPhaseUnlock=true;window.mockWorkoutAudio.state='suspended';}")
        await page.clock.fast_forward(60100)
        await expect(g.locator("#phaseReached")).to_contain_text("Warm-up time reached")
        await page.wait_for_function("()=>!!window.finishPhaseUnlock")
        await g.get_by_role("button",name="Discard timer",exact=True).evaluate("button=>button.click()")
        await expect(g.locator("#phaseClock")).to_have_count(0)
        await page.evaluate("()=>{window.deferPhaseUnlock=false;window.finishPhaseUnlock();}")
        await page.clock.run_for(500)
        assert await page.evaluate("()=>window.timerTones")==[], "discarding the timer cancels its pending chime"
        assert not (await page.evaluate("()=>window.__rw.state.ACTIVE")).get("prePost",{}).get("warmup")
        # The following real timer still sounds.
        await g.locator("#phaseTarget_warmup").fill("1")
        await g.get_by_role("button",name="Start warm-up timer").click()
        await expect(g.locator("#phaseClock")).to_be_visible()
        await g.get_by_role("button",name="Pause timer").click()
        await expect(g.locator("#phaseClock")).to_contain_text("Paused")
        await page.reload();await expect(g.locator("#phaseClock")).to_contain_text("Paused")
        await g.get_by_role("button",name="Resume timer").click()
        await expect(g.locator("#phaseClock")).not_to_contain_text("Paused")
        # The timer should be audible even on a different BeyondRep screen.
        await page.evaluate("()=>location.hash='today'")
        await expect(g).to_have_count(0)
        await page.clock.fast_forward(61000)
        await page.wait_for_function("()=>window.timerTones.length===1&&window.timerTones[0]===660&&window.audioResumeCount>0",timeout=5000)
        await page.evaluate("()=>location.hash='train'")
        await expect(g.locator("#phaseReached")).to_contain_text("Warm-up time reached")
        assert (await page.evaluate("()=>window.timerTones"))==[660]
        before=await page.evaluate("()=>window.__rw.state.ACTIVE")
        assert not before.get("prePost",{}).get("warmup")
        await page.reload()
        await expect(g.locator("#phaseReached")).to_contain_text("BeyondRep won’t replay its chime.")
        await page.clock.run_for(750)
        assert (await page.evaluate("()=>window.timerTones"))==[]
        await g.get_by_role("button",name="Review elapsed time").click()
        await expect(g.locator("#phaseClock")).to_contain_text("Review")
        active=await page.evaluate("()=>window.__rw.state.ACTIVE")
        assert active["phaseTimer"]["status"]=="review" and not active.get("prePost",{}).get("warmup"),active
        await g.locator("#phaseMinutes_warmup").fill("4")
        await g.get_by_role("button",name="Log warm-up",exact=True).click()
        await expect(g).to_contain_text("Warm-up: 4 min")
        await page.reload()
        await expect(g).to_contain_text("Warm-up: 4 min")
        await page.locator('input[data-ei="0"][data-si="0"][data-in="w"]').fill("135")
        await page.locator('input[data-ei="0"][data-si="0"][data-in="r"]').fill("8")
        class Warmups:  # in the exercise's ••• menu
            async def click(self): await page.locator('[data-act=exMenu][data-ei="0"]').click(); await page.locator("#sheet [data-act=warmups]").click()
        warmups=Warmups()
        await page.locator(".exc-current [data-act=exMenu]").click(); await page.locator("#sheet").get_by_role("button",name="Set equipment limit",exact=True).click()
        await page.get_by_label("Maximum load (lb)",exact=True).fill("125")
        await page.get_by_role("button",name="Save equipment limit",exact=True).click()
        await warmups.click()
        await expect(page.locator(".toast")).to_contain_text("working weight exceeds the equipment limit")
        assert not await page.evaluate("()=>window.__rw.state.ACTIVE.exercises[0].sets.some(z=>z.t==='w')")
        await page.get_by_role("button",name="Edit equipment limit",exact=True).click()
        await page.get_by_label("Maximum load (lb)",exact=True).fill("")
        await page.get_by_role("button",name="Save equipment limit",exact=True).click()
        await warmups.click()
        dialog=page.locator("#sheet")
        await expect(dialog).to_contain_text("135 lb")
        await dialog.get_by_role("button",name="Cancel",exact=True).click()
        assert not await page.evaluate("()=>window.__rw.state.ACTIVE.exercises[0].sets.some(z=>z.t==='w')")
        await warmups.click()
        await page.evaluate("()=>{window.oldRampWrite=RWDB.compareAndPutActive;RWDB.compareAndPutActive=async()=>false}")
        await dialog.get_by_role("button",name="Confirm and add warm-up sets").click()
        await expect(page.locator(".toast")).to_contain_text("changed in another tab")
        assert not await page.evaluate("()=>window.__rw.state.ACTIVE.exercises[0].sets.some(z=>z.t==='w')")
        await page.evaluate("()=>RWDB.compareAndPutActive=window.oldRampWrite")
        await dialog.get_by_role("button",name="Confirm and add warm-up sets").click()
        await expect(page.locator(".toast")).to_contain_text("optional warm-up sets")
        await page.reload()
        await expect(g).to_contain_text("Warm-up: 4 min")
        idx=await page.evaluate("()=>window.__rw.state.ACTIVE.exercises[0].sets.findIndex(z=>z.t==='n')")
        assert idx>0,idx
        await page.locator(f'[data-act=doneSet][data-ei="0"][data-si="{idx}"]').click()
        await expect(page.locator("#timer")).to_be_visible()
        await page.evaluate("()=>{window.timerTones=[];window.mockWorkoutAudio.state='suspended'}")
        rest_end=await page.evaluate("()=>window.__rw.state.ACTIVE.restEnd-Date.now()")
        await page.clock.fast_forward(rest_end+1000)
        await expect(page.locator("#timer")).to_have_count(0)
        await page.wait_for_function("()=>window.timerTones.length===1&&window.timerTones[0]===880")
        receipt=page.locator("#restCompletion")
        await expect(receipt).to_have_text("Rest is over.")
        await page.goto(BASE+"/#today")
        await page.goto(BASE+"/#train")
        await expect(receipt).to_have_text("Rest is over.")
        next_index=await page.evaluate("()=>window.__rw.state.ACTIVE.exercises[0].sets.findIndex(z=>z.t==='n'&&!z.done)")
        await page.locator(f'[data-act=doneSet][data-ei="0"][data-si="{next_index}"]').click()
        await expect(page.locator("#timer")).to_be_visible()
        await expect(receipt).to_be_hidden()
        await page.evaluate("()=>{window.timerTones=[];window.mockWorkoutAudio.state='suspended';window.blockWorkoutAudio=true}")
        rest_end=await page.evaluate("()=>window.__rw.state.ACTIVE.restEnd-Date.now()")
        await page.clock.fast_forward(rest_end+1000)
        await expect(receipt).to_have_text("Rest is over. BeyondRep couldn’t start the chime.")
        assert (await page.evaluate("()=>window.timerTones"))==[]
        await page.evaluate("()=>{window.__rw.state.S.settings.sound=false;window.timerTones=[];window.blockWorkoutAudio=false}")
        # Restore the original one-set scenario before testing workout summaries.
        await page.locator(f'[data-act=doneSet][data-ei="0"][data-si="{next_index}"]').click()
        await expect(page.get_by_role("button",name="Complete set 2",exact=True)).to_be_visible()
        await g.locator("#phaseTarget_cooldown").fill("1")
        await g.get_by_role("button",name="Start cool-down timer").click()
        await expect(g.locator("#phaseClock")).to_be_visible()
        assert await page.evaluate("()=>window.__rw.state.ACTIVE.phaseTimer.target") == 60
        await page.clock.fast_forward(61000)
        await expect(g.locator("#phaseReached")).to_contain_text("Cool-down time reached")
        await expect(g.locator("#phaseReached")).to_contain_text("Timer chimes are off in Settings.")
        assert (await page.evaluate("()=>window.timerTones"))==[]
        await _finish_tap(page, page.locator("[data-act=finishW]").first)
        await expect(page.locator(".toast")).to_contain_text("Review or discard")
        await g.get_by_role("button",name="Discard timer").click()
        await g.get_by_role("button",name="Skip cool-down").click()
        await expect(g).to_contain_text("Cool-down: skipped")
        await g.get_by_role("button",name="Undo cool-down record").click()
        await g.locator("#phaseMinutes_cooldown").fill("3")
        await g.get_by_role("button",name="Log cool-down",exact=True).click()
        await expect(g).to_contain_text("Cool-down: 3 min")
        await _finish_tap(page, page.locator("[data-act=finishW]").first)
        await expect(page.locator("#sheet")).to_contain_text("Workout complete")
        sessions=await page.evaluate("async()=> (await RWDB.all('sessions')).map(x=>x[1])")
        assert len(sessions)==1,sessions
        s=sessions[0];assert s["setCount"]==1 and s["volumeLb"]==1080,s
        assert s["prePost"]["warmup"]["minutes"]==4 and s["prePost"]["cooldown"]["minutes"]==3 and "phaseTimer" not in s,s
        await page.evaluate("()=>document.getElementById('sheet')?.remove()")
        await page.goto(BASE+"/#session/"+s["id"])
        await expect(page.locator("main")).to_contain_text("Warm-up: 4 min")
        await expect(page.locator("main")).to_contain_text("Cool-down: 3 min")
        # A workout carried a warm-up timer into its working sets. Resolve it from Cool-down itself.
        await page.evaluate("""async()=>{
          const now=Date.now();
          await RWDB.put("kv","active",{id:"phase-conflict-fixture",name:"Existing session",start:now-120000,swaps:[],
            exercises:[{uid:"press",exId:"barbell-bench-press",name:"Barbell bench press",kind:"strength",
              target:{sets:2,reps:8,rest:90},sets:[{id:"first",t:"n",r:"8",w:"135",u:"lb",done:true},{id:"second",t:"n",done:false}]}],
            phaseTimer:{version:1,phase:"warmup",target:60,elapsed:0,status:"running",startedAt:now-90000}});
        }""")
        await page.goto(BASE+"/#train")
        await page.reload()
        await expect(g).to_contain_text("The warm-up timer has ended but hasn’t been cleared.")
        await expect(g).to_contain_text("Discard just that timer to continue with cool-down")
        await expect(g.get_by_role("button",name="Log cool-down",exact=True)).to_have_count(0)
        await g.get_by_role("button",name="Discard warm-up timer",exact=True).click()
        await expect(g.get_by_role("button",name="Log cool-down",exact=True)).to_be_visible()
        w=await page.evaluate("()=>RWDB.get('kv','active')")
        assert w["exercises"][0]["sets"][0]["done"] and "phaseTimer" not in w and not w.get("prePost")
        await g.locator("#phaseMinutes_cooldown").fill("5")
        await g.get_by_role("button",name="Log cool-down",exact=True).click()
        await expect(g).to_contain_text("Cool-down: 5 min")
        assert not errors,errors
        await saved_set_survives_partial_exercise_skip(browser)
        await browser.close()
    print("PASS real app: warm-up/cool-down offline, rejected save, undo, reload, workout history, working-set volume unchanged")
asyncio.run(main())
