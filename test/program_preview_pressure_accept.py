"""Small-screen approval-boundary and restart pressure test for program previews."""
import asyncio
import os
from playwright.async_api import async_playwright, expect

BASE = os.environ.get("REPWRIGHT_PREMIUM_URL", "http://localhost:3000").rstrip("/")


async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        context = await browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True)
        page = await context.new_page()
        await page.goto(BASE + "/#build")
        await page.wait_for_selector('[data-premium="buildRules"]', timeout=15000)
        before = await page.evaluate("() => ({active: window.__rw.state.S.activeProgramId, programs: Object.keys(window.__rw.state.PROGS)})")
        await page.locator('[data-premium="buildRules"]').click()
        preview = page.locator(".builder-preview")
        await expect(preview).to_be_visible(timeout=15000)
        for label in ("Activate Program", "Save as Draft", "Edit Program", "Discuss with Coach", "Compare with Current Program", "Regenerate Program", "Discard Preview"):
            await expect(preview.get_by_role("button", name=label, exact=True)).to_be_visible()
        await preview.get_by_role("button", name="Compare with Current Program", exact=True).click()
        comparison = await page.locator("#sheet").inner_text()
        assert ("Nothing is changed" in comparison) or ("There is no active program yet" in comparison), comparison
        await page.locator('#sheet [data-act="close"]').click()
        await preview.get_by_role("button", name="Discuss with Coach", exact=True).click()
        assert "#coach" in page.url, page.url
        assert await page.evaluate("() => !!window.RWProgramDraftContext?.program"), "Coach did not receive the unactivated preview"
        await page.goto(BASE + "/#build")
        await expect(page.locator(".builder-preview")).to_be_visible(timeout=15000)
        await page.locator(".builder-preview").get_by_role("button", name="Save as Draft", exact=True).click()
        await page.wait_for_url("**/#plan", timeout=15000)
        after_save = await page.evaluate("async before => ({active: window.__rw.state.S.activeProgramId, same: window.__rw.state.S.activeProgramId === before.active, drafts: (await RWDB.get('kv','programDrafts.v1') || []).length})", before)
        assert after_save["same"] and after_save["drafts"] >= 1, after_save
        await page.reload()
        await page.goto(BASE + "/#build")
        await expect(page.locator(".builder-preview")).to_be_visible(timeout=15000)
        await page.locator(".builder-preview").get_by_role("button", name="Discard Preview", exact=True).click()
        await expect(page.locator(".builder-preview")).to_have_count(0)
        final = await page.evaluate("async before => ({active: window.__rw.state.S.activeProgramId, same: window.__rw.state.S.activeProgramId === before.active, drafts: (await RWDB.get('kv','programDrafts.v1') || []).length})", before)
        assert final["same"] and final["drafts"] == 0, final
        print("PASS program preview: compare, Coach discussion, draft persistence/restart, activation guard and discard")
        await browser.close()


if __name__ == "__main__":
    asyncio.run(main())
