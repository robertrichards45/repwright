"""A completed set can be answered by local voice after reopening the workout."""
import asyncio
import os
from playwright.async_api import async_playwright, expect

BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
CHROMIUM = os.environ.get("REPWRIGHT_CHROMIUM")

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=CHROMIUM)
        ctx = await browser.new_context(viewport={"width":390,"height":844}, is_mobile=True)
        posts = []
        async def route(r):
            if not r.request.url.startswith(BASE+"/"):
                return await r.abort()
            if r.request.method == "POST":
                posts.append(r.request.url); return await r.abort()
            await r.continue_()
        await ctx.route("**/*",route)
        await ctx.add_init_script("""window.__feedbackNative = []; window.RW_NATIVE = {guidedCoach:true};
          window.ReactNativeWebView = {postMessage:m=>window.__feedbackNative.push(JSON.parse(m))};""")
        page = await ctx.new_page()
        errors = []
        page.on("pageerror",lambda e:errors.append(str(e)))
        await page.goto(BASE+"/#today")
        # Use the installed app shell, not a network fixture masquerading as an offline reload.
        await page.wait_for_function("()=>!!navigator.serviceWorker.controller")
        await page.get_by_role("button",name="Start blank workout",exact=True).click()
        await page.get_by_role("button",name="Add exercise",exact=True).click()
        await page.locator("#pickSafe").uncheck()
        await page.locator("#pickQ").fill("Barbell bench press")
        await page.locator('#pickList [data-pick="barbell-bench-press"]').first.click()
        await page.get_by_role("button",name="Add set",exact=True).click()
        await page.evaluate("""async()=>{
          const workout=await RWDB.get('kv','active');
          Object.assign(workout.exercises[0].sets[0],{at:Date.now()-1000,done:true,w:'135',r:'8',u:'lb'});
          await RWDB.put('kv','active',workout);
          const s=window.__rw.state.S;
          Object.assign(s.settings,{guideAutoStart:true,guideEffort:false,guideSpoken:false});
          await RWDB.put('kv','state',s);
        }""")
        await page.reload()
        await expect(page.locator("#guidedStatus")).to_be_visible()
        assert await page.evaluate("() => !__feedbackNative.some(x=>x.type==='guidedListen')")
        await page.get_by_role("button",name="How the set felt",exact=True).click()
        await page.get_by_role("button",name="Answer by voice",exact=True).click()
        await expect(page.locator("#guidedStatus")).to_contain_text("Listening for your feedback")
        # Network loss while the exact on-device turn is listening must not discard it.
        await ctx.set_offline(True)
        await page.wait_for_function("()=>navigator.onLine===false")
        await expect(page.locator("#guidedStatus")).to_contain_text("Listening for your feedback")
        await page.evaluate("""() => {
          window.__saveActive=RWDB.compareAndPutActive;
          RWDB.compareAndPutActive=()=>Promise.reject(Error('fixture disk unavailable'));
          const {id}=__feedbackNative.findLast(x=>x.type==='guidedListen');
          dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text:'Too hard after the fifth rep'}}));}""")
        await expect(page.locator("#guidedStatus")).to_contain_text("Type check-in to review or retry")
        assert not await page.evaluate("async()=>!!(await RWDB.get('kv','active')).exercises[0].sets[0].feedback")
        await page.get_by_role("button",name="Type check-in",exact=True).click()
        draft=page.get_by_label("Unsaved workout feedback",exact=True)
        await expect(draft).to_have_value("Too hard after the fifth rep")
        await draft.fill("Too hard after the sixth rep")
        await page.evaluate("()=>{RWDB.compareAndPutActive=window.__saveActive;}")
        await page.get_by_role("button",name="Retry save",exact=True).click()
        await expect(page.locator("#guidedStatus")).to_contain_text("Saved feedback for Barbell bench press, set 1.")
        await page.get_by_role("button",name="Type check-in",exact=True).click()
        await expect(page.get_by_label("Command or question",exact=True)).to_have_value("")
        await page.keyboard.press("Escape")
        await expect(page.locator("[data-set-feedback]")).to_contain_text("sixth rep")
        await page.reload()
        await page.get_by_role("button",name="How the set felt",exact=True).click()
        await expect(page.get_by_role("button",name="Answer by voice",exact=True)).to_have_count(0)
        # Retry the same words within two seconds after a failed commit.
        await page.reload()
        await page.clock.set_fixed_time(await page.evaluate("()=>new Date().toISOString()"))
        await page.evaluate("""async()=>{
          const workout=await RWDB.get('kv','active');
          const set=workout.exercises[0].sets[1];
          Object.assign(set,{at:Date.now(),done:true,w:'135',r:'7',u:'lb'});
          await RWDB.put('kv','active',workout);
        }""")
        await page.reload()
        await page.get_by_role("button",name="How the set felt",exact=True).click()
        await page.get_by_role("button",name="Answer by voice",exact=True).click()
        await page.evaluate("""()=>{
          window.__sameSave=RWDB.compareAndPutActive;
          RWDB.compareAndPutActive=()=>Promise.reject(Error('fixture disk unavailable'));
          const {id}=__feedbackNative.findLast(x=>x.type==='guidedListen');window.__oldVoiceId=id;
          window.__emitEffort=id=>dispatchEvent(new CustomEvent('rw-guided-result',{detail:{id,text:'About right'}}));
          __emitEffort(id);
        }""")
        await expect(page.locator("#guidedStatus")).to_contain_text("Type check-in to review or retry")
        await page.get_by_role("button",name="How the set felt",exact=True).click()
        await page.get_by_role("button",name="Answer by voice",exact=True).click()
        await page.evaluate("""()=>{RWDB.compareAndPutActive=window.__sameSave;__emitEffort(__oldVoiceId)}""")
        await expect(page.locator("#guidedStatus")).to_contain_text("Listening for your feedback")
        await page.evaluate("""()=>{
          const {id}=__feedbackNative.findLast(x=>x.type==='guidedListen');
          if(id===__oldVoiceId)throw Error('Expected a new bounded recording');
          __emitEffort(id);__emitEffort(id);
        }""")
        await expect(page.locator("#guidedStatus")).to_contain_text("Saved feedback for Barbell bench press, set 2.")
        receipt=await page.evaluate("async()=> (await RWDB.get('kv','active')).exercises[0].sets[1].feedback")
        assert receipt["effort"]=="right" and receipt["note"]=="About right"
        saved=await page.evaluate("()=>RWDB.get('kv','active')")
        await ctx.set_offline(False)
        await page.wait_for_function("()=>navigator.onLine===true")
        await page.reload()
        await expect(page.locator("#guidedStatus")).to_be_visible()
        assert await page.evaluate("()=>RWDB.get('kv','active')")==saved, "reconnect must not retry a confirmed local write"
        assert await page.evaluate("()=>!__feedbackNative.some(x=>x.type==='guidedListen')"), "reconnect must not reopen capture"
        assert not posts and not errors, (posts,errors)
        await browser.close()
    print("PASS: local feedback survives losing network mid-capture, offline reload/retry and reconnect; no unsolicited listening or provider call.")

asyncio.run(main())
