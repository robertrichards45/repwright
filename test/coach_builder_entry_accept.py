"""An explicit typed Coach plan request opens an editable draft without an AI call."""
import asyncio, os
from playwright.async_api import async_playwright, expect
BASE=os.environ.get("REPWRIGHT_TEST_URL","http://127.0.0.1:3187").rstrip("/")

async def main():
    async with async_playwright() as p:
        b=await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx=await b.new_context(viewport={"width":390,"height":844},is_mobile=True,has_touch=True)
        requests=[]
        async def route(r):
            if not r.request.url.startswith(BASE+"/"):return await r.abort()
            requests.append(r.request.url)
            return await r.continue_()
        await ctx.route("**/*",route)
        page=await ctx.new_page();errors=[]
        page.on("pageerror",lambda e:errors.append(str(e)))
        await page.goto(BASE+"/#coach")
        await page.evaluate("()=>navigator.serviceWorker.ready")
        await ctx.set_offline(True);await page.reload()
        await page.get_by_role("textbox",name="Message").fill("Build me a workout plan for strength, 4 days per week, 40 minutes")
        await page.get_by_role("button",name="Send",exact=True).click()
        d=page.get_by_role("dialog",name="Draft a new workout plan")
        await expect(d.get_by_label("Primary goal")).to_have_value("strength")
        await expect(d.get_by_label("Sessions per week")).to_have_value("4")
        await expect(d.get_by_label("Minutes per session")).to_have_value("40")
        await d.get_by_role("button",name="Open plan builder").click()
        banner=page.get_by_role("region",name="Coach plan setup")
        await expect(banner).to_contain_text("4 sessions per week")
        await expect(page.locator("#rwBuildDays")).not_to_have_value("4")
        await banner.get_by_role("button",name="Use draft settings").click()
        await expect(page.locator("#rwBuildGoal")).to_have_value("strength")
        await expect(page.locator("#rwBuildDays")).to_have_value("4")
        await expect(page.locator("#rwBuildMinutes")).to_have_value("40")
        assert await page.evaluate("()=>RWDB.all('programs')")==[]
        await page.evaluate("""async()=>{
          const sample=RW.makeStarterProgram(),day=sample.blocks[0].days.find(d=>d.items.length);
          const base={...sample,id:'coach-fixture-plan',name:'Fixture program',weeksTotal:1,revisions:[],
            blocks:[{...sample.blocks[0],weeks:[1],days:[{...day,dow:1,name:'Monday fixture'}]}]};
          const st=(await RWDB.get('kv','state'))||window.__rw.state.S;
          await RWDB.put('programs',base.id,base);
          await RWDB.put('kv','state',{...st,activeProgramId:base.id});
        }""")
        await page.goto(BASE+"/#coach");await page.reload()
        await page.get_by_role("textbox",name="Message").fill("Move my Monday workout to Friday in my saved plan")
        await page.get_by_role("button",name="Send",exact=True).click()
        review=page.get_by_role("dialog",name="Review a saved plan change")
        await expect(review).to_contain_text("Monday fixture")
        get=lambda:page.evaluate("()=>RWDB.get('programs','coach-fixture-plan')")
        assert (await get())["blocks"][0]["days"][0]["dow"]==1
        await review.get_by_role("button",name="Review in Plan editor").click()
        await expect(page.get_by_label("Day of week")).to_have_value("5")
        assert (await get())["blocks"][0]["days"][0]["dow"]==1
        await page.get_by_role("button",name="Save changes").click()
        await expect(page.locator(".toast")).to_contain_text("Saved")
        assert (await get())["blocks"][0]["days"][0]["dow"]==5
        assert (await get())["revisions"][0]["blocks"][0]["days"][0]["dow"]==1
        assert not any("/api/ai" in v for v in requests)
        assert not errors,errors
        await b.close()
    print("PASS Chromium: typed plan creation and explicit rescheduling handoffs work offline without AI or unapproved writes")

if __name__=="__main__":
    asyncio.run(main())
