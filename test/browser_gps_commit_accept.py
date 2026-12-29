"""Synthetic browser GPS: exact foreground Coach confirmation and manual frozen-measurement retry."""
import asyncio
import os
from playwright.async_api import async_playwright, expect

BASE=os.environ.get("REPWRIGHT_TEST_URL","http://127.0.0.1:3187").rstrip("/")
CHROMIUM=os.environ.get("REPWRIGHT_CHROMIUM")

async def foreground_voice(browser, failure=False):
    ctx=await browser.new_context(viewport={"width":390,"height":844},is_mobile=True,service_workers="block")
    posts=[]
    async def route(r):
        if not r.request.url.startswith(BASE+"/"): return await r.abort()
        if r.request.method!="GET": posts.append(r.request.url); return await r.abort()
        await r.continue_()
    await ctx.route("**/*",route)
    await ctx.add_init_script("""window.__gpsStops=0; window.__voiceBridge=[];
      window.RW_NATIVE={guidedCoach:true,platform:'ios'};
      window.ReactNativeWebView={postMessage:data=>__voiceBridge.push(JSON.parse(data))};
      Object.defineProperties(navigator.geolocation,{
        watchPosition:{value:cb=>{window.__gpsPoint=cb;return 123;}},
        clearWatch:{value:id=>{if(id===123)window.__gpsStops++;}}
      });""")
    page=await ctx.new_page()
    page.set_default_timeout(6500)
    errors=[]
    page.on("pageerror",lambda e:errors.append(str(e)))
    await page.goto(BASE+"/#today")
    await page.get_by_role("button",name="Start blank workout",exact=True).click()
    await page.get_by_role("button",name="Add exercise",exact=True).click()
    await page.locator("#pickSafe").uncheck()
    await page.locator("#pickQ").fill("Outdoor run")
    await page.locator('#pickList [data-pick="outdoor-run"]').first.click()
    await page.wait_for_function("()=>{const d=document.querySelector('.train-more');if(d)d.open=true;return !!d}"); await page.get_by_role("button",name="Guided Coach options",exact=True).click()
    if await page.locator("#guideStart").count(): await page.locator("#guideStart").click()
    if await page.locator("#sheet").count(): await page.keyboard.press("Escape")
    await expect(page.locator("#guidedStatus")).to_be_visible()
    await page.get_by_role("button",name="Track outdoor distance",exact=True).click()
    await page.evaluate("""()=>{
      const t=Date.now()-20000;
      for(let i=0;i<3;i++)window.__gpsPoint({coords:{latitude:i*.0002,longitude:0,accuracy:4},timestamp:t+i*5000});
    }""")
    await expect(page.locator("#saveRun")).to_be_enabled()
    read=lambda:page.evaluate("()=>RWDB.get('kv','active')")
    count=lambda:page.evaluate("()=>__voiceBridge.filter(x=>x.type==='guidedListen').length")
    async def wake():
        n=await count()
        await page.evaluate("()=>window.dispatchEvent(new Event('rw-guided-wake'))")
        await page.wait_for_function("n=>__voiceBridge.filter(x=>x.type==='guidedListen').length===n+1",arg=n,timeout=4000)
        return await page.evaluate("()=>__voiceBridge.filter(x=>x.type==='guidedListen').at(-1).id")
    async def result(id,text):
        await page.evaluate("""([id,text])=>window.dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text}}))""",[id,text])
    ask="Stop and log this outdoor activity"
    confirm="Confirm this outdoor activity log"
    initial=await read()
    first=await wake()
    await result(first,ask)
    await expect(page.get_by_text("GPS is still tracking. Check in again",exact=False)).to_be_visible()
    assert await count()==1
    await result(first,confirm)
    await result(await wake(),"yes")
    assert await read()==initial and await page.evaluate("()=>__gpsStops")==0
    await result(await wake(),"Cancel this outdoor activity review")
    await expect(page.get_by_text("Review canceled. GPS is still tracking.",exact=True)).to_be_visible()
    await result(await wake(),confirm)
    assert await page.evaluate("()=>__gpsStops")==0 and await read()==initial
    await result(await wake(),ask)
    await expect(page.get_by_text("GPS is still tracking. Check in again",exact=False)).to_be_visible()
    hidden=await wake()
    await page.evaluate("""()=>{Object.defineProperty(document,'hidden',{configurable:true,value:true});document.dispatchEvent(new Event('visibilitychange'));}""")
    await result(hidden,confirm)
    await page.evaluate("""()=>{delete document.hidden;document.dispatchEvent(new Event('visibilitychange'));}""")
    assert await page.evaluate("()=>__gpsStops")==0 and await read()==initial
    await result(await wake(),confirm)
    assert await page.evaluate("()=>__gpsStops")==0 and await read()==initial
    await result(await wake(),ask)
    await expect(page.get_by_text("GPS is still tracking. Check in again",exact=False)).to_be_visible()
    if failure:
        await page.evaluate("""()=>{const prior=RWDB.compareAndPutActive;
          RWDB.compareAndPutActive=(expected,draft,opts)=>opts?.lease?new Promise(resolve=>{
            window.__releaseGpsCAS=()=>{RWDB.compareAndPutActive=prior;resolve(prior(expected,draft,opts));};
          }):prior(expected,draft,opts);
        }""")
    actual=await wake()
    n=await count()
    await page.evaluate("()=>window.dispatchEvent(new Event('rw-guided-wake'))")
    assert await count()==n
    await result(actual,confirm)
    if failure:
        await page.wait_for_function("()=>typeof __releaseGpsCAS==='function'")
        await page.evaluate("""()=>{Object.defineProperty(document,'hidden',{configurable:true,value:true});document.dispatchEvent(new Event('visibilitychange'));__releaseGpsCAS();}""")
        await expect(page.get_by_role("button",name="Retry saving activity",exact=True)).to_be_visible()
        assert await read()==initial
        await result(actual,confirm)
        assert await read()==initial
        await page.evaluate("()=>{delete document.hidden;document.dispatchEvent(new Event('visibilitychange'));}")
        await page.get_by_role("button",name="Retry saving activity",exact=True).click()
    await expect(page.get_by_role("heading",name="Outdoor GPS")).to_have_count(0)
    saved=await read()
    row=saved["exercises"][0]["sets"][0]
    assert row["done"] and row["min"]=="0.17" and row["dist"]=="0.03 mi",row
    assert saved["id"]==initial["id"] and saved["start"]==initial["start"]
    assert saved["exercises"][0]["sets"][1:]==initial["exercises"][0]["sets"][1:]
    assert saved.get("restEnd")==initial.get("restEnd")
    assert await page.evaluate("()=>__gpsStops")==1 and await count()==n
    assert not await page.evaluate("()=>__voiceBridge.some(x=>x.type==='guidedSpeak'||x.type==='restStart')")
    assert 'latitude' not in str(saved) and 'longitude' not in str(saved)
    await result(actual,confirm)
    await page.reload()
    await expect(page.locator(".logger")).to_be_visible()
    assert await read()==saved
    assert not posts and not errors,(posts,errors)
    await ctx.close()
    print("PASS foreground GPS Shortcut "+("held CAS revoked, exact manual retry" if failure else "exact reviewed measurement, cancel/hidden/replay refused"))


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
        await ctx.close()
        await foreground_voice(browser)
        await foreground_voice(browser, failure=True)
        await browser.close()
    print("PASS browser GPS held time and distance for a successful retry; no coordinates retained or sent.")

asyncio.run(main())
