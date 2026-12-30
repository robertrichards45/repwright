"""Mobile browser acceptance: custom nutrient definitions, durable values, and complete day recap."""
import asyncio, os
from playwright.async_api import async_playwright, expect
BASE=os.environ.get("REPWRIGHT_TEST_URL","http://127.0.0.1:3187").rstrip("/")
DAY="2026-12-18"
KEY="custom_caffeine_mg"

async def main():
    async with async_playwright() as p:
        browser=await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx=await browser.new_context(viewport={"width":390,"height":844},timezone_id="America/New_York",service_workers="block")
        async def route(r):
            if not r.request.url.startswith(BASE+"/"): return await r.abort()
            if "/api/health" in r.request.url: return await r.fulfill(json={"ok":True,"ai":False,"passcode":False})
            if r.request.url.split("?")[0].endswith("/app.js"):
                response=await r.fetch()
                code=(await response.text()).replace("window.__rw = ","window.__calendarTest = (name,args)=>COACH_READS[name](args);\nwindow.__rw = ",1)
                return await r.fulfill(response=response,body=code)
            await r.continue_()
        await ctx.route("**/*",route)
        page=await ctx.new_page()
        errors=[]
        page.on("pageerror",lambda e:errors.append(str(e)))
        page.set_default_timeout(8000)
        await page.clock.install(time=DAY+"T18:00:00-05:00")
        await page.goto(BASE+"/#today")
        await page.wait_for_timeout(400)
        await page.evaluate("""async day=>{
          await RWDB.put('meals',day,[{id:'food-a',name:'Label drink',cal:50,protein:0,carbs:12,fat:0,sodium:3.75,vitaminD:0.025,src:'barcode'}]);
          await RWDB.put('meals','2026-12-17',[{id:'food-b',name:'Other day food',cal:100,protein:3}]);
          for(let i=0;i<2;i++){
            const t=new Date(day+'T'+(i?'14':'09')+':00:00-05:00').getTime();
            const id='workout-'+i;
            await RWDB.put('sessions',id,{id,name:i?'Afternoon workout':'Morning workout',start:t,end:t+1800000,setCount:1,volumeLb:100,source:'repwright',prs:[],
               exercises:[{exId:'bench',name:'Bench Press',kind:'strength',sets:[{w:100,r:5,u:'lb',done:true}]}]});
          }
        }""",DAY)
        await page.goto(BASE+"/#fuel")
        await page.reload()
        track=page.get_by_role("button",name="Track nutrients",exact=True)
        await track.click()
        await page.get_by_label("Potassium (mg)",exact=True).check()
        await page.get_by_label("Custom nutrient name").fill("Caffeine")
        await page.get_by_role("button",name="Add custom nutrient").click()
        await expect(page.get_by_label("Caffeine (mg)",exact=True)).to_be_checked()
        await page.locator("#sheet button[type=submit]").click()
        await expect(page.locator(".fuel-fiber")).to_contain_text("Caffeine not listed")
        await page.reload()
        await expect(page.locator(".fuel-fiber")).to_contain_text("Caffeine not listed")
        print("  ok direct discoverability and persisted custom selection")
        await page.wait_for_function("()=>{const d=document.querySelector('.fuel-more');if(d)d.open=true;return !!d}")
        await page.locator("[data-act=manualFood]").first.click()
        await page.locator("#mf_name").fill("Coffee")
        await page.locator("#mf_cal").fill("5")
        await page.locator("#mf_"+KEY).fill("80.125")
        await page.locator("#mf_potassium").fill("100")
        await page.locator("[data-act=saveManual]").click()
        await expect(page.locator(".fuel-fiber")).to_contain_text("Caffeine 80.125 mg 1 of 2 foods")
        # Correct even a scanned entry that did not originally expose the nutrient.
        await page.get_by_role("button",name="Label drink",exact=False).first.click()
        await page.get_by_role("button",name="Edit nutrient amounts").click()
        await page.locator("#sheet input[name="+KEY+"]").fill("0")
        await page.locator("#sheet input[name=potassium]").fill("50")
        await page.get_by_role("button",name="Save nutrients").click()
        await expect(page.locator(".fuel-fiber")).to_contain_text("Caffeine 80.125 mg all foods")
        # Scale the custom units and keep an explicitly recorded zero.
        await page.get_by_role("button",name="Coffee",exact=False).first.click()
        await page.get_by_role("button",name="More servings").click()
        await page.get_by_role("button",name="More servings").click()
        await page.get_by_role("button",name="More servings").click()
        await page.get_by_role("button",name="More servings").click()
        await page.get_by_role("button",name="Save servings").click()
        await expect(page.locator(".fuel-fiber")).to_contain_text("Caffeine 160.25 mg all foods")
        await track.click()
        await page.get_by_label("Caffeine (mg)",exact=True).uncheck()
        await page.locator("#sheet button[type=submit]").click()
        await expect(page.locator(".fuel-fiber")).not_to_contain_text("Caffeine")
        await track.click()
        await page.get_by_label("Caffeine (mg)",exact=True).check()
        await page.locator("#sheet button[type=submit]").click()
        await expect(page.locator(".fuel-fiber")).to_contain_text("Caffeine 160.25 mg all foods")
        rows=await page.evaluate("d=>RWDB.get('meals',d)",DAY)
        assert next(f for f in rows if f["name"]=="Coffee")[KEY]==160.25
        assert next(f for f in rows if f["name"]=="Label drink")[KEY]==0
        edited=next(f for f in rows if f["name"]=="Label drink")
        assert edited["sodium"]==3.75 and edited["vitaminD"]==0.025,edited
        evidence=await page.evaluate("d=>window.__calendarTest('nutrition',{date:d})",DAY)
        assert next(n for n in evidence["trackedNutrients"] if n["key"]==KEY)["sum"]==160.25,evidence
        print("  ok manual/scanned entries, zero vs missing, servings, hiding and Coach readback")
        recap=await page.evaluate("d=>window.__calendarTest('history',{date:d,calendarDay:true})",DAY)
        assert len(recap["workouts"])==2 and any("Caffeine: 160.25 mg" in line for line in recap["nutrition"]["totals"]),recap
        await page.goto(BASE+"/#progress")
        await page.locator("[data-act=calendarDay][data-date='"+DAY+"']").click()
        sheet=page.locator("#sheet")
        await expect(sheet).to_contain_text("Morning workout")
        await expect(sheet).to_contain_text("Afternoon workout")
        await expect(sheet).to_contain_text("Caffeine: 160.25 mg")
        await sheet.get_by_role("button",name="Share day recap").click()
        preview=await page.locator("#shareText").input_value()
        assert all(x in preview for x in ["Morning workout","Afternoon workout","Caffeine: 160.25 mg","Coffee","Label drink"]),preview
        assert "Other day food" not in preview
        await page.get_by_role("button",name="Close",exact=True).click()
        await page.locator("[data-act=calendarDay][data-date='"+DAY+"']").click()
        await page.get_by_label("Include nutrition and hydration when sharing").uncheck()
        await page.get_by_role("button",name="Share day recap").click()
        preview=await page.locator("#shareText").input_value()
        assert "Morning workout" in preview and "Caffeine" not in preview and "Coffee" not in preview
        await page.get_by_role("button",name="Close",exact=True).click()
        await page.locator("[data-act=calendarDay][data-date='2026-12-17']").click()
        await expect(page.locator("#sheet")).to_contain_text("No workouts logged")
        await page.get_by_role("button",name="Share day recap").click()
        assert "Other day food" in await page.locator("#shareText").input_value()
        await page.get_by_role("button",name="Close",exact=True).click()
        await page.locator("[data-act=calendarDay][data-date='2026-12-16']").click()
        await expect(page.get_by_role("button",name="Share day recap")).to_be_disabled()
        assert not errors,errors
        print("  ok multiple workouts, nutrition-only and empty dates, privacy-controlled sharing")
        await browser.close()
    print("custom_nutrients_calendar_accept: PASS")
asyncio.run(main())
