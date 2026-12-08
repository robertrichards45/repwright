"""Active workout and history reads in typed Coach work offline without mutating records."""
import asyncio
import os
from playwright.async_api import async_playwright, expect

BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx = await browser.new_context(viewport={"width":390,"height":844}, is_mobile=True, has_touch=True)
        paid = []
        async def route(r):
            if not r.request.url.startswith(BASE + "/"):
                return await r.abort()
            if r.request.url.endswith("/api/health"):
                return await r.fulfill(json={"ok":True,"ai":True,"provider":"openai","passcode":False})
            if r.request.url.endswith("/api/ai"):
                paid.append(r.request.post_data_json)
                return await r.fulfill(json={"text":"Fixture general answer."})
            await r.continue_()
        await ctx.route("**/*", route)
        page = await ctx.new_page()
        await page.goto(BASE+"/#today")
        await page.get_by_role("button",name="Start blank workout",exact=True).click()
        await page.get_by_role("button",name="Add exercise",exact=True).click()
        await page.locator("#pickSafe").uncheck()
        await page.locator("#pickQ").fill("Barbell bench press")
        await page.locator('#pickList [data-pick="barbell-bench-press"]').first.click()
        await page.evaluate("""async()=>{const t=Date.now()-2*86400000;
          const log={id:'logged-example',name:'Prior workout',start:t,end:t+60000,
            source:'repwright',volumeLb:500,setCount:1,prs:[],exercises:[{uid:'p',exId:'barbell-bench-press',
              name:'Barbell bench press',kind:'strength',sets:[{id:'p1',t:'n',w:'125',u:'lb',r:'4',done:true}]}]};
          await RWDB.put('sessions',log.id,log);
          await RWDB.put('sessions','future-session',{...log,id:'future-session',name:'Future fixture withheld',start:Date.now()+60000,end:Date.now()+120000});
        }""")
        await page.reload()
        await page.goto(BASE+"/#coach")
        field=page.locator("#coachIn")
        await expect(field).to_be_visible()
        prior=await page.evaluate("async()=>[await RWDB.get('kv','active'),await RWDB.all('sessions')]")
        assert prior[0] and prior[1]
        async def ask(words, answer):
            await field.fill(words)
            await page.get_by_role("button",name="Send",exact=True).click()
            await expect(page.get_by_text(answer,exact=False)).to_be_visible()
        await ctx.set_offline(True)
        await ask("Where am I in my workout?", "Next: Barbell bench press")
        await ask("What did I lift last time?", "4 reps, 125 lb")
        assert await page.get_by_text("On-device answer",exact=True).count()==2
        assert paid==[]
        assert await page.evaluate("async()=>[await RWDB.get('kv','active'),await RWDB.all('sessions')]")==prior
        await page.get_by_role("button",name="Edit a workout",exact=True).click()
        editor=page.get_by_role("dialog",name="Choose a workout to edit")
        await expect(editor.get_by_role("link",name="Open a completed workout",exact=False)).to_be_visible()
        await editor.get_by_role("button",name="Cancel",exact=True).click()
        await ask("Edit my last logged workout", "Open last completed workout")
        latest=editor.get_by_role("button",name="Open last completed workout",exact=False)
        await expect(latest).to_contain_text("Prior workout")
        await expect(editor).not_to_contain_text("Future fixture withheld")
        await latest.click()
        await expect(page).to_have_url(BASE+"/#session/logged-example")
        await expect(page.get_by_role("heading",name="Prior workout",exact=True)).to_be_visible()
        assert await page.evaluate("async()=>[await RWDB.get('kv','active'),await RWDB.all('sessions')]")==prior
        assert not paid
        await page.goto(BASE+"/#coach")
        await page.evaluate("""async()=>{
          const old=await RWDB.get('sessions','logged-example'), now=Date.now();
          await RWDB.put('sessions','removed-example',{...old,id:'removed-example',name:'Removed fixture',start:now-120000,end:now-60000});
        }""")
        await ask("Edit my last workout", "Open last completed workout")
        await expect(latest).to_contain_text("Removed fixture")
        await page.evaluate("()=>RWDB.del('sessions','removed-example')")
        await latest.click()
        await expect(editor.get_by_role("status")).to_contain_text("That workout is no longer saved")
        await expect(page).to_have_url(BASE+"/#coach")
        await editor.get_by_role("button",name="Cancel",exact=True).click()
        assert await page.evaluate("async()=>[await RWDB.get('kv','active'),await RWDB.all('sessions')]")==prior
        assert not paid
        confirm=page.get_by_role("button",name="Confirm rest")
        await ask("Start rest for 2 seconds", "Choose a rest change from 5 seconds to 5 minutes.")
        await ask("Start rest for 30 seconds", "Start a 30-second rest timer?")
        assert await page.evaluate("async()=> (await RWDB.get('kv','active')).restEnd||0")==0
        await page.get_by_role("button",name="Cancel",exact=True).click()
        await expect(confirm).not_to_be_visible()
        await ask("Start rest for 30 seconds", "Start a 30-second rest timer?")
        await confirm.click()
        await expect(page.get_by_text("Rest is running",exact=False)).to_be_visible()
        ends=await page.evaluate("async()=> (await RWDB.get('kv','active')).restEnd")
        assert ends>await page.evaluate("Date.now()")
        await ask("Extend rest by 15 seconds", "Add 15 seconds to rest?")
        await confirm.click()
        assert await page.evaluate("async()=> (await RWDB.get('kv','active')).restEnd")==ends+15000
        await ask("Extend rest by 15 seconds", "Add 15 seconds to rest?")
        await page.evaluate("""async()=>{const w=await RWDB.get('kv','active');
          await RWDB.put('kv','active',{...w,workoutNote:'Saved by another view'});}""")
        await confirm.click()
        await expect(page.get_by_text("Nothing was applied.",exact=False)).to_be_visible()
        saved=await page.evaluate("async()=>RWDB.get('kv','active')")
        assert saved["restEnd"]==ends+15000 and saved["workoutNote"]=="Saved by another view"
        assert paid==[]
        await ctx.set_offline(False)
        await page.goto(BASE+"/#settings")
        await page.get_by_label("Allow AI features to send the needed data to OpenAI").check()
        await page.goto(BASE+"/#coach")
        await ask("How can I improve my bench technique without a spotter?", "Fixture general answer.")
        assert len(paid)==1 and paid[0]["task"]=="coach"
        await browser.close()
    print("PASS Chromium: two typed Coach reads work offline, preserve history; confirmed rest commands stay local, and general chat stays on its existing route.")

if __name__=="__main__":
    asyncio.run(main())
