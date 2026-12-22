"""Chromium: strength-milestone event forecasts a goal from the athlete's own estimated 1RM trend."""
import asyncio, datetime, os
from playwright.async_api import async_playwright, expect
BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx = await b.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
        await ctx.route("**/*", lambda r: r.continue_() if r.request.url.startswith(BASE + "/") and "/api/" not in r.request.url else r.abort())
        pg = await ctx.new_page(); pg.set_default_timeout(10000); errors = []; pg.on("pageerror", lambda e: errors.append(str(e)))
        await pg.goto(BASE + "/#event"); await pg.wait_for_function("()=>!!window.__rw?.state.S")
        await pg.evaluate("""async()=>{const d=864e5,n=Date.now();
          for(let i=0;i<6;i++){const t=n-(6-i)*7*d+3600e3, w=225+i*5;
            await RWDB.put('sessions','sq'+i,{id:'sq'+i,name:'Lower',start:t,end:t+2400e3,setCount:3,volumeLb:w*15,source:'repwright',
              exercises:[{exId:'back-squat',name:'Back squat',kind:'strength',sets:[0,1,2].map(()=>({t:'n',w:String(w),u:'lb',r:'5',done:true}))}]});}}""")
        await pg.evaluate("async()=>{const s=window.__rw.state.S;await RWDB.put('kv','state',{...s,profile:{...s.profile,goals:['strength'],experience:'intermediate'}});}")
        await pg.reload()
        await expect(pg.locator("#evLiftRow")).to_be_hidden()
        ideas = pg.locator("[aria-label='Event ideas']")
        await expect(ideas).to_contain_text("Strength milestone")
        await ideas.locator("[data-ev-idea='strength-milestone']").click()
        assert await pg.input_value("#evType") == "strength-milestone" and await pg.input_value("#evLift") == "back-squat"
        assert float(await pg.input_value("#evTarget")) == 310.0, await pg.input_value("#evTarget")
        assert (await pg.evaluate("async()=>(await RWDB.get('kv','state')).eventGoal")) is None  # nothing saved yet
        await pg.select_option("#evType", "5k")
        await expect(pg.locator("#evLiftRow")).to_be_hidden()
        await pg.select_option("#evType", "strength-milestone")
        await expect(pg.locator("#evLiftRow")).to_be_visible()
        await pg.fill("#evDate", (datetime.date.today() + datetime.timedelta(weeks=10)).isoformat())
        await pg.fill("#evTarget", "")  # the idea filled a goal; clear it so this save is the blocked one
        await pg.locator("#eventForm button.btn.pri").click()
        await expect(pg.locator("#evLiftRow")).to_be_visible()  # blocked: lift and goal required
        assert (await pg.evaluate("async()=>(await RWDB.get('kv','state')).eventGoal")) is None  # nothing saved, so no re-render can overwrite the next entry
        await pg.select_option("#evLift", "back-squat"); await pg.fill("#evTarget", "290")
        await pg.locator("#eventForm button.btn.pri").click()
        f = pg.locator("[aria-label='Strength goal forecast']")
        await expect(f).to_contain_text("goal 290 lb"); await expect(f).to_contain_text("Current estimate: 291.7 lb")
        await expect(f).to_contain_text("already meets this goal")
        await pg.fill("#evTarget", "310"); await pg.locator("#eventForm button.btn.pri").click()
        await expect(f).to_contain_text("On track")
        await pg.fill("#evTarget", "400"); await pg.locator("#eventForm button.btn.pri").click()
        await expect(f).to_contain_text("Unlikely by this date")
        saved = await pg.evaluate("async()=>(await RWDB.get('kv','state')).eventGoal")
        assert saved["liftId"] == "back-squat" and saved["targetLb"] == 400, saved
        assert not errors, errors
        await b.close()
    print("PASS strength goal: idea fills form without saving, lift row toggles, required fields, reached, on-track and unlikely forecasts from logged squats, saved goal")
asyncio.run(main())
