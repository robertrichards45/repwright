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
        await ctx.route("**/*", lambda r: r.continue_() if r.request.url.startswith(BASE + "/") else r.abort())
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
        await expect(page.locator(".fuel-budget")).to_contain_text(f"{want['cal']:,}")
        await expect(page.locator(".fuel-metric", has_text="Carbs")).to_contain_text(f"Goal {want['carbs']} g")
        await expect(page.locator(".fuel-goal-prompt")).to_have_count(0)
        print(f"  ok carb cycling saved with the goals; today ({today}) shows {want['cal']} kcal and {want['carbs']} g carbs")

        # Changing the goal by hand turns the cycle's day targets off.
        await page.evaluate("async()=>{const S=window.__rw.state.S;S.profile.foodPreferences={...S.profile.foodPreferences,calories:S.profile.foodPreferences.calories+50};await RWDB.put('kv','state',S);}")
        await page.reload(); await page.wait_for_timeout(900)
        await expect(page.locator(".fuel-day-type")).to_have_count(0)
        assert not errors, errors
        await ctx.close(); await browser.close()
    print("PASS meal_plan_types_accept")

asyncio.run(main())
