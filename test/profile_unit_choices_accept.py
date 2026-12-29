"""Height and profile weight preferences do not change lifting units or saved measurements."""
import asyncio, os
from playwright.async_api import async_playwright, expect

BASE=os.environ.get("REPWRIGHT_TEST_URL","http://127.0.0.1:3187").rstrip("/")

async def main():
    async with async_playwright() as p:
        b=await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx=await b.new_context(viewport={"width":390,"height":844},is_mobile=True,has_touch=True)
        await ctx.route("**/*",lambda r:r.continue_() if r.request.url.startswith(BASE+"/") else r.abort())
        page=await ctx.new_page(); errors=[]
        page.on("pageerror",lambda e:errors.append(str(e)))
        await page.goto(BASE+"/#settings/all")
        await page.get_by_label("Display units").select_option("kg")
        await page.get_by_label("Profile height unit").select_option("cm")
        await page.get_by_label("Profile weight unit").select_option("lb")
        await page.wait_for_function("""async()=> (await RWDB.get('kv','state'))?.settings?.profileWeightUnit==='lb'""")
        await page.evaluate("()=>navigator.serviceWorker.ready")
        await ctx.set_offline(True)
        await page.reload()
        await expect(page.get_by_label("Display units")).to_have_value("kg")
        await page.goto(BASE+"/#profile")
        await page.get_by_label("Height (cm)").fill("175.26")
        await page.get_by_label("Current weight (lb)").fill("208.45")
        await page.get_by_role("button",name="Save fitness profile").click()
        await expect(page.locator(".toast")).to_contain_text("Fitness profile saved")
        stored=await page.evaluate("async()=> (await RWDB.get('kv','state')).profile")
        assert stored["heightIn"]==69 and stored["weightLb"]==208.45
        await page.goto(BASE+"/#settings/all")
        await page.get_by_label("Profile height unit").select_option("in")
        await page.wait_for_function("""async()=> (await RWDB.get('kv','state'))?.settings?.profileHeightUnit==='in'""")
        await page.goto(BASE+"/#profile")
        await expect(page.get_by_label("Height (in)")).to_have_value("69")
        await expect(page.get_by_label("Current weight (lb)")).to_have_value("208.45")
        assert not errors,errors
        await b.close()
    print("PASS Chromium: offline mixed fitness-profile units, canonical values and unchanged lifting units")

if __name__=="__main__":
    asyncio.run(main())
