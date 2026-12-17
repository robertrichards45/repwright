"""Revalidate accepted Coach loads at the transaction that starts a workout."""
import asyncio
import os
from datetime import datetime, timezone

from playwright.async_api import async_playwright, expect

BASE=os.environ.get("REPWRIGHT_TEST_URL","http://127.0.0.1:3187").rstrip("/")

CAP="""async (weight) => {
  const ids=['barbell-bench-press','incline-barbell-bench-press'];
  await RWDB.put('kv','gymProfiles',[{id:'garage',label:'Garage',equipment:['bb','bn','rk'],
    loadLimits:ids.map(exerciseId=>({exerciseId,basis:'',weight,unit:'kg'}))}]);
}"""
SEED="""async (readinessCheckIn) => {
 const state=window.__rw.state.S, id='load-review-study';
 const bench={exId:'barbell-bench-press',ex:'Barbell bench press',kind:'main',sets:3,reps:'6-8',rest:90};
 const incline={...bench,exId:'incline-barbell-bench-press',ex:'Incline barbell bench press',load:'140 lb',studioLoad:true};
 incline.setTargets={version:1,base:{exId:incline.exId,reps:incline.reps,load:incline.load},
   rows:Array.from({length:3},()=>({t:'n',r:'',w:'140',u:'lb'}))};
 const blocks=[{name:'Build',weeks:[1,2,3,4],days:[{name:'Bench workout',dow:1,items:[bench,incline]}]}];
 await RWDB.put('programs',id,{id,name:'Load review',weeksTotal:4,blocks,original:blocks});
 await RWDB.put('kv','state',{...state,activeProgramId:id,startDate:'2026-12-07',
   settings:{...state.settings,units:'lb',readinessCheckIn,guideAutoStart:false},
   guidedLoads:{[id]:{[bench.exId]:{weight:140,unit:'lb'}}}});
}"""

async def run(browser,mode):
    context=await browser.new_context(service_workers="block",viewport={"width":390,"height":844},timezone_id="America/New_York")
    async def route(handler):
        if handler.request.url==BASE+"/api/health":
            return await handler.fulfill(json={"ok":True,"ai":False,"passcode":False})
        if not handler.request.url.startswith(BASE+"/") or handler.request.method!="GET" or "/api/" in handler.request.url:
            return await handler.abort()
        await handler.continue_()
    await context.route("**/*",route)
    page=await context.new_page()
    await page.clock.set_fixed_time(datetime(2026,12,7,15,tzinfo=timezone.utc))
    await page.goto(BASE+"/#today")
    await page.wait_for_function("()=>!!window.__rw?.state.S")
    await page.evaluate(SEED,mode=="manual")
    await page.evaluate(CAP,64)
    await page.reload()
    read_plan=lambda:page.evaluate("()=>RWDB.get('programs','load-review-study')")
    plan=await read_plan()
    read_workout=lambda:page.evaluate("()=>RWDB.get('kv','active')")
    if mode=="coach":
        await page.evaluate(CAP,62)
        await page.goto(BASE+"/#coach")
        await page.locator("#coachIn").fill("Start today's workout")
        await page.locator("#coachIn").press("Enter")
    else:
        if mode=="race":
            await page.evaluate("""()=>{
              const write=RWDB.compareAndPutActive;
              RWDB.compareAndPutActive=async (...args)=>{
                const gyms=await RWDB.get('kv','gymProfiles');
                await RWDB.put('kv','gymProfiles',gyms.map(row=>({...row,loadLimits:row.loadLimits.map(cap=>({...cap,weight:62}))})));
                RWDB.compareAndPutActive=write;
                return write(...args);
              };
            }""")
        await page.get_by_role("button",name="Start workout: Bench workout",exact=True).click()
        if mode=="manual":
            await expect(page.locator("#rcSkip")).to_be_visible()
            await page.evaluate(CAP,62)
            await page.locator("#rcSkip").click()
    if mode=="race":
        await expect(page.get_by_text("Your workout or saved equipment changed.",exact=False)).to_be_visible()
        assert not await read_workout()
    else:
        await page.wait_for_url("**/#train")
        workout=await read_workout()
        if mode=="fits":
            assert all(row["w"]=="140" for exercise in workout["exercises"] for row in exercise["sets"]),workout["exercises"]
        else:
            assert all(row["w"]=="" for exercise in workout["exercises"] for row in exercise["sets"]),workout["exercises"]
            assert workout["exercises"][1]["target"]["load"]==""
            await expect(page.get_by_text("Some scheduled weights were left blank.",exact=False)).to_be_visible()
    assert await read_plan()==plan
    assert await page.evaluate("()=>RWDB.all('sessions')")==[]
    await context.close()

async def main():
    async with async_playwright() as p:
        browser=await getattr(p,os.environ.get("REPWRIGHT_STUDIO_BROWSER","chromium")).launch()
        for mode in ["manual","coach","fits","race"]:
            await run(browser,mode)
        await browser.close()
    print("PASS Workout start rechecks saved Coach loads, readiness-time limits and atomic equipment changes")

asyncio.run(main())
