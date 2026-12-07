"""Offline muscle-gain meal variety and saved-idea exclusion rechecks."""
import asyncio
import os

from playwright.async_api import async_playwright, expect

BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")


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
        await page.get_by_role("button", name="Meal planner", exact=True).click()
        panel = page.locator("#sheet")
        await panel.locator("#mpGoal").select_option("musclegain")
        await panel.locator("#mpDiet").select_option("vegan")
        await panel.locator("#mpDays").select_option("3")
        await panel.locator('[data-mp-exclude][value="sesame"]').check()
        await panel.locator('[data-mp-exclude][value="wheat"]').check()
        await panel.get_by_role("button", name="Build offline").click()
        preview = panel.locator("#mpPreview")
        await expect(preview).to_contain_text("don’t set portions or calorie targets")
        await expect(preview.get_by_role("heading", level=4)).to_have_count(3)
        text = (await preview.inner_text()).lower()
        for ingredient in ("tahini", "pasta", "eggs", "chicken", "salmon", "greek yogurt", "oats"):
            assert ingredient not in text, (ingredient,text)
        assert "lentil and roasted potato tray" in text and "black bean, potato and avocado plate" in text, text
        await panel.get_by_role("button", name="Save this meal outline").click()
        await expect(panel.get_by_role("button", name="Saved on this device")).to_be_disabled()
        saved = await page.evaluate("async()=>(await RWDB.get('kv','state')).mealOutline")
        assert len(saved) == 3 and len({meal for day in saved for meal in day}) >= 6
        await page.reload()
        await page.get_by_role("button", name="Meal planner", exact=True).click()
        await panel.locator("#mpDiet").select_option("vegan")
        await panel.locator("#mpAvoid").fill("lentils")
        await panel.get_by_role("button", name="View saved outline").click()
        await expect(preview.get_by_role("status")).to_contain_text("saved meal")
        assert "lentils" not in (await preview.inner_text()).lower()
        assert await page.evaluate("async()=>(await RWDB.get('kv','state')).mealOutline") == saved
        assert not errors, errors
        await browser.close()
    print("PASS Chromium: varied offline muscle-gain outline with vegan and allergen exclusions, save and recheck")


asyncio.run(main())
