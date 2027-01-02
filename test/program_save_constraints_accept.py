"""A reviewed builder draft must still meet the saved profile at the instant it is written."""
import asyncio
import os

from playwright.async_api import async_playwright, expect

BASE=os.environ.get("REPWRIGHT_TEST_URL","http://127.0.0.1:3187").rstrip("/")

async def main():
    async with async_playwright() as playwright:
        browser=await playwright.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        context=await browser.new_context(viewport={"width":390,"height":844},service_workers="block")
        await context.route("**/*",lambda r:r.continue_() if r.request.url.startswith(BASE+"/") else r.abort())
        page=await context.new_page()
        await page.goto(BASE+"/#build")
        await page.wait_for_function("()=>!!window.__rw?.state.S")
        await page.evaluate("""async()=>{
          const state=window.__rw.state.S;
          await RWDB.put('kv','state',{...state,profile:{...state.profile,age:35,goals:['general'],
            equipment:['bb','db','bn','rk','bd'],limits:[],avoid:'',limitNotes:'',noBodyweight:false,daysPerWeek:2,sessionMin:45}});
        }""")
        await page.reload()
        customize=page.locator("#rwBuildCustomize")
        await expect(customize).to_be_visible()
        if not await customize.evaluate("d=>d.open"):
            await customize.locator(":scope > summary").click()
        await expect(customize).to_have_js_property("open",True)
        await customize.locator(".builder-build [data-premium=buildRules]").click()
        await expect(page.get_by_role("heading",name="Review your plan")).to_be_visible()
        first=page.locator(".builder-preview .list > .li .builder-ex > span").first
        exercise=await first.evaluate("node=>node.firstChild.textContent.trim()")
        assert exercise, "reviewed exercise name must not be empty"
        old=await page.evaluate("()=>RWDB.get('kv','state')")
        await page.evaluate("""async move=>{
          const saved=await RWDB.get('kv','state');
          await RWDB.put('kv','state',{...saved,profile:{...saved.profile,avoid:move}});
        }""",exercise)
        await page.get_by_role("button",name="Save for later",exact=True).click()
        await expect(page.get_by_text(exercise+" conflicts with your current fitness profile or equipment.",exact=False)).to_be_visible()
        assert await page.evaluate("()=>RWDB.keys('programs')")==[]
        assert (await page.evaluate("()=>RWDB.get('kv','state')"))["profile"]["avoid"]==exercise
        await page.evaluate("state=>RWDB.put('kv','state',state)",old)
        await page.get_by_role("button",name="Save for later",exact=True).click()
        await expect(page.get_by_text("Plan saved for later.",exact=True)).to_be_visible()
        assert len(await page.evaluate("()=>RWDB.keys('programs')"))==1
        await browser.close()
    print("PASS builder persistence: a newer restriction blocks the stale draft and a verified retry saves it")

asyncio.run(main())
