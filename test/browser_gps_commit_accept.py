"""Browser GPS uses synthetic points; a failed save never drops the measurement."""
import asyncio
import os
from playwright.async_api import async_playwright, expect

BASE=os.environ.get("REPWRIGHT_TEST_URL","http://127.0.0.1:3187").rstrip("/")
CHROMIUM=os.environ.get("REPWRIGHT_CHROMIUM")

async def main():
    async with async_playwright() as p:
        browser=await p.chromium.launch(executable_path=CHROMIUM)
        ctx=await browser.new_context(viewport={"width":390,"height":844},is_mobile=True)
        posts=[]
        async def route(r):
            if not r.request.url.startswith(BASE+"/"): return await r.abort()
            if r.request.method=="POST":
                posts.append(r.request.url);return await r.abort()
            await r.continue_()
        await ctx.route("**/*",route)
        await ctx.add_init_script("""window.__gpsStops=0;
          Object.defineProperties(navigator.geolocation,{
            watchPosition:{value:cb=>{window.__gpsPoint=cb;return 123;}},
            clearWatch:{value:id=>{if(id===123)window.__gpsStops++;}}
          });""")
        page=await ctx.new_page()
        errors=[]
        page.on("pageerror",lambda e:errors.append(str(e)))
        await page.goto(BASE+"/#today")
        await page.get_by_role("button",name="Start blank workout",exact=True).click()
        await page.get_by_role("button",name="Add exercise",exact=True).click()
        await page.locator("#pickSafe").uncheck()
        await page.locator("#pickQ").fill("Outdoor run")
        await page.locator('#pickList [data-pick="outdoor-run"]').first.click()
        await page.get_by_role("button",name="Track outdoor distance",exact=True).click()
        await page.evaluate("""()=>{
          const t=Date.now()-20000;
          for(let i=0;i<3;i++)window.__gpsPoint({coords:{latitude:i*0.0002,longitude:0,accuracy:4},timestamp:t+i*5000});
        }""")
        await expect(page.locator("#runStatus")).to_contain_text("0:10")
        save=page.get_by_role("button",name="Stop and log activity",exact=True)
        await expect(save).to_be_enabled()
        await page.evaluate("""()=>{
          const before=RWDB.compareAndPutActive, put=RWDB.put;
          const fail=()=>Promise.reject(Error('fixture write failure'));
          window.__restoreWrite=()=>{RWDB.compareAndPutActive=before; RWDB.put=put;};
          RWDB.compareAndPutActive=fail;
          RWDB.put=(store,key,data)=>store==='kv'&&key==='active'?fail():put(store,key,data);
        }""")
        await save.click()
        await expect(page.locator("#runStatus")).to_contain_text("Activity wasn’t saved")
        await expect(page.locator("#runStatus")).to_contain_text("0:10")
        assert await page.evaluate("()=>__gpsStops")==1
        assert not await page.evaluate("async()=> (await RWDB.get('kv','active')).exercises[0].sets[0].done")
        await page.evaluate("()=>__restoreWrite()")
        await page.get_by_role("button",name="Retry saving activity",exact=True).click()
        await expect(page.get_by_role("heading",name="Outdoor GPS")).to_have_count(0)
        row=await page.evaluate("async()=> (await RWDB.get('kv','active')).exercises[0].sets[0]")
        assert row["done"] and row["min"]=="0.17" and row["dist"]=="0.03 mi",row
        assert "latitude" not in row and "longitude" not in row
        assert await page.evaluate("()=>__gpsStops")==1
        assert not posts and not errors,(posts,errors)
        await browser.close()
    print("PASS browser GPS held time and distance for a successful retry; no coordinates retained or sent.")

asyncio.run(main())
