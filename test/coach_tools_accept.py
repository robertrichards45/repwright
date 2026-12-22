"""Coach app tools (owner directive 2026-12-18: one conversational AI with controlled access to the whole app).
The AI asks for data in a beyondrep-tools block and gets it back for a second reply; it asks for actions (on-device
structured memory, body, food logging, settings) and the app runs them through verified, undoable paths, reports each result itself,
and never lets the AI's own words claim success. A disabled generic command is reported as not done, with no
further AI call. Mocked AI."""
import asyncio, json, os, datetime
from playwright.async_api import async_playwright
src = open(os.path.join(os.path.dirname(__file__), "coach_matrix_accept.py")).read().split("SCENARIOS = [")[0]
exec(src)
TOOLS = lambda calls: "```beyondrep-tools\n" + json.dumps({"calls":calls}) + "\n```"

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx = await b.new_context(viewport={"width":390,"height":844}, service_workers="block")
        calls, reply = [], {"text":""}
        async def lb(r):
            u = r.request.url
            if not u.startswith(BASE+"/"): return await r.abort()
            if u.endswith("/api/health"): return await r.fulfill(json={"ok":True,"ai":True,"provider":"openai","passcode":False})
            if "/api/ai" in u:
                calls.append(json.loads(r.request.post_data or "{}"))
                t = reply["text"].pop(0) if isinstance(reply["text"], list) else reply["text"]
                return await r.fulfill(json={"text":t})
            return await r.continue_()
        await ctx.route("**/*", lb)
        page = await ctx.new_page(); errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
        await page.goto(BASE+"/#today"); await page.wait_for_function(READY)
        await page.evaluate(SEED, True)
        today = await page.evaluate("()=>{const d=new Date();return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0')}")
        await page.evaluate("""async(day)=>{const s=await RWDB.get('kv','state');Object.assign(s.settings,{aiConsent:true,aiConsentProvider:'openai',nutritionOn:true,restDefault:90});
          s.coachMemory=[];await RWDB.put('kv','state',s);await RWDB.put('meals',day,[{id:'f1',name:'Greek yogurt',cal:150,protein:15,carbs:8,fat:4}]);
          const y=new Date(Date.now()-864e5),yd=y.getFullYear()+'-'+String(y.getMonth()+1).padStart(2,'0')+'-'+String(y.getDate()).padStart(2,'0');
          await RWDB.put('meals',yd,[{id:'o1',name:'Oatmeal',cal:300,protein:10,carbs:54,fat:5}]);}""", today)
        await page.goto(BASE+"/#today"); await page.reload(); await page.wait_for_function(READY)
        await page.goto(BASE+"/#coach"); await page.locator("#coachIn").wait_for()
        async def say(words, ai_text=None):
            if ai_text is not None: reply["text"] = ai_text
            n = await page.locator("#chat .msg.a").count()
            await page.locator("#coachIn").fill(words); await page.locator("#coachIn").press("Enter")
            await page.wait_for_function("n=>document.querySelectorAll('#chat .msg.a').length>n&&!document.querySelector('#chat .spin')", arg=n, timeout=15000)
            await page.wait_for_timeout(900)
            return " // ".join([await page.locator("#chat .msg.a").nth(i).inner_text() for i in range(n, await page.locator("#chat .msg.a").count())])
        async def confirm():
            await page.locator("[data-act=coachChangeConfirm]").last.click(); await page.wait_for_timeout(900)
        state = lambda: page.evaluate("async()=>{const s=await RWDB.get('kv','state');return {rest:s.settings.restDefault,memory:(s.coachMemory||[]).map(m=>m.text)}}")
        meals = lambda: page.evaluate("async(d)=>(await RWDB.get('meals',d)||[]).map(f=>f.name)", today)

        # Enter typed Coach and exercise the shared dispatcher with actual IndexedDB storage.
        active = lambda: page.evaluate("async()=>await RWDB.get('kv','active')")
        original = await active()
        result = await say("Could you manage the countdown for this recovery block?",
                           TOOLS([{"tool":"timer","action":"start_rest","seconds":60}]))
        assert "Started a 60-second rest timer" in result and (await active())["restEnd"] > 0, result
        result = await say("Please run the remaining steps in the countdown check we discussed.",
                           TOOLS([{"tool":"timer","action":"pause"},{"tool":"timer","action":"resume"},
                                  {"tool":"timer","action":"start_timed_exercise","seconds":60},
                                  {"tool":"timer","action":"reset"}]))
        assert all(message in result for message in ("Timer paused", "Timer resumed", "timed-exercise countdown", "Timer stopped and reset")), result
        after = await active()
        assert after["id"] == original["id"] and after["exercises"] == original["exercises"], after
        assert after["restEnd"] == 0 and not after.get("restPausedMs") and not after.get("phaseTimer"), after
        print("  ok typed Coach timer lifecycle verifies the exact IndexedDB workout and preserves all logged sets")

        n0 = len(calls)
        r = await say("how much protein have I had today and is that enough?",
                      ["Let me check your diary.\n" + TOOLS([{"tool":"read","name":"nutrition","args":{"date":"today"}}]),
                       "You've had 15 g of protein so far, all from Greek yogurt. Aim for roughly 140 g today."])
        assert len(calls) == n0 + 2, "a read costs exactly one extra AI round"
        second = calls[-1]["messages"][-1]["content"]
        assert "APP DATA" in second and "Greek yogurt" in second and '"protein":15' in second.replace(" ", ""), second[:400]
        assert "15 g of protein" in r and "beyondrep-tools" not in r, r
        assert calls[n0]["tier"] == "standard" and calls[n0 + 1]["tier"] == "standard", (calls[n0].get("tier"), calls[n0 + 1].get("tier"))
        print("  ok a read tool returns this device's data to the AI, which answers from it in one extra round (economical model)")

        r = await say("I had 2 eggs and toast for breakfast",
                      "Nice. I've logged your breakfast.\n" + TOOLS([{"tool":"food_log","meal":"breakfast","date":"today","items":[
                        {"name":"2 large eggs","cal":143,"protein":12.6,"carbs":0.7,"fat":9.5},{"name":"1 slice whole wheat toast","cal":80,"protein":4,"carbs":14,"fat":1}]}]))
        assert "I've logged" not in r and await meals() == ["Greek yogurt"], ("nothing logged or claimed before the yes", r)
        assert "about 223 kcal" in r, r
        await confirm()
        assert await meals() == ["Greek yogurt", "2 large eggs", "1 slice whole wheat toast"], await meals()
        last = await page.locator("#chat .msg.a").last.inner_text()
        assert "Logged breakfast" in last, last
        await say("undo that")
        assert await meals() == ["Greek yogurt"], await meals()
        print("  ok food from a description is reviewed, saved, read back and undoable; the AI's own claim is removed")

        r = await say("can you make my default rest 2 minutes?",
                      "Sure, two minutes between sets by default.\n" + TOOLS([{"tool":"setting","key":"restDefault","value":120}]))
        assert (await state())["rest"] == 90 and "Change Default rest to 120 s?" in r, r
        await confirm()
        assert (await state())["rest"] == 120, await state()
        await say("undo that")
        assert (await state())["rest"] == 90, await state()
        print("  ok a setting change is reviewed, saved, verified and undoable")

        r = await say("I really can't stand burpees, keep that in mind",
                      "Got it.\n" + TOOLS([{"type":"function_call","name":"beyondrep_memory","arguments":json.dumps({"action":"remember","text":"I hate burpees"})}]))
        assert "Save “I hate burpees” to Coach memory?" in r or "burpees" in r, r
        assert not any("burpees" in m for m in (await state())["memory"])
        await confirm()
        assert any("burpees" in m for m in (await state())["memory"]), await state()
        print("  ok a native structured memory tool requires review before saving")

        n0 = len(calls)
        unchanged=await state()
        r = await say("book me a massage for friday", "I'll see what I can do.\n" + TOOLS([{"tool":"command","text":"book a massage on friday at 5pm"}]))
        assert len(calls) == n0 + 1 and "Nothing changed" in r, (len(calls) - n0, r)
        assert await state()==unchanged and not await page.locator("[data-act=coachChangeConfirm]").count()
        print("  ok a command the app doesn't know is reported as not done and never goes back to the AI")

        r = await say("log a coffee with milk, set my rest to 2 minutes and aim me at 180 grams of protein a day",
                      "On it.\n" + TOOLS([{"tool":"food_log","meal":"snack","items":[{"name":"Coffee with milk","cal":40,"protein":2,"carbs":4,"fat":2}]},
                                          {"tool":"setting","key":"restDefault","value":120},
                                          {"tool":"nutrition_target","protein":180}]))
        assert "Log this snack" in r and (await state())["rest"] == 90, r
        assert calls[-1]["tier"] == "strong", "several instructions at once go to the stronger model"
        n0 = len(calls)
        r = await say("okay, thanks")
        assert "Nothing changed" in r and len(calls) == n0
        assert "Coffee with milk" not in await meals() and (await state())["rest"] == 90
        assert await page.locator("[data-act=coachChangeConfirm]").count() == 1
        r = await say("yes")
        assert "Coffee with milk" in await meals() and "Change Default rest to 120 s?" in r, r
        r = await say("yes")
        # Coach's targets are the Nutrition screen's (one set, reviewed through the profile planner).
        assert (await state())["rest"] == 120 and "daily protein" in r.lower() and "180 g" in r, r
        await say("yes")
        t = await page.evaluate("async()=>(await RWDB.get('kv','state')).profile.foodPreferences.protein")
        assert t == 180, t
        print("  ok three actions in one message are reviewed one at a time; each 'yes' answers one review")
        r = await say("log afternoon tea with milk, set default rest to 150 seconds and aim me at 190 grams of protein a day",
                      TOOLS([{"tool":"food_log","meal":"snack","items":[{"name":"Afternoon tea with milk","cal":30}]},
                             {"tool":"setting","key":"restDefault","value":150},{"tool":"nutrition_target","protein":190}]))
        assert "Log this snack" in r and (await state())["rest"]==120,r
        n0=len(calls)
        await page.locator("[data-act=coachChangeCancel]").last.click()
        await page.wait_for_timeout(400)
        assert "Afternoon tea with milk" not in await meals() and (await state())["rest"]==120
        assert await page.locator("[data-act=coachChangeConfirm]").count()==0 and len(calls)==n0
        assert await page.evaluate("async()=>(await RWDB.get('kv','state')).profile.foodPreferences.protein")==180
        print("  ok cancellation discards outstanding model actions without a second provider call")
        n0 = len(calls)
        r = await say("how am I doing against my protein goal?",
                      ["Checking.\n" + TOOLS([{"tool":"read","name":"nutrition","args":{"date":"today"}}]), "You're at 17 g of your 180 g target."])
        assert '"dailyTargets":{"protein":180}' in calls[-1]["messages"][-1]["content"].replace(" ", ""), calls[-1]["messages"][-1]["content"][:300]
        print("  ok saved targets are part of the diary the AI reads")

        r = await say("turn on rpe please", 'Sure.\n```json\n{"tool":"setting","key":"showRpe","value":true}\n```')
        assert "Change Show RPE to On?" in r and "```" not in r and '"tool"' not in r, r
        await say("no")
        r = await say("turn off vibration", 'Okay.\n{"tool":"setting","key":"vibrate","value":false}')
        assert "Change Vibration to Off?" in r and '"tool"' not in r, r
        await say("no")
        r = await say("make my default rest 100 seconds", 'Here.\n```beyondrep-change\n{"title":"Rest","scope":"settings","operations":[{"op":"replace","from":"restDefault","to":"restDefault","value":100}]}\n```')
        assert "Change Default rest to 100 s?" in r, r
        await say("no")
        print("  ok tool calls in a json fence, a bare JSON line or a settings-scoped change block are all understood")
        n0 = len(calls)
        r = await say("weighed in at 198 this morning", ["Thanks, your weight is recorded as 198 pounds today.",
                      "Logging it.\n" + TOOLS([{"tool":"body","action":"log","metric":"weight","value":198,"unit":"lb"}])])
        assert len(calls) == n0 + 2 and "is recorded" not in r and "198" in r and "Save it?" in r, r
        await say("no")
        print("  ok a reply that says something was recorded is asked once more for the block, and the app runs it")

        r = await say("noted, also remember I train mornings and turn on rpe", 'Sure.\n```json\n{"tool":"setting","key":"showRpe","value":true}\n{"tool":"memory","action":"remember","text":"I train mornings"}\n```')
        assert "Change Show RPE to On?" in r and "```" not in r, r
        r = await say("yes")
        assert "Save “I train mornings” to Coach memory?" in r, ("a queued memory edit runs after a confirmation", r)
        await say("yes")
        assert any("mornings" in m for m in (await state())["memory"]), await state()
        print("  ok several calls in one json fence are queued; a queued memory edit runs after the previous yes")
        r = await say("put yesterday's oatmeal in for today", 'Here.\n' + TOOLS([{"tool":"food_log","meal":"breakfast","items":[{"name":"Oatmeal"}]}]))
        assert "about 300 kcal" in r, ("an item named without numbers takes them from the diary", r)
        await say("no")
        print("  ok food named without numbers takes them from the latest diary entry of that name")
        n0 = len(calls)
        r = await say("weighed 199 today", ["Noted your weight at 199 pounds.", "Logging.\n" + TOOLS([{"tool":"body","action":"log","metric":"weight","value":199,"unit":"lb"}])])
        assert len(calls) == n0 + 2 and "Save it?" in r, r
        await say("no")
        print("  ok 'noted your weight' without a block is asked once more for it")

        r = await say("honestly I think in kilos, can we use those", "Switching to kilograms.\n```beyondrep-setting\n{\"key\":\"units\",\"value\":\"kg\"}\n```")
        assert "Change Units to kg?" in r and "beyondrep-setting" not in r, r
        await say("yes")
        u = await page.evaluate("async()=>(await RWDB.get('kv','state')).settings.units"); assert u == "kg", u
        await say("undo that")
        r = await say("my day should start at 4 am", "Sure.\n" + TOOLS([{"tool":"setting","key":"workoutDayStart","value":"4:00 AM local time"}]))
        assert "Change Workout day starts to 4:00 AM" in r, r
        await page.locator("[data-act=coachChangeCancel]").last.click(); await page.wait_for_timeout(500)
        r = await say("stop buzzing my phone", ["I will disable vibration for you.", "Vibration off.\n" + TOOLS([{"tool":"setting","key":"vibrate","value":False}])])
        assert "Change Vibration to Off?" in r, r
        await page.locator("[data-act=coachChangeCancel]").last.click(); await page.wait_for_timeout(500)
        print("  ok invented tool fences, loose time formats and 'I will enable…' promises still end in the right reviewed setting")

        r = await say("I had a banana", "Logging it.\n```beyondrep-tools\n{\"food_log\":{\"meal\":\"snack\",\"items\":[{\"name\":\"Banana\",\"cal\":105}]}}\n```")
        assert "Log this snack" in r, r
        await page.locator("[data-act=coachChangeCancel]").last.click(); await page.wait_for_timeout(500)
        print("  ok a tool written as a key ({\"food_log\":{…}}) is read the same way")

        r = await say("remember that I'm traveling until the 28th")
        assert "until" in r.lower() and "temporary" in r.lower(), r
        await confirm()
        mem = await page.evaluate("async()=>(await RWDB.get('kv','state')).coachMemory")
        assert any("traveling" in m["text"] and m.get("until", "").endswith("-28") for m in mem), mem
        print("  ok a temporary note is saved with its end date (and stops reaching Coach after it)")

        r = await say("set my rest to 2 seconds", "Done.\n" + TOOLS([{"tool":"setting","key":"restDefault","value":2}]))
        assert (await state())["rest"] == 120 and "Nothing changed" in r, r
        print("  ok an out-of-range setting is refused by the app")
        assert not errors, errors
    print("PASS Coach app tools: reads, food logging, settings and on-device commands, all verified by the app")
asyncio.run(main())
