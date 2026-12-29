"""Less on every screen (owner, 2026-12-29), with nothing lost. Settings: a short list, every setting on exactly one page.
Today: the workout, Coach and the week. Workout in progress: one exercise open, one Coach button, no tab bar, and every
tool still reachable. Nutrition, Progress, the plan builder and Body measurements: the main thing first, the rest folded."""
import asyncio, os
from playwright.async_api import async_playwright, expect
BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
SEED = """async()=>{const dow=new Date().getDay(),it=id=>({exId:id,kind:'main',sets:3,reps:'8',rest:90});
await RWDB.put('programs','p',{id:'p',name:'Strength',weeksTotal:8,blocks:[{name:'Build',weeks:[1,2,3,4,5,6,7,8],days:[{dow,name:'Push',items:['barbell-bench-press','barbell-curl','lat-pulldown'].map(it)}]}]});
const t=Date.now()-5*864e5;await RWDB.put('sessions','s',{id:'s',name:'Push',programId:'p',start:t,end:t+36e5,setCount:1,source:'repwright',prs:[],exercises:[{uid:'u',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',sets:[{id:'1',t:'n',w:'135',u:'lb',r:'8',done:true}]}]});
const s=await RWDB.get('kv','state')||window.__rw.state.S,d=new Date();d.setDate(d.getDate()-(d.getDay()+6)%7);const day=new Date(d-d.getTimezoneOffset()*6e4).toISOString().slice(0,10);
await RWDB.put('kv','state',{...s,imported:true,activeProgramId:'p',startDate:day,welcomeDismissed:true,body:[{id:'b',date:day,weight:190}],profile:{...s.profile,goals:['strength'],experience:'intermediate',daysPerWeek:3,sessionMin:45},
 settings:{...s.settings,nutritionOn:true,bodyOn:true,readinessCheckIn:false}})}"""

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=os.environ.get("REPWRIGHT_CHROMIUM"))
        ctx = await browser.new_context(viewport={"width":390,"height":844}, is_mobile=True, has_touch=True, service_workers="block")
        async def route(r):
            u = r.request.url
            if u.endswith("/api/health"): return await r.fulfill(json={"ok":True,"ai":True,"provider":"openai","passcode":False})
            return await (r.continue_() if u.startswith(BASE+"/") and "/api/" not in u else r.abort())
        await ctx.route("**/*", route)
        page = await ctx.new_page(); page.set_default_timeout(10000); errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
        async def go(h): await page.goto(BASE+"/#"+h); await page.wait_for_timeout(400)
        await go("today"); await page.wait_for_function("()=>!!window.__rw?.state.S"); await page.evaluate(SEED); await page.reload(); await page.wait_for_timeout(700)

        # Today
        await expect(page.get_by_role("button", name="Start workout: Push")).to_be_visible(); await expect(page.locator(".today-coach-line")).to_be_visible()
        await expect(page.get_by_role("region", name="Your progress this week")).to_be_visible()
        assert await page.evaluate("document.documentElement.scrollHeight") < 844*2, "Today is under two screens"

        # Settings: a list with no controls; pages split every control exactly once; "all" shows them together.
        controls = "()=>[...document.querySelectorAll('.settings-page input:not([type=hidden]),.settings-page select')].filter(e=>e.checkVisibility()).map(e=>e.id||e.dataset.set||e.dataset.setv||e.name||(e.dataset.plate?'p'+e.dataset.plate:e.dataset.travel?'t'+e.dataset.travel:e.outerHTML))"
        await go("settings"); assert await page.evaluate(controls) == []
        rows = await page.locator('.settings-menu a[href^="#settings/"]').evaluate_all("a=>a.map(x=>x.getAttribute('href').split('/')[1])"); assert len(rows) == 8, rows
        seen = []
        for key in rows:
            await page.locator(f'.settings-menu a[href="#settings/{key}"]').click(); await page.wait_for_timeout(250)
            assert await page.evaluate("scrollY") == 0 and await page.locator(".settings-page [data-settings-page]:not([hidden])").count() == 1, key
            seen += await page.evaluate(controls); await page.get_by_role("link", name="‹ Settings", exact=True).click(); await page.wait_for_timeout(150)
        await go("settings/all"); every = await page.evaluate(controls)
        assert sorted(seen) == sorted(every) and len(every) > 40, (len(seen), len(every), set(every) ^ set(seen))
        await go("settings/nonsense"); await expect(page.locator(".settings-menu")).to_be_visible()

        # A workout in progress
        await go("today"); await page.get_by_role("button", name="Start workout: Push").click(); await page.wait_for_function("()=>!!window.__rw.state.ACTIVE"); await page.wait_for_timeout(500)
        assert await page.evaluate("location.hash") == "#train"
        await expect(page.locator("nav.tabs")).to_be_hidden(); await expect(page.locator("#weekChip")).to_have_text("‹ Today")
        opened = lambda: page.evaluate("()=>[...document.querySelectorAll('.exc[id^=\"ex-\"] .exc-body:not([hidden])')].map(b=>b.querySelector('.nm').textContent.trim())")
        assert await opened() == ["Barbell bench press"], await opened()
        assert (await page.locator(".exc-current .ck").first.bounding_box())["y"] < 844, "the first set is on the first screen"
        assert await page.locator("[data-act=liveCoach]:visible, [data-act=guideStart]:visible, [data-act=guideToggle]:visible").count() == 1, "one Coach button"
        for w in (320, 390, 430):
            await page.set_viewport_size({"width":w,"height":844}); assert await page.evaluate("document.documentElement.scrollWidth<=innerWidth"), w
        await page.set_viewport_size({"width":390,"height":844})
        # opening another one keeps it open through a redraw; logging still lands on the right set
        curl = page.locator(".exc-fold", has_text="Barbell curl"); await curl.click(); assert "Barbell curl" in await opened()
        await page.evaluate("render()"); assert "Barbell curl" in await opened(); await page.locator(".exc-fold", has_text="Show less").click(); assert await opened() == ["Barbell bench press"]
        for _ in range(3):
            row = page.locator(".exc-current .set-next"); await row.locator("[data-in=w]").fill("140"); await row.locator("[data-in=r]").fill("8"); await row.locator(".ck").click(); await page.wait_for_timeout(300)
        assert await opened() == ["Barbell bench press", "Barbell curl"], await opened()   # the one just finished stays, to fix a slip
        saved = await page.evaluate("async()=>(await RWDB.get('kv','active')).exercises.map(e=>e.sets.filter(z=>z.done).length)"); assert saved == [3, 0, 0], saved
        # everything that left the page is in a menu
        await page.locator(".exc-current [data-act=exMenu]").click(); acts = await page.locator("#sheet [data-act]").evaluate_all("b=>b.map(x=>x.dataset.act)")
        assert {"swapEx","exerciseRest","setOptions","warmups","platesFor","workoutLoadLimit","busy","notes","rmEx"} <= set(acts), acts
        await page.evaluate("()=>document.getElementById('sheet')?.remove()")
        await page.locator(".train-more>summary").click()
        for sel in ("[data-act=guideToggle]","[data-act=guideStart]","[data-act=workoutNotes]","[data-premium=voiceCoach]","a[href='#plan']","[data-act=coachTroubleshoot]","[data-act=cancelW]"): await expect(page.locator(".train-more "+sel)).to_be_visible()
        await page.locator("#weekChip").click(); await page.wait_for_timeout(300); assert await page.evaluate("location.hash") == "#today" and await page.evaluate("!!window.__rw.state.ACTIVE")
        await expect(page.locator("nav.tabs")).to_be_visible(); await expect(page.get_by_role("link", name="Resume workout")).to_be_visible()

        # Nutrition, Progress, builder, body
        await go("fuel"); assert await page.locator(".fuel-entry .fp-tool:visible").count() == 2
        await page.locator(".fuel-more>summary").click(); assert await page.locator(".fuel-entry .fp-tool:visible").count() >= 5
        await go("progress"); await expect(page.locator("#exFig")).to_be_visible(); await expect(page.locator("#volFig")).to_be_hidden()
        await page.locator(".progress-more>summary").click(); await expect(page.locator("#volFig .bars")).to_be_visible()
        await go("build"); build = page.get_by_role("button", name="Build my program", exact=True); assert await build.count() == 1
        await page.locator("#rwBuildCustomize>summary").click(); assert await build.count() == 1
        await go("body"); await expect(page.locator("#b_weight")).to_be_visible(); await expect(page.locator("#b_waist")).to_be_hidden()
        await page.locator("#bodyOptional>summary").click(); await page.locator("#b_waist").fill("34"); await page.get_by_role("button", name="Save measurements").click(); await page.wait_for_timeout(500)
        assert (await page.evaluate("async()=>(await RWDB.get('kv','state')).body.some(r=>r.waist===34)"))
        await go("today"); await go("body"); await page.wait_for_timeout(200); assert await page.locator("#bodyOptional #b_waist").count() == 0, "a tracked measurement moves up"

        # Tabs the person chooses: fixed ends, a full bar says so, order holds, nothing gets lost, reset works.
        bar = lambda: page.locator("#tabs a span").all_inner_texts()
        await go("today"); assert await bar() == ["Today","Plan","Workouts","Nutrition","Progress","More"], await bar()
        await go("settings/appearance"); await page.get_by_role("button", name="Customize bottom tabs").click(); sheet = page.locator("#sheet")
        assert await sheet.locator("[data-tab-on]").count() >= 18, "lots to choose from"; await expect(sheet.locator("[data-tab-on]").first).to_be_disabled()
        await sheet.get_by_role("button", name="Remove Workouts").click(); await sheet.get_by_role("button", name="Remove Plan").click()
        await sheet.locator("[data-tab-on=coach]").click(); await sheet.locator("[data-tab-on=history]").click(); await sheet.get_by_role("button", name="Move Coach left").click()
        want = ["Today","Nutrition","Coach","Progress","History","More"]; await expect(page.locator("#tabs a span")).to_have_text(want)
        assert (await page.evaluate("async()=>(await RWDB.get('kv','state')).settings.tabs")) == ["fuel","coach","progress","history"]
        await sheet.get_by_role("button", name="Done").click(); await page.reload(); await page.wait_for_timeout(700); await expect(page.locator("#tabs a span")).to_have_text(want)
        for w in (320, 390, 466):
            await page.set_viewport_size({"width":w,"height":844}); assert await page.evaluate("document.documentElement.scrollWidth<=innerWidth"), w
        await page.set_viewport_size({"width":390,"height":844})
        for key, label in (("coach","Coach"),("history","History"),("workouts","More"),("plan","More")): await go(key); await expect(page.locator("#tabs [aria-current=page] span")).to_have_text(label)
        await go("more"); await expect(page.locator(".more-quick a[href='#train']")).to_be_visible(); await expect(page.locator(".more-quick a[href='#workouts']")).to_be_visible()
        await page.get_by_role("button", name="Customize bottom tabs").click(); await page.locator("#tabsReset").click()
        # The chosen bar has six tabs too, so wait for the standard names and for the save before reloading.
        standard = ["Today","Plan","Workouts","Nutrition","Progress","More"]; await expect(page.locator("#tabs a span")).to_have_text(standard)
        await page.wait_for_function("async()=>!('tabs' in (await RWDB.get('kv','state')).settings)")
        await page.reload(); await page.wait_for_function("()=>!!window.__rw?.state.S"); await expect(page.locator("#tabs a span")).to_have_text(standard)
        # every choice is a real screen, and Coach's list is the same list
        keys = await page.evaluate("()=>RWCoachUnifiedTools.SETTINGS_SCHEMA.tabs.values")
        titles = set()
        for key in keys: await go(key); titles.add(await page.locator("#view").inner_text())
        assert len(titles) == len(keys), "each tab choice opens its own screen"
        assert await page.evaluate("()=>{const c=RWCoachUnifiedTools.checkSetting;return [c('tabs',['coach','history']).ok,c('tabs',['nope']).ok,c('tabs',['train','plan','coach','fuel','body']).ok]}") == [True, False, False]
        assert not errors, errors
        await browser.close(); print("less is more: all checks passed")
asyncio.run(main())
