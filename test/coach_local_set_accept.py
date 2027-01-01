"""Typed and deliberately spoken strength logging review and save only an exact current set."""
import asyncio
import copy
import csv
import io
import json
import os
import re
from pathlib import Path
from playwright.async_api import async_playwright, expect
from unfold import UNFOLD

async def _finish_tap(pg, button):
    """Tap Finish; if the early-finish confirmation (#942) opens, confirm it. Otherwise behaves as before."""
    await button.click()
    confirm = pg.locator('#sheet [data-act="finishW"][data-confirmed="1"]')
    try: await confirm.wait_for(state="visible", timeout=1200)
    except Exception: return
    await confirm.click()


BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")

async def built_in_front_plank(browser):
    """Use real picker and scheduled startup, not an already-timed fixture exercise."""
    ctx=await browser.new_context(viewport={"width":390,"height":844},is_mobile=True,has_touch=True,
                                  service_workers="block",timezone_id="UTC")
    await ctx.add_init_script(UNFOLD)
    posted=[]
    async def route(r):
        if not r.request.url.startswith(BASE+"/"):
            return await r.abort()
        if r.request.method=="POST":
            posted.append(r.request.url)
            return await r.abort()
        return await r.continue_()
    await ctx.route("**/*",route)
    page=await ctx.new_page()
    page.set_default_timeout(8000)
    await page.clock.set_fixed_time("2026-12-07T12:00:00Z")
    errors=[]
    page.on("pageerror",lambda error:errors.append(str(error)))
    await page.goto(BASE+"/#today")
    await page.get_by_role("button",name="Start blank workout",exact=True).wait_for()
    legacy=await page.evaluate("""async()=>{
      const now=Date.now(), s=window.__rw.state.S;
      Object.assign(s.settings,{coachAutoApply:false,aiConsent:false,guideAutoStart:false,guideSpoken:false,guideEffort:false,
        readinessCheckIn:false,guidedWarmupOffer:false,automaticWorkoutReviews:false});
      await RWDB.put('kv','state',s);
      const record={id:'legacy-time-plank',name:'Legacy plank workout',start:now-172800000,end:now-172740000,
        source:'repwright',prs:[],setCount:1,volumeLb:0,
        exercises:[{uid:'legacy-plank',exId:'front-plank',name:'Front plank',kind:'time',
          sets:[{id:'legacy-set',t:'n',r:'30',min:'0.5',w:'',u:'lb',done:true,at:now-172770000}]}]};
      await RWDB.put('sessions',record.id,record);
      return record;
    }""")
    await page.reload()
    await page.get_by_role("button",name="Start blank workout",exact=True).click()
    await page.get_by_role("button",name="Add exercise",exact=True).click()
    await page.locator("#pickSafe").uncheck()
    await page.locator("#pickQ").fill("Front plank")
    await page.locator('#pickList [data-pick="front-plank"]').click()
    sec=page.get_by_role("textbox",name="Actual seconds set 1",exact=True)
    complete=page.get_by_role("button",name="Complete set 1",exact=True)
    read=lambda:page.evaluate("()=>RWDB.get('kv','active')")
    await expect(sec).to_have_value("")
    await expect(page.get_by_role("textbox",name="REPS/TIME set 1",exact=True)).to_have_count(0)
    assert not await sec.get_attribute("placeholder"),"do not suggest old reps as actual seconds"
    original=await read()
    await complete.click()
    await expect(page.locator(".toast")).to_contain_text("Enter the actual hold time, 1 to 7200 whole seconds. Nothing was logged.")
    assert await read()==original and not await page.evaluate("()=>window.__rw.restEnd()")

    # Changing the visible set type must not bring back the placeholder-as-reps path.
    await page.get_by_role("button",name="Set 1, tap to change type",exact=True).click()
    await expect(page.get_by_role("textbox",name="Actual seconds set W",exact=True)).to_have_value("")
    warm=await read()
    await page.get_by_role("button",name="Complete set W",exact=True).click()
    await expect(page.locator(".toast")).to_contain_text("Enter the actual hold time")
    assert await read()==warm and not await page.evaluate("()=>window.__rw.restEnd()")
    for label in ("Set W, tap to change type","Set D, tap to change type","Set A (AMRAP), tap to change type"):
        await page.get_by_role("button",name=label,exact=True).click()
    await expect(sec).to_have_value("")
    await sec.fill("41")
    await sec.press("Tab")
    await complete.click()
    await page.wait_for_function("async()=> (await RWDB.get('kv','active')).exercises[0].sets[0].done===true")
    manual=await read()
    row=manual["exercises"][0]["sets"][0]
    assert (row["sec"],row["done"])==("41",True) and not row.get("r"),row
    await _finish_tap(page, page.locator('[data-act="finishW"]').first)
    await expect(page.get_by_role("heading",name="Workout complete",exact=True)).to_be_visible()
    saved_manual=await page.evaluate("id=>RWDB.get('sessions',id)",manual["id"])
    assert saved_manual["exercises"][0]["sets"][0]==row

    # Start a genuine saved Monday plan. Its target and the two previous
    # entries must never substitute for an empty actual duration.
    await page.evaluate("""async()=>{
      const starter=RW.makeStarterProgram(), d=starter.blocks[0].days.find(day=>day.items.length);
      const plan={...starter,id:'timed-plank-plan',name:'Plank plan',weeksTotal:1,revisions:[],
        blocks:[{...starter.blocks[0],weeks:[1],days:[{...d,dow:1,name:'Scheduled Front plank',
          items:[{exId:'front-plank',ex:'Front plank',kind:'acc',sets:1,reps:'30 sec',rest:30}]}]}]};
      const s=await RWDB.get('kv','state');
      Object.assign(s,{activeProgramId:plan.id,startDate:'2026-12-07'});
      await RWDB.put('programs',plan.id,plan);
      await RWDB.put('kv','state',s);
    }""")
    await page.goto(BASE+"/#today")
    await page.reload()
    await page.get_by_role("button",name="Start workout: Scheduled Front plank",exact=True).click()
    await expect(page).to_have_url(BASE+"/#train")
    await expect(page.get_by_text("Target 1 × 30 sec",exact=False)).to_be_visible()
    await expect(sec).to_have_value("")
    planned=await read()
    assert planned["programId"]=="timed-plank-plan" and planned["exercises"][0]["target"]["reps"]=="30 sec"
    await complete.click()
    await expect(page.locator(".toast")).to_contain_text("Enter the actual hold time, 1 to 7200 whole seconds. Nothing was logged.")
    assert await read()==planned and not await page.evaluate("()=>window.__rw.restEnd()")

    await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
    await page.get_by_label("Speak workout cues",exact=True).uncheck()
    await page.get_by_role("button",name="Start guided workout",exact=True).click()
    before_review=await read()
    await page.get_by_role("button",name="Type check-in",exact=True).click()
    checkin=page.get_by_role("dialog",name="Coach check-in")
    await expect(checkin).to_contain_text("Set 1 done: 45 seconds.")
    await checkin.get_by_role("textbox",name="Command or question").fill("First set done: 45 seconds")
    await checkin.get_by_role("button",name="Send",exact=True).click()
    status=page.locator("#guidedStatus")
    await expect(status).to_contain_text("Front plank, set 1: 45 seconds")
    confirm=page.locator('[data-act="guideConfirm"]')
    await expect(confirm).to_be_visible()
    assert await read()==before_review
    await confirm.click()
    await expect(status).to_have_text("Saved Front plank, set 1: 45 seconds.")
    exact=(await read())["exercises"][0]["sets"][0]
    assert (exact["sec"],exact["done"])==("45",True) and not exact.get("r"),exact
    assert await page.evaluate("id=>RWDB.get('sessions',id)",manual["id"])==saved_manual
    await page.goto(BASE+"/#coach")
    await page.locator("#coachIn").fill("What did I log for set 1 of Front plank?")
    await page.locator("#coachIn").press("Enter")
    await expect(page.locator("#chat .msg.a").last).to_contain_text("Logged Front plank, set 1: 45 sec")
    assert (await read())["exercises"][0]["sets"][0]==exact
    await page.goto(BASE+"/#session/"+legacy["id"])
    await expect(page.get_by_role("heading",name="Legacy plank workout",exact=True)).to_be_visible()
    await expect(page.locator("main")).not_to_contain_text(re.compile(r"\b30\s*(?:s|sec|seconds)\b",re.I))
    await expect(page.locator("main")).to_contain_text("seconds not verified")
    assert await page.evaluate("id=>RWDB.get('sessions',id)",legacy["id"])==legacy
    # The actual measured Guided session must be in History before export.
    await page.goto(BASE+"/#train")
    await _finish_tap(page, page.locator('[data-act="finishW"]').first)
    await expect(page.get_by_role("heading",name="Workout complete",exact=True)).to_be_visible()
    await page.keyboard.press("Escape")
    await expect(page.get_by_role("heading",name="Workout complete",exact=True)).to_have_count(0)
    await page.goto(BASE+"/#settings/data")

    async def exported_csv(button):
        async with page.expect_download() as download_info:
            await page.get_by_role("button",name=button,exact=True).click()
        download=await download_info.value
        return Path(await download.path()).read_text(encoding="utf-8-sig")

    native_csv=await exported_csv("Sets (CSV)")
    native={r["workout"]:r for r in csv.DictReader(io.StringIO(native_csv)) if r["exercise_id"]=="front-plank"}
    cases={legacy["name"]:"",saved_manual["name"]:"41",planned["name"]:"45"}
    assert set(native)==set(cases),native
    for name,seconds in cases.items():
        assert (native[name]["reps"],native[name]["minutes"],native[name]["seconds"])==("","",seconds),native[name]

    # Reimport the actual downloaded native file in a new local browser
    # profile, not by seeding the reader's result or rewriting the export.
    fresh=await browser.new_context(viewport={"width":390,"height":844},is_mobile=True,has_touch=True,
                                    service_workers="block",timezone_id="UTC")
    await fresh.add_init_script(UNFOLD)
    await fresh.route("**/*",route)
    imported_page=await fresh.new_page()
    imported_page.on("pageerror",lambda error:errors.append(str(error)))
    await imported_page.goto(BASE+"/#history")
    await imported_page.get_by_role("button",name="Add past workout",exact=True).click()
    await imported_page.locator("#pastFile").set_input_files({
        "name":"beyondrep-sets.csv","mimeType":"text/csv","buffer":native_csv.encode()
    })
    await expect(imported_page.locator("#pastStatus")).to_contain_text("3 workouts found")
    assert await imported_page.evaluate("()=>RWDB.all('sessions')")==[]
    await imported_page.get_by_role("button",name="Save selected workouts",exact=True).click()
    await imported_page.wait_for_function("async()=> (await RWDB.all('sessions')).length===3")
    restored=await imported_page.evaluate("()=>RWDB.all('sessions')")
    for _,workout in restored:
        exercise,=workout["exercises"]
        saved_set,=exercise["sets"]
        assert exercise["exId"]=="front-plank" and exercise["kind"]=="time",exercise
        assert saved_set.get("sec","")==cases[workout["name"]] and not saved_set.get("r") and not saved_set.get("min"),saved_set
    assert await page.evaluate("id=>RWDB.get('sessions',id)",legacy["id"])==legacy
    assert posted==[] and errors==[],(posted,errors)
    await fresh.close()
    await ctx.close()

async def scheduled_hollow_hold(browser):
    """A second exact shipped hold uses the same measured-seconds policy."""
    ctx=await browser.new_context(viewport={"width":390,"height":844},is_mobile=True,has_touch=True,
                                  service_workers="block",timezone_id="UTC")
    await ctx.add_init_script(UNFOLD)
    posted=[]
    async def local_only(route):
        request=route.request
        if not request.url.startswith(BASE+"/"):
            return await route.abort()
        if request.method=="POST":
            posted.append(request.url)
            return await route.abort()
        await route.continue_()
    await ctx.route("**/*",local_only)
    page=await ctx.new_page()
    page.set_default_timeout(8000)
    await page.clock.set_fixed_time("2026-12-07T12:00:00Z")
    await page.goto(BASE+"/#today")
    await page.get_by_role("button",name="Start blank workout",exact=True).wait_for()
    await page.evaluate("""async()=>{
      const template=RW.makeStarterProgram(), day=template.blocks[0].days.find(x=>x.items.length);
      const plan={...template,id:'hollow-hold-schedule',name:'Hollow hold plan',weeksTotal:1,revisions:[],
        blocks:[{...template.blocks[0],weeks:[1],days:[{...day,dow:1,name:'Scheduled Hollow hold',
          items:[{exId:'hollow-body-hold',ex:'Hollow body hold',kind:'acc',sets:2,reps:'30 sec',rest:0}]}]}]};
      const s=window.__rw.state.S;
      Object.assign(s,{activeProgramId:plan.id,startDate:'2026-12-07'});
      Object.assign(s.settings,{coachAutoApply:false,aiConsent:false,guideAutoStart:false,guideSpoken:false,
        readinessCheckIn:false,restDefault:0,guidedWarmupOffer:false,automaticWorkoutReviews:false});
      await RWDB.put('programs',plan.id,plan);
      await RWDB.put('kv','state',s);
    }""")
    await page.reload()
    await page.get_by_role("button",name="Start workout: Scheduled Hollow hold",exact=True).click()
    await expect(page).to_have_url(BASE+"/#train")
    read=lambda:page.evaluate("()=>RWDB.get('kv','active')")
    before=await read()
    assert before["programId"]=="hollow-hold-schedule"
    exercise,=before["exercises"]
    assert (exercise["exId"],exercise["kind"],exercise["target"]["reps"])==("hollow-body-hold","time","30 sec")
    seconds=page.get_by_role("textbox",name="Actual seconds set 1",exact=True)
    done=page.get_by_role("button",name="Complete set 1",exact=True)
    await expect(seconds).to_have_value("")
    await done.click()
    await expect(page.locator(".toast")).to_contain_text("Enter the actual hold time")
    assert await read()==before and not await page.evaluate("()=>window.__rw.restEnd()")

    await seconds.fill("21")
    await seconds.press("Tab")
    await done.click()
    await page.wait_for_function("async()=>(await RWDB.get('kv','active'))?.exercises[0].sets[0].done===true")
    first=(await read())["exercises"][0]["sets"][0]
    assert first["sec"]=="21" and not first.get("r"),first
    await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
    await page.get_by_label("Speak workout cues",exact=True).uncheck()
    await page.get_by_role("button",name="Start guided workout",exact=True).click()
    staged=await read()
    await page.get_by_role("button",name="Type check-in",exact=True).click()
    checkin=page.get_by_role("dialog",name="Coach check-in")
    await checkin.get_by_role("textbox",name="Command or question").fill("What's next?")
    await checkin.get_by_role("button",name="Send",exact=True).click()
    await expect(page.locator("#guidedStatus")).to_contain_text("Hollow body hold, set 2. Aim for 30 seconds.")
    await expect(page.locator("#guidedStatus")).not_to_contain_text("reps")
    await expect(page.locator("#guidedStatus")).not_to_contain_text("21 seconds")
    assert await read()==staged and posted==[]
    await page.get_by_role("button",name="Type check-in",exact=True).click()
    await checkin.get_by_role("textbox",name="Command or question").fill("Second set done: 47 seconds")
    await checkin.get_by_role("button",name="Send",exact=True).click()
    status=page.locator("#guidedStatus")
    await expect(status).to_contain_text("Hollow body hold, set 2: 47 seconds.")
    assert await read()==staged
    await page.locator('[data-act="guideConfirm"]').click()
    await expect(status).to_have_text("Saved Hollow body hold, set 2: 47 seconds.")
    saved=await read()
    actual_first,actual_second=saved["exercises"][0]["sets"]
    assert actual_first==first
    assert actual_second["sec"]=="47" and actual_second["done"] is True and not actual_second.get("r"),actual_second
    await _finish_tap(page, page.locator('[data-act="finishW"]').first)
    await expect(page.get_by_role("heading",name="Workout complete",exact=True)).to_be_visible()
    final=await page.evaluate("id=>RWDB.get('sessions',id)",saved["id"])
    assert final["exercises"][0]["sets"]==[actual_first,actual_second]
    await page.keyboard.press("Escape")
    await page.goto(BASE+"/#coach")
    message=page.get_by_role("textbox",name="Message")
    await expect(message).to_be_visible()
    await message.fill("How did my last workout go?")
    await message.press("Enter")
    recap=page.locator("#chat .msg.a").last
    await expect(recap).to_contain_text("Set 1: 21 seconds")
    await expect(recap).to_contain_text("Set 2: 47 seconds")
    await expect(recap).to_contain_text("Saved target: 30 seconds per set.")
    assert await page.evaluate("id=>RWDB.get('sessions',id)",saved["id"])==final

    # An older row with only reps or an excluded reading isn't a timed hold.
    await page.evaluate("""async source=>{
      const legacy=structuredClone(source);
      legacy.id='legacy-hollow-uncertain';legacy.name='Older hold';
      legacy.start-=86400000;legacy.end-=86400000;
      const lift=legacy.exercises[0];
      lift.sets[0].sec='';lift.sets[0].r='99';
      lift.sets[1].sec='47';lift.sets[1].excludeFromWorkout=true;
      await RWDB.put('sessions',legacy.id,legacy);
    }""",final)
    await message.fill("How did my workout on 2026-12-06 go?")
    await message.press("Enter")
    await expect(recap).to_contain_text("Saved workout: Older hold")
    await expect(recap).to_contain_text("No measured hold times are saved.")
    await expect(recap).not_to_contain_text("99 seconds")
    await expect(recap).not_to_contain_text("47 seconds")
    await expect(recap).not_to_contain_text("Saved target: 30 seconds per set.")
    await page.goto(BASE+"/#progress")
    async with page.expect_download() as download:
        await page.goto(BASE+"/#settings/data")
        await page.get_by_role("button",name="Sets (CSV)",exact=True).click()
    downloaded=await download.value
    rows=csv.DictReader(io.StringIO(Path(await downloaded.path()).read_text(encoding="utf-8-sig")))
    assert [(r["seconds"],r["reps"],r["minutes"]) for r in rows if r["exercise_id"]=="hollow-body-hold"]==[
        ("21","",""),("47","","")
    ]
    assert not posted,posted
    await ctx.close()

async def named_earlier_set_shortcut(browser, *, mode="saved"):
    """An opted-in Shortcut can confirm only the exact reviewed older set, even during rest."""
    ctx=await browser.new_context(service_workers="block",viewport={"width":390,"height":844},has_touch=True,is_mobile=True)
    await ctx.add_init_script(UNFOLD)
    unexpected=[]
    async def local(route):
        url=route.request.url
        if not url.startswith(BASE+"/") or route.request.method!="GET":
            unexpected.append(url)
            return await route.abort()
        if url.endswith("/api/health"):
            return await route.fulfill(json={"ok":True,"ai":False,"passcode":False})
        await route.continue_()
    await ctx.route("**/*",local)
    await ctx.add_init_script("""window.correctionBridge=[];window.correctionSpeech=[];
      window.RW_NATIVE={guidedCoach:true,platform:'ios'};
      window.ReactNativeWebView={postMessage:raw=>correctionBridge.push(JSON.parse(raw))};
      window.SpeechSynthesisUtterance=class{constructor(text){this.text=text}};
      Object.defineProperty(window,'speechSynthesis',{value:{getVoices(){return [{localService:true,lang:'en-US'}]},cancel(){},
        speak(u){correctionSpeech.push(u.text);queueMicrotask(()=>u.onend?.());}}});""")
    page=await ctx.new_page()
    page.set_default_timeout(8000)
    if mode=="undo-rest-expiry":
        await page.clock.install()
    await page.goto(BASE+"/#train")
    await page.wait_for_function("()=>!!window.__rw?.state.S")
    await page.evaluate("""async shortRest=>{
      const s=window.__rw.state.S, n=Date.now();
      Object.assign(s.settings,{coachAutoApply:false,units:'lb',aiConsent:false,guideSpoken:true,guideAutoStart:false,guideEffort:false,
        guideConfirmationMic:false,deviceVoiceFallback:true,deviceRoutineReadback:true});
      await RWDB.put('kv','state',s);
      const first={id:'bench-first',t:'n',done:true,at:n-30000,r:'7',w:'125',u:'lb',rir:0,
        hr:'130',dist:'0.5 mi',feedback:{note:'private owner note pangolin',effort:'hard'}};
      const curl={uid:'curl',exId:'dumbbell-curl',name:'Dumbbell curl',kind:'strength',target:{sets:2,reps:'8',rest:120},
        sets:[{id:'curl-last',t:'n',done:true,at:n-8000,r:'5',w:'35',u:'lb'},{id:'curl-next',t:'n',done:false}]};
      const bench={uid:'bench',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',target:{sets:2,reps:'8',rest:120},
        sets:[first,{...first,id:'bench-second',r:'6',w:'145',at:n-22000}]};
      await RWDB.put('kv','active',{id:'exact-earlier-voice',name:'Exact earlier correction',start:n-600000,swaps:[],
        restEnd:n+(shortRest?8000:180000),restFor:curl.name,restSource:{exercise:'curl',set:'curl-last',at:curl.sets[0].at},exercises:[curl,bench]});
    }""",mode=="undo-rest-expiry")
    await page.reload()
    await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
    await page.get_by_label("Speak workout cues",exact=True).check()
    await page.get_by_role("button",name="Start guided workout",exact=True).click()
    read=lambda:page.evaluate("()=>Promise.all([RWDB.get('kv','active'),RWDB.all('sessions'),RWDB.all('programs')])")
    ids=lambda:page.evaluate("()=>correctionBridge.filter(m=>m.type==='guidedListen').map(m=>m.id)")
    async def reply(id,text):
        await page.evaluate("""([id,text])=>dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text}}))""",[id,text])
    async def wake(n,text):
        await page.evaluate("()=>dispatchEvent(new Event('rw-guided-wake'))")
        await page.wait_for_function("n=>correctionBridge.filter(m=>m.type==='guidedListen').length===n",arg=n,timeout=2500)
        id=(await ids())[-1]
        if n>1:
            await reply((await ids())[-2],"confirm this set correction")
        await reply(id,text)
        return id
    before=await read()
    if mode=="typed-review":
        await page.get_by_role("button",name="Type check-in",exact=True).click()
        await page.locator("#guideInput").fill("Correct set 1 of Barbell bench press to 8 reps at 135 pounds")
        await page.locator("#guideForm").get_by_role("button",name="Send",exact=True).click()
        await expect(page.locator("#guidedStatus")).to_contain_text("Open Coach for the on-screen review.")
        assert await read()==before and not await ids()
        await page.goto(BASE+"/#coach")
        await page.locator("[data-act=coachChangeConfirm]").click()
        expected=copy.deepcopy(before)
        expected[0]["exercises"][1]["sets"][0].update(r="8",w="135")
        assert await read()==expected
        await page.locator("[data-act=coachChangeUndo]").click()
        await expect(page.locator("#chat .msg.a").last).to_contain_text("Undone.")
        assert await read()==before and not unexpected
        await ctx.close()
        return
    await wake(1,"Correct set 1 of Barbell bench press to 8 reps at 135 pounds")
    status=page.locator("#guidedStatus")
    await expect(status).to_contain_text("Previously 7 reps, 125 lb")
    await page.wait_for_function("()=>correctionSpeech.some(t=>t.includes('Use a fresh Guided Shortcut'))",timeout=2500)
    assert await read()==before and len(await ids())==1
    await expect(page.locator('[data-act="guideConfirm"]')).to_have_count(0)
    if mode=="overlap":
        await wake(2,"What exercise comes after this one?")
        await expect(status).to_contain_text("after Dumbbell curl",ignore_case=True)
        await wake(3,"confirm this set correction")
        await expect(status).to_contain_text("No set was corrected.")
        assert await read()==before and len(await ids())==3 and not unexpected
        await ctx.close()
        return
    if mode=="typed":
        await page.get_by_role("button",name="Type check-in",exact=True).click()
        await page.locator("#guideInput").fill("confirm this set correction")
        await page.locator("#guideForm").get_by_role("button",name="Send",exact=True).click()
        await expect(status).to_contain_text("No set was corrected.")
        assert await read()==before and len(await ids())==1
        await ctx.close()
        return
    if mode=="changed":
        await page.evaluate("""async()=>{
          const w=await RWDB.get('kv','active');
          w.exercises[1].sets[0].r='6';await RWDB.put('kv','active',w);
        }""")
        before=await read()
    if mode=="hidden":
        await page.evaluate("""()=>{
          const write=RWDB.compareAndPutActive;
          RWDB.compareAndPutActive=(...args)=>{
            RWDB.compareAndPutActive=write;
            return new Promise(resolve=>window.releaseCorrection=()=>{
              const p=write(...args);resolve(p);return p;
            });
          };
        }""")
    await page.evaluate("""()=>{
      const real=RWDB.compareAndPutActive;window.correctionWrites=0;
      RWDB.compareAndPutActive=(...args)=>{correctionWrites++;return real(...args);};
    }""")
    final=await wake(2,"yes" if mode=="bare" else "confirm this set correction")
    if mode=="hidden":
        await page.wait_for_function("()=>typeof window.releaseCorrection==='function'")
        await page.goto(BASE+"/#progress")
        await page.evaluate("()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))")
        assert await page.evaluate("()=>releaseCorrection()") is False
    await reply(final,"confirm this set correction")
    if mode in ("bare","changed","hidden"):
        if mode!="hidden":
            await expect(status).to_contain_text("Nothing changed." if mode=="bare" else "numbered set changed")
        assert await read()==before and not await page.evaluate("()=>correctionSpeech.includes('The exact set correction was saved.')")
    else:
        await expect(status).to_contain_text("Corrected set 1 of Barbell bench press")
        await page.wait_for_function("()=>correctionSpeech.includes('The exact set correction was saved.')",timeout=2500)
        expected=copy.deepcopy(before)
        expected[0]["exercises"][1]["sets"][0].update(r="8",w="135")
        assert await read()==expected and await page.evaluate("()=>correctionWrites")==1
        if mode in ("spoken-undo","undo-stale","undo-rest","undo-typed","undo-unverified","undo-rest-expiry"):
            if mode=="undo-typed":
                await page.get_by_role("button",name="Type check-in",exact=True).click()
                await page.locator("#guideInput").fill("Undo this set correction")
                await page.locator("#guideForm").get_by_role("button",name="Send",exact=True).click()
                await expect(status).to_contain_text("Nothing was undone.")
                assert await read()==expected and len(await ids())==2
                assert not await page.evaluate("()=>correctionSpeech.includes('The exact set correction was undone.')")
                await ctx.close()
                return
            if mode in ("undo-stale","undo-rest"):
                await page.evaluate("""mode=>RWDB.get('kv','active').then(w=>{
                  if(mode==='undo-rest')w.restEnd+=10000;
                  else Object.assign(w.exercises[0].sets[1],{done:true,r:'8',w:'40',u:'lb',at:Date.now()});
                  return RWDB.put('kv','active',w);
                })""",mode)
                expected=await read()
            if mode=="undo-unverified":
                await page.evaluate("""()=>{
                  const write=RWDB.compareAndPutActive;
                  RWDB.compareAndPutActive=async(...args)=>{
                    const committed=await write(...args);
                    if(committed)throw Error('fixture lost undo acknowledgement after commit');
                    return committed;
                  };
                }""")
            if mode=="undo-rest-expiry":
                await page.clock.fast_forward(8500)
                await expect(page.locator(".toast").get_by_role("button",name="Undo")).to_have_count(0)
                expected=await read()
            await page.evaluate("()=>dispatchEvent(new Event('rw-guided-wake'))")
            await page.wait_for_function("()=>correctionBridge.filter(m=>m.type==='guidedListen').length===3",timeout=2500)
            undo_id=(await ids())[-1]
            await reply(final,"Undo this set correction")
            await reply("wrong-id","Undo this set correction")
            assert await read()==expected
            await reply(undo_id,"Undo this set correction")
            await reply(undo_id,"Undo this set correction")
            if mode=="spoken-undo":
                await expect(status).to_contain_text("The exact set correction was undone.")
                await page.wait_for_function("()=>correctionSpeech.includes('The exact set correction was undone.')",timeout=2500)
                assert await read()==before
                assert await page.locator(".toast").get_by_role("button",name="Undo").count()==0
                assert await page.evaluate("()=>correctionWrites")==2
            elif mode=="undo-unverified":
                await expect(status).to_have_text("I couldn’t verify whether the correction was undone. Check Plan.")
                assert await read()==before and await page.evaluate("()=>correctionWrites")==2
                assert await page.locator(".toast").get_by_role("button",name="Undo").count()==0
                assert not await page.evaluate("()=>correctionSpeech.some(t=>t.includes('correction was undone'))")
            else:
                await expect(status).to_contain_text("Nothing was undone.")
                assert await read()==expected and await page.evaluate("()=>correctionWrites") in (1,2)
                assert not await page.evaluate("()=>correctionSpeech.includes('The exact set correction was undone.')")
        else:
            await page.locator(".toast").get_by_role("button",name="Undo").click()
            await expect(page.locator(".toast")).to_contain_text("Correction undone.")
            assert await read()==before
    assert len(await ids())==(3 if mode in ("spoken-undo","undo-stale","undo-rest","undo-unverified","undo-rest-expiry") else 2) and not unexpected and not await page.evaluate("()=>correctionSpeech.some(t=>t.includes('pangolin'))")
    await ctx.close()


async def spoken_occupied_substitute(browser, *, mode="saved"):
    """A fresh local Shortcut reviews and separately confirms one canonical occupied movement."""
    ctx=await browser.new_context(service_workers="block",viewport={"width":390,"height":844},has_touch=True,is_mobile=True)
    await ctx.add_init_script(UNFOLD)
    unexpected=[]
    async def local(route):
        url=route.request.url
        if not url.startswith(BASE+"/") or route.request.method!="GET":
            unexpected.append(url)
            return await route.abort()
        if url.endswith("/api/health"):
            return await route.fulfill(json={"ok":True,"ai":False,"passcode":False})
        await route.continue_()
    await ctx.route("**/*",local)
    await ctx.add_init_script("""window.correctionBridge=[];window.correctionSpeech=[];
      window.RW_NATIVE={guidedCoach:true,platform:'ios'};
      window.ReactNativeWebView={postMessage:raw=>correctionBridge.push(JSON.parse(raw))};
      window.SpeechSynthesisUtterance=class{constructor(text){this.text=text}};
      Object.defineProperty(window,'speechSynthesis',{value:{getVoices(){return [{localService:true,lang:'en-US'}]},cancel(){},
        speak(u){correctionSpeech.push(u.text);queueMicrotask(()=>u.onend?.());}}});""")
    page=await ctx.new_page()
    page.set_default_timeout(8000)
    await page.goto(BASE+"/#train")
    await page.wait_for_function("()=>!!window.__rw?.state.S")
    await page.evaluate("""async mode=>{
      const s=window.__rw.state.S,n=Date.now();
      Object.assign(s.settings,{coachAutoApply:false,units:'lb',aiConsent:false,guideSpoken:true,guideAutoStart:false,guideEffort:false,
        guideConfirmationMic:false,guidedWarmupOffer:false,deviceVoiceFallback:true,deviceRoutineReadback:true});
      await RWDB.put('kv','state',s);
      const done={id:'saved',t:'n',done:true,at:n-10000,w:'135',u:'lb',r:'8',feedback:{note:'Keep test note'}};
      const bench={uid:'bench',exId:'barbell-bench-press',name:'Barbell bench press',
        kind:'strength',target:{sets:1,reps:'8',rest:90},
        sets:[done,{id:'first-work',t:'n',done:false}]};
      const curl={uid:'curl',exId:'dumbbell-curl',name:'Dumbbell curl',kind:'strength',target:{sets:1,reps:'8',rest:90},
        sets:[{id:'keep-curl',t:'n',done:false}]};
      const w={id:'spoken-substitute',name:'Occupied exercise',start:n-60000,
        exercises:[bench,curl],equipmentToday:{version:1,available:['bb','db','bn','cb','mc','rk']},swaps:[]};
      if(mode==='custom')bench.name='Private training label';
      if(mode==='pain')bench.feedback={effort:'pain'};
      if(mode==='phase')w.phaseTimer={phase:'warmup',end:n+90000};
      if(mode==='rest')Object.assign(w,{restEnd:n+90000,restFor:bench.name,restSource:{exercise:bench.uid,set:done.id,at:done.at}});
      await RWDB.put('kv','active',w);
    }""",mode)
    await page.reload()
    await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
    await page.get_by_label("Speak workout cues",exact=True).check()
    await page.get_by_role("button",name="Start guided workout",exact=True).click()
    read=lambda:page.evaluate("()=>Promise.all([RWDB.get('kv','active'),RWDB.all('sessions'),RWDB.all('programs')])")
    ids=lambda:page.evaluate("()=>correctionBridge.filter(m=>m.type==='guidedListen').map(m=>m.id)")
    async def reply(id,text):
        await page.evaluate("""([id,text])=>dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text}}))""",[id,text])
    async def wake(n):
        await page.evaluate("()=>dispatchEvent(new Event('rw-guided-wake'))")
        await page.wait_for_function("n=>correctionBridge.filter(m=>m.type==='guidedListen').length===n",arg=n,timeout=2500)
        return (await ids())[-1]


    before=await read()
    status=page.locator("#guidedStatus")
    first=await wake(1)
    await reply(first,"Pick a substitute for this occupied exercise")
    if mode in ("rest","pain","phase","custom"):
        await expect(status).to_contain_text("Nothing changed.")
        assert await read()==before and len(await ids())==1 and not unexpected
        assert not await page.evaluate("()=>correctionSpeech.some(t=>t.includes('this occupied substitute'))")
        await ctx.close()
        return
    await expect(status).to_contain_text("For this workout only")
    await page.wait_for_function("()=>correctionSpeech.some(t=>t.includes('this occupied substitute'))",timeout=2500)
    assert await read()==before and len(await ids())==1
    await expect(page.locator('[data-act="guideConfirm"]')).to_have_count(0)
    if mode=="stale":
        await page.evaluate("""async()=>{const w=await RWDB.get('kv','active');w.exercises[0].sets[1].w='125';
          await RWDB.put('kv','active',w);}""")
        before=await read()
    if mode=="hidden":
        await page.evaluate("""()=>{const cas=RWDB.compareAndPutActive;
          RWDB.compareAndPutActive=(...args)=>new Promise(resolve=>window.releaseOccupied=()=>resolve(cas(...args)));}""")
    if mode=="unverified":
        await page.evaluate("""()=>{const cas=RWDB.compareAndPutActive;
          RWDB.compareAndPutActive=async(...args)=>{await cas(...args); throw Error('lost ack');};}""")
    second=await wake(2)
    await reply(first,"Confirm this occupied substitute")
    await reply("unowned-occupied-token","Confirm this occupied substitute")
    assert await read()==before
    await reply(second,"Yes" if mode=="bare" else "Confirm this occupied substitute")
    if mode=="hidden":
        await page.wait_for_function("()=>!!window.releaseOccupied")
        await page.evaluate("""async()=>{Object.defineProperty(document,'hidden',{value:true,configurable:true});
          document.dispatchEvent(new Event('visibilitychange')); await window.releaseOccupied();}""")
        assert await read()==before
    elif mode=="unverified":
        await expect(status).to_contain_text("couldn’t verify whether the substitute was saved")
        assert len((await read())[0]["exercises"])==3
        assert not await page.evaluate("()=>correctionSpeech.some(t=>t.includes('substitute was saved'))")
    elif mode in ("stale","bare"):
        await expect(status).to_contain_text("Nothing changed.")
        if mode=="bare":
            await reply(await wake(3),"Confirm this occupied substitute")
            await expect(status).to_contain_text("Nothing changed.")
        assert await read()==before
    else:
        await expect(status).to_contain_text("Swapped only the remaining")
        after=await read()
        src,dst,neighbor=after[0]["exercises"]
        assert src["sets"]==before[0]["exercises"][0]["sets"][:1] and dst["exId"]!=src["exId"]
        assert len(dst["sets"])==1 and dst["sets"][0]["id"]=="first-work" and not dst["sets"][0]["done"]
        assert neighbor==before[0]["exercises"][1] and after[1:]==before[1:]
        await reply(second,"Confirm this occupied substitute")
        assert await read()==after
        await page.reload()
        assert await read()==after
    if mode!="saved":assert len(await ids())==(3 if mode=="bare" else 2)
    assert not unexpected,unexpected
    await ctx.close()


async def plate_calculator_both_modes(browser,*,train_below_only=False):
    ctx=await browser.new_context(service_workers="block",viewport={"width":390,"height":844},is_mobile=True,has_touch=True)
    await ctx.add_init_script(UNFOLD)
    unexpected=[]; errors=[]
    async def route(r):
        url=r.request.url.split("?")[0]
        if not url.startswith(BASE+"/") or r.request.method!="GET":
            unexpected.append(url)
            return await r.abort()
        if url.endswith("/api/health"):
            return await r.fulfill(json={"ok":True,"ai":False,"passcode":False})
        await r.continue_()
    await ctx.route("**/*",route)
    page=await ctx.new_page()
    page.on("pageerror",lambda err:errors.append(str(err)))
    await page.goto(BASE+"/#tools")
    await expect(page.get_by_role("heading",name="Plates & warm-ups")).to_be_visible()
    await page.evaluate("""async()=>{
      const s=window.__rw.state.S,now=Date.now();
      Object.assign(s.settings,{coachAutoApply:false,units:'lb',bar:45,plates:[45,35,25,1.25],
        aiConsent:false,guideAutoStart:false,guideEffort:false});
      await RWDB.put('kv','state',s);
      await RWDB.put('kv','active',{id:'plate-workout',name:'Keep workout',start:now-30000,swaps:[],exercises:[
        {uid:'bench',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',target:{sets:2,reps:'8',rest:90},
        sets:[{id:'work1',t:'n',done:false,w:'165',u:'lb'},{id:'work2',t:'n',done:false,w:'165',u:'lb'}]},
        {uid:'lighter',exId:'barbell-bench-press',name:'Below-bar bench practice',kind:'strength',target:{sets:1,reps:'8',rest:90},
        sets:[{id:'light',t:'n',done:false,w:'40',u:'lb'}]},
        {uid:'metric',exId:'barbell-bench-press',name:'Metric bench practice',kind:'strength',target:{sets:1,reps:'8',rest:90},
        sets:[{id:'metric-work',t:'n',done:false,w:'75',u:'kg'}]},
        {uid:'legpress',exId:'leg-press-standard-stance',name:'Leg press',kind:'strength',target:{sets:1,reps:'8',rest:90},
        sets:[{id:'legs-work',t:'n',done:false,w:'270',u:'lb'}]},
        {uid:'pinpress',exId:'horizontal-leg-press-machine',name:'Horizontal leg press',kind:'strength',
        sets:[{id:'pin-work',t:'n',done:false,w:'180',u:'lb'}]},
        {uid:'custom',exId:'custom-unknown-loading',name:'Unknown equipment',kind:'strength',
        sets:[{id:'custom-work',t:'n',done:false,w:'60',u:'lb'}]},
        {uid:'cardio',exId:'exercise-bike',name:'Exercise bike',kind:'cardio',
        sets:[{id:'bike-work',t:'n',done:false,min:'15',dist:''}]}]});
    }""")
    await page.reload()
    # The workbench header names the bar and the plate set; the copy changed with the premium calculator.
    await expect(page.get_by_text("45 lb bar",exact=False)).to_contain_text("45, 35, 25, 1.25 lb plates")
    read=lambda:page.evaluate("()=>Promise.all([RWDB.get('kv','active'),RWDB.get('kv','state'),RWDB.all('sessions'),RWDB.all('programs')])")
    before=await read()
    async def check_train_below():
        await page.goto(BASE+"/#train")
        await page.locator('[data-act="exMenu"][data-ei="1"]').click(); await page.locator('#sheet [data-act="platesFor"]').click()
        dialog=page.get_by_role("dialog")
        await expect(dialog).to_contain_text("lighter than your 45 lb bar")
        await expect(dialog.locator(".kpi")).to_have_count(0)
    if train_below_only:
        await check_train_below()
        return
    # Public Settings uses known sizes; a malformed legacy custom size may
    # not be rounded down into a technically overweight real plate.
    solved=await page.evaluate("""()=>{
      const invalid=platesFor(47.5,45,[1.251]);
      const valid=platesFor(47.5,45,[0,-1,Infinity,1.25]);
      const bounded=platesFor(20000,45,[45]);
      return [invalid,valid,bounded.out.length,45+2*bounded.out.reduce((s,w)=>s+w,0)];
    }""")
    assert solved[0]=={"out":[],"left":1.25} and solved[1]=={"out":[1.25],"left":0},solved
    assert solved[2]==64 and solved[3]==5805,solved
    body=page.locator("#calcBody")
    target=body.get_by_role("textbox",name="Target weight (lb)",exact=True)
    await target.fill("165")
    await expect(body.locator(".kpi")).to_contain_text("35 + 25")
    await expect(body.locator(".kpi")).to_contain_text("total loaded 165 lb")
    await target.fill("164")
    await expect(body.locator(".kpi")).to_contain_text("total loaded 162.5 lb")
    await expect(body).to_contain_text("0.75 lb short per side")
    await target.fill("47.5")
    await expect(body.locator(".kpi")).to_contain_text("total loaded 47.5 lb")
    await expect(body.get_by_role("img",name="Plates on one side: 1.25")).to_be_visible()
    for invalid in ("Infinity","1e999"):
        await target.fill(invalid)
        await expect(body).to_contain_text("Enter a valid target weight")
        await expect(body.locator(".kpi")).to_have_count(0)
    await target.fill("44")
    await expect(body).to_contain_text("lighter than the bar")
    await expect(body.locator(".kpi")).to_have_count(0)
    await target.fill("165")
    await expect(body.locator(".kpi")).to_contain_text("35 + 25")

    loaded=page.get_by_role("button",name="Loaded plates",exact=True)
    await loaded.click()
    left=body.get_by_role("textbox",name="Left side (lb)",exact=True)
    right=body.get_by_role("textbox",name="Right side (lb)",exact=True)
    await expect(body.locator(".kpi")).to_contain_text("45 lb")
    await left.fill("45, 25")
    await expect(body.locator(".kpi")).to_contain_text("115 lb")
    await expect(body).to_contain_text("The sides have different weights")
    await right.fill("45, 25")
    await expect(body.locator(".kpi")).to_contain_text("185 lb")
    await expect(body).not_to_contain_text("different weights")
    await right.fill("25 + 1.25")
    await expect(body.locator(".kpi")).to_contain_text("141.25 lb")
    await expect(body).to_contain_text("right 26.25 lb")
    await left.fill("45, -5")
    await expect(body).to_contain_text("Enter positive plate weights")
    await expect(body.locator(".kpi")).to_have_count(0)
    await left.fill("45")
    await expect(body.locator(".kpi")).to_contain_text("116.25 lb")
    await page.get_by_role("button",name="Target weight",exact=True).click()
    await expect(target).to_have_value("165")
    await loaded.click()
    await expect(left).to_have_value("45")
    await expect(right).to_have_value("25 + 1.25")
    await page.get_by_role("button",name="Warm-ups",exact=True).click()
    await expect(body.locator(".li").filter(has_text="Work")).to_contain_text("35 + 25 per side")
    await body.get_by_role("textbox",name="Today's working weight (lb)",exact=True).fill("164")
    await expect(body.locator(".li").filter(has_text="Work")).to_contain_text("162.5 lb loaded, below target")
    await page.goto(BASE+"/#train")
    await page.locator('[data-act="exMenu"][data-ei="0"]').click(); await page.locator('#sheet [data-act="platesFor"]').click()
    await expect(page.get_by_role("dialog")).to_contain_text("35 + 25")
    await expect(page.get_by_role("dialog")).not_to_contain_text("Not exact")
    await page.get_by_role("dialog").get_by_role("button",name="Close",exact=True).click()
    await check_train_below()
    await page.get_by_role("dialog").get_by_role("button",name="Close",exact=True).click()
    await page.locator('[data-act="exMenu"][data-ei="2"]').click(); await page.locator('#sheet [data-act="platesFor"]').click()
    metric=page.get_by_role("dialog",name="Metric bench practice · 165.35 lb",exact=True)
    await expect(metric).to_contain_text("total loaded 165 lb")
    await expect(metric).to_contain_text("Not exact")
    await expect(metric.get_by_role("img")).to_have_count(1)
    await metric.get_by_role("button",name="Close",exact=True).click()
    async def open_calculator(exercise_id):
        await page.locator(f"#ex-{exercise_id} [data-act=exMenu]").click(); await page.locator("#sheet").get_by_role("button",name="Weight calculator",exact=True).click()
        return page.get_by_role("dialog")
    legs=await open_calculator("legpress")
    await expect(legs.get_by_label("Loading setup")).to_have_value("2")
    await expect(legs.get_by_label("Target plate weight (lb)")).to_have_value("270")
    await expect(legs).to_contain_text("On each machine side")
    await expect(legs).to_contain_text("Starting resistance is unknown")
    await expect(legs).to_contain_text("Plates 270 lb")
    await expect(legs).not_to_contain_text("Total 270")
    await expect(legs.get_by_role("img")).to_have_count(0)
    await legs.get_by_label("Starting resistance (lb, optional)").fill("20")
    await expect(legs.get_by_label("Target total weight (lb)")).to_have_value("270")
    await expect(legs).to_contain_text("Starting resistance 20 lb · Total 270 lb")
    await legs.get_by_label("Loading setup").select_option("1")
    await expect(legs).to_contain_text("On the machine’s loading horn")
    await legs.get_by_label("Loading setup").select_option("stack")
    await expect(legs).to_contain_text("No bar or plates to load")
    await expect(legs.get_by_label("Target total weight (lb)")).to_be_hidden()
    await legs.get_by_role("button",name="Close",exact=True).click()
    pin=await open_calculator("pinpress")
    await expect(pin).to_contain_text("Use the marked weight on the machine")
    await expect(pin).to_contain_text("180 lb pin")
    await pin.get_by_label("Stack increment (lb)").select_option("5")
    await pin.get_by_label("Pulley ratio").select_option("2")
    await expect(pin).to_contain_text("Effective (2:1): 90 lb")
    await expect(pin.get_by_role("img")).to_have_count(0)
    await pin.get_by_role("button",name="Close",exact=True).click()
    pin=await open_calculator("pinpress")
    await expect(pin.get_by_label("Stack increment (lb)")).to_have_value("5")
    await expect(pin.get_by_label("Pulley ratio")).to_have_value("2")
    await pin.get_by_role("button",name="Close",exact=True).click()
    unknown=await open_calculator("custom")
    await expect(unknown).to_contain_text("no bar weight or plate load will be assumed")
    await expect(unknown.get_by_role("img")).to_have_count(0)
    await unknown.get_by_role("button",name="Close",exact=True).click()
    cardio=await open_calculator("cardio")
    await expect(cardio).to_contain_text("tracks time or distance")
    after=await read()
    # Only explicit machine specification edits may persist; workout rows, history,
    # programs and all other settings/state are still required to be identical.
    specs=after[1]["settings"].pop("machineSpecs",{})
    before[1]["settings"].pop("machineSpecs",None)
    pin_spec=specs.get("default",{}).get("horizontal-leg-press-machine",{})
    assert pin_spec.get("stackInc")==5 and pin_spec.get("ratio")=="2",specs
    assert after==before and not unexpected and not errors,(unexpected,errors)
    await ctx.close()
    print("PASS exact target and reverse plate loading across Tools, Warm-ups, and Train")


async def warmup_ramp_shortcut(browser, *, mode="saved"):
    """An explicit numbered ramp report saves only after fresh exact spoken approval."""
    ctx=await browser.new_context(service_workers="block",viewport={"width":390,"height":844},has_touch=True,is_mobile=True)
    await ctx.add_init_script(UNFOLD)
    unexpected=[]
    async def local(route):
        url=route.request.url
        if not url.startswith(BASE+"/") or route.request.method!="GET":
            unexpected.append(url)
            return await route.abort()
        if url.endswith("/api/health"):
            return await route.fulfill(json={"ok":True,"ai":False,"passcode":False})
        await route.continue_()
    await ctx.route("**/*",local)
    await ctx.add_init_script("""window.correctionBridge=[];window.correctionSpeech=[];
      window.RW_NATIVE={guidedCoach:true,platform:'ios'};window.rampPlayers=[];
      const AudioPlayer=window.Audio;
      window.Audio=class extends AudioPlayer {constructor(...args){super(...args);rampPlayers.push(this);}};
      window.ReactNativeWebView={postMessage:raw=>correctionBridge.push(JSON.parse(raw))};
      window.SpeechSynthesisUtterance=class{constructor(text){this.text=text}};
      Object.defineProperty(window,'speechSynthesis',{value:{getVoices(){return [{localService:true,lang:'en-US'}]},cancel(){},
        speak(u){correctionSpeech.push(u.text);queueMicrotask(()=>u.onend?.());}}});""")
    page=await ctx.new_page()
    page.set_default_timeout(8000)
    await page.goto(BASE+"/#train")
    await page.wait_for_function("()=>!!window.__rw?.state.S")
    await page.evaluate("""async mode=>{
      const s=window.__rw.state.S,n=Date.now();
      Object.assign(s.settings,{coachAutoApply:false,units:'lb',aiConsent:false,guideSpoken:true,guideAutoStart:false,guideEffort:false,
        guideConfirmationMic:false,guidedWarmupOffer:false,deviceVoiceFallback:true,deviceRoutineReadback:true});
      if(mode==='music-device')s.voiceEngine='device';
      if(mode==='music')s.voiceEngine='coral';
      await RWDB.put('kv','state',s);
      const done={id:'logged',t:'n',done:true,at:n-30000,r:'7',w:'125',u:'lb',feedback:{note:'keep this note'}};
      const bench={uid:'bench',exId:'barbell-bench-press',name:'Barbell bench press',
        kind:'strength',target:{sets:1,reps:'8',rest:90},
        sets:[{id:'ramp-1',t:'w',done:false,w:'35',u:'lb'},{id:'ramp-2',t:'w',done:false},{id:'first-work',t:'n',done:false}]};
      const curl={uid:'curl',exId:'dumbbell-curl',name:'Dumbbell curl',kind:'strength',target:{sets:1,reps:'8',rest:90},
        sets:[{id:'keep-curl',t:'n',done:false}]};
      const w={id:'exact-warmup-ramp',name:'Warm-up ramp',start:n-60000,
        exercises:[bench,curl],swaps:[]};
      if(mode==='final')Object.assign(bench.sets[0],{done:true,at:n-10000,r:'10'});
      if(mode==='pain')bench.feedback={effort:'pain'};
      if(mode==='phase')w.phaseTimer={phase:'warmup',end:n+90000};
      if(mode==='rest')Object.assign(w,{restEnd:n+90000,restFor:bench.name,restSource:{exercise:bench.uid,set:done.id,at:done.at}});
      await RWDB.put('kv','active',w);
    }""",mode)
    await page.reload()
    await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
    await page.get_by_label("Speak workout cues",exact=True).check()
    await page.get_by_role("button",name="Start guided workout",exact=True).click()
    read=lambda:page.evaluate("()=>Promise.all([RWDB.get('kv','active'),RWDB.all('sessions'),RWDB.all('programs')])")
    ids=lambda:page.evaluate("()=>correctionBridge.filter(m=>m.type==='guidedListen').map(m=>m.id)")
    async def reply(id,text):
        await page.evaluate("""([id,text])=>dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text}}))""",[id,text])
    async def wake(n):
        await page.evaluate("()=>dispatchEvent(new Event('rw-guided-wake'))")
        await page.wait_for_function("n=>correctionBridge.filter(m=>m.type==='guidedListen').length===n",arg=n,timeout=2500)
        return (await ids())[-1]

    before=await read()
    target_index=int(mode=="final")
    ordinal=target_index+1
    status=page.locator("#guidedStatus")
    first=await wake(1)
    await reply(first,{"final":"Warm-up set two done: eight reps at 45 pounds",
                       "ordinal":"Warm-up set two done: eight reps at 45 pounds",
                       "missing":"Warm-up set one done: eight reps at 45",
                       "extra":"Warm-up set one done: eight reps at 45 pounds and finish my workout"}.get(
        mode,"Warm-up set one done: eight reps at 45 pounds"))
    if mode in ("ordinal","rest","pain","phase","missing","extra"):
        await expect(status).to_contain_text("Nothing was logged.")
        assert await read()==before and len(await ids())==1 and not unexpected
        await ctx.close()
        return
    await expect(status).to_contain_text(f"Warm-up set {ordinal}")
    await expect(page.locator('[data-act="guideConfirm"]')).to_have_count(0)
    await page.wait_for_function("()=>correctionSpeech.some(t=>t.includes('this warm-up set'))",timeout=2500)
    assert len(await ids())==1 and await read()==before
    if mode=="typed":
        await page.get_by_role("button",name="Type check-in",exact=True).click()
        await page.locator("#guideInput").fill("confirm this warm-up set")
        await page.locator("#guideForm").get_by_role("button",name="Send",exact=True).click()
        await expect(status).to_contain_text("Nothing was logged.")
        assert await read()==before and len(await ids())==1 and not unexpected
        await ctx.close()
        return
    if mode=="bare":
        await reply(await wake(2),"yes")
        await expect(status).to_contain_text("Nothing was logged.")
        await reply(await wake(3),"confirm this warm-up set")
        await expect(status).to_contain_text("Nothing was logged.")
        assert await read()==before and not unexpected
        await ctx.close()
        return
    if mode=="stale":
        await page.evaluate("""async()=>{const w=await RWDB.get('kv','active');
          w.exercises[0].sets[0].w='40'; await RWDB.put('kv','active',w);}""")
        before=await read()
    if mode=="hidden":
        await page.evaluate("""()=>{const cas=RWDB.compareAndPutActive;
          RWDB.compareAndPutActive=(...args)=>new Promise(resolve=>window.releaseRamp=()=>resolve(cas(...args)));}""")
    if mode in ("music","music-device"):
        import io, wave
        wav=io.BytesIO()
        with wave.open(wav,"wb") as tone:
            tone.setparams((1,2,8000,0,"NONE","not compressed"))
            tone.writeframes(b"\0\0"*8000*30)
        await page.get_by_role("button",name="Workout music",exact=True).click()
        music=page.get_by_role("dialog",name="Workout music")
        await music.locator("#rwAudioFile").set_input_files(
            {"name":"Ramp fixture.wav","mimeType":"audio/wav","buffer":wav.getvalue()})
        await music.get_by_role("button",name="Play",exact=True).click()
        await expect(music.get_by_role("status")).to_have_text("Playing: Ramp fixture.wav")
        await music.get_by_role("button",name="Done",exact=True).click()
        await page.evaluate("""()=>{
          const player=window.rampPlayer=rampPlayers.find(a=>a.src.startsWith('blob:'));
          player.currentTime=7;window.rampRecording={src:player.src,events:[]};
          for(const event of ['pause','play','ended'])player.addEventListener(event,()=>rampRecording.events.push(event));
        }""")
        await page.wait_for_function("()=>!rampPlayer.paused&&rampPlayer.currentTime>=7")
    final=await wake(2)
    await reply("unowned-warmup-token","confirm this warm-up set")
    assert await read()==before
    await reply(final,"confirm this warm-up set")
    if mode=="hidden":
        await page.wait_for_function("()=>!!window.releaseRamp")
        await page.evaluate("""async()=>{Object.defineProperty(document,'hidden',{value:true,configurable:true});
          document.dispatchEvent(new Event('visibilitychange')); await window.releaseRamp();}""")
        assert await read()==before
    elif mode=="stale":
        await expect(status).to_contain_text("Nothing was logged.")
        assert await read()==before
    else:
        saved_notice=f"Warm-up set {ordinal} saved."
        await expect(status).to_contain_text(saved_notice)
        hint="Your first working set is ready." if mode=="final" else "Your next warm-up set is ready."
        if mode!="music":
            await page.wait_for_function("line=>correctionSpeech.includes(line)",arg=f"{saved_notice} {hint}",timeout=2500)
        audio=await page.evaluate("prefix=>correctionSpeech.filter(line=>line.startsWith(prefix))",saved_notice)
        assert audio==([] if mode=="music" else [f"{saved_notice} {hint}"]),audio
        after=await read()
        row=after[0]['exercises'][0]['sets'][target_index]
        assert row['done'] is True and row['t']=='w' and (row['r'],row['w'],row['u'])==('8','45','lb')
        assert after[0].get('restEnd')==before[0].get('restEnd')
        after[0]['exercises'][0]['sets'][target_index]=before[0]['exercises'][0]['sets'][target_index]
        assert after==before
        committed=await read()
        await reply(final,"confirm this warm-up set")
        assert await read()==committed
        if mode in ("music","music-device"):
            await page.get_by_role("button",name="Workout music",exact=True).click()
            assert await page.evaluate("()=>!rampPlayer.paused&&rampPlayer.src===rampRecording.src&&rampPlayer.currentTime>=7&&!rampRecording.events.length")
            await expect(music.get_by_role("status")).to_have_text("Playing: Ramp fixture.wav")
    if mode in ("hidden","stale"):
        assert not await page.evaluate("()=>correctionSpeech.some(t=>/saved\\.|working set is ready|next warm-up set is ready/.test(t))")
    assert len(await ids())==2 and not unexpected
    assert not await page.evaluate("()=>correctionBridge.some(m=>m.type==='restStart')" ) or mode=="rest"
    await ctx.close()


async def inferred_next_set_skip_shortcut(browser, *, mode="saved"):
    """A deliberate Shortcut can skip one verified open working set, without logging it."""
    ctx=await browser.new_context(service_workers="block",viewport={"width":390,"height":844},has_touch=True,is_mobile=True)
    await ctx.add_init_script(UNFOLD)
    unexpected=[]
    async def local(route):
        url=route.request.url
        if not url.startswith(BASE+"/") or route.request.method!="GET":
            unexpected.append(url)
            return await route.abort()
        if url.endswith("/api/health"):
            return await route.fulfill(json={"ok":True,"ai":False,"passcode":False})
        await route.continue_()
    await ctx.route("**/*",local)
    await ctx.add_init_script("""window.correctionBridge=[];window.correctionSpeech=[];
      window.RW_NATIVE={guidedCoach:true,platform:'ios'};
      window.ReactNativeWebView={postMessage:raw=>correctionBridge.push(JSON.parse(raw))};
      window.SpeechSynthesisUtterance=class{constructor(text){this.text=text}};
      Object.defineProperty(window,'speechSynthesis',{value:{getVoices(){return [{localService:true,lang:'en-US'}]},cancel(){},
        speak(u){correctionSpeech.push(u.text);queueMicrotask(()=>u.onend?.());}}});""")
    page=await ctx.new_page()
    page.set_default_timeout(8000)
    if mode in ("ordinal-undo-delay","ordinal-undo-expiry"):
        await page.clock.install()
    await page.goto(BASE+"/#train")
    await page.wait_for_function("()=>!!window.__rw?.state.S")
    await page.evaluate("""async mode=>{
      const s=window.__rw.state.S,n=Date.now();
      Object.assign(s.settings,{coachAutoApply:false,units:'lb',aiConsent:false,guideSpoken:true,guideAutoStart:false,guideEffort:false,
        guideConfirmationMic:false,deviceVoiceFallback:true,deviceRoutineReadback:true});
      await RWDB.put('kv','state',s);
      const done={id:'logged',t:'n',done:true,at:n-30000,r:'7',w:'125',u:'lb',feedback:{note:'keep this note'}};
      const bench={uid:'bench',exId:'barbell-bench-press',name:mode==='custom'?'Barbell bench press pangolin':'Barbell bench press',
        kind:'strength',target:{sets:mode==='last'?2:3,reps:'8',rest:90},
        sets:[done,{id:'skip-me',t:'n',done:false},...(mode==='last'?[]:[{id:'save-me',t:'n',done:false}])]};
      const curl={uid:'curl',exId:'dumbbell-curl',name:'Dumbbell curl',kind:'strength',target:{sets:1,reps:'8',rest:90},
        sets:[{id:'keep-curl',t:'n',done:false}]};
      const w={id:'exact-inferred-skip',name:'Exact next working set',start:n-60000,
        exercises:mode.startsWith('ordinal')?[curl,bench]:[bench,curl],swaps:[]};
      if(mode==='ordinal-ambiguous')w.exercises.push({...structuredClone(bench),uid:'duplicate-bench'});
      if(mode==='rest')Object.assign(w,{restEnd:n+90000,restFor:bench.name,restSource:{exercise:bench.uid,set:done.id,at:done.at}});
      await RWDB.put('kv','active',w);
    }""",mode)
    await page.reload()
    await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
    await page.get_by_label("Speak workout cues",exact=True).check()
    await page.get_by_role("button",name="Start guided workout",exact=True).click()
    read=lambda:page.evaluate("()=>Promise.all([RWDB.get('kv','active'),RWDB.all('sessions'),RWDB.all('programs')])")
    ids=lambda:page.evaluate("()=>correctionBridge.filter(m=>m.type==='guidedListen').map(m=>m.id)")
    async def reply(id,text):
        await page.evaluate("""([id,text])=>dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text}}))""",[id,text])
    async def wake(n):
        await page.evaluate("()=>dispatchEvent(new Event('rw-guided-wake'))")
        await page.wait_for_function("n=>correctionBridge.filter(m=>m.type==='guidedListen').length===n",arg=n,timeout=2500)
        return (await ids())[-1]
    before=await read()
    status=page.locator("#guidedStatus")
    ordinal=mode.startswith("ordinal")
    bench_index=1 if ordinal else 0
    report=("Skip set 9 of Barbell bench press in this workout" if mode=="ordinal-wrong" else
            "Skip set 2 of Barbell bench press in this workout") if ordinal else "Skip the next working set only"
    if mode=="written":
        await page.get_by_role("button",name="Type check-in",exact=True).click()
        await page.locator("#guideInput").fill(report)
        await page.locator("#guideForm").get_by_role("button",name="Send",exact=True).click()
        await expect(status).to_contain_text("Open Coach for the on-screen review.")
        assert await read()==before and not await ids()
        await page.goto(BASE+"/#coach")
        await page.locator("[data-act=coachChangeConfirm]").click()
        await expect(page.locator("#chat .msg.a").last).to_contain_text("Skipped set 2")
        await page.locator("[data-act=coachChangeUndo]").click()
        await expect(page.locator("#chat .msg.a").last).to_contain_text("Undone.")
        assert await read()==before and not unexpected
        await ctx.close()
        return
    first=await wake(1)
    await reply(first,report)
    if mode in ("rest","last","custom","ordinal-wrong","ordinal-ambiguous"):
        await expect(status).to_contain_text({"rest":"current timer before skipping","last":"last remaining working set",
           "custom":"Use the exact set review","ordinal-wrong":"isn’t one unfinished regular working set",
           "ordinal-ambiguous":"one exact lift with that name"}[mode])
        assert await read()==before and len(await ids())==1
        assert not await page.evaluate("()=>correctionSpeech.some(t=>t.includes('pangolin')||t.includes('this set skip'))")
        assert not unexpected,unexpected
        await ctx.close()
        return
    await expect(status).to_contain_text("Skip only set 2 of Barbell bench press")
    await page.wait_for_function("()=>correctionSpeech.some(t=>t.includes('this set skip'))",timeout=2500)
    assert len(await ids())==1 and await read()==before
    await expect(page.locator('[data-act="guideConfirm"]')).to_have_count(0)
    if mode in ("stale","ordinal-stale"):
        await page.evaluate("""async index=>{
          const w=await RWDB.get('kv','active');
          Object.assign(w.exercises[index].sets[1],{done:true,at:Date.now(),r:'8',w:'140',u:'lb'});
          await RWDB.put('kv','active',w);
        }""",bench_index)
        before=await read()
    await page.evaluate("""mode=>{
      const write=RWDB.compareAndPutActive;window.skipCas=0;
      RWDB.compareAndPutActive=(...args)=>{
        skipCas++;
        if(mode==='hidden'||mode==='ordinal-hidden')return new Promise(resolve=>window.releaseSkip=()=>{
          const saved=write(...args);resolve(saved);return saved;
        });
        return write(...args);
      };
    }""",mode)
    second=await wake(2)
    await reply(first,"confirm this set skip")
    assert await read()==before
    await reply(second,{"bare":"yes","ordinal-cross-confirm":"confirm this set correction"}.get(mode,"confirm this set skip"))
    await reply(second,"confirm this set skip")
    if mode in ("hidden","ordinal-hidden"):
        await page.wait_for_function("()=>typeof window.releaseSkip==='function'")
        await page.evaluate("""()=>{
          Object.defineProperty(document,'hidden',{configurable:true,value:true});
          document.dispatchEvent(new Event('visibilitychange'));
        }""")
        assert await page.evaluate("()=>releaseSkip()") is False
        assert await read()==before and not await page.evaluate("()=>correctionSpeech.some(t=>t.startsWith('Only the reviewed set was skipped'))")
    elif mode in ("saved","ordinal","ordinal-undo","ordinal-undo-stale","ordinal-undo-cross","ordinal-undo-delay","ordinal-undo-expiry"):
        await expect(status).to_contain_text("Skipped set 2 of Barbell bench press.")
        await page.wait_for_function("()=>correctionSpeech.includes('Only the reviewed set was skipped. No set was logged.')",timeout=2500)
        expected=copy.deepcopy(before)
        expected[0]["exercises"][bench_index]["sets"].pop(1)
        expected[0]["exercises"][bench_index]["target"]["sets"]=2
        assert await read()==expected and await page.evaluate("()=>skipCas")==1
        if mode.startswith("ordinal-undo"):
            if mode=="ordinal-undo-stale":
                await page.evaluate("""async()=>{
                  const w=await RWDB.get('kv','active');
                  Object.assign(w.exercises[0].sets[0],{done:true,r:'8',w:'40',u:'lb',at:Date.now()});
                  await RWDB.put('kv','active',w);
                }""")
                expected=await read()
            if mode in ("ordinal-undo-delay","ordinal-undo-expiry"):
                await page.clock.fast_forward(7000 if mode=="ordinal-undo-delay" else 15000)
                undo_button=page.locator(".toast").get_by_role("button",name="Undo")
                if mode=="ordinal-undo-delay":
                    await expect(undo_button).to_be_visible(timeout=2500)
                else:
                    await expect(undo_button).to_have_count(0)
            undo=await wake(3)
            verb="Undo this set correction" if mode=="ordinal-undo-cross" else "Undo this set skip"
            await reply(second,verb)
            assert await read()==expected
            await reply(undo,verb)
            await reply(undo,verb)
            if mode in ("ordinal-undo","ordinal-undo-delay"):
                await expect(status).to_have_text("The exact set skip was undone.")
                await page.wait_for_function("()=>correctionSpeech.includes('The exact set skip was undone.')",timeout=2500)
                assert await read()==before and await page.evaluate("()=>skipCas")==2
                await expect(page.locator(".toast").get_by_role("button",name="Undo")).to_have_count(0)
            else:
                await expect(status).to_contain_text("Nothing was undone.")
                assert await read()==expected and not await page.evaluate("()=>correctionSpeech.includes('The exact set skip was undone.')")
        else:
            await page.locator(".toast").get_by_role("button",name="Undo").click()
            await expect(page.locator(".toast")).to_contain_text("Set skip undone.")
            assert await read()==before
    else:
        await expect(status).to_contain_text({"bare":"Nothing was skipped.","ordinal-cross-confirm":"No set was corrected."}.get(mode,"set or timer changed"))
        assert await read()==before and not await page.evaluate("()=>correctionSpeech.some(t=>t.startsWith('Only the reviewed set was skipped'))")
    assert len(await ids())==(3 if mode.startswith("ordinal-undo") else 2) and not unexpected,unexpected
    await ctx.close()


async def paired_cardio_metrics(browser, *, voice_cue=None):
    """One explicit review edits both metrics of the same last completed cardio set."""
    ctx=await browser.new_context(viewport={"width":390,"height":844},is_mobile=True,has_touch=True,service_workers="block")
    await ctx.add_init_script(UNFOLD)
    paid=[]
    selected=voice_cue in ("single-selected","single-selected-failure")
    music_device=voice_cue in ("single-music-device","single-music-muted")
    cache_hit=[]
    cache_ready=asyncio.Event()
    async def route(r):
        if not r.request.url.startswith(BASE+"/"):
            return await r.abort()
        if r.request.url.endswith("/api/health"):
            return await r.fulfill(json={"ok":True,"ai":not voice_cue or selected,"provider":"openai","passcode":False,"guidedCueLookup":selected})
        if r.request.method!="GET":
            if selected and r.request.url.endswith("/api/guided-voice"):
                body=r.request.post_data_json
                if body.get("cacheOnly") is True:
                    if body.get("text")=="Feedback saved." and body.get("voice")=="coral":
                        cache_hit.append(body["text"])
                        cache_ready.set()
                        return await r.fulfill(body=b"selected-distance-receipt",content_type="audio/mpeg")
                    return await r.fulfill(status=404)
            paid.append(r.request.url)
            return await r.abort()
        return await r.continue_()
    await ctx.route("**/*",route)
    await ctx.add_init_script("""
      window.RW_NATIVE={guidedCoach:true,platform:'ios'};
      window.fixtureCardioMic=[];
      window.ReactNativeWebView={postMessage:raw=>fixtureCardioMic.push(JSON.parse(raw))};
    """)
    if voice_cue:
        await ctx.add_init_script("""window.metricSpeech=[];window.distancePlayers=[];
          const AudioPlayer=window.Audio;
          window.Audio=class extends AudioPlayer{constructor(...args){super(...args);distancePlayers.push(this);}};
          window.SpeechSynthesisUtterance=class{constructor(text){this.text=text}};
          Object.defineProperty(window,'speechSynthesis',{value:{
            getVoices(){return [{localService:true,lang:'en-US'}]},cancel(){},
            speak(u){metricSpeech.push(u.text);queueMicrotask(()=>u.onend?.());}
          }});""")
    if selected:
        await ctx.add_init_script("""window.distanceClips=[];
          window.AudioContext=class{state='running';destination={};currentTime=0;
            resume(){return Promise.resolve();}
            decodeAudioData(buf){return Promise.resolve({duration:.01,tag:new TextDecoder().decode(buf)});}
            createBufferSource(){return{connect(){},disconnect(){},stop(){},start(){distanceClips.push(this.buffer.tag);queueMicrotask(()=>this.onended?.());}};}
          };""")
    page=await ctx.new_page()
    page.set_default_timeout(8000)
    errors=[]
    page.on("pageerror",lambda error:errors.append(str(error)))
    await page.goto(BASE+"/#coach")
    field=page.get_by_role("textbox",name="Message")
    await expect(field).to_be_visible()
    ask="Record heart rate 148 BPM and round distance 0.3 miles"
    cumulative="Record heart rate 148 BPM and cumulative distance 0.6 miles"
    read=lambda:page.evaluate("()=>Promise.all([RWDB.get('kv','active'),RWDB.all('sessions'),RWDB.all('programs')])")
    reply=page.locator("#chat .msg.a").last
    status=page.locator("#guidedStatus")
    guide_confirm=page.locator('[data-act="guideConfirm"]')
    typed_confirm=page.locator("[data-act=coachChangeConfirm]")

    async def seed(mode):
        await page.goto(BASE+"/#coach")
        await expect(field).to_be_visible()
        await page.evaluate("""async mode=>{
          const s=(await RWDB.get('kv','state'))??window.__rw.state.S;
          if(mode.startsWith("music")){s.voiceEngine="device";s.settings.deviceRoutineReadback=true;s.settings.deviceVoiceFallback=true;}
          if(mode.startsWith("selected")){s.voiceEngine="coral";s.voiceStyle="calm";}
          Object.assign(s.settings,{coachAutoApply:false,aiConsent:true,aiConsentProvider:'openai',guideAutoStart:false,
            guideHeartRate:false,guideEffort:false,coachMicMuted:false,guidedWarmupOffer:false});
          await RWDB.put('kv','state',s);
          const now=Date.now(), card={uid:'bike',exId:'spin-bike-intervals',kind:'cardio',name:'Spin bike',
            distanceMode:mode.startsWith('cumulative')?'cumulative':'round',distanceUnit:'mi',
            target:{sets:3,reps:'60 s hard',rest:30},sets:[
              {id:'prior',t:'n',done:true,at:now-120000,min:'1.50',dist:'0.2 mi',hr:'132',interval:{work:60,recovery:30}},
              {id:'last',t:'n',done:true,at:now-30000,min:'1.50',hr:'145',hrSource:'healthkit',...mode==='cumulative'?{dist:'0.5 mi'}:{},
                interval:{work:60,recovery:30},feedback:{note:'Keep this feedback',effort:'right',stoppedEarly:false}},
              {id:'untouched',t:'n',done:false}]};
          const strength={uid:'bench',exId:'barbell-bench-press',kind:'strength',name:'Barbell bench press',
            target:{sets:1,reps:'8',rest:90},sets:[{id:'strength',t:'n',w:'125',r:'8',u:'lb',done:mode==='strength',at:now-1000}]};
          if(mode==='tied')strength.sets[0].done=true,strength.sets[0].at=card.sets[1].at;
          await RWDB.put('kv','active',{id:'paired-cardio-'+mode,name:'Paired metrics test',start:now-180000,swaps:[],exercises:[card,strength]});
        }""",mode)
        await page.reload()
        await expect(field).to_be_visible()

    async def type_request(text):
        await field.fill(text)
        await field.press("Enter")

    async def dictate(text):
        n=await page.evaluate("()=>fixtureCardioMic.filter(m=>m.type==='guidedListen').length")
        await page.get_by_role("button",name="Voice check-in",exact=True).click()
        await page.wait_for_function("n=>fixtureCardioMic.filter(m=>m.type==='guidedListen').length>n",arg=n)
        await page.evaluate("""text=>{
          const id=fixtureCardioMic.findLast(m=>m.type==='guidedListen').id;
          dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text}}));
        }""",text)

    async def check_only_metrics(before,distance):
        after=await read()
        before[0]["exercises"][0]["sets"][1].update(hr="148",dist=distance)
        before[0]["exercises"][0]["sets"][1].pop("hrSource",None)
        assert after==before, "only the exact last cardio round's heart rate and distance may change"

    if voice_cue and voice_cue.startswith("single-"):
        mode=voice_cue.removeprefix("single-")
        await seed(mode if selected or music_device or mode.startswith("cumulative") else "round")
        await page.goto(BASE+"/#train")
        await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
        await page.get_by_label("Speak workout cues",exact=True).set_checked(selected or music_device)
        await page.get_by_label("Ask how each completed exercise felt",exact=True).uncheck()
        await page.get_by_role("button",name="Start guided workout",exact=True).click()
        if selected:
            await asyncio.wait_for(cache_ready.wait(),timeout=10)
            await page.wait_for_timeout(200)
            assert cache_hit==["Feedback saved."]
            assert all(url.endswith("/api/guided-voice") for url in paid) and len(paid)<=1,paid
            paid.clear()
            await page.evaluate("()=>metricSpeech.length=0")
        if music_device:
            import io, wave
            wav=io.BytesIO()
            with wave.open(wav,"wb") as tone:
                tone.setparams((1,2,8000,0,"NONE","not compressed"))
                tone.writeframes(bytes(2*8000*30))
            await page.get_by_role("button",name="Workout music",exact=True).click()
            music=page.get_by_role("dialog",name="Workout music")
            await music.locator("#rwAudioFile").set_input_files({"name":"Distance fixture.wav","mimeType":"audio/wav","buffer":wav.getvalue()})
            await music.get_by_role("button",name="Play",exact=True).click()
            await expect(music.get_by_role("status")).to_have_text("Playing: Distance fixture.wav")
            await music.get_by_role("button",name="Done",exact=True).click()
            await page.evaluate("""()=>{
              const a=window.distancePlayer=distancePlayers.find(p=>p.src.startsWith('blob:'));
              a.currentTime=7; window.distancePlayState={src:a.src,events:[]};
              for(const event of ['pause','play','ended'])a.addEventListener(event,()=>distancePlayState.events.push(event));
            }""")
            await page.wait_for_function("()=>!distancePlayer.paused&&distancePlayer.currentTime>=7")
        before=await read()
        ids=lambda:page.evaluate("()=>fixtureCardioMic.filter(x=>x.type==='guidedListen').map(x=>x.id)")
        async def result(id,text):
            await page.evaluate("""([id,text])=>dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text}}))""",[id,text])
        async def wake():
            n=len(await ids())
            await page.evaluate("()=>dispatchEvent(new Event('rw-guided-wake'))")
            await page.wait_for_function("n=>fixtureCardioMic.filter(m=>m.type==='guidedListen').length===n",arg=n+1)
            return (await ids())[-1]
        first=await wake()
        request="Record cumulative distance point eight miles" if mode.startswith("cumulative") else "Record round distance point eight miles"
        if mode=="cumulative-backward":request="Record cumulative distance point one miles"
        if mode=="wrong-mode":request="Record cumulative distance point eight miles"
        if mode=="wrong-unit":request="Record round distance point eight kilometers"
        await result(first,request)
        if mode in ("cumulative-backward","wrong-mode","wrong-unit"):
            await expect(status).to_contain_text("Distance wasn’t saved")
            assert len(await ids())==1 and await read()==before and not errors and not paid
            await ctx.close()
            return
        meaning="as the running machine total for round 2" if mode.startswith("cumulative") else "for round 2"
        await expect(status).to_contain_text("Review 0.8 mi "+meaning)
        assert len(await ids())==1 and await read()==before
        await result(first,"confirm this cardio distance")
        assert await read()==before
        if mode in ("failure","selected-failure","peer-mute","false-success","music-muted"):
            await page.evaluate("""mode=>{
              const original=RWDB.compareAndPutActive;
              RWDB.compareAndPutActive=async(...args)=>{
                RWDB.compareAndPutActive=original;
                if(mode==='failure'||mode==='selected-failure')throw Error('fixture failed before commit');
                if(mode==='false-success')return true;
                const state=await RWDB.get('kv','state');
                if(mode==="music-muted")state.settings.deviceRoutineReadback=false;
                else state.settings.coachMicMuted=true;
                await RWDB.put('kv','state',state);
                return original(...args);
              };
            }""",mode)
        if mode=="changed":
            await page.evaluate("""async()=>{
              const w=await RWDB.get('kv','active'); w.exercises[0].sets[1].dist='0.9 mi';
              await RWDB.put('kv','active',w);
            }""")
            before[0]["exercises"][0]["sets"][1]["dist"]="0.9 mi"
        if mode=="replaced-review":
            await result(await wake(),"Record round distance point nine miles")
            await expect(status).to_contain_text("earlier distance review closed")
        second=await wake()
        await result(second,"yes" if mode=="bare" else "confirm this cardio distance")
        await result(second,"confirm this cardio distance")
        if mode in ("saved","selected","cumulative-saved","music-device","music-muted"):
            await expect(status).to_contain_text("Saved 0.8 mi "+meaning)
            before[0]["exercises"][0]["sets"][1]["dist"]="0.8 mi"
        elif mode=="false-success":
            await expect(status).to_contain_text("couldn’t verify whether the distance was saved")
        else:
            await expect(status).to_contain_text("Distance wasn’t saved")
        if mode=="selected":
            await page.wait_for_function("()=>distanceClips.includes('selected-distance-receipt')")
            assert await page.evaluate("()=>distanceClips")==["selected-distance-receipt"]
        elif mode=="selected-failure":
            assert await page.evaluate("()=>distanceClips")==[]
        assert await read()==before and len(await ids())==(3 if mode=="replaced-review" else 2) and not errors and not paid
        if mode=="music-device":
            await page.wait_for_function("()=>metricSpeech.includes('Distance saved.')",timeout=2500)
        if mode=="music-muted":
            # Outlast the bounded durable settings read, including its fallback.
            await page.wait_for_timeout(700)
        if music_device:
            assert await page.evaluate("()=>!distancePlayer.paused&&distancePlayer.src===distancePlayState.src&&distancePlayer.currentTime>=7&&!distancePlayState.events.length")
        expected=["Distance saved."] if mode=="music-device" else []
        assert await page.evaluate("()=>metricSpeech.filter(x=>x==='Distance saved.')")==expected
        if not music_device:
            assert await page.evaluate("()=>metricSpeech")==[]
        await ctx.close()
        return

    if voice_cue:
        await seed("cumulative")
        await page.goto(BASE+"/#train")
        await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
        await page.get_by_label("Speak workout cues",exact=True).check()
        await page.get_by_label("Ask how each completed exercise felt",exact=True).uncheck()
        await page.evaluate("()=>Object.assign(window.__rw.state.S.settings,{deviceVoiceFallback:true,deviceRoutineReadback:true})")
        await page.get_by_role("button",name="Start guided workout",exact=True).click()
        before=await read()
        ids=lambda:page.evaluate("()=>fixtureCardioMic.filter(x=>x.type==='guidedListen').map(x=>x.id)")
        async def result(id,text):
            await page.evaluate("""([id,text])=>dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text}}))""",[id,text])
        async def wake():
            n=len(await ids())
            await page.evaluate("()=>dispatchEvent(new Event('rw-guided-wake'))")
            opened=await ids()
            assert len(opened)==n+1,opened
            return opened[-1]
        first=await wake()
        await result(first,cumulative)
        await expect(status).to_contain_text("148 BPM and 0.6 mi")
        await page.wait_for_function("()=>metricSpeech.some(t=>t.includes('readings are ready for review'))",timeout=2500)
        assert len(await ids())==1 and await read()==before
        await page.evaluate("""fail=>{
          const original=RWDB.compareAndPutActive;window.cardioMetricWrites=0;
          RWDB.compareAndPutActive=async(...args)=>{
            window.cardioMetricWrites++;
            if(fail)throw Error('fixture failed before commit');
            return original(...args);
          };
        }""",voice_cue=="failure")
        second=await wake()
        await result(first,"confirm")
        await result("wrong-id","confirm")
        assert await read()==before
        await result(second,"confirm")
        await result(second,"confirm")
        if voice_cue=="failure":
            await expect(status).to_contain_text("couldn’t verify both readings")
            assert await read()==before
            assert not await page.evaluate("()=>metricSpeech.includes('Both cardio readings were saved.')")
        else:
            await expect(status).to_contain_text("Saved 148 BPM and 0.6 mi")
            await page.wait_for_function("()=>metricSpeech.includes('Both cardio readings were saved.')",timeout=2500)
            assert await page.evaluate("()=>metricSpeech.filter(t=>t==='Both cardio readings were saved.').length")==1
            await check_only_metrics(before,"0.6 mi")
        assert await page.evaluate(r"()=>metricSpeech.every(t=>!/148|0\.6|BPM|Spin bike.*148/i.test(t))")
        assert await page.evaluate("()=>cardioMetricWrites")==1
        assert len(await ids())==2 and not paid and not errors,(paid,errors)
        await ctx.close()
        return

    await seed("round")
    before=await read()
    await type_request(ask)
    await expect(reply).to_contain_text("Log heart rate and distance")
    await expect(reply).to_contain_text("Spin bike")
    await expect(reply).to_contain_text("148 BPM")
    await expect(reply).to_contain_text("0.3 mi")
    await expect(typed_confirm).to_have_count(1)
    assert await read()==before and not paid
    await typed_confirm.last.click()
    await page.wait_for_function("async()=> (await RWDB.get('kv','active')).exercises[0].sets[1].hr==='148'")
    await check_only_metrics(before,"0.3 mi")

    for mode,unusable in [
        ("round","Record heart rate 148 BPM and round distance 0.3"),
        ("round",cumulative),
        ("cumulative","Record heart rate 148 BPM and cumulative distance 0.1 miles"),
        ("cumulative","Record heart rate 148 BPM and cumulative distance 0.6 kilometers"),
        ("strength",ask),
        ("tied",ask),
    ]:
        await seed(mode)
        before=await read()
        await type_request(unusable)
        await expect(reply).to_contain_text("On-device answer")
        await expect(reply).to_contain_text(re.compile(r"Nothing (?:was )?(?:changed|saved|logged)",re.I))
        await expect(typed_confirm).to_have_count(0)
        assert await read()==before and not paid

    for mode in ("rollback","stale"):
        await seed("round")
        await type_request(ask)
        await expect(reply).to_contain_text("0.3 mi")
        if mode=="rollback":
            await page.evaluate("""()=>{
              const real=RWDB.compareAndPutActive;
              RWDB.compareAndPutActive=async()=>{RWDB.compareAndPutActive=real;throw Error('synthetic pre-commit failure');};
            }""")
        else:
            await page.evaluate("""async()=>{
              const active=await RWDB.get('kv','active');
              Object.assign(active.exercises[0].sets[2],{done:true,at:Date.now(),hr:'141',dist:'0.4 mi',min:'1.5'});
              await RWDB.put('kv','active',active);
            }""")
        before=await read()
        results=page.locator("#chat .msg.a")
        n=await results.count()
        await typed_confirm.last.click()
        await expect(results.nth(n)).to_contain_text(re.compile(r"(?:couldn’t (?:be saved|verify)|Nothing (?:was )?(?:changed|saved|logged)|workout changed|Check Plan)",re.I))
        assert await read()==before and not paid

    for mode, phrase, distance, meaning in [
        ("round",ask,"0.3 mi","for this round"),
        ("cumulative",cumulative,"0.6 mi","as the machine total"),
        ("handoff",ask,"0.3 mi","for this round"),
    ]:
        await seed(mode)
        await page.goto(BASE+"/#train")
        await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
        await page.get_by_label("Speak workout cues",exact=True).uncheck()
        await page.get_by_label("Ask how each completed exercise felt",exact=True).uncheck()
        await page.get_by_role("button",name="Start guided workout",exact=True).click()
        before=await read()
        await dictate(phrase)
        await expect(status).to_contain_text("148 BPM and "+distance+" "+meaning)
        await expect(status).to_contain_text("Confirm or cancel.")
        await expect(guide_confirm).to_have_count(1)
        assert await read()==before and not paid
        if mode=="cumulative":
            await dictate("confirm")
        elif mode=="handoff":
            await page.get_by_role("button",name="Talk to Coach",exact=True).first.click()
            panel=page.get_by_role("dialog")
            await expect(panel.locator("#liveCoachPending")).to_contain_text("148 BPM and 0.3 mi")
            tap=panel.get_by_role("button",name="Tap to speak",exact=True)
            await tap.click()
            await page.evaluate("""()=>{
              const id=fixtureCardioMic.findLast(m=>m.type==='guidedListen').id;
              dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text:'confirm'}}));
            }""")
            await expect(panel.locator("#liveCoachStatus")).to_contain_text("Saved 148 BPM and 0.3 mi")
            await expect(tap).to_be_enabled()
            assert not paid,"a local spoken confirmation must not send its exact values to a provider"
            await panel.get_by_role("button",name="Close",exact=True).click()
        else:
            await guide_confirm.click()
        await page.wait_for_function("async()=> (await RWDB.get('kv','active')).exercises[0].sets[1].hr==='148'")
        await check_only_metrics(before,distance)
        if mode=="cumulative":
            # The exact saved reading is not the distance covered without a
            # starting mark. This deliberate voice question stays local.
            finished=await read()
            await dictate("How far have I gone on this machine?")
            await expect(status).to_contain_text("last machine reading 0.6 mi")
            await expect(status).to_contain_text("distance covered is unknown without a starting reading")
            assert await read()==finished
    assert not paid and not errors,(paid,errors)
    await ctx.close()

async def spoken_numbered_side(browser,mode):
    ctx=await browser.new_context(service_workers="block",viewport={"width":390,"height":844})
    await ctx.add_init_script(UNFOLD)
    posts=[]
    async def route(r):
        if not r.request.url.startswith(BASE+"/"):return await r.abort()
        if r.request.url.endswith("/api/health"):
            return await r.fulfill(json={"ok":True,"ai":False,"passcode":False})
        if r.request.method!="GET":
            posts.append(r.request.url);return await r.abort()
        return await r.continue_()
    await ctx.route("**/*",route)
    await ctx.add_init_script("""window.RW_NATIVE={guidedCoach:true,platform:'ios'};
      window.sameMic=[];window.sameWords=[];
      window.ReactNativeWebView={postMessage:raw=>sameMic.push(JSON.parse(raw))};
      window.SpeechSynthesisUtterance=class{constructor(text){this.text=text}};
      Object.defineProperty(window,'speechSynthesis',{value:{getVoices(){return[{name:'Fixture local',lang:'en-US',localService:true}]},
        cancel(){},speak(u){sameWords.push(u.text);setTimeout(()=>u.onend?.(),0);}}});""")
    page=await ctx.new_page()
    page.set_default_timeout(6000)
    errors=[]
    page.on("pageerror",lambda e:errors.append(str(e)))
    await page.clock.install()
    await page.goto(BASE+"/#train")
    await expect(page.get_by_role("button",name="Blank workout",exact=True)).to_be_visible()
    await page.evaluate("""async()=>{const S=window.__rw.state.S,now=Date.now();
      S.voiceEngine='coral';S.voiceStyle='calm';
      Object.assign(S.settings,{aiConsent:false,guideSpoken:true,guideEffort:false,guideAutoStart:false,guideHeartRate:false,
        guidedWarmupOffer:false,coachMicMuted:false,deviceRoutineReadback:true,deviceVoiceFallback:true,sound:false});
      await RWDB.put('kv','state',S);
      const row=(id,side)=>({id,side,t:'n',done:false,r:'',w:'',u:'lb'});
      await RWDB.put('kv','active',{id:'spoken-side',name:'Workout',start:now-90000,swaps:[],restEnd:0,
        exercises:[{uid:'sides',exId:'half-kneeling-single-arm-cable-row',name:'Half-kneeling single-arm cable row',kind:'strength',
        sides:true,target:{sets:2,reps:'8',rest:30},sets:[row('left','L'),row('right','R'),row('left2','L'),row('right2','R')]}]});
    }""")
    await page.reload()
    await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
    status=page.locator("#guidedStatus")
    await page.locator("#guideSpoken").check()
    await page.locator("#guideEffort").uncheck()
    await page.locator("#guideConfirmationMic").check()
    await page.locator("#guideStart").click()
    await expect(status).to_be_visible()
    await page.clock.run_for(150)
    await page.evaluate("()=>{sameWords.length=0;sameMic.length=0;}")
    count=lambda:page.evaluate("()=>sameMic.filter(x=>x.type==='guidedListen').length")
    words=lambda:page.evaluate("()=>sameWords")
    read=lambda:page.evaluate("()=>RWDB.get('kv','active')")
    async def wake():
        n=await count()
        await page.evaluate("()=>dispatchEvent(new Event('rw-guided-wake'))")
        await page.wait_for_function("n=>sameMic.filter(x=>x.type==='guidedListen').length===n+1",arg=n,timeout=3000)
        return await page.evaluate("()=>sameMic.findLast(x=>x.type==='guidedListen').id")
    async def reply(id,text):
        await page.evaluate("""([id,text])=>dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text}}))""",[id,text])
    before=await read()
    wrong=await wake()
    await reply(wrong,"Log set one right, eight reps at thirty-five pounds")
    await expect(status).to_contain_text("don’t match the next unfinished left/right strength set")
    assert await read()==before
    first=await wake()
    await reply(first,"Log set one left, eight reps at thirty-five pounds")
    await expect(status).to_contain_text("Review Half-kneeling single-arm cable row, set 1 left: 8 reps at 35 lb")
    await page.wait_for_function("()=>sameWords.some(x=>x.startsWith('Set 1 left: 8 reps at 35 pounds'))")
    await page.clock.run_for(100)
    assert await count()==2 and await read()==before
    await reply(wrong,"Confirm this left set")
    await reply(first,"Confirm this left set")
    assert await read()==before
    if mode=="hidden":
        await page.evaluate("""()=>{const write=RWDB.compareAndPutActive;
          RWDB.compareAndPutActive=(expected,draft,opts)=>opts?.lease?new Promise(resolve=>{
            window.releaseSide=()=>resolve(write(expected,draft,opts));
          }):write(expected,draft,opts);
        }""")
    if mode=="handoff":
        await page.get_by_role("button",name="Talk to Coach",exact=True).first.click()
        panel=page.get_by_role("dialog")
        await expect(panel.locator("#liveCoachPending")).to_be_hidden()
        await panel.get_by_role("button",name="Close",exact=True).click()
    confirmation=await wake()
    await reply(confirmation,"Confirm this right set" if mode=="cross" else "Confirm this left set")
    if mode=="hidden":
        await page.wait_for_function("()=>!!window.releaseSide")
        await page.evaluate("""()=>{Object.defineProperty(document,'hidden',{value:true,configurable:true});
          document.dispatchEvent(new Event('visibilitychange'));releaseSide();}""")
    if mode=="saved":
        await expect(status).to_contain_text("Logged Half-kneeling single-arm cable row, set 1 left: 8 reps at 35 lb")
        left=await read()
        assert left["exercises"][0]["sets"][0]["done"] is True and left["restSource"]["set"]=="left"
        assert left["exercises"][0]["sets"][1:]==before["exercises"][0]["sets"][1:]
        remaining=await page.evaluate("()=>window.__rw.state.ACTIVE.restEnd-Date.now()")
        assert remaining>0
        await page.clock.fast_forward(remaining+300)
        await page.wait_for_function("async()=>!(await RWDB.get('kv','active')).restEnd")
        await page.clock.run_for(1500)
        await reply(await wake(),"Log set one right, nine reps at forty pounds")
        await expect(status).to_contain_text("set 1 right: 9 reps at 40 lb")
        await page.wait_for_function("()=>sameWords.some(x=>x.startsWith('Set 1 right: 9 reps at 40 pounds'))")
        await page.clock.run_for(100)
        confirm_right=await wake()
        await reply(confirm_right,"Confirm this right set")
        await expect(status).to_contain_text("Logged Half-kneeling single-arm cable row, set 1 right: 9 reps at 40 lb")
        after=await read()
        assert after["exercises"][0]["sets"][0]==left["exercises"][0]["sets"][0]
        assert after["exercises"][0]["sets"][1]["done"] is True and after["restSource"]["set"]=="right"
        assert after["exercises"][0]["sets"][2:]==before["exercises"][0]["sets"][2:]
        assert len([w for w in await words() if w=="Set logged."])==2 and await count()==5
    else:
        await page.wait_for_timeout(300)
        assert await read()==before and "Set logged." not in await words() and await count()==3
    assert not posts and not errors,(posts,errors)
    await ctx.close()
    print(f"PASS isolated spoken numbered side: {mode}")


async def spoken_saved_effort_read(browser):
    ctx=await browser.new_context(service_workers="block",viewport={"width":390,"height":844})
    await ctx.add_init_script(UNFOLD)
    unexpected=[]
    async def offline(route):
        req=route.request
        if not req.url.startswith(BASE+"/") or req.method!="GET":
            unexpected.append((req.method,req.url));return await route.abort()
        if req.url.endswith("/api/health"):return await route.fulfill(json={"ok":True,"ai":False})
        return await route.continue_()
    await ctx.route("**/*",offline)
    await ctx.add_init_script("""window.RW_NATIVE={guidedCoach:true,platform:'ios'};
      window.effortMic=[];window.effortWords=[];
      window.ReactNativeWebView={postMessage:raw=>effortMic.push(JSON.parse(raw))};
      window.SpeechSynthesisUtterance=class{constructor(text){this.text=text}};
      Object.defineProperty(window,'speechSynthesis',{value:{getVoices(){return[{name:'Fixture local',lang:'en-US',localService:true}]},
        cancel(){},speak(u){effortWords.push(u.text);setTimeout(()=>u.onend?.(),0);}}});""")
    page=await ctx.new_page()
    await page.clock.install()
    await page.goto(BASE+"/#train")
    await expect(page.get_by_role("button",name="Blank workout",exact=True)).to_be_visible()
    read=lambda:page.evaluate("()=>Promise.all([RWDB.get('kv','active'),RWDB.all('sessions')])")
    status=page.locator("#guidedStatus")
    async def seed(kind,phone):
        await page.evaluate("""async([kind,phone])=>{
          const S=window.__rw.state.S, now=Date.now();
          Object.assign(S.settings,{aiConsent:false,guideSpoken:true,guideEffort:false,guideAutoStart:false,
            guidedWarmupOffer:false,coachMicMuted:false,deviceRoutineReadback:phone,deviceVoiceFallback:phone,sound:false});
          await RWDB.put('kv','state',S);
          const feedback={effort:kind,note:'Raw confidential workout note'};
          const completed=(id,t,at,fb)=>({id,t,done:true,at,r:'8',w:'135',u:'lb',rir:0,feedback:fb});
          const bench={uid:'bench',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',
            target:{sets:1,reps:'12',rest:30},sets:[completed('record','n',now-15000,feedback)]};
          const curl={uid:'curl',exId:'dumbbell-curl',name:'Dumbbell curl',kind:'strength',target:{sets:1,reps:'20',rest:30},
            sets:[completed('warm','w',now-10000,{effort:'right'}),{id:'next',t:'n',done:false,r:'',w:'',u:'lb'}]};
          if(kind==='tie')curl.sets.unshift(completed('tie','n',now-15000,{effort:'right'}));
          const archived={...bench,sets:[completed('archived','n',now-100,{effort:'easy'})]};
          await RWDB.put('sessions','recent-archive',{id:'recent-archive',start:now-5000,end:now-100,exercises:[archived]});
          await RWDB.put('kv','active',{id:'current-effort-read',name:'Workout',start:now-90000,swaps:[],restEnd:0,exercises:[bench,curl]});
        }""",[kind,phone])
        await page.reload()
        await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
        await page.locator("#guideSpoken").check()
        await page.locator("#guideEffort").uncheck()
        await page.locator("#guideStart").click()
        await expect(status).to_be_visible()
        await page.clock.run_for(250)
        await page.evaluate("()=>{effortMic.length=0;effortWords.length=0;}")
    async def ask(text):
        before=await read()
        await page.evaluate("()=>dispatchEvent(new Event('rw-guided-wake'))")
        await page.wait_for_function("()=>effortMic.some(m=>m.type==='guidedListen')")
        await page.evaluate("""text=>{const id=effortMic.findLast(x=>x.type==='guidedListen').id;
          dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text}}));}""",text)
        await page.clock.run_for(300)
        assert await read()==before and not unexpected,unexpected
        await page.evaluate("()=>effortMic.length=0")
    for kind,phone,line in (
        ("hard",False,"Saved effort for Barbell bench press, set 1: Too hard."),
        ("easy",True,"Saved effort for Barbell bench press, set 1: Too easy."),
        ("right",True,"Saved effort for Barbell bench press, set 1: About right."),
        ("missing",True,"No hard, easy, or about-right rating is saved for Barbell bench press, set 1."),
        ("tie",True,"I couldn’t verify the last saved set in this workout."),
    ):
        await seed(kind,phone)
        await ask("How did my last set feel?")
        await expect(status).to_contain_text(line)
        spoken=await page.evaluate("()=>effortWords")
        assert ("Raw confidential" not in str(spoken) and "reserve" not in str(spoken) and "135" not in str(spoken))
        if phone and kind not in ("tie",):assert spoken==[line],spoken
        else:assert spoken==[],spoken
    for phrase in ("How did my next set feel?", "How did my current set feel?", "How did my last set feel in my last workout?",
                   "How did my last set feel and skip the rest timer?"):
        await ask(phrase)
        await expect(status).to_contain_text("Ask only how your last saved working set felt.")
        assert not await page.evaluate("()=>effortWords")
    await ctx.close()
    print("PASS exact saved effort readback uses latest working row across reload, private/quiet and no writes")

async def spoken_amrap(browser,mode):
    ctx=await browser.new_context(service_workers="block",viewport={"width":390,"height":844})
    await ctx.add_init_script(UNFOLD)
    posts=[]
    async def route(r):
        if not r.request.url.startswith(BASE+"/"):return await r.abort()
        if r.request.url.endswith("/api/health"):
            return await r.fulfill(json={"ok":True,"ai":mode=="online","provider":"openai","passcode":False})
        if r.request.method!="GET":
            posts.append((r.request.url,r.request.post_data_json));return await r.abort()
        return await r.continue_()
    await ctx.route("**/*",route)
    await ctx.add_init_script("""window.RW_NATIVE={guidedCoach:true,platform:'ios'};
      window.sameMic=[];window.sameWords=[];
      window.ReactNativeWebView={postMessage:raw=>sameMic.push(JSON.parse(raw))};
      window.SpeechSynthesisUtterance=class{constructor(text){this.text=text}};
      Object.defineProperty(window,'speechSynthesis',{value:{getVoices(){return[{name:'Fixture local',lang:'en-US',localService:true}]},
        cancel(){},speak(u){sameWords.push(u.text);setTimeout(()=>u.onend?.(),0);}}});""")
    page=await ctx.new_page()
    page.set_default_timeout(6000)
    errors=[]
    page.on("pageerror",lambda e:errors.append(str(e)))
    await page.clock.install()
    await page.goto(BASE+"/#train")
    await expect(page.get_by_role("button",name="Blank workout",exact=True)).to_be_visible()
    await page.evaluate("""async ([duplicated,online])=>{const S=window.__rw.state.S,now=Date.now();
      S.voiceEngine='coral';S.voiceStyle='calm';
      Object.assign(S.settings,{aiConsent:online,aiConsentProvider:"openai",guideSpoken:true,guideEffort:false,guideAutoStart:false,guideHeartRate:false,
        guidedWarmupOffer:false,coachMicMuted:false,deviceRoutineReadback:true,deviceVoiceFallback:true,sound:false});
      await RWDB.put('kv','state',S);
      const old={id:'prior',t:'n',done:true,at:now-30000,r:'8',w:'135',u:'lb'};
      const row=(id,t)=>({id,t,done:false,r:'',w:'',u:'lb'});
      await RWDB.put('kv','active',{id:'spoken-amrap',name:'Workout',start:now-90000,swaps:[],restEnd:0,
        exercises:[{uid:'bench',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',
        target:{sets:online?2:3,reps:'8',rest:30},sets:[old,row('amrap','a'),...(online?[]:[row('next',duplicated?'a':'n')])]}]});
    }""",[mode=="duplicate",mode=="online"])
    await page.reload()
    await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
    status=page.locator("#guidedStatus")
    await page.locator("#guideSpoken").check()
    await page.locator("#guideEffort").set_checked(mode=="online")
    await page.locator("#guideEachSetFeedback").set_checked(mode=="online")
    await page.locator("#guideConfirmationMic").check()
    await page.locator("#guideStart").click()
    await expect(status).to_be_visible()
    await page.clock.run_for(250)
    assert all(mode=="online" and u.endswith("/api/guided-voice") and
               x.get("text","").startswith("Next up, Barbell bench press") for u,x in posts),posts
    # The app's existing general start cue is blocked; the action below
    # must not attempt any paid call even when cloud and effort are enabled.
    posts.clear()
    await page.evaluate("()=>{sameWords.length=0;sameMic.length=0;}")
    count=lambda:page.evaluate("()=>sameMic.filter(x=>x.type==='guidedListen').length")
    words=lambda:page.evaluate("()=>sameWords")
    read=lambda:page.evaluate("()=>RWDB.get('kv','active')")
    async def wake():
        n=await count()
        await page.evaluate("()=>dispatchEvent(new Event('rw-guided-wake'))")
        await page.wait_for_function("n=>sameMic.filter(x=>x.type==='guidedListen').length===n+1",arg=n,timeout=3000)
        return await page.evaluate("()=>sameMic.findLast(x=>x.type==='guidedListen').id")
    async def reply(id,text):
        await page.evaluate("""([id,text])=>dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text}}))""",[id,text])
    before=await read()
    old=await wake()
    await reply(old,"AMRAP set 3 done: 12 reps at 135 pounds")
    await expect(status).to_contain_text("not the next unfinished AMRAP strength set")
    assert await read()==before
    captured=await wake()
    await reply(captured,"AMRAP set done: twelve reps at one hundred and thirty-five pounds" if mode in ("saved","online","duplicate")
                else "AMRAP set two done: twelve reps at one hundred and thirty-five pounds")
    if mode=="duplicate":
        await expect(status).to_contain_text("not the next unfinished AMRAP strength set")
        assert await count()==2 and not await words() and await read()==before and not posts and not errors
        await ctx.close()
        print("PASS exact spoken AMRAP: duplicate")
        return
    await expect(status).to_contain_text("Review Barbell bench press, AMRAP set 2: 12 reps at 135 pounds")
    await page.clock.run_for(200)
    assert any(x.startswith("AMRAP set 2: 12 reps at 135 pounds") for x in await words())
    assert await read()==before and await count()==2
    await reply(old,"Confirm this AMRAP set")
    await reply(captured,"Confirm this AMRAP set")
    assert await read()==before
    if mode=="hidden":
        await page.evaluate("""()=>{const write=RWDB.compareAndPutActive;
          RWDB.compareAndPutActive=(expected,draft,opts)=>opts?.lease?new Promise(resolve=>{
            window.releaseAmrap=()=>resolve(write(expected,draft,opts));
          }):write(expected,draft,opts);
        }""")
    confirm=await wake()
    await reply(confirm,"confirm" if mode=="bare" else "Confirm this AMRAP set")
    if mode=="hidden":
        await page.wait_for_function("()=>!!window.releaseAmrap")
        await page.evaluate("""()=>{Object.defineProperty(document,'hidden',{value:true,configurable:true});
          document.dispatchEvent(new Event('visibilitychange'));releaseAmrap();}""")
    if mode in ("saved","online"):
        await expect(status).to_contain_text("Logged Barbell bench press, AMRAP set 2: 12 reps at 135 pounds")
        after=await read()
        assert after["exercises"][0]["sets"][:1]==before["exercises"][0]["sets"][:1]
        assert after["exercises"][0]["sets"][2:]==before["exercises"][0]["sets"][2:]
        row=after["exercises"][0]["sets"][1]
        assert (row["t"],row["r"],row["w"],row["done"])==("a","12","135",True)
        assert after["restSource"]["set"]=="amrap" and after["restEnd"]-row["at"]==30000
        assert len([w for w in await words() if w=="Set logged."])==1
        await reply(confirm,"Confirm this AMRAP set")
        assert await read()==after
        await page.reload()
        assert await read()==after
    else:
        await page.clock.run_for(400)
        assert await read()==before and "Set logged." not in await words()
        assert await count()==3
    assert not posts and not errors,(posts,errors)
    await ctx.close()
    print(f"PASS exact spoken AMRAP: {mode}")


async def spoken_next_lift_identity(browser,mode):
    ctx=await browser.new_context(service_workers="block",viewport={"width":390,"height":844})
    await ctx.add_init_script(UNFOLD)
    posts=[]
    async def route(r):
        if not r.request.url.startswith(BASE+"/"):return await r.abort()
        if r.request.url.endswith("/api/health"):
            return await r.fulfill(json={"ok":True,"ai":mode=="online","provider":"openai","passcode":False})
        if r.request.method!="GET":
            posts.append((r.request.url,r.request.post_data_json));return await r.abort()
        return await r.continue_()
    await ctx.route("**/*",route)
    await ctx.add_init_script("""window.RW_NATIVE={guidedCoach:true,platform:'ios'};
      window.sameMic=[];window.sameWords=[];
      window.ReactNativeWebView={postMessage:raw=>sameMic.push(JSON.parse(raw))};
      window.SpeechSynthesisUtterance=class{constructor(text){this.text=text}};
      Object.defineProperty(window,'speechSynthesis',{value:{getVoices(){return[{name:'Fixture local',lang:'en-US',localService:true}]},
        cancel(){},speak(u){sameWords.push(u.text);setTimeout(()=>u.onend?.(),0);}}});""")
    tempo_case=mode.startswith("tempo-")
    page=await ctx.new_page()
    page.set_default_timeout(6000)
    errors=[]
    page.on("pageerror",lambda e:errors.append(str(e)))
    await page.clock.install()
    await page.goto(BASE+"/#train")
    await expect(page.get_by_role("button",name="Blank workout",exact=True)).to_be_visible()
    await page.evaluate("""async mode=>{const S=window.__rw.state.S,now=Date.now();
      Object.assign(S.settings,{aiConsent:false,guideSpoken:true,guideEffort:false,guideAutoStart:false,guideHeartRate:false,
        guidedWarmupOffer:false,coachMicMuted:false,deviceRoutineReadback:mode!=='optout',deviceVoiceFallback:mode!=='optout',sound:false});
      if(mode==='custom')S.customEx=[...(S.customEx||[]),{id:'c-private',n:'Private fixture lift',custom:true,eq:'barbell'}];
      await RWDB.put('kv','state',S);
      const realSide=['sided','left','rest','malformed','duplicate','optout'].includes(mode)||mode.startsWith('tempo-');
      const row=(id,t,side)=>({id,t,...(side?{side}:{}),done:false,r:'',w:'',u:'lb'});
      const previous={...row('left','n',realSide?'L':null),
        ...(mode==='left'?{}:{done:true,at:now-15000,w:'135',r:'8'})};
      const pending=realSide?row(mode==='duplicate'?'left':'right','n',mode==='malformed'?'L':'R'):row('amrap','a');
      const lift={uid:'lift',exId:realSide?'half-kneeling-single-arm-cable-row':'barbell-bench-press',
        name:realSide?'Half-kneeling single-arm cable row':'Barbell bench press',kind:'strength',
        sides:realSide,target:{sets:2,reps:'8',rest:30},sets:[previous,pending]};
      if(mode==='custom'){lift.exId='c-private';lift.name='Private fixture lift';}
      if(mode==='warmup'||mode==='custom')lift.target.tempo='3-1-1-0';
      if(mode==='warmup'||mode==='warmup-skipped')lift.sets.splice(1,0,{...row('warm-up','w'),
        ...(mode==='warmup-skipped'?{done:true,excludeFromWorkout:true}:{})});
      const workout={id:'next-lift-identity',name:'Workout',start:now-90000,swaps:[],restEnd:0,exercises:[lift]};
      if(mode==='rest'){workout.restEnd=now+25000;workout.restFor=lift.name;
        workout.restSource={exercise:'lift',set:'left',at:previous.at};}
      if(mode.startsWith('tempo-')){
        if(mode!=='tempo-absent')lift.target.tempo=mode==='tempo-invalid'?'not a tempo':'2-0-X-1';
        const prior={uid:'prior',exId:'barbell-squat',name:'Barbell squat',kind:'strength',target:{sets:1,reps:'8',tempo:'4-0-1-0'},sets:[{id:'prior-done',t:'n',done:true,at:now-10000,r:'8',w:'165',u:'lb'}]};
        workout.exercises.unshift(prior);
        workout.restFor=prior.name;workout.restEnd=now+(mode==='tempo-near-rest'?8500:25000);
        workout.restSource={exercise:'prior',set:'prior-done',at:prior.sets[0].at};
      }
      if(mode==='timer')workout.outdoorRun={id:'other-gps',exercise:'other',set:'unrelated',unit:'mi'};
      await RWDB.put('kv','active',workout);
    }""",mode)
    await page.reload()
    await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
    status=page.locator("#guidedStatus")
    await page.locator("#guideSpoken").check()
    await page.locator("#guideEffort").uncheck()
    await page.locator("#guideConfirmationMic").check()
    await page.locator("#guideStart").click()
    await expect(status).to_be_visible()
    await page.clock.run_for(250)
    await page.evaluate("()=>{sameWords.length=0;sameMic.length=0;}")
    count=lambda:page.evaluate("()=>sameMic.filter(x=>x.type==='guidedListen').length")
    words=lambda:page.evaluate("()=>sameWords")
    read=lambda:page.evaluate("()=>RWDB.get('kv','active')")
    async def wake():
        n=await count()
        await page.evaluate("()=>dispatchEvent(new Event('rw-guided-wake'))")
        await page.wait_for_function("n=>sameMic.filter(x=>x.type==='guidedListen').length===n+1",arg=n,timeout=3000)
        return await page.evaluate("()=>sameMic.findLast(x=>x.type==='guidedListen').id")
    async def reply(id,text):
        await page.evaluate("""([id,text])=>dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text}}))""",[id,text])
    before=await read()
    await reply(await wake(),"What’s my next set?")
    if tempo_case:
        await expect(status).to_contain_text("After your current rest, the next lifting set is Half-kneeling single-arm cable row, set 1 right.")
        await expect(status).not_to_contain_text("4-0-1-0")
        if mode in ("tempo-valid","tempo-near-rest"):
            await expect(status).to_contain_text("Planned tempo: 2-0-X-1.")
        else:
            await expect(status).not_to_contain_text("Planned tempo")
        await page.clock.run_for(200)
        if mode=="tempo-near-rest":
            assert await words()==[]
        else:
            assert len(await words())==1
            assert ("Planned tempo: 2, 0, X, 1." in (await words())[0])==(mode=="tempo-valid")
            assert "4, 0, 1, 0" not in (await words())[0]
    elif mode in ("sided","left","rest","optout","amrap","custom","warmup","warmup-skipped"):
        label="Barbell bench press, AMRAP set 2" if mode=="amrap" else ("Half-kneeling single-arm cable row, set 1 "+("left" if mode=="left" else "right"))
        if mode in ("custom","warmup","warmup-skipped"):
            label={"custom":"Private fixture lift, AMRAP set 2","warmup":"Barbell bench press, warm-up set",
                   "warmup-skipped":"Barbell bench press, AMRAP set 2"}[mode]
        await expect(status).to_contain_text(label)
        if mode=="rest":
            await expect(status).to_contain_text("After your current rest")
        if mode=="warmup":
            await expect(status).not_to_contain_text("Planned tempo")
        if mode=="custom":
            await expect(status).to_contain_text("Planned tempo: 3-1-1-0.")
        await page.clock.run_for(200)
        if mode in ("optout","custom"):
            assert await words()==[]
        else:
            assert len(await words())==1 and label in (await words())[0]
    else:
        await expect(status).to_contain_text("Cardio is active" if mode=="timer" else "couldn’t verify the next planned set")
        assert await words()==[]
    assert await read()==before and await count()==1 and not posts and not errors,(posts,errors)
    await ctx.close()
    print(f"PASS exact next-lift identity: {mode}")


async def spoken_last_set_receipt(browser,mode):
    ctx=await browser.new_context(service_workers="block",viewport={"width":390,"height":844})
    await ctx.add_init_script(UNFOLD)
    posts=[]
    async def route(r):
        if not r.request.url.startswith(BASE+"/"):return await r.abort()
        if r.request.url.endswith("/api/health"):
            return await r.fulfill(json={"ok":True,"ai":mode=="online","provider":"openai","passcode":False})
        if r.request.method!="GET":
            posts.append((r.request.url,r.request.post_data_json));return await r.abort()
        return await r.continue_()
    await ctx.route("**/*",route)
    await ctx.add_init_script("""window.RW_NATIVE={guidedCoach:true,platform:'ios'};
      window.sameMic=[];window.sameWords=[];
      window.ReactNativeWebView={postMessage:raw=>sameMic.push(JSON.parse(raw))};
      window.SpeechSynthesisUtterance=class{constructor(text){this.text=text}};
      Object.defineProperty(window,'speechSynthesis',{value:{getVoices(){return[{name:'Fixture local',lang:'en-US',localService:true}]},
        cancel(){},speak(u){sameWords.push(u.text);setTimeout(()=>u.onend?.(),0);}}});""")
    page=await ctx.new_page()
    page.set_default_timeout(6000)
    errors=[]
    page.on("pageerror",lambda e:errors.append(str(e)))
    await page.clock.install()
    await page.goto(BASE+"/#train")
    await expect(page.get_by_role("button",name="Blank workout",exact=True)).to_be_visible()
    await page.evaluate("""async mode=>{const S=window.__rw.state.S,now=Date.now();
      Object.assign(S.settings,{aiConsent:false,guideSpoken:true,guideEffort:false,guideAutoStart:false,guideHeartRate:false,
        guidedWarmupOffer:false,coachMicMuted:false,deviceRoutineReadback:mode!=='optout',deviceVoiceFallback:mode!=='optout',sound:false});
      if(mode==='custom')S.customEx=[...(S.customEx||[]),{id:'c-private',n:'Private fixture lift',custom:true,eq:'barbell'}];
      await RWDB.put('kv','state',S);
      const realSide=mode==='sided';
      const row=(id,t,side)=>({id,t,...(side?{side}:{}),done:false,r:'',w:'',u:'lb'});
      const previous={...row('left','n',realSide?'L':null),
        ...(mode==='empty'?{}:{done:true,at:now-15000,w:'135',r:'8'})};
      const pending=realSide?row(mode==='duplicate'?'left':'right','n',mode==='malformed'?'L':'R'):row('amrap','a');
      const lift={uid:'lift',exId:realSide?'half-kneeling-single-arm-cable-row':'barbell-bench-press',
        name:realSide?'Half-kneeling single-arm cable row':'Barbell bench press',kind:'strength',
        sides:realSide,target:{sets:2,reps:'8',rest:30},sets:[previous,pending]};
      if(mode==='sided'||mode==='tied')Object.assign(pending,{done:true,at:mode==='tied'?previous.at:now-10000,w:'35',r:'10'});
      if(mode==='feedback')previous.feedback={effort:'hard',note:'NEVER SAY THIS PRIVATE FIXTURE NOTE'};
      if(mode==='custom'){lift.exId='c-private';lift.name='Private fixture lift';}
      if(mode==='warmup'||mode==='warmup-skipped')lift.sets.splice(1,0,{...row('warm-up','w'),
        ...(mode==='warmup-skipped'?{done:true,excludeFromWorkout:true}:{})});
      const workout={id:'next-lift-identity',name:'Workout',start:now-90000,swaps:[],restEnd:0,exercises:[lift]};
      if(mode==='rest'){workout.restEnd=now+25000;workout.restFor=lift.name;
        workout.restSource={exercise:'lift',set:'left',at:previous.at};}
      if(mode==='timer')workout.outdoorRun={id:'other-gps',exercise:'other',set:'unrelated',unit:'mi'};
      await RWDB.put('kv','active',workout);
    }""",mode)
    await page.reload()
    await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
    status=page.locator("#guidedStatus")
    await page.locator("#guideSpoken").check()
    await page.locator("#guideEffort").uncheck()
    await page.locator("#guideConfirmationMic").check()
    await page.locator("#guideStart").click()
    await expect(status).to_be_visible()
    await page.clock.run_for(250)
    await page.evaluate("()=>{sameWords.length=0;sameMic.length=0;}")
    count=lambda:page.evaluate("()=>sameMic.filter(x=>x.type==='guidedListen').length")
    words=lambda:page.evaluate("()=>sameWords")
    read=lambda:page.evaluate("()=>RWDB.get('kv','active')")
    async def wake():
        n=await count()
        await page.evaluate("()=>dispatchEvent(new Event('rw-guided-wake'))")
        await page.wait_for_function("n=>sameMic.filter(x=>x.type==='guidedListen').length===n+1",arg=n,timeout=3000)
        return await page.evaluate("()=>sameMic.findLast(x=>x.type==='guidedListen').id")
    async def reply(id,text):
        await page.evaluate("""([id,text])=>dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text}}))""",[id,text])

    before=await read()
    if mode=="reload-capture":
        stale=await wake()
        await expect(status).to_contain_text("Listening for one command")
        await page.reload()
        await page.get_by_role("button",name="Resume Guided Coach",exact=True).click()
        assert await count()==0 and await read()==before
        await page.clock.run_for(250)
        await page.evaluate("()=>sameWords.length=0")
        fresh=await wake()
        await reply(stale,"Mute my mic")
        await expect(status).to_contain_text("Listening for one command",timeout=1500)
        assert fresh!=stale and len(fresh)<=100 and await read()==before
        assert not await page.evaluate("()=>window.__rw.state.S.settings.coachMicMuted")
        await reply(fresh,"Did you save my weight and reps for my last set?")
        await expect(status).to_contain_text("Barbell bench press, set 1, 8 reps, 135 pounds")
        assert await count()==1 and await read()==before and not posts and not errors,(posts,errors)
        await ctx.close()
        print("PASS Guided ignores a previous-document transcript and answers only the fresh capture")
        return
    if mode=="changed":
        await page.evaluate("""async()=>{const saved=await RWDB.get('kv','active');saved.exercises[0].sets[0].w='145';
          await RWDB.put('kv','active',saved);}""")
        before=await read()
    phrase = ("Did you save my last set feedback?" if mode in ("feedback","missing") else
              "Did you save my weight and reps for my last set?" if mode in ("set","empty","changed") else
              "Did you log my last set?")
    await reply(await wake(),phrase)
    expected={"set":"Barbell bench press, set 1, 8 reps, 135 pounds","feedback":"Feedback was saved for Barbell bench press, set 1",
              "missing":"No feedback is saved for Barbell bench press, set 1","sided":"Half-kneeling single-arm cable row, set 1 right, 10 reps, 35 pounds",
              "empty":"No set has been saved in this workout yet","tied":"couldn’t verify the last saved set",
              "custom":"Private fixture lift, set 1, 8 reps, 135 pounds","optout":"Barbell bench press, set 1, 8 reps, 135 pounds",
              "changed":"couldn’t verify the last saved set"}[mode]
    await expect(status).to_contain_text(expected)
    await page.clock.run_for(200)
    if mode in ("tied","custom","optout","changed"):
        assert await words()==[]
    else:
        assert len(await words())==1 and expected in (await words())[0]
    assert "PRIVATE FIXTURE" not in await status.inner_text() and not any("PRIVATE FIXTURE" in w for w in await words())
    assert await read()==before and await count()==1 and not posts and not errors,(posts,errors)
    await ctx.close()
    print(f"PASS exact spoken last-set receipt: {mode}")


async def guided_remaining_counts_voice(browser,mode):
    ctx=await browser.new_context(service_workers="block",viewport={"width":390,"height":844})
    await ctx.add_init_script(UNFOLD)
    unexpected=[]
    async def offline(route):
        if not route.request.url.startswith(BASE+"/") or route.request.method!="GET":
            unexpected.append((route.request.method,route.request.url))
            return await route.abort()
        if route.request.url.endswith("/api/health"):
            return await route.fulfill(json={"ok":True,"ai":False,"passcode":False})
        return await route.continue_()
    await ctx.route("**/*",offline)
    await ctx.add_init_script("""window.RW_NATIVE={guidedCoach:true,platform:'ios'};
      window.remainingMic=[];window.remainingWords=[];window.remainingCancels=0;
      window.ReactNativeWebView={postMessage:raw=>remainingMic.push(JSON.parse(raw))};
      window.SpeechSynthesisUtterance=class{constructor(text){this.text=text}};
      Object.defineProperty(window,'speechSynthesis',{value:{getVoices(){return window.withoutRemainingVoice?[]:
        [{name:'Fixture local',lang:'en-US',localService:true}]},
        cancel(){remainingCancels++;},speak(u){remainingWords.push(u.text);
          if(!window.holdRemainingVoice)setTimeout(()=>u.onend?.(),0);}}});""")
    page=await ctx.new_page()
    page.set_default_timeout(6000)
    errors=[]
    page.on("pageerror",lambda error:errors.append(str(error)))
    await page.clock.install()
    await page.goto(BASE+"/#train")
    await expect(page.get_by_role("button",name="Blank workout",exact=True)).to_be_visible()
    await page.evaluate("""async mode=>{
      const {S}=window.__rw.state,now=Date.now();
      Object.assign(S.settings,{aiConsent:false,guideSpoken:true,guideEffort:false,guideAutoStart:false,
        guideHeartRate:false,guidedWarmupOffer:false,coachMicMuted:false,deviceRoutineReadback:mode!=='optout',
        deviceVoiceFallback:mode!=='optout',sound:false});
      const row=(id,t='n',done=false)=>({id,t,done,r:'',w:'',u:'lb',...(done?{at:now-10000}:{})});
      S.customEx=[...(S.customEx||[]),{id:'c-private-remaining',n:'Private fixture lift',custom:true,eq:'barbell'}];
      await RWDB.put('kv','state',S);
      const workout={id:'exact-remaining',name:'Private fixture workout',start:now-60000,
        swaps:[],restEnd:0,exercises:[
          {uid:'lift',exId:'c-private-remaining',kind:'strength',name:'Private fixture lift',
            target:{sets:3,reps:'8',rest:30},sets:[row('warm','w'),row('one','n',true),row('two')]},
          {uid:'bike',exId:'spin-bike-intervals',kind:'cardio',name:'Spin bike',
            target:{sets:2,reps:'30 s hard',rest:60},sets:[row('b1'),row(mode==='duplicate'?'b1':'b2')]},
          {uid:'skipped',exId:'dumbbell-curl',kind:'strength',name:'Dumbbell curl',skipped:true,sets:[row('skip')]}
        ]};
      if(mode==='rest'||mode==='short-rest'||mode==='paused-rest'){
        workout.restEnd=mode==='paused-rest'?0:now+(mode==='rest'?25000:6300);
        if(mode==='paused-rest')workout.restPausedMs=25000;
        workout.restFor='Private fixture lift';
        workout.restSource={exercise:'lift',set:'one',at:now-10000};
      }
      if(['active-interval','near-interval','paused-interval','legacy-clock','changed-interval','interval-cutoff'].includes(mode)){
        const paused=mode==='paused-interval';
        workout.interval={exercise:'bike',exId:'spin-bike-intervals',
          ...(mode==='legacy-clock'?{}:{clockId:'remaining-active-clock'}),
          index:0,phase:'work',work:30,recovery:60,
          end:paused?0:now+(mode==='near-interval'?6800:25000),sets:['b1','b2'],...(paused?{pausedMs:25000}:{})};
      }
      await RWDB.put('kv','active',workout);
    }""",mode)
    await page.reload()
    if mode=="no-voice":
        await page.evaluate("()=>window.withoutRemainingVoice=true")
    await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
    await page.locator("#guideSpoken").check()
    await page.locator("#guideEffort").uncheck()
    await page.locator("#guideConfirmationMic").uncheck()
    await page.locator("#guideStart").click()
    status=page.locator("#guidedStatus")
    await expect(status).to_be_visible()
    await page.clock.run_for(250)
    count=lambda:page.evaluate("()=>remainingMic.filter(x=>x.type==='guidedListen').length")
    words=lambda:page.evaluate("()=>remainingWords")
    read=lambda:page.evaluate("()=>RWDB.get('kv','active')")
    async def reply(text, *, button=False):
        expected=await count()+1
        if button:
            await page.get_by_role("button",name="Voice check-in",exact=True).click()
        else:
            await page.evaluate("()=>dispatchEvent(new Event('rw-guided-wake'))")
        await page.wait_for_function("n=>remainingMic.filter(x=>x.type==='guidedListen').length===n",arg=expected)
        await page.evaluate("""text=>{const handle=remainingMic.findLast(x=>x.type==='guidedListen');
          dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id:handle.id,text}}));}""",text)
    confirm=page.locator('[data-act="guideConfirm"]')
    if mode=="pending":
        await reply("I’m done with my workout")
        await expect(confirm).to_be_visible()
        await page.clock.run_for(250)
    await page.evaluate("()=>{remainingWords.length=0;remainingMic.length=0;}")
    peer=None
    if mode=="peer-off-after":
        peer=await ctx.new_page()
        await peer.goto(BASE+"/#settings/all")
        await peer.wait_for_function("()=>!!window.__rw?.state.S")
        await page.bring_to_front()
        assert await page.evaluate("()=>!document.hidden")
    if mode in ("interval-cutoff","peer-off-after"):
        await page.evaluate("()=>window.holdRemainingVoice=true")
    before=await read()
    if mode in ("peer-off","changed","hidden","changed-interval"):
        await page.evaluate("""()=>{const read=RWDB.readPhaseGuideOwner;
          RWDB.readPhaseGuideOwner=async(...args)=>{
            RWDB.readPhaseGuideOwner=read;
            const snapshot=await read(...args);
            return await new Promise(resolve=>window.releaseRemainingOwner=()=>resolve(snapshot));
          };}""")
    await reply("What’s left in my workout?",button=mode=="unarmed")
    if mode in ("peer-off","changed","hidden","changed-interval"):
        await page.wait_for_function("()=>typeof releaseRemainingOwner==='function'")
        if mode=="peer-off":
            peer=await ctx.new_page()
            await peer.goto(BASE+"/#settings/all")
            await peer.evaluate("""async()=>{const s=await RWDB.get('kv','state');
              s.settings.deviceRoutineReadback=false; await RWDB.put('kv','state',s);}""")
        elif mode in ("changed","changed-interval"):
            await page.evaluate("""async mode=>{const w=await RWDB.get('kv','active');
              if(mode==='changed-interval')w.interval.end-=1000;else w.exercises[1].sets[1].done=true;
              await RWDB.put('kv','active',w);}""",mode)
            before=await read()
        else:
            await page.evaluate("""()=>{Object.defineProperty(document,'hidden',{configurable:true,value:true});
              document.dispatchEvent(new Event('visibilitychange'));}""")
        await page.evaluate("()=>releaseRemainingOwner()")
    expected="Not marked complete: 1 working set and 2 cardio rounds."
    if mode=="hidden":
        await expect(status).to_contain_text("Mic off")
    elif mode in ("changed","changed-interval"):
        await expect(status).to_contain_text("workout changed before I could verify what’s left")
    else:
        await expect(status).to_contain_text(expected)
        await expect(status).to_contain_text("Private fixture lift")
    await page.clock.run_for(250)
    if mode in ("saved","rest","paused-rest","active-interval","paused-interval","interval-cutoff","peer-off-after"):
        # Status renders before the durable voice-policy reread finishes.
        # Wait for the expected cue, then still require exactly one utterance.
        await page.wait_for_function("()=>remainingWords.length>0")
        spoken=await words()
        assert spoken==[expected],(mode,spoken)
    else:
        assert await words()==[],(mode,await words())
    assert await read()==before and await count()==1 and not unexpected and not errors,(mode,unexpected,errors)
    if mode in ("interval-cutoff","peer-off-after"):
        cancels=await page.evaluate("()=>remainingCancels")
        if mode=="interval-cutoff":
            await page.clock.run_for(14000)
            assert await page.evaluate("()=>window.__rw.state.ACTIVE.interval.end>Date.now()")
        else:
            await peer.evaluate("""async()=>{const s=await RWDB.get('kv','state');
              s.settings.deviceRoutineReadback=false; await RWDB.put('kv','state',s);}""")
            assert await page.evaluate("()=>!document.hidden")
        await page.wait_for_function("n=>remainingCancels===n+1",arg=cancels)
        assert await words()==[expected] and await read()==before and await count()==1
    if mode=="pending":
        await expect(confirm).to_be_visible()
        await reply("yes")
        await expect(status).to_contain_text("That was just a readback")
        await expect(confirm).to_be_visible()
        assert await read()==before
    await ctx.close()
    print(f"PASS exact Guided remaining-work voice: {mode}")


async def wake_ordinary_set_receipt(browser,mode):
    ctx=await browser.new_context(service_workers="block",viewport={"width":390,"height":844})
    await ctx.add_init_script(UNFOLD)
    posts=[]
    cached=mode.startswith("cached-wake-")
    lookups=[]
    health_online=False
    release_cache=asyncio.Event()
    async def route(r):
        if not r.request.url.startswith(BASE+"/"):return await r.abort()
        if r.request.url.endswith("/api/health"):
            return await r.fulfill(json={"ok":True,"ai":mode=="online" or health_online,"provider":"openai","passcode":False})
        if r.request.method!="GET":
            body=r.request.post_data_json
            if cached and r.request.url.endswith("/api/guided-voice") and body.get("cacheOnly") is True:
                lookups.append(body)
                if mode in ("cached-wake-stale","cached-wake-revoke-during","cached-wake-delayed"):
                    await release_cache.wait()
                if mode=="cached-wake-miss":return await r.fulfill(status=404)
                return await r.fulfill(body=b"synthetic-selected-coral-receipt",content_type="audio/mpeg")
            posts.append((r.request.url,body));return await r.abort()
        if mode.endswith("-older-guided-mute-queued") and r.request.url.split("?",1)[0].endswith("/guided-session.js"):
            response=await r.fetch()
            # Model the old Guided call shape while leaving the actual capture path intact.
            source=await response.text()
            old=source.replace("exactTalkFeedbackLease:valid,requireRestFeedbackShortcutPolicy:true,","exactTalkFeedbackLease:valid,",1)
            assert source!=old
            return await r.fulfill(response=response,body=old)
        return await r.continue_()
    await ctx.route("**/*",route)
    await ctx.add_init_script(("window.fixtureCachedWake="+("true" if cached else "false")+";")+"""window.RW_NATIVE={guidedCoach:true,platform:'ios',coachWake:true};
      window.sameMic=[];window.sameWords=[];window.wakeReceiptPlayback=[];window.fixtureReceiptRtc=0;window.cachedReceiptSizes=[];
      if(window.fixtureCachedWake){
      const blobURL=URL.createObjectURL.bind(URL);
      URL.createObjectURL=blob=>{if(blob.type==='audio/mpeg')cachedReceiptSizes.push(blob.size);return blobURL(blob);};
      window.RTCPeerConnection=class{constructor(){fixtureReceiptRtc++;throw Error('RTC must not start');}};
      const play=HTMLMediaElement.prototype.play;
      HTMLMediaElement.prototype.play=function(){
        if(this.id==='liveCoachAudio'){wakeReceiptPlayback.push(this.src);return Promise.resolve();}
        return play.call(this);
      };
      }
      window.ReactNativeWebView={postMessage:raw=>sameMic.push(JSON.parse(raw))};
      window.SpeechSynthesisUtterance=class{constructor(text){this.text=text}};
      Object.defineProperty(window,'speechSynthesis',{value:{getVoices(){return[{name:'Fixture local',lang:'en-US',localService:true}]},
        cancel(){},speak(u){sameWords.push(u.text);
          setTimeout(()=>window.shortcutCueError&&u.text.includes('Workout Coach Check-in')?u.onerror?.():u.onend?.(),0); }}});""")
    page=await ctx.new_page()
    page.set_default_timeout(6000)
    errors=[]
    page.on("pageerror",lambda e:errors.append(str(e)))
    await page.clock.install()
    await page.goto(BASE+"/#train")
    await expect(page.get_by_role("button",name="Blank workout",exact=True)).to_be_visible()
    await page.evaluate("""async mode=>{const S=window.__rw.state.S,now=Date.now();
      const cached=mode.startsWith('cached-wake-');
      if(cached){S.voiceEngine='coral';S.voiceStyle='calm';}
      Object.assign(S.settings,{aiConsent:cached,aiConsentProvider:cached?'openai':null,guideSpoken:true,guideEffort:false,guideAutoStart:false,guideHeartRate:false,
        guidedWarmupOffer:false,coachMicMuted:false,coachWakeEnabled:true,coachName:'Steve',deviceRoutineReadback:!['optout','phone-wake-peer-on'].includes(mode)&&!cached,deviceVoiceFallback:mode!=='optout'&&!cached,sound:false});
      if(mode==='custom')S.customEx=[...(S.customEx||[]),{id:'c-private',n:'Private fixture lift',custom:true,eq:'barbell'}];
      await RWDB.put('kv','state',S);
      const realSide=false;
      const row=(id,t,side)=>({id,t,...(side?{side}:{}),done:false,r:'',w:'',u:'lb'});
      const previous={...row('left','n',realSide?'L':null),
        ...{}};
      if(mode==='natural-prefix'||mode.startsWith('reuse-'))
        Object.assign(previous,{done:true,at:now-15000,w:'125',r:'7',u:mode==='reuse-unit'?'kg':'lb'});
      if(mode==='natural-warmup')previous.t='w';
      const pending=realSide?row(mode==='duplicate'?'left':'right','n',mode==='malformed'?'L':'R'):row('regular','n');
      const lift={uid:'lift',exId:realSide?'half-kneeling-single-arm-cable-row':'barbell-bench-press',
        name:realSide?'Half-kneeling single-arm cable row':'Barbell bench press',kind:'strength',
        sides:realSide,target:{sets:2,reps:'8',rest:mode==='reuse-feedback-short'?5:30},sets:[previous,pending]};
      if(mode==='custom'){lift.exId='c-private';lift.name='Private fixture lift';}
      if(['natural-dumbbell-each','natural-dumbbell-missing'].includes(mode)){
        lift.exId='dumbbell-bench-press';lift.name='Dumbbell bench press';lift.loadBasis='each';
      }
      if(mode==='warmup'||mode==='warmup-skipped')lift.sets.splice(1,0,{...row('warm-up','w'),
        ...(mode==='warmup-skipped'?{done:true,excludeFromWorkout:true}:{})});
      if(mode==='natural-superset')lift.group='G';
      if(mode==='natural-assisted')lift.assisted=true;
      if(mode==='natural-duplicate')pending.id=previous.id;
      const workout={id:'next-lift-identity',name:'Workout',start:now-90000,swaps:[],restEnd:0,exercises:[lift]};
      if(mode==='rest'){workout.restEnd=now+25000;workout.restFor=lift.name;
        workout.restSource={exercise:'lift',set:'left',at:previous.at};}
      if(mode==='shortcut-food'){
        const yesterday=new Date(now-86400000);
        const key=new Date(+yesterday-yesterday.getTimezoneOffset()*60000).toISOString().slice(0,10);
        const plan={...RW.makeStarterProgram(),id:'unselected-wake-food-plan'};
        await RWDB.put('programs',plan.id,plan);
        await RWDB.put('meals',key,[{id:'wake-food-source',name:'Mock Turkey wrap',cal:360,protein:24,src:'manual'}]);
      }
      if(mode==='timer')workout.outdoorRun={id:'other-gps',exercise:'other',set:'unrelated',unit:'mi'};
      await RWDB.put('kv','active',workout);
    }""",mode)
    await page.reload()
    await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
    status=page.locator("#guidedStatus")
    await page.locator("#guideSpoken").check()
    if mode=="shortcut-effort" or mode.startswith("reuse-feedback-") and mode!="reuse-feedback-off":
        await page.locator("#guideEffort").check()
        await page.locator("#guideEachSetFeedback").check()
    else:
        await page.locator("#guideEffort").uncheck()
    if mode=="shortcut-mic-off":
        await page.locator("#guideConfirmationMic").uncheck()
    else:
        await page.locator("#guideConfirmationMic").check()
    await page.locator("#guideStart").click()
    await expect(status).to_be_visible()
    await page.clock.run_for(250)
    await page.evaluate("mode=>{sameWords.length=0;sameMic.length=0;window.shortcutCueError=mode==='shortcut-audio-error';}",mode)
    count=lambda:page.evaluate("()=>sameMic.filter(x=>x.type==='guidedListen').length")
    words=lambda:page.evaluate("()=>sameWords")
    read=lambda:page.evaluate("()=>RWDB.get('kv','active')")
    async def wake():
        n=await count()
        await page.evaluate("()=>dispatchEvent(new Event('rw-guided-wake'))")
        await page.wait_for_function("n=>sameMic.filter(x=>x.type==='guidedListen').length===n+1",arg=n,timeout=3000)
        return await page.evaluate("()=>sameMic.findLast(x=>x.type==='guidedListen').id")
    async def reply(id,text):
        await page.evaluate("""([id,text])=>dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text}}))""",[id,text])

    if cached:
        health_online=True
        await page.evaluate("""()=>{window.fixtureReceiptHealth=false;
          addEventListener('rw-coach-readiness',()=>{window.fixtureReceiptHealth=true;},{once:true});
          dispatchEvent(new Event('online'));}""")
        await page.wait_for_function("()=>fixtureReceiptHealth")
    before=await read()
    await page.wait_for_function("()=>sameMic.some(m=>m.type==='coachWakePoll'&&m.name==='Steve')")
    await page.evaluate("""()=>{window.wakeLease=sameMic.findLast(m=>m.type==='coachWakePoll');
      dispatchEvent(new CustomEvent('rw-coach-wake',{detail:{name:wakeLease.name,epoch:wakeLease.epoch}}));}""")
    await page.clock.run_for(900)
    panel=page.get_by_role("dialog",name="Talk to Steve",exact=True)
    await expect(panel).to_be_visible()
    await page.wait_for_function("()=>sameMic.filter(m=>m.type==='guidedListen'&&m.source==='wake').length===1")
    token=lambda:page.evaluate("()=>sameMic.findLast(m=>m.type==='guidedListen').id")
    ident=await token()
    phrase={"natural-full":"I did 8 reps at 135 pounds","natural-bare":"8 reps at 135 pounds",
            "natural-spoken":"I did eight reps at one hundred and thirty-five pounds",
            "natural-question":"8 reps at 135 pounds?","natural-same":"8 reps at the same weight",
            "natural-compound":"8 reps at 135 pounds and it was hard","natural-previous":"I did 8 reps at 135 pounds last week",
            "natural-dumbbell-each":"I got eight reps at thirty-five pounds each",
            "natural-dumbbell-missing":"I got eight reps at thirty-five pounds",
            "natural-dumbbell-wrong":"I got eight reps at thirty-five pounds each",
            "natural-finished-lead":"I finished my set, I did eight reps at 135 pounds",
            "natural-got":"I got 8 reps at 135 pounds","natural-with":"I got eight reps with one hundred and thirty-five pounds","natural-legacy-bodyweight":"I did 8 reps bodyweight"}.get(
                mode,"I did 8 reps at 135 pounds" if mode.startswith("natural-") else "First set done: 8 reps at 135 pounds")
    if mode.startswith("reuse-"):
        phrase={"reuse-invalid":"Same weight",
                "reuse-ambiguous":"I did ten or twelve reps at the same weight"}.get(mode,"I did ten reps at the same weight")
        status=panel.locator("#liveCoachStatus")
        button=panel.get_by_role("button",name="Confirm set",exact=True)
        if mode=="reuse-mixed-client":
            # A per-file cache can pair new app.js with a live-coach.js that
            # doesn't affirm exact same-load approval support yet.
            await page.evaluate("()=>delete RWLiveCoach.exactWakeSameLoad")
        if mode=="reuse-mixed-db":
            await page.evaluate("()=>delete RWDB.guardsActiveWriteLease")
        await reply(ident,phrase)
        if mode in ("reuse-invalid","reuse-ambiguous","reuse-unit","reuse-mixed-client","reuse-mixed-db"):
            if mode in ("reuse-mixed-client","reuse-mixed-db"):
                await expect(status).to_contain_text("Reload app update")
            await expect(status).to_contain_text("Nothing was logged")
            await expect(button).not_to_be_visible()
            await page.clock.run_for(250)
            assert await read()==before and await count()==1 and not posts and not errors
        else:
            await expect(status).to_contain_text("set 2: 10 reps at 125 lb.")
            await expect(status).to_contain_text("Confirm this same load set")
            assert await read()==before and await count()==1
            assert any("set 2: 10 reps at 125 lb." in line for line in await words())
            await button.evaluate("button=>button.click()")
            assert await read()==before
            if mode=="reuse-trusted":
                await button.click()
                await expect(status).to_contain_text("Saved Barbell bench press, set 2: 10 reps at 125 lb.")
                saved=await read()
                assert saved["exercises"][0]["sets"][0]==before["exercises"][0]["sets"][0]
                assert saved["exercises"][0]["sets"][1]["done"]
                assert await count()==1 and not posts and not errors
                await ctx.close()
                print("PASS wake-origin exact same-load review: reuse-trusted")
                return
            if mode=="reuse-stale":
                await page.evaluate("""async()=>{const w=await RWDB.get('kv','active');
                  w.exercises[0].sets[0].w='145';await RWDB.put('kv','active',w);}""")
                before=await read()
            if mode=="reuse-hidden":
                await page.evaluate("""()=>{Object.defineProperty(document,'hidden',{value:true,configurable:true});
                  document.dispatchEvent(new Event('visibilitychange'));}""")
            await page.evaluate("()=>dispatchEvent(new CustomEvent('rw-guided-wake',{detail:null}))")
            if mode in ("reuse-stale","reuse-hidden"):
                await page.clock.run_for(350)
                assert await count()==1 and await read()==before
            else:
                await page.wait_for_function("()=>sameMic.filter(m=>m.type==='guidedListen').length===2")
                fresh=await token()
                assert fresh!=ident
                await reply(ident,"Confirm this same load set")
                assert await read()==before
                if mode=="reuse-late-stale":
                    await page.evaluate("""async()=>{const w=await RWDB.get('kv','active');
                      w.exercises[0].sets[0].w='145';await RWDB.put('kv','active',w);}""")
                    before=await read()
                await reply(fresh,"Yes" if mode=="reuse-bare" else
                    "Confirm this set" if mode=="reuse-unscoped" else "Confirm this same load set")
                if mode=="reuse-save" or mode.startswith("reuse-feedback-"):
                    await expect(status).to_contain_text("Saved Barbell bench press, set 2: 10 reps at 125 lb.")
                    saved=await read()
                    first,second=saved["exercises"][0]["sets"]
                    assert first==before["exercises"][0]["sets"][0]
                    assert second["done"] and second["r"]=="10" and second["w"]=="125" and second["u"]=="lb"
                    assert saved["restSource"]=={"exercise":"lift","set":second["id"],"at":second["at"]}
                    assert saved["restEnd"]-second["at"]==(5000 if mode=="reuse-feedback-short" else 30000)
                    if mode in ("reuse-save","reuse-feedback-off"):
                        await page.wait_for_function("()=>sameWords.includes('Set saved.')")
                    if mode.startswith("reuse-feedback-"):
                        assert not second.get("feedback") and "rir" not in second
                        assert await count()==2 and await read()==saved
                        if mode in ("reuse-feedback-off","reuse-feedback-short"):
                            await expect(panel.get_by_role("button",name="Tap to answer",exact=True)).not_to_be_visible()
                        else:
                            await expect(panel.locator("#liveCoachFeedbackQuestion")).to_contain_text("Set 2 feedback")
                            await page.wait_for_function("()=>sameWords.some(t=>t.startsWith('Set saved.')&&t.includes('Workout Coach Check-in'))")
                            if mode.startswith("reuse-feedback-reopen"):
                                if mode=="reuse-feedback-reopen-off":
                                    await page.evaluate("""async()=>{const settings=await RWDB.get('kv','state');
                                      settings.settings.guideEffort=false;await RWDB.put('kv','state',settings);}""")
                                await page.reload()
                                await expect(page.get_by_role("button",name="Resume Guided Coach",exact=True)).to_be_visible()
                                assert await read()==saved and await count()==0
                                launch=lambda:page.evaluate("()=>dispatchEvent(new CustomEvent('rw-guided-wake',{detail:null}))")
                                await launch()
                                await page.wait_for_function("()=>sameMic.filter(m=>m.type==='guidedListen').length===1")
                                recovery_id=await token()
                                assert recovery_id not in (ident,fresh)
                                if mode=="reuse-feedback-reopen-stale":
                                    await page.evaluate("""async()=>{const w=await RWDB.get('kv','active');
                                      w.restSource={...w.restSource,set:'stale-owner'};await RWDB.put('kv','active',w);}""")
                                    saved=await read()
                                if mode=="reuse-feedback-reopen-hidden":
                                    await page.evaluate("""()=>{Object.defineProperty(document,'hidden',{value:true,configurable:true});
                                      document.dispatchEvent(new Event('visibilitychange'));}""")
                                await reply(fresh,"review feedback for my current rest set")
                                assert await read()==saved and await count()==1
                                if mode=="reuse-feedback-reopen-expired":
                                    await page.evaluate("""()=>{const get=RWDB.get;RWDB.get=async(store,key)=>{
                                      if(store==='kv'&&key==='active'){
                                        RWDB.get=get;await new Promise(r=>window.releaseRestCheck=r);
                                      } return get(store,key);
                                    };}""")
                                await reply(recovery_id,"review feedback for my current rest set"+
                                    (" and record that it was hard" if mode=="reuse-feedback-reopen-compound" else ""))
                                if mode not in ("reuse-feedback-reopen","reuse-feedback-reopen-mute-before","reuse-feedback-reopen-mute-captured","reuse-feedback-reopen-mute-queued","reuse-feedback-reopen-older-guided-mute-queued","reuse-feedback-reopen-old-db"):
                                    if mode=="reuse-feedback-reopen-expired":
                                        await page.wait_for_function("()=>typeof window.releaseRestCheck==='function'")
                                        await page.clock.run_for(2600)
                                        await page.evaluate("()=>releaseRestCheck()")
                                    if mode!="reuse-feedback-reopen-hidden":
                                        await expect(page.locator("#guidedStatus")).to_contain_text("Nothing was saved.")
                                    assert await panel.count()==0 and await count()==1 and await read()==saved
                                else:
                                    await expect(panel.locator("#liveCoachFeedbackQuestion")).to_contain_text("Set 2 feedback")
                                    assert await read()==saved and await count()==1
                                    assert not await words(), "Recovery must not synthesize speech or rearm the mic"
                                    await reply(recovery_id,"This set felt hard, and I had zero reps left")
                                    assert await read()==saved
                                    cross_tab = "-mute-" in mode
                                    old_db = mode.endswith("-old-db")
                                    if cross_tab:
                                        settings_page=await ctx.new_page()
                                        await settings_page.goto(BASE+"/#settings/all")
                                        mute=settings_page.get_by_label("Mute Coach microphone",exact=True)
                                        await expect(mute).to_be_visible()
                                        assert not await mute.is_checked()
                                        async def set_peer_mute(value):
                                            await mute.set_checked(value)
                                            for _ in range(80):
                                                if await settings_page.evaluate("""async value=>
                                                    ((await RWDB.get('kv','state'))?.settings.coachMicMuted===true)===value""",value):
                                                    break
                                                await asyncio.sleep(.05)
                                            else:
                                                raise AssertionError("The other window did not save Coach mute")
                                        async def mute_other_window():
                                            await set_peer_mute(True)
                                            await expect(status).to_contain_text("microphone was muted in another window")
                                            assert not await page.evaluate("()=>document.hidden")
                                        if mode.endswith("-before"):
                                            await mute_other_window()
                                    if old_db:
                                        await page.evaluate("""()=>{
                                          delete RWDB.guardsRestFeedbackShortcutPolicy;
                                          window.qaUngatedWrites=0;
                                          const original=RWDB.compareAndPutActive;
                                          RWDB.compareAndPutActive=(expected,draft,{requireRestFeedbackShortcutPolicy,...options}={})=>{
                                            qaUngatedWrites++;return original(expected,draft,options);
                                          };
                                        }""")
                                    stop_count=lambda:page.evaluate("()=>sameMic.filter(m=>m.type==='guidedStop').length")
                                    stopped_before=await stop_count()
                                    await launch()
                                    if old_db or mode.endswith("-before"):
                                        if old_db:
                                            await expect(status).to_contain_text("Nothing was saved.")
                                            await expect(status).to_contain_text("Settings → Reload app update")
                                            assert await page.evaluate("()=>qaUngatedWrites")==0
                                        else:
                                            await expect(status).to_contain_text("microphone was muted in another window")
                                            await set_peer_mute(False)
                                            await launch()
                                        assert await stop_count()==stopped_before
                                        assert await count()==1 and await read()==saved and not await words()
                                        await panel.get_by_label("Workout feedback").fill("Too hard")
                                        await panel.get_by_role("button",name="Save feedback",exact=True).click()
                                        await page.wait_for_function("""async()=>
                                          (await RWDB.get('kv','active')).exercises[0].sets[1].feedback?.effort==='hard'""")
                                        actual=await read()
                                        assert actual["restEnd"]==saved["restEnd"] and actual["restSource"]==saved["restSource"]
                                        assert actual["exercises"][0]["sets"][0]==saved["exercises"][0]["sets"][0]
                                        assert await count()==1 and not posts and not errors,(posts,errors)
                                        await ctx.close()
                                        print(f"PASS blocked Shortcut with manual feedback retained: {mode}")
                                        return
                                    await page.wait_for_function("()=>sameMic.filter(m=>m.type==='guidedListen').length===2")
                                    answer_id=await token()
                                    if cross_tab:
                                        answer="This set felt hard, and I had zero reps left"
                                        if mode.endswith("-queued"):
                                            await page.evaluate("""()=>{
                                              const original=RWDB.compareAndPutActive;
                                              RWDB.compareAndPutActive=(...args)=>{
                                                RWDB.compareAndPutActive=original;
                                                return new Promise(resolve=>window.releaseFeedbackCAS=()=>{
                                                  const write=original(...args);resolve(write);return write;
                                                });
                                              };
                                            }""")
                                            await reply(answer_id,answer)
                                            await page.wait_for_function("()=>typeof releaseFeedbackCAS==='function'")
                                        stopped_before_mute=await stop_count()
                                        await mute_other_window()
                                        if mode.endswith("-queued"):
                                            assert await page.evaluate("()=>releaseFeedbackCAS()") is False
                                            assert await stop_count()==stopped_before_mute
                                        else:
                                            assert await stop_count()==stopped_before_mute+1
                                        await reply(answer_id,answer)
                                        await set_peer_mute(False)
                                        await launch()
                                        assert await read()==saved and await count()==2 and not await words()
                                        await expect(status).not_to_contain_text("Saved feedback")
                                        assert not posts and not errors,(posts,errors)
                                        await ctx.close()
                                        print(f"PASS durable cross-tab revoke: {mode}")
                                        return
                                    assert answer_id not in (ident,fresh,recovery_id)
                                    await reply(answer_id,"This set felt hard, and I had zero reps left")
                                    await expect(status).to_contain_text("Saved feedback for Barbell bench press, set 2.")
                                    await expect(status).to_contain_text("0 reps in reserve saved.")
                                    await page.wait_for_function("()=>sameWords.includes('Feedback saved.')")
                                    saved["exercises"][0]["sets"][1].update({
                                        "rir":0,"feedback":{"effort":"hard","note":"","stoppedEarly":False}})
                                    assert await read()==saved and await count()==2
                                assert not posts and not errors,(posts,errors)
                                await ctx.close()
                                print(f"PASS explicit rest feedback recovery after reload: {mode}")
                                return
                            if mode=="reuse-feedback-changed":
                                await page.evaluate("""async()=>{const w=await RWDB.get('kv','active');
                                  w.restSource={...w.restSource,set:'different-rest-owner'};
                                  await RWDB.put('kv','active',w);}""")
                                saved=await read()
                            if mode=="reuse-feedback-muted":
                                await page.evaluate("()=>window.__rw.state.S.settings.coachMicMuted=true")
                        await page.evaluate("()=>dispatchEvent(new CustomEvent('rw-guided-wake',{detail:null}))")
                        if mode!="reuse-feedback-answer":
                            await page.clock.run_for(300)
                            assert await count()==2 and await read()==saved
                        else:
                            await page.wait_for_function("()=>sameMic.filter(m=>m.type==='guidedListen').length===3")
                            assert await page.evaluate("()=>sameMic.findLast(m=>m.type==='guidedListen').source") == "wake"
                            answer_id=await token()
                            assert answer_id not in (ident,fresh)
                            await reply(fresh,"This set felt hard, and I had zero reps left")
                            assert await read()==saved
                            await reply(answer_id,"This set felt hard, and I had zero reps left")
                            await expect(status).to_contain_text("Saved feedback for Barbell bench press, set 2.")
                            await expect(status).to_contain_text("0 reps in reserve saved.")
                            await page.wait_for_function("()=>sameWords.includes('Feedback saved.')")
                            saved["exercises"][0]["sets"][1].update({
                                "rir":0,"feedback":{"effort":"hard","note":"","stoppedEarly":False}})
                            assert await read()==saved
                            await reply(answer_id,"Too easy")
                            await page.clock.run_for(250)
                            assert await count()==3 and await read()==saved
                        assert not posts and not errors,(posts,errors)
                        await ctx.close()
                        print(f"PASS wake-origin same-load passive feedback: {mode}")
                        return
                    before=saved
                else:
                    await expect(status).to_contain_text("Nothing was logged")
                await reply(fresh,"Confirm this same load set")
                await page.clock.run_for(250)
                assert await read()==before and await count()==2
            if mode!="reuse-save":assert "Set saved." not in await words()
            assert not posts and not errors,(posts,errors)
        await ctx.close()
        print(f"PASS wake-origin exact same-load review: {mode}")
        return
    await reply(ident,phrase)
    if mode.startswith("natural-legacy-"):
        status=panel.locator("#liveCoachStatus")
        await expect(status).to_contain_text("Confirm or cancel")
        assert not await panel.get_by_role("button",name="Confirm set",exact=True).is_visible()
        await page.clock.run_for(350)
        await page.evaluate("()=>dispatchEvent(new CustomEvent('rw-guided-wake',{detail:null}))")
        await page.clock.run_for(300)
        assert await count()==1 and await read()==before
        await panel.get_by_role("button",name="Tap to speak",exact=True).click()
        await page.wait_for_function("()=>sameMic.filter(m=>m.type==='guidedListen').length===2")
        assert await token()!=ident
        await reply(await token(),"Confirm")
        await expect(status).to_contain_text("Take 30 seconds")
        after=await read()
        first,second=after['exercises'][0]['sets']
        assert first['done'] and first['r']=='8' and first['w']==('' if mode.endswith('bodyweight') else '135')
        assert second==before['exercises'][0]['sets'][1] and after['restSource']['set']==first['id']
        assert await count()==2 and not posts and not errors
        await ctx.close()
        print(f"PASS wake-origin ordinary set receipt: {mode}")
        return
    if mode in ("natural-dumbbell-missing","natural-dumbbell-wrong","natural-question","natural-same","natural-compound","natural-previous","natural-superset","natural-assisted","natural-warmup","natural-duplicate"):
        status=panel.locator("#liveCoachStatus")
        await expect(status).to_contain_text("Nothing was logged" if mode not in ("natural-same","natural-superset","natural-assisted","natural-warmup") else
            "Nothing was logged" if mode=="natural-same" else "regular strength working sets")
        assert not await panel.get_by_role("button",name="Confirm set",exact=True).is_visible()
        await page.evaluate("()=>dispatchEvent(new CustomEvent('rw-guided-wake',{detail:null}))")
        await page.clock.run_for(250)
        assert await count()==1 and await read()==before and not posts and not errors
        await ctx.close()
        print(f"PASS wake-origin ordinary set receipt: {mode}")
        return
    status=panel.locator("#liveCoachStatus")
    save=panel.get_by_role("button",name="Confirm set",exact=True)
    await expect(save).to_be_visible()
    await expect(status).to_contain_text("Tap to speak again")
    if mode.startswith("natural-"):
        await expect(status).to_contain_text("set 2: 8 reps" if mode=="natural-prefix" else "set 1: 8 reps")
    if cached or mode in ("optout","phone-wake-peer-on"):
        assert await words()==[]
    else:
        await page.wait_for_function("weight=>sameWords.some(w=>w.includes(weight)&&w.toLowerCase().includes('tap to speak again'))",
            arg="35" if mode=="natural-dumbbell-each" else "135")
    assert await read()==before
    await reply(ident,"Confirm this set")
    await page.evaluate("""()=>{const w=wakeLease;dispatchEvent(new CustomEvent('rw-coach-wake',{detail:{name:w.name,epoch:w.epoch}}));
      document.querySelector('#liveCoachSetSave').click();}""")
    await page.clock.run_for(700)
    assert await count()==1 and await read()==before
    if mode=="hidden":
        await page.evaluate("""()=>{const put=RWDB.compareAndPutActive;RWDB.compareAndPutActive=(expected,next,guard)=>{
          if(guard?.lease){Object.defineProperty(document,'hidden',{configurable:true,value:true});window.wakeWriteAttempted=true;}
          return put(expected,next,guard).then(saved=>{window.wakeWriteResult=saved;return saved;});
        };}""")
    if mode=="stale":
        await page.evaluate("""async()=>{const workout=await RWDB.get('kv','active');
          workout.exercises[0].sets[1].w='20';await RWDB.put('kv','active',workout);}""")
        before=await read()
    async def revoke_receipt_consent():
        second=await ctx.new_page()
        await second.goto(BASE+"/#settings/all")
        consent=second.get_by_label("Allow AI features to send the needed data to OpenAI",exact=True)
        await consent.uncheck()
        await second.wait_for_function("async()=> (await RWDB.get('kv','state')).settings.aiConsent===false")
        await second.close()
    if cached:
        await page.evaluate("""()=>{
          const writer=RWDB.compareAndPutActive;
          window.fixtureWakeSetWrites=0;
          RWDB.compareAndPutActive=(expected,draft,...opts)=>{
            if(draft?.exercises?.[0]?.sets?.[0]?.done)fixtureWakeSetWrites++;
            return writer(expected,draft,...opts);
          };
        }""")
    if mode=="cached-wake-revoke-before":
        await revoke_receipt_consent()
    if mode.startswith("natural-"):
        shortcut=lambda:page.evaluate("()=>dispatchEvent(new CustomEvent('rw-guided-wake',{detail:null}))")
        if mode=="natural-stale":
            await page.evaluate("""async()=>{const workout=await RWDB.get('kv','active'),z=workout.exercises[0].sets[0];
              Object.assign(z,{done:true,at:Date.now(),r:'10',w:'120',u:'lb'});await RWDB.put('kv','active',workout);}""")
            corrected=await read()
            await shortcut()
            await page.clock.run_for(450)
            assert await count()==1 and await read()==corrected and not posts and not errors
            await ctx.close()
            print(f"PASS wake-origin ordinary set receipt: {mode}")
            return
        await shortcut()
        await page.wait_for_function("()=>sameMic.filter(x=>x.type==='guidedListen').length===2")
        if mode=="natural-full":
            assert await page.evaluate("()=>sameMic.findLast(m=>m.type==='guidedListen').source") == "wake"
        if mode=="natural-interrupted":
            second=await token()
            await page.evaluate("""id=>dispatchEvent(new CustomEvent('rw-guided-result',{detail:{
              id,text:'Confirm this set',notice:'The microphone was interrupted.'}}))""",second)
            await expect(status).to_contain_text("The microphone was interrupted.")
            await expect(save).not_to_be_visible()
            await reply(second,"Confirm this set")
            await page.clock.run_for(250)
            assert await read()==before and await count()==2 and not posts and not errors
            await ctx.close()
            print("PASS a native interruption cannot confirm a spoken wake set")
            return
        if mode == "natural-lost-receipt":
            await page.evaluate("""()=>{
              const put=RWDB.compareAndPutActive,get=RWDB.get;
              window.nativeFaultWrites=0;
              RWDB.compareAndPutActive=async (...args)=>{
                if (!args[1]?.exercises?.[0]?.sets?.[0]?.done) return put(...args);
                const result=await put(...args);
                if (!result) return result;
                window.nativeFaultWrites++;
                RWDB.get=async (store,key)=>{
                  if(store==='kv'&&key==='active'){
                    RWDB.get=get;throw Error('Fixture: readback temporarily unavailable');
                  }
                  return get(store,key);
                };
                return result;
              };
            }""")
            ack=await token()
            await reply(ack,"Confirm this set")
            await expect(status).to_contain_text("couldn’t verify")
            saved=await read()
            assert saved["exercises"][0]["sets"][0]["done"], saved
            assert await page.evaluate("nativeFaultWrites") == 1
            await reply(ack,"Confirm this set")
            await page.clock.run_for(250)
            assert await read()==saved and await page.evaluate("nativeFaultWrites")==1
            assert await count()==2 and not posts and not errors
            await ctx.close()
            print("PASS wake-origin durable set with lost immediate readback is not duplicated")
            return
        await reply(await token(),"yes" if mode=="natural-yes" else "Confirm this set")
        if mode=="natural-yes":
            await expect(status).to_contain_text("Nothing was logged")
            assert await read()==before and await count()==2 and not posts and not errors
            await ctx.close()
            print(f"PASS wake-origin ordinary set receipt: {mode}")
            return
        n=2
    elif mode.startswith("shortcut"):
        shortcut=lambda:page.evaluate("()=>dispatchEvent(new CustomEvent('rw-guided-wake',{detail:null}))")
        if mode=="shortcut-expired":
            await page.clock.run_for(45100)
        if mode=="shortcut-stale":
            await page.evaluate("""async()=>{const workout=await RWDB.get('kv','active');
              workout.exercises[0].sets[1].w='20';await RWDB.put('kv','active',workout);}""")
            before=await read()
        if mode=="shortcut-muted":
            await page.evaluate("()=>window.__rw.state.S.settings.coachMicMuted=true")
        if mode=="shortcut-background":
            await page.evaluate("""()=>{Object.defineProperty(document,'hidden',{value:true,configurable:true});
              document.dispatchEvent(new Event('visibilitychange'));}""")
        await page.evaluate("()=>dispatchEvent(new CustomEvent('rw-guided-wake',{detail:{unexpected:true}}))")
        assert await count()==1
        await shortcut()
        if mode in ("shortcut-expired","shortcut-audio-error","shortcut-muted","shortcut-mic-off","shortcut-background","shortcut-stale"):
            await page.clock.run_for(250)
            assert await count()==1 and await read()==before and "Set saved." not in await words() and not posts and not errors
            await ctx.close()
            print(f"PASS wake-origin ordinary set receipt: {mode}")
            return
        await page.wait_for_function("()=>sameMic.filter(x=>x.type==='guidedListen').length===2")
        new=await token()
        assert new!=ident
        await shortcut()
        await reply(ident,"Confirm this set")
        await page.clock.run_for(150)
        assert await count()==2 and await read()==before
        await reply(new,"yes" if mode=="shortcut-bare" else "Confirm this set")
        if mode=="shortcut-bare":
            await expect(status).to_contain_text("Nothing was logged")
            await shortcut()
            await reply(new,"Confirm this set")
            await page.clock.run_for(250)
            assert await count()==2 and await read()==before and "Set saved." not in await words() and not posts and not errors
            await ctx.close()
            print(f"PASS wake-origin ordinary set receipt: {mode}")
            return
        n=2
    elif mode=="button":
        await save.click()
        n=1
    else:
        await panel.get_by_role("button",name="Tap to speak",exact=True).click()
        await page.wait_for_function("()=>sameMic.filter(m=>m.type==='guidedListen').length===2")
        assert await token()!=ident
        if mode=="voice":
            assert await page.evaluate("()=>sameMic.findLast(m=>m.type==='guidedListen').source ?? null") is None
        async def peer_phone(enabled):
            second=await ctx.new_page()
            await second.goto(BASE+"/#settings/all")
            phone=second.get_by_label("Use my phone’s voice for routine commands",exact=True)
            await expect(phone).to_be_visible()
            assert await phone.is_checked() is not enabled
            await phone.set_checked(enabled)
            await second.wait_for_function("async enabled=> (await RWDB.get('kv','state')).settings.deviceRoutineReadback===enabled",arg=enabled)
            assert not await page.evaluate("()=>document.hidden")
            assert await page.evaluate("()=>window.__rw.state.S.settings.deviceRoutineReadback") is not enabled
        if mode in ("phone-wake-revoke","phone-wake-peer-on"):
            await peer_phone(mode=="phone-wake-peer-on")
        if mode=="phone-wake-revoke-held":
            await page.evaluate("""()=>{const stored=RWDB.readPhaseGuideOwner;RWDB.readPhaseGuideOwner=async(...args)=>{
              if(window.__rw.state.ACTIVE.exercises[0].sets[0].done){
                RWDB.readPhaseGuideOwner=stored;await new Promise(r=>window.releasePhonePolicy=r);
              }
              return stored(...args);
            };}""")
        await reply(await token(),"yes" if mode=="bare" else "Confirm" if mode=="legacy" else "Confirm this set")
        if mode=="phone-wake-revoke-held":
            await page.wait_for_function("()=>typeof window.releasePhonePolicy==='function'")
            await peer_phone(False)
            await page.evaluate("()=>releasePhonePolicy()")
        n=2
    if cached:
        await expect(status).to_contain_text("Saved Barbell bench press, set 1: 8 reps at 135 lb")
        after=await read()
        set1,set2=after["exercises"][0]["sets"]
        assert set1["done"] and (set1["r"],set1["w"],set1["u"])==("8","135","lb")
        assert set2==before["exercises"][0]["sets"][1]
        assert after["restSource"]["set"]==set1["id"] and after["restEnd"]-set1["at"]==30000
        await reply(await token(),"Confirm this set")
        if mode in ("cached-wake-stale","cached-wake-revoke-during","cached-wake-delayed"):
            for _ in range(50):
                if lookups:break
                await page.clock.run_for(20)
            assert len(lookups)==1,lookups
            if mode=="cached-wake-stale":
                # Change only the durable rest owner while Talk still has the old workout.
                await page.evaluate("""async()=>{const w=await RWDB.get('kv','active');
                  w.restEnd+=1000;await RWDB.put('kv','active',w);}""")
                after=await read()
            elif mode=="cached-wake-revoke-during":
                await revoke_receipt_consent()
            else:
                ready=panel.get_by_role("button",name="Tap to speak",exact=True)
                await expect(ready).to_be_disabled()
                # Keep the selected cache route held beyond the one total deadline.
                await page.clock.run_for(1800)
                await expect(ready).to_be_enabled(timeout=1000)
                await expect(status).to_contain_text("Saved Barbell bench press, set 1: 8 reps at 135 lb")
                assert await page.evaluate("()=>wakeReceiptPlayback.length")==0
            release_cache.set()
        await expect(panel.get_by_role("button",name="Tap to speak",exact=True)).to_be_enabled()
        if mode=="cached-wake-revoke-before":
            assert not lookups
        else:
            assert len(lookups)==1 and lookups[0]["text"]=="Set logged." and lookups[0]["voice"]=="coral",lookups
        assert "135" not in json.dumps(lookups) and "bench" not in json.dumps(lookups)
        assert await page.evaluate("()=>wakeReceiptPlayback.length")==int(mode=="cached-wake-hit")
        assert await page.evaluate("()=>cachedReceiptSizes")==([32] if mode=="cached-wake-hit" else [])
        if mode=="cached-wake-delayed":await page.clock.run_for(250)
        assert await page.evaluate("()=>fixtureWakeSetWrites")==1
        assert await count()==2 and not await words() and await read()==after
        assert await page.evaluate("()=>fixtureReceiptRtc")==0 and not posts and not errors,(posts,errors)
        await ctx.close()
        print(f"PASS exact wake set selected cache-only receipt: {mode}")
        return
    if mode.startswith("natural-") or mode in ("voice","legacy","button","optout","shortcut","shortcut-effort","shortcut-food","phone-wake-revoke","phone-wake-revoke-held","phone-wake-peer-on"):
        each=mode=="natural-dumbbell-each"
        label="Dumbbell bench press" if each else "Barbell bench press"
        weight="35" if each else "135"
        await expect(status).to_contain_text(f"Saved {label}, set "+("2" if mode=="natural-prefix" else "1")+f": 8 reps at {weight} lb"+(" each" if each else ""))
        after=await read()
        set1,set2=after["exercises"][0]["sets"]
        if mode=="natural-prefix":set1,set2=set2,set1
        assert set1["done"] and (set1["r"],set1["w"],set1["u"])==("8",weight,"lb")
        assert set2==before["exercises"][0]["sets"][0 if mode=="natural-prefix" else 1]
        assert after["restSource"]["set"]==set1["id"] and after["restEnd"]-set1["at"]==30000
        await page.clock.run_for(200)
        assert sum(word.startswith("Set saved.") for word in await words())==(0 if mode in ("optout","phone-wake-revoke","phone-wake-revoke-held","phone-wake-peer-on") else 1)
    else:
        if mode=="hidden":
            await page.wait_for_function("()=>window.wakeWriteAttempted&&window.wakeWriteResult===false")
        else:
            await expect(status).to_contain_text("Nothing is saved yet" if mode=="bare" else "verify that the set saved")
        assert await read()==before and "Set saved." not in await words()
    if mode=="shortcut-food":
        await panel.get_by_role("button",name="Close",exact=True).click()
        await expect(panel).to_have_count(0)
        workout=await read()
        records=lambda:page.evaluate("()=>Promise.all([RWDB.all('meals'),RWDB.all('sessions'),RWDB.all('programs'),RWDB.get('kv','active')])")
        baseline=await records()
        day=await page.evaluate("()=>{const d=new Date();return new Date(+d-d.getTimezoneOffset()*60000).toISOString().slice(0,10)}")
        intent="I ate 1 saved portion of Mock Turkey wrap for lunch today"
        for cancel in (True,False):
            await page.get_by_role("button",name="Type check-in",exact=True).click()
            check=page.get_by_role("dialog",name="Coach check-in")
            await check.locator("#guideInput").fill(intent)
            await check.get_by_role("button",name="Send",exact=True).click()
            review=check.get_by_role("region",name="Review saved food portion",exact=True)
            await expect(review).to_contain_text("Mock Turkey wrap")
            assert await records()==baseline
            if cancel:
                await review.get_by_role("button",name="Cancel food review",exact=True).click()
                assert await records()==baseline
            else:
                await review.get_by_role("button",name="Log this portion",exact=True).click()
                await expect(check.get_by_text("Logged 1 saved portion of Mock Turkey wrap",exact=False)).to_be_visible()
            await page.keyboard.press("Escape")
        meal=await page.evaluate("k=>RWDB.get('meals',k)",day)
        assert len(meal)==1 and meal[0]["coachIntake"]=={"version":1,"meal":"lunch","quantity":1},meal
        unchanged=await records()
        assert unchanged[1:]==baseline[1:]
        assert await count()==n
        await page.reload()
        assert await read()==workout
        await page.get_by_role("button",name="Resume Guided Coach",exact=True).click()
        assert await read()==workout and await page.evaluate("()=>window.__rw.restEnd()")==workout["restEnd"]
        await _finish_tap(page, page.locator('[data-act="finishW"]').first)
        await expect(page.get_by_role("heading",name="Workout complete",exact=True)).to_be_visible()
        await page.get_by_role("link",name="View session",exact=True).click()
        await page.reload()
        await page.get_by_role("button",name="Share workout",exact=True).click()
        share=await page.locator("#shareText").input_value()
        assert "Set 1: 135 lb" in share and "8 reps" in share and "Mock Turkey wrap" not in share
        saved=await page.evaluate("()=>RWDB.all('sessions')")
        assert len(saved)==1 and saved[0][1]["exercises"][0]["sets"]==[workout["exercises"][0]["sets"][0]]
        assert await page.evaluate("k=>RWDB.get('meals',k)",day)==meal
        assert await page.evaluate("()=>RWDB.all('programs')")==baseline[2]
        assert await page.evaluate("()=>sameMic.filter(x=>x.type==='guidedListen').length")==0
        n=0
    assert await count()==n and not posts and not errors,(posts,errors)
    await ctx.close()
    print(f"PASS wake-origin ordinary set receipt: {mode}")


async def talk_feedback_shortcut(browser,mode):
    ctx=await browser.new_context(service_workers="block",viewport={"width":390,"height":844})
    await ctx.add_init_script(UNFOLD)
    posts=[]
    async def route(r):
        if not r.request.url.startswith(BASE+"/"):return await r.abort()
        if r.request.url.endswith("/api/health"):
            return await r.fulfill(json={"ok":True,"ai":mode=="online","provider":"openai","passcode":False})
        if r.request.method!="GET":
            posts.append((r.request.url,r.request.post_data_json));return await r.abort()
        return await r.continue_()
    await ctx.route("**/*",route)
    await ctx.add_init_script("""window.RW_NATIVE={guidedCoach:true,platform:'ios',coachWake:true};
      window.sameMic=[];window.sameWords=[];
      window.ReactNativeWebView={postMessage:raw=>sameMic.push(JSON.parse(raw))};
      window.SpeechSynthesisUtterance=class{constructor(text){this.text=text}};
      Object.defineProperty(window,'speechSynthesis',{value:{getVoices(){return[{name:'Fixture local',lang:'en-US',localService:true}]},
        cancel(){},speak(u){sameWords.push(u.text);
          setTimeout(()=>/how did/i.test(u.text)?u.onerror?.():u.onend?.(),0); }}});""")
    page=await ctx.new_page()
    page.set_default_timeout(6000)
    errors=[]
    page.on("pageerror",lambda e:errors.append(str(e)))
    await page.clock.install()
    await page.goto(BASE+"/#train")
    await expect(page.get_by_role("button",name="Blank workout",exact=True)).to_be_visible()
    await page.evaluate("""async mode=>{const S=window.__rw.state.S,now=Date.now();
      Object.assign(S.settings,{aiConsent:false,guideSpoken:true,guideEffort:false,guideAutoStart:false,guideHeartRate:false,
        guidedWarmupOffer:false,coachMicMuted:false,coachWakeEnabled:true,coachName:'Steve',deviceRoutineReadback:mode!=='optout',deviceVoiceFallback:mode!=='optout',sound:false});
      if(mode==='custom')S.customEx=[...(S.customEx||[]),{id:'c-private',n:'Private fixture lift',custom:true,eq:'barbell'}];
      await RWDB.put('kv','state',S);
      const realSide=false;
      const row=(id,t,side)=>({id,t,...(side?{side}:{}),done:false,r:'',w:'',u:'lb'});
      const previous={...row('left','n',realSide?'L':null),
        ...{}};
      const pending=realSide?row(mode==='duplicate'?'left':'right','n',mode==='malformed'?'L':'R'):row('regular','n');
      const lift={uid:'lift',exId:realSide?'half-kneeling-single-arm-cable-row':'barbell-bench-press',
        name:realSide?'Half-kneeling single-arm cable row':'Barbell bench press',kind:'strength',
        sides:realSide,target:{sets:2,reps:'8',rest:30},sets:[previous,pending]};
      if(mode.startsWith('passive-final-')){
        lift.sets=[previous];
        lift.target.sets=1;
        if(mode==='passive-final-short-rest')lift.target.rest=5;
        if(mode==='passive-final-overall')lift.feedback={note:'Already reviewed',effort:'right'};
      }
      if(mode==='custom'){lift.exId='c-private';lift.name='Private fixture lift';}
      if(mode==='warmup'||mode==='warmup-skipped')lift.sets.splice(1,0,{...row('warm-up','w'),
        ...(mode==='warmup-skipped'?{done:true,excludeFromWorkout:true}:{})});
      const workout={id:'next-lift-identity',name:'Workout',start:now-90000,swaps:[],restEnd:0,exercises:[lift]};
      if(mode.startsWith('passive-final-'))workout.exercises.push({uid:'next-lift',exId:'dumbbell-curl',
        name:'Dumbbell curl',kind:'strength',target:{sets:1,reps:'8',rest:30},sets:[row('next','n')]});
      if(mode==='rest'){workout.restEnd=now+25000;workout.restFor=lift.name;
        workout.restSource={exercise:'lift',set:'left',at:previous.at};}
      if(mode==='timer')workout.outdoorRun={id:'other-gps',exercise:'other',set:'unrelated',unit:'mi'};
      await RWDB.put('kv','active',workout);
    }""",mode)
    await page.reload()
    await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
    status=page.locator("#guidedStatus")
    await page.locator("#guideSpoken").check()
    if mode=="passive-optout":
        await page.locator("#guideEffort").uncheck()
    else:
        await page.locator("#guideEffort").check()
        await page.locator("#guideEachSetFeedback").check()
    if mode=="mic-off":
        await page.locator("#guideConfirmationMic").uncheck()
    else:
        await page.locator("#guideConfirmationMic").check()
    await page.locator("#guideStart").click()
    await expect(status).to_be_visible()
    await page.clock.run_for(250)
    await page.evaluate("mode=>{sameWords.length=0;sameMic.length=0;window.shortcutCueError=mode==='shortcut-audio-error';}",mode)
    count=lambda:page.evaluate("()=>sameMic.filter(x=>x.type==='guidedListen').length")
    words=lambda:page.evaluate("()=>sameWords")
    read=lambda:page.evaluate("()=>RWDB.get('kv','active')")
    async def wake():
        n=await count()
        await page.evaluate("()=>dispatchEvent(new Event('rw-guided-wake'))")
        await page.wait_for_function("n=>sameMic.filter(x=>x.type==='guidedListen').length===n+1",arg=n,timeout=3000)
        return await page.evaluate("()=>sameMic.findLast(x=>x.type==='guidedListen').id")
    async def reply(id,text):
        await page.evaluate("""([id,text])=>dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text}}))""",[id,text])

    before=await read()
    await page.wait_for_function("()=>sameMic.some(m=>m.type==='coachWakePoll'&&m.name==='Steve')")
    await page.evaluate("""()=>{window.wakeLease=sameMic.findLast(m=>m.type==='coachWakePoll');
      dispatchEvent(new CustomEvent('rw-coach-wake',{detail:{name:wakeLease.name,epoch:wakeLease.epoch}}));}""")
    await page.clock.run_for(900)
    panel=page.get_by_role("dialog",name="Talk to Steve",exact=True)
    await expect(panel).to_be_visible()
    await page.wait_for_function("()=>sameMic.filter(m=>m.type==='guidedListen'&&m.source==='wake').length===1")
    token=lambda:page.evaluate("()=>sameMic.findLast(m=>m.type==='guidedListen').id")
    ident=await token()
    await reply(ident,"First set done: 8 reps at 135 pounds")
    status=panel.locator("#liveCoachStatus")
    save=panel.get_by_role("button",name="Confirm set",exact=True)
    await expect(save).to_be_visible()
    await expect(status).to_contain_text("Tap to speak again")
    if mode=="optout":
        assert await words()==[]
    else:
        await page.wait_for_function("()=>sameWords.some(w=>w.includes('135')&&w.toLowerCase().includes('tap to speak again'))")
    assert await read()==before
    await reply(ident,"Confirm this set")
    await page.evaluate("""()=>{const w=wakeLease;dispatchEvent(new CustomEvent('rw-coach-wake',{detail:{name:w.name,epoch:w.epoch}}));
      document.querySelector('#liveCoachSetSave').click();}""")
    await page.clock.run_for(700)
    assert await count()==1 and await read()==before

    shortcut=lambda:page.evaluate("()=>dispatchEvent(new CustomEvent('rw-guided-wake',{detail:null}))")
    if mode.startswith("passive-"):
        await shortcut()
        await page.wait_for_function("()=>sameMic.filter(m=>m.type==='guidedListen').length===2")
        set_token=await token()
        await reply(set_token,"Confirm this set")
        await expect(status).to_contain_text("Saved Barbell bench press")
        if mode in ("passive-optout","passive-final-short-rest","passive-final-overall"):
            baseline=await read()
            assert not await panel.get_by_role("button",name="Tap to answer",exact=True).is_visible()
            await shortcut()
            await page.clock.run_for(300)
            assert await count()==2 and await read()==baseline and not posts and not errors
            await ctx.close()
            print(f"PASS exact Talk feedback Shortcut: {mode}")
            return
        await expect(panel.locator("#liveCoachFeedbackQuestion")).to_contain_text("Set 1 feedback")
        await page.wait_for_function("()=>sameWords.some(t=>t.startsWith('Set saved.')&&t.includes('Workout Coach Check-in'))")
        await page.clock.run_for(220)
        exact=await read()
        assert await count()==2 and not exact['exercises'][0]['sets'][0].get('feedback')
        assert sum(t.startswith("Set saved.") for t in await words())==1
        if mode in ("passive-close","passive-final-close"):
            lines=await words()
            await panel.get_by_role("button",name="Close",exact=True).click()
            await expect(panel).to_have_count(0)
            await page.clock.run_for(250)
            assert await words()==lines and await count()==2 and await read()==exact
        elif mode=="passive-final-rest-changed":
            await page.evaluate("""async()=>{const w=await RWDB.get('kv','active');
              w.restSource={...w.restSource,set:'other-owner'};await RWDB.put('kv','active',w);}""")
            changed=await read()
            await shortcut()
            await page.clock.run_for(300)
            assert await count()==2 and await read()==changed and not changed["exercises"][0]["sets"][0].get("feedback")
        elif mode in ("passive-timer","passive-final-timer"):
            length=await page.evaluate("()=>window.__rw.restEnd()-Date.now()")
            assert length>0
            await page.clock.run_for(length+350)
            await shortcut()
            await page.clock.run_for(300)
            assert await count()==2 and not (await read())['exercises'][0]['sets'][0].get('feedback')
        else:
            await shortcut()
            await page.wait_for_function("()=>sameMic.filter(m=>m.type==='guidedListen').length===3")
            feedback_token=await token()
            assert feedback_token not in (ident,set_token)
            await reply(set_token,"Too hard")
            await shortcut()
            assert await count()==3 and await read()==exact
            negatives={"passive-negated-rating":"That didn’t feel easy",
                        "passive-final-negated-hard":"That did not feel hard",
                        "passive-final-compound-hard":"That felt hard, extend rest 10 seconds",
                        "passive-final-deictic-compound":"That set was about right and skip rest",
                        "passive-final-stale-hard":"That felt hard",
                        "passive-symptom-rating":"That felt easy, but my knee hurts",
                        "passive-bare-rating":"Heavy",
                        "passive-rest-command-rating":"That felt easy, extend rest 10 seconds",
                        "passive-rest-changed-rating":"That felt easy",
                        "passive-lift-changed-rating":"That felt easy",
                        "passive-rir-uncertain":"That felt easy, I had about two reps in reserve",
                        "passive-rir-pain":"That felt easy, I had two reps in reserve, but my knee hurts",
                        "passive-rir-rest-changed":"That felt easy, I had two reps in reserve",
                        "passive-rir-existing":"That felt easy, I had two reps in reserve"}
            if mode in negatives:
                if mode in ("passive-rest-changed-rating","passive-lift-changed-rating","passive-rir-rest-changed","passive-rir-existing","passive-final-stale-hard"):
                    await page.evaluate("""async mode=>{const w=await RWDB.get('kv','active');
                      if(mode==='passive-lift-changed-rating')w.exercises[0].exId='dumbbell-bench-press';
                      else if(mode==='passive-rir-existing')w.exercises[0].sets[0].rir=4;
                      else w.restEnd+=1000;
                      await RWDB.put('kv','active',w);}""",mode)
                baseline=await read()
                await reply(feedback_token,negatives[mode])
                await expect(status).to_contain_text("Nothing was saved")
                await reply(feedback_token,"This set felt about right")
                await page.clock.run_for(300)
                assert await count()==3 and await read()==baseline
                assert "Feedback saved." not in await words()
                assert not posts and not errors,(posts,errors)
                await ctx.close()
                print(f"PASS exact Talk feedback Shortcut: {mode}")
                return
            natural={"passive-natural-answer":("That felt easy","easy","Too easy"),
                     "passive-final-natural-answer":("A little too heavy","hard","Too hard"),
                     "passive-final-deictic-answer":("That was about right","right","About right"),
                     "passive-final-felt-hard":("That felt hard","hard","Too hard")}
            text,effort,note=natural.get(mode,("This set felt about right","right","About right"))
            rir={"passive-rir-two":2,"passive-rir-zero":0}.get(mode)
            if rir is not None:
                text="That felt easy, I had two reps in reserve" if rir==2 else "This set felt hard, and I had zero reps left"
                effort,note=("easy" if rir==2 else "hard"),""
            await reply(feedback_token,text)
            await expect(status).to_contain_text("Saved feedback for Barbell bench press, set 1.")
            if rir is not None:
                await expect(status).to_contain_text(f"{rir} reps in reserve saved.")
            after=await read()
            assert after['exercises'][0]['sets'][0]['feedback']=={'effort':effort,'note':note,'stoppedEarly':False}
            restored=copy.deepcopy(after)
            del restored['exercises'][0]['sets'][0]['feedback']
            if rir is not None:
                assert restored['exercises'][0]['sets'][0].pop('rir')==rir
            assert restored==exact
            await reply(feedback_token,"Too hard")
            await page.clock.run_for(300)
            assert await read()==after
            assert after['restEnd']==exact['restEnd'] and after['restSource']==exact['restSource']
            assert after['exercises'][0]['sets'][1:]==exact['exercises'][0]['sets'][1:]
            if mode in ("passive-final-answer","passive-final-natural-answer","passive-final-felt-hard","passive-final-deictic-answer"):
                assert after["exercises"][1]==exact["exercises"][1] and not after["exercises"][0].get("feedback")
                assert after["restSource"]=={"exercise":"lift","set":"left","at":after["exercises"][0]["sets"][0]["at"]}
                await expect(panel.locator("#liveCoachFeedbackQuestion")).not_to_contain_text("overall")
                assert not any("overall" in t.lower() for t in await words())
            await page.wait_for_function("()=>sameWords.includes('Feedback saved.')")
            assert await count()==3
        assert not posts and not errors,(posts,errors)
        await ctx.close()
        print(f"PASS exact Talk feedback Shortcut: {mode}")
        return
    await save.click()
    await expect(panel.locator("#liveCoachFeedbackQuestion")).to_contain_text("Set 1 feedback")
    exact=await read()
    assert exact['exercises'][0]['sets'][0]['done'] and exact['restEnd']>0
    if mode=="muted":
        await page.evaluate("()=>window.__rw.state.S.settings.coachMicMuted=true")
    if mode=="closed":
        await panel.get_by_role("button",name="Close",exact=True).click()
        await expect(panel).to_have_count(0)
        await page.evaluate("""()=>{Object.defineProperty(document,'hidden',{value:true,configurable:true});
          document.dispatchEvent(new Event('visibilitychange'));}""")
    if mode=="stale":
        await page.evaluate("""async()=>{const w=await RWDB.get('kv','active');
          w.exercises[0].sets[1].w='20';await RWDB.put('kv','active',w);}""")
        exact=await read()
    if mode=="delay":
        await page.evaluate("""()=>{
          const original=RWDB.get;
          RWDB.get=(store,id,...args)=>{
            if(store!=='kv'||id!=='active')return original(store,id,...args);
            RWDB.get=original;
            return new Promise(resolve=>{window.releaseFeedbackPreflight=()=>original(store,id,...args).then(resolve);});
          };
        }""")
        await shortcut()
        await page.wait_for_function("()=>typeof window.releaseFeedbackPreflight==='function'")
        await page.clock.run_for(2700)
        await page.evaluate("()=>releaseFeedbackPreflight()")
        await page.clock.run_for(250)
        await shortcut()
        assert await count()==1 and await read()==exact
        await panel.get_by_role("button",name="Tap to answer",exact=True).click()
        await page.wait_for_function("()=>sameMic.filter(m=>m.type==='guidedListen').length===2")
        await reply(await token(),"About right")
        await expect(status).to_contain_text("Saved feedback for Barbell bench press, set 1.")
        assert (await read())['restEnd']==exact['restEnd'] and await count()==2 and not posts and not errors
        await ctx.close()
        print(f"PASS exact Talk feedback Shortcut: {mode}")
        return
    await shortcut()
    if mode in ("muted","closed","mic-off","stale"):
        await page.clock.run_for(450)
        assert await count()==1 and await read()==exact and not posts and not errors
        await ctx.close()
        print(f"PASS exact Talk feedback Shortcut: {mode}")
        return
    await page.wait_for_function("()=>sameMic.filter(m=>m.type==='guidedListen').length===2")
    current=await token()
    await shortcut()
    await reply(ident,"Too hard")
    assert await read()==exact
    if mode=="hidden-cas":
        await page.evaluate("""()=>{
          const put=RWDB.compareAndPutActive;
          RWDB.compareAndPutActive=(expected,next,guard)=>{
            if(guard?.lease){Object.defineProperty(document,'hidden',{configurable:true,value:true});window.feedbackCAS=true;}
            return put(expected,next,guard).then(saved=>{window.feedbackResult=saved;return saved;});
          };
        }""")
    await reply(current,"Too hard, and skip my rest" if mode=="compound" else "This set felt about right")
    if mode=="confirmed":
        await expect(status).to_contain_text("Saved feedback for Barbell bench press, set 1.")
        after=await read()
        assert after['exercises'][0]['sets'][0]['feedback']=={'effort':'right','note':'About right','stoppedEarly':False}
        assert after['restEnd']==exact['restEnd'] and after['restSource']==exact['restSource']
        assert after['exercises'][0]['sets'][1:]==exact['exercises'][0]['sets'][1:]
        await page.wait_for_function("()=>sameWords.includes('Feedback saved.')")
    elif mode=="hidden-cas":
        await page.wait_for_function("()=>window.feedbackCAS&&window.feedbackResult===false")
        assert await read()==exact and "Feedback saved." not in await words()
    else:
        await expect(status).to_contain_text("Nothing was saved")
        assert await read()==exact and "Feedback saved." not in await words()
        if mode=="compound":
            await shortcut()
            await reply(current,"Too hard")
            await page.clock.run_for(200)
            assert await count()==2 and await read()==exact
            await panel.get_by_role("button",name="Tap to answer",exact=True).click()
            await page.wait_for_function("()=>sameMic.filter(m=>m.type==='guidedListen').length===3")
            await reply(await token(),"About right")
            await expect(status).to_contain_text("Saved feedback for Barbell bench press, set 1.")
    assert await count()==(3 if mode=="compound" else 2) and not posts and not errors,(posts,errors)
    await ctx.close()
    print(f"PASS exact Talk feedback Shortcut: {mode}")


async def spoken_exact_cardio_split(browser,mode):
    ctx=await browser.new_context(service_workers="block",viewport={"width":390,"height":844})
    await ctx.add_init_script(UNFOLD)
    posts=[]
    async def route(r):
        if not r.request.url.startswith(BASE+"/"):return await r.abort()
        if r.request.url.endswith("/api/health"):
            return await r.fulfill(json={"ok":True,"ai":mode=="online","provider":"openai","passcode":False})
        if r.request.method!="GET":
            posts.append((r.request.url,r.request.post_data_json));return await r.abort()
        return await r.continue_()
    await ctx.route("**/*",route)
    await ctx.add_init_script("""window.RW_NATIVE={guidedCoach:true,platform:'ios'};
      window.sameMic=[];window.sameWords=[];
      window.ReactNativeWebView={postMessage:raw=>sameMic.push(JSON.parse(raw))};
      window.SpeechSynthesisUtterance=class{constructor(text){this.text=text}};
      Object.defineProperty(window,'speechSynthesis',{value:{getVoices(){return[{name:'Fixture local',lang:'en-US',localService:true}]},
        cancel(){},speak(u){sameWords.push(u.text);setTimeout(()=>u.onend?.(),0);}}});""")
    page=await ctx.new_page()
    page.set_default_timeout(6000)
    errors=[]
    page.on("pageerror",lambda e:errors.append(str(e)))
    await page.clock.install()
    await page.goto(BASE+"/#train")
    await expect(page.get_by_role("button",name="Blank workout",exact=True)).to_be_visible()
    await page.evaluate("""async mode=>{const S=window.__rw.state.S,now=Date.now();
      Object.assign(S.settings,{aiConsent:false,guideSpoken:true,guideEffort:false,guideAutoStart:false,guideHeartRate:false,
        guidedWarmupOffer:false,coachMicMuted:false,deviceRoutineReadback:mode!=='optout',deviceVoiceFallback:mode!=='optout',sound:false});
      if(mode==='custom')S.customEx=[...(S.customEx||[]),{id:'c-private',n:'Private fixture lift',custom:true,eq:'barbell'}];
      S.profile.equipment=mode==='unavailable'?['el','bk']:['el','bk','rw'];await RWDB.put('kv','state',S);
      const item=(id,exId,name,min)=>({uid:id,exId,name,kind:'cardio',target:{sets:1,reps:min+' min',rest:0},
        sets:[{id:id+'-row',t:'n',done:false,min:'',dist:''}]});
      const exercises=[item('elliptical','elliptical-steady','Elliptical — steady',20),
        item('bike','spin-bike-steady','Spin bike — steady',2),item('row','rowing-machine-steady','Rowing machine — steady',2)];
      if(['bike-15','unavailable','wrong-total'].includes(mode)){
        exercises[0]=item('bike-first','spin-bike-steady','Spin bike — steady',15);
        exercises[1]=item('elliptical-other','elliptical-steady','Elliptical — steady',2);
      }
      if(mode==='duplicate')exercises.push(item('second','elliptical-steady','Elliptical — steady',20));
      await RWDB.put('kv','active',{id:'split-fixture',name:'Fixture workout',start:now-90000,swaps:[],restEnd:0,exercises});
    }""",mode)
    await page.reload()
    await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
    status=page.locator("#guidedStatus")
    await page.locator("#guideSpoken").check()
    await page.locator("#guideEffort").uncheck()
    await page.locator("#guideConfirmationMic").check()
    await page.locator("#guideStart").click()
    await expect(status).to_be_visible()
    await page.clock.run_for(250)
    await page.evaluate("()=>{sameWords.length=0;sameMic.length=0;}")
    count=lambda:page.evaluate("()=>sameMic.filter(x=>x.type==='guidedListen').length")
    words=lambda:page.evaluate("()=>sameWords")
    read=lambda:page.evaluate("()=>RWDB.get('kv','active')")
    async def wake():
        n=await count()
        await page.evaluate("()=>dispatchEvent(new Event('rw-guided-wake'))")
        await page.wait_for_function("n=>sameMic.filter(x=>x.type==='guidedListen').length===n+1",arg=n,timeout=3000)
        return await page.evaluate("()=>sameMic.findLast(x=>x.type==='guidedListen').id")
    async def reply(id,text):
        await page.evaluate("""([id,text])=>dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text}}))""",[id,text])

    before=await read()
    request="Split the 20-minute elliptical block into 5-minute elliptical, 10-minute bike and 5-minute row machine"
    if mode in ("bike-15","unavailable","wrong-total"):
        request=f"Split the 15-minute bike block into 8-minute bike and {6 if mode=='wrong-total' else 7}-minute row machine"
    if mode=="bike-15":
        request="Split the 15-minute bike block into 8 minutes on the bike and 7 minutes using the row machine"
    if mode in ("word-form","word-mismatch"):
        duration="twenty-minute" if mode=="word-form" else "thirty minute"
        request=f"Split the {duration} elliptical block into elliptical, bike and row machine"
    await reply(await wake(),request+(" in this workout only" if mode!="ambiguous" else " today and going forward"))
    if mode=="bike-15":
        await expect(status).to_contain_text("This workout only: split the 15-minute bike")
        await page.wait_for_function("()=>sameWords.some(w=>w.includes('Spin bike')&&w.includes('8 min')&&w.includes('this cardio split'))")
    elif mode in ("confirmed","bare","stale","word-form","changed-equipment"):
        await expect(status).to_contain_text("This workout only: split the 20-minute elliptical")
        await page.wait_for_function("(mins)=>sameWords.some(w=>w.includes('Spin bike')&&w.includes(mins)&&w.includes('this cardio split'))",arg="7 min" if mode=="word-form" else "10 min")
    else:
        await expect(status).to_contain_text("Nothing changed")
        assert await words()==[]
    assert await read()==before
    read_expect=before
    if mode=="stale":
        read_expect=await page.evaluate("""async()=>{const workout=await RWDB.get('kv','active');
          workout.exercises[1].target.note='New unrelated edit';await RWDB.put('kv','active',workout);return workout;}""")
    if mode=="changed-equipment":
        await page.evaluate("""()=>{
          const write=RWDB.compareAndPutActive.bind(RWDB);
          RWDB.compareAndPutActive=async(...args)=>{
            RWDB.compareAndPutActive=write;
            const state=await RWDB.get('kv','state');
            state.profile={...state.profile,equipment:['el','bk']};
            await RWDB.put('kv','state',state);
            return write(...args);
          };
        }""")
    await reply(await wake(),"yes" if mode in ("bare","optout","ambiguous") else "Confirm this cardio split")
    if mode=="bike-15":
        await expect(status).to_contain_text("The exact cardio split was saved for this workout only")
        after=await read()
        assert [(e["exId"],e["target"]["reps"],len(e["sets"])) for e in after["exercises"][:2]]==[
            ("spin-bike-steady","8 min",1),("rowing-machine-steady","7 min",1)]
        assert after["exercises"][0]["uid"]==before["exercises"][0]["uid"]
        assert after["exercises"][0]["sets"][0]["id"]==before["exercises"][0]["sets"][0]["id"]
        assert after["exercises"][2:]==before["exercises"][1:]
        assert {k:v for k,v in after.items() if k not in ("exercises","adjustLog")}=={k:v for k,v in before.items() if k not in ("exercises","adjustLog")}
    elif mode in ("confirmed","word-form"):
        await expect(status).to_contain_text("The exact cardio split was saved for this workout only")
        after=await read()
        lengths=["7 min","7 min","6 min"] if mode=="word-form" else ["5 min","10 min","5 min"]
        assert [(e["exId"],e["target"]["reps"]) for e in after["exercises"][:3]]==list(zip(
            ["elliptical-steady","spin-bike-steady","rowing-machine-steady"],lengths))
        assert after["exercises"][3:]==before["exercises"][1:]
        assert {k:v for k,v in after.items() if k not in ("exercises","adjustLog")}=={k:v for k,v in before.items() if k not in ("exercises","adjustLog")}
        assert len(after["adjustLog"])==len(before.get("adjustLog",[]))+1 and after["adjustLog"][-1]["title"].startswith("Split only Elliptical")
        assert not any(z["done"] for e in after["exercises"] for z in e["sets"])
    else:
        await expect(status).to_contain_text("Nothing changed")
        assert await read()==read_expect
        assert not any("split was saved" in word for word in await words())
    assert await count()==2 and not posts and not errors,(posts,errors)
    await ctx.close()
    print(f"PASS exact spoken cardio split: {mode}")


async def spoken_future_cardio_split(browser,mode):
    ctx=await browser.new_context(service_workers="block",viewport={"width":390,"height":844})
    await ctx.add_init_script(UNFOLD)
    posts=[]
    async def route(r):
        if not r.request.url.startswith(BASE+"/"):return await r.abort()
        if r.request.url.endswith("/api/health"):
            return await r.fulfill(json={"ok":True,"ai":mode=="online","provider":"openai","passcode":False})
        if r.request.method!="GET":
            posts.append((r.request.url,r.request.post_data_json));return await r.abort()
        return await r.continue_()
    await ctx.route("**/*",route)
    await ctx.add_init_script("""window.RW_NATIVE={guidedCoach:true,platform:'ios'};
      window.sameMic=[];window.sameWords=[];
      window.ReactNativeWebView={postMessage:raw=>sameMic.push(JSON.parse(raw))};
      window.SpeechSynthesisUtterance=class{constructor(text){this.text=text}};
      Object.defineProperty(window,'speechSynthesis',{value:{getVoices(){return[{name:'Fixture local',lang:'en-US',localService:true}]},
        cancel(){},speak(u){sameWords.push(u.text);setTimeout(()=>u.onend?.(),0);}}});""")
    page=await ctx.new_page()
    page.set_default_timeout(6000)
    errors=[]
    page.on("pageerror",lambda e:errors.append(str(e)))
    await page.clock.set_fixed_time("2026-12-07T12:00:00Z")
    await page.goto(BASE+"/#train")
    await expect(page.get_by_role("button",name="Blank workout",exact=True)).to_be_visible()
    await page.evaluate("""async mode=>{const S=window.__rw.state.S,now=Date.now();
      Object.assign(S.settings,{aiConsent:false,guideSpoken:true,guideEffort:false,guideAutoStart:false,guideHeartRate:false,
        guidedWarmupOffer:false,coachMicMuted:false,deviceRoutineReadback:mode!=='optout',deviceVoiceFallback:mode!=='optout',sound:false});
      if(mode==='custom')S.customEx=[...(S.customEx||[]),{id:'c-private',n:'Private fixture lift',custom:true,eq:'barbell'}];
      S.profile.equipment=['el','bk','rw'];await RWDB.put('kv','state',S);
      const bike=mode.startsWith('future-bike-');
      const row=mode.startsWith('lift-')?{exId:'barbell-bench-press',ex:'Barbell bench press',kind:'main',reps:'5',sets:3,rest:90}:{exId:bike?'spin-bike-steady':'elliptical-steady',ex:bike?'Spin bike — steady':'Elliptical — steady',kind:'cardio',reps:bike?'15 min':'20 min',sets:1,rest:0};
      S.activeProgramId='plan';S.startDate='2026-12-07';S.dayOverrides={};delete S.pause;
      await RWDB.put('kv','state',S);
      await RWDB.put('programs','plan',{id:'plan',name:'Fixture plan',weeksTotal:3,revisions:[],blocks:[
        {name:'Mon and Wed',weeks:[1,2,3],days:[{dow:1,name:'Monday',items:[row]},{dow:3,name:'Wednesday',items:[row]}]}]});
      const item=(id,exId,name,min)=>({uid:id,exId,name,kind:'cardio',target:{sets:1,reps:min+' min',rest:0},
        sets:[{id:id+'-row',t:'n',done:false,min:'',dist:''}]});
      const exercises=[item('elliptical','elliptical-steady','Elliptical — steady',20),
        item('bike','spin-bike-steady','Spin bike — steady',2),item('row','rowing-machine-steady','Rowing machine — steady',2)];
      const warmup=[{id:'spin-bike-steady',minutes:2},{id:'elliptical-steady',minutes:2}];
      if(mode.startsWith('cool-')){
        const p=await RWDB.get('programs','plan');
        p.blocks[0].days[0].phaseRoutines={version:1,warmup};
        await RWDB.put('programs','plan',p);
        exercises[0].sets[0]={...exercises[0].sets[0],done:true,min:'20',at:now-10000};
      }
      await RWDB.put('kv','active',{id:'split-fixture',name:'Fixture workout',start:now-90000,swaps:[],restEnd:0,exercises,
        ...(mode.startsWith('cool-')?{phaseRoutines:{version:1,warmup}}:{})});
    }""",mode)
    await page.reload()
    await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
    status=page.locator("#guidedStatus")
    await page.locator("#guideSpoken").check()
    await page.locator("#guideEffort").uncheck()
    await page.locator("#guideConfirmationMic").check()
    await page.locator("#guideStart").click()
    await expect(status).to_be_visible()
    await page.clock.run_for(250)
    await page.evaluate("()=>{sameWords.length=0;sameMic.length=0;}")
    count=lambda:page.evaluate("()=>sameMic.filter(x=>x.type==='guidedListen').length")
    words=lambda:page.evaluate("()=>sameWords")
    read=lambda:page.evaluate("()=>RWDB.get('kv','active')")
    async def wake():
        n=await count()
        await page.evaluate("()=>dispatchEvent(new Event('rw-guided-wake'))")
        await page.wait_for_function("n=>sameMic.filter(x=>x.type==='guidedListen').length===n+1",arg=n,timeout=3000)
        return await page.evaluate("()=>sameMic.findLast(x=>x.type==='guidedListen').id")
    async def reply(id,text):
        await page.evaluate("""([id,text])=>dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text}}))""",[id,text])


    plan=lambda:page.evaluate("()=>RWDB.get('programs','plan')")
    history=lambda:page.evaluate("()=>RWDB.all('sessions')")
    active,prior,logs=await read(),await plan(),await history()
    if mode.startswith("lift-"):
        weight=mode=="lift-load"
        initial="one hundred and thirty-five pounds" if weight else "8 reps"
        final="135 pounds" if weight else initial
        phrase=lambda target:f"Change all my Barbell bench press to {target} going forward"
        await reply(await wake(),phrase(initial))
        await expect(status).to_contain_text("future workouts")
        assert await read()==active and await plan()==prior
        review=page.get_by_role("region",name="Future plan review",exact=True)
        save=review.locator('[data-act="guideSavePlanReview"]')
        await expect(review).to_be_visible()
        await expect(review).to_contain_text("future workouts",ignore_case=True)
        await reply(await wake(),"yes")
        await expect(status).to_contain_text("Nothing has been saved")
        await save.evaluate("(el)=>el.click()")
        assert await read()==active and await plan()==prior and await history()==logs and posts==[]
        await review.get_by_role("button",name="Cancel",exact=True).click()
        await expect(review).to_have_count(0)
        await reply(await wake(),"yes")
        assert await plan()==prior
        await reply(await wake(),phrase(final))
        await expect(review).to_be_visible()
        if weight:
            await expect(review).to_contain_text("135 lb")
            await review.get_by_role("button",name="Cancel",exact=True).click()
            assert await plan()==prior
            await reply(await wake(),phrase(initial))
            await expect(review).to_contain_text("135 lb")
        await save.click()
        await expect(page).to_have_url(BASE+"/#train")
        await expect(status).to_contain_text("Plan change saved and verified")
        revised=await plan()
        assert len(revised["revisions"])==1
        assert any(item.get("load" if weight else "reps")==("135 lb" if weight else "8") for block in revised["blocks"] for day in block["days"] for item in day["items"])
        assert await read()==active and await history()==logs and posts==[] and errors==[]
        await ctx.close()
        return
    if mode.startswith("cool-"):
        future=mode not in ("cool-current","cool-generic","cool-active-stale","cool-timer-stale","cool-no-audio")
        body="cool-down sequence to 3 minutes rowing machine then 2 minutes stationary bike"
        phrase=f"Change Monday’s {body} going forward" if future else f"Change my {body} this workout only"
        if mode=="cool-no-audio":
            await page.evaluate("()=>{speechSynthesis.getVoices=()=>[];}")
        requested=await wake()
        await reply(requested,phrase)
        scope="Future Mondays only" if future else "This workout only"
        if mode=="cool-no-audio":
            await expect(status).to_contain_text(scope)
            await expect(status).to_contain_text("reopen this change in written Coach")
            assert await words()==[] and await count()==1
            await reply(await wake(),"Confirm this workout’s cool-down change")
            await expect(status).to_contain_text("Nothing changed")
            assert await count()==2 and await read()==active and await plan()==prior and await history()==logs and not posts and not errors
            await ctx.close()
            print(f"PASS exact scoped Shortcut cool-down: {mode}")
            return
        try:
            await expect(status).to_contain_text(scope)
        except AssertionError as failure:
            raise AssertionError((errors,str(failure))) from failure
        await page.wait_for_function("scope=>sameWords.some(w=>w.includes(scope)&&w.includes('cool-down change'))",arg=scope)
        assert await count()==1 and await read()==active and await plan()==prior and await history()==logs
        if mode=="cool-plan-stale":
            await page.evaluate("""async()=>{const p=await RWDB.get('programs','plan');
              p.name='Newly edited';await RWDB.put('programs','plan',p);}""")
            prior=await plan()
        if mode=="cool-timer-stale":
            await page.evaluate("""async()=>{const w=await RWDB.get('kv','active');
              w.phaseTimer={version:1,phase:'cooldown',target:120,elapsed:0,status:'running',startedAt:Date.now()-120000};
              await RWDB.put('kv','active',w);}""")
            active=await read()
        if mode=="cool-active-stale":
            await page.evaluate("""async()=>{const w=await RWDB.get('kv','active');
              w.exercises[1].target.reps='3 min';await RWDB.put('kv','active',w);}""")
            active=await read()
        if mode=="cool-hidden":
            await page.evaluate("""()=>Object.defineProperty(document,'hidden',{configurable:true,value:true})""")
        confirm="Confirm this Monday cool-down change" if future else "Confirm this workout’s cool-down change"
        if mode=="cool-hidden":
            await page.evaluate("()=>dispatchEvent(new Event('rw-guided-wake'))")
            await page.clock.run_for(300)
            assert await count()==1
        else:
            token=await wake()
            await reply(requested,confirm)
            assert await read()==active and await plan()==prior
            approval="yes" if mode=="cool-generic" else "Confirm this workout’s cool-down change" if mode=="cool-wrong" else confirm+" and extend rest 30 seconds" if mode=="cool-compound" else confirm
            await reply(token,approval)
            if mode in ("cool-current","cool-future"):
                await expect(status).to_contain_text("The exact cool-down change was saved")
                routine=[{"id":"rowing-machine-steady","minutes":3},{"id":"spin-bike-steady","minutes":2}]
                if not future:
                    assert await read()=={**active,"phaseRoutines":{**active["phaseRoutines"],"cooldown":routine}} and await plan()==prior
                else:
                    after=await plan()
                    week1=next(b for b in after["blocks"] if b["weeks"]==[1])
                    later=next(b for b in after["blocks"] if b["weeks"]==[2,3])
                    assert week1["days"]==prior["blocks"][0]["days"] and later["days"][1]==week1["days"][1]
                    assert later["days"][0]=={**week1["days"][0],"phaseRoutines":{**week1["days"][0]["phaseRoutines"],"cooldown":routine}}
                    assert await read()==active and len(after["revisions"])==len(prior["revisions"])+1
            else:
                await expect(status).to_contain_text("Nothing changed")
                assert await read()==active and await plan()==prior
            post=await read(),await plan()
            await reply(token,confirm)
            await page.clock.run_for(300)
            assert await count()==2 and post==(await read(),await plan())
        assert await history()==logs and not posts and not errors,(posts,errors)
        await ctx.close()
        print(f"PASS exact scoped Shortcut cool-down: {mode}")
        return
    bike=mode.startswith("future-bike-")
    spoken="Split Monday’s 20-minute elliptical block into 5-minute elliptical, 10-minute bike, and 5-minute row machine going forward"
    if bike:
        spoken=f"Split Monday’s 15-minute bike block into 8-minute bike and {6 if mode=='future-bike-wrong-total' else 7}-minute row machine going forward"
    if mode=="future-bike-15":
        spoken="Split Monday’s 15-minute bike block into 8 minutes on the bike and 7 minutes using the rower going forward"
    await reply(await wake(),spoken)
    if mode in ("optout","future-bike-wrong-total"):
        await expect(status).to_contain_text("Nothing changed")
        assert await words()==[]
    else:
        await expect(status).to_contain_text("Future Mondays only")
        await page.wait_for_function("expected=>sameWords.some(w=>w.includes('Future Mondays only')&&w.includes(expected)&&w.includes('2 workouts'))",arg="8 min" if bike else "10 min")
    assert await plan()==prior and await read()==active and await history()==logs
    if mode=="hidden":
        await page.evaluate("""()=>{
          const put=RWDB.compareAndPutScheduledProgram;
          RWDB.compareAndPutScheduledProgram=(id,expected,next,guard)=>{
            Object.defineProperty(document,'hidden',{configurable:true,value:true});
            return put(id,expected,next,{...guard,lease:()=>{
              window.futureLeaseChecked=(window.futureLeaseChecked||0)+1;return guard.lease();
            }}).then(result=>{window.futureWriteResult=result;return result;});
          };
        }""")
    if mode=="moved":
        await page.evaluate("""async()=>{const state=await RWDB.get('kv','state');
          state.dayOverrides={'2026-12-14':{type:'rest'}};await RWDB.put('kv','state',state);}""")
    if mode=="future-bike-gear-change":
        await page.evaluate("""()=>{
          const write=RWDB.compareAndPutScheduledProgram.bind(RWDB);
          RWDB.compareAndPutScheduledProgram=async(...args)=>{
            RWDB.compareAndPutScheduledProgram=write;
            const state=await RWDB.get('kv','state');
            state.profile={...state.profile,equipment:['el','bk']};
            await RWDB.put('kv','state',state);
            return write(...args);
          };
        }""")
    if mode=="logged":
        await page.evaluate("""()=>RWDB.put('sessions','matching-future',{id:'matching-future',programId:'plan',wk:2,dow:1,start:Date.now(),end:Date.now(),exercises:[]})""")
        logs=await history()
    await reply(await wake(),"yes" if mode in ("bare","optout") else
        "Confirm this cardio split" if mode=="wrong-scope" else "Confirm this future cardio split")
    if mode in ("confirmed","future-bike-15"):
        await expect(status).to_contain_text("The exact future cardio split was saved")
        updated=await plan()
        assert len(updated["revisions"])==len(prior["revisions"])+1
        week1=next(b for b in updated["blocks"] if b["weeks"]==[1])
        later=next(b for b in updated["blocks"] if b["weeks"]==[2,3])
        assert week1["days"]==prior["blocks"][0]["days"] and later["days"][1]==week1["days"][1]
        expected=[("spin-bike-steady","8 min"),("rowing-machine-steady","7 min")] if bike else [
            ("elliptical-steady","5 min"),("spin-bike-steady","10 min"),("rowing-machine-steady","5 min")]
        assert [(r["exId"],r["reps"]) for r in later["days"][0]["items"]]==expected
        assert all(r["sets"]==1 and r["rest"]==0 for r in later["days"][0]["items"])
    else:
        if mode=="hidden":
            await page.wait_for_function("()=>window.futureWriteResult===false&&window.futureLeaseChecked===1")
        else:
            await expect(status).to_contain_text("Nothing changed")
        assert await plan()==prior
        assert not any("split was saved" in word for word in await words())
    assert await read()==active and await history()==logs and await count()==2 and not posts and not errors,(posts,errors)
    await ctx.close()
    print(f"PASS exact future spoken cardio split: {mode}")


async def same_weight_shortcut_receipt(browser,mode):
    ctx=await browser.new_context(service_workers="block",viewport={"width":390,"height":844})
    await ctx.add_init_script(UNFOLD)
    posts=[]
    async def route(r):
        if not r.request.url.startswith(BASE+"/"):return await r.abort()
        if r.request.url.endswith("/api/health"):
            return await r.fulfill(json={"ok":True,"ai":mode=="cached","provider":"openai","passcode":False,"guidedCueLookup":mode=="cached"})
        if r.request.method=="POST":
            body=r.request.post_data_json
            if mode=="cached" and r.request.url.endswith("/api/guided-voice") and body.get("cacheOnly"):
                if body["text"]=="Set logged." and body["voice"]=="coral":
                    return await r.fulfill(body=b"selected-same-load",content_type="audio/mpeg")
                return await r.fulfill(status=404)
            posts.append((r.request.url,body));return await r.abort()
        return await r.continue_()
    await ctx.route("**/*",route)
    await ctx.add_init_script("""window.RW_NATIVE={guidedCoach:true,platform:'ios'};
      window.sameMic=[];window.sameWords=[];window.sameClips=[];window.sameMode="";
      window.ReactNativeWebView={postMessage:raw=>sameMic.push(JSON.parse(raw))};
      window.SpeechSynthesisUtterance=class{constructor(text){this.text=text}};
      Object.defineProperty(window,'speechSynthesis',{value:{getVoices(){return sameMode==='unarmed'?[]:[{name:'Fixture local',lang:'en-US',localService:true}]},cancel(){},speak(u){sameWords.push(u.text);if(!u.text.includes('How did that set feel?'))setTimeout(()=>u.onend?.(),0);}}});
      window.AudioContext=class{state='running';destination={};currentTime=0;
        resume(){return Promise.resolve();}
        decodeAudioData(buf){return Promise.resolve({duration:.01,tag:new TextDecoder().decode(buf)});}
        createBufferSource(){return{connect(){},disconnect(){},stop(){},start(){sameClips.push(this.buffer.tag);queueMicrotask(()=>this.onended?.());}};}
      };""")
    page=await ctx.new_page()
    errors=[]
    page.on("pageerror",lambda e:errors.append(str(e)))
    await page.goto(BASE+"/#train")
    await expect(page.get_by_role("button",name="Blank workout",exact=True)).to_be_visible()
    await page.evaluate("""async mode=>{const S=window.__rw.state.S,now=Date.now(),ai=mode==='cached';
      // This fixture expects an audible device-effort question with AI unavailable.
      S.voiceEngine=mode==='effort'?'device':'coral';S.voiceStyle='calm';
      Object.assign(S.settings,{aiConsent:ai,aiConsentProvider:'openai',guideSpoken:true,guideEffort:false,guideAutoStart:false,guideHeartRate:false,
        guidedWarmupOffer:false,coachMicMuted:false,deviceRoutineReadback:mode!=='optout',deviceVoiceFallback:mode!=='optout'});
      await RWDB.put('kv','state',S);
      await RWDB.put('kv','active',{id:'same-load-voice',name:'Workout',start:now-90000,swaps:[],restEnd:0,
       exercises:[{uid:'bench',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',target:{sets:3,reps:'8',rest:30},sets:[
       {id:'prev',t:'n',done:true,at:now-45000,r:'8',w:'125',u:'lb'}, {id:'next',t:'n',done:false,r:'',w:'',u:'lb'}, {id:'later',t:'n',done:false,r:'',w:'',u:'lb'}]}]});
    }""",mode)
    await page.reload()
    await page.evaluate("mode=>window.sameMode=mode",mode)
    await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
    status=page.locator("#guidedStatus")
    await page.locator("#guideSpoken").check()
    await page.locator("#guideEffort").set_checked(mode=="effort")
    await page.locator("#guideEachSetFeedback").set_checked(mode=="effort")
    await page.locator("#guideConfirmationMic").check()
    await page.locator("#guideStart").click()
    await expect(status).to_be_visible()
    if mode=="cached":
        await page.wait_for_timeout(5000)
    else:
        await page.wait_for_timeout(150)
    # Existing Guide start may try one general selected cue. It is always
    # blocked here and is separate from reviewing or committing the set.
    assert all(mode=="cached" and u.endswith("/api/guided-voice") and x.get("text")==
        "Next up, Barbell bench press, set 2. Aim for 8 reps." for u,x in posts),posts
    assert len(posts)<=1
    posts.clear()
    await page.evaluate("()=>{sameWords.length=0;sameMic.length=0;}")
    count=lambda:page.evaluate("()=>sameMic.filter(x=>x.type==='guidedListen').length")
    words=lambda:page.evaluate("()=>sameWords")
    read=lambda:page.evaluate("()=>RWDB.get('kv','active')")
    async def wake():
        n=await count()
        await page.evaluate("()=>dispatchEvent(new Event('rw-guided-wake'))")
        await page.wait_for_function("n=>sameMic.filter(x=>x.type==='guidedListen').length===n+1",arg=n,timeout=3000)
        return await page.evaluate("()=>sameMic.findLast(x=>x.type==='guidedListen').id")
    async def reply(id,text):
        await page.evaluate("""([id,text])=>dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text}}))""",[id,text])
    before=await read()
    first=await wake()
    await reply(first,"Same weight, ten reps")
    await expect(page.locator('[data-act="guideConfirm"]')).to_be_visible()
    if mode=="unarmed":
        await expect(status).to_contain_text("Use the written same-load review")
    else:
        await expect(status).to_contain_text("10 reps at 125 lb")
    assert await read()==before
    approved="Confirm this same load set"
    if mode not in ("optout","unarmed"):
        await page.wait_for_function("()=>sameWords.some(x=>x.startsWith('Set 2: 10 reps at the same weight, 125 pounds.'))",timeout=2500)
        await page.wait_for_timeout(200)
        assert await count()==1 and len(await words())==1
    else:
        assert await words()==[]
    if mode in ("hidden","failure"):
        await page.evaluate("""hidden=>{const write=RWDB.compareAndPutActive;
          RWDB.compareAndPutActive=(expected,draft,opts)=>opts?.lease?(hidden?new Promise(resolve=>{
            window.releaseSameLoad=()=>resolve(write(expected,draft,opts));
          }):Promise.resolve(false)):write(expected,draft,opts);
        }""",mode=="hidden")
    if mode!="optout":
        await page.locator('[data-act="guideConfirm"]').evaluate("button=>button.click()")
        assert await read()==before
    await reply(first,approved)
    assert await read()==before
    if mode=="unarmed":
        await page.locator('[data-act="guideConfirm"]').click()
    else:
        await reply(await wake(),"confirm" if mode=="bare" else approved)
    if mode=="hidden":
        await page.wait_for_function("()=>!!window.releaseSameLoad")
        await page.evaluate("""()=>{Object.defineProperty(document,'hidden',{value:true,configurable:true});
          document.dispatchEvent(new Event('visibilitychange'));releaseSameLoad();}""")
    if mode in ("saved","cached","unarmed","effort"):
        if mode=="effort":
            await expect(status).to_contain_text("How did that set feel?")
        else:
            await expect(status).to_contain_text("Logged Barbell bench press, set 2: 10 reps at 125 lb")
        after=await read()
        for i in (0,2): assert after["exercises"][0]["sets"][i]==before["exercises"][0]["sets"][i]
        assert after["exercises"][0]["sets"][1]["done"] and after["restSource"]["set"]=="next"
        if mode=="cached":
            await page.wait_for_function("()=>sameClips.includes('selected-same-load')")
            assert len(await words())==1
        elif mode=="saved":
            await page.wait_for_function("()=>sameWords.includes('Set logged.')")
        elif mode=="effort":
            await page.wait_for_function("()=>sameWords.some(x=>x.includes('How did that set feel?'))")
            assert "Set logged." not in await words()
        else:
            assert await words()==[]
    else:
        await page.wait_for_timeout(250)
        assert await read()==before and "Set logged." not in await words()
        assert await page.evaluate("()=>sameClips")==[]
    assert await count()==(1 if mode=="unarmed" else 2) and not posts and not errors,(posts,errors)
    await ctx.close()
    print(f"PASS same-load Shortcut review: {mode}")


async def same_weight_review(browser):
    """Only an immediately preceding recorded normal lift can supply omitted load."""
    ctx=await browser.new_context(viewport={"width":390,"height":844},is_mobile=True,has_touch=True,service_workers="block")
    await ctx.add_init_script(UNFOLD)
    paid=[]
    async def route(r):
        if not r.request.url.startswith(BASE+"/"):
            return await r.abort()
        if r.request.url.endswith("/api/health"):
            return await r.fulfill(json={"ok":True,"ai":True,"provider":"openai","passcode":False})
        if r.request.method!="GET":
            paid.append(r.request.url)
            return await r.abort()
        return await r.continue_()
    await ctx.route("**/*",route)
    await ctx.add_init_script("""
      window.RW_NATIVE={guidedCoach:true,platform:'ios'};
      window.sameWeightMic=[];
      window.ReactNativeWebView={postMessage:raw=>sameWeightMic.push(JSON.parse(raw))};
    """)
    page=await ctx.new_page()
    page.set_default_timeout(8000)
    errors=[]
    page.on("pageerror",lambda error:errors.append(str(error)))
    await page.goto(BASE+"/#coach")
    field=page.get_by_role("textbox",name="Message")
    await expect(field).to_be_visible()
    short="Same weight, ten reps"
    explicit="I did ten reps at the same weight"
    read=lambda:page.evaluate("()=>Promise.all([RWDB.get('kv','active'),RWDB.all('sessions'),RWDB.all('programs')])")
    reply=page.locator("#chat .msg.a").last
    review=page.get_by_role("dialog")
    status=page.locator("#guidedStatus")
    guide_confirm=page.locator('[data-act="guideConfirm"]')

    async def seed(mode):
        await page.goto(BASE+"/#coach")
        await expect(field).to_be_visible()
        await page.evaluate("""async mode=>{
          const s=(await RWDB.get('kv','state'))??window.__rw.state.S;
          Object.assign(s.settings,{coachAutoApply:false,units:'lb',aiConsent:true,aiConsentProvider:'openai',guideAutoStart:false,
            guideHeartRate:false,guideEffort:false,coachMicMuted:false,guidedWarmupOffer:false});
          await RWDB.put('kv','state',s);
          const now=Date.now(), row=(id,done,w,u='lb')=>({id,t:'n',done,w,u,r:done?'8':'',...(done?{at:now-10000}:{})});
          const older={uid:'other',exId:'dumbbell-curl',kind:'strength',name:'Dumbbell curl',
            target:{sets:1,reps:'8',rest:0},sets:[{...row('prior-other',true,'70'),at:now-50000}]};
          const prior=row('same-prior',true,'125');
          if(mode==='newer-other')older.sets[0].at=now-1000;
          if(mode==='warmup')prior.t='w';
          if(mode==='unconfirmed'){prior.done=false;delete prior.at;}
          if(mode==='unknown-unit')delete prior.u;
          if(mode==='wrong-unit')prior.u='kg';
          const bench={uid:'bench',exId:'barbell-bench-press',kind:'strength',name:'Barbell bench press',
            target:{sets:3,reps:'8',load:'145 lb',rest:mode.startsWith('quad-')?120:0},
            sets:[...((mode==='other-exercise'||mode==='quad-first')?[]:[prior]),row('next',false,''),...(mode==='quad-final'?[]:[row('untouched',false,'')])]};
          if(mode==='assisted')bench.assisted=true;
          if(mode==='timed')bench.timed=true;
          if(mode==='one-sided'){bench.sides=true;bench.sets[0].side='L';}
          if(mode==='per-hand'||mode==='unknown-basis'){
            Object.assign(bench,{exId:'dumbbell-curl',name:'Dumbbell curl'});
            prior.w='35';
            if(mode==='per-hand')bench.loadBasis='each';
          }
          if(mode==='pain')prior.feedback={note:'Shoulder hurt',effort:'pain'};
          const active={id:'same-weight-'+mode,name:'Same-weight check',start:now-120000,swaps:[],exercises:[older,bench]};
          if(mode==='rest')Object.assign(active,{restEnd:now+120000,restFor:bench.name,
            restSource:{exercise:'bench',set:'same-prior',at:prior.at}});
          await RWDB.put('kv','active',active);
        }""",mode)
        await page.reload()
        await expect(field).to_be_visible()

    async def type_request(text):
        await field.fill(text)
        await field.press("Enter")

    async def dictate(text):
        n=await page.evaluate("()=>sameWeightMic.filter(m=>m.type==='guidedListen').length")
        await page.get_by_role("button",name="Voice check-in",exact=True).click()
        await page.wait_for_function("n=>sameWeightMic.filter(m=>m.type==='guidedListen').length>n",arg=n)
        await page.evaluate("""text=>{
          const id=sameWeightMic.findLast(m=>m.type==='guidedListen').id;
          dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text}}));
        }""",text)

    async def check_one_saved(before):
        await page.wait_for_function("async()=> (await RWDB.get('kv','active')).exercises[1].sets[1].done")
        after=await read()
        old=before[0]["exercises"][1]["sets"]
        new=after[0]["exercises"][1]["sets"]
        assert new[0]==old[0] and new[2:]==old[2:]
        assert (new[1]["id"],new[1]["w"],new[1]["u"],new[1]["r"],new[1]["done"])==("next","125","lb","10",True)
        assert after[0]["exercises"][0]==before[0]["exercises"][0] and after[1:]==before[1:]

    async def seed_sides(duplicate=False):
        await seed("quad-guided")
        await page.evaluate('''async duplicate=>{
          const w=await RWDB.get('kv','active');
          const z=(id,side)=>({id,side,t:'n',done:false,w:'',r:'',u:'lb'});
          w.exercises[1]={uid:'sided',exId:'half-kneeling-single-arm-cable-row',name:'Half-kneeling single-arm cable row',
            kind:'strength',sides:true,target:{sets:2,reps:'8',rest:120},
            sets:[z('pair1L','L'),z(duplicate?'pair1L':'pair1R','R'),z('pair2L','L'),z('pair2R','R')]};
          await RWDB.put('kv','active',w);
        }''',duplicate)
        await page.reload()
        await expect(field).to_be_visible()

    left="Log set 1 left: 8 reps at 35 pounds"
    right="Log set 1 right: 9 reps at 40 pounds"
    for mode in ("normal","stale","duplicate"):
        await seed_sides(mode=="duplicate")
        initial=await read()
        for wrong in (right, "Log set 3 left: 8 reps at 35 pounds"):
            await type_request(wrong)
            await expect(reply).to_contain_text("Nothing was logged")
            await expect(review).not_to_be_visible()
            assert await read()==initial
        await type_request(left)
        if mode=="duplicate":
            await expect(reply).to_contain_text("Nothing was logged")
            await expect(review).not_to_be_visible()
            assert await read()==initial
            continue
        await expect(review).to_contain_text("Half-kneeling single-arm cable row, set 1 left: 8 reps at 35 lb")
        await page.evaluate('''()=>{
          document.querySelector('#coachIn').value='yes';
          document.querySelector('#coachForm').requestSubmit();
        }''')
        await expect(page.locator(".toast")).to_contain_text("Use Confirm set on that review")
        await page.evaluate("()=>document.querySelector('#confirmCoachSet').click()")
        await expect(review).to_be_visible()
        assert await read()==initial
        if mode=="stale":
            await page.evaluate('''async()=>{
              const w=await RWDB.get('kv','active');
              w.exercises[1].sets[1].w='45';
              await RWDB.put('kv','active',w);
            }''')
            newer=await read()
        await review.get_by_role("button",name="Confirm set",exact=True).click()
        if mode=="stale":
            await expect(page.locator(".toast")).to_contain_text("No set was logged")
            assert await read()==newer
            continue
        await expect(reply).to_contain_text("Logged Half-kneeling single-arm cable row, set 1 left")
        saved=await read()
        actual=saved[0]["exercises"][1]["sets"][0]
        assert (actual["id"],actual["side"],actual["done"],actual["r"],actual["w"],actual["u"])==("pair1L","L",True,"8","35","lb")
        initial[0]["exercises"][1]["sets"][0]=actual
        initial[0].update(restEnd=actual["at"]+120000,restFor="Half-kneeling single-arm cable row",
                          restSource={"exercise":"sided","set":"pair1L","at":actual["at"]})
        assert saved==initial, "only the exact left row and its normal rest may change"
        await page.reload()
        assert await read()==saved
        await type_request(right)
        await expect(reply).to_contain_text("Nothing was logged")
        assert await read()==saved
        await page.goto(BASE+"/#train")
        await page.locator('#timer [data-act="rest"][data-d="skip"]').click()
        await page.goto(BASE+"/#coach")
        after_rest=await read()
        await type_request(right)
        await expect(review).to_contain_text("set 1 right: 9 reps at 40 lb")
        await review.get_by_role("button",name="Confirm set",exact=True).click()
        await expect(reply).to_contain_text("Logged Half-kneeling single-arm cable row, set 1 right")
        final=await read()
        actual=final[0]["exercises"][1]["sets"][1]
        assert (actual["id"],actual["side"],actual["done"],actual["r"],actual["w"],actual["u"])==("pair1R","R",True,"9","40","lb")
        after_rest[0]["exercises"][1]["sets"][1]=actual
        after_rest[0].update(restEnd=actual["at"]+120000,restFor="Half-kneeling single-arm cable row",
                             restSource={"exercise":"sided","set":"pair1R","at":actual["at"]})
        assert final==after_rest

    await seed("typed")
    before=await read()
    await type_request(short)
    await expect(review).to_contain_text("Review set to log")
    await expect(review).to_contain_text("Barbell bench press")
    await expect(review).to_contain_text("10 reps at 125 lb")
    await expect(review).to_contain_text("previous completed set of this exercise")
    await expect(review.get_by_role("button",name="Confirm set",exact=True)).to_have_count(1)
    assert await read()==before and not paid
    await review.get_by_role("button",name="Confirm set",exact=True).click()
    await check_one_saved(before)

    await seed("per-hand")
    before=await read()
    await type_request(short)
    await expect(review).to_contain_text("10 reps at 35 lb each")
    assert await read()==before and not paid
    await review.get_by_role("button",name="Confirm set",exact=True).click()
    await page.wait_for_function("async()=> (await RWDB.get('kv','active')).exercises[1].sets[1].done")
    per_hand=await read()
    assert per_hand[0]["exercises"][1]["loadBasis"]=="each"
    assert per_hand[0]["exercises"][1]["sets"][1]["w"]=="35"

    for mode in ("other-exercise","newer-other","unconfirmed","warmup","unknown-unit","wrong-unit","assisted","timed","one-sided","rest","unknown-basis","pain"):
        await seed(mode)
        before=await read()
        await type_request(short)
        await expect(reply).to_contain_text("On-device answer")
        await expect(reply).to_contain_text(re.compile(r"Nothing (?:was )?(?:changed|saved|logged)",re.I))
        await expect(review.get_by_role("button",name="Confirm set",exact=True)).to_have_count(0)
        assert await read()==before and not paid,mode

    await seed("stale")
    await type_request(short)
    await expect(review).to_contain_text("125 lb")
    await page.evaluate("""async()=>{
      const active=await RWDB.get('kv','active');
      active.exercises[1].sets[0].w='130';
      await RWDB.put('kv','active',active);
    }""")
    newer=await read()
    await review.get_by_role("button",name="Confirm set",exact=True).click()
    await expect(page.get_by_text("No set was logged.",exact=False)).to_be_visible()
    assert await read()==newer and not paid

    for private_question,hint in (
        (left, "Type the exact numbered side in Coach chat"),
        ("How much rest is left, and how much protein have I logged today?", "Use Coach text to check your rest timer"),
    ):
        await seed("quad-guided")
        await page.goto(BASE+"/#train")
        await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
        await page.get_by_label("Speak workout cues",exact=True).uncheck()
        await page.get_by_label("Ask how each completed exercise felt",exact=True).uncheck()
        await page.get_by_role("button",name="Start guided workout",exact=True).click()
        async def local_checkin(words):
            await page.get_by_role("button",name="Type check-in",exact=True).click()
            sheet=page.get_by_role("dialog",name="Coach check-in")
            await sheet.locator("#guideInput").fill(words)
            await sheet.get_by_role("button",name="Send",exact=True).click()
            await expect(sheet).to_have_count(0)
        before=await read()
        await local_checkin("Same weight, ten reps")
        await expect(guide_confirm).to_have_count(1)
        await local_checkin(private_question)
        await expect(status).to_contain_text(hint)
        # A subsequent answer cannot pick up the unrelated reviewed bench set.
        await local_checkin("confirm")
        await expect(guide_confirm).to_have_count(0)
        await expect(status).to_contain_text("Open the exact workout review")
        assert await read()==before and not paid

    for mode in ("guided","guided-handoff","guided-readback"):
        await seed(mode)
        await page.goto(BASE+"/#train")
        await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
        await page.get_by_label("Speak workout cues",exact=True).uncheck()
        await page.get_by_label("Ask how each completed exercise felt",exact=True).uncheck()
        await page.get_by_role("button",name="Start guided workout",exact=True).click()
        before=await read()
        await dictate(explicit)
        await expect(status).to_contain_text("Barbell bench press")
        await expect(status).to_contain_text("10 reps at 125 lb")
        await expect(status).to_contain_text("Confirm or cancel.")
        await expect(guide_confirm).to_have_count(1)
        assert await read()==before and not paid
        if mode=="guided":
            await dictate("confirm")
        else:
            await page.get_by_role("button",name="Talk to Coach",exact=True).first.click()
            panel=page.get_by_role("dialog")
            await expect(panel.locator("#liveCoachPending")).to_contain_text("10 reps at 125 lb")
            if mode=="guided-readback":
                field=panel.get_by_role("textbox",name="Command or question",exact=True)
                await field.fill("Machine distance so far")
                await panel.get_by_role("button",name="Send",exact=True).click()
                await expect(panel.locator("#liveCoachStatus")).to_contain_text("There’s no cardio machine")
                await expect(panel.locator("#liveCoachPending")).to_be_hidden()
            tap=panel.get_by_role("button",name="Tap to speak",exact=True)
            await tap.click()
            await page.evaluate("""()=>{
              const id=sameWeightMic.findLast(m=>m.type==='guidedListen').id;
              dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text:'confirm'}}));
            }""")
            if mode=="guided-readback":
                await expect(panel.locator("#liveCoachStatus")).to_contain_text("That was just a readback")
            else:
                await expect(panel.locator("#liveCoachStatus")).to_contain_text("10 reps at 125 lb")
            await expect(tap).to_be_enabled()
            assert not paid
            await panel.get_by_role("button",name="Close",exact=True).click()
        if mode=="guided-readback":
            assert await read()==before
        else:
            await check_one_saved(before)
    field=page.get_by_role("textbox",name="Message")
    first="First set done: eight reps at 135 pounds, this set felt hard, and I had two reps left"
    second="Second set done: eight reps at 135 pounds, this set felt hard, and I had two reps left"
    approve=review.get_by_role("button",name="Confirm set",exact=True)
    async def exact_four(before,idx,rir=2):
        await page.wait_for_function("async ([i,n])=>(await RWDB.get('kv','active')).exercises[1].sets[i].rir===n",arg=[idx,rir])
        after=await read()
        current=after[0]["exercises"][1]["sets"][idx]
        original=before[0]["exercises"][1]["sets"][idx]
        assert (current["done"],current["r"],current["w"],current["u"],type(current["rir"]),current["rir"]) == (True,"8","135","lb",int,rir)
        assert current["feedback"]["effort"]=="hard" and current["feedback"]["note"]=="This set felt hard"
        assert current["at"]>=before[0]["start"]
        before[0]["exercises"][1]["sets"][idx]=current
        delta={"restEnd":after[0]["restEnd"],"restFor":"Barbell bench press",
               "restSource":{"exercise":"bench","set":original["id"],"at":current["at"]}}
        assert 115000<=delta["restEnd"]-current["at"]<=121000
        before[0].update(delta)
        assert after==before, "only the exactly reviewed new row and its timer may change"

    for mode in ("invalid-bound","invalid-extra","stale","rollback","verified"):
        await seed("quad-first")
        before=await read()
        if mode.startswith("invalid"):
            words=first.replace("two reps left","eleven reps left") if mode=="invalid-bound" else first+" and change my program"
            await type_request(words)
            await expect(reply).to_contain_text("On-device answer")
            await expect(approve).to_have_count(0)
            assert await read()==before and not paid
            continue
        await type_request(first)
        for marker in ("Review set to log","Barbell bench press, set 1","8 reps at 135 lb",re.compile("hard",re.I),"2 reps in reserve"):
            await expect(review).to_contain_text(marker)
        await expect(approve).to_have_count(1)
        assert await read()==before and not before[0].get("restEnd") and not paid
        if mode=="stale":
            await page.evaluate("""async()=>{const w=await RWDB.get('kv','active');
              w.workoutNote='Other window’s newer note';await RWDB.put('kv','active',w);}
            """)
            competing=await read()
            await approve.click()
            await expect(reply).to_contain_text("Nothing was logged.")
            assert await read()==competing
        elif mode=="rollback":
            await page.evaluate("""()=>{
              const real=RWDB.compareAndPutActive;
              window.quadWrites=0;
              RWDB.compareAndPutActive=async()=>{RWDB.compareAndPutActive=real;quadWrites++;
                throw Error('fixture pre-commit rollback');};
            }""")
            await approve.click()
            await expect(review.get_by_role("status")).to_contain_text("The set wasn’t saved")
            assert await read()==before and await page.evaluate("()=>quadWrites")==1
            await review.get_by_role("button",name="Cancel",exact=True).click()
        else:
            await page.evaluate("""()=>{
              const real=RWDB.compareAndPutActive;
              window.quadWrites=0;
              RWDB.compareAndPutActive=(...args)=>{quadWrites++;return real(...args);};
            }""")
            await approve.click()
            await exact_four(before,0)
            assert await page.evaluate("()=>quadWrites")==1

    await seed("quad-guided")
    await page.goto(BASE+"/#train")
    await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
    await page.get_by_label("Speak workout cues",exact=True).uncheck()
    await page.get_by_label("Ask how each completed exercise felt",exact=True).uncheck()
    await page.get_by_role("button",name="Start guided workout",exact=True).click()
    before=await read()
    await dictate(second)
    for marker in ("Barbell bench press","8 reps at 135 pounds",re.compile("hard",re.I),"2 reps in reserve","Confirm or cancel."):
        await expect(status).to_contain_text(marker)
    await expect(guide_confirm).to_have_count(1)
    assert await read()==before and not before[0].get("restEnd") and not paid
    start_count=await page.evaluate("()=>sameWeightMic.filter(m=>m.type==='restStart').length")
    await page.evaluate("""()=>{
      const real=RWDB.compareAndPutActive;
      window.guidedRetryAttempts=0;
      RWDB.compareAndPutActive=async()=>{
        RWDB.compareAndPutActive=(...args)=>{guidedRetryAttempts++;return real(...args);};
        guidedRetryAttempts++;
        throw Error('fixture Guided pre-commit rollback');
      };
    }""")
    await dictate("confirm")
    retry=page.get_by_role("button",name="Retry saving set",exact=True)
    await expect(retry).to_be_visible()
    await expect(status).to_contain_text("2 reps in reserve")
    assert await read()==before and await page.evaluate("()=>guidedRetryAttempts")==1
    assert await page.evaluate("()=>sameWeightMic.filter(m=>m.type==='restStart').length")==start_count
    await dictate("yes")
    await expect(status).to_contain_text("Nothing was saved.")
    assert await read()==before and await page.evaluate("()=>guidedRetryAttempts")==1
    await retry.click()
    await exact_four(before,1)
    assert await page.evaluate("()=>guidedRetryAttempts")==2
    assert await page.evaluate("()=>sameWeightMic.filter(m=>m.type==='restStart').length")==start_count+1
    final_command=second.replace("two reps left","zero reps left")
    receipt=page.get_by_role("status",name="Saved set receipt",exact=True)
    async def prep_final():
        await seed("quad-final")
        await page.goto(BASE+"/#train")
        await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
        await page.get_by_label("Speak workout cues",exact=True).uncheck()
        await page.get_by_label("Ask how each completed exercise felt",exact=True).check()
        await page.get_by_role("button",name="Start guided workout",exact=True).click()
        prior=await read()
        assert len(prior[0]["exercises"][1]["sets"])==2
        await dictate(final_command)
        await expect(status).to_contain_text("0 reps in reserve")
        await expect(guide_confirm).to_have_count(1)
        await expect(receipt).not_to_be_visible()
        assert await read()==prior and not paid
        return prior
    for outcome in ("failed","stale","saved"):
        prior=await prep_final()
        if outcome=="failed":
            await page.evaluate("""()=>{
              const real=RWDB.compareAndPutActive;
              RWDB.compareAndPutActive=async()=>{RWDB.compareAndPutActive=real;throw Error('fixture pre-commit failure');};
            }""")
        elif outcome=="stale":
            await page.evaluate("""async()=>{
              const active=await RWDB.get('kv','active');
              active.workoutNote='Newer private note';await RWDB.put('kv','active',active);
            }""")
            prior=await read()
        listens=await page.evaluate("()=>sameWeightMic.filter(m=>m.type==='guidedListen').length")
        await guide_confirm.click()
        if outcome!="saved":
            if outcome=="failed":
                await expect(page.get_by_role("button",name="Retry saving set",exact=True)).to_be_visible()
            else:
                await expect(status).to_contain_text(re.compile("changed|expired",re.I))
            await expect(receipt).not_to_be_visible()
            assert await read()==prior
            continue
        await exact_four(prior,1,0)
        await expect(status).to_contain_text("How did that exercise feel overall?")
        await expect(page.locator(".toast")).not_to_be_visible(timeout=7000)
        await expect(receipt).to_be_visible()
        for marker in ("Logged Barbell bench press, set 2: 8 reps at 135 lb","Effort: Hard","Reps in reserve: 0"):
            await expect(receipt).to_contain_text(marker)
        await expect(status).to_contain_text("How did that exercise feel overall?")
        assert not (await read())[0]["exercises"][1].get("feedback")
        assert await page.evaluate("()=>sameWeightMic.filter(m=>m.type==='guidedListen').length")==listens and not paid
        await page.goto(BASE+"/#coach")
        await expect(receipt).not_to_be_visible()
        assert await read()==prior
    assert not paid and not errors,(paid,errors)
    await ctx.close()

async def timed_guided_review(browser):
    """A deliberate duration review cannot become an implied or partial save."""
    ctx=await browser.new_context(viewport={"width":390,"height":844},is_mobile=True,has_touch=True,service_workers="block")
    await ctx.add_init_script(UNFOLD)
    posted=[]
    async def route(r):
        if not r.request.url.startswith(BASE+"/"):
            return await r.abort()
        if r.request.url.endswith("/api/health"):
            return await r.fulfill(json={"ok":True,"ai":True,"provider":"openai","passcode":False})
        if r.request.method=="POST":
            posted.append(r.request.url)
            return await r.abort()
        return await r.continue_()
    await ctx.route("**/*",route)
    await ctx.add_init_script("""window.RW_NATIVE={guidedCoach:true}; window.timedBridge=[];
      window.ReactNativeWebView={postMessage:raw=>timedBridge.push(JSON.parse(raw))};""")
    page=await ctx.new_page()
    page.set_default_timeout(8000)
    errors=[]
    page.on("pageerror",lambda error:errors.append(str(error)))
    await page.goto(BASE+"/#today")
    await page.get_by_role("button",name="Start blank workout",exact=True).wait_for()
    await page.evaluate("""async()=>{
      const s=window.__rw.state.S;
      Object.assign(s.settings,{coachAutoApply:false,aiConsent:true,aiConsentProvider:'openai',guideAutoStart:false,guideSpoken:false,
        guideConfirmationMic:true,midWorkoutFeedback:true,guideEffort:true,guideEachSetFeedback:true,guidedWarmupOffer:false});
      await RWDB.put('kv','state',s);
      await RWDB.put('kv','active',{id:'timed-positive',name:'Timed practice',start:Date.now()-1000,swaps:[],
        exercises:[{uid:'plank',exId:'plank',name:'Plank',kind:'strength',timed:true,target:{sets:2,reps:'30',rest:30},
          sets:[{id:'timed-one',t:'n',done:false,sec:'',w:'',r:'',u:'lb'},
            {id:'timed-two',t:'n',done:false,sec:'',w:'',r:'',u:'lb'}]}]});
    }""")
    async def start():
        await page.goto(BASE+"/#train")
        await page.reload()
        await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
        await page.get_by_label("Speak workout cues",exact=True).uncheck()
        await page.get_by_label("Listen briefly after Coach asks for confirmation",exact=True).check()
        await page.get_by_role("button",name="Start guided workout",exact=True).click()
    await start()
    checkin=page.get_by_role("dialog",name="Coach check-in")
    status=page.locator("#guidedStatus")
    confirm=page.locator('[data-act="guideConfirm"]')
    read=lambda:page.evaluate("()=>Promise.all([RWDB.get('kv','active'),RWDB.all('sessions')])")
    async def tell(words):
        await page.get_by_role("button",name="Type check-in",exact=True).click()
        await checkin.get_by_role("textbox",name="Command or question").fill(words)
        await checkin.get_by_role("button",name="Send",exact=True).click()
    async def stage(words):
        await tell(words)
        await expect(status).to_contain_text("Plank, set 1: 45 seconds.")
        await expect(confirm).to_be_visible()

    baseline=await read()
    await tell("Second set done: 45 seconds")
    await expect(status).to_contain_text("doesn’t match the next unfinished timed set")
    await expect(confirm).to_have_count(0)
    assert await read()==baseline
    # A delayed preview from a departed Train visit must not return as a
    # new review, even if the athlete has already navigated back.
    await page.evaluate("""()=>{
      const original=RWDB.get;
      RWDB.get=(store,key)=>{
        if(store!=='kv'||key!=='active')return original(store,key);
        RWDB.get=original;
        return new Promise(resolve=>window.releaseTimedPreview=()=>resolve(original(store,key)));
      };
    }""")
    await tell("First set done: 45 seconds")
    await page.wait_for_function("()=>typeof window.releaseTimedPreview==='function'")
    async def leave_and_return():
        await page.goto(BASE+"/#progress")
        await page.evaluate("()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))")
        await page.goto(BASE+"/#train")
        await page.evaluate("()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))")
    await leave_and_return()
    await page.evaluate("()=>window.releaseTimedPreview()")
    await page.evaluate("()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))")
    await expect(confirm).to_have_count(0)
    assert await read()==baseline
    await stage("First set done: 45 seconds")
    await leave_and_return()
    await expect(confirm).to_have_count(0)
    assert await read()==baseline
    # A fresh review still works and the actual seconds remain a deliberate choice.
    await stage("First set done: 45 seconds")
    assert await read()==baseline
    await tell("yes")
    await expect(status).to_contain_text("Use Confirm on the timed set review.")
    await expect(confirm).to_be_visible()
    assert await read()==baseline

    # A different edit after review must never be overwritten by its old key.
    await page.evaluate("""async()=>{
      const active=await RWDB.get('kv','active');
      active.exercises[0].sets[0].sec='32';
      await RWDB.put('kv','active',active);
    }""")
    competing=await read()
    await confirm.click()
    await expect(confirm).to_have_count(0)
    await expect(status).not_to_contain_text("Saved Plank")
    assert await read()==competing
    await page.evaluate("active=>RWDB.put('kv','active',active)",baseline[0])
    await start()
    baseline=await read()

    # A failing storage write rolls back and does not leave a success or rest.
    await stage("First set done: 45 seconds")
    await page.evaluate("""()=>{
      window.timedOriginalWrite=RWDB.compareAndPutActive;
      RWDB.compareAndPutActive=async()=>{throw Error('fixture storage temporarily unavailable');};
    }""")
    await confirm.click()
    await expect(confirm).to_have_count(0)
    await expect(status).not_to_contain_text("Saved Plank")
    await page.evaluate("()=>RWDB.compareAndPutActive=timedOriginalWrite")
    assert await read()==baseline and not await page.evaluate("()=>window.__rw.restEnd()")

    # One explicit mock Voice check-in accepts dictated number words, but
    # cannot save without the exact confirmation button.
    await page.get_by_role("button",name="Voice check-in",exact=True).click()
    await page.evaluate("""()=>{
      const opened=timedBridge.findLast(m=>m.type==='guidedListen');
      if(!opened)throw Error('No deliberate guided listening window');
      dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id:opened.id,text:'First set done: forty-five seconds'}}));
    }""")
    await expect(confirm).to_be_visible()
    assert await read()==baseline
    await confirm.click()
    await expect(status).to_have_text("Saved Plank, set 1: 45 seconds.")
    saved=await read()
    saved_row=saved[0]["exercises"][0]["sets"][0]
    assert saved_row["id"]=="timed-one" and saved_row["done"] is True and str(saved_row["sec"])=="45",saved_row
    assert not saved_row.get("r") and not saved_row.get("w"),saved_row
    assert saved[0]["exercises"][0]["sets"][1]==baseline[0]["exercises"][0]["sets"][1] and saved[1]==baseline[1]
    assert await page.evaluate("()=>timedBridge.filter(x=>x.type==='guidedListen').length")==1
    assert not await page.evaluate("()=>timedBridge.some(x=>x.type==='guidedCue')")
    assert posted==[] and errors==[],(posted,errors)
    await ctx.close()

async def voiced_timed_hold_review(browser, *, mute_word=None):
    """Review and commit a measured set and its one-time rest together."""
    ctx=await browser.new_context(viewport={"width":390,"height":844},is_mobile=True,has_touch=True,
                                  service_workers="block",timezone_id="UTC")
    await ctx.add_init_script(UNFOLD)
    posted=[]
    async def local_only(route):
        request=route.request
        if not request.url.startswith(BASE+"/"):
            return await route.abort()
        if request.url.endswith("/api/health"):
            return await route.fulfill(json={"ok":True,"ai":False,"provider":"openai","passcode":False})
        if request.method=="POST":
            posted.append(request.url)
            return await route.abort()
        await route.continue_()
    await ctx.route("**/*",local_only)
    await ctx.add_init_script("""window.RW_NATIVE={guidedCoach:true};window.atomicRestBridge=[];
      window.ReactNativeWebView={postMessage:raw=>atomicRestBridge.push(JSON.parse(raw))};
      window.privateSetSpeech=[];
      window.SpeechSynthesisUtterance=class{constructor(text){this.text=text}};
      Object.defineProperty(window,'speechSynthesis',{value:{
        getVoices(){return [{name:'Installed Coach fixture',localService:true,lang:'en-US'}]},cancel(){},
        speak(u){privateSetSpeech.push(u.text);window.finishPrivateSummary=()=>u.onend?.();}
      }});""")
    page=await ctx.new_page()
    page.set_default_timeout(8000)
    await page.clock.set_fixed_time("2026-12-07T12:00:00Z")
    await page.goto(BASE+"/#today")
    await page.get_by_role("button",name="Start blank workout",exact=True).wait_for()
    await page.evaluate("""async()=>{
      const s=window.__rw.state.S,now=Date.now();
      Object.assign(s.settings,{coachAutoApply:false,aiConsent:true,aiConsentProvider:'openai',guideAutoStart:false,guideSpoken:false,
        midWorkoutFeedback:true,guideEffort:true,guideEachSetFeedback:true,guidedWarmupOffer:false,restDefault:30,automaticWorkoutReviews:false});
      await RWDB.put('kv','state',s);
      await RWDB.put('kv','active',{id:'voice-timed-hold',name:'Timed hold fixture',start:now-600000,swaps:[],
        exercises:[{uid:'plank',exId:'front-plank',name:'Front plank',kind:'time',
          target:{sets:2,reps:'30 sec',rest:0},sets:[
            {id:'first',t:'n',done:false,sec:''},{id:'second',t:'n',done:false,sec:''}]}]});
    }""")
    await page.goto(BASE+"/#train")
    await page.reload()
    await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
    await page.get_by_label("Speak workout cues",exact=True).check()
    await page.locator("#guideConfirmationMic").check()
    await page.get_by_label("Ask how each completed exercise felt",exact=True).uncheck()
    await page.evaluate("""()=>Object.assign(window.__rw.state.S.settings,
          {deviceVoiceFallback:true,deviceRoutineReadback:true})""")
    await page.get_by_role("button",name="Start guided workout",exact=True).click()
    checkin=page.get_by_role("dialog",name="Coach check-in")
    status=page.locator("#guidedStatus")
    confirm=page.locator('[data-act="guideConfirm"]')
    read=lambda:page.evaluate("()=>Promise.all([RWDB.get('kv','active'),RWDB.all('sessions')])")
    async def tell(text):
        await page.get_by_role("button",name="Type check-in",exact=True).click()
        await checkin.get_by_role("textbox",name="Command or question").fill(text)
        await checkin.get_by_role("button",name="Send",exact=True).click()
    baseline=await read()
    listens=lambda:page.evaluate("()=>atomicRestBridge.filter(x=>x.type==='guidedListen')")
    async def result(id,text):
        await page.evaluate("""([id,text])=>dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text}}))""",[id,text])
    async def request(n, *, shortcut=False):
        if shortcut:
            await page.evaluate("()=>dispatchEvent(new Event('rw-guided-wake'))")
        else:
            await page.get_by_role("button",name="Voice check-in",exact=True).click()
        await result((await listens())[-1]["id"],"First set done: forty-five seconds")
        await expect(confirm).to_be_visible()
        await page.wait_for_function("n=>privateSetSpeech.filter(x=>x.includes('45 seconds')).length===n",arg=n)
    if mute_word:
        await request(1)
        await page.evaluate("()=>window.finishPrivateSummary()")
        await page.wait_for_function("()=>atomicRestBridge.filter(x=>x.type==='guidedListen').length===2")
        first=(await listens())[-1]["id"]
        await result(first,"My music should stop listening")
        await expect(status).to_contain_text("Tap Confirm on the written review.")
        await expect(page.get_by_role("button",name="Mute microphone",exact=True)).to_be_visible()
        assert await read()==baseline
        await tell("cancel")
        await page.clock.set_fixed_time("2026-12-07T12:00:17Z")
        await request(2)
        await page.evaluate("()=>window.finishPrivateSummary()")
        await page.wait_for_function("()=>atomicRestBridge.filter(x=>x.type==='guidedListen').length===4")
        second=(await listens())[-1]["id"]
        await result(first,mute_word)
        await expect(page.get_by_role("button",name="Mute microphone",exact=True)).to_be_visible()
        await result(second,mute_word)
        await expect(page.get_by_role("button",name="Unmute microphone",exact=True)).to_be_visible()
        await expect(confirm).to_have_count(0)
        await page.wait_for_function("async()=> (await RWDB.get('kv','state')).settings.coachMicMuted===true")
        await result(second,"confirm this timed set")
        await page.evaluate("()=>dispatchEvent(new Event('rw-guided-wake'))")
        assert await read()==baseline and len(await listens())==4 and not posted,posted
        await ctx.close()
        return
    await request(1)
    assert len(await listens())==1 and await read()==baseline
    await result((await listens())[-1]["id"],"confirm this timed set")
    assert len(await listens())==1 and await read()==baseline
    await confirm.evaluate("button=>button.click()")
    assert await read()==baseline
    await page.evaluate("()=>window.finishPrivateSummary()")
    await page.wait_for_function("()=>atomicRestBridge.filter(x=>x.type==='guidedListen').length===2")
    await result((await listens())[-1]["id"],"yes")
    await tell("confirm this timed set")
    await expect(status).to_contain_text("Use the buttons on the exact timed set review.")
    assert await read()==baseline and len(await listens())==2
    await tell("cancel")
    await page.clock.set_fixed_time("2026-12-07T12:00:17Z")
    await request(2)
    await page.evaluate("()=>window.finishPrivateSummary()")
    await page.wait_for_function("()=>atomicRestBridge.filter(x=>x.type==='guidedListen').length===4")
    await page.evaluate("""()=>{
      const write=RWDB.compareAndPutActive;
      RWDB.compareAndPutActive=(...args)=>{
        RWDB.compareAndPutActive=write;
        return new Promise(resolve=>window.releaseTimedApproval=()=>resolve(write(...args)));
      };
    }""")
    await result((await listens())[-1]["id"],"confirm this timed set")
    await page.wait_for_function("()=>typeof window.releaseTimedApproval==='function'")
    await page.goto(BASE+"/#progress")
    await page.evaluate("()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))")
    await page.goto(BASE+"/#train")
    await page.evaluate("()=>window.releaseTimedApproval()")
    await expect(status).to_contain_text("Check Plan before trying again.")
    assert await read()==baseline

    await page.clock.set_fixed_time("2026-12-07T12:00:34Z")
    await request(3,shortcut=True)
    await page.evaluate("()=>window.finishPrivateSummary()")
    await page.wait_for_function("()=>atomicRestBridge.filter(x=>x.type==='guidedListen').length===6")
    id=(await listens())[-1]["id"]
    await result("old","confirm this timed set")
    assert await read()==baseline
    await result(id,"confirm this timed set")
    await result(id,"confirm this timed set")
    await expect(status).to_contain_text("Saved Front plank, set 1: 45 seconds.")
    stored=await read()
    first,second=stored[0]["exercises"][0]["sets"]
    assert first["id"]=="first" and first["sec"]=="45" and first["done"] is True and not first.get("r"),first
    assert second==baseline[0]["exercises"][0]["sets"][1] and stored[1]==baseline[1]
    assert len(await listens())==6 and not posted,posted
    await ctx.close()

async def numbered_set_once_rest(browser,*,spoken=False,incomplete_flow=None,retry_hint=None,plain_save_failure=None):
    """Review and commit a measured set and its one-time rest together."""
    ctx=await browser.new_context(viewport={"width":390,"height":844},is_mobile=True,has_touch=True,
                                  service_workers="block",timezone_id="UTC")
    await ctx.add_init_script(UNFOLD)
    posted=[]
    async def local_only(route):
        request=route.request
        if not request.url.startswith(BASE+"/"):
            return await route.abort()
        if request.url.endswith("/api/health"):
            return await route.fulfill(json={"ok":True,"ai":not spoken,"provider":"openai","passcode":False})
        if request.method=="POST":
            posted.append(request.url)
            return await route.abort()
        await route.continue_()
    await ctx.route("**/*",local_only)
    await ctx.add_init_script("""window.RW_NATIVE={guidedCoach:true};window.atomicRestBridge=[];
      window.ReactNativeWebView={postMessage:raw=>atomicRestBridge.push(JSON.parse(raw))};
      window.privateSetSpeech=[];
      window.SpeechSynthesisUtterance=class{constructor(text){this.text=text}};
      Object.defineProperty(window,'speechSynthesis',{value:{
        getVoices(){return [{name:'Installed Coach fixture',localService:true,lang:'en-US'}]},cancel(){},
        speak(u){privateSetSpeech.push(u.text);window.finishPrivateSummary=()=>u.onend?.();}
      }});""")
    page=await ctx.new_page()
    page.set_default_timeout(8000)
    await page.clock.set_fixed_time("2026-12-07T12:00:00Z")
    await page.goto(BASE+"/#today")
    await page.get_by_role("button",name="Start blank workout",exact=True).wait_for()
    await page.evaluate("""async()=>{
      const s=window.__rw.state.S,now=Date.now();
      Object.assign(s.settings,{coachAutoApply:false,aiConsent:true,aiConsentProvider:'openai',guideAutoStart:false,guideSpoken:false,
        midWorkoutFeedback:true,guideEffort:true,guideEachSetFeedback:true,guidedWarmupOffer:false,restDefault:30,automaticWorkoutReviews:false});
      await RWDB.put('kv','state',s);
      await RWDB.put('kv','active',{id:'numbered-set-rest',name:'One-time rest fixture',start:now-600000,swaps:[],
        exercises:[{uid:'bench',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',
          target:{sets:3,reps:'8',rest:30},sets:[
            {id:'first',t:'n',done:true,at:now-60000,r:'8',w:'130',u:'lb'},
            {id:'second',t:'n',done:false,r:'',w:'',u:'lb'},
            {id:'third',t:'n',done:false,r:'',w:'',u:'lb'}]}]});
    }""")
    await page.goto(BASE+"/#train")
    await page.reload()
    await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
    await page.get_by_label("Speak workout cues",exact=True).set_checked(spoken)
    if spoken:
        await page.locator("#guideConfirmationMic").check()
        await page.get_by_label("Ask how each completed exercise felt",exact=True).uncheck()
        await page.evaluate("""()=>Object.assign(window.__rw.state.S.settings,
          {deviceVoiceFallback:true,deviceRoutineReadback:true})""")
    await page.get_by_role("button",name="Start guided workout",exact=True).click()
    checkin=page.get_by_role("dialog",name="Coach check-in")
    status=page.locator("#guidedStatus")
    confirm=page.locator('[data-act="guideConfirm"]')
    read=lambda:page.evaluate("()=>Promise.all([RWDB.get('kv','active'),RWDB.all('sessions')])")
    rest_events=lambda:page.evaluate("()=>atomicRestBridge.filter(x=>x.type==='restStart')")
    async def tell(text):
        await page.get_by_role("button",name="Type check-in",exact=True).click()
        await checkin.get_by_role("textbox",name="Command or question").fill(text)
        await checkin.get_by_role("button",name="Send",exact=True).click()
    command="Second set done: 7 reps at 135 pounds, then rest for 90 seconds"
    async def review():
        await tell(command)
        for phrase in ("Barbell bench press","set 2","7 reps","135", "90-second rest timer"):
            await expect(status).to_contain_text(phrase)
        await expect(confirm).to_be_visible()

    baseline=await read()
    if spoken:
        async def request(text):
            await page.evaluate("""text=>{
              dispatchEvent(new Event('rw-guided-wake'));
              const start=atomicRestBridge.findLast(x=>x.type==='guidedListen');
              dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id:start.id,text}}));
            }""",text)
        listens=lambda:page.evaluate("()=>atomicRestBridge.filter(x=>x.type==='guidedListen')")
        if plain_save_failure:
            async def native_reply(id,text):
                await page.evaluate("""([id,text])=>dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text}}))""",[id,text])
            await request("Second set done: seven reps at 135 pounds")
            await expect(confirm).to_be_visible()
            await page.wait_for_function("()=>privateSetSpeech.some(x=>x.includes('135'))")
            await page.evaluate("""mode=>{
              const put=RWDB.compareAndPutActive;window.affectedWriteAttempts=0;window.stalledFollowupReads=0;
              RWDB.compareAndPutActive=async(...args)=>{
                if(++affectedWriteAttempts===1){
                  if(mode==="committed")await put(...args);
                  if(mode==="hung-readback"){
                    const get=RWDB.get;
                    RWDB.get=(store,key)=>{
                      if(store==="kv"&&key==="active"){
                        RWDB.get=get;
                        stalledFollowupReads++;
                        return new Promise(()=>{});
                      }
                      return get(store,key);
                    };
                  }
                  throw Error("fixture unavailable acknowledgement");
                }
                return put(...args);
              };
            }""",plain_save_failure)
            await page.evaluate("()=>window.finishPrivateSummary()")
            await page.wait_for_function("()=>atomicRestBridge.filter(m=>m.type==='guidedListen').length===2")
            confirmation=(await listens())[-1]["id"]
            await native_reply(confirmation,"confirm")
            if plain_save_failure!="unchanged":
                await expect(status).to_contain_text("I couldn’t verify the set save")
                await expect(status).to_contain_text("Check Plan before logging it again")
            else:
                await expect(status).to_contain_text("The set wasn’t saved")
                await expect(status).to_contain_text("Start a fresh check-in")
            await expect(confirm).to_have_count(0)
            await native_reply(confirmation,"confirm")
            assert await page.evaluate("()=>affectedWriteAttempts")==1
            assert len(await listens())==2 and not await rest_events()
            assert await page.evaluate("()=>stalledFollowupReads")==int(plain_save_failure=="hung-readback")
            stored=await read()
            if plain_save_failure=="committed":
                rows=stored[0]["exercises"][0]["sets"]
                assert rows[1]["done"] and (rows[1]["r"],rows[1]["w"],rows[1]["u"])==("7","135","lb")
                assert rows[::2]==baseline[0]["exercises"][0]["sets"][::2] and stored[1]==baseline[1]
            else:
                assert stored==baseline
            assert not await page.evaluate("()=>privateSetSpeech.some(x=>/^(Set saved|Set logged|I couldn’t verify|Retry saving)/i.test(x))")
            assert not posted,posted
            await ctx.close()
            print("PASS ordinary spoken save acknowledgement:",plain_save_failure)
            return
        if retry_hint:
            async def native_reply(id,text):
                await page.evaluate("""([id,text])=>dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text}}))""",[id,text])
            quad="Second set done: seven reps at 135 pounds, this set felt hard, and I had zero reps left"
            if retry_hint=="typed":
                await tell(quad)
            else:
                await request(quad)
                await page.wait_for_function("()=>privateSetSpeech.some(x=>x.includes('0 reps in reserve'))")
            await expect(confirm).to_be_visible()
            await page.evaluate("""uncertain=>{
              const original=RWDB.compareAndPutActive;window.retryCalls=0;
              RWDB.compareAndPutActive=async(...args)=>{
                if(++retryCalls===1){
                  if(uncertain)await original(...args);
                  throw Error('fixture lost write acknowledgement');
                }
                return original(...args);
              };
            }""",retry_hint=="uncertain")
            if retry_hint=="typed":
                await confirm.click()
            else:
                await page.evaluate("()=>window.finishPrivateSummary()")
                await page.wait_for_function("()=>atomicRestBridge.filter(x=>x.type==='guidedListen').length===2")
                await native_reply((await listens())[-1]["id"],"confirm")
            if retry_hint=="uncertain":
                await expect(status).to_contain_text("I couldn’t verify the save")
                await expect(page.get_by_role("button",name="Retry saving set",exact=True)).to_have_count(0)
                assert await page.evaluate("()=>retryCalls")==1 and len(await listens())==2
                assert (await read())[0]["exercises"][0]["sets"][1]["rir"]==0
                assert not await page.evaluate("()=>privateSetSpeech.some(x=>x.includes('say confirm to retry')||x.includes('I couldn’t verify'))")
                assert not posted,posted
                await ctx.close()
                return
            await expect(page.get_by_role("button",name="Retry saving set",exact=True)).to_be_visible()
            assert await read()==baseline and not await rest_events()
            assert await page.evaluate("()=>retryCalls")==1
            if retry_hint=="typed":
                assert not await page.evaluate("()=>privateSetSpeech.some(x=>x.includes('say confirm to retry'))")
                await page.get_by_role("button",name="Retry saving set",exact=True).click()
            else:
                await page.wait_for_function("()=>privateSetSpeech.some(x=>x.includes('say confirm to retry'))",timeout=2500)
                assert await page.evaluate("()=>privateSetSpeech.find(x=>x.includes('say confirm to retry'))")==(
                  "The set wasn’t saved. Use your Guided Shortcut and say confirm to retry.")
                assert len(await listens())==2
                await page.evaluate("()=>window.finishPrivateSummary()")
                await request("yes")
                await expect(status).to_contain_text("Nothing was saved.")
                assert await read()==baseline and await page.evaluate("()=>retryCalls")==1
                stale=(await listens())[-1]["id"]
                await page.evaluate("()=>dispatchEvent(new Event('rw-guided-wake'))")
                fresh=(await listens())[-1]["id"]
                assert fresh!=stale
                await native_reply(stale,"confirm")
                assert await read()==baseline
                await native_reply(fresh,"confirm")
                await native_reply(fresh,"confirm")
            await page.wait_for_function("async()=> (await RWDB.get('kv','active')).exercises[0].sets[1].rir===0")
            stored=await read()
            rows=stored[0]["exercises"][0]["sets"]
            assert (rows[1]["r"],rows[1]["w"],rows[1]["feedback"]["effort"],rows[1]["rir"])==("7","135","hard",0)
            assert rows[::2]==baseline[0]["exercises"][0]["sets"][::2] and stored[1]==baseline[1]
            assert await page.evaluate("()=>retryCalls")==2 and [m["seconds"] for m in await rest_events()]==[30]
            assert not posted,posted
            await ctx.close()
            return
        if incomplete_flow:
            if incomplete_flow=="opted-out":
                await page.evaluate("()=>window.__rw.state.S.settings.deviceRoutineReadback=false")
            await page.evaluate("""()=>dispatchEvent(new CustomEvent('rw-guided-result',
              {detail:{id:'stale',text:'Second set done: seven reps'}}))""")
            assert not await listens() and await read()==baseline
            await request("Second set done: seven reps")
            await expect(status).to_contain_text("Give the actual reps and weight")
            assert await read()==baseline and len(await listens())==1
            await expect(confirm).to_have_count(0)
            if incomplete_flow=="opted-out":
                assert not await page.evaluate("()=>privateSetSpeech.some(x=>x.includes('report the entire set again'))")
                assert not posted and await rest_events()==[]
                await ctx.close()
                return
            await page.wait_for_function("()=>privateSetSpeech.some(x=>x.includes('report the entire set again'))",timeout=2500)
            clarification=await page.evaluate("()=>privateSetSpeech.find(x=>x.includes('report the entire set again'))")
            assert "bench" not in clarification.lower() and "seven" not in clarification.lower() and "135" not in clarification
            await page.evaluate("()=>window.finishPrivateSummary()")
            assert len(await listens())==1 and await read()==baseline
            await request(command)
            await expect(confirm).to_be_visible()
            await page.wait_for_function("()=>privateSetSpeech.some(x=>x.includes('90-second rest timer'))")
            assert len(await listens())==2 and await read()==baseline
            await page.evaluate("()=>window.finishPrivateSummary()")
            await page.wait_for_function("()=>atomicRestBridge.filter(x=>x.type==='guidedListen').length===3")
            await page.evaluate("""()=>{
              const [old,,now]=atomicRestBridge.filter(x=>x.type==='guidedListen');
              const reply=id=>dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text:'confirm this set and rest'}}));
              reply(old.id);reply(now.id);reply(now.id);
            }""")
            await expect(status).to_contain_text("Started one 90-second rest timer")
            stored=await read()
            rows=stored[0]["exercises"][0]["sets"]
            assert (rows[1]["r"],rows[1]["w"],rows[1]["done"])==("7","135",True)
            assert rows[::2]==baseline[0]["exercises"][0]["sets"][::2] and stored[1]==baseline[1]
            assert [m["seconds"] for m in await rest_events()]==[90] and not posted,posted
            await ctx.close()
            return
        await request(command)
        await expect(confirm).to_be_visible()
        await page.wait_for_function("()=>privateSetSpeech.some(x=>x.includes('90-second rest timer'))")
        assert len(await listens())==1 and await read()==baseline and await rest_events()==[]
        # A second Shortcut cannot bypass the still-playing private summary.
        await page.evaluate("()=>dispatchEvent(new Event('rw-guided-wake'))")
        assert len(await listens())==1
        await page.evaluate("()=>window.finishPrivateSummary()")
        await page.wait_for_function("()=>atomicRestBridge.filter(x=>x.type==='guidedListen').length===2")
        op=(await listens())[-1]
        await page.evaluate("""id=>dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text:'yes'}}))""",op["id"])
        await expect(status).to_contain_text("Nothing was logged or started")
        await tell("confirm this set and rest")
        assert await read()==baseline and await rest_events()==[]
        await tell("cancel")
        await request("Second set done: seven reps at one hundred thirty-five pounds, then rest for ninety seconds")
        await page.wait_for_function("()=>privateSetSpeech.filter(x=>x.includes('90-second rest timer')).length===2")
        await page.evaluate("()=>window.finishPrivateSummary()")
        await page.wait_for_function("()=>atomicRestBridge.filter(x=>x.type==='guidedListen').length===4")
        op=(await listens())[-1]
        await page.evaluate("""id=>{
          const reply=id=>dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text:'confirm this set and rest'}}));
          reply('unmatched');reply(id);reply(id);
        }""",op["id"])
        await expect(status).to_contain_text("Started one 90-second rest timer")
        stored=await read()
        row=stored[0]["exercises"][0]["sets"][1]
        assert (row["r"],row["w"],row["done"])==("7","135",True)
        assert stored[0]["restEnd"]==row["at"]+90000 and stored[0]["restSource"]["set"]=="second"
        assert stored[0]["exercises"][0]["sets"][::2]==baseline[0]["exercises"][0]["sets"][::2]
        await page.wait_for_function("()=>privateSetSpeech.includes('Set saved. Your rest timer is running.')")
        assert len(await listens())==4 and [m["seconds"] for m in await rest_events()]==[90]
        assert stored[1]==baseline[1] and not posted,posted
        await ctx.close()
        return
    await tell("I did 7 reps at 135 pounds")
    await expect(confirm).to_be_visible()
    await tell("Skip the rest timer and log 8 reps at 135 pounds")
    await expect(status).to_contain_text("Review the rest timer and the set separately.")
    await expect(confirm).to_have_count(0)
    await tell("Yes")
    await expect(status).to_contain_text("Open the exact workout review")
    assert await read()==baseline and await rest_events()==[] and posted==[]
    assert not await page.evaluate("()=>atomicRestBridge.some(x=>x.type==='guidedListen')")
    await tell("Second set done: 7 reps at 135 pounds, then rest for 90")
    await expect(status).to_contain_text("Give one exact set and 5 to 300 whole seconds of rest")
    await expect(confirm).to_have_count(0)
    assert await read()==baseline and await rest_events()==[] and posted==[]
    await tell("Third set done: 7 reps at 135 pounds, then rest for 90 seconds")
    await expect(status).to_contain_text("doesn’t match")
    await expect(confirm).to_have_count(0)
    assert await read()==baseline and await rest_events()==[] and posted==[]

    await review()
    await tell("confirm")
    await expect(status).to_contain_text("Tap Confirm on the set and rest review")
    await expect(confirm).to_be_visible()
    assert await read()==baseline and await rest_events()==[]
    assert not await page.evaluate("()=>window.__rw.restEnd()")
    await page.evaluate("""()=>{
      window.initialSetRestWriter=RWDB.compareAndPutActive;
      RWDB.compareAndPutActive=async()=>false;
    }""")
    await confirm.click()
    await expect(confirm).to_have_count(0)
    await expect(status).not_to_contain_text("Saved Barbell bench press")
    assert await read()==baseline and await rest_events()==[]
    assert not await page.evaluate("()=>window.__rw.restEnd()")
    await page.evaluate("()=>RWDB.compareAndPutActive=initialSetRestWriter")

    await review()
    await page.evaluate("""()=>{
      window.setRestSaveEntered=false;
      RWDB.compareAndPutActive=async(...args)=>{
        window.setRestSaveEntered=true;
        await new Promise(resolve=>window.releaseSetRestSave=resolve);
        return initialSetRestWriter(...args);
      };
    }""")
    await confirm.click()
    await page.wait_for_function("()=>setRestSaveEntered")
    assert await read()==baseline and await rest_events()==[] and posted==[]
    assert not await page.evaluate("()=>window.__rw.restEnd()"),"uncommitted rest must not be visible to the ticker"
    await page.evaluate("()=>releaseSetRestSave()")
    await page.wait_for_function("async()=>(await RWDB.get('kv','active'))?.exercises[0].sets[1].done===true")
    await page.wait_for_function("()=>atomicRestBridge.filter(x=>x.type==='restStart').length===1")
    after=await read()
    exercise,=after[0]["exercises"]
    first,second,third=exercise["sets"]
    assert (second["id"],second["done"],second["r"],second["w"],second["u"])==("second",True,"7","135","lb"),second
    assert first==baseline[0]["exercises"][0]["sets"][0] and third==baseline[0]["exercises"][0]["sets"][2]
    assert exercise["target"]==baseline[0]["exercises"][0]["target"] and exercise["target"]["rest"]==30
    assert after[0]["restEnd"]-second["at"]==90_000 and await page.evaluate("()=>window.__rw.restEnd()")==after[0]["restEnd"]
    assert after[0]["restSource"]=={"exercise":"bench","set":"second","at":second["at"]}
    assert [event["seconds"] for event in await rest_events()]==[90]
    await page.evaluate("()=>RWDB.compareAndPutActive=initialSetRestWriter")
    await expect(status).to_contain_text("How did that set feel?")
    assert after[1]==baseline[1] and posted==[]
    await page.get_by_role("button",name="Mute microphone",exact=True).click()
    async def feedback(words):
        await page.get_by_role("button",name="Type check-in",exact=True).click()
        await checkin.get_by_role("textbox",name="Workout feedback").fill(words)
        await checkin.get_by_role("button",name="Save check-in",exact=True).click()
    await feedback("I did 8 reps at 135 pounds; skip the rest timer")
    await expect(status).to_contain_text("Review the rest timer and the set separately.")
    assert await read()==after, "the compound must not become input to the exact feedback target"
    await feedback("skip")
    await tell("Skip the rest timer")
    await expect(confirm).to_be_visible()
    await confirm.click()
    await page.wait_for_function("async()=> (await RWDB.get('kv','active')).restEnd===0")
    cleared=await read()
    assert cleared[0]["exercises"]==after[0]["exercises"]
    await tell("I did 8 reps at 135 pounds")
    await expect(confirm).to_be_visible()
    assert await read()==cleared
    await confirm.click()
    await page.wait_for_function("async()=> (await RWDB.get('kv','active')).exercises[0].sets[2].done===true")
    final=await read()
    assert final[0]["exercises"][0]["sets"][:2]==[first,second]
    assert str(final[0]["exercises"][0]["sets"][2]["r"])=="8",final
    assert final[1]==baseline[1]
    assert not posted and not await page.evaluate("()=>atomicRestBridge.some(x=>x.type==='guidedListen')")

    # Reuse the exact same fixture geometry without carrying its completed
    # rows, muted mic or rest into the four-part approved action.
    await page.evaluate("""async workout=>{
      const s=await RWDB.get('kv','state');
      Object.assign(s.settings,{coachAutoApply:false,midWorkoutFeedback:true,guideEffort:true,guideEachSetFeedback:true,guideConfirmationMic:false,guideSpoken:false,coachMicMuted:false});
      await RWDB.put('kv','state',s);
      await RWDB.put('kv','active',{...workout,id:'numbered-set-with-effort-reserve-and-rest'});
    }""",baseline[0])
    await page.reload()
    await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
    await page.get_by_label("Speak workout cues",exact=True).uncheck()
    await page.get_by_label("Ask how each completed exercise felt",exact=True).check()
    await page.get_by_role("button",name="Start guided workout",exact=True).click()
    baseline_all=await read()
    await page.evaluate("""()=>{
      const save=RWDB.compareAndPutActive;
      window.approvedSetRestWrites=0;
      RWDB.compareAndPutActive=async(expected,draft)=>{
        const wrote=await save(expected,draft);
        if(wrote&&draft?.id==='numbered-set-with-effort-reserve-and-rest'&&draft.exercises[0].sets[1].done)
          approvedSetRestWrites++;
        return wrote;
      };
    }""")
    full="Second set done: 7 reps at 135 pounds, this set felt hard, and I had zero reps left, then rest for 90 seconds"
    await tell(full)
    for phrase in ("Barbell bench press","set 2","7 reps","135","felt hard","0 reps in reserve","90-second rest timer"):
        await expect(status).to_contain_text(phrase)
    await expect(confirm).to_be_visible()
    assert await read()==baseline_all and await rest_events()==[] and posted==[]
    assert not await page.evaluate("()=>window.__rw.restEnd()||approvedSetRestWrites")
    await tell("Yes")
    await expect(status).to_contain_text("Tap Confirm on the set and rest review")
    await expect(confirm).to_be_visible()
    assert await read()==baseline_all and await rest_events()==[] and posted==[]
    assert not await page.evaluate("()=>window.__rw.restEnd()||approvedSetRestWrites")
    await confirm.click()
    await page.wait_for_function("()=>approvedSetRestWrites===1")
    await expect(confirm).to_have_count(0)
    await expect(status).to_contain_text("Started one 90-second rest timer.")
    await expect(status).not_to_contain_text("How did that set feel?")
    saved_all=await read()
    recorded=saved_all[0]["exercises"][0]["sets"][1]
    assert (recorded["id"],recorded["done"],recorded["r"],recorded["w"],recorded["u"])==("second",True,"7","135","lb")
    assert recorded["feedback"]["effort"]=="hard" and type(recorded["rir"]) is int and recorded["rir"]==0
    assert saved_all[0]["exercises"][0]["sets"][0]==baseline_all[0]["exercises"][0]["sets"][0]
    assert saved_all[0]["exercises"][0]["sets"][2]==baseline_all[0]["exercises"][0]["sets"][2]
    assert saved_all[0]["exercises"][0]["target"]==baseline_all[0]["exercises"][0]["target"]
    assert saved_all[0]["restEnd"]-recorded["at"]==90_000
    assert saved_all[0]["restSource"]=={"exercise":"bench","set":"second","at":recorded["at"]}
    await page.wait_for_function("()=>atomicRestBridge.filter(m=>m.type==='restStart').length===1")
    assert [event["seconds"] for event in await rest_events()]==[90]
    assert await page.evaluate("()=>approvedSetRestWrites")==1 and saved_all[1]==baseline_all[1]
    assert not posted and not await page.evaluate("()=>atomicRestBridge.some(x=>x.type==='guidedListen')")
    await ctx.close()

async def current_pain_is_not_retroactive_feedback(browser):
    ctx=await browser.new_context(viewport={"width":390,"height":844},is_mobile=True,has_touch=True,service_workers="block")
    await ctx.add_init_script(UNFOLD)
    unexpected=[]
    async def local(route):
        url=route.request.url
        if not url.startswith(BASE+"/") or route.request.method!="GET":
            unexpected.append((route.request.method,url))
            return await route.abort()
        if url.endswith("/api/health"):
            return await route.fulfill(json={"ok":True,"ai":False,"passcode":False})
        await route.continue_()
    await ctx.route("**/*",local)
    page=await ctx.new_page()
    errors=[]
    page.on("pageerror",lambda e:errors.append(str(e)))
    await page.goto(BASE+"/#train")
    await page.wait_for_function("()=>!!window.__rw?.state.S")
    await page.evaluate("""async()=>{
      const s=await RWDB.get('kv','state') ?? window.__rw.state.S;
      Object.assign(s.settings,{coachAutoApply:false,aiConsent:false,guideSpoken:false,guideEffort:false,guideAutoStart:false,guidedWarmupOffer:false});
      await RWDB.put('kv','state',s);
      const now=Date.now();
      await RWDB.put('kv','active',{id:'current-pain-target',name:'Local check-in fixture',start:now-300000,swaps:[],
        exercises:[
          {uid:'already-benched',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',role:'main',
            target:{sets:1,reps:'8',rest:30},sets:[{id:'past-bench',t:'n',r:'8',w:'135',u:'lb',done:true,at:now-45000}]},
          {uid:'next-squat',exId:'barbell-back-squat',name:'Barbell back squat',kind:'strength',role:'main',
            target:{sets:1,reps:'5',rest:30},sets:[{id:'pending-squat',t:'n',r:'',w:'',u:'lb',done:false}]}
        ]});
    }""")
    await page.reload()
    await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
    await page.get_by_label("Speak workout cues",exact=True).uncheck()
    await page.get_by_label("Ask how each completed exercise felt",exact=True).uncheck()
    await page.get_by_role("button",name="Start guided workout",exact=True).click()
    read=lambda:page.evaluate("()=>Promise.all([RWDB.get('kv','active'),RWDB.all('sessions')])")
    before=await read()
    status=page.locator("#guidedStatus")
    confirm=page.locator('[data-act="guideConfirm"]')
    async def say(words):
        await page.get_by_role("button",name="Type check-in",exact=True).click()
        checkin=page.get_by_role("dialog",name="Coach check-in")
        await checkin.locator("#guideInput").fill(words)
        await checkin.get_by_role("button",name="Send",exact=True).click()
        await expect(checkin).to_have_count(0)

    async def caution():
        await say("My knee hurts")
        await expect(status).to_contain_text("Stop the movement if it hurts")
        await expect(status).to_contain_text("Nothing was logged")
        await expect(confirm).to_have_count(0)
        assert await read()==before

    await caution()
    await say("First set done: five reps at 95 pounds")
    await expect(confirm).to_be_visible()
    await expect(status).to_contain_text("Barbell back squat")
    assert await read()==before
    await caution()
    await say("yes")
    await expect(confirm).to_have_count(0)
    assert await read()==before, "an unrelated yes after a safety note cannot log the squat or edit the bench"
    await page.goto(BASE+"/#coach")
    field=page.locator("#coachIn")
    await field.fill("My knee hurts")
    await field.press("Enter")
    reply=page.locator("#chat .msg.a").last
    for marker in ("Stop the movement if it hurts","Nothing was logged"):
        await expect(reply).to_contain_text(marker)
    await expect(page.locator('[data-act="coachChangeConfirm"]')).to_have_count(0)
    assert await read()==before
    assert not unexpected and not errors,(unexpected,errors)
    await ctx.close()


async def guided_exact_assistance(browser, *, spoken=False):
    """Explicit, opt-in assisted reps cannot be confused with lifted weight."""
    ctx=await browser.new_context(viewport={"width":390,"height":844},has_touch=True,is_mobile=True,service_workers="block")
    await ctx.add_init_script(UNFOLD)
    blocked=[]
    async def local(route):
        url=route.request.url
        if not url.startswith(BASE+"/") or route.request.method!="GET":
            blocked.append((route.request.method,url))
            return await route.abort()
        if url.endswith("/api/health"):
            return await route.fulfill(json={"ok":True,"ai":not spoken,"provider":"openai","passcode":False})
        return await route.continue_()
    await ctx.route("**/*",local)
    await ctx.add_init_script("""window.assistanceBridge=[];
      window.RW_NATIVE={guidedCoach:true,platform:'ios'};
      window.ReactNativeWebView={postMessage:raw=>assistanceBridge.push(JSON.parse(raw))};""")
    if spoken:
        await ctx.add_init_script("""window.assistedSpeech=[];
          window.SpeechSynthesisUtterance=class{constructor(text){this.text=text}};
          Object.defineProperty(window,'speechSynthesis',{value:{
            getVoices(){return [{name:'Installed assisted fixture',localService:true,lang:'en-US'}]},cancel(){},
            speak(u){assistedSpeech.push(u.text);window.endAssistedSummary=()=>u.onend?.();}
          }});""")
    page=await ctx.new_page()
    page.set_default_timeout(8000)
    await page.clock.install()
    await page.goto(BASE+"/#train")
    await page.wait_for_function("()=>!!window.__rw?.state.S")
    await page.evaluate("""async()=>{
      const s=(await RWDB.get('kv','state'))??window.__rw.state.S,now=Date.now();
      Object.assign(s.settings,{coachAutoApply:false,aiConsent:true,aiConsentProvider:'openai',units:'lb',guideAutoStart:false,
        guideSpoken:false,guideEffort:false,guideConfirmationMic:false,automaticWorkoutReviews:false,
        readinessCheckIn:false,guidedWarmupOffer:false,announceRecords:false});
      await RWDB.put('kv','state',s);
      const set=id=>({id,t:'n',done:false,w:'',r:'',u:'lb'});
      await RWDB.put('kv','active',{id:'assistance-proof',name:'Assistance fixture',start:now-120000,swaps:[],
        exercises:[{uid:'assist',exId:'pull-up',name:'Assisted pull-up',kind:'strength',assisted:true,
          target:{sets:2,reps:'8',rest:120},sets:[set('exact-assist'),set('another-assist')]}]});
    }""")
    await page.reload()
    await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
    await page.get_by_label("Speak workout cues",exact=True).set_checked(spoken)
    if spoken:
        await page.locator("#guideConfirmationMic").check()
        await page.evaluate("""()=>Object.assign(window.__rw.state.S.settings,
          {deviceVoiceFallback:true,deviceRoutineReadback:true})""")
    await page.get_by_label("Ask how each completed exercise felt",exact=True).uncheck()
    await page.get_by_role("button",name="Start guided workout",exact=True).click()
    async def say(words):
        await page.get_by_role("button",name="Type check-in",exact=True).click()
        dialog=page.get_by_role("dialog",name="Coach check-in")
        await dialog.locator("#guideInput").fill(words)
        await dialog.get_by_role("button",name="Send",exact=True).click()
        await expect(dialog).to_have_count(0)
    read=lambda:page.evaluate("()=>RWDB.get('kv','active')")
    baseline=await read()
    status=page.locator("#guidedStatus")
    confirm=page.locator('[data-act="guideConfirm"]')
    exact="Set 1 done: 8 reps with 40 pounds of assistance"
    if spoken:
        listens=lambda:page.evaluate("()=>assistanceBridge.filter(x=>x.type==='guidedListen')")
        async def result(id,text):
            await page.evaluate("""([id,text])=>dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text}}))""",[id,text])
        async def review(n):
            await page.get_by_role("button",name="Voice check-in",exact=True).click()
            await result((await listens())[-1]["id"],exact)
            await expect(confirm).to_be_visible()
            await page.wait_for_function("n=>assistedSpeech.filter(x=>x.includes('40 lb of assistance')).length===n",arg=n)
            await result((await listens())[-1]["id"],"confirm this assisted set")
            assert len(await listens())==2*n-1 and await read()==baseline
            await page.evaluate("()=>window.endAssistedSummary()")
            await page.wait_for_function("n=>assistanceBridge.filter(x=>x.type==='guidedListen').length===2*n",arg=n)
            return (await listens())[-1]["id"]
        first=await review(1)
        await result(first,"yes")
        await say("confirm this assisted set")
        await expect(status).to_contain_text("Use the buttons on the exact assisted set review")
        await confirm.evaluate("button=>button.click()")
        assert await read()==baseline
        await say("cancel")
        await page.clock.run_for(17000)
        stale=await review(2)
        await page.evaluate("""()=>{
          const put=RWDB.compareAndPutActive;
          RWDB.compareAndPutActive=(...args)=>{
            RWDB.compareAndPutActive=put;
            return new Promise(resolve=>window.releaseAssistance=()=>resolve(put(...args)));
          };
        }""")
        await result(stale,"confirm this assisted set")
        await page.wait_for_function("()=>typeof window.releaseAssistance==='function'")
        await page.get_by_role("button",name="Mute microphone",exact=True).click()
        await page.evaluate("()=>window.releaseAssistance()")
        await expect(status).to_contain_text("Nothing was logged")
        assert await read()==baseline
        await page.get_by_role("button",name="Unmute microphone",exact=True).click()
        await page.clock.run_for(17000)
        final=await review(3)
        await result(stale,"confirm this assisted set")
        assert await read()==baseline
        await result(final,"confirm this assisted set")
        await result(final,"confirm this assisted set")
    else:
        await say(exact)
        await expect(status).to_contain_text("8 reps with 40 lb of assistance")
        await expect(confirm).to_be_visible()
        assert await read()==baseline
        await confirm.evaluate("element=>element.click()")
        assert await read()==baseline
        await say("yes")
        await expect(status).to_contain_text("Tap Confirm on the assistance review")
        assert await read()==baseline
        await say("cancel")
        await expect(confirm).to_have_count(0)
        for words in ("Set 2 done: 8 reps with 40 pounds of assistance",
                      "Set 1 done: 8 reps with 40 kilograms of assistance",
                      "First set done: 8 reps at 40 pounds","I did 8 reps",
                      "first set done, eight reps with forty pounds assistance",
                      "first set done, eight reps with forty pounds of assistance and rest for thirty seconds"):
            await say(words)
            await expect(status).to_contain_text("Nothing was logged")
            await expect(confirm).to_have_count(0)
            assert await read()==baseline
        assert await page.evaluate("()=>assistanceBridge.filter(x=>x.type==='guidedListen').length")==0
        # Preserve the existing echo window instead of making assistance bypass it.
        await page.clock.run_for(16000)
        await page.get_by_role("button",name="Voice check-in",exact=True).click()
        await page.evaluate("""text=>{
          const request=assistanceBridge.findLast(x=>x.type==='guidedListen');
          if(!request)throw Error('Missing explicit dictation request');
          dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id:request.id,text}}));
        }""","first set done, eight reps with forty pounds of assistance")
        await expect(confirm).to_be_visible()
        assert await read()==baseline
        await confirm.click()
    await expect(status).to_contain_text("Logged Assisted pull-up, set 1: 8 reps with 40 lb of assistance")
    after=await read()
    row=after["exercises"][0]["sets"][0]
    assert (row["id"],row["done"],row["r"],row["w"],row["u"])==("exact-assist",True,"8","40","lb")
    assert after["exercises"][0]["sets"][1]==baseline["exercises"][0]["sets"][1]
    await say(exact)
    await expect(status).to_contain_text("Nothing was logged")
    assert await read()==after
    assert await page.evaluate("()=>assistanceBridge.filter(x=>x.type==='guidedListen').length")==(6 if spoken else 1)
    if spoken:
        assert await page.evaluate("()=>assistanceBridge.filter(x=>x.type==='restStart').map(x=>x.seconds)")==[120]
    await page.reload()
    assert await read()==after
    await _finish_tap(page, page.locator('[data-act="finishW"]').first)
    await expect(page.get_by_role("heading",name="Workout complete",exact=True)).to_be_visible()
    session=await page.evaluate("()=>RWDB.get('sessions','assistance-proof')")
    assert session["volumeLb"]==0 and session["prs"]==[] and session["exercises"][0]["sets"]==[row]
    await page.get_by_role("link",name="View session",exact=True).click()
    await page.get_by_role("button",name="Share workout",exact=True).click()
    assert "assisted by 40 lb" in await page.locator("#shareText").input_value()
    assert not blocked,blocked
    await ctx.close()

async def guided_superset_set_order(browser, voice_case=None):
    """Typed Guided reviews alternate two supported adjacent lifts, one rested pair at a time."""
    ctx=await browser.new_context(viewport={"width":390,"height":844},is_mobile=True,has_touch=True,service_workers="block")
    await ctx.add_init_script(UNFOLD)
    unexpected=[]
    selected_failures=[]
    async def local(route):
        url=route.request.url
        if voice_case=="selected-failure" and url==BASE+"/api/guided-voice":
            selected_failures.append(route.request.post_data_json)
            return await route.fulfill(status=503,json={"error":"fixture selected voice unavailable"})
        if not url.startswith(BASE+"/") or route.request.method!="GET":
            unexpected.append((route.request.method,url))
            return await route.abort()
        if url.endswith("/api/health"):
            return await route.fulfill(json={"ok":True,"ai":voice_case=="selected-failure","passcode":False,"provider":"openai"})
        await route.continue_()
    await ctx.route("**/*",local)
    await ctx.add_init_script("""window.supersetBridge=[];window.pairedSpeech=[];window.pairedVoice=true;window.pairedBusy=false;window.pairedCancels=0;window.pairedPlayers=[];
      window.Audio=new Proxy(window.Audio,{construct(C,args){const a=new C(...args);pairedPlayers.push(a);return a;}});
      window.SpeechSynthesisUtterance=class{constructor(text){this.text=text}};
      Object.defineProperty(window,'speechSynthesis',{value:{get speaking(){return pairedBusy},getVoices(){return pairedVoice?[{name:'Fixture local',localService:true,lang:'en-US'}]:[]},cancel(){pairedCancels++},
        speak(u){pairedSpeech.push(u.text);queueMicrotask(()=>u.onend?.())}}});
      window.RW_NATIVE={guidedCoach:true,platform:'ios'};
      window.ReactNativeWebView={postMessage:json=>supersetBridge.push(JSON.parse(json))};""")
    page=await ctx.new_page()
    errors=[]
    page.on("pageerror",lambda e:errors.append(str(e)))
    await page.clock.install()
    await page.goto(BASE+"/#train")
    await page.wait_for_function("()=>!!window.__rw?.state.S")
    async def setup(out_of_order=False, shape="paired"):
        await page.evaluate("""async ([invalid,voiceCase,shape])=>{
          const s=await RWDB.get('kv','state') ?? window.__rw.state.S;
          Object.assign(s.settings,{coachAutoApply:false,aiConsent:false,guideAutoStart:false,guideSpoken:false,guideEffort:false,
            guidedWarmupOffer:false,guideConfirmationMic:!!voiceCase,deviceRoutineReadback:voiceCase&&voiceCase!=="off",deviceVoiceFallback:voiceCase!=="off"});
          if(voiceCase==='selected-failure'){
            Object.assign(s.settings,{coachAutoApply:false,aiConsent:true,aiConsentProvider:'openai',deviceRoutineReadback:false,deviceVoiceFallback:true});
            s.voiceEngine='coral';
          }
          await RWDB.put('kv','state',s);
          const now=Date.now(),set=id=>({id,t:'n',done:false,r:'',w:'',u:'lb'});
          const a=[set('a1'),set('a2')];
          if(invalid) a.forEach((row,i)=>Object.assign(row,{done:true,r:'8',w:'85',at:now-70000+1000*i}));
          const active={id:invalid?'superset-invalid':'superset-exact',
            name:'Paired strength fixture',start:now-180000,swaps:[],exercises:[
              {uid:'A',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',role:'main',group:'paired',
                target:{sets:2,reps:'8',rest:20},sets:a},
              {uid:'B',exId:voiceCase==='custom'?'c-private-row':'barbell-bent-over-row',name:voiceCase==='custom'?'Private journal marker':'Barbell bent-over row',kind:'strength',role:'main',group:'paired',
                target:{sets:2,reps:'8',rest:40},sets:[set('b1'),set('b2')]}
            ]};
          if(shape!=="paired") active.exercises.forEach(e=>delete e.group);
          if(shape==="sided"){
            active.exercises[0].sides=true;
            active.exercises[0].sets[0].side="L";active.exercises[0].sets[1].side="R";
          }
          await RWDB.put('kv','active',active);
        }""",[out_of_order,voice_case,shape])
        await page.reload()
        await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
        await page.get_by_label("Speak workout cues",exact=True).set_checked(bool(voice_case))
        await page.get_by_label("Ask how each completed exercise felt",exact=True).uncheck()
        await page.get_by_role("button",name="Start guided workout",exact=True).click()

    read=lambda:page.evaluate("()=>Promise.all([RWDB.get('kv','active'),RWDB.all('sessions')])")
    bridge=lambda:page.evaluate("()=>supersetBridge.filter(m=>['restStart','guidedListen'].includes(m.type))")
    status=page.locator("#guidedStatus")
    confirm=page.locator('[data-act="guideConfirm"]')
    async def input_set(text="I did 8 reps at 95 pounds"):
        await page.get_by_role("button",name="Type check-in",exact=True).click()
        checkin=page.get_by_role("dialog",name="Coach check-in")
        await checkin.locator("#guideInput").fill(text)
        await checkin.get_by_role("button",name="Send",exact=True).click()
        await expect(checkin).to_have_count(0)

    async def log(which,index,name):
        before=await read()
        events=await bridge()
        await input_set()
        await expect(status).to_contain_text(f"{name}, set {index+1}: 8 reps at 95 pounds")
        await expect(confirm).to_be_visible()
        assert await read()==before and await bridge()==events
        await confirm.click()
        await page.wait_for_function("async ([ei,si])=>(await RWDB.get('kv','active')).exercises[ei].sets[si].done",arg=[which,index])
        after=await read()
        for ei,(old,made) in enumerate(zip(before[0]["exercises"],after[0]["exercises"])):
            for si,(original,saved) in enumerate(zip(old["sets"],made["sets"])):
                if (ei,si)==(which,index):
                    assert (saved["id"],saved["r"],saved["w"],saved["u"],saved["done"])==(original["id"],"8","95","lb",True)
                else:
                    assert saved==original
            assert made["target"]==old["target"]
        assert after[1]==before[1]
        return after[0]

    if voice_case:
        await setup()
        await page.clock.run_for(400)
        if voice_case=="selected-failure":
            initial=await read()
            ids=lambda:page.evaluate("()=>supersetBridge.filter(m=>m.type==='guidedListen').map(m=>m.id)")
            async def fresh(text):
                count=len(await ids())
                await page.evaluate("()=>dispatchEvent(new Event('rw-guided-wake'))")
                await page.wait_for_function("n=>supersetBridge.filter(m=>m.type==='guidedListen').length===n",arg=count+1)
                await page.evaluate("([id,text])=>dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text}}))",[(await ids())[-1],text])
            await page.evaluate("()=>pairedSpeech.length=0")
            await fresh("I did 8 reps at 95 pounds")
            await expect(confirm).to_be_visible()
            await expect(status).to_contain_text("Nothing was saved yet.")
            assert len(await ids())==1 and await read()==initial and await page.evaluate("()=>pairedSpeech")==[]
            assert any(x["voice"]=="coral" and "95 pounds" in x["text"] for x in selected_failures)
            await fresh("confirm")
            await page.wait_for_function("async()=> (await RWDB.get('kv','active')).exercises[0].sets[0].done===true")
            finished=await read()
            assert finished[0]["exercises"][0]["sets"][0]["w"]=="95" and finished[0]["exercises"][1]==initial[0]["exercises"][1]
            assert len(await ids())==2 and not await page.evaluate("()=>pairedSpeech")
            assert await page.evaluate("()=>window.__rw.state.S.voiceEngine")=="coral"
            assert not unexpected and not errors
            await ctx.close()
            print("PASS selected voice failure leaves an exact written review, no unauthorized phone speech/mic, fresh explicit confirmation saves once")
            return
        peer=None
        if voice_case=="music":
            import wave
            buffer=io.BytesIO()
            with wave.open(buffer,"wb") as wav:
                wav.setparams((1,2,8000,0,"NONE","not compressed"))
                wav.writeframes(bytes(2*8000*45))
            await page.get_by_role("button",name="Workout music",exact=True).click()
            music=page.get_by_role("dialog",name="Workout music",exact=True)
            await music.locator("#rwAudioFile").set_input_files({"name":"Paired fixture.wav","mimeType":"audio/wav","buffer":buffer.getvalue()})
            await music.get_by_role("button",name="Play",exact=True).click()
            await expect(music.get_by_role("status")).to_have_text("Playing: Paired fixture.wav")
            await music.get_by_role("button",name="Done",exact=True).click()
        if voice_case=="peer":
            peer=await ctx.new_page()
            await peer.goto(BASE+"/#settings/coach")
            await expect(peer.locator("#deviceRoutineReadback")).to_be_checked()
            await page.bring_to_front()
        ids=lambda:page.evaluate("()=>supersetBridge.filter(m=>m.type==='guidedListen').map(m=>m.id)")
        async def say(id,words):
            await page.evaluate("([id,text])=>dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text}}))",[id,words])
        async def go_pair(index):
            before=await read()
            count=len(await ids())
            expected_captures=2
            if voice_case=="typed-origin":
                await input_set()
                expected_captures=1
            else:
                await page.evaluate("()=>dispatchEvent(new Event('rw-guided-wake'))")
                await page.wait_for_function("n=>supersetBridge.filter(m=>m.type==='guidedListen').length===n",arg=count+1)
                wake=(await ids())[-1]
                await say(wake,"I did 8 reps at 95 pounds")
            if voice_case=="off":
                await expect(confirm).to_be_visible()
                await page.evaluate("()=>dispatchEvent(new Event('rw-guided-wake'))")
            await page.wait_for_function("n=>supersetBridge.filter(m=>m.type==='guidedListen').length===n",arg=count+expected_captures)
            confirm_id=(await ids())[-1]
            await page.evaluate("()=>pairedSpeech.length=0")
            if voice_case in ("cancel-normal","cancel-nevermind"):
                await say(confirm_id,"cancel" if voice_case=="cancel-normal" else "never mind")
                await expect(status).to_contain_text("Set review canceled. Nothing was saved.")
                await expect(confirm).to_have_count(0)
                await say(confirm_id,"confirm")
                assert await read()==before and len(await ids())==count+expected_captures
                await page.evaluate("()=>dispatchEvent(new Event('rw-guided-wake'))")
                await page.wait_for_function("n=>supersetBridge.filter(m=>m.type==='guidedListen').length===n",arg=count+expected_captures+1)
                await say((await ids())[-1],"confirm")
                await page.clock.run_for(300)
                assert await read()==before and len(await ids())==count+expected_captures+1
                return
            if voice_case=="interrupted-partial":
                await page.evaluate("""id=>dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text:"confirm",
                  notice:"Voice check-in was interrupted. Try again or type it."}}))""",confirm_id)
                await expect(status).to_contain_text("Nothing was saved.")
                await expect(status).to_contain_text("repeat the current review")
                await say(confirm_id,"confirm")
                assert await read()==before and len(await ids())==count+expected_captures
                await expect(confirm).to_be_visible()
                await page.evaluate("()=>dispatchEvent(new Event('rw-guided-wake'))")
                await page.wait_for_function("n=>supersetBridge.filter(m=>m.type==='guidedListen').length===n",arg=count+expected_captures+1)
                await say((await ids())[-1],"yes")
                await expect(status).to_contain_text("Say confirm or use the review buttons. Nothing was saved.")
                assert await read()==before and len(await ids())==count+expected_captures+1
                await expect(confirm).to_be_visible()
                await page.evaluate("()=>dispatchEvent(new Event('rw-guided-wake'))")
                await page.wait_for_function("n=>supersetBridge.filter(m=>m.type==='guidedListen').length===n",arg=count+expected_captures+2)
                await say((await ids())[-1],"confirm")
                await page.wait_for_function("async i=>(await RWDB.get('kv','active')).exercises[0].sets[i].done",arg=index)
                return await read()
            if voice_case in ("repeat", "repeat-busy", "repeat-off", "repeat-muted", "repeat-stale", "repeat-expired", "repeat-route", "repeat-native-timeout", "repeat-web-timeout"):
                if voice_case=="repeat-web-timeout":
                    await page.clock.run_for(18300)
                else:
                    notice="Mic off. Check in again when you’re ready." if voice_case=="repeat-native-timeout" else "Voice check-in was interrupted. Try again or type it."
                    await page.evaluate("([id,notice])=>dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,notice}}))",[confirm_id,notice])
                if voice_case in ("repeat-native-timeout","repeat-web-timeout"):
                    await expect(status).to_contain_text("Mic off. Nothing was saved.")
                    await expect(status).to_contain_text("repeat the current review")
                    assert len(await ids())==count+expected_captures,"timeout must not reopen the microphone"
                    assert not await page.evaluate("()=>pairedSpeech")
                else:
                    await expect(status).to_contain_text("interrupted")
                    await expect(status).to_contain_text("Nothing was saved.")
                await say(confirm_id,"confirm")
                assert await read()==before
                if voice_case=="repeat-expired":
                    await page.clock.fast_forward(91_000)
                if voice_case=="repeat-route":
                    await page.evaluate("()=>location.hash='#today'")
                    await expect(status).to_have_count(0)
                    await page.evaluate("()=>location.hash='#train'")
                    await expect(status).to_be_visible()
                await page.evaluate("()=>dispatchEvent(new Event('rw-guided-wake'))")
                expected_captures+=1
                await page.wait_for_function("n=>supersetBridge.filter(m=>m.type==='guidedListen').length===n",arg=count+expected_captures)
                repetition=(await ids())[-1]
                if voice_case=="repeat-busy":
                    await page.evaluate("()=>pairedBusy=true")
                if voice_case in ("repeat-off","repeat-muted","repeat-stale","repeat-expired","repeat-route"):
                    await page.evaluate("""async mode=>{
                      if(mode==="repeat-stale"){
                        const current=await RWDB.get('kv','active'); current.exercises[0].sets[0].w='99';
                        await RWDB.put('kv','active',current);
                      }else{
                        const s=await RWDB.get('kv','state');
                        s.settings[mode==="repeat-off"?"deviceRoutineReadback":"coachMicMuted"]=mode==="repeat-muted";
                        await RWDB.put('kv','state',s);
                      }
                    }""",voice_case)
                untouched=await read()
                cancels=await page.evaluate("()=>pairedCancels")
                await say(repetition,"repeat the current review")
                if voice_case in ("repeat","repeat-busy","repeat-native-timeout","repeat-web-timeout"):
                    await expect(status).to_contain_text("Reviewed: 8 reps at 95 pounds.")
                elif voice_case=="repeat-off":
                    await expect(status).to_contain_text("The exact review is still on screen.")
                else:
                    await expect(status).to_contain_text("Nothing was logged.")
                if voice_case in ("repeat","repeat-native-timeout","repeat-web-timeout"):
                    await page.wait_for_function("()=>pairedSpeech.length===1")
                else:
                    await page.clock.run_for(700)
                assert await page.evaluate("()=>pairedSpeech")==(["Reviewed: 8 reps at 95 pounds."] if voice_case in ("repeat","repeat-native-timeout","repeat-web-timeout") else [])
                assert await page.evaluate("()=>pairedCancels")==cancels
                await say(repetition,"confirm")
                assert await read()==untouched and len(await ids())==count+expected_captures
                if voice_case not in ("repeat","repeat-native-timeout","repeat-web-timeout"):
                    return
                await page.evaluate("()=>pairedSpeech.length=0")
                await page.evaluate("()=>dispatchEvent(new Event('rw-guided-wake'))")
                expected_captures+=1
                await page.wait_for_function("n=>supersetBridge.filter(m=>m.type==='guidedListen').length===n",arg=count+expected_captures)
                confirm_id=(await ids())[-1]
            if voice_case=="unavailable":
                await page.evaluate("()=>pairedVoice=false")
            if voice_case=="busy":
                await page.evaluate("()=>pairedBusy=true")
            if voice_case=="music":
                await page.evaluate("""()=>{
                  const audio=window.pairedPlayer=pairedPlayers.find(a=>a.src.startsWith('blob:'));
                  audio.currentTime=7;
                  window.pairedMedia={src:audio.src,events:[]};
                  for(const event of ['pause','play','ended'])audio.addEventListener(event,()=>pairedMedia.events.push(event));
                }""")
                await page.wait_for_function("()=>!pairedPlayer.paused&&pairedPlayer.currentTime>=7")
            cancel_count=await page.evaluate("()=>pairedCancels")
            if peer:
                # Hold only the actual post-commit durable next-row check.
                await page.evaluate("""()=>{
                  const get=RWDB.get;
                  RWDB.get=(store,key)=>get(store,key).then(value=>{
                    if(store==='kv'&&key==='active'&&value?.exercises[0].sets[0].done){
                      RWDB.get=get;
                      return new Promise(done=>window.releasePairedCheck=()=>done(value));
                    }
                    return value;
                  });
                }""")
            assert await read()==before
            await say(confirm_id,"confirm")
            if peer:
                await page.wait_for_function("()=>typeof window.releasePairedCheck==='function'")
                await peer.locator("#deviceRoutineReadback").uncheck()
                await peer.wait_for_function("async()=> (await RWDB.get('kv','state')).settings.deviceRoutineReadback===false")
                await page.evaluate("()=>releasePairedCheck()")
            await page.wait_for_function("async i=>(await RWDB.get('kv','active')).exercises[0].sets[i].done",arg=index)
            await page.clock.run_for(450)
            actual=await read()
            await expect(status).to_contain_text("Next up,")
            heard=await page.evaluate("()=>pairedSpeech")
            if voice_case in ("normal","repeat"):
                assert heard==[f"Set logged. Next lifting set: Barbell bent-over row, set {index+1}."],heard
            elif voice_case in ("repeat-native-timeout","repeat-web-timeout"):
                assert heard in (["Set logged."],[f"Set logged. Next lifting set: Barbell bent-over row, set {index+1}."]),heard
                assert actual[0]["exercises"][0]["sets"][index]["w"]=="95"
                assert actual[0]["exercises"][0]["sets"][index]["r"]=="8"
            elif voice_case in ("busy","music","peer"):
                assert heard==[] and await page.evaluate("()=>pairedCancels")==cancel_count,heard
            else:
                assert heard in ([],["Set logged."]),heard
            if voice_case=="music":
                assert await page.evaluate("()=>!pairedPlayer.paused&&pairedPlayer.src===pairedMedia.src&&pairedPlayer.currentTime>=7&&pairedMedia.events.length===0")
            await say(confirm_id,"confirm")
            assert len(await ids())==count+expected_captures and await read()==actual
            assert actual[1]==before[1] and actual[0]["exercises"][1]==before[0]["exercises"][1]
            assert not actual[0].get("restEnd") and not errors and not unexpected
        await go_pair(0)
        assert not errors and not unexpected
        if voice_case=="normal":
            n=len(await ids())
            await page.evaluate("()=>dispatchEvent(new Event('rw-guided-wake'))")
            await page.wait_for_function("n=>supersetBridge.filter(m=>m.type==='guidedListen').length===n",arg=n+1)
            await say((await ids())[-1],"I did 8 reps at 80 pounds")
            await page.wait_for_function("n=>supersetBridge.filter(m=>m.type==='guidedListen').length===n",arg=n+2)
            await page.evaluate("()=>pairedSpeech.length=0")
            await say((await ids())[-1],"confirm")
            await page.wait_for_function("async()=> (await RWDB.get('kv','active')).exercises[1].sets[0].done")
            await page.clock.run_for(400)
            pair=await read()
            assert pair[0]["restEnd"]>0 and pair[0]["restSource"]["set"]=="b1"
            assert not any("Next lifting set" in x for x in await page.evaluate("()=>pairedSpeech"))
            await page.clock.fast_forward(pair[0]["restEnd"]-await page.evaluate("()=>Date.now()")+450)
            await page.wait_for_function("()=>!window.__rw.restEnd()")
            await go_pair(1)
        await ctx.close()
        print(f"PASS exact no-rest superset voice handoff: {voice_case}")
        return

    await setup()
    before=await read()
    await input_set("Add another set")
    await expect(status).to_contain_text("both exercises")
    await expect(confirm).to_have_count(0)
    assert await read()==before and await bridge()==[]
    first=await log(0,0,"Barbell bench press")
    assert not first.get("restEnd") and await bridge()==[]
    paired=await log(1,0,"Barbell bent-over row")
    b1=paired["exercises"][1]["sets"][0]
    assert paired["restEnd"]==b1["at"]+40000
    assert paired["restSource"]=={"exercise":"B","set":"b1","at":b1["at"]}
    events=await bridge()
    assert len(events)==1 and (events[0]["type"],events[0]["seconds"])==("restStart",40),events
    now=await page.evaluate("()=>Date.now()")
    await page.clock.fast_forward(paired["restEnd"]-now+250)
    await page.wait_for_function("()=>!window.__rw.restEnd()")
    await log(0,1,"Barbell bench press")
    assert await bridge()==events
    await log(1,1,"Barbell bent-over row")
    assert not any(event["type"]=="guidedListen" for event in await bridge())

    await setup(out_of_order=True)
    before=await read()
    await input_set()
    await expect(status).to_contain_text("Nothing was logged")
    await expect(status).not_to_contain_text("All planned sets are logged")
    await expect(confirm).to_have_count(0)
    assert await read()==before and await bridge()==[]
    await setup(shape="sided")
    before=await read()
    await input_set("Add another set")
    await expect(status).to_contain_text("both sides")
    await expect(confirm).to_have_count(0)
    assert await read()==before and await bridge()==[]

    await setup(shape="ordinary")
    before=await read()
    await input_set("Add another set")
    await expect(status).to_contain_text("Add a set to Barbell bench press?")
    await expect(confirm).to_be_visible()
    assert await read()==before
    await confirm.click()
    await expect(status).to_contain_text("Added a set to Barbell bench press.")
    after=await read()
    assert len(after[0]["exercises"][0]["sets"])==3
    assert after[0]["exercises"][0]["sets"][:2]==before[0]["exercises"][0]["sets"]
    assert after[0]["exercises"][1]==before[0]["exercises"][1] and after[1]==before[1] and await bridge()==[]
    assert not unexpected and not errors,(unexpected,errors)
    await ctx.close()
    print("PASS Guided adding a set protects paired and sided rows and saves one ordinary set.")


async def written_preview_is_not_spoken_echo(browser):
    """An exact new mic window can repeat its own canceled written set review."""
    ctx=await browser.new_context(viewport={"width":390,"height":844},is_mobile=True,service_workers="block")
    await ctx.add_init_script(UNFOLD)
    posts=[]
    async def local(r):
        if not r.request.url.startswith(BASE+"/") or r.request.method!="GET":
            posts.append(r.request.url)
            return await r.abort()
        if r.request.url.endswith("/api/health"):
            return await r.fulfill(json={"ok":True,"ai":True,"provider":"openai","passcode":False})
        await r.continue_()
    await ctx.route("**/*",local)
    await ctx.add_init_script("""window.echoBridge=[];window.RW_NATIVE={guidedCoach:true};
      window.ReactNativeWebView={postMessage:m=>echoBridge.push(JSON.parse(m))};
      window.echoResult=(id,text)=>dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text}}));""")
    page=await ctx.new_page()
    errors=[];page.on("pageerror",lambda e:errors.append(str(e)))
    await page.goto(BASE+"/#train")
    await page.wait_for_function("()=>!!window.__rw?.state.S")
    await page.evaluate("""async()=>{
      const s=window.__rw.state.S;
      Object.assign(s.settings,{coachAutoApply:false,units:'lb',aiConsent:true,aiConsentProvider:'openai',
        guideAutoStart:false,guideSpoken:false,guideEffort:false,guidedWarmupOffer:false});
      await RWDB.put('kv','state',s);
      await RWDB.put('kv','active',{id:'written-echo',name:'Silent Coach',start:Date.now()-60000,swaps:[],
        exercises:[{uid:'bench',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',
          target:{sets:2,reps:'8',rest:30},sets:[{id:'a',t:'n',u:'lb',done:false},{id:'b',t:'n',u:'lb',done:false}]}]});
    }""")
    await page.reload()
    await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
    await page.get_by_label("Speak workout cues",exact=True).uncheck()
    await page.get_by_label("Ask how each completed exercise felt",exact=True).uncheck()
    await page.get_by_role("button",name="Start guided workout",exact=True).click()
    now=await page.evaluate("()=>new Date().toISOString()")
    await page.clock.install(time=now)
    confirm=page.locator('[data-act="guideConfirm"]')
    status=page.locator("#guidedStatus")
    read=lambda:page.evaluate("()=>Promise.all([RWDB.get('kv','active'),RWDB.all('sessions')])")
    text="8 reps at 135 pounds"
    async def open_voice():
        count=await page.evaluate("()=>echoBridge.filter(m=>m.type==='guidedListen').length")
        await page.get_by_role("button",name="Voice check-in",exact=True).click()
        await page.wait_for_function("n=>echoBridge.filter(m=>m.type==='guidedListen').length>n",arg=count)
        return await page.evaluate("()=>echoBridge.findLast(m=>m.type==='guidedListen').id")
    async def emit(token):
        await page.evaluate("([id,text])=>echoResult(id,text)",[token,text])

    original=await read()
    first=await open_voice()
    await emit(first)
    await expect(status).to_contain_text("Barbell bench press, 8 reps at 135 pounds")
    await expect(confirm).to_be_visible()
    await page.locator('[data-act="guideCancel"]').click()
    assert await read()==original
    await page.clock.fast_forward(3000)
    second=await open_voice()
    assert second!=first
    await emit(first)
    await expect(confirm).to_have_count(0)
    assert await read()==original
    await emit(second)
    await expect(status).to_contain_text("Barbell bench press, 8 reps at 135 pounds")
    await expect(confirm).to_be_visible()
    assert await read()==original and not posts
    await confirm.click()
    await page.wait_for_function("async()=> (await RWDB.get('kv','active')).exercises[0].sets[0].done===true")
    saved=await read()
    row=saved[0]["exercises"][0]["sets"][0]
    assert (row["id"],row["r"],row["w"],row["u"])==("a","8","135","lb")
    assert saved[0]["exercises"][0]["sets"][1]==original[0]["exercises"][0]["sets"][1] and saved[1]==original[1]
    assert not posts and not errors,(posts,errors)
    assert await page.evaluate("()=>!echoBridge.some(m=>m.type==='guidedCue')")
    await ctx.close()


async def main():
    async with async_playwright() as p:
        browser=await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        await built_in_front_plank(browser)
        await scheduled_hollow_hold(browser)
        await timed_guided_review(browser)
        await voiced_timed_hold_review(browser)
        await voiced_timed_hold_review(browser,mute_word="stop listening")
        await voiced_timed_hold_review(browser,mute_word="mute my microphone")
        await current_pain_is_not_retroactive_feedback(browser)
        await guided_superset_set_order(browser)
        for voice_case in ("normal","off","custom","unavailable","busy","music","peer","typed-origin","selected-failure"):
            await guided_superset_set_order(browser,voice_case)
        for mode in ("repeat","repeat-busy","repeat-off","repeat-muted","repeat-stale","repeat-expired","repeat-route","repeat-native-timeout","repeat-web-timeout"):
            await guided_superset_set_order(browser,mode)
        ctx=await browser.new_context(viewport={"width":390,"height":844},is_mobile=True,has_touch=True)
        await ctx.add_init_script(UNFOLD)
        paid=[]
        async def route(r):
            if not r.request.url.startswith(BASE+"/"):
                return await r.abort()
            if r.request.url.endswith("/api/health"):
                return await r.fulfill(json={"ok":True,"ai":True,"provider":"openai","passcode":False})
            if any(r.request.url.endswith("/api/"+p) for p in ("ai","live-coach","voice","guided-voice")):
                paid.append(r.request.url)
                return await r.abort()
            await r.continue_()
        await ctx.route("**/*",route)
        page=await ctx.new_page()
        errors=[]
        page.on("pageerror",lambda error:errors.append(str(error)))
        await page.goto(BASE+"/#today")
        await page.get_by_role("button",name="Start blank workout",exact=True).click()
        await page.get_by_role("button",name="Add exercise",exact=True).click()
        await page.locator("#pickSafe").uncheck()
        await page.locator("#pickQ").fill("Barbell bench press")
        await page.locator('#pickList [data-pick="barbell-bench-press"]').first.click()
        await page.get_by_role("button",name="Add set",exact=True).click()
        await page.goto(BASE+"/#coach")
        # This part checks the set and rest reviews themselves, so routine changes ask first here.
        await page.evaluate("async()=>{const s=await RWDB.get('kv','state');if(s){s.settings.coachAutoApply=false;await RWDB.put('kv','state',s);}if(window.__rw?.state?.S)window.__rw.state.S.settings.coachAutoApply=false;}")
        original=await page.evaluate("async()=>[await RWDB.get('kv','active'),await RWDB.all('sessions')]")
        assert len(original[0]["exercises"][0]["sets"])>1
        async def send(text,seen):
            await page.locator("#coachIn").fill(text)
            await page.get_by_role("button",name="Send",exact=True).click()
            await expect(page.get_by_text(seen,exact=False)).to_be_visible()
        await ctx.set_offline(True)
        unsupported="I did 8 reps at 135 pounds; skip the rest timer"
        await send(unsupported,"Review the rest timer and the set separately.")
        await send("Yes","That was just a readback.")
        assert await page.evaluate("async()=>[await RWDB.get('kv','active'),await RWDB.all('sessions')]")==original
        # Exercise Live's local interception even while Guided is disabled.
        # Replace only the launch surface: request/CAS hooks are real and all
        # provider routes remain blocked by this fixture.
        await page.evaluate("""()=>{
          window.realLiveOpen=RWLiveCoach.open;
          RWLiveCoach.open=options=>{window.localLiveHooks=options};
        }""")
        await page.locator("#coachForm").get_by_role("button",name="Talk to Coach",exact=True).click()
        live_result=await page.evaluate("""async text=>{
          const h=window.localLiveHooks, signal=new AbortController().signal;
          const result=[await h.commandTurn(text,signal,{}),await h.commandTurn('Yes',signal,{})];
          h.onDispose?.();
          RWLiveCoach.open=window.realLiveOpen;
          return result;
        }""",unsupported)
        assert live_result==[
            {"text":"Review the rest timer and the set separately. Nothing was saved or changed.","quiet":True},
            {"text":"Open the exact workout review before making a change.","quiet":True}
        ],live_result
        assert await page.evaluate("async()=>[await RWDB.get('kv','active'),await RWDB.all('sessions')]")==original
        await send("Log 8 reps", "Include reps and weight")
        await send("Log 201 reps at 135 lb", "Use 1 to 200 reps")
        await send("Log 8 reps at 60 kg", "This workout uses lb")
        await send("Log set: 8 reps at 135 lb", "Review set to log")
        await expect(page.get_by_text("Barbell bench press, set 1",exact=True)).to_be_visible()
        await expect(page.get_by_text("8 reps at 135 lb",exact=True)).to_be_visible()
        assert await page.evaluate("async()=>[await RWDB.get('kv','active'),await RWDB.all('sessions')]")==original
        await page.get_by_role("button",name="Cancel",exact=True).click()
        await expect(page.get_by_role("button",name="Confirm set")).not_to_be_visible()
        assert await page.evaluate("async()=>RWDB.get('kv','active')")==original[0]
        await send("Log 8 reps at 135 lb", "Review set to log")
        await page.evaluate("""async()=>{const w=await RWDB.get('kv','active');
          await RWDB.put('kv','active',{...w,workoutNote:'Edited from a different view'});}""")
        await page.get_by_role("button",name="Confirm set").click()
        await expect(page.get_by_text("No set was logged.",exact=False)).to_be_visible()
        stale=await page.evaluate("async()=>RWDB.get('kv','active')")
        assert not stale["exercises"][0]["sets"][0]["done"] and stale["workoutNote"]=="Edited from a different view"
        await ctx.set_offline(False)
        await page.reload()
        await expect(page.locator("#coachIn")).to_be_visible()
        await ctx.set_offline(True)
        await send("Log 8 reps at 135 lb and it felt fine but change my program", "Use one short effort rating")
        assert await page.evaluate("()=>RWDB.get('kv','active')")==stale
        compound="Log 8 reps at 135 lb and it felt too light"
        await send(compound, "Review set to log")
        await expect(page.get_by_role("dialog")).to_contain_text("Feedback for this set: it felt too light")
        assert await page.evaluate("()=>RWDB.get('kv','active')")==stale
        await page.evaluate("()=>{window.realSetWrite=RWDB.compareAndPutActive;RWDB.compareAndPutActive=async()=>{throw new Error('fixture storage error');}}")
        await page.get_by_role("button",name="Confirm set").click()
        await expect(page.locator(".toast")).to_contain_text("The set couldn’t be saved")
        assert await page.evaluate("()=>RWDB.get('kv','active')")==stale
        await page.evaluate("()=>RWDB.compareAndPutActive=window.realSetWrite")
        await send(compound, "Review set to log")
        await page.get_by_role("button",name="Confirm set").click()
        await expect(page.locator("#chat .msg.a").last).to_contain_text("Logged Barbell bench press, set 1: 8 reps at 135 lb. Saved how it felt too.")
        valid=await page.evaluate("async()=>[await RWDB.get('kv','active'),await RWDB.all('sessions')]")
        sets=valid[0]["exercises"][0]["sets"]
        assert sets[0]["done"] and (sets[0]["r"],sets[0]["w"],sets[0]["u"])==("8","135","lb")
        assert sets[0]["feedback"]=={"note":"it felt too light","effort":"easy","stoppedEarly":False}
        assert not any(z["done"] or z.get("feedback") for z in sets[1:])
        assert valid[0]["workoutNote"]=="Edited from a different view"
        assert valid[1]==original[1]
        await page.goto(BASE+"/#train")
        origin=page.get_by_role("button",name="Barbell bench press",exact=True)
        await origin.click()
        guide=page.get_by_role("dialog",name="Barbell bench press")
        await expect(guide).to_contain_text("doesn’t change your workout or timer")
        await expect(guide.get_by_role("button",name="Add to workout")).to_have_count(0)
        await guide.get_by_role("button",name="☆ Favorite",exact=True).click()
        await expect(guide.get_by_role("button",name="★ Favorited",exact=True)).to_be_visible()
        await expect(guide.get_by_role("button",name="Add to workout")).to_have_count(0)
        alternate=guide.locator('[data-act="exDetail"]').first
        if await alternate.count():
            await alternate.click()
        await page.get_by_role("button",name="Back to workout").click()
        await expect(origin).to_be_focused()
        assert await page.evaluate("async()=>[await RWDB.get('kv','active'),await RWDB.all('sessions')]")==valid

        # Exercise the deliberate on-screen Guided voice path with AI
        # configured and paid routes blocked. Unknown input must not fall
        # through to those routes once it identifies an ordinal lift.
        await ctx.set_offline(False)
        await page.evaluate("""async()=>{
          const s=await RWDB.get('kv','state');
          Object.assign(s.settings,{coachAutoApply:false,aiConsent:true,aiConsentProvider:'openai',
            guideAutoStart:false,coachMicMuted:false,guidedWarmupOffer:false});
          await RWDB.put('kv','state',s);
          const active=await RWDB.get('kv','active');
          active.restEnd=0;
          delete active.restSource;
          await RWDB.put('kv','active',active);
        }""")
        await page.reload()
        await page.goto(BASE+"/#settings/all")
        await expect(page.get_by_text("Server: OpenAI is configured",exact=False)).to_be_visible()
        await page.goto(BASE+"/#train")
        await page.evaluate("""()=>{
          window.RW_NATIVE={guidedCoach:true};
          window.fixtureOrdinalMessages=[];
          window.ReactNativeWebView={postMessage:raw=>fixtureOrdinalMessages.push(JSON.parse(raw))};
        }""")
        await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
        await page.get_by_label("Speak workout cues",exact=True).uncheck()
        await page.get_by_label("Ask how each completed exercise felt",exact=True).uncheck()
        await page.get_by_role("button",name="Start guided workout",exact=True).click()
        await page.get_by_role("button",name="Type check-in",exact=True).click()
        checkin=page.get_by_role("dialog",name="Coach check-in")
        await expect(checkin).to_contain_text("the reps and weight you actually used")
        await expect(checkin).to_contain_text("Set 2 done: eight reps at 135 pounds")
        await expect(checkin).to_contain_text("choose Confirm to log it")
        await expect(checkin).to_contain_text("guide me through cool-down")
        await page.keyboard.press("Escape")
        await expect(checkin).to_have_count(0)
        before_voice=await page.evaluate("async()=>[await RWDB.get('kv','active'),await RWDB.all('sessions')]")
        assert before_voice[0]["exercises"][0]["sets"][0]["done"]
        assert not before_voice[0]["exercises"][0]["sets"][1]["done"]

        async def dictate(text):
            await page.get_by_role("button",name="Voice check-in",exact=True).click()
            await page.evaluate("""text=>{
              const listen=fixtureOrdinalMessages.findLast(m=>m.type==='guidedListen');
              if(!listen)throw Error('Expected an explicit Guided listening window');
              dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id:listen.id,text}}));
            }""",text)

        status=page.locator("#guidedStatus")
        guide_confirm=page.locator('[data-act="guideConfirm"]')
        for incomplete in ("Second set done: seven reps", "Set 2 complete: seven reps at 135"):
            await dictate(incomplete)
            await expect(status).to_contain_text("Give the actual reps and weight with a unit (lb or kg), or say bodyweight. Nothing was logged.")
            await expect(guide_confirm).to_have_count(0)
            assert await page.evaluate("async()=>[await RWDB.get('kv','active'),await RWDB.all('sessions')]")==before_voice
            assert paid==[], "An incomplete numbered lift must stay local."
        await dictate("Third set done: seven reps at 135 pounds")
        await expect(status).to_contain_text("That set number doesn’t match the next unfinished set.")
        await expect(guide_confirm).to_have_count(0)
        assert await page.evaluate("async()=>[await RWDB.get('kv','active'),await RWDB.all('sessions')]")==before_voice
        assert paid==[],"A mismatched ordinal must not go to general Coach."

        await dictate("Second set done: seven reps at 135 pounds")
        await expect(status).to_contain_text("Barbell bench press, 7 reps at 135 pounds")
        await expect(status).to_contain_text("Confirm or cancel.")
        await expect(guide_confirm).to_be_visible()
        assert await page.evaluate("async()=>[await RWDB.get('kv','active'),await RWDB.all('sessions')]")==before_voice
        assert paid==[],"Review does not incur a provider request."
        await guide_confirm.click()
        await expect(guide_confirm).to_have_count(0)
        await page.wait_for_function("async()=> (await RWDB.get('kv','active')).exercises[0].sets[1].done===true")
        after_voice=await page.evaluate("async()=>[await RWDB.get('kv','active'),await RWDB.all('sessions')]")
        prior_sets=before_voice[0]["exercises"][0]["sets"]
        saved_sets=after_voice[0]["exercises"][0]["sets"]
        assert saved_sets[0]==prior_sets[0] and saved_sets[2:]==prior_sets[2:]
        assert saved_sets[1]["id"]==prior_sets[1]["id"] and saved_sets[1]["done"] is True
        assert (saved_sets[1]["r"],saved_sets[1]["w"],saved_sets[1]["u"])==("7","135","lb")
        assert not saved_sets[1].get("feedback")
        assert after_voice[1]==before_voice[1]
        assert paid==[] and errors==[]
        await page.goto(BASE+"/#coach")
        coach_input=page.get_by_role("textbox",name="Message")
        await coach_input.fill("Set 2 complete: seven reps at 135")
        await coach_input.press("Enter")
        await expect(page.locator("#chat .msg.a").last).to_contain_text("Give the actual reps and weight with a unit (lb or kg)")
        await expect(page.locator("#chat .msg.a").last).to_contain_text("On-device answer")
        assert await page.evaluate("async()=>[await RWDB.get('kv','active'),await RWDB.all('sessions')]")==after_voice
        assert paid==[] and errors==[]
        # A plain reps report must never complete a time-based strength row
        # with blank seconds, advance to the next lift, or start a rest.
        await ctx.add_init_script("""
          window.RW_NATIVE={guidedCoach:true};
          window.fixtureOrdinalMessages=[];
          window.ReactNativeWebView={postMessage:raw=>fixtureOrdinalMessages.push(JSON.parse(raw))};
        """)
        await page.evaluate("""async()=>{
          const s=await RWDB.get('kv','state');
          Object.assign(s.settings,{coachAutoApply:false,guideAutoStart:false,guideSpoken:false,guideEffort:false,guidedWarmupOffer:false});
          await RWDB.put('kv','state',s);
          const now=Date.now();
          await RWDB.put('kv','active',{id:'timed-set-guard',name:'Timed plank fixture',start:now-1000,swaps:[],
            exercises:[{uid:'plank',exId:'plank',name:'Plank',kind:'strength',timed:true,
              target:{sets:1,reps:'30',rest:30},sets:[{id:'timed',t:'n',done:false,sec:'',r:'',w:'',u:'lb'}]},
              {uid:'bench',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',
                target:{sets:1,reps:'8',rest:30},sets:[{id:'later',t:'n',done:false,r:'',w:'',u:'lb'}]}]});
        }""")
        await page.goto(BASE+"/#train")
        await page.reload()
        await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
        await page.get_by_label("Speak workout cues",exact=True).uncheck()
        await page.get_by_label("Ask how each completed exercise felt",exact=True).uncheck()
        await page.get_by_role("button",name="Start guided workout",exact=True).click()
        timed_snapshot=lambda:page.evaluate("()=>Promise.all([RWDB.get('kv','active'),RWDB.all('sessions')])")
        before_timed=await timed_snapshot()
        refusal="This set is timed. Enter the actual seconds in Plan. Nothing was logged."
        await dictate("I did 8 reps bodyweight")
        await expect(status).to_have_text(refusal)
        await expect(guide_confirm).to_have_count(0)
        assert await timed_snapshot()==before_timed
        assert not await page.evaluate("()=>window.__rw.restEnd()")
        assert not any(op["type"]=="restStart" for op in await page.evaluate("()=>fixtureOrdinalMessages"))
        await dictate("confirm")
        await expect(status).to_contain_text(re.compile("nothing current to confirm|use the button on its review", re.I))
        assert await timed_snapshot()==before_timed and paid==[]

        # The same exact-target check must run at the authoritative write
        # boundary even when an old review path reaches it directly.
        rejection=await page.evaluate("""()=>{
          const {workout,set}=window.__rw.guidedKeys();
          return window.__rw.dispatch({type:'log_set',target:set,
            workoutTarget:workout,values:{r:'8',w:'',u:'lb'}});
        }""")
        assert rejection=={"ok":False,"reason":"invalid","message":refusal},rejection
        assert await timed_snapshot()==before_timed
        assert not await page.evaluate("()=>window.__rw.restEnd()")

        seconds=page.locator('input[data-in="sec"][data-ei="0"][data-si="0"]')
        await seconds.fill("28")
        await seconds.press("Tab")
        await page.locator('[data-act="doneSet"][data-ei="0"][data-si="0"]').click()
        await page.wait_for_function("async()=> (await RWDB.get('kv','active')).exercises[0].sets[0].done===true")
        after_timed=await timed_snapshot()
        timed_row=after_timed[0]["exercises"][0]["sets"][0]
        assert str(timed_row["sec"])=="28" and not timed_row.get("r"),timed_row
        assert after_timed[0]["exercises"][1]==before_timed[0]["exercises"][1]
        assert after_timed[1]==before_timed[1] and paid==[] and errors==[]

        await guided_exact_assistance(browser)
        await guided_exact_assistance(browser,spoken=True)
        await spoken_saved_effort_read(browser)
        await numbered_set_once_rest(browser)
        await numbered_set_once_rest(browser,spoken=True)
        await numbered_set_once_rest(browser,spoken=True,incomplete_flow="opted-in")
        await numbered_set_once_rest(browser,spoken=True,incomplete_flow="opted-out")
        await numbered_set_once_rest(browser,spoken=True,retry_hint="native")
        await numbered_set_once_rest(browser,spoken=True,retry_hint="typed")
        await numbered_set_once_rest(browser,spoken=True,retry_hint="uncertain")
        for mode in ("unchanged","committed","hung-readback"):
            await numbered_set_once_rest(browser,spoken=True,plain_save_failure=mode)
        for mode in ("saved","bare","changed","hidden","typed","overlap","typed-review","spoken-undo","undo-stale","undo-rest","undo-typed","undo-unverified","undo-rest-expiry"):
            await named_earlier_set_shortcut(browser,mode=mode)
        for mode in ("saved","bare","stale","hidden","rest","pain","phase","custom","unverified"):
            await spoken_occupied_substitute(browser,mode=mode)
        await plate_calculator_both_modes(browser)
        for mode in ("saved","final","music","ordinal","rest","bare","stale","hidden","pain","phase","missing","extra","typed"):
            await warmup_ramp_shortcut(browser,mode=mode)
        await warmup_ramp_shortcut(browser,mode="music-device")
        for mode in ("saved","bare","stale","hidden","rest","last","custom","written","ordinal","ordinal-wrong",
                     "ordinal-ambiguous","ordinal-cross-confirm","ordinal-stale","ordinal-hidden",
                     "ordinal-undo","ordinal-undo-stale","ordinal-undo-cross","ordinal-undo-delay","ordinal-undo-expiry"):
            await inferred_next_set_skip_shortcut(browser,mode=mode)
        await paired_cardio_metrics(browser)
        await paired_cardio_metrics(browser,voice_cue="saved")
        await paired_cardio_metrics(browser,voice_cue="failure")
        for mode in ("saved","cross","hidden","handoff"):
            await spoken_numbered_side(browser,mode)
        for mode in ("saved","online","bare","hidden","duplicate"):
            await spoken_amrap(browser,mode)
        for mode in ("confirmed","bare","optout","duplicate","ambiguous","stale","word-form","word-mismatch","bike-15","wrong-total","unavailable","changed-equipment"):
            await spoken_exact_cardio_split(browser,mode)
        await spoken_future_cardio_split(browser,"lift-review")
        await spoken_future_cardio_split(browser,"lift-load")
        for mode in ("confirmed","bare","optout","wrong-scope","hidden","moved","logged","future-bike-15","future-bike-wrong-total","future-bike-gear-change"):
            await spoken_future_cardio_split(browser,mode)
        for mode in ("cool-current","cool-future","cool-generic","cool-wrong","cool-active-stale","cool-plan-stale","cool-hidden","cool-timer-stale","cool-no-audio","cool-compound"):
            await spoken_future_cardio_split(browser,mode)
        for mode in ("set","feedback","missing","sided","empty","tied","custom","optout","changed"):
            await spoken_last_set_receipt(browser,mode)
        await spoken_last_set_receipt(browser,"reload-capture")
        for mode in ("saved","rest","short-rest","optout","no-voice","unarmed","peer-off","changed","hidden","pending","duplicate",
                     "paused-rest","active-interval","near-interval","paused-interval","legacy-clock","changed-interval",
                     "interval-cutoff","peer-off-after"):
            await guided_remaining_counts_voice(browser,mode)
        for mode in ("voice","legacy","button","optout","phone-wake-revoke","phone-wake-revoke-held","phone-wake-peer-on","bare","stale","hidden","shortcut","shortcut-bare",
                     "shortcut-expired","shortcut-audio-error","shortcut-muted","shortcut-mic-off","shortcut-background","shortcut-stale","shortcut-effort","shortcut-food"):
            await wake_ordinary_set_receipt(browser,mode)
        for mode in ("natural-full","natural-bare","natural-spoken","natural-prefix","natural-yes","natural-stale","natural-interrupted","natural-lost-receipt",
                     "natural-question","natural-same","natural-compound","natural-previous",
                     "natural-superset","natural-assisted","natural-warmup","natural-duplicate","natural-finished-lead","natural-got","natural-with","natural-legacy-bodyweight",
                     "natural-dumbbell-each","natural-dumbbell-missing","natural-dumbbell-wrong"):
            await wake_ordinary_set_receipt(browser,mode)
        for mode in ("cached-wake-hit","cached-wake-miss","cached-wake-stale","cached-wake-revoke-during","cached-wake-revoke-before","cached-wake-delayed"):
            await wake_ordinary_set_receipt(browser,mode)
        for mode in ("reuse-save","reuse-trusted","reuse-bare","reuse-unscoped","reuse-stale","reuse-late-stale","reuse-hidden",
                     "reuse-invalid","reuse-ambiguous","reuse-unit","reuse-mixed-client","reuse-mixed-db",
                     "reuse-feedback-answer","reuse-feedback-off","reuse-feedback-short","reuse-feedback-changed","reuse-feedback-muted",
                     "reuse-feedback-reopen","reuse-feedback-reopen-stale","reuse-feedback-reopen-hidden",
                     "reuse-feedback-reopen-compound","reuse-feedback-reopen-off","reuse-feedback-reopen-expired",
                     "reuse-feedback-reopen-mute-before","reuse-feedback-reopen-mute-captured","reuse-feedback-reopen-mute-queued",
                     "reuse-feedback-reopen-old-db","reuse-feedback-reopen-older-guided-mute-queued"):
            await wake_ordinary_set_receipt(browser,mode)
        for mode in ("confirmed","compound","stale","muted","mic-off","closed","hidden-cas","delay","passive-answer","passive-close","passive-timer","passive-optout",
                     "passive-natural-answer","passive-final-natural-answer","passive-final-felt-hard",
                     "passive-final-negated-hard","passive-final-compound-hard","passive-final-stale-hard","passive-final-deictic-answer","passive-final-deictic-compound","passive-negated-rating","passive-symptom-rating","passive-bare-rating","passive-rest-command-rating","passive-rest-changed-rating","passive-lift-changed-rating",
                     "passive-rir-two","passive-rir-zero","passive-rir-uncertain","passive-rir-pain","passive-rir-rest-changed","passive-rir-existing",
                     "passive-final-answer","passive-final-timer","passive-final-rest-changed","passive-final-close","passive-final-short-rest","passive-final-overall"):
            await talk_feedback_shortcut(browser,mode)
        for mode in ("sided","left","rest","optout","amrap","malformed","duplicate","timer","custom","warmup","warmup-skipped"):
            await spoken_next_lift_identity(browser,mode)
        for mode in ("tempo-valid","tempo-invalid","tempo-absent","tempo-near-rest"):
            await spoken_next_lift_identity(browser,mode)
        await same_weight_review(browser)
        for mode in ("saved","cached","bare","failure","hidden","optout","unarmed","effort"):
            await same_weight_shortcut_receipt(browser,mode)
        for mode in ("cancel-normal","cancel-nevermind"):
            await guided_superset_set_order(browser,voice_case=mode)
        await guided_superset_set_order(browser,voice_case="interrupted-partial")
        await written_preview_is_not_spoken_echo(browser)
        for mode in ("saved","bare","failure","peer-mute","false-success","selected","selected-failure","cumulative-saved","cumulative-backward",
                     "wrong-mode","wrong-unit","changed","replaced-review"):
            await paired_cardio_metrics(browser,voice_cue="single-"+mode)
        for mode in ("music-device","music-muted"):
            await paired_cardio_metrics(browser,voice_cue="single-"+mode)
        await browser.close()
    print("PASS Chromium: typed and deliberate Guided ordinal strength entry require review and save only the exact next set; incomplete and wrong ordinals, stale edits, and written guides do not write or call AI.")

if __name__=="__main__":
    asyncio.run(main())
