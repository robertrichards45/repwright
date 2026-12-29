"""Coach actions on saved gyms, reminder presets, library workouts, body check-in reminders and fitness tests use each
module's real stored shape and save contract (Codex review on #1303). Real app, real IndexedDB, mocked AI."""
import asyncio, json, os
from playwright.async_api import async_playwright
src = open(os.path.join(os.path.dirname(__file__), "coach_matrix_accept.py")).read().split("SCENARIOS = [")[0]
exec(src)
TOOLS = lambda calls: "```beyondrep-tools\n" + json.dumps({"calls": calls}) + "\n```"


async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx = await b.new_context(viewport={"width": 390, "height": 844}, service_workers="block")
        reply = {"text": ""}

        async def lb(r):
            u = r.request.url
            if not u.startswith(BASE + "/"): return await r.abort()
            if u.endswith("/api/health"): return await r.fulfill(json={"ok": True, "ai": True, "provider": "openai", "passcode": False})
            if "/api/ai" in u:
                t = reply["text"].pop(0) if isinstance(reply["text"], list) else reply["text"]
                return await r.fulfill(json={"text": t})
            return await r.continue_()
        await ctx.route("**/*", lb)
        page = await ctx.new_page(); errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
        await page.goto(BASE + "/#today"); await page.wait_for_function(READY)
        await page.evaluate(SEED, True)
        await page.evaluate("""async()=>{
          const s=await RWDB.get('kv','state');Object.assign(s.settings,{aiConsent:true,aiConsentProvider:'openai',bodyOn:true});
          const lib=RWWorkoutLibrary, tpl=lib.listCatalog()[0], p=lib.materializeProgram(tpl.id,{newId:'contracts'});
          s.activeProgramId=p.id; await RWDB.put('programs',p.id,p); await RWDB.put('kv','state',s);
          // Saved gyms and presets exactly as the Gym and Reminder screens store them.
          await RWDB.put('kv','gymProfiles',[{id:'g1',label:'Home Garage',equipment:['bn','db']},{id:'g2',label:'Hotel Gym',equipment:['db']}]);
          await RWDB.put('kv','workoutReminderPresets',{presets:[{name:'Weekdays',schedule:RWWorkoutReminders.normalize(RWWorkoutReminders.defaults)}]});
        }""")
        await page.goto(BASE + "/#today"); await page.reload(); await page.wait_for_function(READY)
        await page.goto(BASE + "/#coach"); await page.locator("#coachIn").wait_for()

        async def say(words, ai_text):
            reply["text"] = ai_text
            n = await page.locator("#chat .msg.a").count()
            await page.locator("#coachIn").fill(words); await page.locator("#coachIn").press("Enter")
            await page.wait_for_function("n=>document.querySelectorAll('#chat .msg.a').length>n&&!document.querySelector('#chat .spin')", arg=n, timeout=15000)
            await page.wait_for_timeout(700)
            confirm = page.locator("[data-act=coachChangeConfirm]")
            if await confirm.count() and await confirm.last.is_visible():
                await confirm.last.click(); await page.wait_for_timeout(900)
            return " // ".join([await page.locator("#chat .msg.a").nth(i).inner_text() for i in range(n, await page.locator("#chat .msg.a").count())])
        kv = lambda key: page.evaluate("k=>RWDB.get('kv',k)", key)

        # Gyms: rename and re-equip by label, create, delete, all through RWNamedGyms with the app's equipment list.
        await say("Rename my home garage gym to Garage and add kettlebells", TOOLS([{"tool": "beyondrep_gym", "action": "update", "gymName": "home garage", "newName": "Garage", "equipment": ["db", "bn", "kb"]}]))
        await say("Save a new gym called Office with bands", TOOLS([{"tool": "beyondrep_gym", "action": "create", "gymName": "Office", "equipment": ["bd"]}]))
        await say("Delete the hotel gym", TOOLS([{"tool": "beyondrep_gym", "action": "delete", "gymName": "hotel gym"}]))
        gyms = await kv("gymProfiles")
        assert isinstance(gyms, list), gyms
        assert [(g["id"], g["label"], g["equipment"]) for g in gyms][0] == ("g1", "Garage", ["bn", "db", "kb"]), gyms
        assert [g["label"] for g in gyms] == ["Garage", "Office"] and gyms[1]["equipment"] == ["bd"], gyms
        print("  ok saved gyms are updated, created and deleted in the array of {id,label,equipment} the Gym screen uses")

        # Reminder presets: matched by name, removed and saved through the module's own name-keyed functions.
        await say("Delete my weekdays reminder schedule", TOOLS([{"tool": "beyondrep_reminders", "action": "delete_preset", "presetName": "weekdays"}]))
        assert (await kv("workoutReminderPresets"))["presets"] == [], await kv("workoutReminderPresets")
        await say("Save my current reminder schedule as Mornings", TOOLS([{"tool": "beyondrep_reminders", "action": "save_preset", "presetName": "Mornings"}]))
        r = await say("Save it as mornings again", TOOLS([{"tool": "beyondrep_reminders", "action": "save_preset", "presetName": "mornings"}]))
        presets = (await kv("workoutReminderPresets"))["presets"]
        assert [x["name"] for x in presets] == ["Mornings"], presets
        assert "already matches" in r, r
        print("  ok reminder presets are deleted and saved by name, and an unchanged re-save is reported, not failed")

        # Library workout to a named weekday: a taken day is refused, a free day is used and read back.
        info = await page.evaluate("""async()=>{const p=await RWDB.get('programs','contracts');const used=p.blocks[0].days.map(d=>d.dow);
          return {used, free:[0,1,2,3,4,5,6].find(d=>!used.includes(d)), name:RWWorkoutLibrary.listWorkouts([])[0].name}}""")
        dowl = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]
        r = await say("Add it on a busy day", TOOLS([{"tool": "beyondrep_workout", "action": "add_library_to_program", "reason": info["name"], "day": dowl[info["used"][0]]}]))
        assert "already has" in r, r
        await say("Add it on my free day", TOOLS([{"tool": "beyondrep_workout", "action": "add_library_to_program", "reason": info["name"], "day": dowl[info["free"]]}]))
        days = await page.evaluate("async()=>(await RWDB.get('programs','contracts')).blocks[0].days.map(d=>d.dow)")
        assert sorted(days) == sorted(info["used"] + [info["free"]]), (days, info)
        print("  ok a library workout goes on the weekday asked for; a day that already has a workout is refused")

        # Body check-in reminder through RWBody's own change function and state.
        await say("Remind me to check in every 14 days", TOOLS([{"tool": "beyondrep_body", "action": "reminder_set", "enabled": True, "cadenceDays": 14}]))
        rem = await kv("bodyReminder")
        state = await page.evaluate("async()=>{const r=await RWDB.get('kv','bodyReminder');return RWBody.reminderState(r,new Date().toISOString().slice(0,10),[])}")
        assert rem and state, (rem, state)
        assert json.dumps(rem).find("14") >= 0, rem
        print("  ok a body check-in reminder is saved in RWBody's own format and reads back")

        # Fitness tests: a custom test, an attempt and a goal pass RWFitnessTests' own validation.
        r1 = await say("Make a custom mile run test", TOOLS([{"tool": "beyondrep_profile", "fitnessTest": {"action": "create", "name": "Mile run", "metric": "time", "unit": "min", "higherIsBetter": False}}]))
        r2 = await say("I ran the mile in 8.5 minutes", TOOLS([{"tool": "beyondrep_profile", "fitnessTest": {"action": "log", "name": "Mile run", "value": 8.5}}]))
        valid = await page.evaluate("""async()=>{const raw=await RWDB.get('kv','fitnessTests');
          const digest=async v=>{const b=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(v));return [...new Uint8Array(b)].map(x=>x.toString(16).padStart(2,'0')).join('')};
          const st=await RWFitnessTests.validateState(raw,digest);return {tests:st.tests.map(t=>t.spec.label),results:(st.results||raw.results||[]).length}}""")
        assert "Mile run" in valid["tests"] and valid["results"] >= 1, (valid, r1, r2)
        print("  ok a custom fitness test and an attempt pass the Fitness tests screen's own validation")

        assert not errors, errors
        await b.close()
        print("PASS coach_saved_data_contracts_accept")

asyncio.run(main())
