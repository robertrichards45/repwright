"""Coach chooses a meal plan and turns carb cycling on or off (Codex P1 on #1322: the planner's new choices must be
reachable by typed and voice Coach through a structured, validated tool with read-back). beyondrep_nutrition set_plan
shows a review card with the old and new goals; confirming saves the same goals the planner saves; Undo restores
them. Real app and IndexedDB, mocked AI, external hosts blocked."""
import asyncio, json, os
from playwright.async_api import async_playwright, expect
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
            if "/api/ai" in u: return await r.fulfill(json={"text": reply["text"]})
            return await r.continue_()
        await ctx.route("**/*", lb)
        page = await ctx.new_page(); errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
        await page.goto(BASE + "/#today"); await page.wait_for_function(READY)
        await page.evaluate(SEED, True)
        await page.evaluate("""async()=>{const s=await RWDB.get('kv','state');Object.assign(s.settings,{nutritionOn:true,aiConsent:true,aiConsentProvider:'openai'});
          s.profile={...s.profile,weightLb:200,heightIn:70,age:32,trainingSex:'male',activity:'light',daysPerWeek:4,foodPreferences:{calories:2500,protein:150}};
          await RWDB.put('kv','state',s);}""")
        await page.reload(); await page.wait_for_function(READY)
        stored = lambda: page.evaluate("async()=>{const s=await RWDB.get('kv','state');return {fp:s.profile.foodPreferences,plan:s.nutritionPlan||null};}")

        await page.goto(BASE + "/#coach"); await page.locator("#coachIn").wait_for()
        async def say(words, text):
            reply["text"] = text
            n = await page.locator("#chat .msg.a").count()
            await page.locator("#coachIn").fill(words); await page.locator("#coachIn").press("Enter")
            await page.wait_for_function("n=>document.querySelectorAll('#chat .msg.a').length>n&&!document.querySelector('#chat .spin')", arg=n, timeout=15000)
            await page.wait_for_timeout(500)

        # Nothing is saved until the card is confirmed.
        await say("put me on a contest prep plan with carb cycling", TOOLS([{"tool": "nutrition", "action": "set_plan", "planType": "contest", "pace": "slow", "carbCycling": True}]))
        card = page.locator("#chat .cc-card").last
        await expect(card).to_contain_text("Contest prep with carb cycling")
        await expect(card).to_contain_text("2,500 kcal")
        await expect(card).to_contain_text("high")
        assert (await stored())["plan"] is None
        await card.locator("[data-act=coachChangeConfirm]").click()
        await expect(card).to_contain_text("Saved", timeout=10000)
        s = await stored()
        assert s["plan"]["type"] == "contest" and s["plan"]["rate"] == 0.005 and s["plan"]["carbCycle"]["on"] is True, s
        assert s["fp"]["calories"] == s["plan"]["targets"]["cal"] != 2500, s
        print("  ok Coach's contest prep plan with carb cycling waits for a yes, then saves the same goals as the planner")

        # Turning carb cycling off keeps the plan and its goals.
        await say("turn off carb cycling", TOOLS([{"tool": "nutrition", "action": "set_plan", "carbCycling": False}]))
        card = page.locator("#chat .cc-card").last
        await expect(card).to_contain_text("Contest prep")
        await card.locator("[data-act=coachChangeConfirm]").click()
        await expect(card).to_contain_text("Saved", timeout=10000)
        off = await stored()
        assert off["plan"]["type"] == "contest" and off["plan"]["carbCycle"] is None and off["fp"]["calories"] == s["fp"]["calories"], off
        print("  ok turning carb cycling off keeps contest prep and the same daily goal")

        # Undo on that card puts carb cycling back exactly.
        await card.locator("[data-act=coachChangeUndo], button", has_text="Undo").first.click()
        await page.wait_for_function("async()=>!!(await RWDB.get('kv','state')).nutritionPlan?.carbCycle?.on", timeout=8000)
        print("  ok Undo restores the previous plan")

        # A bad value is turned away by the tool's checks, with nothing saved.
        before = await stored()
        await say("make it keto", TOOLS([{"tool": "nutrition", "action": "set_plan", "planType": "keto"}]))
        assert await stored() == before
        assert not errors, errors
        await b.close()
        print("PASS coach_meal_plan_accept")

asyncio.run(main())
