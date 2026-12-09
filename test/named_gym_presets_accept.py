"""Device-local named gym presets persist without implicitly changing a workout."""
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
        await page.goto(BASE+"/#today")
        await page.evaluate("()=>navigator.serviceWorker.ready")
        await ctx.set_offline(True)
        await page.reload()
        await page.get_by_role("button",name="Start blank workout",exact=True).click()
        d=page.locator("#sheet")
        async def open_presets():
            await page.get_by_role("button",name="Adjust today").click()
            await d.get_by_role("button",name="Choose today's equipment").click()
            await d.get_by_text("Saved gym presets",exact=True).click()
        await open_presets()
        await d.locator('[data-confirmed-equip="db"]').check()
        await d.get_by_label("Gym name").fill("Work gym")
        await d.get_by_role("button",name="Save new gym preset").click()
        status=d.locator("#namedGymStatus")
        await expect(status).to_contain_text("Gym preset saved on this device.")
        assert not (await page.evaluate("()=>RWDB.get('kv','active')")).get("equipmentToday")
        await page.evaluate("()=>{window.realGymStore=RWDB.compareAndPutGymProfiles;RWDB.compareAndPutGymProfiles=async()=>false;}")
        await d.get_by_label("Gym name").fill("A stale edit")
        await d.get_by_role("button",name="Update selected gym").click()
        await expect(status).to_contain_text("changed in another tab")
        assert (await page.evaluate("()=>RWDB.get('kv','gymProfiles')"))[0]["label"]=="Work gym"
        await page.evaluate("()=>RWDB.compareAndPutGymProfiles=window.realGymStore")
        await d.get_by_role("button",name="Cancel",exact=True).click()
        await page.reload()
        await open_presets()
        await d.get_by_label("Gym preset").select_option(label="Work gym")
        assert not await d.locator('[data-confirmed-equip="db"]').is_checked()
        await d.get_by_role("button",name="Load saved gear").click()
        await expect(d.locator('[data-confirmed-equip="db"]')).to_be_checked()
        assert not (await page.evaluate("()=>RWDB.get('kv','active')")).get("equipmentToday")
        await d.get_by_role("button",name="Cancel",exact=True).click()
        original=await page.evaluate("()=>Promise.all([RWDB.get('kv','active'),RWDB.get('kv','state'),RWDB.all('programs'),RWDB.get('kv','gymProfiles')])")
        await page.goto(BASE+"/#build")
        await page.get_by_label("What do you want to accomplish?").fill("Keep my draft goal")
        await page.get_by_text("Use a saved gym preset",exact=True).click()
        picker=page.get_by_label("Gym preset for this draft")
        await picker.select_option(label="Work gym")
        await page.evaluate("""async()=>{
          const current=await RWDB.get('kv','gymProfiles');
          await RWDB.put('kv','gymProfiles',[{...current[0],equipment:['bb']}]);
        }""")
        gear_before=await page.locator("[data-rw-gear]:checked").evaluate_all("nodes=>nodes.map(node=>node.value)")
        await page.get_by_role("button",name="Use this gym’s equipment").click()
        await expect(page.locator("#rwBuildGymStatus")).to_contain_text("Your draft is unchanged")
        assert await page.locator("[data-rw-gear]:checked").evaluate_all("nodes=>nodes.map(node=>node.value)")==gear_before
        await page.evaluate("(presets)=>RWDB.put('kv','gymProfiles',presets)",original[3])
        await page.get_by_text("Use a saved gym preset",exact=True).click()
        await expect(picker).to_be_hidden()
        await page.get_by_text("Use a saved gym preset",exact=True).click()
        await expect(page.locator("#rwBuildGymStatus")).to_contain_text("Choose a gym, then apply its gear")
        await picker.select_option(label="Work gym")
        await page.get_by_role("button",name="Use this gym’s equipment").click()
        await expect(page.locator("#rwBuildGymStatus")).to_contain_text("Gear from Work gym copied to this draft only")
        assert await page.locator("[data-rw-gear]:checked").evaluate_all("nodes=>nodes.map(node=>node.value)")==["db"]
        await expect(page.get_by_label("What do you want to accomplish?")).to_have_value("Keep my draft goal")
        assert await page.evaluate("()=>Promise.all([RWDB.get('kv','active'),RWDB.get('kv','state'),RWDB.all('programs')])")==original[:3]
        await page.goto(BASE+"/#train")
        await page.get_by_role("button",name="Add exercise",exact=True).click()
        await page.locator("#pickSafe").uncheck()
        await page.locator("#pickQ").fill("Dumbbell curl")
        await page.locator('#pickList [data-pick="dumbbell-curl"]').first.click()
        await page.get_by_role("button",name="Set equipment limit",exact=True).click()
        await d.get_by_text("Reuse a named gym limit",exact=True).click()
        gym=d.get_by_label("Saved gym for this exercise")
        await gym.select_option(label="Work gym")
        await d.locator('input[name="limit"]').fill("35")
        await d.get_by_role("button",name="Save limit for selected gym",exact=True).click()
        await expect(d.locator("#equipmentLimitGymStatus")).to_contain_text("Saved for Work gym.")
        assert not (await page.evaluate("()=>RWDB.get('kv','active')"))["exercises"][0].get("workoutLoadLimit")
        row=(await page.evaluate("()=>RWDB.get('kv','gymProfiles')"))[0]
        assert row["equipment"]==["db"] and row["loadLimits"][0]["weight"]==35
        assert row["loadLimits"][0]["exerciseId"]=="dumbbell-curl" and row["loadLimits"][0]["unit"]=="lb"
        await d.get_by_role("button",name="Cancel",exact=True).click()
        await page.reload()
        await page.get_by_role("button",name="Set equipment limit",exact=True).click()
        await d.get_by_text("Reuse a named gym limit",exact=True).click()
        await gym.select_option(label="Work gym")
        await d.get_by_role("button",name="Load saved gym limit",exact=True).click()
        await expect(d.locator('input[name="limit"]')).to_have_value("35")
        assert not (await page.evaluate("()=>RWDB.get('kv','active')"))["exercises"][0].get("workoutLoadLimit")
        await d.get_by_role("button",name="Save equipment limit",exact=True).click()
        await expect(page.get_by_text("Equipment limit today: 35 lb.",exact=True)).to_be_visible()
        assert (await page.evaluate("()=>RWDB.get('kv','active')"))["exercises"][0]["workoutLoadLimit"]=={"weight":35,"unit":"lb"}
        await page.get_by_role("button",name="Edit equipment limit",exact=True).click()
        await d.get_by_text("Reuse a named gym limit",exact=True).click()
        await gym.select_option(label="Work gym")
        await d.get_by_role("button",name="Remove saved limit",exact=True).click()
        assert (await page.evaluate("()=>RWDB.get('kv','gymProfiles')"))[0]["loadLimits"][0]["weight"]==35
        await d.get_by_role("button",name="Confirm remove saved limit",exact=True).click()
        await expect(d.locator("#equipmentLimitGymStatus")).to_contain_text("Removed the saved limit from Work gym.")
        row= (await page.evaluate("()=>RWDB.get('kv','gymProfiles')"))[0]
        assert row["equipment"]==["db"] and "loadLimits" not in row
        await d.get_by_role("button",name="Cancel",exact=True).click()
        await expect(page.get_by_text("Equipment limit today: 35 lb.",exact=True)).to_be_visible()
        await open_presets()
        await d.get_by_label("Gym preset").select_option(label="Work gym")
        await d.get_by_role("button",name="Load saved gear").click()
        await d.get_by_role("button",name="Remove selected preset").click()
        await expect(status).to_contain_text("Confirm removal")
        assert len(await page.evaluate("()=>RWDB.get('kv','gymProfiles')"))==1
        await d.get_by_role("button",name="Confirm remove preset").click()
        await expect(status).to_contain_text("Gym preset removed")
        assert await page.evaluate("()=>RWDB.get('kv','gymProfiles')")==[]
        await expect(d.locator('[data-confirmed-equip="db"]')).to_be_checked()
        await page.evaluate("""async()=>{
          const check=(condition,description)=>{if(!condition)throw Error(description);};
          const raw=await RWDB.get("kv","active"), history=await RWDB.all("sessions");
          const expected=JSON.stringify(raw), next={...raw,fixtureGymReview:true};
          const reviewed=[{id:"home",label:"Home",equipment:["db"],loadLimits:[{exerciseId:"dumbbell-curl",basis:"",weight:35,unit:"lb"}]}];
          const revised=[{...reviewed[0],loadLimits:[{...reviewed[0].loadLimits[0],weight:25}]}];
          await RWDB.put("kv","gymProfiles",reviewed);
          const snapshot=JSON.stringify(reviewed);
          const gymWrite=RWDB.put("kv","gymProfiles",revised);
          const staleWrite=RWDB.compareAndPutActive(expected,next,{expectedGymProfiles:snapshot});
          await gymWrite;
          check(await staleWrite===false,"a gym preset already changed in the transaction queue must reject the old review");
          check(await RWDB.compareAndPutActive(expected,next,{expectedGymProfiles:null})===false,"invalid gym guard must fail closed");
          check(JSON.stringify(await RWDB.get("kv","active"))===expected,"failed reviews cannot change the workout");
          const newSnapshot=JSON.stringify(revised);
          check(await RWDB.compareAndPutActive(expected,next,{expectedGymProfiles:newSnapshot,restDeadline:Date.now()-1})===false,
            "matching gym cannot bypass an expired rest deadline");
          check(await RWDB.compareAndPutActive(expected,next,{expectedGymProfiles:newSnapshot}),"exact active and gym snapshots should save");
          check(JSON.stringify(await RWDB.get("kv","active"))===JSON.stringify(next),"matching guarded write is durable");
          check(await RWDB.compareAndPutActive(expected,raw,{expectedGymProfiles:newSnapshot})===false,"matching gym cannot bypass stale active");
          check(JSON.stringify(await RWDB.get("kv","gymProfiles"))===newSnapshot,"guard never modifies saved gym profiles");
          const nextKey=JSON.stringify(next);
          const channel=new BroadcastChannel("beyondrep-data"), announcements=[];
          channel.onmessage=event=>announcements.push(event.data.store);
          try {
            const capSave=RWDB.compareAndPutActiveAndGyms;
            check(await capSave(expected,raw,newSnapshot,reviewed)===false,"dual write rejects a changed workout");
            check(await capSave(nextKey,raw,snapshot,reviewed)===false,"dual write rejects a changed gym preset");
            let rejected=false;
            try{await capSave(nextKey,raw,newSnapshot,[{uncloneable:()=>{}}]);}
            catch(error){rejected=error.name==="DataCloneError";}
            check(rejected,"a synchronous second-put failure rejects with the original error");
            check(JSON.stringify(await RWDB.get("kv","active"))===nextKey,"aborted second put rolls back the queued active write");
            check(JSON.stringify(await RWDB.get("kv","gymProfiles"))===newSnapshot,"failed dual review leaves preset unchanged");
            await new Promise(resolve=>setTimeout(resolve,40));
            check(!announcements.length,"mismatch or aborted dual transaction must not broadcast");
            check(await capSave(nextKey,raw,newSnapshot,reviewed),"matching snapshots commit both records");
            await new Promise(resolve=>setTimeout(resolve,40));
            check(JSON.stringify(announcements)===JSON.stringify(["kv"]),"committed dual write broadcasts one kv change");
            check(JSON.stringify(await RWDB.get("kv","active"))===expected,"dual write saves exact active draft");
            check(JSON.stringify(await RWDB.get("kv","gymProfiles"))===snapshot,"dual write saves exact gym draft");
            check(await capSave(expected,next,snapshot,null),"restore exact absence, not a null-valued record");
            check((await RWDB.get("kv","gymProfiles"))===undefined,"null replacement really deletes the gym key");
            check(await capSave(nextKey,raw,"null",revised),"absent gym key matches canonical null guard");
            check(JSON.stringify(await RWDB.get("kv","gymProfiles"))===newSnapshot,"canonical absence updates the intended preset");
          }finally{channel.close();}
          check(JSON.stringify(await RWDB.all("sessions"))===JSON.stringify(history),"guard never modifies History");
        }""")
        assert not errors,errors
        await b.close()
    print("PASS Chromium: offline named gym save, reload, unsaved gear load in Train and Builder, stale preset protection, explicit removal, atomic gym-guarded workout saves, and dual-transaction rollback and readback")

if __name__=="__main__":
    asyncio.run(main())
