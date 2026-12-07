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
          const sample=RW.makeStarterProgram(),day=sample.blocks[0].days.find(d=>d.items.some(i=>i.ex==='Barbell bench press'));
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
        await page.goto(BASE+"/#coach")
        m=page.get_by_role("textbox",name="Message")
        send=page.get_by_role("button",name="Send",exact=True)
        await m.fill("Set my warm-up to 16 minutes for Friday in my saved plan")
        await send.click()
        await expect(page.locator(".toast")).to_contain_text("whole number from 1 to 15")
        assert "phaseTargets" not in (await get())["blocks"][0]["days"][0]
        await m.fill("Set my warm-up to 7 minutes for Friday in my saved plan")
        await send.click()
        phase=page.get_by_role("dialog",name="Review a phase target change")
        await expect(phase).to_contain_text("Warm-up: no target → 7 min")
        await phase.get_by_role("button",name="Cancel").click()
        assert "phaseTargets" not in (await get())["blocks"][0]["days"][0]
        await m.fill("Set my warm-up to 7 minutes for Friday in my saved plan")
        await send.click()
        await phase.get_by_role("button",name="Review in Plan editor").click()
        await expect(page.get_by_label("Warm-up target minutes")).to_have_value("7")
        assert "phaseTargets" not in (await get())["blocks"][0]["days"][0]
        await page.get_by_role("button",name="Save changes").click()
        await expect(page.locator(".toast")).to_contain_text("Saved")
        assert (await get())["blocks"][0]["days"][0]["phaseTargets"]["warmup"]==7
        await page.goto(BASE+"/#coach")
        await m.fill("Clear my warm-up target for Friday in my saved plan")
        await send.click()
        await expect(phase).to_contain_text("Warm-up: 7 min → no target")
        await phase.get_by_role("button",name="Review in Plan editor").click()
        await expect(page.get_by_label("Warm-up target minutes")).to_have_value("")
        await page.evaluate("""async()=>{const p=await RWDB.get('programs','coach-fixture-plan');
          await RWDB.put('programs',p.id,{...p,name:'Newer name from a second tab'});}""")
        await page.get_by_role("button",name="Save changes").click()
        await expect(page.locator(".toast")).to_contain_text("changed in another tab")
        assert (await get())["blocks"][0]["days"][0]["phaseTargets"]["warmup"]==7
        assert not await page.evaluate("()=>RWDB.get('kv','active')")
        await page.goto(BASE+"/#coach"); await page.reload()
        pre=(await get())["blocks"][0]["days"][0]["items"]
        idx=next(i for i,item in enumerate(pre) if item["ex"]=="Barbell bench press")
        await m.fill("Reduce Barbell bench press to 6 sets on Friday in my saved plan")
        await send.click()
        await expect(page.locator(".toast")).to_contain_text("Choose fewer sets")
        assert (await get())["blocks"][0]["days"][0]["items"]==pre
        await m.fill("Reduce Barbell bench press to 2 sets on Friday in my saved plan")
        await send.click()
        volume=page.get_by_role("dialog",name="Review fewer planned sets")
        await expect(volume).to_contain_text("4 sets → 2 sets")
        await volume.get_by_role("button",name="Review in Plan editor").click()
        await expect(page.locator(f'[data-ed="{idx}"][data-k="sets"]')).to_have_value("2")
        assert (await get())["blocks"][0]["days"][0]["items"]==pre
        await page.get_by_role("button",name="Save changes").click()
        await expect(page.locator(".toast")).to_contain_text("Saved")
        after=(await get())["blocks"][0]["days"][0]
        assert after["items"]==[dict(item,sets=2) if i==idx else item for i,item in enumerate(pre)]
        assert after["phaseTargets"]["warmup"]==7 and not await page.evaluate("()=>RWDB.get('kv','active')")
        assert not any("/api/ai" in v for v in requests)
        assert not errors,errors
        await b.close()
    print("PASS Chromium: typed plan creation and explicit rescheduling handoffs work offline without AI or unapproved writes")

if __name__=="__main__":
    asyncio.run(main())
