"""Adaptive nutrition uses explicitly reviewed local evidence and confirmed, verified target changes."""
import asyncio
import os
from playwright.async_api import async_playwright, expect

BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
SEED = """async()=>{const state=await RWDB.get('kv','state')||window.__rw.state.S;const today=new Date();
  const day=n=>{const d=new Date(today);d.setDate(d.getDate()-n);return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');};
  const body=[];for(let n=1;n<=21;n++){
    const date=day(n);
    await RWDB.put('meals',date,[{id:'meal-'+n,name:'Fixture',cal:2400,protein:160,src:'Manual'}]);
    if(n%2===0)body.push({date,weight:190,measurementMeta:{weight:{method:'scale'}}});
  }
  await RWDB.put('kv','state',{...state,settings:{...state.settings,nutritionOn:true,bodyOn:true,coachAutoApply:true},
    profile:{...state.profile,age:35,heightIn:70,goals:['general'],foodPreferences:{calories:2000,protein:150,diet:'any'}},
    body,nutritionTargets:{cal:2000,protein:150,carbs:200},adaptiveNutritionReview:null,adaptiveNutritionLastChange:null});
  return day(3);
}"""

async def review(page):
    await page.goto(BASE + "/#fuel")
    section=page.get_by_role("region",name="Training and nutrition review")
    await expect(section).to_be_visible()
    await section.get_by_text("Review my records",exact=True).click()
    await section.locator("#nrWindow").select_option("21")
    await section.locator("#nrEligible").check()
    await section.locator("#nrAll").click()
    await section.locator("#nrRun").click()
    adaptive=page.get_by_role("region",name="Adaptive calorie review")
    await expect(adaptive).to_contain_text("2,400 kcal")
    return adaptive

async def ask(page, text):
    count=await page.locator("#chat .msg.a").count()
    await page.get_by_role("textbox",name="Message").fill(text)
    await page.get_by_role("button",name="Send",exact=True).click()
    await page.wait_for_function("count=>document.querySelectorAll('#chat .msg.a').length>count",arg=count)
    return page.locator("#chat .msg.a").last

async def main():
    async with async_playwright() as p:
        engine=os.environ.get("REPWRIGHT_TEST_ENGINE","chromium")
        browser=await getattr(p,engine).launch(**({"executable_path":os.environ.get("REPWRIGHT_CHROMIUM")} if engine=="chromium" else {}))
        context=await browser.new_context(viewport={"width":390,"height":844},service_workers="block")
        calls=[]
        async def route(handler):
            url=handler.request.url
            if not url.startswith(BASE+"/"):return await handler.abort()
            if url==BASE+"/api/health":return await handler.fulfill(json={"ok":True,"ai":False,"passcode":False})
            if "/api/ai" in url:calls.append(url);return await handler.abort()
            return await handler.continue_()
        await context.route("**/*",route)
        page=await context.new_page();errors=[]
        page.on("pageerror",lambda error:errors.append(str(error)))
        await page.goto(BASE+"/#fuel")
        await page.wait_for_function("()=>!!window.__rw?.state.S&&!!window.RWAdaptive")
        day=await page.evaluate(SEED)
        await page.reload()
        read=lambda:page.evaluate("()=>RWDB.get('kv','state')")
        diary=lambda:page.evaluate("()=>RWDB.all('meals')")
        original_diary=await diary()
        adaptive=await review(page)
        await expect(adaptive).to_contain_text("2,200 kcal")
        assert (await read())["profile"]["foodPreferences"]["calories"]==2000
        assert not (await read()).get("adaptiveNutritionReview")
        await adaptive.get_by_role("button",name="Save review for Coach").click()
        await expect(adaptive.locator("[data-adaptive-status]")).to_contain_text("Saved this reviewed evidence")
        assert (await read())["adaptiveNutritionReview"]["dates"] and (await read())["profile"]["foodPreferences"]["calories"]==2000
        await page.goto(BASE+"/#coach")
        await expect(await ask(page,"What's my TDEE?")).to_contain_text("2,400 kcal")
        await ask(page,"Should I change my calories?")
        confirm=page.locator("[data-act=coachChangeConfirm]").last
        await expect(confirm).to_be_visible()
        assert (await read())["profile"]["foodPreferences"]["calories"]==2000
        # A record changed after the review card was shown. The atomic confirmation must refuse.
        original=await page.evaluate("date=>RWDB.get('meals',date)",day)
        await page.evaluate("([date,rows])=>RWDB.put('meals',date,rows.map(row=>({...row,cal:2500})))",[day,original])
        await confirm.click()
        await expect(page.locator("#chat")).to_contain_text("review changed")
        assert (await read())["profile"]["foodPreferences"]["calories"]==2000
        await page.evaluate("([date,rows])=>RWDB.put('meals',date,rows)",[day,original])
        await ask(page,"Should I change my calories?")
        await page.locator("[data-act=coachChangeConfirm]").last.click()
        await page.wait_for_function("async()=> (await RWDB.get('kv','state')).profile.foodPreferences.calories===2200")
        stored=await read()
        assert stored["nutritionTargets"]["cal"]==2200 and stored["nutritionTargets"]["carbs"]==200
        assert stored["profile"]["foodPreferences"]["protein"]==150
        await page.locator("[data-act=coachChangeUndo]").last.click()
        await page.wait_for_function("async()=> (await RWDB.get('kv','state')).profile.foodPreferences.calories===2000")
        assert (await read())["nutritionTargets"]["cal"]==2000
        # Direct Nutrition UI uses the same guarded write; cancelling the review has no effect.
        adaptive=await review(page)
        await adaptive.get_by_role("button",name="Review calorie target").click()
        dialog=page.get_by_role("dialog",name="Review calorie target")
        await expect(dialog).to_be_visible()
        assert (await read())["profile"]["foodPreferences"]["calories"]==2000
        await dialog.get_by_role("button",name="Cancel",exact=True).click()
        assert (await read())["profile"]["foodPreferences"]["calories"]==2000
        await adaptive.get_by_role("button",name="Review calorie target").click()
        await dialog.get_by_role("button",name="Save calorie target").click()
        await page.wait_for_function("async()=> (await RWDB.get('kv','state')).profile.foodPreferences.calories===2200")
        # No repeat change from the same evidence immediately after a confirmed change.
        await page.reload()
        adaptive=await review(page)
        await expect(adaptive).to_contain_text("recently reviewed a calorie change")
        await expect(adaptive.get_by_role("button",name="Review calorie target")).to_have_count(0)
        assert await diary()==original_diary
        assert not calls and not errors,(calls,errors)
        await browser.close()
    print("PASS adaptive calories: reviewed evidence, no paid calls, confirmation, stale write protection, shared targets, Undo and repeat-change hold")

asyncio.run(main())
