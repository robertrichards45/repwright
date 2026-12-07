"""Cardio variety gives local, compatible choices; symptoms are not a swap request."""
import asyncio, os
from playwright.async_api import async_playwright, expect

BASE=os.environ.get("REPWRIGHT_TEST_URL","http://127.0.0.1:3187").rstrip("/")
async def main():
    async with async_playwright() as p:
        browser=await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx=await browser.new_context(viewport={"width":390,"height":844},is_mobile=True,has_touch=True)
        await ctx.route("**/*",lambda r:r.continue_() if r.request.url.startswith(BASE+"/") else r.abort())
        page=await ctx.new_page();errors=[]
        page.on("pageerror",lambda e:errors.append(str(e)))
        await page.goto(BASE+"/#today")
        await page.evaluate("""async()=>{const s=(await RWDB.get('kv','state'))||window.__rw.state.S;
          await RWDB.put('kv','state',{...s,profile:{...s.profile,equipment:['tm','bk']}});}""")
        await page.reload()
        await page.get_by_role("button",name="Start blank workout",exact=True).click()
        await page.get_by_role("button",name="Add exercise",exact=True).click()
        await page.locator("#pickSafe").uncheck()
        await page.locator("#pickQ").fill("Treadmill run")
        await page.locator('#pickList [data-pick="treadmill-run"]').first.click()
        await page.evaluate("""async()=>{const w=await RWDB.get('kv','active');
          w.exercises[0].target.reps='20 min';w.exercises[0].target.rest=0;w.exercises[0].target.sets=1;w.exercises[0].sets=w.exercises[0].sets.slice(0,1);w.exercises[0].distanceUnit='km';w.exercises[0].distanceMode='cumulative';
          await RWDB.put('kv','active',w);}""")
        await page.reload()
        get=lambda:page.evaluate("()=>RWDB.get('kv','active')")
        async def open_cardio():
          await page.get_by_role("button",name="Adjust today").click()
          await page.get_by_role("button",name="Vary cardio today").click()
        await open_cardio()
        await page.get_by_role("button",name="I don’t feel well").click()
        await expect(page.get_by_role("dialog")).to_contain_text("Stop exercising")
        assert (await get())["exercises"][0]["exId"]=="treadmill-run"
        await page.get_by_role("button",name="Close",exact=True).click()
        await open_cardio()
        d=page.get_by_role("dialog",name="Change cardio for this workout")
        await expect(d.get_by_role("button",name="Spin bike — intervals")).to_have_count(0)
        await d.get_by_role("button",name="Spin bike — steady",exact=True).click()
        await expect(page.get_by_role("dialog",name="Vary today’s cardio")).to_be_visible()
        assert (await get())["exercises"][0]["exId"]=="treadmill-run"
        await page.get_by_role("button",name="Accept",exact=True).click()
        await expect(page.locator(".toast")).to_contain_text("Applied to today only")
        actual=(await get())["exercises"][0]
        assert actual["exId"]=="spin-bike-steady" and actual["target"]["reps"]=="20 min"
        assert "distanceUnit" not in actual and actual["distanceMode"]=="unknown"
        assert not errors,errors
        await browser.close()
    print("PASS Chromium: local cardio variety preserves workload and waits for confirmation; feeling unwell does not propose a swap")

if __name__=="__main__":
    asyncio.run(main())
