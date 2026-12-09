"""Exact-unit and equipment scoping when Coach reviews a workout cap (no provider)."""
import asyncio
import os
from playwright.async_api import async_playwright, expect

BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")


async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        context = await browser.new_context(viewport={"width":390,"height":844},is_mobile=True,has_touch=True)
        remote=[]; errors=[]
        async def guard(route):
            if not route.request.url.startswith(BASE+"/") or route.request.method=="POST":
                remote.append(route.request.url)
                return await route.abort()
            return await route.continue_()
        await context.route("**/*",guard)
        page=await context.new_page()
        page.set_default_timeout(9000)
        page.on("pageerror",lambda error:errors.append(str(error)))
        await page.goto(BASE+"/#coach")
        await page.locator("#coachIn").wait_for()
        async def seed(equipment, w="100", u="kg", planned=""):
            await page.evaluate("""async ([equipment,w,u,planned])=>{
              const n=Date.now(), row={id:'completed',t:'n',done:true,r:'6',w:'80',u:'kg',at:n-80000,feedback:{effort:'right',note:'Keep this'}};
              const sets=[row,{id:'remaining',t:'n',done:false,r:'',w,...(u?{u}:{})}];
              await RWDB.put('kv','active',{id:'cap-fixture',name:'Cap check',start:n-120000,exercises:[
                {uid:'legs',exId:'leg-press-standard-stance',kind:'strength',name:'Leg press — standard stance',target:{reps:'6',sets:2,rest:120,load:planned},sets}
              ],swaps:[],equipmentToday:{version:1,available:equipment}});
              await RWDB.put('kv','gymProfiles',[]);
            }""",[equipment,w,u,planned])
            await page.reload()
            await page.locator("#coachIn").wait_for()
        async def say(words):
            await page.locator("#coachIn").fill(words)
            await page.locator("#coachForm button.pri").click()
        active=lambda:page.evaluate("()=>RWDB.get('kv','active')")
        reply=page.locator("#chat .msg.a").last

        await seed(["lp"])
        untouched=await active()
        await say("My leg press only goes up to 225 pounds")
        await expect(reply).to_contain_text("220.46 lb, which fits under 225 lb")
        assert await active()==untouched

        await say("My leg press only goes up to 200 pounds")
        await expect(reply).to_contain_text("220.46 lb")
        confirm=page.get_by_role("button",name="Make this change",exact=True).last
        await expect(confirm).to_be_visible()
        assert await active()==untouched
        # A cross-tab workout-note change must beat an earlier genuine preview.
        await page.evaluate("""async()=>{const w=await RWDB.get('kv','active');
          await RWDB.put('kv','active',{...w,workoutNote:'Changed in another window'});
        }""")
        await confirm.click()
        changed=await active()
        assert changed["workoutNote"]=="Changed in another window"
        assert changed["exercises"]==untouched["exercises"]
        await expect(page.locator("#chat")).to_contain_text("Nothing was saved")

        await seed(["lp"])
        unchanged=await active()
        await say("My leg press only goes up to 200 pounds")
        await expect(confirm).to_be_visible()
        await confirm.click()
        await expect(reply).to_contain_text("Today’s Leg press")
        saved=await active()
        entries=[z for e in saved["exercises"] for z in e["sets"]]
        assert entries[0]==unchanged["exercises"][0]["sets"][0]
        assert len(saved["exercises"])<=2 and all(float(z["w"])<=200 and z["u"]=="lb" for z in entries if not z["done"])
        await page.locator("#chat [data-act=coachChangeUndo]").last.click()
        await expect(reply).to_contain_text("Undone")
        assert await active()==unchanged

        await seed(["db","bn"])
        before=await active()
        await say("My leg press only goes up to 200 pounds")
        await expect(reply).to_contain_text("I can’t verify Leg press")
        await expect(reply).not_to_contain_text("Single-leg leg press")
        assert await active()==before

        await seed(["lp"],w="180",u=None)
        await say("My leg press only goes up to 80 kg")
        await expect(reply).to_contain_text("couldn’t verify a comparable weight with explicit units")
        await seed(["lp"],w="",u=None,planned="220 lb")
        await say("My leg press only goes up to 100 kg")
        await expect(reply).to_contain_text("99.79 kg, which fits under 100 kg")
        assert not remote,remote
        assert not errors,errors
        await browser.close()
    print("PASS Chromium: exact cap units, equipment restriction, stale preview, confirmed write, undo, no paid calls")


asyncio.run(main())
