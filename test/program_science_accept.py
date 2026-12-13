"""A saved plan's read-only scientific review uses the scheduled week and reviewed source IDs."""
import asyncio
from datetime import datetime, timezone
import os
from playwright.async_api import async_playwright, expect

BASE=os.environ.get("REPWRIGHT_TEST_URL","http://127.0.0.1:3187").rstrip("/")

async def main():
    async with async_playwright() as playwright:
        browser=await playwright.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        context=await browser.new_context(viewport={"width":390,"height":844},has_touch=True,is_mobile=True,timezone_id="America/New_York")
        await context.route("**/*",lambda r:r.continue_() if r.request.url.startswith(BASE+"/") else r.abort())
        page=await context.new_page()
        await page.clock.set_fixed_time(datetime(2026,12,9,15,tzinfo=timezone.utc))
        await page.goto(BASE+"/#plan")
        await page.wait_for_function("()=>!!window.__rw?.state.S")
        await page.evaluate("""async()=>{
          const press={exId:'barbell-bench-press',ex:'Barbell bench press',kind:'main',sets:3,reps:'8',rest:90};
          const bike={exId:'spin-bike-steady',ex:'Spin bike — steady',kind:'cardio',sets:1,reps:'15 min',rest:0};
          const mixed={dow:1,name:'Press and ride',items:[{ex:'Warm-up',kind:'warmup',sets:1,reps:'5 min'},press,bike]};
          const aerobic={dow:3,name:'Steady ride',items:[bike]};
          await RWDB.put('programs','evidence',{id:'evidence',name:'Reviewed fixture',weeksTotal:2,preferences:{goal:'strength'},
            research:{sources:[{title:'Fabricated fixture',url:'https://example.invalid/fabricated'}]},revisions:[],
            blocks:[{name:'Base',weeks:[1],days:[mixed,aerobic]},{name:'Aerobic emphasis',weeks:[2],days:[aerobic]}]});
          const other=await RWDB.get('programs','evidence');
          await RWDB.put('programs','saved/evidence',{...other,id:'saved/evidence',name:'Saved evidence fixture'});
          const state=window.__rw.state.S;
          await RWDB.put('kv','state',{...state,activeProgramId:'evidence',startDate:'2026-12-07',profile:{...state.profile,age:40}});
        }""")
        await page.reload()
        await page.get_by_role("link",name="Scientific review for Saved evidence fixture",exact=True).click()
        await expect(page.get_by_text("Saved evidence fixture · Week 1")).to_be_visible()
        assert await page.evaluate("async()=> (await RWDB.get('kv','state')).activeProgramId")=="evidence"
        await page.get_by_role("link",name="Back to plan",exact=True).click()
        await page.get_by_role("link",name="Scientific program review",exact=True).click()
        await expect(page.get_by_role("heading",name="Scientific program review",exact=True)).to_be_visible()
        await expect(page.get_by_text("Reviewed fixture · Week 1")).to_be_visible()
        schedule=page.get_by_role("region",name="Planned schedule")
        await expect(schedule.locator(".fp-tile").filter(has_text="Resistance sessions")).to_contain_text("1")
        await expect(schedule.locator(".fp-tile").filter(has_text="Aerobic sessions")).to_contain_text("2")
        sources=page.get_by_role("region",name="Scientific foundation")
        await expect(sources.get_by_role("heading",name="Training for strength")).to_be_visible()
        await expect(sources.get_by_role("link",name="Concurrent aerobic and strength training review")).to_have_attribute("href","https://pmc.ncbi.nlm.nih.gov/articles/PMC8891239/")
        await expect(sources.get_by_text("Fabricated fixture")).to_have_count(0)
        await expect(page.get_by_text("Reference version 2026-12-13.1")).to_be_visible()
        before=await page.evaluate("()=>RWDB.get('programs','evidence')")
        await page.goto(BASE+"/#programscience/2")
        await expect(page.get_by_text("Reviewed fixture · Week 2")).to_be_visible()
        await expect(sources.get_by_role("heading",name="Training for strength")).to_have_count(0)
        await expect(sources.get_by_role("link",name="WHO guidelines on physical activity and sedentary behaviour")).to_be_visible()
        assert await page.evaluate("()=>RWDB.get('programs','evidence')")==before

        await page.wait_for_function("()=>!!navigator.serviceWorker.controller")
        await context.set_offline(True)
        await page.reload()
        await expect(sources.get_by_role("link",name="WHO guidelines on physical activity and sedentary behaviour")).to_be_visible()
        await page.evaluate("""async()=>{const state=await RWDB.get('kv','state');
          await RWDB.put('kv','state',{...state,profile:{...state.profile,age:16}});
        }""")
        await page.goto(BASE+"/#programscience/1")
        await page.reload()
        await expect(sources.get_by_role("link",name="NSCA position statement on long-term athletic development")).to_be_visible()
        await expect(sources.get_by_role("heading",name="Training for strength")).to_have_count(0)
        assert await page.evaluate("()=>RWDB.get('programs','evidence')")==before
        await browser.close()
    print("PASS Scientific Program Review: scheduled facts, reviewed sources, population scope, and offline readback")

asyncio.run(main())
