"""Chromium acceptance for the nutrition audit (RW-P57.01, RW-P57.05). Synthetic data, external hosts blocked."""
import asyncio, os, re
from playwright.async_api import async_playwright, expect
BASE = os.environ.get("REPWRIGHT_TEST_URL", "http://127.0.0.1:3187").rstrip("/")
CHROMIUM = os.environ.get("REPWRIGHT_CHROMIUM")

async def manual(page, **v):
    await page.locator("[data-act=manualFood]").first.click()
    for k, val in v.items():
        await page.locator(f"#mf_{k}").fill(val)
    await page.locator("[data-act=saveManual]").click()
    await page.wait_for_timeout(250)

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=CHROMIUM)
        ctx = await browser.new_context(viewport={"width": 390, "height": 844}, timezone_id="America/New_York", accept_downloads=True)
        await ctx.route("**/*", lambda r: r.continue_() if r.request.url.startswith(BASE + "/") else r.abort())
        page = await ctx.new_page(); page.set_default_timeout(8000)
        errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
        await page.clock.install(time="2026-12-09T23:58:00-05:00")  # explicit offset: the test machine may run in UTC
        await page.goto(BASE + "/#fuel"); await page.wait_for_timeout(500)

        # Typed amounts: thousands separators and units parse; negatives become 0; blank calories come from macros.
        await manual(page, name="Big pasta", cal="1,200 kcal", protein="40", carbs="-5", fat="20")
        await manual(page, name="Shake", cal="", protein="30", carbs="10", fat="5")
        day1 = await page.evaluate("async () => (await RWDB.get('meals','2026-12-09'))")
        assert [(f["name"], f["cal"], f["carbs"]) for f in day1] == [("Big pasta", 1200, 0), ("Shake", 205, 10)], day1
        main_text = await page.inner_text("main")
        assert "10 g carbs" in main_text and "25 g fat" in main_text, main_text[:400]

        # Delete with undo.
        await page.locator("[data-act=delFood]").nth(1).click()
        await page.wait_for_timeout(200)
        assert len(await page.evaluate("async () => (await RWDB.get('meals','2026-12-09'))")) == 1
        await page.get_by_role("button", name="Undo").click(); await page.wait_for_timeout(300)
        assert [f["name"] for f in await page.evaluate("async () => (await RWDB.get('meals','2026-12-09'))")] == ["Big pasta", "Shake"]

        # Left open past midnight: the next entry goes to the new day, which shows as Today.
        await page.clock.fast_forward("00:05:00")
        await page.goto(BASE + "/#today"); await page.goto(BASE + "/#fuel"); await page.wait_for_timeout(400)
        await expect(page.locator("main")).to_contain_text("Today")
        await manual(page, name="Oats", cal="300", protein="10", carbs="50", fat="6")
        assert [f["name"] for f in (await page.evaluate("async () => (await RWDB.get('meals','2026-12-10'))") or [])] == ["Oats"]
        assert len(await page.evaluate("async () => (await RWDB.get('meals','2026-12-09'))")) == 2

        # Looking back at yesterday stays on yesterday (does not jump to today on re-render).
        await page.locator('[data-act=fuelDay][data-d="-1"]').click(); await page.wait_for_timeout(200)
        await page.goto(BASE + "/#today"); await page.goto(BASE + "/#fuel"); await page.wait_for_timeout(300)
        await expect(page.locator("main")).to_contain_text("Big pasta")

        # Food CSV: BeyondRep name, no NaN even for entries missing macros.
        await page.evaluate("async () => { await RWDB.put('meals','2026-12-08',[{id:'x',name:'Old entry',cal:100,src:'manual'}]); }")
        await page.reload(); await page.wait_for_timeout(500)
        await page.goto(BASE + "/#connect"); await page.wait_for_timeout(300)
        button = page.locator("[data-act=exportFood]").first
        assert await button.count(), "no food export button"
        async with page.expect_download() as dl:
            await button.click()
        d = await dl.value
        assert d.suggested_filename.startswith("beyondrep-food-"), d.suggested_filename
        text = open(await d.path()).read()
        assert "NaN" not in text and "Old entry,100,0,0,0" in text, text

        # CSV calendar days are not instants at UTC midnight. A West/East
        # Coast journal must use the literal date, not the prior local day.
        upload = page.locator("#foodCsv")
        await page.evaluate("""async()=>{
            const prior=await RWDB.get('meals','2026-12-09');
            await RWDB.put('meals','2026-12-09',[...prior,{id:'other-view',name:'Meal saved elsewhere',cal:90,src:'manual'}]);
        }""")
        content=b"Date,Food,Calories,Protein (g),Carbs (g),Fat (g)\n2026-12-09,CSV oats,150,5,28,2\n2026-12-10,CSV eggs,140,12,0,10\n2026-02-30,Invalid date,15,0,1,0\n"
        async def import_csv(data):
            await upload.set_input_files({"name":"nutrition.csv","mimeType":"text/csv","buffer":data})
        await import_csv(content)
        await expect(page.get_by_role("status").filter(has_text="Imported 2 food entries")).to_be_visible()
        after=await page.evaluate("()=>RWDB.all('meals')")
        by_day={k:[row["name"] for row in rows] for k,rows in after}
        assert by_day["2026-12-09"]==["Big pasta","Shake","Meal saved elsewhere","CSV oats"],by_day
        assert by_day["2026-12-10"]==["Oats","CSV eggs"],by_day
        assert by_day["2026-12-08"]==["Old entry"] and "Invalid date" not in str(by_day)
        await import_csv(content)
        await expect(page.get_by_role("status").filter(has_text="Imported 0 food entries")).to_be_visible()
        assert await page.evaluate("()=>RWDB.all('meals')")==after
        # Failure after the first write rolls the entire file back.
        await page.evaluate("""()=>{
          const put=IDBObjectStore.prototype.put;
          window.putFoodFixture=put;
          IDBObjectStore.prototype.put=function(row,key){
            if(this.name==='meals'&&key==='2026-12-02')throw new Error('fixture storage error');
            return put.call(this,row,key);
          };
        }""")
        await import_csv(b"Date,Food,Calories\n2026-12-01,First test entry,10\n2026-12-02,Second test entry,20\n")
        await expect(page.get_by_role("status").filter(has_text="No food entries were imported")).to_be_visible()
        await page.evaluate("()=>{IDBObjectStore.prototype.put=window.putFoodFixture;}")
        assert await page.evaluate("()=>RWDB.all('meals')")==after

        # The live journal can be older than the saved day. Manual add,
        # remove and undo must not replace the rest of that day.
        await page.goto(BASE + "/#fuel")
        await expect(page.get_by_text("CSV eggs",exact=True)).to_be_visible()
        async def saved_elsewhere(ref,label):
            await page.evaluate("""async ([id,name])=>{
              const current=await RWDB.get('meals','2026-12-10');
              await RWDB.put('meals','2026-12-10',[...current,{id,name,cal:55,src:'manual'}]);
            }""",[ref,label])
        async def saved_names():
            return await page.evaluate("async()=>(await RWDB.get('meals','2026-12-10')).map(meal=>meal.name)")
        await saved_elsewhere("external-one","Banana from another view")
        await manual(page,name="Juice",cal="100",protein="1",carbs="24",fat="0")
        all_names=["Oats","CSV eggs","Banana from another view","Juice"]
        assert await saved_names()==all_names
        await saved_elsewhere("external-two","Yogurt from another view")
        eggs=page.locator(".li").filter(has_text="CSV eggs")
        await eggs.get_by_role("button",name="Remove",exact=True).click()
        await expect(page.get_by_role("button",name="Undo",exact=True)).to_be_visible()
        assert await saved_names()==["Oats","Banana from another view","Juice","Yogurt from another view"]
        await saved_elsewhere("external-three","Salad from another view")
        await page.get_by_role("button",name="Undo",exact=True).click()
        await expect(eggs).to_be_visible()
        assert await saved_names()==["Oats","CSV eggs","Banana from another view","Juice","Yogurt from another view","Salad from another view"]

        # Clicking a stale row never deletes a newer version of that meal.
        await page.evaluate("""async()=>{
          const entries=await RWDB.get('meals','2026-12-10');
          entries.find(entry=>entry.name==='CSV eggs').name='Corrected eggs';
          await RWDB.put('meals','2026-12-10',entries);
        }""")
        await eggs.get_by_role("button",name="Remove",exact=True).click()
        await expect(page.get_by_role("status").filter(has_text="That food entry changed")).to_be_visible()
        await expect(page.get_by_text("Corrected eggs",exact=True)).to_be_visible()
        assert "Corrected eggs" in await saved_names()
        assert not errors, errors
        # Coach can propose exactly one previously saved portion without an
        # AI request, guessing missing macros, or touching the current workout.
        coach_ctx=await browser.new_context(viewport={"width":390,"height":844},timezone_id="America/New_York")
        requests=[]
        async def coach_route(r):
            url=r.request.url.split("?")[0]
            if not url.startswith(BASE+"/"): return await r.abort()
            if url.endswith("/api/health"):
                return await r.fulfill(json={"ok":True,"ai":True,"provider":"openai","passcode":False})
            if r.request.method=="POST":
                requests.append(url)
                return await r.abort()
            await r.continue_()
        await coach_ctx.route("**/*",coach_route)
        coach=await coach_ctx.new_page()
        coach.set_default_timeout(8000)
        coach.on("pageerror",lambda e:errors.append(str(e)))
        await coach.clock.install(time="2026-12-09T23:58:00-05:00")
        await coach.goto(BASE+"/#coach")
        await coach.locator("#coachIn").wait_for()
        meal_day,source_day="2026-12-09","2026-12-07"
        await coach.evaluate("""async([day,sourceDay])=>{
          const s=window.__rw.state.S;
          Object.assign(s.settings,{aiConsent:true,aiConsentProvider:'openai',guideAutoStart:false});
          await RWDB.put('kv','state',s);
          await RWDB.put('meals',sourceDay,[{id:'portion-source',name:'Turkey wrap',cal:360,protein:24,fat:0,
            src:'AI estimate (reviewed)'}]);
          await RWDB.put('meals',day,[{id:'already-logged',name:'Supper snack',cal:75,src:'manual'}]);
          const now=Date.now();
          await RWDB.put('kv','active',{id:'portion-existing-workout',name:'Local active workout',
            start:now-120000,restEnd:now+600000,restFor:'Bench press',swaps:[],exercises:[
            {uid:'e',exId:'barbell-bench-press',name:'Barbell bench press',kind:'strength',
              sets:[{id:'working-set',t:'n',w:'125',r:'8',u:'lb',done:true,at:now-1000}]}]});
        }""",[meal_day,source_day])
        await coach.reload()
        await coach.wait_for_function("()=>window.__rw?.state.ACTIVE?.id==='portion-existing-workout' && window.__rw.restEnd()>Date.now()")
        model=await coach.evaluate("()=>RWDB.get('kv','active')")
        assert await coach.evaluate("()=>window.__rw.restEnd()") == model["restEnd"] > 0
        original=await coach.evaluate("day=>RWDB.get('meals',day)",meal_day)
        before_source=await coach.evaluate("day=>RWDB.get('meals',day)",source_day)

        async def coach_ask(text):
            await coach.locator("#coachIn").fill(text)
            await coach.locator("#coachForm").get_by_role("button",name="Send",exact=True).click()

        async def food_rows(day=meal_day):
            return await coach.evaluate("async day=>(await RWDB.get('meals',day))||[]",day)

        async def add_other(ref,name,day=meal_day):
            await coach.evaluate("""async([id,name,day])=>{
              const rows=(await RWDB.get('meals',day))||[];
              await RWDB.put('meals',day,[...rows,{id,name,cal:45,src:'manual'}]);
            }""",[ref,name,day])

        question="I ate 1 saved portion of Turkey wrap for lunch today"
        await coach_ask(question)
        await expect(coach.get_by_text("Log a saved food portion",exact=True)).to_be_visible()
        confirm=coach.get_by_role("button",name="Make this change",exact=True)
        await expect(confirm).to_be_visible()
        review=coach.locator("#chat .msg.a").last
        await expect(review).to_contain_text("Turkey wrap")
        await expect(review).to_contain_text(re.compile(r"lunch",re.I))
        await expect(review).to_contain_text(re.compile(r"360"))
        await expect(review).to_contain_text("Dec 9, 2026")
        await expect(review).to_contain_text("Carbs: not recorded")
        assert await food_rows()==original,"preview logged food before approval"
        assert await food_rows(source_day)==before_source
        assert await coach.evaluate("()=>RWDB.get('kv','active')")==model

        # A rapid second tap must not duplicate this confirmation; an ongoing
        # diary write by another tab must not be replaced by the reviewed row.
        await add_other("before-save","Other tab before save")
        await confirm.evaluate("(button)=>{button.click();button.click();}")
        undo=coach.get_by_role("button",name="Undo",exact=True)
        await expect(undo).to_be_visible()
        committed=await food_rows()
        copied=[r for r in committed if r["name"]=="Turkey wrap"]
        assert len(copied)==1,committed
        item=copied[0]
        assert item["id"]!="portion-source" and item["cal"]==360 and item["protein"]==24 and item["fat"]==0,item
        assert "carbs" not in item and item["coachIntake"]=={"version":1,"meal":"lunch","quantity":1},item
        assert any(r["id"]=="before-save" for r in committed),committed
        assert await food_rows(source_day)==before_source
        assert await coach.evaluate("()=>RWDB.get('kv','active')")==model
        await coach.goto(BASE+"/#fuel")
        logged_row=coach.locator(".li").filter(has_text="Turkey wrap")
        await expect(logged_row).to_contain_text("Lunch · 1 saved portion")
        await expect(logged_row).to_contain_text("Carbs not recorded")
        await expect(logged_row).to_contain_text("0F")
        await coach.goto(BASE+"/#coach")
        await add_other("before-undo","Other tab before undo")
        await undo.click()
        await coach.wait_for_function("""async day=>{
          const rows=await RWDB.get('meals',day);
          return rows.length===3&&!rows.some(row=>row.name==='Turkey wrap');
        }""",arg=meal_day)
        assert [r["id"] for r in await food_rows()]==["already-logged","before-save","before-undo"]
        assert await coach.evaluate("()=>RWDB.get('kv','active')")==model

        # A source changed after the user reviews it is not a permission to
        # silently log the new portion. Exercise the real atomic writer.
        await coach_ask(question)
        await expect(confirm).to_be_visible()
        await coach.evaluate("""sourceDay=>{
          const write=RWDB.appendReviewedFoodEntry;
          RWDB.appendReviewedFoodEntry=async spec=>{
            RWDB.appendReviewedFoodEntry=write;
            const rows=await RWDB.get('meals',sourceDay);
            rows[0].cal=410;
            await RWDB.put('meals',sourceDay,rows);
            return write(spec);
          };
        }""",source_day)
        await confirm.click()
        await expect(review).to_contain_text(re.compile(r"changed|not logged|nothing was saved",re.I))
        assert not any(r["name"]=="Turkey wrap" for r in await food_rows())
        assert (await food_rows(source_day))[0]["cal"]==410
        assert await coach.evaluate("()=>RWDB.get('kv','active')")==model
        # Neither vague intake nor a hypothetical can get a confirmation
        # even with consented mocked AI present.
        await coach_ask(question)
        await expect(confirm).to_be_visible()
        for rejected in ("I might eat 1 saved portion of Turkey wrap for lunch today","I ate a wrap"):
            await coach_ask(rejected)
            await expect(review).to_contain_text("Nothing was logged.")
            await expect(confirm).to_have_count(0)
        await add_other("ambiguous-source","Turkey wrap","2026-12-06")
        await coach_ask(question)
        await expect(review).to_contain_text("More than one diary portion")
        await expect(confirm).to_have_count(0)
        await coach.evaluate("()=>RWDB.del('meals','2026-12-06')")

        await coach_ask("I ate 2 saved portions of Turkey wrap for dinner yesterday")
        await expect(confirm).to_be_visible()
        await expect(review).to_contain_text("Dec 8, 2026")
        await confirm.click()
        await expect(undo).to_be_visible()
        (scaled,)=await food_rows("2026-12-08")
        assert scaled["cal"]==820 and scaled["protein"]==48 and scaled["fat"]==0 and "carbs" not in scaled,scaled
        assert scaled["coachIntake"]=={"version":1,"meal":"dinner","quantity":2},scaled
        await undo.click()
        await expect(undo).to_have_count(0)
        assert await food_rows("2026-12-08")==[]

        # Preview 8 seconds before local midnight, then click 3 seconds
        # after. This is a date rollover, not normal review expiry.
        await coach.clock.set_fixed_time("2026-12-09T23:59:52-05:00")
        await coach_ask(question)
        await expect(confirm).to_be_visible()
        await coach.clock.set_fixed_time("2026-12-10T00:00:03-05:00")
        await confirm.click()
        await expect(review).to_contain_text("correct day")
        assert [r["id"] for r in await food_rows()]==["already-logged","before-save","before-undo"]
        assert await food_rows("2026-12-10")==[]
        assert await coach.evaluate("()=>window.__rw.restEnd()") == model["restEnd"]

        # A reply about unsupported food cannot mean yes to an unrelated
        # earlier workout change. Its own explicit button still works.
        await coach_ask("Change my cool-down target to seven minutes for this workout only")
        workout_card=coach.locator("#chat .msg.a").filter(has_text="Cool-down target")
        apply_workout=workout_card.get_by_role("button",name="Make this change",exact=True)
        await expect(apply_workout).to_be_visible()
        await coach_ask("I might eat 1 saved portion of Turkey wrap for lunch today")
        await expect(review).to_contain_text("Nothing was logged.")
        await coach_ask("yes")
        await expect(review).to_contain_text("No food change is waiting for confirmation.")
        await expect(apply_workout).to_be_visible()
        assert await coach.evaluate("()=>RWDB.get('kv','active')")==model
        assert [r["id"] for r in await food_rows()]==["already-logged","before-save","before-undo"]
        assert await food_rows("2026-12-10")==[]
        await apply_workout.click()
        await expect(review).to_contain_text("Cool-down target saved at 7 minutes")
        actual=await coach.evaluate("()=>RWDB.get('kv','active')")
        assert actual["phaseTargets"]["cooldown"]==7 and actual["restEnd"]==model["restEnd"]
        assert not requests,requests
        await coach_ctx.close()
        await browser.close()
    print("PASS Chromium 390px: food amounts parse (1,200 kcal, negatives), calories from macros, carb/fat totals, delete undo, past-midnight logging goes to the new day, food CSV named BeyondRep, local dates, duplicate import, atomic rollback, and reviewed offline Coach portion intake")

asyncio.run(main())
