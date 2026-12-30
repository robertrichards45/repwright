"""Meal plans by goal, with optional carb cycling (owner, 2026-12-29: "It always builds the same nutrition plan ...
you have need to have different meal plans based on what they're looking for. and add Carb cycling"; "The carbs
cycling will be an option, right?"). The planner works out daily targets for the plan type, builds meals with portions
that differ on each build, saves the targets as the daily goals with Undo, and with carb cycling on the Nutrition screen
shows that weekday's high-, medium- or low-carb goal. Also: no goal set shows a way to work one out."""
import asyncio, os, re
from playwright.async_api import async_playwright, expect

BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
SEED = """async()=>{const s=await RWDB.get('kv','state')||window.__rw.state.S;
 Object.assign(s,{imported:true,welcomeDismissed:true});s.settings.nutritionOn=true;
 s.profile={...(s.profile||{}),weightLb:200,heightIn:70,age:32,trainingSex:'male',activity:'light',daysPerWeek:4,foodPreferences:{}};
 const lib=RWWorkoutLibrary, tpl=lib.listCatalog()[0], p=lib.materializeProgram(tpl.id,{newId:'mealplan'});
 s.activeProgramId=p.id; await RWDB.put('programs',p.id,p); await RWDB.put('kv','state',s);
 const d=new Date(),day=d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');
 await RWDB.put('meals',day,[{id:'m1',name:'Rice bowl',cal:480,protein:30,carbs:60,fat:12,at:Date.now()}]);}"""


async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx = await browser.new_context(viewport={"width": 390, "height": 844}, service_workers="block")
        async def local_route(r):
            if not r.request.url.startswith(BASE+"/"):
                return await r.abort()
            if r.request.url.split("?")[0]==BASE+"/app.js":
                # Test-only access to the real block-scoped structured tool dispatcher.
                # The shipped app never exposes this hook.
                source=await r.fetch()
                body=await source.text()
                marker="window.__rw = "
                assert marker in body
                body=body.replace(marker,"window.__testGroceryRead = (name,args) => coachExecuteUnifiedTool(name,args);\n"+marker,1)
                return await r.fulfill(response=source,body=body)
            return await r.continue_()
        await ctx.route("**/*",local_route)
        page = await ctx.new_page(); errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
        await page.goto(BASE + "/#fuel"); await page.wait_for_timeout(700)
        await page.evaluate(SEED); await page.reload(); await page.wait_for_timeout(1000)

        # No goal yet: the screen shows what's eaten and offers to work out a goal.
        prompt = page.locator(".fuel-goal-prompt")
        await expect(prompt).to_contain_text("Set a daily goal to see how much is left")
        await expect(page.locator(".fuel-ring-center")).to_contain_text("480")
        await prompt.get_by_role("button", name="Work out my goals").click()
        panel = page.locator("#sheet")
        targets = panel.locator("#mpTargets")
        await expect(targets).to_contain_text("kcal")
        assert not await panel.locator("#mpCycle").is_checked(), "carb cycling must be off unless turned on"

        async def daily():
            text = await targets.locator("[data-mp-daily]").inner_text()
            return int(re.search(r"([\d,]+) kcal", text).group(1).replace(",", ""))
        seen = {}
        for kind in ["maintain", "fatloss", "gain", "contest"]:
            await panel.locator("#mpType").select_option(kind)
            seen[kind] = await daily()
        assert seen["fatloss"] < seen["maintain"] < seen["gain"], seen
        await expect(panel.locator("#mpRateWrap")).to_be_visible()
        await expect(targets).to_contain_text("Helms")
        await panel.locator("#mpType").select_option("maintain")
        await expect(panel.locator("#mpRateWrap")).to_be_hidden()
        print("  ok plan types give different daily targets (fat loss < maintain < gain); carb cycling starts off", seen)

        # Each build gives meals with portions near the targets, and a different mix each time.
        await panel.locator("#mpType").select_option("contest")
        mixes = set()
        for _ in range(3):
            await panel.get_by_role("button", name="Build offline").click()
            portions = panel.locator("[data-mp-portions]")
            await expect(portions).to_contain_text("Meals with portions for your targets")
            total = int(re.search(r"Total about ([\d,]+) kcal", await portions.inner_text()).group(1).replace(",", ""))
            assert abs(total - seen["contest"]) / seen["contest"] < .2, (total, seen["contest"])
            mixes.add(await portions.locator("ol").first.inner_text())
        assert len(mixes) >= 2, "three builds gave the same meals"
        print("  ok meals with portions land near the targets and change on each build")

        # Carb cycling, turned on: a week from the active plan; save as daily goals; Nutrition follows the weekday.
        await panel.locator("#mpCycle").check()
        await expect(targets.locator("table.mp-cycle")).to_be_visible()
        rows = targets.locator("table.mp-cycle tr")
        assert await rows.count() == 7
        kinds = await rows.locator("td:nth-child(2)").all_inner_texts()
        assert "High-carb" in kinds and "Low-carb" in kinds, kinds
        await panel.get_by_role("button", name=re.compile("^Use as my daily goals")).click()
        await expect(panel.locator("#mpUseGoals")).to_have_text("✓ Saved as your daily goals")
        # Undo puts the old (empty) goals back; then save again.
        await page.locator(".toast button", has_text="Undo").click()
        await page.wait_for_function("async()=>{const s=await RWDB.get('kv','state');return !s.nutritionPlan&&!s.profile.foodPreferences.calories;}", timeout=5000)
        await expect(panel.locator("#mpUseGoals")).to_be_enabled()
        await panel.get_by_role("button", name=re.compile("Use as my daily goals")).click()
        await expect(panel.locator("#mpUseGoals")).to_have_text("✓ Saved as your daily goals")
        stored = await page.evaluate("async()=>{const s=await RWDB.get('kv','state');return {fp:s.profile.foodPreferences,plan:s.nutritionPlan};}")
        assert stored["plan"]["type"] == "contest" and stored["plan"]["carbCycle"]["on"] is True, stored
        assert stored["fp"]["calories"] == stored["plan"]["targets"]["cal"], stored
        dow = await page.evaluate("()=>new Date().getDay()")
        today = stored["plan"]["carbCycle"]["byDow"][dow]
        await page.keyboard.press("Escape"); await page.goto(BASE + "/#fuel"); await page.wait_for_timeout(800)
        label = {"high": "High-carb day", "medium": "Medium-carb day", "low": "Low-carb day"}[today]
        await expect(page.locator(".fuel-day-type")).to_contain_text(label)
        want = stored["plan"]["carbCycle"]["types"][today]
        await expect(page.locator(".fuel-eaten")).to_contain_text(f"{want['cal']:,}")
        await expect(page.locator(".fuel-metric", has_text="Carbs")).to_contain_text(f"Goal {want['carbs']} g")
        await expect(page.locator(".fuel-goal-prompt")).to_have_count(0)
        print(f"  ok carb cycling saved with the goals; today ({today}) shows {want['cal']} kcal and {want['carbs']} g carbs")

        # Changing the goal by hand turns the cycle's day targets off.
        await page.evaluate("async()=>{const S=window.__rw.state.S;S.profile.foodPreferences={...S.profile.foodPreferences,calories:S.profile.foodPreferences.calories+50};await RWDB.put('kv','state',S);}")
        await page.reload(); await page.wait_for_timeout(900)
        await expect(page.locator(".fuel-day-type")).to_have_count(0)
        # A complete two-week plan, including carb-cycle repeats, saves the exact portion choices.
        await page.get_by_role("button",name="Meal planning",exact=True).click()
        await page.get_by_role("button",name="Open meal planner",exact=True).click()
        await panel.locator("#mpDays").select_option("14")
        await panel.locator("#mpType").select_option("maintain")
        await panel.locator("#mpCycle").check()
        await panel.get_by_role("button",name="Build offline").click()
        await expect(panel.locator("[data-mp-portions] .mp-day")).to_have_count(14)
        await expect(panel.locator("#mpPreview h4",has_text=re.compile(r"^Day \d+"))).to_have_count(14)
        portion_list=panel.locator('[data-grocery-kind="portions"]')
        recipe_list=panel.locator('[data-grocery-kind="outline"]')
        await expect(portion_list.locator("summary")).to_contain_text("14 days")
        await expect(recipe_list.locator("summary")).to_contain_text("14 days")
        document=await portion_list.locator("[data-grocery-text]").get_attribute("data-grocery-text")
        assert "14 days · 42 planned meals" in document
        outline_text=await recipe_list.locator("[data-grocery-text]").get_attribute("data-grocery-text")
        assert "14 days · 42 planned meals" in outline_text and "no measured portions" in outline_text
        await panel.get_by_role("button",name="Save this meal outline").click()
        await expect(panel.get_by_role("button",name="Saved on this device")).to_be_disabled()
        saved=await page.evaluate("async()=>{const s=await RWDB.get('kv','state');return [s.mealOutline,s.mealPortionPlan];}")
        assert len(saved[0])==14 and len(saved[1]["days"])==14
        # Independent totals from persisted meal rows, including both weeks, match the shared document.
        from collections import defaultdict
        totals=defaultdict(float)
        counts=defaultdict(int)
        for day in saved[1]["days"]:
            for meal in day["meals"]:
                for item in meal["items"]:
                    totals[item["name"],item["unit"]]+=item["amount"]
                for key in {(i["name"],i["unit"]) for i in meal["items"]}:
                    counts[key]+=1
        for (name,unit),amount in totals.items():
            assert f"{name} — {amount:g}{'' if unit=='each' else ' '+unit} ({counts[name,unit]} meal{'' if counts[name,unit]==1 else 's'})" in document
        await page.reload()
        await page.get_by_role("button",name="Meal planning",exact=True).click()
        await page.get_by_role("button",name="Grocery list",exact=True).click()
        await expect(portion_list).to_have_attribute("open","")
        assert await portion_list.locator("[data-grocery-text]").get_attribute("data-grocery-text")==document
        assert await recipe_list.locator("[data-grocery-text]").get_attribute("data-grocery-text")==outline_text
        print("  ok saved 14-day shopping lists match every actual meal and portion, including carb cycling")
        receipt=await page.evaluate("""()=>window.__testGroceryRead("beyondrep_read",{kind:"nutrition",args:{grocery:true}})""")
        assert receipt["ok"] and not receipt["saved"] and receipt["data"]["days"]==14
        assert {l["kind"] for l in receipt["data"]["lists"]}=={"portions","outline"}
        read_totals={(i["item"],i["unit"]):i["amount"] for g in next(l for l in receipt["data"]["lists"] if l["kind"]=="portions")["groups"] for i in g["items"]}
        assert read_totals==totals
        # Share uses the exact complete list; native Print passes an actual PDF to iOS file sharing.
        await page.evaluate("""()=>{window.__shared=null;Object.defineProperty(navigator,'share',{configurable:true,value:async v=>{window.__shared=v;}})}""")
        await portion_list.get_by_role("button",name="Share list").click()
        assert await page.evaluate("()=>window.__shared.text")==document
        await page.evaluate("""()=>{window.__printed=null;window.print=()=>{window.__printed=document.querySelector('#rw-grocery-print').textContent;window.dispatchEvent(new Event('afterprint'));};}""")
        await portion_list.get_by_role("button",name="Print list").click()
        assert await page.evaluate("()=>window.__printed")==document
        await expect(page.locator("#rw-grocery-print")).to_have_count(0)
        await page.evaluate("""()=>{window.__nativeGrocery=[];window.RW_NATIVE={textShare:true};window.ReactNativeWebView={postMessage(s){window.__nativeGrocery.push(JSON.parse(s));}};}""")
        await portion_list.get_by_role("button",name="Share list").click()
        await portion_list.get_by_role("button",name="Print list").click()
        messages=await page.evaluate("()=>window.__nativeGrocery")
        assert any(m.get("type")=="shareText" and m.get("message")==document for m in messages)
        pdf=next(m for m in messages if m.get("type")=="share" and m.get("mime")=="application/pdf")
        assert pdf["filename"]=="beyondrep-grocery-list.pdf" and pdf["data"].startswith("%PDF-1.4")
        assert "14 days" in pdf["data"]
        await page.evaluate("()=>{delete window.RW_NATIVE;delete window.ReactNativeWebView;}")
        print("  ok full grocery list shares and prints, including native printable PDF bridge")
        assert not errors, errors
        await ctx.close(); await browser.close()
    print("PASS meal_plan_types_accept")

asyncio.run(main())
