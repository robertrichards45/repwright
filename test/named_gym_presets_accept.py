"""Device-local named gym presets persist without implicitly changing a workout."""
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
        await page.goto(BASE+"/#today")
        await page.evaluate("()=>navigator.serviceWorker.ready")
        await ctx.set_offline(True)
        await page.reload()
        await page.get_by_role("button",name="Start blank workout",exact=True).click()
        d=page.locator("#sheet")
        async def open_presets():
            await page.get_by_role("button",name="Adjust today").click()
            await d.get_by_role("button",name="Choose today's equipment").click()
            await d.get_by_text("Saved gym presets",exact=True).click()
        await open_presets()
        await d.locator('[data-confirmed-equip="db"]').check()
        await d.get_by_label("Gym name").fill("Work gym")
        await d.get_by_role("button",name="Save new gym preset").click()
        status=d.locator("#namedGymStatus")
        await expect(status).to_contain_text("Gym preset saved on this device.")
        assert not (await page.evaluate("()=>RWDB.get('kv','active')")).get("equipmentToday")
        await page.evaluate("()=>{window.realGymStore=RWDB.compareAndPutGymProfiles;RWDB.compareAndPutGymProfiles=async()=>false;}")
        await d.get_by_label("Gym name").fill("A stale edit")
        await d.get_by_role("button",name="Update selected gym").click()
        await expect(status).to_contain_text("changed in another tab")
        assert (await page.evaluate("()=>RWDB.get('kv','gymProfiles')"))[0]["label"]=="Work gym"
        await page.evaluate("()=>RWDB.compareAndPutGymProfiles=window.realGymStore")
        await d.get_by_role("button",name="Cancel",exact=True).click()
        await page.reload()
        await open_presets()
        await d.get_by_label("Gym preset").select_option(label="Work gym")
        assert not await d.locator('[data-confirmed-equip="db"]').is_checked()
        await d.get_by_role("button",name="Load saved gear").click()
        await expect(d.locator('[data-confirmed-equip="db"]')).to_be_checked()
        assert not (await page.evaluate("()=>RWDB.get('kv','active')")).get("equipmentToday")
        await d.get_by_role("button",name="Remove selected preset").click()
        await expect(status).to_contain_text("Confirm removal")
        assert len(await page.evaluate("()=>RWDB.get('kv','gymProfiles')"))==1
        await d.get_by_role("button",name="Confirm remove preset").click()
        await expect(status).to_contain_text("Gym preset removed")
        assert await page.evaluate("()=>RWDB.get('kv','gymProfiles')")==[]
        await expect(d.locator('[data-confirmed-equip="db"]')).to_be_checked()
        assert not errors,errors
        await b.close()
    print("PASS Chromium: offline named gym save, reload, unsaved gear load, and explicit removal")

if __name__=="__main__":
    asyncio.run(main())
