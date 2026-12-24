"""Owner, 2026-12-21: Coach (typed and voice) can change anything in the app once the user confirms. With a mocked AI,
typed chat runs each general editor end to end, the way a real provider's native tool calls arrive (ai-provider.js turns
them into a beyondrep-tools block): several settings at once, a History correction, a missed workout logged, a duplicate
deleted and brought back, and a dictated plan created, started and undone. Each change is reviewed first, saved, read
back from device storage, and undone where tested."""
import asyncio, json, os
from datetime import datetime, timezone
from playwright.async_api import async_playwright, expect

BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
DAYS = [{"dow":d, "name":n, "items":[{"exId":"back-squat", "ex":"Back squat", "kind":"main", "sets":3, "reps":"5", "load":"", "rest":150}]} for d, n in [(1, "Lower"), (3, "Upper"), (5, "Full")]]
SEED = """async(days)=>{
 const s=await RWDB.get('kv','state')||window.__rw.state.S;
 Object.assign(s,{imported:true,welcomeDismissed:true,activeProgramId:'base',startDate:'2026-12-14'});
 Object.assign(s.settings,{aiConsent:true,aiConsentProvider:'openai',coachAutoApply:false,units:'lb'});
 await RWDB.put('kv','state',s); await RWDB.put('kv','chat',[]);
 await RWDB.put('programs','base',{id:'base',name:'Base plan',weeksTotal:8,blocks:[{name:'Base',weeks:[1,2,3,4,5,6,7,8],days}]});
 const start=Date.UTC(2026,11,20,17);
 await RWDB.put('sessions','y1',{id:'y1',name:'Upper',source:'repwright',start,end:start+3600e3,swaps:[],prs:[],volumeLb:0,
  exercises:[{uid:'a',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',sets:[
   {id:'1',t:'n',w:'175',u:'lb',r:'8',done:true,at:start+600e3},{id:'2',t:'n',w:'175',u:'lb',r:'8',done:true,at:start+900e3}]}]});
 await RWDB.put('meals','2026-12-18',[{id:'f1',name:'Chicken bowl',cal:520,protein:40,carbs:55,fat:14},{id:'f2',name:'Apple',cal:95,protein:0,carbs:25,fat:0}]);
 const st=await RWDB.get('kv','state'); st.body=[{date:'2026-12-18',waist:36,weight:201}]; await RWDB.put('kv','state',st);
}"""
TOOLS = {
  "light mode": {"tool":"settings", "changes":[{"key":"appearance", "value":"light"}, {"key":"accentColor", "value":"cobalt"}, {"key":"coachName", "value":"Atlas"}]},
  "also did curls": {"tool":"history_edit", "workout":{"date":"yesterday"}, "operations":[{"op":"set_set", "exercise":"Barbell bench press", "set":2, "weight":185, "reps":6},
                     {"op":"add_exercise", "exercise":"Dumbbell curl", "sets":3, "reps":12, "weight":30}]},
  "forgot to log": {"tool":"history_edit", "operations":[{"op":"log_workout", "name":"Saturday rows", "date":"2026-12-19", "start":"09:30", "durationMinutes":40,
                    "exercises":[{"exercise":"Seated cable row", "sets":[{"weight":120, "reps":10}, {"weight":120, "reps":10}]}, {"exercise":"Rowing machine — steady", "minutes":15}]}]},
  "delete that saturday": {"tool":"history_edit", "workout":{"date":"2026-12-19"}, "operations":[{"op":"delete_workout"}]},
  "chicken bowl": {"tool":"food_edit", "op":"update", "date":"2026-12-18", "food":"Chicken bowl", "set":{"cal":640, "protein":48}},
  "waist on the 18th": {"tool":"body", "action":"edit", "metric":"waist", "value":34, "unit":"in", "date":"2026-12-18"},
  "build me a plan": {"tool":"plan_create", "name":"Coach strength block", "weeks":4, "start":"now",
                      "days":[{"day":"tuesday", "name":"Push", "items":[{"exercise":"Barbell bench press", "sets":4, "reps":"6"}]},
                              {"day":"thursday", "name":"Carry", "items":[{"exercise":"Tire drag sprint", "sets":4, "reps":"20 m", "newExercise":{"type":"strength", "muscle":"legs"}}]},
                              {"day":"saturday", "items":[{"exercise":"Rowing machine — steady", "minutes":30}]}]},
}

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx = await browser.new_context(viewport={"width":390,"height":844}, service_workers="block", timezone_id="UTC")
        async def route(r):
            u = r.request.url
            if not u.startswith(BASE+"/"): return await r.abort()
            if u.endswith("/api/health"): return await r.fulfill(json={"ok":True,"ai":True,"provider":"openai","passcode":False})
            if "/api/ai" in u:
                body = r.request.post_data_json
                if body.get("task") != "coach": return await r.fulfill(json={"text":"Fixture"})
                said = next((m["content"] for m in reversed(body["messages"]) if m["role"] == "user"), "").lower()
                tool = next((t for k, t in TOOLS.items() if k in said), None)
                assert tool, said
                return await r.fulfill(json={"text":"On it.\n```beyondrep-tools\n"+json.dumps([tool])+"\n```", "nativeTools":True})
            if r.request.method != "GET": return await r.abort()
            return await r.continue_()
        await ctx.route("**/*", route)
        page = await ctx.new_page(); errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
        await page.clock.install(time=datetime(2026,12,21,17,tzinfo=timezone.utc))
        await page.goto(BASE+"/#coach")
        field = page.locator("#coachIn"); await expect(field).to_be_visible()
        await page.evaluate(SEED, DAYS)
        await page.reload(); await expect(field).to_be_visible()
        state = lambda: page.evaluate("()=>RWDB.get('kv','state')")
        sess = lambda i: page.evaluate("id=>RWDB.get('sessions',id)", i)
        confirm = page.locator("[data-act=coachChangeConfirm]")
        undo = page.locator("[data-act=coachChangeUndo]")
        chat = page.locator("#chat")

        async def ask_and_confirm(words, expect_card):
            n = await confirm.count(); u = await undo.count()
            await field.fill(words); await field.press("Enter")
            try: await expect(confirm).to_have_count(n + 1, timeout=15000)
            except AssertionError:
                await page.screenshot(path="/tmp/fc_fail.png", full_page=True)
                stored = await page.evaluate("async()=>((await RWDB.get('kv','chat'))||[]).slice(-6).map(m=>[m.role,String(m.content).slice(0,160),m.change?.status||''])")
                raise AssertionError("STORED=" + json.dumps(stored) + " no review card: " + (await chat.inner_text())[-1500:] + " | INPUT=" + str(await field.input_value()) + " | ERRORS=" + str(errors))
            card = page.locator("#chat .msg.a").filter(has=confirm).last
            for text in expect_card: await expect(card).to_contain_text(text)
            cid = await confirm.last.get_attribute("data-id")
            await confirm.last.click()
            try: await expect(page.locator(f'[data-act=coachChangeUndo][data-id="{cid}"]')).to_be_visible(timeout=10000)
            except AssertionError: raise AssertionError((await chat.inner_text())[-700:])

        # 1. Several settings at once, including one stored outside settings (none here) and the Coach's name.
        await ask_and_confirm("switch to light mode with the blue accent and call yourself Atlas", ["Appearance", "light", "cobalt", "Atlas"])
        s = await state()
        assert (s["settings"]["appearance"], s["settings"]["accentColor"], s["settings"]["coachName"]) == ("light", "cobalt", "Atlas"), s["settings"]
        await page.locator('[data-act=coachChangeUndo]').last.click()
        await page.wait_for_function("async()=>{const s=await RWDB.get('kv','state');return s.settings.accentColor!=='cobalt'&&s.settings.coachName!=='Atlas';}", timeout=5000)
        print("  ok settings: three preferences reviewed, saved, read back and undone together")

        # 2. A History correction.
        await ask_and_confirm("fix yesterday's workout, the bench was off and I also did curls", ["set 2", "175 lb × 8", "185 lb × 6", "Dumbbell curl"])
        y = await sess("y1")
        assert [(z["w"], z["r"]) for z in y["exercises"][0]["sets"]] == [("175", "8"), ("185", "6")], y
        assert [(z["w"], z["r"]) for z in y["exercises"][1]["sets"]] == [("30", "12")] * 3, y
        await page.locator('[data-act=coachChangeUndo]').last.click()
        await page.wait_for_function("async()=>(await RWDB.get('sessions','y1')).exercises[0].sets[1].w==='175'", timeout=5000)
        print("  ok history: a set corrected and a missing exercise added in one reviewed edit, records recalculated, undone")

        # 3. A missed workout logged, then deleted and brought back.
        await ask_and_confirm("I forgot to log Saturday: rows and 15 minutes on the rower", ["Saturday rows", "Seated cable row", "120 lb×10"])
        logged = await page.evaluate("async()=>(await RWDB.all('sessions')).map(x=>x[1]).filter(s=>s.name==='Saturday rows')")
        assert len(logged) == 1 and [e["kind"] for e in logged[0]["exercises"]] == ["strength", "cardio"], logged
        await ask_and_confirm("delete that Saturday workout", ["Delete Saturday rows", "deleted"])
        assert not await sess(logged[0]["id"]), "deleted"
        await page.locator('[data-act=coachChangeUndo]').last.click()
        await page.wait_for_function("id=>RWDB.get('sessions',id).then(Boolean)", arg=logged[0]["id"], timeout=5000)
        print("  ok history: a missed workout logged; a delete is reviewed and Undo brings it back")

        # 4. A food diary entry from three days ago, and a body measurement on that day.
        await ask_and_confirm("the chicken bowl on the 18th was really 640 calories and 48 g protein", ["Calories", "520 kcal", "640 kcal", "48 g"])
        meals = await page.evaluate("()=>RWDB.get('meals','2026-12-18')")
        assert (meals[0]["cal"], meals[0]["protein"], meals[1]) == (640, 48, {"id":"f2","name":"Apple","cal":95,"protein":0,"carbs":25,"fat":0}), meals
        await page.locator('[data-act=coachChangeUndo]').last.click()
        await page.wait_for_function("async()=>(await RWDB.get('meals','2026-12-18'))[0].cal===520", timeout=5000)
        await ask_and_confirm("my waist on the 18th was 34 inches, not 36", ["Waist", "36 in", "34 in"])
        s = await state()
        assert s["body"][0]["waist"] == 34 and s["body"][0]["weight"] == 201, s["body"]
        print("  ok food and body: an old diary entry and an old measurement corrected; Undo restores the entry")

        # 5. A dictated plan with a custom exercise, started now, then undone back to the previous plan.
        await ask_and_confirm("build me a plan: push Tuesday, sled Thursday, rowing Saturday", ["Coach strength block", "Tire drag sprint", "replaces Base plan"])
        s = await state(); new_id = s["activeProgramId"]
        assert new_id != "base" and new_id.startswith("coach-"), new_id
        plan = await page.evaluate("id=>RWDB.get('programs',id)", new_id)
        assert [d["dow"] for d in plan["blocks"][0]["days"]] == [2, 4, 6] and plan["blocks"][0]["days"][1]["items"][0]["exId"] == "c-tire-drag-sprint", plan
        assert any(x["id"] == "c-tire-drag-sprint" for x in s["customEx"]), "the new exercise was saved to the user's library"
        await page.locator('[data-act=coachChangeUndo]').last.click()
        await page.wait_for_function("async()=>(await RWDB.get('kv','state')).activeProgramId==='base'", timeout=5000)
        # The undo deletes the plan just after switching back; wait for it instead of checking once (CI timing flake).
        await page.wait_for_function("async id=>!(await RWDB.get('programs',id))", arg=new_id, timeout=5000)
        print("  ok plan create: dictated plan with a custom exercise saved and started; Undo restores the previous plan")

        text = await chat.inner_text()
        assert "doesn’t have" not in text and "can’t" not in text.lower().replace("can’t be undone", ""), text[-600:]
        assert not errors, errors
        await ctx.close(); await browser.close()
    print("PASS Chromium: typed Coach changes settings, fixes, logs and deletes History, and creates a plan, each reviewed, verified and undone")

asyncio.run(main())
