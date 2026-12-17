"""Generated phase activities are saved only for known gear, without AI."""
import asyncio
import os
from playwright.async_api import async_playwright, expect

BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")

async def scenario(browser, bike):
    ctx = await browser.new_context(viewport={"width":390,"height":844}, service_workers="block")
    charged = []
    async def intercept(route):
        request = route.request
        if "/api/ai" in request.url:
            charged.append(request.url)
            return await route.abort()
        if not request.url.startswith(BASE + "/"):
            return await route.abort()
        await route.continue_()
    await ctx.route("**/*", intercept)
    page = await ctx.new_page()
    await page.goto(BASE + "/#build")
    await page.wait_for_function("()=>!!window.__rw?.state.S")
    await page.evaluate("""async bike=>{
      const S=window.__rw.state.S;
      Object.assign(S.profile,{age:35,goals:['muscle'],experience:'intermediate',
        daysPerWeek:3,sessionMin:60,equipment:['bb','rk','bn','db',...(bike?['bk']:[])],
        limits:[],avoid:'',activities:[],onlyActivities:false,noBodyweight:false,noWeights:false});
      Object.assign(S.settings,{aiConsent:false,liveVoiceConsent:false});
      await RWDB.put('kv','state',S);
    }""", bike)
    await page.reload()
    await page.get_by_role("button",name="Build my program",exact=True).click()
    await expect(page.get_by_role("heading",name="Review your plan")).to_be_visible()
    await page.locator("#rwPlanName").fill("Generated phases fixture")
    await page.get_by_role("button",name="Save for later",exact=True).click()
    await expect(page.locator(".toast")).to_contain_text("Plan saved for later")
    await page.reload()
    await page.wait_for_function("()=>!!window.__rw?.state.S")
    data=await page.evaluate("""async()=>{
      const entry=(await RWDB.all('programs')).find(([,p])=>p?.name==='Generated phases fixture');
      const p=entry && await RWDB.get('programs',entry[0]);
      if(!p)return null;
      return {same:JSON.stringify(p.original)===JSON.stringify(p.blocks),
        days:p.blocks.flatMap(b=>b.days.map(d=>({targets:d.phaseTargets, hasPhase:Object.hasOwn(d,"phaseActivities"), phases:d.phaseActivities})))};
    }""")
    assert data and data["same"] and data["days"]
    for day in data["days"]:
        assert day["targets"]["warmup"]>0 and day["targets"]["cooldown"]>0
        if bike:
            assert day["hasPhase"] and day["phases"]=={"version":1,"warmup":"spin-bike-steady","cooldown":"spin-bike-steady"}
        else:
            assert not day["hasPhase"],day
    assert not charged
    await ctx.close()

async def main():
    async with async_playwright() as pw:
        browser=await pw.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        for bike in (True,False):
            await scenario(browser,bike)
        await browser.close()
    print("PASS named phases persist for saved eligible equipment only")

if __name__=="__main__":
    asyncio.run(main())
