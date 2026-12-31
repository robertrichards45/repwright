import asyncio
import os
from base64 import b64decode
from datetime import datetime, timedelta, timezone
from pathlib import Path
from tempfile import TemporaryDirectory
from playwright.async_api import async_playwright, expect


async def main():
    async with async_playwright() as pw:
        browser = await pw.chromium.launch(executable_path=os.environ.get('REPWRIGHT_CHROMIUM'))
        ctx = await browser.new_context(viewport={"width": 390, "height": 844}, accept_downloads=True)
        p = await ctx.new_page()
        errors = []
        p.on("pageerror", lambda error: errors.append(str(error)))
        base = os.environ.get("REPWRIGHT_PREMIUM_URL", "http://localhost:3123/").rstrip("/") + "/"
        await ctx.route("**/*",lambda r:r.continue_() if r.request.url.startswith(base) else r.abort())

        await p.goto(base + "#build")
        await p.wait_for_selector("#rwBuildCustomize"); await p.evaluate("()=>{const d=document.querySelector(\'#rwBuildCustomize\');if(!d.open)d.querySelector(\'summary\').click()}")  # Quick Build folds the full form
        sections = p.get_by_role("navigation", name="Builder sections")
        await sections.get_by_role("button", name="Equipment", exact=True).click()
        await expect(p.get_by_role("heading", name="Equipment", exact=True)).to_be_focused()
        await p.locator("[data-premium=buildRules]").click()
        await expect(p.get_by_role("heading", name="Review your plan", exact=True)).to_be_focused()
        await p.locator("#rwBuildOutcome").fill("Build a repeatable routine")
        await expect(sections.get_by_role("button", name="Equipment", exact=True)).to_be_visible()
        await expect(p.locator("[data-premium=applyPlan]")).to_have_count(0)
        await p.locator("[data-premium=buildRules]").click()
        await p.locator("[data-premium=applyPlan]").wait_for()
        await p.locator("[data-premium=applyPlan]").click()
        await p.get_by_text("New plan is active").wait_for()  # saving now opens Today
        await p.goto(base + "#plan")
        await p.get_by_text("Check balance", exact=True).click()
        await p.get_by_text("Primary muscles").wait_for()
        await p.goto(base + "#review")
        await p.get_by_text("Not enough comparable evidence").wait_for()
        await p.goto(base + "#plan")
        await p.get_by_role("link", name="Edit", exact=True).first.click()
        await p.locator("[data-premium=saveBlock]").click()
        await p.locator("#rwBlockName").fill("Test block")
        await p.locator("[data-premium=commitBlock]").click()
        await p.locator("[data-premium=insertBlock]").click()
        await p.get_by_text("Test block", exact=True).wait_for()
        await p.locator("[data-premium=useBlock]").click()
        await p.locator("[data-premium=editBalance]").click()
        await p.get_by_text("Balance with your unsaved edits").wait_for()
        print("PASS offline plan builder, program review, reusable block and balance preview")

        photo = b64decode(await p.evaluate("""() => {
          const c = document.createElement('canvas'); c.width = c.height = 64;
          const x = c.getContext('2d'); x.fillStyle = '#4b535e'; x.fillRect(0, 0, 64, 64);
          return c.toDataURL('image/png').split(',')[1];
        }"""))
        # The add form is available before the local photo journal finishes
        # loading. Hold that read so date and file picker identity are tested.
        await p.evaluate("""()=>{
          const all=RWDB.all;
          RWDB.all=function(store,...args) {
            if (store!=="progressPhotos") return all.call(this,store,...args);
            return new Promise(resolve=>{
              window.releasePhotoJournal=()=>{RWDB.all=all;resolve(all.call(this,store,...args));};
            });
          };
        }""")
        await p.goto(base + "#photos")
        await expect(p.locator("#ppLoading")).to_be_visible()
        await p.locator("#ppDate").fill("2025-11-01")
        await p.locator("#ppNote").fill("Keep my draft while the journal loads")
        await p.evaluate("()=>{window.originalPhotoInput=document.querySelector('#ppFile');window.releasePhotoJournal();}")
        await p.get_by_text("Your first photo will appear here.").wait_for()
        await expect(p.locator("#ppDate")).to_have_value("2025-11-01")
        await expect(p.locator("#ppNote")).to_have_value("Keep my draft while the journal loads")
        assert await p.evaluate("()=>window.originalPhotoInput===document.querySelector('#ppFile')")
        for date in ["2025-11-01", "2025-11-08"]:
            await p.locator("#ppDate").fill(date)
            await p.locator("#ppFile").set_input_files({"name": "example.png", "mimeType": "image/png", "buffer": photo})
            await p.get_by_text(f"Front · {date}", exact=True).wait_for()
        await p.evaluate("navigator.serviceWorker.ready")
        await p.locator("#ppNote").fill("Keep draft during a connection change")
        await p.evaluate("()=>{window.originalPhotoInput=document.querySelector('#ppFile')}")
        await ctx.set_offline(True)
        await p.evaluate("()=>window.dispatchEvent(new Event('offline'))")
        await expect(p.locator("#ppNote")).to_have_value("Keep draft during a connection change")
        assert await p.evaluate("()=>window.originalPhotoInput===document.querySelector('#ppFile')")
        await p.reload()
        await p.get_by_text("Front · 2025-11-08", exact=True).wait_for()
        await p.locator("#ppNote").fill("Keep the next entry draft while comparing")
        await p.locator("#ppBefore").select_option(index=2)
        await p.locator("#ppAfter").select_option(index=1)
        await expect(p.locator("#ppNote")).to_have_value("Keep the next entry draft while comparing")
        await expect(p.locator("#ppAfter")).to_be_focused()
        await p.get_by_text("7 days apart", exact=False).wait_for()
        await p.locator("[data-premium=exportPhotos]").click()
        await p.locator("#ppArchivePassword").fill("temporary-test-password")
        with TemporaryDirectory() as tmp:
            async with p.expect_download() as dl:
                await p.locator("#ppArchiveGo").click()
            archive = Path(tmp, "photos.json")
            await (await dl.value).save_as(archive)
            for _ in range(2):
                await p.locator("[data-premium=deletePhoto]").first.click()
                await p.locator("[data-premium=confirmPhotoDelete]").click()
            await p.get_by_text("Your first photo will appear here.").wait_for()
            await p.locator("#ppRestore").set_input_files(str(archive))
            await p.locator("#ppArchivePassword").fill("temporary-test-password")
            await p.locator("#ppArchiveGo").click()
            await p.get_by_text("Front · 2025-11-01", exact=True).wait_for()
            await p.get_by_text("Front · 2025-11-08", exact=True).wait_for()
        await ctx.set_offline(False)
        print("PASS pending journal preserves photo draft, local upload, offline reload, comparison, encrypted export, delete and restore")

        await p.goto(base + "#fuel")
        await p.locator("[data-premium=barcode]").click()
        await p.route("**/api/barcode/*", lambda route: route.fulfill(json={
            "name": "Test food", "serving": "50 g",
            "nutrition": {"cal": 108, "protein": 5, "carbs": 10, "fat": 3}
        }))
        await p.locator("#rwBarcodeCode").fill("3-017620-422003")
        await p.locator("#rwBarcodeCode").press("Enter")
        await p.locator("#rwBarcodeLog").wait_for()
        assert await p.locator("#rwBarcode_cal").input_value() == "54"
        await p.get_by_role("button",name="2 servings",exact=True).click()
        await expect(p.locator("#rwBarcodeGrams")).to_have_value("100")
        await expect(p.locator("#rwBarcode_cal")).to_have_value("108")
        await p.locator("#rwBarcode_protein").fill("12")
        await p.locator("#rwBarcode_fat").fill("")
        await p.get_by_role("button",name="½ serving",exact=True).click()
        await expect(p.locator("#rwBarcode_protein")).to_have_value("3")
        await expect(p.locator("#rwBarcode_fat")).to_have_value("")
        await p.get_by_role("button",name="2 servings",exact=True).click()
        await expect(p.locator("#rwBarcode_protein")).to_have_value("12")
        await p.get_by_role("button",name="Scan another",exact=True).click()
        await expect(p.locator("#rwBarcodeCode")).to_have_value("")
        await expect(p.locator("#rwBarcodeLog")).to_have_count(0)
        await p.locator("#rwBarcodeCode").fill("3017620422003")
        await p.locator("#rwBarcodeLookup").click()
        await p.get_by_role("button",name="½ serving",exact=True).click()
        await expect(p.locator("#rwBarcode_cal")).to_have_value("27")
        await p.get_by_role("button",name="1 serving",exact=True).click()
        await expect(p.locator("#rwBarcode_cal")).to_have_value("54")
        await p.locator("#rwBarcodeLog").click()
        await p.get_by_text("Test food (50 g)", exact=True).wait_for()
        await p.wait_for_function("()=>{const d=document.querySelector('.fuel-more');if(d)d.open=true;return !!d}"); await p.locator("[data-premium=savedMeals]").click()
        await p.locator("#rwMealName").fill("Lunch")
        await p.locator("[data-premium=saveMeal]").click()
        await p.evaluate("""async()=>{
          const [today,meals]=(await RWDB.all('meals')).find(([,entries])=>entries.some(meal=>meal.name==='Test food (50 g)'));
          window.testMealDay=today;
          await RWDB.put('meals',today,[...meals,{id:'elsewhere-meal',name:'Side saved elsewhere',cal:50,src:'manual'}]);
        }""")
        await p.locator("[data-premium=logSavedMeal]").evaluate("button=>{button.click();button.click();}")
        await expect(p.get_by_text("Test food (50 g)",exact=True)).to_have_count(2)
        await expect(p.get_by_text("Side saved elsewhere",exact=True)).to_be_visible()
        saved_meals=await p.evaluate("async()=>(await RWDB.get('meals',window.testMealDay)).map(meal=>meal.name)")
        assert saved_meals==["Test food (50 g)","Side saved elsewhere","Test food (50 g)"]
        await p.wait_for_function("()=>{const d=document.querySelector('.fuel-more');if(d)d.open=true;return !!d}"); await p.locator("[data-premium=savedMeals]").click()
        before_days=await p.evaluate("()=>RWDB.all('meals')")
        original_time=datetime.fromtimestamp((await p.evaluate("()=>Date.now()"))/1000, timezone.utc)
        await p.clock.set_fixed_time(original_time+timedelta(days=1))
        await p.locator("[data-premium=logSavedMeal]").click()
        await expect(p.get_by_role("status").filter(has_text="The journal day changed. Reopen Saved meals.")).to_be_visible()
        assert await p.evaluate("()=>RWDB.all('meals')")==before_days
        await p.clock.set_fixed_time(original_time)
        await p.reload()
        await p.wait_for_function("()=>{const d=document.querySelector('.fuel-more');if(d)d.open=true;return !!d}"); await p.locator("[data-premium=savedMeals]").click()
        await p.get_by_role("button",name="Review portion",exact=True).click(timeout=3500)
        portion=p.get_by_role("dialog",name="Review saved meal portion")
        await portion.get_by_label("Amount to log").select_option("0.5")
        await expect(portion.get_by_role("status")).to_contain_text("27 kcal")
        await expect(portion).to_contain_text(await p.evaluate("""()=>{const d=new Date();return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-')}"""))
        assert await p.evaluate("()=>RWDB.all('meals')")==before_days
        await portion.get_by_role("button",name="Cancel",exact=True).click()
        assert await p.evaluate("()=>RWDB.all('meals')")==before_days
        await p.wait_for_function("()=>{const d=document.querySelector('.fuel-more');if(d)d.open=true;return !!d}"); await p.locator("[data-premium=savedMeals]").click()
        await p.get_by_role("button",name="Review portion",exact=True).click()
        await portion.get_by_label("Amount to log").select_option("0.5")
        # Edit the preset after review; the stale copy cannot be logged.
        await p.evaluate("""async()=>{
          const state=await RWDB.get('kv','state');
          state.savedMeals[0].items[0].cal=80;
          await RWDB.put('kv','state',state);
        }""")
        await portion.get_by_role("button",name="Log this amount",exact=True).click()
        await expect(p.locator(".toast")).to_contain_text("The saved meal changed")
        assert await p.evaluate("()=>RWDB.all('meals')")==before_days
        await p.reload()
        await p.wait_for_function("()=>{const d=document.querySelector('.fuel-more');if(d)d.open=true;return !!d}"); await p.locator("[data-premium=savedMeals]").click()
        await p.get_by_role("button",name="Review portion",exact=True).click()
        await portion.get_by_label("Amount to log").select_option("0.5")
        await expect(portion.get_by_role("status")).to_contain_text("40 kcal")
        await portion.get_by_role("button",name="Log this amount",exact=True).click()
        await expect(p.locator(".toast")).to_contain_text("Lunch logged.")
        after_days=await p.evaluate("()=>RWDB.all('meals')")
        changed=[d for d,rows in after_days if dict(before_days).get(d)!=rows]
        assert len(after_days)==len(before_days) and len(changed)==1 and dict(after_days)[changed[0]][:-1]==dict(before_days)[changed[0]]
        assert dict(after_days)[changed[0]][-1]["cal"]==40
        # Renaming and removing affect only the reusable preset, never the diary.
        await p.wait_for_function("()=>{const d=document.querySelector('.fuel-more');if(d)d.open=true;return !!d}"); await p.locator("[data-premium=savedMeals]").click()
        await p.get_by_role("button",name="Rename",exact=True).click()
        rename=p.get_by_role("dialog",name="Rename saved meal")
        await expect(rename.get_by_role("button",name="Save name")).to_be_disabled()
        await rename.get_by_label("Meal name").fill("Lunch to go")
        original=await p.evaluate("async()=> (await RWDB.get('kv','state')).savedMeals[0]")
        assert original["name"]=="Lunch"
        # An unrelated preset and settings from another tab survive.
        await p.evaluate("""async()=>{
          const s=await RWDB.get('kv','state');
          s.savedMeals.push({id:'other-preset',name:'Snack elsewhere',items:[]});
          s.testMealSetting='peer edit';
          await RWDB.put('kv','state',s);
        }""")
        await rename.get_by_role("button",name="Save name").click()
        await expect(p.get_by_text("Lunch to go",exact=True)).to_be_visible()
        await expect(p.get_by_text("Snack elsewhere",exact=True)).to_be_visible()
        stored=await p.evaluate("()=>RWDB.get('kv','state')")
        assert stored["savedMeals"][0]=={**original,"name":"Lunch to go"} and stored["testMealSetting"]=="peer edit"
        target=p.locator(".li").filter(has=p.get_by_text("Lunch to go",exact=True))
        await target.get_by_role("button",name="Remove",exact=True).click()
        removal=p.get_by_role("dialog",name="Remove saved meal")
        await removal.get_by_role("button",name="Cancel",exact=True).click()
        assert (await p.evaluate("()=>RWDB.get('kv','state')"))["savedMeals"]==stored["savedMeals"]
        await target.get_by_role("button",name="Remove",exact=True).click()
        await p.evaluate("""async()=>{
          const s=await RWDB.get('kv','state');
          s.savedMeals[0].items[0].cal=81;
          await RWDB.put('kv','state',s);
        }""")
        await removal.get_by_role("button",name="Remove saved meal",exact=True).click()
        await expect(p.locator(".toast")).to_contain_text("The saved meal changed")
        assert (await p.evaluate("()=>RWDB.get('kv','state')"))["savedMeals"][0]["items"][0]["cal"]==81
        await p.reload()
        await p.wait_for_function("()=>{const d=document.querySelector('.fuel-more');if(d)d.open=true;return !!d}"); await p.locator("[data-premium=savedMeals]").click()
        await target.get_by_role("button",name="Remove",exact=True).click()
        await removal.get_by_role("button",name="Remove saved meal",exact=True).evaluate("b=>{b.click();b.click();}")
        await expect(p.locator(".toast")).to_contain_text("Saved meal removed.")
        assert (await p.evaluate("()=>RWDB.get('kv','state')"))["savedMeals"]==[stored["savedMeals"][1]]
        assert await p.evaluate("()=>RWDB.all('meals')")==after_days
        print("PASS barcode nutrition scaling and reusable meals without duplicate taps or stale dates")
        assert not errors, errors
        await browser.close()


asyncio.run(main())
