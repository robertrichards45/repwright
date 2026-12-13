"""Weekly load recommendations must use current, stored equipment limits."""

import asyncio
import os

from playwright.async_api import async_playwright, expect

BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")


async def set_cap(page, weight):
    await page.evaluate("""async weight => {
        const gym = {id:'home', label:'Home', equipment:['bb','bn','rk'],
            loadLimits:[{exerciseId:'barbell-bench-press', basis:'', weight, unit:'kg'}]};
        await RWDB.put('kv','gymProfiles',[gym]);
    }""", weight)


async def verify(browser):
    context = await browser.new_context(service_workers="block", viewport={"width": 390, "height": 844})
    await context.route("**/*", lambda route: route.continue_() if route.request.url.startswith(BASE + "/") else route.abort())
    page = await context.new_page()
    page.set_default_timeout(6000)
    await page.goto(BASE + "/#review")
    await page.wait_for_function("()=>!!window.__rw?.state.S")
    await page.evaluate("""async () => {
        const now = Date.now(), id = 'bench-plan', exId = 'barbell-bench-press';
        const item = {exId, ex:'Barbell bench press', kind:'main', sets:3, reps:'6-8', rest:90};
        const blocks = [{name:'Base', weeks:[1,2,3,4], days:[{name:'Bench', dow:1, items:[item]}]}];
        const state = window.__rw.state.S;
        await RWDB.put('programs',id,{id,name:'Bench plan',weeksTotal:4,blocks,original:blocks});
        await RWDB.put('kv','state',{...state, activeProgramId:id, startDate:new Date().toISOString().slice(0,10),
            settings:{...state.settings,units:'lb'}, profile:{...state.profile,equipment:['bb','bn','rk']}});
        for (const days of [2,5]) {
            const session='bench-'+days, start=now-days*864e5;
            const sets=Array.from({length:3},(_,i)=>({id:session+'-'+i,t:'n',w:'135',u:'lb',r:'8',rpe:'7',done:true}));
            await RWDB.put('sessions',session,{id:session,name:'Bench',start,end:start+3600000,programId:id,gymProfileId:'home',
                exercises:[{uid:session+'-bench',exId,name:item.ex,kind:'strength',sets}],setCount:3,volumeLb:3240,prs:[]});
        }
    }""")
    review = page.get_by_role("heading", name="Weekly Coach Review").locator("..")
    proposal = review.get_by_role("button", name="Review increase")
    await set_cap(page, 62)
    await page.reload()
    await expect(review).to_contain_text("No new load changes suggested")
    await expect(proposal).to_have_count(0)

    await set_cap(page, 64)
    await page.reload()
    await expect(review).to_contain_text("135 → 140 lb")
    await proposal.click()
    field = page.get_by_label("New load (lb)")
    await expect(field).to_have_value("140")
    assert 140 < float(await field.get_attribute("max")) < 142
    await set_cap(page, 62)
    await page.get_by_role("button", name="Confirm load", exact=True).click()
    await expect(page.get_by_text("The weekly recommendation changed.", exact=False)).to_be_visible()
    assert not await page.evaluate("async()=> (await RWDB.get('kv','state')).guidedLoads?.['bench-plan']")

    await set_cap(page, 64)
    await page.reload()
    await proposal.click()
    await page.get_by_role("button", name="Confirm load", exact=True).click()
    await expect(review).to_contain_text("Saved 140 lb for future workouts")
    await review.get_by_role("button", name="Undo", exact=True).click()
    await expect(proposal).to_be_visible()
    await page.evaluate("""async()=>{
        const state=await RWDB.get('kv','state');
        await RWDB.put('kv','state',{...state,profile:{...state.profile,avoid:'Barbell bench press'}});
    }""")
    await page.reload()
    await expect(review).to_contain_text("No new load changes suggested")
    await expect(proposal).to_have_count(0)
    await page.evaluate("""async()=>{
        const state=await RWDB.get('kv','state');
        await RWDB.put('kv','state',{...state,profile:{...state.profile,avoid:'',equipment:['db','bn']}});
    }""")
    await page.reload()
    await expect(review).to_contain_text("No new load changes suggested")
    await expect(proposal).to_have_count(0)
    assert await page.evaluate("async()=> (await RWDB.all('sessions')).length") == 2
    await context.close()


async def main():
    async with async_playwright() as playwright:
        browser = await playwright.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        await verify(browser)
        await browser.close()
    print("PASS weekly progression checks current equipment limits on review and commit")


asyncio.run(main())
