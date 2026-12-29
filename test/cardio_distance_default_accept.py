"""Cardio machine distance preference is independent of lifting units and old logs."""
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
        await page.goto(BASE+"/#settings/all")
        default=page.get_by_label("Default cardio machine distance unit")
        await expect(default).to_have_value("")
        await default.select_option("km")
        await page.wait_for_function("""async()=> (await RWDB.get('kv','state'))?.settings?.cardioDistanceDefault==='km'""")
        await page.evaluate("()=>navigator.serviceWorker.ready")
        await ctx.set_offline(True)
        await page.reload()
        await expect(default).to_have_value("km")
        await expect(page.get_by_label("Display units")).to_have_value("lb")
        await page.goto(BASE+"/#today")
        await page.get_by_role("button",name="Start blank workout",exact=True).click()
        async def add(name,id):
            await page.get_by_role("button",name="Add exercise",exact=True).click()
            await page.locator("#pickSafe").uncheck()
            await page.locator("#pickQ").fill(name)
            await page.locator(f'#pickList [data-pick="{id}"]').first.click()
            await page.wait_for_function("""async id=> (await RWDB.get('kv','active'))?.exercises?.some(e=>e.exId===id)""", arg=id)
        await add("Treadmill run","treadmill-run")
        await add("Outdoor run","outdoor-run")
        workout=await page.evaluate("()=>RWDB.get('kv','active')")
        assert workout["exercises"][0]["distanceUnit"]=="km"
        assert "distanceUnit" not in workout["exercises"][1]
        await page.goto(BASE+"/#settings/all")
        await default.select_option("m")
        await page.wait_for_function("""async()=> (await RWDB.get('kv','state'))?.settings?.cardioDistanceDefault==='m'""")
        assert (await page.evaluate("()=>RWDB.get('kv','active')"))["exercises"][0]["distanceUnit"]=="km"
        # Label a legacy reading with the confirmed unit without mutating raw
        # measurements, newer edits, or automatically generating an AI review.
        await page.evaluate("""async()=>{
          const start=Date.now()-86400000;
          await RWDB.put('sessions','legacy-distance',{
            id:'legacy-distance',name:'Legacy cardio',source:'repwright',start,end:start+600000,setCount:1,volumeLb:0,prs:[],
            coachReview:{status:'ready',provider:'openai',summary:'Earlier review'},
            exercises:[{uid:'legacy-bike',kind:'cardio',exId:'spin-bike-intervals',name:'Spin bike',
              distanceMode:'cumulative',target:{reps:'30 s',rest:60},sets:[{id:'legacy-round',t:'n',done:true,dist:'0.36',min:'1.50'}]}]
          });
        }""")
        await page.goto(BASE+"/#session/legacy-distance")
        await page.reload()
        await page.get_by_text("Cardio distance settings",exact=True).click()
        unit=page.get_by_role("combobox",name="Distance unit",exact=True)
        await expect(unit).to_have_value("")
        await page.evaluate("""async()=>{
          const saved=await RWDB.get('sessions','legacy-distance');
          saved.workoutNote='Keep the newer note';
          await RWDB.put('sessions',saved.id,saved);
        }""")
        await unit.select_option("mi")
        await expect(page.locator(".toast")).to_contain_text("workout changed")
        same=await page.evaluate("()=>RWDB.get('sessions','legacy-distance')")
        assert same["workoutNote"]=="Keep the newer note"
        assert not same["exercises"][0].get("distanceUnit")
        assert same["coachReview"]["status"]=="ready"
        await page.reload()
        await page.get_by_text("Cardio distance settings",exact=True).click()
        await unit.select_option("mi")
        await expect(page.locator(".toast")).to_contain_text("Distance unit saved")
        after=await page.evaluate("()=>RWDB.get('sessions','legacy-distance')")
        assert after["workoutNote"]=="Keep the newer note"
        assert after["exercises"][0]["sets"][0]["dist"]=="0.36"
        assert after["coachReview"]=={"status":"stale","provider":"openai","summary":"Earlier review"}
        shared=await page.evaluate("()=>sessionText(window.__rw.state.SESS.find(w=>w.id==='legacy-distance'))")
        assert "0.36 mi" in shared and "unit unrecorded" not in shared
        await page.get_by_text("Log or edit cardio distance",exact=True).click()
        await page.get_by_role("button",name="Edit distance for Spin bike, set 1",exact=True).click()
        await expect(page.get_by_text("running total shown on the machine",exact=False)).to_be_visible()
        amount=page.get_by_label("Recorded distance",exact=True)
        measure=page.get_by_role("combobox",name="Unit for this reading",exact=True)
        await expect(amount).to_have_value("0.36")
        await expect(measure).to_have_value("mi")
        save=page.get_by_role("button",name="Save distance reading",exact=True)
        await measure.select_option("")
        await save.click()
        await expect(page.get_by_text("Enter the distance shown and choose its recorded unit.",exact=True)).to_be_visible()
        await measure.select_option("mi")
        await amount.fill("0.42")
        await save.click()
        await expect(page.get_by_text("Distance reading saved in History.",exact=True)).to_be_visible()
        await expect(page.get_by_text("Final logged cumulative distance: 0.42 mi",exact=False)).to_be_visible()
        updated=await page.evaluate("()=>RWDB.get('sessions','legacy-distance')")
        assert updated["workoutNote"]=="Keep the newer note"
        assert updated["exercises"][0]["sets"][0]["min"]=="1.50"
        assert updated["exercises"][0]["sets"][0]["dist"]=="0.42 mi"
        assert updated["exercises"][0]["distanceUnit"]=="mi"
        await page.reload()
        await expect(page.get_by_text("Final logged cumulative distance: 0.42 mi",exact=False)).to_be_visible()
        shared=await page.evaluate("()=>sessionText(window.__rw.state.SESS.find(w=>w.id==='legacy-distance'))")
        assert "0.42 mi" in shared and "unit unrecorded" not in shared
        assert not errors, errors
        await b.close()
    print("PASS Chromium: offline cardio default, independent lifting units and no relabeling of existing/outdoor workouts")

if __name__=="__main__":
    asyncio.run(main())
