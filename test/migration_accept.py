"""Chromium acceptance for data migration and backup round trip (RW-P56.01, RW-P56.06).
Seeds IndexedDB with data shaped like an older Repwright install, reloads the current app, and checks nothing is lost.
Then exports a backup and restores it into a fresh install. Synthetic data, external hosts blocked."""
import asyncio, json, os
from playwright.async_api import async_playwright, expect
BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
CHROMIUM = os.environ.get("REPWRIGHT_CHROMIUM")

OLD_SEED = """async () => {
  const day = 864e5, now = Date.now();
  // Pre-BeyondRep state: no appearance, no coachName, no setModes, no volumeBasisVersion; kg units and custom rest.
  await RWDB.put('kv','state',{settings:{units:'kg', bar:20, restDefault:120, voiceCues:true, nutritionOn:true},
    profile:{firstName:'Sam', goals:['strength'], limits:['no overhead pressing']}, startDate:'2026-11-02', activeProgram:null,
    customEx:[{id:'my-sled-push', n:'My sled push', m:'quads', s:'', e:'other', p:'squat', d:'beginner'}]});
  await RWDB.put('sessions','old-1',{id:'old-1',name:'Old Push',start:now-9*day,end:now-9*day+50*60e3,volumeLb:600,setCount:2,source:'repwright',
    exercises:[{exId:'dumbbell-bench-press',name:'Dumbbell bench press',kind:'strength',sets:[{t:'n',w:'27',u:'kg',r:'10',done:true},{t:'w',w:'10',u:'kg',r:'12',done:true}]}],
    prs:[], workoutNote:'felt strong'});
  await RWDB.put('sessions','old-2',{id:'old-2',name:'Old Run',start:now-5*day,end:now-5*day+30*60e3,volumeLb:0,setCount:1,source:'strong',
    exercises:[{exId:'outdoor-run',name:'Outdoor run',kind:'cardio',sets:[{t:'n',min:'30',dist:'5',done:true}]}],prs:[]});
  await RWDB.put('kv','active',{id:'act-1',name:'Unfinished',start:now-20*60e3,exercises:[{uid:'u1',exId:'back-squat',name:'Back squat',kind:'strength',
    sets:[{id:'s1',t:'n',w:'100',u:'kg',r:'5',done:true},{id:'s2',t:'n',w:'',u:'kg',r:'',done:false}]}]});
  await RWDB.put('meals','2026-12-01',[{name:'Eggs',cal:210,protein:18,carbs:1,fat:14,src:'manual'}]);
  await RWDB.put('kv','chat',[{role:'user',content:'hello'},{role:'assistant',content:'hi'}]);
}"""

async def snapshot(page):
    return await page.evaluate("""async () => ({
      state: await RWDB.get('kv','state'), active: await RWDB.get('kv','active'), chat: await RWDB.get('kv','chat'),
      sessions: Object.fromEntries(await RWDB.all('sessions')), meals: Object.fromEntries(await RWDB.all('meals')),
      programs: Object.fromEntries(await RWDB.all('programs')) })""")

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=CHROMIUM)
        ctx = await browser.new_context(viewport={"width": 390, "height": 844}, color_scheme="light", accept_downloads=True)
        await ctx.route("**/*", lambda r: r.continue_() if r.request.url.startswith(BASE + "/") else r.abort())
        page = await ctx.new_page(); page.set_default_timeout(8000)
        errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
        await page.goto(BASE); await page.wait_for_timeout(400)
        await page.evaluate("async () => { for (const s of ['kv','sessions','meals','programs']) for (const [k] of await RWDB.all(s)) await RWDB.del ? RWDB.del(s,k) : null; }")
        await page.evaluate(OLD_SEED)
        before = await snapshot(page)
        await page.reload(); await page.wait_for_timeout(1200)

        # The app opens normally on the old data, with the unfinished workout restored.
        await page.goto(BASE + "/#today"); await page.wait_for_timeout(400)
        await expect(page.locator(".fp-work")).to_contain_text("Unfinished")
        after = await snapshot(page)

        # Sessions: every original field is kept; only the documented one-time dumbbell volume recount changes volumeLb.
        for sid, old in before["sessions"].items():
            new = after["sessions"][sid]
            for key, value in old.items():
                if key == "volumeLb": continue
                assert new.get(key) == value, (sid, key, new.get(key), value)
        assert after["sessions"]["old-1"]["volumeLb"] == round(27 * 2.20462 * 10 * 2), after["sessions"]["old-1"]["volumeLb"]
        assert after["sessions"]["old-2"]["volumeLb"] == 0
        # Settings, profile, custom exercises, active workout, food and chat are untouched.
        st = after["state"]
        assert st["settings"]["units"] == "kg" and st["settings"]["restDefault"] == 120 and st["settings"]["bar"] == 20, st["settings"]
        assert st["profile"]["firstName"] == "Sam" and st["profile"]["limits"] == ["no overhead pressing"], st["profile"]
        assert st["customEx"][0]["id"] == "my-sled-push"
        assert after["active"] == before["active"], "active workout changed"
        assert after["meals"] == before["meals"] and after["chat"] == before["chat"]
        # An existing install keeps following the phone (not forced dark); nothing new is written for it.
        assert st["settings"].get("appearance") in (None, "system"), st["settings"].get("appearance")
        assert await page.evaluate("() => document.documentElement.getAttribute('data-theme')") is None
        assert "Sam" in await page.inner_text("main")

        # Portable gym presets are included only when explicitly exporting the local backup.
        await page.evaluate("""()=>RWDB.put('kv','gymProfiles',[
          {id:'gym-one',label:'Usual gym',equipment:['db']},{id:'gym-two',label:'Travel',equipment:['bk']}])""")

        await page.evaluate("""async()=>{
          const now=new Date(2026,11,7,12),base={start:"2026-12-07",end:"2026-12-28",count:4};
          let targets=RWWorkoutTargets.add(null,{...base,id:"fixture-goal",name:"Original goal"},[],now);
          targets=RWWorkoutTargets.add(targets,{...base,id:"other-goal",name:"Another goal"},[],now);
          await RWDB.put("kv","workoutTargets",targets);
          const schedule={...RWWorkoutReminders.defaults,mode:"custom",days:[1],start:"22:00",end:"02:00"};
          let presets=RWWorkoutReminders.savePreset(null,"Night shift",schedule);
          presets=RWWorkoutReminders.savePreset(presets,"Weekend",{...schedule,days:[6,0]});
          await RWDB.put("kv","workoutReminderPresets",presets);
        }""")
        # Backup round trip into a fresh install.
        await page.goto(BASE + "/#settings"); await page.wait_for_timeout(400)
        async with page.expect_download() as dl:
            await page.locator("[data-act=backup]").first.click()
        path = await (await dl.value).path()
        backup = json.load(open(path))
        assert backup["app"] == "Repwright" and backup["version"] == 1 and len(backup["sessions"]) == 2
        assert "aiPass" not in backup["state"]["settings"]
        assert backup["integrity"]["algorithm"]=="SHA-256"
        assert len(backup["integrity"]["value"])==64
        assert [x["id"] for x in backup["gymProfiles"]] == ["gym-one","gym-two"]
        assert [x["id"] for x in backup["workoutTargets"]["targets"]] == ["fixture-goal","other-goal"]
        assert [x["name"] for x in backup["workoutReminderPresets"]["presets"]] == ["Night shift","Weekend"]
        assert "workoutReminders" not in backup


        fresh = await browser.new_context(viewport={"width": 390, "height": 844})
        await fresh.route("**/*", lambda r: r.continue_() if r.request.url.startswith(BASE + "/") else r.abort())
        p2 = await fresh.new_page(); p2.set_default_timeout(8000)
        p2.on("pageerror", lambda e: errors.append(str(e)))
        await p2.goto(BASE + "/#settings"); await p2.wait_for_timeout(500)
        damaged=json.loads(json.dumps(backup))
        damaged["sessions"][0]["name"]="Damaged copy"
        await p2.locator("#restore").set_input_files({
            "name":"damaged-backup.json","mimeType":"application/json","buffer":json.dumps(damaged).encode()
        })
        await expect(p2.locator(".toast")).to_contain_text("Backup checksum did not match")
        await expect(p2.locator("#restoreConfirm")).to_have_count(0)
        assert (await snapshot(p2))["sessions"]=={}
        await p2.evaluate("""()=>RWDB.put('kv','gymProfiles',[
          {id:'own-device',label:'Usual gym',equipment:['bn']}])""")
        await p2.evaluate("""async()=>{
          const schedule={...RWWorkoutReminders.defaults,mode:"custom",days:[2],start:"19:00",end:"21:00"};
          await RWDB.put("kv","workoutReminderPresets",RWWorkoutReminders.savePreset(null,"NIGHT SHIFT",schedule));
          await RWDB.put("kv","workoutReminders",{settings:RWWorkoutReminders.normalize({...schedule,enabled:false}),action:null});
          const targets=RWWorkoutTargets.add(null,{id:"fixture-goal",name:"Keep local goal",start:"2026-12-07",end:"2026-12-28",count:2},[],new Date(2026,11,7,12));
          await RWDB.put("kv","workoutTargets",targets);
        }""")
        reminder_before=await p2.evaluate("()=>RWDB.get('kv','workoutReminders')")
        await p2.locator("#restore").set_input_files(path)
        await expect(p2.get_by_role("dialog",name="Restore backup")).to_contain_text("Backup checksum matches.")
        await expect(p2.get_by_role("list",name="Backup restore counts")).to_contain_text("Workout targets: 1 to add · 1 already here")
        await expect(p2.get_by_role("list",name="Backup restore counts")).to_contain_text("Reminder presets: 1 to add · 1 already here")
        await expect(p2.get_by_role("list",name="Backup restore counts")).to_contain_text("Gym presets: 1 to add · 1 already here")
        await expect(p2.get_by_role("list",name="Backup restore counts")).to_contain_text("Workouts: 2 to add · 0 already here")
        await expect(p2.get_by_role("list",name="Backup restore counts")).to_contain_text("Meal log days: 1 to add · 0 already here")
        await p2.locator("#restorePreferences").check()
        await p2.locator("#restoreConfirm").click()
        await p2.wait_for_timeout(800)
        restored = await snapshot(p2)
        assert await p2.evaluate("()=>RWDB.get('kv','gymProfiles')")==[
            {"id":"own-device","label":"Usual gym","equipment":["bn"]},
            {"id":"gym-two","label":"Travel","equipment":["bk"]},
        ]
        targets=await p2.evaluate("()=>RWDB.get('kv','workoutTargets')")
        assert [x["name"] for x in targets["targets"]]==["Keep local goal","Another goal"]
        assert targets["targets"][0]["count"]==2
        presets=await p2.evaluate("()=>RWDB.get('kv','workoutReminderPresets')")
        assert [x["name"] for x in presets["presets"]]==["NIGHT SHIFT","Weekend"]
        assert presets["presets"][0]["schedule"]["start"]=="19:00"
        assert await p2.evaluate("()=>RWDB.get('kv','workoutReminders')")==reminder_before
        for sid, s in after["sessions"].items():
            assert restored["sessions"][sid] == s, sid
        assert restored["meals"] == after["meals"]
        assert restored["state"]["settings"]["units"] == "kg" and restored["state"]["profile"]["firstName"] == "Sam"
        # Restoring twice adds nothing (records with the same ID stay).
        await p2.goto(BASE + "/#settings"); await p2.wait_for_timeout(300)
        await p2.locator("#restore").set_input_files(path)
        await expect(p2.get_by_role("list",name="Backup restore counts")).to_contain_text("Workouts: 0 to add · 2 already here")
        await p2.locator("#restoreConfirm").click(); await p2.wait_for_timeout(600)
        assert len((await snapshot(p2))["sessions"]) == 2

        # A saved target revised after destructive-transaction preparation must abort every restore write.
        target_race={
            "app":"Repwright","version":1,"programs":[],
            "sessions":[{"id":"target-race-workout","start":1796641200000,"name":"Must not be imported","exercises":[]}],
            "workoutTargets":{"targets":[{**backup["workoutTargets"]["targets"][0],"id":"target-race-import"}]}
        }
        await p2.locator("#restore").set_input_files({
            "name":"target-race.json","mimeType":"application/json","buffer":json.dumps(target_race).encode()
        })
        await expect(p2.get_by_role("list",name="Backup restore counts")).to_contain_text("Workout targets: 1 to add")
        await p2.evaluate("""()=>{
          const original=RWDB.putBackup;
          RWDB.putBackup=async (...args)=>{
            RWDB.putBackup=original;
            const local=await RWDB.get("kv","workoutTargets");
            local.targets[0].name="Newer local goal";
            await RWDB.put("kv","workoutTargets",local);
            return original(...args);
          };
        }""")
        await p2.locator("#restoreConfirm").click()
        await expect(p2.locator(".toast")).to_contain_text("Local records changed. Nothing from the backup was saved.")
        assert "target-race-workout" not in (await snapshot(p2))["sessions"]
        local=await p2.evaluate("()=>RWDB.get('kv','workoutTargets')")
        assert local["targets"][0]["name"]=="Newer local goal"
        assert all(x["id"]!="target-race-import" for x in local["targets"])
        if await p2.get_by_role("button",name="Cancel",exact=True).count():
            await p2.get_by_role("button",name="Cancel",exact=True).click()

        # A second tab saves a local workout after the restore preview. The transaction must
        # preserve the local record, and it must not silently import any of the other data.
        race_backup={"app":"Repwright","version":1,"programs":[],"sessions":[
            {"id":"race-other","name":"Not yet imported","start":1000,"exercises":[]},
            {"id":"race-guard","name":"Backup version","start":2000,"exercises":[]}
        ]}
        data={"name":"race-backup.json","mimeType":"application/json","buffer":json.dumps(race_backup).encode()}
        await p2.locator("#restore").set_input_files(data)
        await expect(p2.locator("#restoreConfirm")).to_be_visible()
        tab=await fresh.new_page()
        await tab.goto(BASE+"/#settings")
        await tab.evaluate("""()=>RWDB.put('sessions','race-guard',{
          id:'race-guard',name:'Newer local workout',start:3000,exercises:[]})""")
        await p2.locator("#restoreConfirm").click()
        await expect(p2.locator(".toast")).to_contain_text("Nothing from the backup was saved.")
        guarded=(await snapshot(p2))["sessions"]
        assert guarded["race-guard"]["name"]=="Newer local workout"
        assert "race-other" not in guarded
        await tab.close()
        await p2.reload()
        await p2.locator("#restore").set_input_files(data)
        await p2.locator("#restoreConfirm").click()
        await expect(p2.locator(".toast")).to_contain_text("Backup restored.")
        after_retry=(await snapshot(p2))["sessions"]
        assert after_retry["race-guard"]["name"]=="Newer local workout"
        assert after_retry["race-other"]["name"]=="Not yet imported"

        # Strong preview, stale-tab import, storage failure and retry. The first
        # workout is imported and edited elsewhere after the second preview.
        await p2.goto(BASE+"/#connect")
        strong_header="Date,Workout Name,Duration,Exercise Name,Set Order,Weight (kg),Reps,Distance,Seconds,Notes,Workout Notes,RPE\n"
        first_strong="2026-12-01 17:30:00,Race Lift,40m,Barbell Bench Press,1,60,8,0,0,,,8\n"
        second_strong='2026-12-02 17:30:00,Other Lift,1h,Barbell Bench Press,1,65,6,0,0,,"Felt steady, kept form",7\n'
        def strong_file(text):
            return {"name":"synthetic-strong.csv","mimeType":"text/csv","buffer":text.encode()}
        await p2.locator("#strongCsv").set_input_files(strong_file(strong_header+first_strong+second_strong))
        await expect(p2.get_by_role("button",name="Import 2 workouts")).to_be_visible()
        strong_tab=await fresh.new_page()
        await strong_tab.goto(BASE+"/#settings")
        saved_other=await strong_tab.evaluate("""async()=>{
          const start=+new Date("2026-12-01T17:30:00");
          const workout={id:"strong-"+start+"-race-lift",name:"Race Lift",start,end:start+2400000,source:"strong",
            workoutNote:"A newer local edit",exercises:[{exId:"barbell-bench-press",name:"Barbell bench press",kind:"strength",
              sets:[{t:"n",w:62,u:"kg",r:8,done:true}]}],volumeLb:1094,setCount:1,prs:[]};
          await RWDB.put("sessions",workout.id,workout);
          return workout;
        }""")
        assert saved_other["exercises"][0]["sets"][0]["u"]=="kg"
        await p2.evaluate("""()=>{
          window.fixtureSavePast=RWDB.savePastWorkouts;
          RWDB.savePastWorkouts=async()=>{throw Error("fixture storage unavailable");};
        }""")
        await p2.get_by_role("button",name="Import 2 workouts").click()
        await expect(p2.locator(".toast")).to_contain_text("Nothing was imported")
        await expect(p2.get_by_role("button",name="Import 2 workouts")).to_be_enabled()
        stashed=(await snapshot(p2))["sessions"]
        assert stashed[saved_other["id"]]==saved_other
        assert all(s["name"]!="Other Lift" for s in stashed.values())
        await p2.evaluate("()=>{RWDB.savePastWorkouts=window.fixtureSavePast}")
        await p2.get_by_role("button",name="Import 2 workouts").click()
        await expect(p2.locator(".toast")).to_contain_text("Imported 1 workout · skipped 1 duplicate")
        current=(await snapshot(p2))["sessions"]
        assert current[saved_other["id"]]==saved_other
        new=[s for s in current.values() if s["name"]=="Other Lift"]
        assert len(new)==1 and new[0]["setCount"]==1
        assert new[0]["exercises"][0]["sets"][0]["w"]==65
        assert new[0]["end"]-new[0]["start"]==3600000
        assert new[0]["workoutNote"]=="Felt steady, kept form"
        await p2.locator("#strongCsv").set_input_files(strong_file(strong_header+first_strong+second_strong))
        await expect(p2.get_by_role("button",name="Import 0 workouts")).to_be_disabled()
        await p2.locator("#strongCsv").set_input_files(strong_file(strong_header))
        await expect(p2.locator(".toast")).to_contain_text("No valid dated workouts were found")
        await expect(p2.locator("[data-act=strongImport]")).to_have_count(0)
        unlabelled=strong_header.replace("Weight (kg)","Weight")
        third="2026-12-03 17:30:00,Unit check,,Barbell Bench Press,1,70,5,0,0,,,7\n"
        await p2.locator("#strongCsv").set_input_files(strong_file(unlabelled+third))
        picker=p2.get_by_label("Weight unit for this CSV")
        await expect(picker).to_have_value("")
        import_button=p2.get_by_role("button",name="Import 1 workout",exact=True)
        await expect(import_button).to_be_disabled()
        assert all(s["name"]!="Unit check" for s in (await snapshot(p2))["sessions"].values())
        await picker.select_option("kg")
        await expect(import_button).to_be_enabled()
        await picker.select_option("")
        await expect(import_button).to_be_disabled()
        await picker.select_option("kg")
        await import_button.click()
        await expect(p2.locator(".toast")).to_contain_text("Imported 1 workout")
        check=next(s for s in (await snapshot(p2))["sessions"].values() if s["name"]=="Unit check")
        assert check["exercises"][0]["sets"][0]["u"]=="kg" and check["volumeLb"]==772
        assert "end" not in check, "an unknown duration must stay unknown"
        unweighted="2026-12-04 17:30:00,Unweighted check,20m,Barbell Bench Press,1,0,8,0,0,,,7\n"
        await p2.locator("#strongCsv").set_input_files(strong_file(unlabelled+unweighted))
        await expect(p2.get_by_role("button",name="Import 1 workout",exact=True)).to_be_enabled()
        await expect(p2.get_by_label("Weight unit for this CSV")).to_have_count(0)
        # Multiple sets under a source alias belong together, but coming back
        # to the same movement after another exercise is a separate block.
        ordered="".join(
            f"2026-12-05 17:30:00,Order check,30m,{exercise},{order},{weight},{reps},0,0,,,\n"
            for exercise,order,weight,reps in [
                ("bench","W",25,10),("bench","1",60,8),("bench","2",65,6),
                ("Dumbbell curl","1",15,12),("bench","1",45,15),
            ]
        )
        await p2.locator("#strongCsv").set_input_files(strong_file(strong_header+ordered))
        await p2.get_by_role("button",name="Import 1 workout",exact=True).click()
        await expect(p2.locator(".toast")).to_contain_text("Imported 1 workout")
        saved_order=next(s for s in (await snapshot(p2))["sessions"].values() if s["name"]=="Order check")
        assert [(e["name"],[z["w"] for z in e["sets"]]) for e in saved_order["exercises"]]==[
            ("Barbell bench press",[25,60,65]),("Dumbbell curl",[15]),("Barbell bench press",[45]),
        ], saved_order["exercises"]
        assert [z["t"] for z in saved_order["exercises"][0]["sets"]]==["w","n","n"]
        assert saved_order["setCount"]==4
        await p2.reload()
        await p2.locator("#strongCsv").set_input_files(strong_file(strong_header+ordered))
        await expect(p2.get_by_role("button",name="Import 0 workouts",exact=True)).to_be_disabled()
        assert (await snapshot(p2))["sessions"][saved_order["id"]]==saved_order
        await strong_tab.close()
        assert not errors, errors
        await browser.close()
    print("PASS Chromium: older-install data loads intact (sessions, settings, profile, custom exercises, active workout, food, chat; one documented volume recount), existing installs keep phone theme, backup round trip restores everything and is idempotent; Strong preview preserves newer local edits, retries safely, and confirms missing weight units")

asyncio.run(main())
