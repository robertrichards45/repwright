"""Cardio machine distance preference is independent of lifting units and old logs."""
import asyncio, os
from playwright.async_api import async_playwright, expect

BASE=os.environ.get("REPWRIGHT_TEST_URL","http://127.0.0.1:3187").rstrip("/")

async def main():
    async with async_playwright() as p:
        b=await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx=await b.new_context(viewport={"width":390,"height":844},is_mobile=True,has_touch=True)
        await ctx.route("**/*",lambda r:r.continue_() if r.request.url.startswith(BASE+"/") else r.abort())
        page=await ctx.new_page()
        errors=[]
        page.on("pageerror",lambda e:errors.append(str(e)))
        await page.goto(BASE+"/#settings")
        default=page.get_by_label("Default cardio machine distance unit")
        await expect(default).to_have_value("")
        await default.select_option("km")
        await page.wait_for_function("""async()=> (await RWDB.get('kv','state'))?.settings?.cardioDistanceDefault==='km'""")
        await page.evaluate("()=>navigator.serviceWorker.ready")
        await ctx.set_offline(True)
        await page.reload()
        await expect(default).to_have_value("km")
        await expect(page.get_by_label("Display units")).to_have_value("lb")
        await page.goto(BASE+"/#today")
        await page.get_by_role("button",name="Start blank workout",exact=True).click()
        async def add(name,id):
            await page.get_by_role("button",name="Add exercise",exact=True).click()
            await page.locator("#pickSafe").uncheck()
            await page.locator("#pickQ").fill(name)
            await page.locator(f'#pickList [data-pick="{id}"]').first.click()
            await page.wait_for_function("""async id=> (await RWDB.get('kv','active'))?.exercises?.some(e=>e.exId===id)""", arg=id)
        await add("Treadmill run","treadmill-run")
        await add("Outdoor run","outdoor-run")
        workout=await page.evaluate("()=>RWDB.get('kv','active')")
        assert workout["exercises"][0]["distanceUnit"]=="km"
        assert "distanceUnit" not in workout["exercises"][1]
        await page.goto(BASE+"/#settings")
        await default.select_option("m")
        await page.wait_for_function("""async()=> (await RWDB.get('kv','state'))?.settings?.cardioDistanceDefault==='m'""")
        assert (await page.evaluate("()=>RWDB.get('kv','active')"))["exercises"][0]["distanceUnit"]=="km"
        assert not errors, errors
        await b.close()
    print("PASS Chromium: offline cardio default, independent lifting units and no relabeling of existing/outdoor workouts")

if __name__=="__main__":
    asyncio.run(main())
