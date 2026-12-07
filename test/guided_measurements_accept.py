"""Real app guided measurements: opt-in fields, explicit save, distinct sides and failure recovery."""
import asyncio,os
from playwright.async_api import async_playwright,expect
BASE=os.environ.get("REPWRIGHT_TEST_URL","http://127.0.0.1:3187").rstrip("/")
async def main():
    async with async_playwright() as p:
        browser=await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx=await browser.new_context(viewport={"width":390,"height":844},is_mobile=True,has_touch=True)
        await ctx.route("**/*",lambda r:r.continue_() if r.request.url.startswith(BASE+"/") else r.abort())
        page=await ctx.new_page()
        errors=[];page.on("pageerror",lambda e:errors.append(str(e)))
        await page.goto(BASE+"/#body")
        g=page.get_by_role("region",name="Guided measurements")
        await expect(g).to_be_visible()
        await g.locator("[data-ms-field=chest]").uncheck()
        await g.locator("[data-ms-field=neck]").uncheck()
        await g.locator("[data-ms-field=leftArm]").check()
        await g.get_by_role("button",name="Start measurements").click()
        await expect(g).to_contain_text("waist measurement")
        async def read_state():return await page.evaluate("async()=>await RWDB.get('kv','state')")
        async def review(value,unit="in"):
            await g.locator("#msValue").fill(value)
            await g.locator("#msUnit").select_option(unit)
            await g.locator("#msMethod").select_option("tape")
            await g.get_by_role("button",name="Review reading").click()
            await expect(g).to_contain_text("Not saved yet")
        await review("42")
        await page.evaluate("()=>{window.originalBodyWrite=RWDB.compareAndPutBody;RWDB.compareAndPutBody=async()=>{throw Error('fixture failure')}}")
        await g.get_by_role("button",name="Confirm & save").click()
        await expect(g).to_contain_text("Reading not saved")
        st=await read_state();assert not st or not st.get("body")
        await page.evaluate("()=>RWDB.compareAndPutBody=window.originalBodyWrite")
        await g.get_by_role("button",name="Confirm & save").click()
        await expect(g).to_contain_text("Waist, 42 in, saved.")
        await expect(g).to_contain_text("left upper arm measurement")
        await g.locator("#msExtra").select_option("rightArm")
        await g.get_by_role("button",name="Add selected field").click()
        await review("40.64","cm");await g.get_by_role("button",name="Confirm & save").click()
        await expect(g).to_contain_text("right upper arm measurement")
        await g.get_by_role("button",name="Pause",exact=True).click()
        await expect(g).to_contain_text("Paused")
        await g.get_by_role("button",name="Resume",exact=True).click()
        await review("16.5");await g.get_by_role("button",name="Confirm & save").click()
        await expect(g).to_contain_text("Check-in finished")
        r=(await read_state())["body"][0]
        assert r["waist"]==42 and r["leftArm"]==16 and r["rightArm"]==16.5,r
        assert r["measurementMeta"]["leftArm"]["unit"]=="cm"
        await g.get_by_role("button",name="Undo last saved reading").click()
        await expect(g).to_contain_text("Last reading undone")
        r=(await read_state())["body"][0];assert "rightArm" not in r and r["leftArm"]==16
        await g.get_by_role("button",name="Skip",exact=True).click()
        await expect(g).to_contain_text("Skipped")
        await page.reload()
        await expect(g).to_be_visible()
        r=(await read_state())["body"][0];assert r["waist"]==42 and r["leftArm"]==16
        assert not errors,errors
        await browser.close()
    print("PASS real app: guided measurement selection, retry, separate sides, append field, pause/resume, undo, reload")
asyncio.run(main())
