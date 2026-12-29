"""Review, execute, and rebuild one saved program through the real phone-sized UI."""
import asyncio
import os
import re
from datetime import datetime, timezone

from playwright.async_api import async_playwright, expect

BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")

SEED = """async () => {
  const state=window.__rw.state.S, id='studio-plan', now=Date.now();
  const bench={exId:'barbell-bench-press',ex:'Barbell bench press',kind:'main',sets:3,reps:'6-8',rest:120,load:'135 lb'};
  const curl={exId:'dumbbell-curl',ex:'Dumbbell curl',kind:'acc',sets:2,reps:'10-12',rest:60};
  const days=[{name:'Bench day',dow:1,items:[bench,curl]}, {name:'Press practice',dow:5,items:[bench,curl]}];
  const blocks=[{name:'Build',weeks:[1,2,3,4],days}];
  const gear=['bb','db','bn','rk','bk'];
  await RWDB.put('programs',id,{id,name:'Studio fixture',weeksTotal:4,blocks,original:blocks,revisions:[],preferences:{goal:'strength',gear},
    planLocks:[{week:1,dow:5},{week:2,dow:5,exercise:bench.exId,occurrence:0}]});
  await RWDB.put('kv','gymProfiles',[{id:'gym',label:'Gym',equipment:gear}]);
  await RWDB.put('kv','state',{...state,activeProgramId:id,startDate:'2026-12-07',
    settings:{...state.settings,units:'lb',readinessCheckIn:false,guideAutoStart:false},
    profile:{...state.profile,age:35,goals:['strength'],experience:'intermediate',equipment:['db','bn'],sessionMin:50},
    exSetup:{[bench.exId]:{step:5,stepUnit:'lb'}}});
  for (const daysAgo of [1,4]){
    const key='verified-'+daysAgo, start=now-daysAgo*86400000;
    const sets=Array.from({length:3},(_,i)=>({id:key+i,t:'n',w:'135',u:'lb',r:'8',rpe:'7',done:true}));
    await RWDB.put('sessions',key,{id:key,programId:id,start,end:start+1800000,name:'Bench evidence',setCount:3,prs:[],
      exercises:[{uid:key+'-bench',exId:bench.exId,name:bench.ex,kind:'strength',target:{sets:3,reps:'6-8'},sets}]});
  }
}"""


def day(plan, week, weekday):
    block = next(block for block in plan["blocks"] if week in block["weeks"])
    return next(item for item in block["days"] if item["dow"] == weekday)


async def check_progression_at_ceiling(page, overall=False):
    await page.clock.set_fixed_time(datetime(2026,12,9,15,tzinfo=timezone.utc))
    await page.goto(BASE+"/#planstudio")
    await page.wait_for_function("()=>!!window.__rw?.state.S")
    seed = SEED.replace("reps:'6-8'", "reps:'5–8'").replace("load:'135 lb'", "load:'Leave about 2–3 reps in reserve'").replace("r:'8'", "r:'6'")
    if overall:
        seed = seed.replace("rpe:'7',", "").replace(
            "target:{sets:3,reps:'5–8'},sets",
            "target:{sets:3,reps:'5–8'},feedback:{effort:daysAgo===1?'right':'easy'},sets")
    await page.evaluate(seed)
    await page.reload()
    await page.evaluate("""()=>RWDB.put('kv','gymProfiles',[{id:'gym',label:'Gym',equipment:['bb','bn','rk','db','bk'],
      loadLimits:[{exerciseId:'barbell-bench-press',basis:'',weight:135,unit:'lb'}]}])""")
    plan = lambda: page.evaluate("()=>RWDB.get('programs','studio-plan')")
    before = await plan()
    history = await page.evaluate("()=>RWDB.all('sessions')")
    await page.get_by_role("button",name="Review my progress",exact=True).click()
    await expect(page.locator(".studio-change").first).to_contain_text("7 reps per set")
    assert await plan() == before
    await page.get_by_role("button",name="Apply reviewed changes",exact=True).click()
    await expect(page.get_by_text("Coach changes saved to your upcoming workouts.",exact=True)).to_be_visible()
    adapted = await plan()
    expected_rows = day(adapted,2,1)["items"][0]["setTargets"]["rows"]
    assert [(row["r"],row["w"]) for row in expected_rows] == [("7","135")]*3

    await page.get_by_role("link",name="Open plan studio",exact=True).click()
    await page.get_by_role("link",name="Rebuild upcoming workouts",exact=True).click()
    await page.locator("#rwBuildPrefer").fill("Barbell bench press")
    await page.wait_for_function("()=>{const d=document.querySelector('#rwBuildCustomize');if(d)d.open=true;return !!d}"); await page.locator(".builder-build [data-premium=buildRules]").first.click()
    await page.get_by_role("button",name="Compare with active plan",exact=True).click()
    carry = page.locator(".studio-change").filter(has_text=re.compile(r"Week 2 · (Mon|Monday)"))
    await expect(carry).to_contain_text("1 approved progression target kept")
    await carry.locator("summary").click()
    await expect(carry.get_by_text("New workout",exact=True).locator("..")).to_contain_text("135 lb")
    assert await plan() == adapted
    await page.get_by_role("button",name="Save rebuilt plan",exact=True).click()
    await expect(page.get_by_text("Rebuilt plan saved.",exact=False)).to_be_visible()
    rebuilt = await plan()
    bench = next(row for row in day(rebuilt,2,1)["items"] if row["exId"] == "barbell-bench-press")
    assert bench["setTargets"]["rows"] == expected_rows
    assert await page.evaluate("()=>RWDB.all('sessions')") == history

    await page.get_by_role("tab",name="Wk 2",exact=True).click()
    await page.locator('[data-act="startDay"][data-wk="2"][data-dow="1"]').click()
    await page.wait_for_url("**/#train")
    active = await page.evaluate("()=>RWDB.get('kv','active')")
    exercise = next(row for row in active["exercises"] if row["exId"] == "barbell-bench-press")
    assert [(row["r"],row["w"]) for row in exercise["sets"] if row["t"]=="n"] == [("7","135")]*3


async def check_interval_progression(page):
    await page.clock.set_fixed_time(datetime(2026,12,9,15,tzinfo=timezone.utc))
    await page.goto(BASE+"/#planstudio")
    await page.wait_for_function("()=>!!window.__rw?.state.S")
    await page.evaluate("""async()=>{
      const state=window.__rw.state.S, id="interval-plan", exId="spin-bike-intervals";
      const work=30, recovery=45, effort="Brisk effort you can repeat", target={sets:6,reps:"30 s brisk",rest:recovery,load:effort};
      const day={name:"Repeatable bike intervals",dow:1,items:[{exId,ex:"Spin bike — intervals",kind:"cardio",...target}]};
      await RWDB.put("programs",id,{id,name:"Interval fixture",weeksTotal:4,preferences:{minutes:20},
        blocks:[{name:"Base",weeks:[1,2,3,4],days:[day]}]});
      await RWDB.put("kv","state",{...state,activeProgramId:id,startDate:"2026-12-07",
        profile:{...state.profile,experience:"intermediate",equipment:["bk"]},settings:{...state.settings,readinessCheckIn:false,guideAutoStart:false}});
      for (const ago of [1,4]) {
        const key="interval-session-"+ago, start=Date.now()-ago*86400000, clockId="roundclock"+ago, uid="bike-"+ago;
        const sets=Array.from({length:6},(_,i)=>({id:"round-"+i,t:"n",done:true,at:start+(i+1)*75000,min:"1.25",
          interval:{work,recovery,effort:"brisk"},intervalClockId:clockId,intervalClockRound:i}));
        const end=sets.at(-1).at;
        const proof={version:1,workout:key,start,exercise:uid,exId,clockId,rows:sets.map(set=>set.id),work,recovery,end};
        sets.at(-1).finishedIntervalClock=ago===1?{...proof,clockId:"otherclock1"}:proof;
        await RWDB.put("sessions",key,{id:key,programId:id,start,end,source:"repwright",
          exercises:[{uid,exId,kind:"cardio",target,feedback:{effort:"right"},sets}]});
      }
    }""")
    await page.reload()
    reviewed=page.get_by_role("button",name="Review my progress",exact=True)
    await reviewed.click()
    await expect(page.get_by_text("No changes to apply.",exact=False)).to_be_visible()
    await page.evaluate("""async()=>{
      const row=await RWDB.get("sessions","interval-session-1");
      row.exercises[0].sets.at(-1).finishedIntervalClock.clockId="roundclock1";
      await RWDB.put("sessions",row.id,row);
    }""")
    async def experience(level):
        await page.evaluate("""async level=>{
          const state=await RWDB.get("kv","state");
          await RWDB.put("kv","state",{...state,profile:{...state.profile,experience:level}});
        }""",level)
    await experience("new")
    await reviewed.click()
    await expect(page.get_by_text("No changes to apply.",exact=False)).to_be_visible()
    await experience("intermediate")
    plan = lambda:page.evaluate("()=>RWDB.get('programs','interval-plan')")
    before=await plan()
    await reviewed.click()
    await expect(page.locator(".studio-change").first).to_contain_text("32 sec work · 45 sec recovery")
    assert await plan()==before
    await page.get_by_role("button",name="Apply reviewed changes",exact=True).click()
    await expect(page.get_by_text("Coach changes saved to your upcoming workouts.",exact=True)).to_be_visible()
    after=await plan()
    assert day(after,2,1)["items"][0]["reps"]=="32 s brisk"
    await page.get_by_role("tab",name="Wk 2",exact=True).click()
    await page.locator('[data-act="startDay"][data-wk="2"][data-dow="1"]').click()
    await page.wait_for_url("**/#train")
    active=await page.evaluate("()=>RWDB.get('kv','active')")
    target=active["exercises"][0]["target"]
    assert (target["sets"],target["reps"],target["rest"])==(6,"32 s brisk",45)


async def check_home_leg_press_limit(page):
    await page.clock.set_fixed_time(datetime(2026,12,7,15,tzinfo=timezone.utc))
    await page.goto(BASE+"/#plan")
    await page.wait_for_function("()=>!!window.__rw?.state.S")
    await page.evaluate("""async()=>{
      const state=window.__rw.state.S, id="home-leg-press", exId="leg-press-standard-stance";
      const press={exId,ex:"Leg press — standard stance",kind:"strength",sets:3,reps:"8-10",rest:120,load:"275 lb"};
      const rows=[{t:"w",w:"300",u:"lb",r:"8"},{t:"n",w:"250",u:"lb",r:"8"},{t:"n",w:"115",u:"kg",r:"8"}];
      const perSet={...press,setTargets:{version:1,base:{exId,reps:press.reps,load:press.load},rows}};
      const days=[{name:"Home lower body",dow:1,items:[perSet]},
        {name:"Home lower body again",dow:3,items:[{...press,load:"275 pounds"}]}];
      await RWDB.put("programs",id,{id,name:"Home press fixture",weeksTotal:1,blocks:[{name:"Base",weeks:[1],days}]});
      await RWDB.put("kv","state",{...state,activeProgramId:id,startDate:"2026-12-07",
        profile:{...state.profile,experience:"intermediate",equipment:["lp","db"],limitNotes:"I have back problems."},
        settings:{...state.settings,units:"lb",readinessCheckIn:false,guideAutoStart:false}});
      await RWDB.put("kv","gymProfiles",[{id:"home",label:"Home",equipment:["lp","db"],
        loadLimits:[{exerciseId:exId,basis:"",weight:250,unit:"lb"}]}]);
    }""")
    await page.reload()
    plan=lambda:page.evaluate("()=>RWDB.get('programs','home-leg-press')")
    active=lambda:page.evaluate("()=>RWDB.get('kv','active')")
    before=await plan()
    batches=[]
    for weekday in (1,3):
        await page.locator(f'[data-act="startDay"][data-wk="1"][data-dow="{weekday}"]').click()
        await page.wait_for_url("**/#train")
        workout=await active()
        exercise=workout["exercises"][0]
        batches.append((exercise["target"].get("load"),[r["w"] for r in exercise["sets"]]))
        assert await plan()==before
        assert await page.evaluate("()=>RWDB.all('sessions')")==[]
        if weekday==1:
            await page.evaluate("()=>RWDB.del('kv','active')")
            await page.goto(BASE+"/#plan")
            await page.reload()
    assert batches==[("",["","250",""]),("",["","",""])],batches


async def main():
    async with async_playwright() as playwright:
        engine = getattr(playwright, os.environ.get("REPWRIGHT_STUDIO_BROWSER", "chromium"))
        browser = await engine.launch()
        context = await browser.new_context(viewport={"width":390,"height":844},is_mobile=True,has_touch=True,
                                            service_workers="block",timezone_id="America/New_York")
        posts = []

        async def route(handler):
            url = handler.request.url
            if url == BASE+"/api/health":
                return await handler.fulfill(json={"ok":True,"ai":False,"passcode":False})
            if not url.startswith(BASE+"/"):
                return await handler.abort()
            if "/api/" in url:
                if handler.request.method!="GET":
                    posts.append(url)
                return await handler.abort()
            await handler.continue_()

        await context.route("**/*",route)
        page = await context.new_page()
        await page.clock.set_fixed_time(datetime(2026,12,9,15,tzinfo=timezone.utc))
        await page.goto(BASE+"/#plan")
        await page.wait_for_function("()=>!!window.__rw?.state.S")
        await page.evaluate(SEED)
        await page.reload()
        plan = lambda: page.evaluate("()=>RWDB.get('programs','studio-plan')")
        history = lambda: page.evaluate("()=>RWDB.all('sessions')")
        before = await plan()
        records = await history()
        await page.goto(BASE+"/#plan")
        studio = page.get_by_role("heading",name="Plan studio",exact=True)
        await page.get_by_role("link",name="Open plan studio").click()
        await expect(studio).to_be_visible()
        await page.evaluate("""()=>RWDB.put('kv','gymProfiles',[{id:'gym',label:'Gym',equipment:['bb','bn','rk','db','bk'],
          loadLimits:[{exerciseId:'barbell-bench-press',basis:'',weight:62,unit:'kg'}]}])""")
        await page.get_by_role("button",name="Review my progress",exact=True).click()
        await expect(page.get_by_text("No changes to apply.",exact=False)).to_be_visible()
        await page.evaluate("()=>RWDB.put('kv','gymProfiles',[{id:'gym',label:'Gym',equipment:['bb','bn','rk','db','bk']}])")
        await page.get_by_role("button",name="Review my progress",exact=True).click()
        apply = page.get_by_role("button",name="Apply reviewed changes",exact=True)
        await expect(apply).to_be_visible()
        await expect(page.locator(".studio-change").first).to_contain_text("140 lb")
        assert await plan() == before

        # A second writer can lock the target after preview. The old preview
        # cannot bypass that lock or silently update any of its other targets.
        await page.evaluate("""async()=>{
          const current=await RWDB.get('programs','studio-plan');
          await RWDB.setProgramOccurrenceLock(current.id,JSON.stringify(current),2,1,null,true);
        }""")
        await apply.click()
        await expect(page.get_by_text("The saved training evidence, equipment or schedule changed.",exact=False)).to_be_visible()
        locked = await plan()
        assert locked["blocks"] == before["blocks"]

        await page.goto(BASE+"/#coach")
        await page.reload()
        composer = page.locator("#coachIn")
        await composer.fill("Could you look at my last few workouts and fine-tune my training plan?")
        await composer.press("Enter")
        await expect(studio).to_be_visible()
        await expect(apply).to_be_visible()
        await apply.click()
        await expect(page.get_by_text("Coach changes saved to your upcoming workouts.",exact=True)).to_be_visible()
        changed = await plan()
        assert changed["revisions"][0]["label"] == "Coach: adapt future workouts"
        assert day(changed,2,1) == day(locked,2,1)
        assert day(changed,2,5) == day(locked,2,5)
        assert day(changed,3,1)["items"][0]["setTargets"]["rows"][0]["w"] == "140"
        assert await history() == records

        await page.get_by_role("tab",name="Wk 3",exact=True).click()
        await page.locator('[data-act="startDay"][data-wk="3"][data-dow="1"]').click()
        await page.wait_for_url("**/#train")
        active = await page.evaluate("()=>RWDB.get('kv','active')")
        assert active["exercises"][0]["sets"][0]["w"] == "140"

        await page.goto(BASE+"/#coach")
        await composer.fill("Coach, could you redo the rest of my program while keeping my locked workouts and exercises?")
        await composer.press("Enter")
        await expect(page.get_by_role("heading",name="Rebuild your program",exact=True)).to_be_visible()
        await page.wait_for_function("()=>{const d=document.querySelector('#rwBuildCustomize');if(d)d.open=true;return !!d}"); await page.locator(".builder-build [data-premium=buildRules]").first.click()
        await expect(page.get_by_role("heading",name="Review your plan",exact=True)).to_be_visible()
        await page.get_by_role("button",name="Compare with active plan",exact=True).click()
        await expect(page.get_by_role("heading",name="Rebuild review")).to_be_visible()
        await expect(page.get_by_text("Locked workouts kept",exact=True)).to_be_visible()
        assert await plan() == changed
        assert await page.evaluate("()=>document.documentElement.scrollWidth<=innerWidth")
        if os.environ.get("REPWRIGHT_STUDIO_SCREENSHOT"):
            await expect(page.locator(".toast")).to_have_count(0,timeout=9000)
            await page.evaluate("window.scrollTo(0,0)")
            await page.screenshot(path=os.environ["REPWRIGHT_STUDIO_SCREENSHOT"])
        await page.get_by_role("button",name="Save rebuilt plan",exact=True).click()
        await expect(page.get_by_text("Rebuilt plan saved.",exact=False)).to_be_visible()
        rebuilt = await plan()
        assert rebuilt["planLocks"] == changed["planLocks"]
        assert rebuilt["original"] == before["original"]
        assert day(rebuilt,1,1) == day(before,1,1)
        assert day(rebuilt,1,5) == day(before,1,5)
        assert day(rebuilt,2,1) == day(changed,2,1)
        assert day(rebuilt,2,5)["items"][0] == day(changed,2,5)["items"][0]
        assert day(rebuilt,3,1) == day(changed,3,1)
        assert rebuilt["revisions"][0]["blocks"] == changed["blocks"]
        assert await history() == records
        assert await page.evaluate("()=>RWDB.get('kv','active')") == active
        await context.close()
        cap_context = await browser.new_context(viewport={"width":390,"height":844},is_mobile=True,has_touch=True,
                                                service_workers="block",timezone_id="America/New_York")
        await cap_context.route("**/*",route)
        await check_progression_at_ceiling(await cap_context.new_page())
        await cap_context.close()
        overall_context = await browser.new_context(viewport={"width":390,"height":844},is_mobile=True,has_touch=True,
                                                    service_workers="block",timezone_id="America/New_York")
        await overall_context.route("**/*",route)
        await check_progression_at_ceiling(await overall_context.new_page(), overall=True)
        await overall_context.close()
        interval_context = await browser.new_context(viewport={"width":390,"height":844},is_mobile=True,has_touch=True,
                                                     service_workers="block",timezone_id="America/New_York")
        await interval_context.route("**/*",route)
        await check_interval_progression(await interval_context.new_page())
        await interval_context.close()
        home_context = await browser.new_context(viewport={"width":390,"height":844},is_mobile=True,has_touch=True,
                                                service_workers="block",timezone_id="America/New_York")
        await home_context.route("**/*",route)
        await check_home_leg_press_limit(await home_context.new_page())
        assert not posts, posts
        await browser.close()
    print("PASS Plan studio: verified strength and interval targets, protected rebuild, stale locks, history and revisions")


asyncio.run(main())
