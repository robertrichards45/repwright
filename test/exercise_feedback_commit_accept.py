"""Exercise-level feedback is acknowledged only after a committed write."""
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
            if r.request.method=="POST":
                posts.append(r.request.url); return await r.abort()
            await r.continue_()
        await ctx.route("**/*",route)
        page = await ctx.new_page()
        errors = []
        page.on("pageerror",lambda e:errors.append(str(e)))
        await page.goto(BASE+"/#today")
        await page.get_by_role("button",name="Start blank workout",exact=True).click()
        await page.get_by_role("button",name="Add exercise",exact=True).click()
        await page.locator("#pickSafe").uncheck()
        await page.locator("#pickQ").fill("Barbell bench press")
        await page.locator('#pickList [data-pick="barbell-bench-press"]').first.click()
        overall=page.locator("[data-exercise-feedback]")
        await expect(overall).to_have_count(0)
        await page.get_by_role("button",name="How it felt",exact=True).click()
        async def failure(key, target):
            await page.evaluate("""([key,target])=>{
              window.__restoreFeedbackFunctions=()=>{RWDB[key]=compare;RWDB.put=write;};
              const compare=RWDB[key],write=RWDB.put;
              const fail=()=>Promise.reject(Error('fixture disk unavailable'));
              RWDB[key]=fail;
              RWDB.put=(store,k,value)=>(target==='active' ? store==='kv'&&k==='active' : store==='sessions') ? fail() : write(store,k,value);
            }""", [key,target])
            await page.get_by_role("button",name="Save feedback",exact=True).click()
            await expect(page.get_by_text("Couldn’t save your feedback. Try again.",exact=True)).to_be_visible()
            await expect(page.locator("#exerciseFeedbackForm textarea")).to_have_value("It felt comfortable")
            await page.evaluate("()=>__restoreFeedbackFunctions()")
        await page.locator("#exerciseFeedbackForm textarea").fill("It felt comfortable")
        await failure("compareAndPutActive","active")
        await expect(overall).to_have_count(0)
        assert await page.evaluate("async()=>!(await RWDB.get('kv','active')).exercises[0].feedback")
        # A view-only change between database commit and the receipt must not
        # make the app say a successful save was lost.
        await page.evaluate("""()=>{
          const write=RWDB.compareAndPutActive;
          RWDB.compareAndPutActive=async (...args)=>{
            RWDB.compareAndPutActive=write;
            const committed=await write(...args);
            if(committed)window.__rw.state.ACTIVE.workoutNote='A separate view update';
            return committed;
          };
        }""")
        await page.get_by_role("button",name="Save feedback",exact=True).click()
        await expect(page.get_by_text("Feedback saved",exact=True)).to_be_visible()
        active = await page.evaluate("async()=> (await RWDB.get('kv','active')).exercises[0].feedback")
        assert active["effort"]=="right" and active["note"]=="It felt comfortable"
        await expect(overall).to_contain_text("Overall exercise feedback")
        await expect(overall).to_contain_text("About right · It felt comfortable")
        await expect(page.locator("[data-set-feedback]")).to_have_count(0)
        await page.reload()
        await expect(overall).to_contain_text("It felt comfortable")
        await expect(page.get_by_role("button",name="Edit feedback",exact=True)).to_be_visible()

        await page.get_by_role("button",name="Workout notes",exact=True).click()
        await page.locator("#workoutNotesForm textarea").fill("Focus on a slow descent next time")
        await page.evaluate("""()=>{
          const put=RWDB.compareAndPutActive;
          window.__restoreNoteWrite=()=>{RWDB.compareAndPutActive=put;};
          RWDB.compareAndPutActive=()=>Promise.reject(Error('fixture disk unavailable'));
        }""")
        await page.get_by_role("button",name="Save notes",exact=True).click()
        await expect(page.get_by_text("Couldn’t save your workout notes. Try again.",exact=True)).to_be_visible()
        await expect(page.locator("#workoutNotesForm textarea")).to_have_value("Focus on a slow descent next time")
        assert await page.evaluate("async()=> !(await RWDB.get('kv','active')).workoutNote")
        await page.evaluate("()=>__restoreNoteWrite()")
        await page.get_by_role("button",name="Save notes",exact=True).click()
        await expect(page.get_by_text("Workout notes saved",exact=True)).to_be_visible()
        assert await page.evaluate("async()=> (await RWDB.get('kv','active')).workoutNote") == "Focus on a slow descent next time"

        await page.evaluate("""async()=>{
          const now=Date.now()-120000, w=await RWDB.get('kv','active');
          const e=w.exercises[0]; delete e.feedback;
          e.sets=[{...e.sets[0],done:true,r:'8',w:'135',u:'lb'}];
          await RWDB.put('sessions','saved-fixture',{id:'saved-fixture',source:'repwright',name:'Past workout',
            start:now,end:now+60000,setCount:1,volumeLb:1080,prs:[],exercises:[e]});
        }""")
        await page.goto(BASE+"/#session/saved-fixture")
        await page.reload()
        await page.get_by_role("button",name="Add feedback",exact=True).click()
        await page.locator("#exerciseFeedbackForm textarea").fill("It felt comfortable")
        await failure("compareAndPutCardioSession","history")
        assert await page.evaluate("async()=>!(await RWDB.get('sessions','saved-fixture')).exercises[0].feedback")
        await page.get_by_role("button",name="Save feedback",exact=True).click()
        await expect(page.get_by_text("It felt comfortable",exact=False)).to_be_visible()
        assert not posts and not errors, (posts,errors)
        await browser.close()
    print("PASS exercise feedback waits for committed active/History writes; failures retain the draft and can retry.")

asyncio.run(main())
