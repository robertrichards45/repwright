"""Offline muscle-gain meal variety and saved-idea exclusion rechecks."""
import asyncio
import os
import re

from playwright.async_api import async_playwright, expect

BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")


async def check_grocery_list(panel):
    """Checking off groceries must not rebuild the outline or reset the scroll position."""
    grocery = panel.locator(".meal-grocery")
    await grocery.locator("summary").tap()
    await expect(grocery).to_have_attribute("open", "")
    items = grocery.get_by_role("checkbox")
    assert await items.count() >= 3
    scroll = panel.locator(".sheet")
    before = await panel.locator("#mpPreview ol").all_inner_texts()
    for i in range(3):
        item = items.nth(i)
        label = item.locator("..")
        await label.scroll_into_view_if_needed()
        top = await scroll.evaluate("el => el.scrollTop")
        assert top > 0, "grocery list must be below the top of the sheet"
        await label.tap()
        await expect(item).to_be_checked(timeout=2000)
        await expect(grocery).to_have_attribute("open", "")
        assert abs(await scroll.evaluate("el => el.scrollTop") - top) <= 2
    await expect(items.nth(0)).to_be_checked()
    await expect(items.nth(1)).to_be_checked()
    await items.nth(1).tap()
    await expect(items.nth(1)).not_to_be_checked()
    await expect(items.nth(0)).to_be_checked()
    await expect(items.nth(2)).to_be_checked()
    assert await panel.locator("#mpPreview ol").all_inner_texts() == before
    print("  ok repeated grocery check-offs stay in the list without changing the outline")


async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx = await browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
        await ctx.route("**/*", lambda r: r.continue_() if r.request.url.startswith(BASE + "/") else r.abort())
        page = await ctx.new_page()
        errors = []
        page.on("pageerror", lambda err: errors.append(str(err)))
        await page.goto(BASE + "/#fuel")
        await page.evaluate("()=>navigator.serviceWorker.ready")
        await page.reload()
        await ctx.set_offline(True)
        await page.reload()
        await page.get_by_role("button",name="Meal planning",exact=True).click()
        await page.get_by_role("button",name="Open meal planner",exact=True).click()
        panel = page.locator("#sheet")
        await panel.locator("#mpGoal").select_option("musclegain")
        await panel.locator("#mpDiet").select_option("vegan")
        await panel.locator("#mpDays").select_option("3")
        await panel.locator('[data-mp-exclude][value="sesame"]').check()
        await panel.locator('[data-mp-exclude][value="wheat"]').check()
        await panel.get_by_text("Set meal times (optional)",exact=True).click()
        times=["22:00","01:15","03:30"]
        for i,time in enumerate(times,1):
            await panel.get_by_label(f"Meal {i} time",exact=True).fill(time)
        await expect(panel.get_by_label("Meal 4 time",exact=True)).to_be_hidden()
        await panel.get_by_role("button", name="Build offline").click()
        preview = panel.locator("#mpPreview")
        await expect(preview).to_contain_text("don’t set portions or calorie targets")
        await expect(preview.get_by_role("heading", level=4, name=re.compile(r"^Day \d"))).to_have_count(3)
        text = (await preview.inner_text()).lower()
        for ingredient in ("tahini", "pasta", "eggs", "chicken", "salmon", "greek yogurt", "oats"):
            assert ingredient not in text, (ingredient,text)
        assert "lentil and roasted potato tray" in text and "black bean, potato and avocado plate" in text, text
        timed=preview.get_by_role("list",name="Meals for day 1").locator("time")
        assert await timed.all_text_contents()==times
        await check_grocery_list(panel)
        await panel.get_by_role("button", name="Save this meal outline").click()
        await expect(panel.get_by_role("button", name="Saved on this device")).to_be_disabled()
        saved = await page.evaluate("async()=>(await RWDB.get('kv','state')).mealOutline")
        assert len(saved) == 3 and len({meal for day in saved for meal in day}) >= 6
        timing=await page.evaluate("async()=>(await RWDB.get('kv','state')).mealOutlineTimes")
        assert timing["slots"]==times
        await page.reload()
        await page.get_by_role("button",name="Meal planning",exact=True).click()
        await page.get_by_role("button",name="Open meal planner",exact=True).click()
        await panel.locator("#mpDiet").select_option("vegan")
        await panel.locator("#mpAvoid").fill("lentils")
        await panel.get_by_role("button", name="View saved outline").click()
        await expect(preview.get_by_role("status")).to_contain_text("saved meal")
        assert "lentils" not in (await preview.inner_text()).lower()
        visible_times=await preview.locator("li:has(time)").evaluate_all(
            "rows=>rows.map(row=>[Number(row.value),row.querySelector('time').dateTime])")
        assert visible_times and all(times[slot-1]==value for slot,value in visible_times)
        assert len(visible_times)<9
        await check_grocery_list(panel)
        assert await page.evaluate("async()=>(await RWDB.get('kv','state')).mealOutline") == saved

        await panel.locator("#mpDiet").select_option("any")
        await expect(preview).to_contain_text("Your choices changed")
        await expect(preview.get_by_role("list")).to_have_count(0)
        await panel.locator("#mpAvoid").fill("")
        await panel.get_by_text("Set meal times (optional)",exact=True).click()
        await expect(panel.get_by_label("Meal 2 time",exact=True)).to_have_value("01:15")
        for count in (4,5,6):
            await panel.get_by_label("Meals per day").select_option(str(count))
            await expect(panel.get_by_label(f"Meal {count} time",exact=True)).to_be_visible()
            await panel.get_by_role("button", name="Build offline").click()
            await expect(preview.get_by_role("list",name="Meals for day 1").get_by_role("listitem")).to_have_count(count)
        assert await page.evaluate("async()=>(await RWDB.get('kv','state')).mealOutline") == saved
        await panel.locator('[data-mp-exclude][value="sesame"]').check()
        await expect(preview).to_contain_text("Your choices changed")
        await expect(panel.get_by_role("button",name="Save this meal outline")).to_have_count(0)
        await panel.locator("#mpAvoid").fill("a,e,i,o,u")
        await panel.get_by_role("button",name="Build offline").click()
        await expect(preview).to_contain_text("Your exclusions haven’t changed.")
        await expect(panel.locator('[data-mp-exclude][value="sesame"]')).to_be_checked()
        assert await page.evaluate("async()=>(await RWDB.get('kv','state')).mealOutline") == saved
        # Old or unrelated timing metadata must not get attached to restored meals.
        await page.evaluate("""async()=>{
          const st=await RWDB.get('kv','state');
          st.mealOutlineTimes={outlineKey:'["different outline"]',slots:['22:00','01:15','03:30']};
          await RWDB.put('kv','state',st);
        }""")
        await page.reload()
        await page.get_by_role("button",name="Meal planning",exact=True).click()
        await page.get_by_role("button",name="Open meal planner",exact=True).click()
        await panel.get_by_text("Set meal times (optional)",exact=True).click()
        await expect(panel.get_by_label("Meal 1 time",exact=True)).to_have_value("")
        await panel.get_by_role("button",name="View saved outline").click()
        await expect(preview.locator("time")).to_have_count(0)

        before_pantry=await page.evaluate("()=>RWDB.get('kv','state')")
        await panel.locator("#mpDiet").select_option("any")
        await panel.locator('[data-mp-exclude][value="eggs"]').check()
        await panel.get_by_text("Find meal ideas with what I have",exact=True).click()
        pantry=panel.get_by_label("Ingredients on hand (separate with commas)")
        await pantry.fill("chicken breast, eggs, rice, cheese")
        await panel.get_by_role("button",name="Find pantry ideas offline").click()
        ideas=preview.get_by_role("region",name="Pantry meal ideas")
        await expect(ideas).to_contain_text("Chicken, quinoa and vegetables")
        await expect(ideas).to_contain_text("Also needs:")
        await expect(ideas).not_to_contain_text("eggs")
        await expect(panel.get_by_role("button",name="Save this meal outline")).to_have_count(0)
        only=panel.get_by_label("Only show meals with all ingredients on my list")
        await only.check()
        await expect(ideas).to_have_count(0)
        await panel.get_by_role("button",name="Find pantry ideas offline").click()
        await expect(preview).to_contain_text("No meals use only those ingredients")
        await pantry.fill("chicken breast, quinoa, broccoli, carrot, olive oil")
        await panel.get_by_role("button",name="Find pantry ideas offline").click()
        await expect(ideas.get_by_role("heading",level=4)).to_have_count(1)
        await expect(ideas).to_contain_text("Chicken, quinoa and vegetables")
        await expect(ideas).not_to_contain_text("Also needs")
        await expect(panel.locator('[data-mp-exclude][value="eggs"]')).to_be_checked()
        await only.uncheck()
        await panel.locator("#mpDiet").select_option("vegan")
        await expect(ideas).to_have_count(0)
        await pantry.fill("chicken breast")
        await panel.get_by_role("button",name="Find pantry ideas offline").click()
        await expect(preview).to_contain_text("No meal ideas match")
        assert await page.evaluate("()=>RWDB.get('kv','state')")==before_pantry
        assert not errors, errors
        await browser.close()
    print("PASS Chromium: varied offline muscle-gain outline with vegan and allergen exclusions, save, 4–6 meal schedules, overnight times, offline pantry ideas and current exclusions")


asyncio.run(main())
