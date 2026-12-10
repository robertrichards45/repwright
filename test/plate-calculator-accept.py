"""Exercise manual plate calculations without contacting external services."""
import asyncio
import os

from playwright.async_api import async_playwright, expect

BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")


async def main():
    async with async_playwright() as playwright:
        browser = await playwright.chromium.launch(
            executable_path=os.environ.get("REPWRIGHT_CHROMIUM"),
        )
        context = await browser.new_context(viewport={"width": 390, "height": 844})
        await context.route("**/*", lambda route: (
            route.continue_() if route.request.url.startswith(BASE + "/") else route.abort()
        ))
        page = await context.new_page()
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        await page.goto(BASE + "/#tools")
        await page.get_by_label("Target weight (lb)", exact=True).fill("225")
        await page.get_by_label("Available plates (optional)").fill("45:3")
        await expect(page.locator("#calcBody")).to_contain_text("shown load is 135 lb")
        await page.get_by_label("Available plates (optional)").fill("45:4")
        await expect(page.locator("#calcBody")).to_contain_text("total loaded 225 lb")
        await page.get_by_label("Available plates (optional)").fill("45:2, 45:3")
        await expect(page.locator("#calcBody")).to_contain_text("Check your available plates")
        await page.get_by_label("Available plates (optional)").fill("")
        await page.get_by_role("button", name="Loaded plates", exact=True).click()
        results = page.locator("#calcBody [aria-live=polite]")
        equipment = page.locator("#cLoadedEquipment")

        await page.get_by_label("Left side (lb)").fill("2 x 45")
        await page.get_by_role("button", name="Copy left plates to right").click()
        await expect(page.get_by_label("Right side (lb)")).to_have_value("2 x 45")
        await expect(results).to_contain_text("225 lb")
        await page.get_by_label("Right side (lb)").fill("0x45")
        await expect(results).to_contain_text("Enter positive plate weights")

        await equipment.select_option("twoSides")
        await page.get_by_label("Left side (lb)").fill("3x45")
        await page.get_by_role("button", name="Copy left plates to right").click()
        await expect(results).to_contain_text("Plates 270 lb")
        await expect(results).to_contain_text("Starting resistance unknown")
        await page.get_by_label("Starting resistance (lb, optional)").fill("70")
        await expect(results).to_contain_text("340 lb")

        await page.get_by_role("button", name="Target weight", exact=True).click()
        await page.get_by_label("Target total weight (lb)").fill("340")
        await expect(results).to_contain_text("Total 340 lb")
        await expect(results).to_contain_text("On each side")
        await equipment.select_option("singleHorn")
        await page.get_by_label("Target total weight (lb)").fill("115")
        await expect(results).to_contain_text("On the loading horn")
        await expect(results).to_contain_text("Total 115 lb")
        await page.get_by_role("button", name="Use these plates in Loaded plates").click()
        await expect(page.get_by_label("Plates on loading horn (lb)")).to_have_value("45")
        await expect(results).to_contain_text("115 lb")

        await page.get_by_role("button", name="Loaded plates", exact=True).click()
        await expect(page.get_by_role("button", name="Copy left plates to right")).to_have_count(0)
        await page.get_by_label("Plates on loading horn (lb)").fill("2 * 10, 1.25")
        await expect(results).to_contain_text("91.25 lb")
        assert not errors, errors
        await browser.close()
        print("Plate calculator browser acceptance passed.")


if __name__ == "__main__":
    asyncio.run(main())
