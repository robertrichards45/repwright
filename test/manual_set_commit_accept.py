"""Manual set completion must not mark the set or start rest before a write."""
import asyncio
import os
from playwright.async_api import async_playwright, expect

BASE=os.environ.get("REPWRIGHT_TEST_URL","http://127.0.0.1:3187").rstrip("/")
CHROMIUM=os.environ.get("REPWRIGHT_CHROMIUM")

async def main():
    async with async_playwright() as p:
        browser=await p.chromium.launch(executable_path=CHROMIUM)
        ctx=await browser.new_context(viewport={"width":390,"height":844},is_mobile=True)
        calls=[]
        async def route(r):
            if not r.request.url.startswith(BASE+"/"): return await r.abort()
            if r.request.method=="POST":
                calls.append(r.request.url);return await r.abort()
            await r.continue_()
        await ctx.route("**/*",route)
        await ctx.add_init_script("""window.__calls=[];window.RW_NATIVE={guidedCoach:true};
          window.ReactNativeWebView={postMessage:m=>__calls.push(JSON.parse(m))};""")
        page=await ctx.new_page()
        errors=[]
        page.on("pageerror",lambda e:errors.append(str(e)))
        await page.clock.install()
        await page.goto(BASE+"/#today")
        await page.get_by_role("button",name="Start blank workout",exact=True).click()
        await page.get_by_role("button",name="Add exercise",exact=True).click()
        await page.locator("#pickSafe").uncheck()
        await page.locator("#pickQ").fill("Barbell bench press")
        await page.locator('#pickList [data-pick="barbell-bench-press"]').first.click()

        async def fault():
            await page.evaluate("""()=>{
              const before=RWDB.compareAndPutActive, put=RWDB.put;
              const fail=()=>Promise.reject(Error('fixture write failure'));
              window.__restoreWrite=()=>{RWDB.compareAndPutActive=before; RWDB.put=put;};
              RWDB.compareAndPutActive=fail;
              RWDB.put=(store,key,data)=>store==='kv'&&key==='active' ? fail() : put(store,key,data);
            }""")
        async def no_commit(idx, prior_rests):
            assert not await page.evaluate("async idx => (await RWDB.get('kv','active')).exercises[0].sets[idx].done",idx)
            assert await page.evaluate("()=>__calls.filter(x=>x.type==='restStart').length")==prior_rests

        reps=page.locator('input[data-ei="0"][data-si="0"][data-in="r"]')
        await reps.fill("8")
        await reps.blur()
        await page.wait_for_function("async()=> (await RWDB.get('kv','active')).exercises[0].sets[0].r==='8'")
        button=page.locator('[data-act=doneSet][data-ei="0"][data-si="0"]')
        await fault()
        await button.click()
        await expect(page.get_by_text("Couldn’t save this set. Try again.",exact=True)).to_be_visible()
        await expect(button).to_have_attribute("aria-pressed","false")
        await no_commit(0,0)
        await page.evaluate("()=>__restoreWrite()")
        await button.click()
        await expect(page.get_by_text("Barbell bench press: set 1 logged",exact=True)).to_be_visible()
        await expect(button).to_have_attribute("aria-pressed","true")
        assert await page.evaluate("()=>__calls.filter(x=>x.type==='restStart').length")==1
        # Manual adjustments should never replace a native alarm until the new
        # deadline is durable, and subtracting past zero ends rest without arming a zero-second alarm.
        async def rest_deadline():
            return await page.evaluate("async()=> (await RWDB.get('kv','active')).restEnd")

        await page.evaluate("""()=>{window.__draftInput=document.querySelector('input[data-ei="0"][data-si="1"][data-in="w"]')}""")
        start=await rest_deadline()
        await fault()
        await page.get_by_role("button",name="Add 15 seconds").click()
        await expect(page.get_by_text("Couldn’t save the rest timer change. Try again.",exact=True)).to_be_visible()
        assert await rest_deadline()==start
        assert await page.evaluate("()=>__calls.filter(x=>x.type==='restStart').length")==1
        await page.evaluate("()=>__restoreWrite()")
        await page.get_by_role("button",name="Add 15 seconds").click()
        await page.wait_for_function("async end=> (await RWDB.get('kv','active')).restEnd===end",arg=start+15000)
        assert await page.evaluate("()=>__calls.filter(x=>x.type==='restStart').length")==2
        await page.clock.fast_forward(95000)
        cancels=await page.evaluate("()=>__calls.filter(x=>x.type==='restCancel').length")
        await page.get_by_role("button",name="Subtract 15 seconds").click()
        await expect(page.locator("#restCompletion")).to_contain_text("Rest is over.")
        assert await rest_deadline()==0
        assert await page.evaluate("()=>__calls.filter(x=>x.type==='restCancel').length")==cancels+1
        assert await page.evaluate("()=>__calls.filter(x=>x.type==='restStart').length")==2
        assert await page.evaluate("()=>window.__draftInput.isConnected")

        await page.get_by_role("button",name="Log set",exact=True).click()
        quick=page.locator("#quickSet")
        await quick.locator('input[name="reps"]').fill("7")
        await fault()
        await quick.get_by_role("button",name="Complete set",exact=True).click()
        await expect(quick.locator('input[name="reps"]')).to_have_value("7")
        await expect(page.get_by_text("Couldn’t save this set. Try again.",exact=True)).to_be_visible()
        await no_commit(1,2)
        await page.evaluate("()=>__restoreWrite()")
        await quick.get_by_role("button",name="Complete set",exact=True).click()
        await expect(quick).to_have_count(0)
        await expect(page.get_by_text("Barbell bench press: set 2 logged",exact=True)).to_be_visible()
        row=await page.evaluate("async()=> (await RWDB.get('kv','active')).exercises[0].sets[1]")
        assert row["done"] and row["r"]=="7",row

        # Undo can fail independently of logging. The recorded set and active rest
        # must remain, and only a successful retry may remove them.
        cancels=await page.evaluate("()=>__calls.filter(x=>x.type==='restCancel').length")
        await fault()
        await page.get_by_role("button",name="Undo",exact=True).click()
        await expect(page.get_by_text("Couldn’t undo this set. Try again.",exact=True)).to_be_visible()
        assert await page.evaluate("async()=> (await RWDB.get('kv','active')).exercises[0].sets[1].done")
        assert await page.evaluate("async()=> (await RWDB.get('kv','active')).restEnd>Date.now()")
        assert await page.evaluate("()=>__calls.filter(x=>x.type==='restCancel').length")==cancels
        await page.evaluate("()=>__restoreWrite()")
        await page.get_by_role("button",name="Undo",exact=True).click()
        await expect(page.get_by_text("Set change undone.",exact=True)).to_be_visible()
        assert not await page.evaluate("async()=> (await RWDB.get('kv','active')).exercises[0].sets[1].done")
        assert await page.evaluate("async()=> (await RWDB.get('kv','active')).restEnd===0")
        assert await page.evaluate("()=>__calls.filter(x=>x.type==='restCancel').length")==cancels+1
        # A phone that goes away before the expiry handler can run may reopen
        # with an already-ended saved deadline. Recover the cue visually, not as a late alarm.
        await page.evaluate("""async()=>{
          const stored=await RWDB.get('kv','active');
          stored.restEnd=Date.now()-15*60000;
          stored.restFor='Barbell bench press';
          await RWDB.put('kv','active',stored);
        }""")
        await page.reload()
        await expect(page.locator("#restCompletion")).to_contain_text("Rest is over.")
        await expect(page.locator("#restCompletion")).to_contain_text("This saved timer had already ended")
        await expect(page.locator("#timer")).to_have_count(0)
        assert not await page.evaluate("()=>__calls.some(x=>x.type==='restStart'||x.type==='restCancel')")
        recovered=await page.evaluate("()=>RWDB.get('kv','active')")
        assert recovered["restEnd"]>0 and recovered["exercises"][0]["sets"][0]["done"]
        await page.evaluate("""async()=>{
          const stored=await RWDB.get('kv','active');stored.restEnd=Date.now()+45000;
          await RWDB.put('kv','active',stored);
        }""")
        await page.reload()
        await expect(page.locator("#timer")).to_be_visible()
        await expect(page.locator("#restCompletion")).to_be_hidden()
        # Reopening an older set cannot cancel a different set's active rest,
        # even where both belong to the same exercise and the timer was extended.
        await page.evaluate("""async()=>{
          const old=await RWDB.get('kv','active'),e=old.exercises[0];
          delete old.restEnd;delete old.restFor;delete old.restSource;
          old.exercises=[{...e,sets:[{id:'first',t:'n',w:'100',u:'lb',r:'8'},{id:'second',t:'n',w:'100',u:'lb',r:'8'}]}];
          await RWDB.put('kv','active',old);
        }""")
        await page.reload()
        one=page.locator('[data-act=doneSet][data-ei="0"][data-si="0"]')
        two=page.locator('[data-act=doneSet][data-ei="0"][data-si="1"]')
        await one.click()
        await expect(one).to_have_attribute("aria-pressed","true")
        await two.click()
        await expect(two).to_have_attribute("aria-pressed","true")
        start=await rest_deadline()
        await page.get_by_role("button",name="Add 15 seconds").click()
        await page.wait_for_function("async end=>(await RWDB.get('kv','active')).restEnd===end",arg=start+15000)
        extended=await rest_deadline()
        await one.click()
        await expect(one).to_have_attribute("aria-pressed","false")
        assert await rest_deadline()==extended
        assert not await page.evaluate("()=>__calls.some(m=>m.type==='restCancel')")
        # Persistence and reopening the app must not lose exact ownership.
        await page.reload()
        await expect(page.locator("#timer")).to_be_visible()
        await fault()
        await two.click()
        await expect(page.get_by_text("Couldn’t save this set. Try again.",exact=True)).to_be_visible()
        await expect(two).to_have_attribute("aria-pressed","true")
        assert await rest_deadline()==extended
        assert not await page.evaluate("()=>__calls.some(m=>m.type==='restCancel')")
        await page.evaluate("()=>__restoreWrite()")
        await two.click()
        await expect(two).to_have_attribute("aria-pressed","false")
        await expect(page.locator("#timer")).to_have_count(0)
        assert await rest_deadline()==0
        assert not await page.evaluate("async()=>!!(await RWDB.get('kv','active')).restSource")
        assert await page.evaluate("()=>__calls.filter(m=>m.type==='restCancel').length")==1
        assert not calls and not errors,(calls,errors)
        await browser.close()
    print("PASS manual set and undo: durable retries, truthful feedback, and rest only changes on a saved write.")

asyncio.run(main())
