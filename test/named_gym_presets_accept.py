"""Device-local named gym presets persist without implicitly changing a workout."""
import asyncio, os
from playwright.async_api import async_playwright, expect
BASE=os.environ.get("REPWRIGHT_TEST_URL","http://127.0.0.1:3187").rstrip("/")

async def spoken_exact_reserved_gym(browser):
    """Mock native Shortcut speech cannot invent or persist a gym switch."""
    ctx=await browser.new_context(service_workers="block",viewport={"width":390,"height":844})
    hits=[]
    async def guard(r):
     if not r.request.url.startswith(BASE+'/') or r.request.method!='GET':
      hits.append(r.request.url);return await r.abort()
     if r.request.url.endswith('/api/health'):return await r.fulfill(json={'ok':True,'ai':False})
     await r.continue_()
    await ctx.route('**/*',guard)
    await ctx.add_init_script("""window.RW_NATIVE={guidedCoach:true,platform:'ios'};window.mic=[];window.spoken=[];
     window.ReactNativeWebView={postMessage:x=>mic.push(JSON.parse(x))};
     window.SpeechSynthesisUtterance=class{constructor(text){this.text=text}};
     Object.defineProperty(window,'speechSynthesis',{value:{getVoices(){return[{name:'Fixture local',lang:'en-US',localService:true}]},
       cancel(){},speak(u){spoken.push(u.text);setTimeout(()=>u.onend?.(),0);}}});""")
    pg=await ctx.new_page(); await pg.clock.install()
    await pg.goto(BASE+'/#train')
    await pg.get_by_role('button',name='Blank workout',exact=True).wait_for()
    await pg.evaluate("""async()=>{const S=window.__rw.state.S,now=Date.now();
      Object.assign(S.settings,{aiConsent:false,guideAutoStart:false,guideSpoken:true,guideEffort:false,
        coachMicMuted:false,deviceRoutineReadback:true,deviceVoiceFallback:true,guidedWarmupOffer:false});
      await RWDB.put('kv','state',S);
      const gyms=[{id:'home',label:'Home',equipment:['lp','db'],loadLimits:[{exerciseId:'leg-press-standard-stance',basis:'',weight:300,unit:'lb'}]}, {id:'travel',label:'Travel Gym',equipment:['db','bn']}, {id:'holiday',label:'Holiday Gym',equipment:['db','bn']}];
      await RWDB.put('kv','gymProfiles',gyms);
      const rows=[{id:'completed',t:'n',w:'275',u:'lb',r:'6',done:true,at:now-40000},
        {id:'open',t:'n',w:'350',u:'lb',r:'6',done:false}];
      await RWDB.put('kv','active',{id:'spokencap',name:'Cap exact',start:now-120000,swaps:[],
        equipmentToday:{version:1,gym:{id:'home',label:'Home'},available:['lp','db']},
        exercises:[{uid:'leg',exId:'leg-press-standard-stance',name:'Leg press — standard stance',kind:'strength',
          sets:rows,target:{sets:2,reps:'6',load:'350 lb',rest:120}}]});
    }""")
    await pg.reload()
    await pg.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await pg.get_by_role("button",name="Guided Coach options",exact=True).click()
    await pg.locator('#guideSpoken').check(); await pg.locator('#guideEffort').uncheck()
    await pg.locator('#guideConfirmationMic').check(); await pg.locator('#guideStart').click()
    status=pg.locator('#guidedStatus')
    await expect(status).to_be_visible(); await pg.clock.run_for(300)
    read=lambda:pg.evaluate("()=>Promise.all([RWDB.get('kv','active'),RWDB.get('kv','gymProfiles'),RWDB.all('sessions'),RWDB.get('kv','state')])")
    count=lambda:pg.evaluate("()=>mic.filter(x=>x.type==='guidedListen').length")
    async def say(words):
     n=await count()
     await pg.evaluate("()=>dispatchEvent(new Event('rw-guided-wake'))")
     await pg.wait_for_function("n=>mic.filter(x=>x.type==='guidedListen').length===n+1",arg=n,timeout=3000)
     await pg.evaluate("""text=>{const id=mic.findLast(x=>x.type==='guidedListen').id;
       dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text}}));}""",words)
     await pg.clock.run_for(1000)
    before=await read()
    await say("I’m at Travel Gym today")
    await expect(status).to_contain_text("set this workout up for Travel Gym")
    assert await read()==before
    await say("I’m at Travel Gym Annex today")
    await expect(status).to_contain_text("Nothing changed")
    await say("yes")
    await expect(status).to_contain_text("use the button on its review")
    assert await read()==before
    await say("I’m at Travel Gym today and going forward")
    await expect(status).to_contain_text("Nothing changed")
    assert await read()==before
    await say("I’m at Travel Gym today")
    await expect(status).to_contain_text("set this workout up for Travel Gym")
    await pg.evaluate("""async()=>{const w=await RWDB.get('kv','active');
      await RWDB.put('kv','active',{...w,workoutNote:'Newer private note'});}""")
    changed=await read()
    await say("confirm")
    await expect(status).to_contain_text("Nothing was saved")
    assert await read()==changed
    await pg.evaluate("""async()=>{const gyms=await RWDB.get('kv','gymProfiles');
      await RWDB.put('kv','gymProfiles',[...gyms,{id:'duplicate-travel',label:'Travel Gym',equipment:['lp']}]);}""")
    duplicate=await read()
    await say("I’m at Travel Gym today")
    await expect(status).to_contain_text("Nothing changed")
    assert await read()==duplicate
    await pg.evaluate("""async gyms=>RWDB.put('kv','gymProfiles',gyms)""",changed[1])
    await pg.reload()
    await pg.get_by_role("button",name="Resume Guided Coach",exact=True).wait_for()
    await say("I’m at Travel Gym today")
    await expect(status).to_contain_text("set this workout up for Travel Gym")
    assert await read()==changed
    await say("confirm")
    # Wait for the verified save receipt, not merely the first observed database write.
    await expect(status).to_contain_text("Set up for Travel Gym.")
    await pg.wait_for_function("""async()=>(await RWDB.get('kv','active')).equipmentToday?.gym?.id==='travel'""")
    travel=await read()
    assert travel[1:]==changed[1:] and travel[0]["exercises"][0]["sets"][0]==changed[0]["exercises"][0]["sets"][0]
    await say("I’m at Holiday Gym today")
    await expect(status).to_contain_text("set this workout up for Holiday Gym")
    actual=await read()
    if actual!=travel:
        differences=[(name,sorted(k for k in set(old)|set(new) if old.get(k)!=new.get(k))
                      if isinstance(old,dict) and isinstance(new,dict) else "value differs")
                     for name,old,new in zip(("active","gym presets","sessions","state"),travel,actual) if old!=new]
        raise AssertionError(f"Unconfirmed gym preview changed fixture storage: {differences}; "
                             f"gym before={travel[0].get('equipmentToday')!r}, "
                             f"after={actual[0].get('equipmentToday')!r}; "
                             f"revision count {len(travel[0].get('adjustLog', []))} → "
                             f"{len(actual[0].get('adjustLog', []))}")
    await say("confirm")
    # Wait for the verified save receipt, not merely the first observed database write.
    await expect(status).to_contain_text("Set up for Holiday Gym.")
    await pg.wait_for_function("""async()=>(await RWDB.get('kv','active')).equipmentToday?.gym?.id==='holiday'""")
    holiday=await read()
    assert holiday[1:]==changed[1:] and holiday[0]["exercises"][0]["sets"][0]==changed[0]["exercises"][0]["sets"][0]
    assert await count()==4 and not hits,hits
    await ctx.close()
    print("PASS exact spoken Travel and Holiday reviews, stale/duplicate/mismatched/ongoing denial, no permanent or historical writes")


async def substituted_plan_load(browser):
    """An approved change of movement must not carry over the source's planned weight."""
    ctx=await browser.new_context(viewport={"width":390,"height":844},is_mobile=True,has_touch=True,service_workers="block",timezone_id="UTC")
    blocked=[]
    async def local_only(r):
        q=r.request
        if not q.url.startswith(BASE+"/") or q.method!="GET":
            blocked.append((q.method,q.url));return await r.abort()
        if q.url.endswith("/api/health"):
            return await r.fulfill(json={"ok":True,"ai":False,"passcode":False})
        return await r.continue_()
    await ctx.route("**/*",local_only)
    page=await ctx.new_page()
    errors=[]
    page.on("pageerror",lambda error:errors.append(str(error)))
    await page.clock.set_fixed_time("2026-12-07T12:00:00Z")
    await page.goto(BASE+"/#coach")
    field=page.locator("#coachIn")
    await expect(field).to_be_visible()
    await page.evaluate("""async()=>{
      const now=Date.now(),s=(await RWDB.get('kv','state'))??window.__rw.state.S;
      Object.assign(s,{activeProgramId:'travel-target-plan',startDate:'2026-12-07'});
      Object.assign(s.settings,{aiConsent:false,liveVoiceConsent:false,guideAutoStart:false,automaticWorkoutReviews:false});
      s.profile.equipment=['bb','bn','db','rk'];
      await RWDB.put('kv','state',s);
      await RWDB.put('kv','gymProfiles',[
        {id:'home',label:'Home',equipment:['bb','bn','db','rk']},
        {id:'travel',label:'Travel Gym',equipment:['db','bn']}]);
      const items=[{exId:'barbell-bench-press',ex:'Barbell bench press',kind:'main',sets:2,reps:'8',load:'185 lb',note:'Controlled lowering',rest:120},
        {exId:'dumbbell-curl',ex:'Dumbbell curl',kind:'acc',sets:2,reps:'10',load:'25 lb',rest:60}];
      await RWDB.put('programs','travel-target-plan',{id:'travel-target-plan',name:'Travel load fixture',weeksTotal:1,
        blocks:[{name:'Current',weeks:[1],days:[{dow:1,name:'Strength',items}]}]});
      const ex=(item,uid,rows)=>({uid,exId:item.exId,planned:item.exId,name:item.ex,kind:'strength',
        target:{sets:item.sets,reps:item.reps,load:item.load,rest:item.rest,note:item.note||''},sets:rows});
      const open=id=>({id,t:'n',done:false,r:'',w:'',u:'lb'});
      const nowRow={id:'curl-logged',t:'n',done:true,r:'10',w:'25',u:'lb',at:now-30000,feedback:{effort:'right',note:'Completed sibling'}};
      await RWDB.put('kv','active',{id:'travel-target-open',programId:'travel-target-plan',wk:1,dow:1,
        name:'Travel load fixture',start:now-180000,swaps:[],
        equipmentToday:{version:1,gym:{id:'home',label:'Home'},available:['bb','bn','db','rk']},
        exercises:[ex(items[0],'bench',[open('bench-1'),open('bench-2')]),ex(items[1],'curl',[nowRow,open('curl-open')])]});
    }""")
    await page.reload()
    read=lambda:page.evaluate("""()=>Promise.all([RWDB.get('kv','active'),RWDB.get('kv','gymProfiles'),
      RWDB.all('programs'),RWDB.all('sessions')])""")
    async def say(text):
        answers=page.locator("#chat .msg.a")
        idx=await answers.count()
        await field.fill(text)
        await field.press("Enter")
        answer=answers.nth(idx)
        await expect(answer).to_be_visible()
        return answer
    async def confirm(answer):
        await answer.get_by_role("button",name="Make this change",exact=True).click()
        undo=answer.get_by_role("button",name="Undo",exact=True)
        await expect(undo).to_be_visible()
        return undo
    before=await read()
    await page.goto(BASE+"/#train")
    await expect(page.locator("#ex-bench .tgt")).to_contain_text("185 lb")
    await page.goto(BASE+"/#coach")
    travel=await say("I'm at Travel Gym today")
    await expect(travel).to_contain_text("Barbell bench press → Dumbbell bench press")
    assert await read()==before
    await confirm(travel)
    await page.goto(BASE+"/#train")
    replacement=page.locator("#ex-bench")
    await expect(replacement.get_by_role("button",name="Dumbbell bench press",exact=True)).to_be_visible()
    await expect(replacement.locator(".tgt")).not_to_contain_text("185 lb")
    after_travel=await read()
    assert not after_travel[0]["exercises"][0]["target"].get("load")
    assert after_travel[0]["exercises"][0]["target"]["reps"]=="8" and after_travel[0]["exercises"][0]["target"]["rest"]==120
    assert after_travel[0]["exercises"][1]==before[0]["exercises"][1],(after_travel[0]["exercises"][1],before[0]["exercises"][1])
    assert after_travel[1:]==before[1:],(after_travel[1:],before[1:])

    # A completed sibling added after the Travel switch belongs to the current
    # workout, not to a prior gear snapshot. Switching back cannot discard it.
    await page.evaluate("""async()=>{
      const w=await RWDB.get('kv','active');
      Object.assign(w.exercises[1].sets[1],{done:true,r:'10',w:'27',at:Date.now()-10000,feedback:{note:'New sibling record'}});
      await RWDB.put('kv','active',w);
    }""")
    await page.goto(BASE+"/#coach")
    await page.reload()
    await expect(page.locator("#chat")).to_contain_text("Use Travel Gym for this workout")
    before_home=await read()
    home=await say("I'm back at my home gym")
    await expect(home).to_contain_text("Use Home for this workout")
    assert await read()==before_home
    undo_home=await confirm(home)
    after_home=await read()
    assert after_home[0]["equipmentToday"]["gym"]["id"]=="home"
    assert after_home[0]["exercises"]==before_home[0]["exercises"] and after_home[1:]==before_home[1:]
    await page.goto(BASE+"/#train")
    await expect(replacement.locator(".tgt")).not_to_contain_text("185 lb")
    await page.goto(BASE+"/#coach")
    await undo_home.click()
    await expect(undo_home).to_have_count(0)
    assert await read()==before_home

    # Split of a started named exercise must leave the original target object
    # and the completed set (including its private note) exact.
    await page.evaluate("""async original=>{
      const now=Date.now();
      Object.assign(original.exercises[0].sets[0],{done:true,r:'8',w:'185',at:now-30000,feedback:{note:'Original planned lift completed'}});
      await RWDB.put('kv','active',original);
    }""",before[0])
    await page.reload()
    await expect(page.locator("#chat")).to_contain_text("Use Home for this workout")
    before_split=await read()
    split=await say("Replace Barbell bench press with Dumbbell bench press in this workout only")
    undo_split=await confirm(split)
    after_split=await read()
    source,next_row,sibling=after_split[0]["exercises"]
    old=before_split[0]["exercises"][0]
    assert source=={**old,"sets":old["sets"][:1]}
    assert next_row["exId"]=="dumbbell-bench-press" and not next_row["target"].get("load")
    assert next_row["target"]["sets"]==1 and next_row["target"]["reps"]==old["target"]["reps"]
    assert sibling==before_split[0]["exercises"][1] and after_split[1:]==before_split[1:]
    await undo_split.click()
    await expect(undo_split).to_have_count(0)
    assert await read()==before_split
    assert not blocked and not errors,(blocked,errors)
    await ctx.close()
    print("PASS Chromium: planned source load never appears under a replacement after a gear switch, return, or completed-set split")


async def main():
    async with async_playwright() as p:
        b=await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx=await b.new_context(viewport={"width":390,"height":844},is_mobile=True,has_touch=True)
        await ctx.route("**/*",lambda r:r.continue_() if r.request.url.startswith(BASE+"/") else r.abort())
        page=await ctx.new_page()
        errors=[]
        page.on("pageerror",lambda e:errors.append(str(e)))
        await page.goto(BASE+"/#today")
        await page.evaluate("()=>navigator.serviceWorker.ready")
        await ctx.set_offline(True)
        await page.reload()
        await page.get_by_role("button",name="Start blank workout",exact=True).click()
        d=page.locator("#sheet")
        async def open_presets():
            await page.get_by_role("button",name="Adjust today").click()
            await d.get_by_role("button",name="Choose today's equipment").click()
            await d.get_by_text("Saved gym presets",exact=True).click()
        await open_presets()
        await d.locator('[data-confirmed-equip="db"]').check()
        await d.get_by_label("Gym name").fill("Work gym")
        await d.get_by_role("button",name="Save new gym preset").click()
        status=d.locator("#namedGymStatus")
        await expect(status).to_contain_text("Gym preset saved on this device.")
        assert not (await page.evaluate("()=>RWDB.get('kv','active')")).get("equipmentToday")
        await page.evaluate("()=>{window.realGymStore=RWDB.compareAndPutGymProfiles;RWDB.compareAndPutGymProfiles=async()=>false;}")
        await d.get_by_label("Gym name").fill("A stale edit")
        await d.get_by_role("button",name="Update selected gym").click()
        await expect(status).to_contain_text("changed in another tab")
        assert (await page.evaluate("()=>RWDB.get('kv','gymProfiles')"))[0]["label"]=="Work gym"
        await page.evaluate("()=>RWDB.compareAndPutGymProfiles=window.realGymStore")
        await d.get_by_role("button",name="Cancel",exact=True).click()
        await page.reload()
        await open_presets()
        await d.get_by_label("Gym preset").select_option(label="Work gym")
        assert not await d.locator('[data-confirmed-equip="db"]').is_checked()
        await d.get_by_role("button",name="Load saved gear").click()
        await expect(d.locator('[data-confirmed-equip="db"]')).to_be_checked()
        assert not (await page.evaluate("()=>RWDB.get('kv','active')")).get("equipmentToday")
        await d.get_by_role("button",name="Cancel",exact=True).click()
        original=await page.evaluate("()=>Promise.all([RWDB.get('kv','active'),RWDB.get('kv','state'),RWDB.all('programs'),RWDB.get('kv','gymProfiles')])")
        await page.goto(BASE+"/#build")
        await page.wait_for_selector("#rwBuildCustomize"); await page.evaluate("()=>{const d=document.querySelector(\'#rwBuildCustomize\');if(!d.open)d.querySelector(\'summary\').click()}")  # Quick Build folds the full form
        await page.get_by_label("What do you want to accomplish?").fill("Keep my draft goal")
        await page.get_by_text("Use a saved gym preset",exact=True).click()
        picker=page.get_by_label("Gym preset for this draft")
        await picker.select_option(label="Work gym")
        await page.evaluate("""async()=>{
          const current=await RWDB.get('kv','gymProfiles');
          await RWDB.put('kv','gymProfiles',[{...current[0],equipment:['bb']}]);
        }""")
        gear_before=await page.locator("[data-rw-gear]:checked").evaluate_all("nodes=>nodes.map(node=>node.value)")
        await page.get_by_role("button",name="Use this gym’s equipment").click()
        await expect(page.locator("#rwBuildGymStatus")).to_contain_text("Your draft is unchanged")
        assert await page.locator("[data-rw-gear]:checked").evaluate_all("nodes=>nodes.map(node=>node.value)")==gear_before
        await page.evaluate("(presets)=>RWDB.put('kv','gymProfiles',presets)",original[3])
        await page.get_by_text("Use a saved gym preset",exact=True).click()
        await expect(picker).to_be_hidden()
        await page.get_by_text("Use a saved gym preset",exact=True).click()
        await expect(page.locator("#rwBuildGymStatus")).to_contain_text("Choose a gym, then apply its gear")
        await picker.select_option(label="Work gym")
        await page.get_by_role("button",name="Use this gym’s equipment").click()
        await expect(page.locator("#rwBuildGymStatus")).to_contain_text("Gear from Work gym copied to this draft only")
        assert await page.locator("[data-rw-gear]:checked").evaluate_all("nodes=>nodes.map(node=>node.value)")==["db"]
        await expect(page.get_by_label("What do you want to accomplish?")).to_have_value("Keep my draft goal")
        assert await page.evaluate("()=>Promise.all([RWDB.get('kv','active'),RWDB.get('kv','state'),RWDB.all('programs')])")==original[:3]
        await page.goto(BASE+"/#train")
        await page.get_by_role("button",name="Add exercise",exact=True).click()
        await page.locator("#pickSafe").uncheck()
        await page.locator("#pickQ").fill("Dumbbell curl")
        await page.locator('#pickList [data-pick="dumbbell-curl"]').first.click()
        await page.locator(".exc-current [data-act=exMenu]").click(); await page.locator("#sheet").get_by_role("button",name="Set equipment limit",exact=True).click()
        await d.get_by_text("Reuse a named gym limit",exact=True).click()
        gym=d.get_by_label("Saved gym for this exercise")
        await gym.select_option(label="Work gym")
        await d.locator('input[name="limit"]').fill("35")
        await d.get_by_role("button",name="Save limit for selected gym",exact=True).click()
        await expect(d.locator("#equipmentLimitGymStatus")).to_contain_text("Saved for Work gym.")
        assert not (await page.evaluate("()=>RWDB.get('kv','active')"))["exercises"][0].get("workoutLoadLimit")
        row=(await page.evaluate("()=>RWDB.get('kv','gymProfiles')"))[0]
        assert row["equipment"]==["db"] and row["loadLimits"][0]["weight"]==35
        assert row["loadLimits"][0]["exerciseId"]=="dumbbell-curl" and row["loadLimits"][0]["unit"]=="lb"
        await d.get_by_role("button",name="Cancel",exact=True).click()
        await page.reload()
        await page.locator(".exc-current [data-act=exMenu]").click(); await page.locator("#sheet").get_by_role("button",name="Set equipment limit",exact=True).click()
        await d.get_by_text("Reuse a named gym limit",exact=True).click()
        await gym.select_option(label="Work gym")
        await d.get_by_role("button",name="Load saved gym limit",exact=True).click()
        await expect(d.locator('input[name="limit"]')).to_have_value("35")
        assert not (await page.evaluate("()=>RWDB.get('kv','active')"))["exercises"][0].get("workoutLoadLimit")
        await d.get_by_role("button",name="Save equipment limit",exact=True).click()
        await expect(page.get_by_text("Equipment limit today: 35 lb.",exact=True)).to_be_visible()
        assert (await page.evaluate("()=>RWDB.get('kv','active')"))["exercises"][0]["workoutLoadLimit"]=={"weight":35,"unit":"lb"}
        await page.get_by_role("button",name="Edit equipment limit",exact=True).click()
        await d.get_by_text("Reuse a named gym limit",exact=True).click()
        await gym.select_option(label="Work gym")
        await d.get_by_role("button",name="Remove saved limit",exact=True).click()
        assert (await page.evaluate("()=>RWDB.get('kv','gymProfiles')"))[0]["loadLimits"][0]["weight"]==35
        await d.get_by_role("button",name="Confirm remove saved limit",exact=True).click()
        await expect(d.locator("#equipmentLimitGymStatus")).to_contain_text("Removed the saved limit from Work gym.")
        row= (await page.evaluate("()=>RWDB.get('kv','gymProfiles')"))[0]
        assert row["equipment"]==["db"] and "loadLimits" not in row
        await d.get_by_role("button",name="Cancel",exact=True).click()
        await expect(page.get_by_text("Equipment limit today: 35 lb.",exact=True)).to_be_visible()
        await open_presets()
        await d.get_by_label("Gym preset").select_option(label="Work gym")
        await d.get_by_role("button",name="Load saved gear").click()
        await d.get_by_role("button",name="Remove selected preset").click()
        await expect(status).to_contain_text("Confirm removal")
        assert len(await page.evaluate("()=>RWDB.get('kv','gymProfiles')"))==1
        await d.get_by_role("button",name="Confirm remove preset").click()
        await expect(status).to_contain_text("Gym preset removed")
        assert await page.evaluate("()=>RWDB.get('kv','gymProfiles')")==[]
        await expect(d.locator('[data-confirmed-equip="db"]')).to_be_checked()
        await page.evaluate("""async()=>{
          const check=(condition,description)=>{if(!condition)throw Error(description);};
          const raw=await RWDB.get("kv","active"), history=await RWDB.all("sessions");
          const expected=JSON.stringify(raw), next={...raw,fixtureGymReview:true};
          const reviewed=[{id:"home",label:"Home",equipment:["db"],loadLimits:[{exerciseId:"dumbbell-curl",basis:"",weight:35,unit:"lb"}]}];
          const revised=[{...reviewed[0],loadLimits:[{...reviewed[0].loadLimits[0],weight:25}]}];
          await RWDB.put("kv","gymProfiles",reviewed);
          const snapshot=JSON.stringify(reviewed);
          const gymWrite=RWDB.put("kv","gymProfiles",revised);
          const staleWrite=RWDB.compareAndPutActive(expected,next,{expectedGymProfiles:snapshot});
          await gymWrite;
          check(await staleWrite===false,"a gym preset already changed in the transaction queue must reject the old review");
          check(await RWDB.compareAndPutActive(expected,next,{expectedGymProfiles:null})===false,"invalid gym guard must fail closed");
          check(JSON.stringify(await RWDB.get("kv","active"))===expected,"failed reviews cannot change the workout");
          const newSnapshot=JSON.stringify(revised);
          check(await RWDB.compareAndPutActive(expected,next,{expectedGymProfiles:newSnapshot,restDeadline:Date.now()-1})===false,
            "matching gym cannot bypass an expired rest deadline");
          check(await RWDB.compareAndPutActive(expected,next,{expectedGymProfiles:newSnapshot}),"exact active and gym snapshots should save");
          check(JSON.stringify(await RWDB.get("kv","active"))===JSON.stringify(next),"matching guarded write is durable");
          check(await RWDB.compareAndPutActive(expected,raw,{expectedGymProfiles:newSnapshot})===false,"matching gym cannot bypass stale active");
          check(JSON.stringify(await RWDB.get("kv","gymProfiles"))===newSnapshot,"guard never modifies saved gym profiles");
          const nextKey=JSON.stringify(next);
          const channel=new BroadcastChannel("beyondrep-data"), announcements=[];
          channel.onmessage=event=>announcements.push(event.data.store);
          try {
            const capSave=RWDB.compareAndPutActiveAndGyms;
            check(await capSave(expected,raw,newSnapshot,reviewed)===false,"dual write rejects a changed workout");
            check(await capSave(nextKey,raw,snapshot,reviewed)===false,"dual write rejects a changed gym preset");
            let rejected=false;
            try{await capSave(nextKey,raw,newSnapshot,[{uncloneable:()=>{}}]);}
            catch(error){rejected=error.name==="DataCloneError";}
            check(rejected,"a synchronous second-put failure rejects with the original error");
            check(JSON.stringify(await RWDB.get("kv","active"))===nextKey,"aborted second put rolls back the queued active write");
            check(JSON.stringify(await RWDB.get("kv","gymProfiles"))===newSnapshot,"failed dual review leaves preset unchanged");
            await new Promise(resolve=>setTimeout(resolve,40));
            check(!announcements.length,"mismatch or aborted dual transaction must not broadcast");
            check(await capSave(nextKey,raw,newSnapshot,reviewed),"matching snapshots commit both records");
            await new Promise(resolve=>setTimeout(resolve,40));
            check(JSON.stringify(announcements)===JSON.stringify(["kv"]),"committed dual write broadcasts one kv change");
            check(JSON.stringify(await RWDB.get("kv","active"))===expected,"dual write saves exact active draft");
            check(JSON.stringify(await RWDB.get("kv","gymProfiles"))===snapshot,"dual write saves exact gym draft");
            check(await capSave(expected,next,snapshot,null),"restore exact absence, not a null-valued record");
            check((await RWDB.get("kv","gymProfiles"))===undefined,"null replacement really deletes the gym key");
            check(await capSave(nextKey,raw,"null",revised),"absent gym key matches canonical null guard");
            check(JSON.stringify(await RWDB.get("kv","gymProfiles"))===newSnapshot,"canonical absence updates the intended preset");
          }finally{channel.close();}
          check(JSON.stringify(await RWDB.all("sessions"))===JSON.stringify(history),"guard never modifies History");
        }""")
        await page.evaluate("""async()=>{
          const now=Date.now();
          const plan={...RW.makeStarterProgram(),id:'train-preset-plan',name:'Preserved planned strength'};
          await RWDB.put('programs',plan.id,plan);
          const limit={exerciseId:'leg-press-standard-stance',basis:'',weight:250,unit:'lb'};
          await RWDB.put('kv','gymProfiles',[
            {id:'home',label:'Home',equipment:['lp'],loadLimits:[limit]},
            {id:'big',label:'Big Gym',equipment:['lp','bb']}]);
          await RWDB.put('kv','active',{id:'named-gym-train',name:'Exact Train gym switch',programId:plan.id,
            start:now-180000,workoutNote:'Completed work is immutable',swaps:[],
            equipmentToday:{version:1,gym:{id:'big',label:'Big Gym'},available:['lp','bb']},
            exercises:[{uid:'press',exId:'leg-press-standard-stance',name:'Leg press — standard stance',kind:'strength',
              target:{sets:2,reps:'6',load:'350 lb',rest:120},sets:[
                {id:'completed',t:'n',done:true,w:'275',r:'6',u:'lb',at:now-15000,rpe:'8',
                 feedback:{note:'Preserve private set effort',effort:'hard',stoppedEarly:false}},
                {id:'pending',t:'n',done:false,w:'350',r:'6',u:'lb'}]}]});
        }""")
        await page.reload()
        async def read_train_gym():
            return await page.evaluate("()=>Promise.all([RWDB.get('kv','active'),RWDB.get('kv','gymProfiles'),RWDB.all('programs'),RWDB.all('sessions'),RWDB.get('kv','state')])")
        baseline=await read_train_gym()
        preview_train=page.get_by_role("dialog",name="Use Home for this workout",exact=True)
        apply_train=preview_train.get_by_role("button",name="Apply gym for this workout",exact=True)
        async def review_home(weight=250):
            await open_presets()
            await d.get_by_label("Gym preset").select_option(label="Home")
            await d.get_by_role("button",name="Preview Home with its saved limits",exact=True).click()
            await expect(preview_train).to_be_visible()
            await expect(preview_train).to_contain_text("Leg press")
            await expect(preview_train).to_contain_text(f"up to {weight} lb")
            await expect(preview_train).to_contain_text(f"An unfinished target exceeds {weight} lb.")
            await expect(preview_train).to_contain_text("its weight was not changed")
        await review_home()
        assert await read_train_gym()==baseline
        await preview_train.get_by_role("button",name="Decline",exact=True).click()
        await expect(preview_train).not_to_be_visible()
        assert await read_train_gym()==baseline
        if await d.is_visible():
            await d.get_by_role("button",name="Cancel",exact=True).click()
        await review_home()
        await apply_train.click()
        await expect(page.get_by_text("Equipment limit today: 250 lb.",exact=True)).to_be_visible()
        applied=await read_train_gym()
        assert applied[1:]==baseline[1:]
        assert applied[0]["equipmentToday"]["gym"]=={"id":"home","label":"Home"}
        assert applied[0]["equipmentToday"]["available"]==["lp"]
        assert applied[0]["exercises"][0]["sets"]==baseline[0]["exercises"][0]["sets"]
        assert applied[0]["exercises"][0]["target"]==baseline[0]["exercises"][0]["target"]
        assert applied[0]["exercises"][0]["workoutLoadLimit"]=={"weight":250,"unit":"lb","fromGym":"Home"}
        await page.get_by_role("button",name="Undo",exact=True).click()
        await expect(page.get_by_text("Equipment limit today: 250 lb.",exact=True)).to_have_count(0)
        assert await read_train_gym()==baseline
        await review_home()
        await page.evaluate("""async()=>{
          const g=await RWDB.get('kv','gymProfiles');g[0].loadLimits[0].weight=240;
          await RWDB.put('kv','gymProfiles',g);
        }""")
        newer=await read_train_gym()
        await apply_train.click()
        await expect(page.get_by_text("saved gym preset changed",exact=False).last).to_be_visible()
        assert await read_train_gym()==newer and newer[0]==baseline[0] and newer[2:]==baseline[2:]
        await page.reload()
        await review_home(240)
        await apply_train.click()
        await expect(page.get_by_text("Equipment limit today: 240 lb.",exact=True)).to_be_visible()
        before_recap=await read_train_gym()
        await page.goto(BASE+"/#coach")
        await page.get_by_role("textbox",name="Message",exact=True).fill("Which saved gym is selected for this workout?")
        await page.locator("#coachForm").get_by_role("button",name="Send",exact=True).click()
        recap=page.locator("#chat .msg.a").last
        await expect(recap).to_contain_text("This workout is set up for Home.")
        await expect(recap).to_contain_text("On-device answer")
        assert await read_train_gym()==before_recap

        # Existing manual limits should survive a stricter named limit and
        # come back when the named gym is cleared. Logged sets never change.
        await page.evaluate("""async()=>{
          const active=await RWDB.get('kv','active');
          delete active.equipmentToday;
          active.exercises[0].workoutLoadLimit={weight:300,unit:'lb'};
          await RWDB.put('kv','active',active);
        }""")
        await page.goto(BASE+"/#train")
        await page.reload()
        original_manual=await read_train_gym()
        await review_home(240)
        await apply_train.click()
        await expect(page.get_by_text("Equipment limit today: 240 lb.",exact=True)).to_be_visible()
        with_gym=(await read_train_gym())[0]["exercises"][0]["workoutLoadLimit"]
        assert with_gym["previousManual"]=={"weight":300,"unit":"lb"}
        await open_presets()
        await d.get_by_role("button",name="Return to usual equipment",exact=True).click()
        await expect(d).to_contain_text("any separate workout limits remain")
        await d.get_by_role("button",name="Accept",exact=True).click()
        await expect(page.get_by_text("Equipment limit today: 300 lb.",exact=True)).to_be_visible()
        restored=await read_train_gym()
        previous_log=original_manual[0].get("adjustLog",[])
        trail=restored[0].pop("adjustLog")
        assert trail[:len(previous_log)]==previous_log
        assert [row["title"] for row in trail[len(previous_log):]]==["Use Home for this workout","Return to usual equipment"]
        original_manual[0].pop("adjustLog",None)
        assert restored==original_manual
        assert not errors,errors
        await substituted_plan_load(b)
        await spoken_exact_reserved_gym(b)
        await b.close()
    print("PASS Chromium: offline named gym save, reload, unsaved gear load in Train and Builder, stale preset protection, explicit removal, atomic gym-guarded workout saves, dual-transaction rollback, and exact Train gym review/apply/stale rejection/undo")

if __name__=="__main__":
    asyncio.run(main())
